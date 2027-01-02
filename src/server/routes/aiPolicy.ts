import type { FastifyInstance, FastifyReply } from "fastify";
import { pushCommand, pushPath, type PushRequest } from "../../contracts/webPush.ts";
import {
  AI_POLICY_ENDPOINT_PATH, AI_PACKETS_PREVIEW_ENDPOINT_PATH, AI_PACKETS_VERIFY_ENDPOINT_PATH,
  AI_RUNS_ENDPOINT_PATH, CONTRACT_VERSION, aiPacketPreviewRequestV1Schema, verifyAiPacketRequestV1Schema,
  putAiDisclosurePolicyRequestV1Schema, type AiPacketPreviewRequestV1,
} from "../../contracts/index.ts";
import { MAX_REPORT_RANGE_MS } from "../../domain/index.ts";
import { AiPacketPreviewStore, AiPolicyConflict, defaultAiPolicy, policyResponse, timelineQuery, type NarrativeReadBounds } from "../../shared/aiPolicy.ts";
import { projectTimelinePacket } from "../../shared/aiTimeline.ts";
import { registerBriefRoutes } from "./aiBrief.ts";
import { registerTitleRoutes } from "./aiTitles.ts";
import { registerAssignmentRoutes } from "./aiAssignments.ts";
import { registerCatalogRoutes } from "./aiCatalog.ts";
import type { ReportRouteOptions } from "./reports.ts";
import { rebuildNarrative, registerNarrativeRoutes } from "./aiNarrative.ts";
import type { AiService } from "../ai/index.ts";
import type { UiSessionManager } from "../auth/index.ts";
import type { TimelineStorageRepository } from "../storage/index.ts";
import { readEditedTimelineForQuery, sendInvalidRequest } from "./routeHelpers.ts";

export interface AiPolicyRouteOptions extends ReportRouteOptions {
  readonly webPush: PushRequest;
  readonly aiService: AiService;
  readonly uiSessions: UiSessionManager;
  readonly getRepositoryForWrite: () => Promise<TimelineStorageRepository>;
  readonly aiHiddenStrings: readonly string[];
}

export function registerAiPolicyRoutes(app: FastifyInstance, options: AiPolicyRouteOptions) {
  const previews = new AiPacketPreviewStore();
  const current = () => options.getRepositoryForRead()?.getAiPolicy() ?? defaultAiPolicy();
  const now = () => options.now().getTime();

  async function rebuild(query: AiPacketPreviewRequestV1, reply: FastifyReply, bounds?: NarrativeReadBounds) {
    if (query.period && query.basis) return rebuildNarrative({ period: query.period, deviceId: query.deviceId, basis: query.basis }, query.expectedRevision, reply, options, bounds);
    if (current().policyRevision !== query.expectedRevision) throw new AiPolicyConflict("packet-changed");
    const read = await readEditedTimelineForQuery(timelineQuery(query), reply, {
      ...options, maxRangeMs: Math.min(options.maxRangeMs, MAX_REPORT_RANGE_MS),
    });
    if (!read.ok) return null;
    const policy = current();
    if (policy.policyRevision !== query.expectedRevision) throw new AiPolicyConflict("packet-changed");
    const settings = options.aiService.getAiConfig().settings;
    const id = settings.activeProvider;
    const basis = query.basis ?? "edited";
    const { projects, categories, workBlocks } = read.deviceState;
    const scope = query.feature === "session-titles" && query.date ? { deviceId: query.deviceId, date: query.date } : null;
    const titles = () => scope ? options.getRepositoryForRead()?.listTitles(scope) ?? [] : [];
    const snapshot = titles();
    const result = await projectTimelinePacket({
      readWatchers: options.activityWatchAdapter.readWatcherEvidence,
      policy, query: { ...query, basis }, reportingTimeZone: options.reportingTimeZone,
      edited: read.edited, rules: options.getRepositoryForRead()?.listRules().rules ?? [],
      providerId: id, model: id ? settings.providers[id].model : null, now: now(),
      projects, categories, workBlocks, titles: snapshot,
      incomplete: [...read.evidence.incompleteRanges, ...(read.evidence.webIncompleteRanges ?? [])],
      hiddenStrings: [...options.aiHiddenStrings, read.deviceId, read.evidence.device.hostname],
    });
    const assertCurrent = () => {
      const latest = options.aiService.getAiConfig().settings;
      if (latest.activeProvider !== id || (id && latest.providers[id].model !== result.preview.model) ||
        current().policyRevision !== policy.policyRevision || (scope && JSON.stringify(titles()) !== JSON.stringify(snapshot)) ||
        (options.getRepositoryForRead()?.getState().currentRevision ?? 0) !== read.deviceState.revision) {
        throw new AiPolicyConflict("packet-changed");
      }
    };
    assertCurrent();
    return { ...result, assertCurrent };
  }

  void app.register(async (api) => {
    api.addHook("onRequest", async (request, reply) => {
      if (request.headers.authorization !== undefined) {
        return reply.code(403).send({ contractVersion: CONTRACT_VERSION, code: "forbidden", message: "Use a UI session." });
      }
      if (request.method === "GET" || request.method === "HEAD") {
        if (!options.uiSessions.getSessionFromRequest(request)) {
          return reply.code(401).send({ contractVersion: CONTRACT_VERSION, code: "unauthorized", message: "Sign in to Daysplice." });
        }
      } else {
        const auth = options.uiSessions.verifyMutationRequest(request);
        if (!auth.ok) return reply.code(auth.status).send({ contractVersion: CONTRACT_VERSION, code: auth.code, message: auth.message });
      }
    });
    api.setErrorHandler((error, _request, reply) => {
      if (!(error instanceof AiPolicyConflict)) throw error;
      return reply.code(409).send({ contractVersion: CONTRACT_VERSION, code: error.code, message: error.message });
    });
    api.post(pushPath, { bodyLimit: 8192 }, async (request, reply) => {
      const parsed = pushCommand.safeParse(request.body);
      if (!parsed.success) return sendInvalidRequest(reply, "Check your browser's push subscription.");
      try {
        return await options.webPush(parsed.data);
      } catch {
        return reply.code(500).send({ contractVersion: CONTRACT_VERSION, code: "internal-error", message: "Web Push storage is unavailable." });
      }
    });
    registerBriefRoutes(api, options, previews, rebuild);
    registerNarrativeRoutes(api, options, previews, rebuild);
    registerTitleRoutes(api, options, previews, rebuild);
    registerAssignmentRoutes(api, options, previews, rebuild);
    registerCatalogRoutes(api, options, previews, rebuild);
    api.get(AI_POLICY_ENDPOINT_PATH, async () => policyResponse(current()));
    api.put(AI_POLICY_ENDPOINT_PATH, async (request, reply) => {
      const parsed = putAiDisclosurePolicyRequestV1Schema.safeParse(request.body);
      if (!parsed.success) return sendInvalidRequest(reply, "Check the fields and exclusions in your AI data settings.");
      return (await options.getRepositoryForWrite()).putAiPolicy(parsed.data);
    });
    api.post(AI_PACKETS_PREVIEW_ENDPOINT_PATH, async (request, reply) => {
      const parsed = aiPacketPreviewRequestV1Schema.safeParse(request.body);
      if (!parsed.success) return sendInvalidRequest(reply, "Choose a feature, device and date or range.");
      const session = options.uiSessions.getSessionFromRequest(request);
      if (!session) throw new AiPolicyConflict("packet-expired");
      const result = await rebuild(parsed.data, reply);
      if (!result) return reply;
      const { preview } = result;
      previews.register(session.sessionId, parsed.data, preview, "bounds" in result ? result.bounds : undefined);
      return preview;
    });
    api.post(AI_PACKETS_VERIFY_ENDPOINT_PATH, async (request, reply) => {
      const parsed = verifyAiPacketRequestV1Schema.safeParse(request.body);
      if (!parsed.success) return sendInvalidRequest(reply, "Check the preview receipt.");
      const session = options.uiSessions.getSessionFromRequest(request);
      if (!session) throw new AiPolicyConflict("packet-expired");
      const binding = previews.consume(session.sessionId, parsed.data, now());
      const result = await rebuild(binding.query, reply, binding.bounds);
      if (!result) return reply;
      const { preview } = result;
      const repo = await options.getRepositoryForWrite();
      result.assertCurrent();
      binding.verify(preview, now());
      return repo.rememberAiPreview(preview, parsed.data.remember);
    });
    api.get(AI_RUNS_ENDPOINT_PATH, async () => options.getRepositoryForRead()?.listAiRuns() ??
      { contractVersion: CONTRACT_VERSION, totalCount: 0, runs: [] });
    api.delete(AI_RUNS_ENDPOINT_PATH, async () => ({
      contractVersion: CONTRACT_VERSION, removedCount: options.getRepositoryForRead()?.clearAiRuns() ?? 0,
    }));
  });
}
