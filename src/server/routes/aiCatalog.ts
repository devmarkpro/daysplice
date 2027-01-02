import { CORRECTIONS_PATH, correctionRequest } from "../../contracts/corrections.ts";
import { correctionQuery, previewCorrections } from "../../shared/corrections.ts";
import { planStarter, starterQuery } from "../../shared/starter.ts";
import type { FastifyInstance } from "fastify";
import {
  AI_STARTER_PATH, starterSchema, AI_CATALOG_GENERATE_PATH, AI_CATALOG_PATH, AI_CATALOG_REVIEW_PATH, catalogGenerationSchema, catalogOutputSchema,
  catalogReviewSchema, catalogScopeSchema, type CatalogResults, type CatalogScope,
} from "../../contracts/aiCatalog.ts";
import { CONTRACT_VERSION } from "../../contracts/index.ts";
import { catalogIssue } from "../../domain/aiCatalog.ts";
import { EMPTY_ORGANIZATION_FILTER } from "../../domain/index.ts";
import { AiPolicyConflict, type AiPacketPreviewStore } from "../../shared/aiPolicy.ts";
import { catalogDay, catalogResults, catalogRows, currentCatalogRows } from "../../shared/catalogSuggestions.ts";
import { catalogJsonSchema, catalogPrompt } from "../ai/prompts/catalog.v1.ts";
import { StorageRevisionConflictError } from "../storage/index.ts";
import { runApproved, type Rebuild } from "./aiBrief.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { sendInvalidRequest } from "./routeHelpers.ts";

export function registerCatalogRoutes(api: FastifyInstance, options: AiPolicyRouteOptions, previews: AiPacketPreviewStore, rebuild: Rebuild) {
  const enabled = () => {
    const { enabled, activeProvider } = options.aiService.getAiConfig().settings;
    return enabled && !!activeProvider;
  };
  const storedDay = (scope: CatalogScope) => ({ deviceId: scope.deviceId, date: catalogDay(scope, options.reportingTimeZone) });
  function results(scope: CatalogScope, extra: Pick<Partial<CatalogResults>, "error" | "created"> = {}) {
    const repo = options.getRepositoryForRead();
    const rows = repo?.readCatalog(storedDay(scope)) ?? [];
    const catalog = repo?.listOrganization() ?? { projects: [], categories: [] };
    return catalogResults(rows, scope, catalog, { enabled: enabled(), ...extra });
  }

  api.post(AI_CATALOG_PATH, async (request, reply) => {
    const scope = catalogScopeSchema.safeParse(request.body);
    if (!scope.success) return sendInvalidRequest(reply, "Choose a device and range.");
    return results(scope.data);
  });

  api.post(AI_CATALOG_GENERATE_PATH, async (request, reply) => {
    const parsed = catalogGenerationSchema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Check the preview.");
    const { approval, filter, ...scope } = parsed.data;
    return runApproved(request, reply, options, previews, rebuild, approval, {
      // The approved preview must describe exactly this range and filter, or the names would cite other groups.
      check(query) {
        const approved = query.filter ?? EMPTY_ORGANIZATION_FILTER;
        if (query.feature !== "name-catalog" || query.deviceId !== scope.deviceId || query.start !== scope.start ||
            query.end !== scope.end || approved.projectId !== filter.projectId || approved.categoryId !== filter.categoryId ||
            query.basis === "observed") throw new AiPolicyConflict("packet-changed");
      },
      schema: catalogOutputSchema,
      checkGrounding: catalogIssue,
      jsonSchemaString: catalogJsonSchema,
      prompt: catalogPrompt,
      async save(repo, source, data, run) {
        repo.proposeCatalog(await catalogRows(source, data, run.id, scope, repo.readCatalog(storedDay(scope))), run);
        return currentCatalogRows(results(scope), source);
      },
      fail: async (_repo, _source, error) => results(scope, { error }),
    });
  });

  api.post(CORRECTIONS_PATH, async (request, reply) => {
    const parsed = correctionRequest.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Choose a device and a correction.");
    const input = parsed.data;
    const now = options.now();
    const query = correctionQuery(input, options.reportingTimeZone, now.getTime());
    const source = await rebuild(query, reply);
    if (!source) return;
    const repo = options.getRepositoryForRead();
    const state = repo?.listDeviceState(input.deviceId, query);
    const { result, plan } = await previewCorrections(input, source, state?.revision ?? 0,
      repo?.recentCorrections(input.deviceId) ?? [], state?.fieldOverrides ?? [], now);
    source.assertCurrent();
    if (plan) {
      if (!repo || !state) throw new AiPolicyConflict("packet-changed");
      try {
        repo.applyAutopilot(plan.run, plan.changes, state.revision);
      } catch (error) {
        if (error instanceof StorageRevisionConflictError || error instanceof RangeError) throw new AiPolicyConflict("packet-changed");
        throw error;
      }
    }
    return result;
  });

  api.post(AI_STARTER_PATH, async (request, reply) => {
    const parsed = starterSchema.safeParse(request.body);
    if (!parsed.success || !enabled()) return sendInvalidRequest(reply, "Check the selected groups and provider.");
    const input = parsed.data;
    const source = await rebuild(starterQuery(input), reply);
    if (!source) return;
    const repo = await options.getRepositoryForWrite();
    const state = repo.listDeviceState(input.deviceId, { start: input.start, end: input.end });
    try {
      const plan = await planStarter(input, source, state.revision, state.fieldOverrides, options.now());
      source.assertCurrent();
      if (input.confirm) repo.applyAutopilot(plan.run, plan.changes, state.revision);
      return plan.result;
    } catch (error) {
      if (error instanceof StorageRevisionConflictError) throw new AiPolicyConflict("packet-changed");
      if (error instanceof RangeError) return sendInvalidRequest(reply, "Check the completed days and choose distinct active names.");
      throw error;
    }
  });

  api.post(AI_CATALOG_REVIEW_PATH, async (request, reply) => {
    const parsed = catalogReviewSchema.safeParse(request.body);
    if (!parsed.success) return sendInvalidRequest(reply, "Choose one suggestion to accept, or suggestions to dismiss.");
    const { action, ids, ...scope } = parsed.data;
    const repo = await options.getRepositoryForWrite();
    const selected = results(scope).items.filter((row) => ids.includes(row.id));
    const stale = () => reply.code(409).send({ contractVersion: CONTRACT_VERSION, code: "suggestion-stale",
      message: "The suggestions changed. Refresh them." });
    if (selected.length !== ids.length) return stale();
    try {
      const created = repo.resolveCatalog(selected, action, repo.getState().currentRevision);
      const row = selected[0];
      return results(scope, created && row ? {
        created: { field: row.field, id: created.id, name: created.name, color: created.color, condition: row.group.condition },
      } : {});
    } catch (error) {
      if (error instanceof StorageRevisionConflictError) return stale();
      if (error instanceof RangeError) return sendInvalidRequest(reply, error.message);
      throw error;
    }
  });
}
