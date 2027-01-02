import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import type { AiRunLedgerRecordV1, AiRunErrorV1, VerifyAiPacketRequestV1 } from "../../contracts/index.ts";
import type { TimelineStorageRepository } from "../storage/index.ts";
import { AI_BRIEF_PATH, AI_GENERATE_BRIEF_PATH, aiBriefScopeV1Schema, aiBriefV1Schema, generateBriefV1Schema } from "../../contracts/aiBrief.ts";
import type { AiPacketPreviewRequestV1, AiPacketV1 } from "../../contracts/aiPolicy.ts";
import { checkBrief, type GroundingIssue } from "../../domain/aiGrounding.ts";
import { AiPolicyConflict, type AiPacketPreviewStore, type NarrativeReadBounds } from "../../shared/aiPolicy.ts";
import { digestJson } from "../../shared/aiPreview.ts";
import type { PacketProjection } from "../../shared/aiTimeline.ts";
import { briefRun, makeBrief, savedBrief, verifyBriefScope } from "../../shared/brief.ts";
import { briefJsonSchema, briefPrompt } from "../ai/prompts/brief.v1.ts";
import { outputIssues } from "../ai/outputIssues.ts";
import { createAiRunError } from "../ai/index.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { createResponseAbortSignal, sendInvalidRequest } from "./routeHelpers.ts";

export type Rebuild = (query: AiPacketPreviewRequestV1, reply: FastifyReply, bounds?: NarrativeReadBounds) => Promise<(PacketProjection & { assertCurrent(): void }) | null>;

// Registered only inside the UI-session and CSRF protected AI plugin.
export function registerBriefRoutes(api: FastifyInstance, options: AiPolicyRouteOptions, previews: AiPacketPreviewStore, rebuild: Rebuild) {
  const settings = () => options.aiService.getAiConfig().settings;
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
    const { approval, style } = parsed.data;
    return runApproved(request, reply, options, previews, rebuild, approval, {
      check: (query) => verifyBriefScope(query, parsed.data),
      schema: aiBriefV1Schema,
      checkGrounding: (data, packet) => checkBrief(data, packet).issue,
      jsonSchemaString: briefJsonSchema,
      prompt: (packet) => briefPrompt(packet, style),
      save(repo, source, data, run) {
        const artifact = makeBrief(source, data, run);
        repo.saveBrief(source.key, artifact, run);
        return savedBrief(artifact, source, true);
      },
      fail: (repo, source, error) => savedBrief(repo.getBrief(source.key), source, true, error),
    });
  });
}

export async function runApproved<T, R>(request: FastifyRequest, reply: FastifyReply, options: AiPolicyRouteOptions,
  previews: AiPacketPreviewStore, rebuild: Rebuild, approval: VerifyAiPacketRequestV1, feature: {
    check(query: AiPacketPreviewRequestV1): void;
    schema: z.ZodType<T>;
    checkGrounding(data: T, packet: AiPacketV1): GroundingIssue | null;
    jsonSchemaString: string;
    prompt(packet: AiPacketV1): string;
    save(repo: TimelineStorageRepository, source: PacketProjection, data: T, run: AiRunLedgerRecordV1): R;
    fail(repo: TimelineStorageRepository, source: PacketProjection, error: AiRunErrorV1 | null): R;
  }) {
    const now = () => options.now().getTime();
    const settings = () => options.aiService.getAiConfig().settings;
    const session = options.uiSessions.getSessionFromRequest(request);
    if (!session) throw new AiPolicyConflict("packet-expired");
    const binding = previews.consume(session.sessionId, approval, now());
    feature.check(binding.query);
    const { signal, cleanup } = createResponseAbortSignal(reply);
    try {
      const source = await rebuild(binding.query, reply, binding.bounds);
      if (!source) return reply;
      const { preview } = source;
      const { providerId, model, packet } = preview;
      if (!providerId || providerId === "demo" || !model || !settings().enabled) {
        return sendInvalidRequest(reply, "Enable a provider in Settings → AI & MCP.");
      }
      if (!packet.sessions.length && !packet.evidence?.length && !packet.groups?.length) {
        return sendInvalidRequest(reply, "There is no included activity to send for this range.");
      }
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
      const prompt = feature.prompt(packet);
      let promptText = prompt;
      for (const repair of [false, true]) {
        beforeSend();
        const result = await options.aiService.runStructured({ providerId, model, signal, beforeSend,
          priority: "interactive", outputSchema: feature.schema, checkGrounding: (data) => feature.checkGrounding(data, packet),
          jsonSchemaString: feature.jsonSchemaString, promptText });
        const { runId, providerVersion, effort, latencyMs, completedAt } = result.envelope;
        const outputHash = result.ok ? await digestJson(result.data) : null;
        const error = signal.aborted ? createAiRunError("cancelled", providerId) : result.ok ? null : result.error;
        const run = briefRun(source, { id: runId, providerVersion, effort, latencyMs, createdAt: completedAt,
          outputHash: error ? null : outputHash, errorCode: error?.code ?? null,
          status: !error ? "ok" : error.code === "cancelled" ? "cancelled" : "error" });
        if (result.ok && !error) {
          try { source.assertCurrent(); } catch (cause) { repo.recordAiRun(run); throw cause; }
          return feature.save(repo, source, result.data, run);
        }
        repo.recordAiRun(run);
        if (result.ok || error?.code !== "invalid-output") return feature.fail(repo, source, error);
        const issue = outputIssues[result.outputIssue ?? "schema"];
        if (repair) {
          return feature.fail(repo, source, createAiRunError("invalid-output", providerId, {
            message: issue.message,
            guidance: "Daysplice tried twice and discarded both responses. Try again or choose another model in Settings.",
          }));
        }
        promptText = `The previous response failed validation. ${issue.repair}\n${prompt}`;
      }
      throw new Error("Unexpected AI retry state.");
    } finally { cleanup(); }
}
