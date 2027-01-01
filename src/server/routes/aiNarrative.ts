import type { FastifyInstance, FastifyReply } from "fastify";
import { generateNarrativeSchema, narrativeScopeSchema, narrativeSchema, NARRATIVE_PATH, NARRATIVE_GENERATE_PATH, type NarrativeScope } from "../../contracts/aiNarrative.ts";
import { validateNarrative } from "../../domain/aiNarrative.ts";
import { computeFocusAnalysis } from "../../domain/focusMetrics.ts";
import { AiPolicyConflict, defaultAiPolicy, type AiPacketPreviewStore, type NarrativeReadBounds } from "../../shared/aiPolicy.ts";
import { formatLocalDateInTimeZone } from "../../domain/timeZone.ts";
import { makeNarrative, savedNarrative, verifyNarrativeScope, projectNarrative } from "../../shared/narrative.ts";
import { reviewJsonSchema, reviewPrompt } from "../ai/prompts/review.v1.ts";
import { runApproved, type Rebuild } from "./aiBrief.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { readRollupForQuery, type ReportRouteOptions } from "./reports.ts";
import { readReportSummaryForQuery, sendInvalidRequest } from "./routeHelpers.ts";

// Only freeze the live edge. A correction to a session that ended earlier in
// the day must still invalidate approval, even if it was the last event.
const LIVE_EDGE_MS = 60_000;

function clipEvents<T extends { bucketId: string; start: string; end: string }>(events: readonly T[], bounds: NarrativeReadBounds) {
  return events.flatMap((event) => {
    const limit = bounds.throughMs.get(event.bucketId) ?? bounds.asOfMs;
    if (Date.parse(event.start) >= limit) return [];
    return Date.parse(event.end) <= limit ? [event] : [{ ...event, end: new Date(limit).toISOString() }];
  });
}

// A running watcher extends the last event in place. Re-read the same observable
// prefix for both the rollup and focus, without caching any event text or totals.
function narrativeReads(options: ReportRouteOptions, saved?: NarrativeReadBounds) {
  const nowMs = options.now().getTime();
  const asOfMs = saved?.asOfMs ?? nowMs;
  const throughMs = new Map(saved?.throughMs);
  const liveStart = asOfMs - LIVE_EDGE_MS;
  const firstLiveDate = formatLocalDateInTimeZone(liveStart, options.reportingTimeZone);
  const bounds = { asOfMs, throughMs };
  const adapter = options.activityWatchAdapter;
  const reads: ReportRouteOptions = {
    ...options, now: () => new Date(asOfMs),
    // Only the capture cutoff is pinned. Age historical facts on the real clock,
    // and bypass the cache for both dates when the last minute crosses midnight.
    rollupCache: {
      ...options.rollupCache,
      get: (key) => key.localDate >= firstLiveDate ? null : options.rollupCache.get({ ...key, nowMs }),
      set: (row) => { if (row.facts.localDate < firstLiveDate) options.rollupCache.set({ ...row, nowMs }); },
    },
    activityWatchAdapter: {
      ...adapter,
      discoverDevices: (signal) => adapter.discoverDevices(signal),
      async readDeviceEvidence(query, signal) {
        const result = await adapter.readDeviceEvidence(query, signal);
        const endMs = Date.parse(query.end);
        if (!result.found || endMs <= liveStart) return result;
        const { evidence } = result;
        // The last minute may span two rollup slices. Only the original
        // preview can establish the end of each stream.
        if (!saved && endMs <= asOfMs) {
          for (const events of [evidence.windowEvents, evidence.idleEvents, evidence.webEvents ?? []]) {
            for (const event of events) {
              const end = Math.min(asOfMs, Date.parse(event.end));
              if (end > (throughMs.get(event.bucketId) ?? liveStart)) throughMs.set(event.bucketId, end);
            }
          }
        }
        return { found: true, evidence: { ...evidence,
          windowEvents: clipEvents(evidence.windowEvents, bounds), idleEvents: clipEvents(evidence.idleEvents, bounds),
          ...(evidence.webEvents ? { webEvents: clipEvents(evidence.webEvents, bounds) } : {}) } };
      },
    },
  };
  return { reads, bounds };
}

export async function rebuildNarrative(scope: NarrativeScope, expectedRevision: number, reply: FastifyReply, options: AiPolicyRouteOptions,
  savedBounds?: NarrativeReadBounds) {
  const policy = options.getRepositoryForRead()?.getAiPolicy() ?? defaultAiPolicy();
  if (policy.policyRevision !== expectedRevision) throw new AiPolicyConflict("packet-changed");
  const settings = options.aiService.getAiConfig().settings;
  const id = settings.activeProvider;
  const { reads, bounds } = narrativeReads(options, savedBounds);
  const source = await projectNarrative(scope, policy, { id, model: id ? settings.providers[id].model : null,
    now: options.now().getTime(), hidden: [...options.aiHiddenStrings] }, async (query) => {
    const result = await readRollupForQuery(query, reply, reads);
    return "byDay" in result ? result : null;
  }, async (rollup) => {
    if (rollup.range.durationMs > options.maxRangeMs) return null;
    const { deviceId, basis, period: { projectId, categoryId } } = scope;
    const result = await readReportSummaryForQuery({ deviceId, kind: "half-open-range", start: rollup.range.start, end: rollup.range.end },
      { basis, filter: { projectId, categoryId } }, reply, reads);
    if (!result.ok || result.evidence.truncated || result.report.totals.filteredActiveMs !== rollup.totals.filteredActiveMs) return null;
    return computeFocusAnalysis({ ...result.report, rangeStart: rollup.range.start, rangeEnd: rollup.range.end,
      projects: rollup.projects, categories: rollup.categories, binMinutes: 30 });
  });
  if (!source || reply.sent) return null;
  const assertCurrent = () => {
    const latest = options.aiService.getAiConfig().settings;
    const repo = options.getRepositoryForRead();
    if (id !== latest.activeProvider || (id && latest.providers[id].model !== source.preview.model) ||
      (repo?.getAiPolicy().policyRevision ?? 1) !== expectedRevision || (repo?.getState().currentRevision ?? 0) !== source.narrative.revision) {
      throw new AiPolicyConflict("packet-changed");
    }
  };
  assertCurrent();
  return { ...source, assertCurrent, bounds };
}

export function registerNarrativeRoutes(api: FastifyInstance, options: AiPolicyRouteOptions, previews: AiPacketPreviewStore, rebuild: Rebuild) {
  api.post(NARRATIVE_PATH, async (request, reply) => {
    const parsed = narrativeScopeSchema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Check the reporting period.");
    const revision = options.getRepositoryForRead()?.getAiPolicy().policyRevision ?? 1;
    const source = await rebuildNarrative(parsed.data, revision, reply, options);
    if (!source) return reply;
    return savedNarrative(options.getRepositoryForRead()?.getNarrative(source.key) ?? null, source,
      options.aiService.getAiConfig().settings.enabled && !!source.preview.providerId);
  });
  api.post(NARRATIVE_GENERATE_PATH, async (request, reply) => {
    const parsed = generateNarrativeSchema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Preview this period first.");
    return runApproved(request, reply, options, previews, rebuild, parsed.data.approval, {
      check: (query) => verifyNarrativeScope(query, parsed.data),
      schema: (s) => narrativeSchema.refine((output) => validateNarrative(output, s.preview.packet)),
      jsonSchemaString: reviewJsonSchema,
      prompt: (s, repair) => reviewPrompt(s.preview.packet, repair),
      save(repo, source, output, run) {
        if (!source.narrative) throw new AiPolicyConflict("packet-changed");
        const artifact = makeNarrative(source, output, run);
        repo.saveNarrative(source.narrative.key, artifact, run);
        return savedNarrative(artifact, source, true);
      },
      fail: (repo, source, error) => savedNarrative(source.narrative ? repo.getNarrative(source.narrative.key) : null, source, true, error),
    });
  });
}
