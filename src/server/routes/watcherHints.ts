import type { FastifyReply } from "fastify";
import type { WatcherHint } from "../../contracts/watcherContext.ts";
import { CONTRACT_VERSION } from "../../contracts/version.ts";
import type { InsightInput } from "../../contracts/mcpInsights.ts";
import { defaultAiPolicy } from "../../shared/aiPolicy.ts";
import { projectTimelinePacket } from "../../shared/aiTimeline.ts";
import type { VerifiedMcpPrincipal } from "../auth/index.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { createResponseAbortSignal, readEditedTimelineForQuery } from "./routeHelpers.ts";

// Token restrictions are a ceiling even when an MCP-specific field preference is more permissive.
function permittedFields(hint: WatcherHint, titles: boolean, urls: boolean) {
  return Object.fromEntries(Object.entries(hint.fields).filter(([path]) => {
    const key = path.toLowerCase().replaceAll(/[-_]/g, "");
    if (!titles && key.includes("title")) return false;
    return urls || !/(?:url|uri|link|href|canonical)/.test(key);
  }));
}

export async function readWatcherHints(input: InsightInput<"watchers">, principal: VerifiedMcpPrincipal,
  reply: FastifyReply, options: AiPolicyRouteOptions) {
  const { deviceId, date, offset = 0, limit = 40 } = input;
  const read = await readEditedTimelineForQuery({ kind: "local-day", deviceId, localDate: date }, reply, options);
  if (!read.ok) return null;
  const repo = options.getRepositoryForRead();
  const saved = repo?.getAiPolicy() ?? defaultAiPolicy();
  const { allowTitles, allowUrls } = principal.redactionPolicy;
  // Reuse the minimized session projection, never the raw inspector payload or a provider run.
  const policy = { ...saved, maxPacketBytes: Math.min(65536, saved.maxPacketBytes),
    fields: { ...saved.fields, windowTitles: allowTitles && saved.fields.windowTitles,
      minimizedUrlPaths: allowUrls && saved.fields.minimizedUrlPaths, rulePatterns: false },
    featureOverrides: {}, rememberedApprovals: [],
    watcherChoices: saved.watcherChoices?.filter((c) => !c.feature || c.feature === "mcp")
      .map((c) => c.feature ? { ...c, feature: "classify-rules" as const } : c),
  };
  const { signal, cleanup } = createResponseAbortSignal(reply);
  try {
    const result = await projectTimelinePacket({ ...read.deviceState, edited: read.edited,
      reportingTimeZone: options.reportingTimeZone, rules: repo?.listRules().rules ?? [],
      hiddenStrings: [...options.aiHiddenStrings, deviceId, read.evidence.device.hostname],
      readWatchers: options.activityWatchAdapter.readWatcherEvidence, signal,
      query: { deviceId, date, feature: "classify-rules", expectedRevision: saved.policyRevision },
      policy, providerId: null, model: null, now: options.now().getTime() });
    const latest = options.getRepositoryForRead();
    if ((latest?.getAiPolicy().policyRevision ?? 1) !== saved.policyRevision ||
        (latest?.getState().currentRevision ?? 0) !== read.deviceState.revision) {
      reply.code(409).send({ contractVersion: CONTRACT_VERSION, code: "revision-conflict", message: "Watcher permissions or activity changed. Read again." });
      return null;
    }
    const { packet, manifest } = result.preview;
    const times = principal.scopeSet.has("read:timeline") && policy.fields.clockTimes;
    const items = packet.sessions.flatMap((session) => {
      const bounds = times ? result.classificationBounds.get(session.handle) : undefined;
      return (session.watcherContext ?? []).flatMap((hint) => {
        const fields = permittedFields(hint, policy.fields.windowTitles, policy.fields.minimizedUrlPaths);
        return Object.keys(fields).length ? [{ session: session.handle, ...bounds, context: { ...hint, fields } }] : [];
      });
    });
    const page = items.slice(offset, offset + limit);
    return { date, offset, totalCount: items.length, items: page,
      truncated: offset + page.length < items.length || !!manifest.watcherLimited || manifest.compactedSessionCount > 0 || read.evidence.truncated };
  } finally { cleanup(); }
}
