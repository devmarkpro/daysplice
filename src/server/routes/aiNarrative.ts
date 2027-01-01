import type { FastifyInstance, FastifyReply } from "fastify";
import { generateNarrativeSchema, narrativeScopeSchema, narrativeSchema, NARRATIVE_PATH, NARRATIVE_GENERATE_PATH, type NarrativeScope } from "../../contracts/aiNarrative.ts";
import { validateNarrative } from "../../domain/aiNarrative.ts";
import { computeFocusAnalysis } from "../../domain/focusMetrics.ts";
import { AiPolicyConflict, defaultAiPolicy, type AiPacketPreviewStore } from "../../shared/aiPolicy.ts";
import { makeNarrative, savedNarrative, verifyNarrativeScope, projectNarrative } from "../../shared/narrative.ts";
import { reviewJsonSchema, reviewPrompt } from "../ai/prompts/review.v1.ts";
import { runApproved, type Rebuild } from "./aiBrief.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { readRollupForQuery } from "./reports.ts";
import { readReportSummaryForQuery, sendInvalidRequest } from "./routeHelpers.ts";

export async function rebuildNarrative(scope: NarrativeScope, expectedRevision: number, reply: FastifyReply, options: AiPolicyRouteOptions) {
  const policy = options.getRepositoryForRead()?.getAiPolicy() ?? defaultAiPolicy();
  if (policy.policyRevision !== expectedRevision) throw new AiPolicyConflict("packet-changed");
  const settings = options.aiService.getAiConfig().settings;
  const id = settings.activeProvider;
  const source = await projectNarrative(scope, policy, { id, model: id ? settings.providers[id].model : null,
    now: options.now().getTime(), hidden: [...options.aiHiddenStrings] }, async (query) => {
    const result = await readRollupForQuery(query, reply, options);
    return "byDay" in result ? result : null;
  }, async (rollup) => {
    if (rollup.range.durationMs > options.maxRangeMs) return null;
    const { deviceId, basis, period: { projectId, categoryId } } = scope;
    const result = await readReportSummaryForQuery({ deviceId, kind: "half-open-range", start: rollup.range.start, end: rollup.range.end },
      { basis, filter: { projectId, categoryId } }, reply, options);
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
  return { ...source, assertCurrent };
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
