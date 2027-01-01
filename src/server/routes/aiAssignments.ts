import type { FastifyInstance, FastifyReply } from "fastify";
import { aiBriefScopeV1Schema, type AiBriefScopeV1 } from "../../contracts/aiBrief.ts";
import { AI_ASSIGNMENTS_PATH, AI_ASSIGNMENTS_APPLY_PATH, AI_ASSIGNMENTS_GENERATE_PATH, assignmentGenerationSchema,
  assignmentOutputSchema, assignmentReviewSchema, type AssignmentResults } from "../../contracts/aiAssignments.ts";
import { CONTRACT_VERSION, type AiRunErrorV1 } from "../../contracts/index.ts";
import { planAssignments, validClassification } from "../../domain/aiSuggestions.ts";
import { AiPolicyConflict, type AiPacketPreviewStore } from "../../shared/aiPolicy.ts";
import { assignmentResults, assignmentRows, sampleQuery } from "../../shared/assignments.ts";
import { classifyJsonSchema, classifyPrompt } from "../ai/prompts/classify.v1.ts";
import { runApproved, type Rebuild } from "./aiBrief.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { computeRulesDryRunPreview, sendInvalidRequest } from "./routeHelpers.ts";
import { StorageRevisionConflictError } from "../storage/index.ts";

export function registerAssignmentRoutes(api: FastifyInstance, options: AiPolicyRouteOptions, previews: AiPacketPreviewStore, rebuild: Rebuild) {
  const enabled = () => {
    const { enabled, activeProvider } = options.aiService.getAiConfig().settings;
    return enabled && !!activeProvider;
  };
  const empty = (changed = 0, error: AiRunErrorV1 | null = null): AssignmentResults => ({
    contractVersion: CONTRACT_VERSION, items: [], changed, enabled: enabled(), error,
  });
  async function inspect({ deviceId, date }: AiBriefScopeV1, reply: FastifyReply) {
    const repo = options.getRepositoryForRead();
    const rows = repo?.readAssignments({ deviceId, date }) ?? [];
    if (!rows.some((r) => r.status === "pending")) return null;
    const source = await rebuild({ deviceId, date, feature: "classify-rules", basis: "edited",
      expectedRevision: repo?.getAiPolicy().policyRevision ?? 1 }, reply);
    if (!source) return null;
    const result = await assignmentResults(source, rows, async (rule) => {
      const existing = source.rules.map((r) => ({ id: r.id, name: r.name, priority: r.priority, matchMode: r.matchMode,
        enabled: r.enabled, conditions: [...r.conditions], projectId: r.projectId, categoryId: r.categoryId }));
      const computed = await computeRulesDryRunPreview({ query: sampleQuery(source, options.maxRangeMs), rules: [...existing, rule], maxExamples: 5 }, reply, options);
      if (!computed.ok) throw new AiPolicyConflict("packet-changed");
      return computed.preview;
    }, enabled(), options.maxRangeMs);
    source.assertCurrent();
    return { source, result };
  }
  api.post(AI_ASSIGNMENTS_PATH, async (request, reply) => {
    const scope = aiBriefScopeV1Schema.safeParse(request.body);
    if (!scope.success) return sendInvalidRequest(reply, "Choose a device and date.");
    const view = await inspect(scope.data, reply);
    return reply.sent ? reply : view?.result ?? empty();
  });
  api.post(AI_ASSIGNMENTS_GENERATE_PATH, async (request, reply) => {
    const parsed = assignmentGenerationSchema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Check the preview.");
    const scope = parsed.data;
    return runApproved(request, reply, options, previews, rebuild, scope.approval, {
      check(query) {
        if (query.feature !== "classify-rules" || query.deviceId !== scope.deviceId || query.date !== scope.date ||
            query.basis === "observed") throw new AiPolicyConflict("packet-changed");
      },
      schema: (source) => assignmentOutputSchema.refine((output) => validClassification(output, source.preview.packet)),
      jsonSchemaString: classifyJsonSchema,
      prompt: (source, repair) => classifyPrompt(source.preview.packet, repair),
      async save(repo, source, data, run) {
        const items = await assignmentRows(source, data, run.id, repo.readAssignments(scope));
        repo.proposeAssignments(items, run);
        const view = await inspect(scope, reply);
        return view?.result ?? empty();
      },
      fail: async (_repo, _source, error) => empty(0, error),
    });
  });
  api.post(AI_ASSIGNMENTS_APPLY_PATH, async (request, reply) => {
    const parsed = assignmentReviewSchema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Select assignments or confirm one rule for all history.");
    const { action, ids, previewHash } = parsed.data;
    const repo = await options.getRepositoryForWrite();
    const view = await inspect(parsed.data, reply);
    if (reply.sent) return reply;
    const selected = view?.result.items.filter((row) => ids.includes(row.id)) ?? [];
    if (!view || selected.length !== ids.length || (action === "assign" && selected.some((s) => s.rule)) ||
        (action === "apply-rule" && selected[0]?.sample?.previewHash !== previewHash)) {
      return reply.code(409).send({ contractVersion: CONTRACT_VERSION, code: "suggestion-stale", message: "The underlying data changed. Refresh suggestions." });
    }
    view.source.assertCurrent();
    try {
      const ranges = action === "assign" ? planAssignments(selected, view.source.spans) : [];
      repo.resolveAssignments(selected, repo.getState().currentRevision, ranges, action === "dismiss");
    }
    catch (error) {
      if (error instanceof StorageRevisionConflictError) return reply.code(409).send({ contractVersion: CONTRACT_VERSION,
        code: "suggestion-stale", message: "The assignments changed. Refresh the suggestions." });
      if (error instanceof RangeError) return sendInvalidRequest(reply, error.message);
      throw error;
    }
    return empty(selected.length);
  });
}
