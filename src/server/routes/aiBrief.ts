import type { FastifyInstance, FastifyReply } from "fastify";
import { AI_BRIEF_PATH, AI_GENERATE_BRIEF_PATH, aiBriefScopeV1Schema, aiBriefV1Schema, generateBriefV1Schema } from "../../contracts/aiBrief.ts";
import type { AiPacketPreviewRequestV1 } from "../../contracts/aiPolicy.ts";
import { validateBrief } from "../../domain/aiGrounding.ts";
import { AiPolicyConflict, type AiPacketPreviewStore } from "../../shared/aiPolicy.ts";
import { digestJson } from "../../shared/aiPreview.ts";
import type { PacketProjection } from "../../shared/aiTimeline.ts";
import { briefRun, makeBrief, savedBrief, verifyBriefScope } from "../../shared/brief.ts";
import { briefJsonSchema, briefPrompt } from "../ai/prompts/brief.v1.ts";
import { createAiRunError } from "../ai/index.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { createResponseAbortSignal, sendInvalidRequest } from "./routeHelpers.ts";

type Rebuild = (query: AiPacketPreviewRequestV1, reply: FastifyReply) => Promise<(PacketProjection & { assertCurrent(): void }) | null>;

// Registered only inside the UI-session and CSRF protected AI plugin.
export function registerBriefRoutes(api: FastifyInstance, options: AiPolicyRouteOptions, previews: AiPacketPreviewStore, rebuild: Rebuild) {
  const settings = () => options.aiService.getAiConfig().settings;
  const now = () => options.now().getTime();
  api.post(AI_BRIEF_PATH, async (request, reply) => {
    const parsed = aiBriefScopeV1Schema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Choose a device and day.");
    const expectedRevision = options.getRepositoryForRead()?.getAiPolicy().policyRevision ?? 1;
    const source = await rebuild({ ...parsed.data, feature: "daily-brief", basis: "edited", expectedRevision }, reply);
    if (!source) return reply;
    return savedBrief(options.getRepositoryForRead()?.getBrief(source.key) ?? null, source,
      settings().enabled && !!source.preview.providerId);
  });

  api.post(AI_GENERATE_BRIEF_PATH, async (request, reply) => {
    const parsed = generateBriefV1Schema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Check the preview and writing preferences.");
    const session = options.uiSessions.getSessionFromRequest(request);
    if (!session) throw new AiPolicyConflict("packet-expired");
    const { approval, style } = parsed.data;
    const binding = previews.consume(session.sessionId, approval, now());
    verifyBriefScope(binding.query, parsed.data);
    const { signal, cleanup } = createResponseAbortSignal(reply);
    try {
      const source = await rebuild(binding.query, reply);
      if (!source) return reply;
      const { preview, key } = source;
      const { providerId, model, packet } = preview;
      if (!providerId || providerId === "demo" || !model || !settings().enabled) {
        return sendInvalidRequest(reply, "Enable a provider in Settings → AI & MCP.");
      }
      if (!packet.sessions.length) return sendInvalidRequest(reply, "There are no included sessions for this day.");
      const repo = await options.getRepositoryForWrite();
      const beforeSend = () => {
        source.assertCurrent();
        binding.verify(preview, now());
        if (!settings().enabled) throw new AiPolicyConflict("packet-changed");
        if (options.uiSessions.getSessionFromRequest(request)?.sessionId !== session.sessionId) {
          throw new AiPolicyConflict("packet-expired");
        }
      };
      beforeSend();
      if (approval.remember !== preview.rememberedApprovalActive) repo.rememberAiPreview(preview, approval.remember);
      const outputSchema = aiBriefV1Schema.refine((data) => validateBrief(data, packet) !== null);
      for (const repair of [false, true]) {
        beforeSend();
        const result = await options.aiService.runStructured({ providerId, model, signal, beforeSend,
          priority: "interactive", outputSchema, jsonSchemaString: briefJsonSchema, promptText: briefPrompt(packet, style, repair) });
        const { runId, providerVersion, effort, latencyMs, completedAt } = result.envelope;
        const outputHash = result.ok ? await digestJson(result.data) : null;
        const error = signal.aborted ? createAiRunError("cancelled", providerId) : result.ok ? null : result.error;
        const run = briefRun(source, { id: runId, providerVersion, effort, latencyMs, createdAt: completedAt,
          outputHash: error ? null : outputHash, errorCode: error?.code ?? null,
          status: !error ? "ok" : error.code === "cancelled" ? "cancelled" : "error" });
        if (result.ok && !error) {
          const artifact = makeBrief(source, result.data, run);
          try { source.assertCurrent(); } catch (cause) { repo.recordAiRun(run); throw cause; }
          repo.saveBrief(key, artifact, run);
          return savedBrief(artifact, source, true);
        }
        repo.recordAiRun(run);
        if (error?.code !== "invalid-output" || repair) return savedBrief(repo.getBrief(key), source, true, error);
      }
      throw new Error("Unexpected brief retry state.");
    } finally { cleanup(); }
  });
}
