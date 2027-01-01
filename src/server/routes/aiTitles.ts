import type { FastifyInstance, FastifyReply } from "fastify";
import { aiBriefScopeV1Schema, type AiBriefScopeV1 } from "../../contracts/aiBrief.ts";
import { AI_TITLES_PATH, AI_TITLES_GENERATE_PATH, AI_TITLES_REVIEW_PATH,
  titleGenerationSchema, titleOutputSchema, titleReviewSchema } from "../../contracts/aiTitles.ts";
import { CONTRACT_VERSION } from "../../contracts/index.ts";
import { validateTitleOutput } from "../../domain/aiTitles.ts";
import type { AiPacketPreviewStore } from "../../shared/aiPolicy.ts";
import { titleResults, titleRows, verifyTitleScope } from "../../shared/titles.ts";
import { titlesJsonSchema, titlesPrompt } from "../ai/prompts/titles.v1.ts";
import { runApproved, type Rebuild } from "./aiBrief.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { sendInvalidRequest } from "./routeHelpers.ts";

export function registerTitleRoutes(api: FastifyInstance, options: AiPolicyRouteOptions, previews: AiPacketPreviewStore, rebuild: Rebuild) {
  const enabled = () => {
    const settings = options.aiService.getAiConfig().settings;
    return settings.enabled && !!settings.activeProvider;
  };
  function project({ date, deviceId }: AiBriefScopeV1, reply: FastifyReply) {
    const expectedRevision = options.getRepositoryForRead()?.getAiPolicy().policyRevision ?? 1;
    return rebuild({ deviceId, date, feature: "session-titles", basis: "edited", expectedRevision }, reply);
  }
  api.post(AI_TITLES_PATH, async (request, reply) => {
    const scope = aiBriefScopeV1Schema.safeParse(request.body);
    if (!scope.success) return sendInvalidRequest(reply, "Choose a device and date.");
    const rows = options.getRepositoryForRead()?.listTitles(scope.data) ?? [];
    if (!rows.some((r) => r.status === "pending")) return titleResults([], [], enabled());
    const source = await project(scope.data, reply);
    return source ? titleResults(options.getRepositoryForRead()?.listTitles(scope.data) ?? [], source.targets, enabled()) : reply;
  });
  api.post(AI_TITLES_GENERATE_PATH, async (request, reply) => {
    const parsed = titleGenerationSchema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Check the preview.");
    const scope = parsed.data;
    return runApproved(request, reply, options, previews, rebuild, scope.approval, {
      check: (query) => verifyTitleScope(query, scope),
      schema: (source) => titleOutputSchema.refine((output) => validateTitleOutput(output, source.preview.packet)),
      jsonSchemaString: titlesJsonSchema,
      prompt: (source, repair) => titlesPrompt(source.preview.packet, repair),
      save(repo, source, data, run) {
        const rows = titleRows(source, data, run.id);
        repo.saveTitles(rows, run);
        return titleResults(repo.listTitles(scope), source.targets, true);
      },
      fail: (repo, source, error) => titleResults(repo.listTitles(scope), source.targets, true, 0, error),
    });
  });
  api.post(AI_TITLES_REVIEW_PATH, async (request, reply) => {
    const parsed = titleReviewSchema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Select a suggestion and check its title.");
    const repo = await options.getRepositoryForWrite();
    const source = await project(parsed.data, reply);
    if (!source) return reply;
    source.assertCurrent();
    try {
      const changed = repo.reviewTitles(parsed.data, source.targets, repo.getState().currentRevision);
      if (!changed) return reply.code(409).send({ contractVersion: CONTRACT_VERSION, code: "suggestion-stale",
        message: "The selected work changed. Refresh the suggestions." });
      return titleResults(repo.listTitles(parsed.data), source.targets, enabled(), changed);
    } catch (cause) {
      if (cause instanceof RangeError) return sendInvalidRequest(reply, cause.message);
      throw cause;
    }
  });
}
