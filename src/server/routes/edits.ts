import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import {
  approveAgentProposalRequestV1Schema,
  batchAssignRequestV1Schema,
  CONTRACT_VERSION,
  convertWorkBlockToEntryRequestV1Schema,
  correctCapturedSpanRequestV1Schema,
  createCategoryRequestV1Schema,
  createManualEntryRequestV1Schema,
  createProjectRequestV1Schema,
  createWorkBlockRequestV1Schema,
  deleteManualEntryRequestV1Schema,
  deleteSpanFieldOverrideRequestV1Schema,
  deleteWorkBlockRequestV1Schema,
  EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
  EDIT_CATEGORIES_ENDPOINT_PATH,
  EDIT_CORRECT_ENDPOINT_PATH,
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_ENTRIES_MERGE_ENDPOINT_PATH,
  EDIT_HIDE_ENDPOINT_PATH,
  EDIT_ORGANIZATION_ENDPOINT_PATH,
  EDIT_OVERRIDES_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_PROPOSALS_ENDPOINT_PATH,
  EDIT_RESTORE_ENDPOINT_PATH,
  EDIT_REVISIONS_ENDPOINT_PATH,
  EDIT_RULES_ENDPOINT_PATH,
  EDIT_RULES_PREVIEW_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  hideCapturedSpanRequestV1Schema,
  MCP_DEFAULT_PROPOSAL_LIST_LIMIT,
  MCP_MAX_CATALOG_LIMIT,
  MCP_MAX_PENDING_PROPOSALS,
  mergeEntriesRequestV1Schema,
  mergeWorkBlocksRequestV1Schema,
  parseApiErrorResponseV1,
  parseApproveAgentProposalResponseV1,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseOrganizationResponseV1,
  parseRejectAgentProposalResponseV1,
  parseRevisionsResponseV1,
  parseRulesPreviewResponseV1,
  parseRulesResponseV1,
  parseUiAgentProposalsResponseV1,
  previewRulesRequestV1Schema,
  rejectAgentProposalRequestV1Schema,
  repairCorrectionsToWorkBlocksRequestV1Schema,
  replaceRulesRequestV1Schema,
  restoreCorrectionRequestV1Schema,
  setSpanFieldOverrideRequestV1Schema,
  splitEntryRequestV1Schema,
  splitWorkBlockRequestV1Schema,
  timelineHttpQueryV1Schema,
  undoRevisionRequestV1Schema,
  updateCategoryRequestV1Schema,
  updateManualEntryRequestV1Schema,
  updateProjectRequestV1Schema,
  updateWorkBlockRequestV1Schema,
  type EditedTimelineResponseV1,
  type EditMutationResponseV1,
  type OrganizationResponseV1,
  type RevisionsResponseV1,
  type RulesPreviewResponseV1,
  type RulesResponseV1,
  type UiAgentProposalsResponseV1,
} from "../../contracts/index.ts";
import {
  computeEvidenceFingerprintForRange,
  createDefaultGlobalCategories,
  findRepairableLegacyCorrections,
  parseIsoInstantMs,
  type EvidenceFingerprint,
} from "../../domain/index.ts";
import type { ActivityWatchAdapter } from "../activitywatch/index.ts";
import type { McpTokenManager, UiSessionManager } from "../auth/index.ts";
import {
  constantTimeHexEqual,
  type RepositoryMutationResult,
  type TimelineStorageRepository,
} from "../storage/index.ts";
import {
  computeRulesDryRunPreview,
  getOptionalWebIncompleteRangesField,
  readEditedTimelineForQuery,
  readObservedTimelineForQuery,
  sendAdapterError,
  sendInvalidRequest,
  sendStorageError,
  verifyLiveSampleEvidenceHash,
} from "./routeHelpers.ts";

export interface EditRouteOptions {
  readonly reportingTimeZone: string;
  readonly activityWatchAdapter: ActivityWatchAdapter;
  readonly uiSessions: UiSessionManager;
  readonly mcpTokens?: McpTokenManager;
  readonly getRepositoryForRead: () => TimelineStorageRepository | null;
  readonly getRepositoryForWrite: () => Promise<TimelineStorageRepository>;
}

const SAFE_PROPOSAL_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function extractValidProposalId(rawId: string | undefined): string | null {
  if (typeof rawId !== "string") {
    return null;
  }
  const trimmed = rawId.trim();
  return SAFE_PROPOSAL_ID_RE.test(trimmed) ? trimmed : null;
}

function formatMutationPayload(result: RepositoryMutationResult): EditMutationResponseV1 {
  return parseEditMutationResponseV1({
    contractVersion: CONTRACT_VERSION,
    revision: result.revision,
    operation: result.operation,
    entry: result.entry,
    hiddenSpan: result.hiddenSpan,
    ...(result.project !== undefined ? { project: result.project } : {}),
    ...(result.category !== undefined ? { category: result.category } : {}),
    ...(result.fieldOverride !== undefined ? { fieldOverride: result.fieldOverride } : {}),
    ...(result.workBlock !== undefined ? { workBlock: result.workBlock } : {}),
    affectedEntryIds: [...result.affectedEntryIds],
    affectedHiddenSpanIds: [...result.affectedHiddenSpanIds],
    ...(result.affectedWorkBlockIds !== undefined
      ? { affectedWorkBlockIds: [...result.affectedWorkBlockIds] }
      : {}),
    canUndo: result.canUndo,
  });
}

async function runValidatedMutation<TBody>(
  options: EditRouteOptions,
  reply: FastifyReply,
  schema: z.ZodType<TBody>,
  invalidMessage: string,
  successStatus: 200 | 201,
  execute: (repo: TimelineStorageRepository, data: TBody) => RepositoryMutationResult,
  rawBody: unknown,
): Promise<EditMutationResponseV1 | FastifyReply> {
  const parsed = schema.safeParse(rawBody);
  if (!parsed.success) {
    return sendInvalidRequest(reply, invalidMessage);
  }

  try {
    const repo = await options.getRepositoryForWrite();
    const result = execute(repo, parsed.data);
    return reply.code(successStatus).send(formatMutationPayload(result));
  } catch (error: unknown) {
    return sendStorageError(reply, error);
  }
}

async function handleGetEditedTimeline(
  options: EditRouteOptions,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<EditedTimelineResponseV1 | FastifyReply> {
  const parsedQuery = timelineHttpQueryV1Schema.safeParse(request.query);
  if (!parsedQuery.success) {
    return sendInvalidRequest(reply, "Invalid timeline query parameters.");
  }

  const read = await readEditedTimelineForQuery(parsedQuery.data, reply, options);
  if (!read.ok) {
    return read.reply;
  }

  return parseEditedTimelineResponseV1({
    contractVersion: CONTRACT_VERSION,
    reportingTimeZone: options.reportingTimeZone,
    device: read.evidence.device,
    query: read.responseQuery,
    range: {
      start: read.observed.rangeStart,
      end: read.observed.rangeEnd,
      durationMs: read.observed.rangeDurationMs,
    },
    state: read.evidence.state,
    truncated: read.evidence.truncated,
    incompleteRanges: read.evidence.incompleteRanges,
    ...getOptionalWebIncompleteRangesField(read.evidence),
    revision: read.deviceState.revision,
    canUndo: read.deviceState.canUndo,
    projects: read.deviceState.projects,
    categories: read.deviceState.categories,
    observed: {
      basis: "observed",
      spans: read.observed.spans,
      totals: read.observed.totals,
    },
    edited: {
      basis: "edited",
      spans: read.edited.spans,
      totals: read.edited.totals,
      entries: read.deviceState.entries,
      hiddenSpans: read.deviceState.hiddenSpans,
      fieldOverrides: read.deviceState.fieldOverrides,
      workBlocks: read.deviceState.workBlocks,
    },
  });
}

function handleGetOrganization(options: EditRouteOptions): OrganizationResponseV1 {
  const repo = options.getRepositoryForRead();
  if (repo === null) {
    return parseOrganizationResponseV1({
      contractVersion: CONTRACT_VERSION,
      revision: 0,
      canUndo: false,
      projects: [],
      categories: createDefaultGlobalCategories(),
    });
  }
  const state = repo.listOrganization();
  return parseOrganizationResponseV1({
    contractVersion: CONTRACT_VERSION,
    revision: state.revision,
    canUndo: state.canUndo,
    projects: state.projects,
    categories: state.categories,
  });
}

function handleGetRevisions(options: EditRouteOptions): RevisionsResponseV1 {
  const repo = options.getRepositoryForRead();
  if (repo === null) {
    return parseRevisionsResponseV1({
      contractVersion: CONTRACT_VERSION,
      currentRevision: 0,
      canUndo: false,
      revisions: [],
    });
  }
  const state = repo.listRevisions();
  return parseRevisionsResponseV1({
    contractVersion: CONTRACT_VERSION,
    currentRevision: state.currentRevision,
    canUndo: state.canUndo,
    revisions: state.revisions,
  });
}

function handleGetRules(options: EditRouteOptions): RulesResponseV1 {
  const repo = options.getRepositoryForRead();
  if (repo === null) {
    return parseRulesResponseV1({
      contractVersion: CONTRACT_VERSION,
      revision: 0,
      canUndo: false,
      rules: [],
    });
  }
  const state = repo.listRules();
  return parseRulesResponseV1({
    contractVersion: CONTRACT_VERSION,
    revision: state.revision,
    canUndo: state.canUndo,
    rules: state.rules,
  });
}

async function handlePreviewRules(
  options: EditRouteOptions,
  request: FastifyRequest,
  reply: FastifyReply,
): Promise<RulesPreviewResponseV1 | FastifyReply> {
  const parsed = previewRulesRequestV1Schema.safeParse(request.body);
  if (!parsed.success) {
    return sendInvalidRequest(reply, "Invalid rules preview payload.");
  }

  const computed = await computeRulesDryRunPreview(
    {
      query: parsed.data.query,
      rules: parsed.data.rules,
      ...(parsed.data.maxExamples !== undefined ? { maxExamples: parsed.data.maxExamples } : {}),
    },
    reply,
    options,
  );
  if (!computed.ok) {
    return computed.reply;
  }

  return parseRulesPreviewResponseV1({
    contractVersion: CONTRACT_VERSION,
    reportingTimeZone: computed.dryRun.reportingTimeZone,
    deviceId: computed.dryRun.deviceId,
    baseRevision: computed.dryRun.baseRevision,
    range: computed.dryRun.range,
    validation: computed.preview.validation,
    summary: computed.dryRun.summary,
    examples: [...computed.dryRun.examples],
  });
}

function extractValidEntryId(rawId: string): string | null {
  const trimmed = rawId.trim();
  return trimmed.length > 0 && trimmed.length <= 128 ? trimmed : null;
}

export function registerEditRoutes(app: FastifyInstance, options: EditRouteOptions): void {
  app.get(EDITED_TIMELINE_ENDPOINT_PATH, (request, reply) =>
    handleGetEditedTimeline(options, request, reply),
  );

  app.get(EDIT_REVISIONS_ENDPOINT_PATH, async () => handleGetRevisions(options));

  app.get(EDIT_ORGANIZATION_ENDPOINT_PATH, async () => handleGetOrganization(options));

  app.get(EDIT_RULES_ENDPOINT_PATH, async () => handleGetRules(options));

  // Reading pending agent proposals and their preview hashes requires an authenticated UI session
  // and rejects Bearer/MCP tokens and anonymous callers.
  app.get(
    EDIT_PROPOSALS_ENDPOINT_PATH,
    async (request, reply): Promise<UiAgentProposalsResponseV1 | FastifyReply> => {
      if (request.headers.authorization !== undefined) {
        return reply.code(403).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "forbidden",
            message: "Bearer and MCP tokens are not permitted on UI approval routes.",
          }),
        );
      }

      const session = options.uiSessions.getSessionFromRequest(request);
      if (session === null) {
        return reply.code(401).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "unauthorized",
            message: "An authenticated UI session is required to review agent proposals.",
          }),
        );
      }

      const repo = options.getRepositoryForRead();
      if (repo === null) {
        return parseUiAgentProposalsResponseV1({
          contractVersion: CONTRACT_VERSION,
          currentRevision: 0,
          canUndo: false,
          pendingCount: 0,
          proposals: [],
        });
      }

      // Fetch active pending proposals separately from recent history so create+cancel floods
      // can never shadow older pending proposals from the UI approval panel.
      const pendingState = repo.listAgentProposals({
        status: "pending",
        limit: MCP_MAX_PENDING_PROPOSALS,
      });
      const recentState = repo.listAgentProposals({
        limit: MCP_DEFAULT_PROPOSAL_LIST_LIMIT,
      });
      const seenIds = new Set<string>();
      const mergedProposals = [];
      for (const item of [...pendingState.proposals, ...recentState.proposals]) {
        if (seenIds.has(item.id)) {
          continue;
        }
        seenIds.add(item.id);
        // Strip heavy rulesPreview examples/proposedRules from resolved history rows so periodic
        // UI badge polling stays lightweight while pending cards keep full review details.
        if (item.status !== "pending" && item.preview.rulesPreview !== undefined) {
          const { rulesPreview: _omittedResolvedPreview, ...compactPreview } = item.preview;
          mergedProposals.push({ ...item, preview: compactPreview });
        } else {
          mergedProposals.push(item);
        }
        if (mergedProposals.length >= MCP_MAX_CATALOG_LIMIT) {
          break;
        }
      }
      return parseUiAgentProposalsResponseV1({
        contractVersion: CONTRACT_VERSION,
        currentRevision: pendingState.currentRevision,
        canUndo: pendingState.canUndo,
        pendingCount: pendingState.pendingCount,
        proposals: mergedProposals,
      });
    },
  );

  // Encapsulate all mutation endpoints so UI session and MCP rejection run in preParsing
  // before Fastify parses any JSON request body
  void app.register(async (mutationApp) => {
    mutationApp.addHook("preParsing", async (request, reply, payload) => {
      const auth = options.uiSessions.verifyMutationRequest(request);
      if (!auth.ok) {
        return reply.code(auth.status).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: auth.code,
            message: auth.message,
          }),
        );
      }
      return payload;
    });

    mutationApp.post(EDIT_ENTRIES_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        createManualEntryRequestV1Schema,
        "Invalid manual entry payload.",
        201,
        (repo, data) =>
          repo.createEntry({
            deviceId: data.deviceId,
            label: data.label,
            start: data.start,
            end: data.end,
            ...(data.note !== undefined ? { note: data.note } : {}),
            ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
            ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
            ...(data.conflictResolution !== undefined
              ? { conflictResolution: data.conflictResolution }
              : {}),
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post(EDIT_ENTRIES_MERGE_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        mergeEntriesRequestV1Schema,
        "Invalid merge entries payload.",
        200,
        (repo, data) =>
          repo.mergeEntries({
            deviceId: data.deviceId,
            firstEntryId: data.firstEntryId,
            secondEntryId: data.secondEntryId,
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post<{ Params: { readonly entryId: string } }>(
      `${EDIT_ENTRIES_ENDPOINT_PATH}/:entryId/split`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          splitEntryRequestV1Schema,
          "Invalid split entry payload.",
          201,
          (repo, data) => {
            const entryId = extractValidEntryId(request.params.entryId);
            if (entryId === null) {
              throw new RangeError("Invalid entry identifier.");
            }
            return repo.splitEntry(entryId, {
              splitAt: data.splitAt,
              ...(data.secondLabel !== undefined ? { secondLabel: data.secondLabel } : {}),
              ...(data.secondNote !== undefined ? { secondNote: data.secondNote } : {}),
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body,
        ),
    );

    mutationApp.patch<{ Params: { readonly entryId: string } }>(
      `${EDIT_ENTRIES_ENDPOINT_PATH}/:entryId`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          updateManualEntryRequestV1Schema,
          "Invalid entry update payload.",
          200,
          (repo, data) => {
            const entryId = extractValidEntryId(request.params.entryId);
            if (entryId === null) {
              throw new RangeError("Invalid entry identifier.");
            }
            return repo.updateEntry(entryId, {
              ...(data.label !== undefined ? { label: data.label } : {}),
              ...(data.note !== undefined ? { note: data.note } : {}),
              ...(data.start !== undefined ? { start: data.start } : {}),
              ...(data.end !== undefined ? { end: data.end } : {}),
              ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
              ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
              ...(data.conflictResolution !== undefined
                ? { conflictResolution: data.conflictResolution }
                : {}),
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body,
        ),
    );

    mutationApp.delete<{ Params: { readonly entryId: string } }>(
      `${EDIT_ENTRIES_ENDPOINT_PATH}/:entryId`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          deleteManualEntryRequestV1Schema,
          "Invalid entry delete payload.",
          200,
          (repo, data) => {
            const entryId = extractValidEntryId(request.params.entryId);
            if (entryId === null) {
              throw new RangeError("Invalid entry identifier.");
            }
            return repo.deleteEntry(entryId, {
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body ?? {},
        ),
    );

    mutationApp.post(EDIT_HIDE_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        hideCapturedSpanRequestV1Schema,
        "Invalid hide span payload.",
        201,
        (repo, data) =>
          repo.hideSpan({
            deviceId: data.deviceId,
            start: data.start,
            end: data.end,
            ...(data.sourceAnchors !== undefined ? { sourceAnchors: data.sourceAnchors } : {}),
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post(EDIT_CORRECT_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        correctCapturedSpanRequestV1Schema,
        "Invalid captured-span correction payload.",
        201,
        (repo, data) =>
          repo.correctCapturedSpan({
            deviceId: data.deviceId,
            label: data.label,
            anchorStart: data.anchorStart,
            anchorEnd: data.anchorEnd,
            start: data.start,
            end: data.end,
            reason: data.reason,
            ...(data.note !== undefined ? { note: data.note } : {}),
            ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
            ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
            ...(data.sourceAnchors !== undefined ? { sourceAnchors: data.sourceAnchors } : {}),
            ...(data.conflictResolution !== undefined
              ? { conflictResolution: data.conflictResolution }
              : {}),
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post(EDIT_RESTORE_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        restoreCorrectionRequestV1Schema,
        "Invalid restore payload.",
        200,
        (repo, data) =>
          repo.restoreSpan({
            deviceId: data.deviceId,
            ...(data.hiddenSpanId !== undefined ? { hiddenSpanId: data.hiddenSpanId } : {}),
            ...(data.entryId !== undefined ? { entryId: data.entryId } : {}),
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post(EDIT_PROJECTS_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        createProjectRequestV1Schema,
        "Invalid project payload.",
        201,
        (repo, data) =>
          repo.createProject({
            name: data.name,
            color: data.color,
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.patch<{ Params: { readonly projectId: string } }>(
      `${EDIT_PROJECTS_ENDPOINT_PATH}/:projectId`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          updateProjectRequestV1Schema,
          "Invalid project update payload.",
          200,
          (repo, data) => {
            const projectId = extractValidEntryId(request.params.projectId);
            if (projectId === null) {
              throw new RangeError("Invalid project identifier.");
            }
            return repo.updateProject(projectId, {
              ...(data.name !== undefined ? { name: data.name } : {}),
              ...(data.color !== undefined ? { color: data.color } : {}),
              ...(data.archived !== undefined ? { archived: data.archived } : {}),
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body,
        ),
    );

    mutationApp.post(EDIT_CATEGORIES_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        createCategoryRequestV1Schema,
        "Invalid category payload.",
        201,
        (repo, data) =>
          repo.createCategory({
            name: data.name,
            color: data.color,
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.patch<{ Params: { readonly categoryId: string } }>(
      `${EDIT_CATEGORIES_ENDPOINT_PATH}/:categoryId`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          updateCategoryRequestV1Schema,
          "Invalid category update payload.",
          200,
          (repo, data) => {
            const categoryId = extractValidEntryId(request.params.categoryId);
            if (categoryId === null) {
              throw new RangeError("Invalid category identifier.");
            }
            return repo.updateCategory(categoryId, {
              ...(data.name !== undefined ? { name: data.name } : {}),
              ...(data.color !== undefined ? { color: data.color } : {}),
              ...(data.archived !== undefined ? { archived: data.archived } : {}),
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body,
        ),
    );

    mutationApp.post(EDIT_OVERRIDES_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        setSpanFieldOverrideRequestV1Schema,
        "Invalid field override payload.",
        200,
        (repo, data) =>
          repo.setSpanFieldOverride({
            deviceId: data.deviceId,
            start: data.start,
            end: data.end,
            ...(data.project !== undefined ? { project: data.project } : {}),
            ...(data.category !== undefined ? { category: data.category } : {}),
            ...(data.sourceAnchors !== undefined ? { sourceAnchors: data.sourceAnchors } : {}),
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post(EDIT_BATCH_ASSIGN_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        batchAssignRequestV1Schema,
        "Invalid batch assignment payload.",
        200,
        (repo, data) =>
          repo.batchAssign({
            deviceId: data.deviceId,
            ranges: data.ranges.map((range) => ({
              start: range.start,
              end: range.end,
              ...(range.project !== undefined ? { project: range.project } : {}),
              ...(range.category !== undefined ? { category: range.category } : {}),
              ...(range.sourceAnchors !== undefined ? { sourceAnchors: range.sourceAnchors } : {}),
            })),
            ...(data.entryUpdates.length > 0
              ? {
                  entryUpdates: data.entryUpdates.map((item) => ({
                    entryId: item.entryId,
                    ...(item.projectId !== undefined ? { projectId: item.projectId } : {}),
                    ...(item.categoryId !== undefined ? { categoryId: item.categoryId } : {}),
                  })),
                }
              : {}),
            ...(data.pinWorkBlock !== undefined
              ? {
                  pinWorkBlock: {
                    start: data.pinWorkBlock.start,
                    end: data.pinWorkBlock.end,
                    ...(data.pinWorkBlock.label !== undefined
                      ? { label: data.pinWorkBlock.label }
                      : {}),
                    ...(data.pinWorkBlock.projectMode !== undefined
                      ? { projectMode: data.pinWorkBlock.projectMode }
                      : {}),
                    ...(data.pinWorkBlock.projectId !== undefined
                      ? { projectId: data.pinWorkBlock.projectId }
                      : {}),
                    ...(data.pinWorkBlock.categoryMode !== undefined
                      ? { categoryMode: data.pinWorkBlock.categoryMode }
                      : {}),
                    ...(data.pinWorkBlock.categoryId !== undefined
                      ? { categoryId: data.pinWorkBlock.categoryId }
                      : {}),
                    ...(data.pinWorkBlock.evidenceFingerprint !== undefined
                      ? { evidenceFingerprint: data.pinWorkBlock.evidenceFingerprint }
                      : {}),
                    ...(data.pinWorkBlock.clearIntervalOverrides !== undefined
                      ? {
                          clearIntervalOverrides: {
                            ...(data.pinWorkBlock.clearIntervalOverrides.project !== undefined
                              ? { project: data.pinWorkBlock.clearIntervalOverrides.project }
                              : {}),
                            ...(data.pinWorkBlock.clearIntervalOverrides.category !== undefined
                              ? { category: data.pinWorkBlock.clearIntervalOverrides.category }
                              : {}),
                          },
                        }
                      : {}),
                  },
                }
              : {}),
            ...(data.updateWorkBlock !== undefined
              ? {
                  updateWorkBlock: {
                    blockId: data.updateWorkBlock.blockId,
                    ...(data.updateWorkBlock.projectMode !== undefined
                      ? { projectMode: data.updateWorkBlock.projectMode }
                      : {}),
                    ...(data.updateWorkBlock.projectId !== undefined
                      ? { projectId: data.updateWorkBlock.projectId }
                      : {}),
                    ...(data.updateWorkBlock.categoryMode !== undefined
                      ? { categoryMode: data.updateWorkBlock.categoryMode }
                      : {}),
                    ...(data.updateWorkBlock.categoryId !== undefined
                      ? { categoryId: data.updateWorkBlock.categoryId }
                      : {}),
                    ...(data.updateWorkBlock.evidenceFingerprint !== undefined
                      ? { evidenceFingerprint: data.updateWorkBlock.evidenceFingerprint }
                      : {}),
                    ...(data.updateWorkBlock.clearIntervalOverrides !== undefined
                      ? {
                          clearIntervalOverrides: {
                            ...(data.updateWorkBlock.clearIntervalOverrides.project !== undefined
                              ? { project: data.updateWorkBlock.clearIntervalOverrides.project }
                              : {}),
                            ...(data.updateWorkBlock.clearIntervalOverrides.category !== undefined
                              ? { category: data.updateWorkBlock.clearIntervalOverrides.category }
                              : {}),
                          },
                        }
                      : {}),
                  },
                }
              : {}),
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post(EDIT_WORK_BLOCKS_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        createWorkBlockRequestV1Schema,
        "Invalid Work Block creation payload.",
        201,
        (repo, data) =>
          repo.createWorkBlock({
            deviceId: data.deviceId,
            start: data.start,
            end: data.end,
            label: data.label,
            note: data.note,
            projectMode: data.projectMode,
            projectId: data.projectId,
            categoryMode: data.categoryMode,
            categoryId: data.categoryId,
            hidden: data.hidden,
            ...(data.evidenceFingerprint !== undefined
              ? { evidenceFingerprint: data.evidenceFingerprint }
              : {}),
            ...(data.clearIntervalOverrides !== undefined
              ? {
                  clearIntervalOverrides: {
                    ...(data.clearIntervalOverrides.project !== undefined
                      ? { project: data.clearIntervalOverrides.project }
                      : {}),
                    ...(data.clearIntervalOverrides.category !== undefined
                      ? { category: data.clearIntervalOverrides.category }
                      : {}),
                  },
                }
              : {}),
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post(EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        mergeWorkBlocksRequestV1Schema,
        "Invalid Work Block merge payload.",
        200,
        (repo, data) =>
          repo.mergeWorkBlocks({
            deviceId: data.deviceId,
            firstBlockId: data.firstBlockId,
            secondBlockId: data.secondBlockId,
            ...(data.label !== undefined ? { label: data.label } : {}),
            ...(data.note !== undefined ? { note: data.note } : {}),
            ...(data.projectMode !== undefined ? { projectMode: data.projectMode } : {}),
            ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
            ...(data.categoryMode !== undefined ? { categoryMode: data.categoryMode } : {}),
            ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
            ...(data.hidden !== undefined ? { hidden: data.hidden } : {}),
            ...(data.evidenceFingerprint !== undefined
              ? { evidenceFingerprint: data.evidenceFingerprint }
              : {}),
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body,
      ),
    );

    mutationApp.post(EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH, async (request, reply) => {
      const parsed = repairCorrectionsToWorkBlocksRequestV1Schema.safeParse(request.body);
      if (!parsed.success) {
        return sendInvalidRequest(
          reply,
          parsed.error.issues[0]?.message ?? "Invalid legacy correction repair payload.",
        );
      }

      const data = parsed.data;
      try {
        const repo = await options.getRepositoryForWrite();
        const state = repo.listDeviceState(data.deviceId);
        const entryById = new Map(state.entries.map((entry) => [entry.id, entry]));
        const hiddenById = new Map(state.hiddenSpans.map((span) => [span.id, span]));

        const targetEntries = [];
        for (const correctionId of data.correctionIds) {
          const entry = entryById.get(correctionId);
          if (entry === undefined) {
            return reply.code(404).send(
              parseApiErrorResponseV1({
                contractVersion: CONTRACT_VERSION,
                code: "not-found",
                message: `Correction entry "${correctionId}" was not found on device "${data.deviceId}".`,
              }),
            );
          }
          if (entry.kind !== "correction" || entry.hiddenSpanId === null) {
            return sendInvalidRequest(
              reply,
              `Entry "${correctionId}" is not a linked captured-span correction and cannot be repaired.`,
            );
          }
          const linkedHidden = hiddenById.get(entry.hiddenSpanId);
          if (
            linkedHidden === undefined ||
            parseIsoInstantMs(linkedHidden.start) !== parseIsoInstantMs(entry.start) ||
            parseIsoInstantMs(linkedHidden.end) !== parseIsoInstantMs(entry.end)
          ) {
            return sendInvalidRequest(
              reply,
              `Correction "${correctionId}" does not match its original captured bounds and cannot be repaired safely.`,
            );
          }
          if (entry.sourceAnchors.length === 0) {
            return sendInvalidRequest(
              reply,
              `Correction "${correctionId}" has no captured source anchors and cannot be repaired safely.`,
            );
          }
          targetEntries.push(entry);
        }

        // Verify every candidate against live Observed evidence from ActivityWatch before converting.
        const fingerprintsByCorrectionId: Record<string, EvidenceFingerprint> = {};
        for (const entry of targetEntries) {
          const observedRead = await readObservedTimelineForQuery(
            {
              kind: "half-open-range",
              deviceId: data.deviceId,
              start: entry.start,
              end: entry.end,
            },
            reply,
            {
              reportingTimeZone: options.reportingTimeZone,
              activityWatchAdapter: options.activityWatchAdapter,
              getRepositoryForRead: () => repo,
            },
          );
          if (!observedRead.ok) {
            return observedRead.reply;
          }

          const verified = findRepairableLegacyCorrections({
            deviceId: data.deviceId,
            entries: [entry],
            hiddenSpans: state.hiddenSpans,
            observed: observedRead.observed,
            existingWorkBlocks: state.workBlocks,
          });
          if (verified.length !== 1) {
            return sendInvalidRequest(
              reply,
              `Correction "${entry.id}" no longer matches live Observed evidence or overlaps a Work Block.`,
            );
          }

          fingerprintsByCorrectionId[entry.id] = computeEvidenceFingerprintForRange(
            observedRead.observed.spans,
            parseIsoInstantMs(entry.start),
            parseIsoInstantMs(entry.end),
          );
        }

        const result = repo.repairCorrectionsToWorkBlocks({
          deviceId: data.deviceId,
          correctionIds: data.correctionIds,
          fingerprintsByCorrectionId,
          ...(data.expectedRevision !== undefined
            ? { expectedRevision: data.expectedRevision }
            : {}),
        });
        return reply.code(200).send(formatMutationPayload(result));
      } catch (error: unknown) {
        return sendStorageError(reply, error);
      }
    });

    mutationApp.patch<{ Params: { readonly blockId: string } }>(
      `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/:blockId`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          updateWorkBlockRequestV1Schema,
          "Invalid Work Block update payload.",
          200,
          (repo, data) => {
            const blockId = extractValidEntryId(request.params.blockId);
            if (blockId === null) {
              throw new RangeError("Invalid Work Block identifier.");
            }
            return repo.updateWorkBlock(blockId, {
              ...(data.label !== undefined ? { label: data.label } : {}),
              ...(data.note !== undefined ? { note: data.note } : {}),
              ...(data.start !== undefined ? { start: data.start } : {}),
              ...(data.end !== undefined ? { end: data.end } : {}),
              ...(data.projectMode !== undefined ? { projectMode: data.projectMode } : {}),
              ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
              ...(data.categoryMode !== undefined ? { categoryMode: data.categoryMode } : {}),
              ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
              ...(data.hidden !== undefined ? { hidden: data.hidden } : {}),
              ...(data.evidenceFingerprint !== undefined
                ? { evidenceFingerprint: data.evidenceFingerprint }
                : {}),
              ...(data.clearIntervalOverrides !== undefined
                ? {
                    clearIntervalOverrides: {
                      ...(data.clearIntervalOverrides.project !== undefined
                        ? { project: data.clearIntervalOverrides.project }
                        : {}),
                      ...(data.clearIntervalOverrides.category !== undefined
                        ? { category: data.clearIntervalOverrides.category }
                        : {}),
                    },
                  }
                : {}),
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body,
        ),
    );

    mutationApp.delete<{ Params: { readonly blockId: string } }>(
      `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/:blockId`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          deleteWorkBlockRequestV1Schema,
          "Invalid Work Block delete payload.",
          200,
          (repo, data) => {
            const blockId = extractValidEntryId(request.params.blockId);
            if (blockId === null) {
              throw new RangeError("Invalid Work Block identifier.");
            }
            return repo.deleteWorkBlock(blockId, {
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body ?? {},
        ),
    );

    mutationApp.post<{ Params: { readonly blockId: string } }>(
      `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/:blockId/split`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          splitWorkBlockRequestV1Schema,
          "Invalid Work Block split payload.",
          200,
          (repo, data) => {
            const blockId = extractValidEntryId(request.params.blockId);
            if (blockId === null) {
              throw new RangeError("Invalid Work Block identifier.");
            }
            return repo.splitWorkBlock(blockId, {
              splitAt: data.splitAt,
              ...(data.secondLabel !== undefined ? { secondLabel: data.secondLabel } : {}),
              ...(data.secondNote !== undefined ? { secondNote: data.secondNote } : {}),
              ...(data.firstFingerprint !== undefined
                ? { firstFingerprint: data.firstFingerprint }
                : {}),
              ...(data.secondFingerprint !== undefined
                ? { secondFingerprint: data.secondFingerprint }
                : {}),
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body,
        ),
    );

    mutationApp.post<{ Params: { readonly blockId: string } }>(
      `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/:blockId/convert-to-entry`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          convertWorkBlockToEntryRequestV1Schema,
          "Invalid Work Block conversion payload.",
          200,
          (repo, data) => {
            const blockId = extractValidEntryId(request.params.blockId);
            if (blockId === null) {
              throw new RangeError("Invalid Work Block identifier.");
            }
            return repo.convertWorkBlockToEntry(blockId, {
              label: data.label,
              ...(data.note !== undefined ? { note: data.note } : {}),
              ...(data.projectId !== undefined ? { projectId: data.projectId } : {}),
              ...(data.categoryId !== undefined ? { categoryId: data.categoryId } : {}),
              ...(data.conflictResolution !== undefined
                ? { conflictResolution: data.conflictResolution }
                : {}),
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body,
        ),
    );

    mutationApp.delete<{ Params: { readonly overrideId: string } }>(
      `${EDIT_OVERRIDES_ENDPOINT_PATH}/:overrideId`,
      (request, reply) =>
        runValidatedMutation(
          options,
          reply,
          deleteSpanFieldOverrideRequestV1Schema,
          "Invalid field override delete payload.",
          200,
          (repo, data) => {
            const overrideId = extractValidEntryId(request.params.overrideId);
            if (overrideId === null) {
              throw new RangeError("Invalid override identifier.");
            }
            return repo.deleteSpanFieldOverride(overrideId, {
              ...(data.expectedRevision !== undefined
                ? { expectedRevision: data.expectedRevision }
                : {}),
            });
          },
          request.body ?? {},
        ),
    );

    mutationApp.post(EDIT_RULES_PREVIEW_ENDPOINT_PATH, (request, reply) =>
      handlePreviewRules(options, request, reply),
    );

    mutationApp.put(EDIT_RULES_ENDPOINT_PATH, async (request, reply) => {
      const parsed = replaceRulesRequestV1Schema.safeParse(request.body);
      if (!parsed.success) {
        return sendInvalidRequest(reply, "Invalid assignment rules payload.");
      }
      try {
        const repo = await options.getRepositoryForWrite();
        const result = repo.replaceRules({
          rules: parsed.data.rules,
          ...(parsed.data.expectedRevision !== undefined
            ? { expectedRevision: parsed.data.expectedRevision }
            : {}),
        });
        return reply.code(200).send(
          parseRulesResponseV1({
            contractVersion: CONTRACT_VERSION,
            revision: result.revision,
            canUndo: result.canUndo,
            rules: result.rules ?? [],
          }),
        );
      } catch (error: unknown) {
        return sendStorageError(reply, error);
      }
    });

    mutationApp.post(EDIT_UNDO_ENDPOINT_PATH, (request, reply) =>
      runValidatedMutation(
        options,
        reply,
        undoRevisionRequestV1Schema,
        "Invalid undo payload.",
        200,
        (repo, data) =>
          repo.undoLatest({
            ...(data.expectedRevision !== undefined
              ? { expectedRevision: data.expectedRevision }
              : {}),
          }),
        request.body ?? {},
      ),
    );

    mutationApp.post<{ Params: { readonly proposalId: string } }>(
      `${EDIT_PROPOSALS_ENDPOINT_PATH}/:proposalId/approve`,
      async (request, reply) => {
        const proposalId = extractValidProposalId(request.params.proposalId);
        if (proposalId === null) {
          return sendInvalidRequest(reply, "Invalid proposal identifier.");
        }
        const parsed = approveAgentProposalRequestV1Schema.safeParse(request.body);
        if (!parsed.success) {
          return sendInvalidRequest(
            reply,
            "Invalid approval confirmation: previewHash and expectedRevision are required.",
          );
        }
        const session = options.uiSessions.getSessionFromRequest(request);
        if (session === null) {
          return reply.code(401).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "unauthorized",
              message: "An authenticated UI session is required to approve agent proposals.",
            }),
          );
        }
        try {
          const repo = await options.getRepositoryForWrite();
          const existing = repo.getAgentProposal(proposalId);
          const checkTokenActive = (): FastifyReply | null => {
            if (
              existing !== null &&
              existing.status === "pending" &&
              options.mcpTokens !== undefined &&
              !options.mcpTokens.isTokenActive(existing.tokenId)
            ) {
              return reply.code(403).send(
                parseApiErrorResponseV1({
                  contractVersion: CONTRACT_VERSION,
                  code: "forbidden",
                  message:
                    "The MCP token that created this proposal has been revoked or expired. Reject the proposal instead.",
                }),
              );
            }
            return null;
          };

          const preTokenError = checkTokenActive();
          if (preTokenError !== null) {
            return preTokenError;
          }

          // For rule revision proposals, verify sampled ActivityWatch input evidence has not drifted
          // when the proposal is pending, previewHash matches, and storage revision matches.
          if (
            existing !== null &&
            existing.status === "pending" &&
            existing.operation === "replace-rules" &&
            constantTimeHexEqual(parsed.data.previewHash, existing.previewHash) &&
            parsed.data.expectedRevision === existing.baseRevision &&
            repo.getState().currentRevision === existing.baseRevision
          ) {
            const sampleBinding = repo.getAgentProposalSampleBinding(proposalId);
            if (sampleBinding === null) {
              return reply.code(409).send(
                parseApiErrorResponseV1({
                  contractVersion: CONTRACT_VERSION,
                  code: "revision-conflict",
                  message:
                    "Rule proposal is missing its sampled activity binding and cannot be verified. Reject and request a fresh preview.",
                }),
              );
            }
            const freshness = await verifyLiveSampleEvidenceHash(
              sampleBinding.query,
              sampleBinding.sampleEvidenceHash,
              reply,
              options,
            );
            if (!freshness.ok) {
              if (freshness.kind === "adapter-error") {
                return sendAdapterError(reply, freshness.error);
              }
              return reply.code(409).send(
                parseApiErrorResponseV1({
                  contractVersion: CONTRACT_VERSION,
                  code: "revision-conflict",
                  message: freshness.message,
                }),
              );
            }
            // Re-verify token activity after async ActivityWatch verification
            const postTokenError = checkTokenActive();
            if (postTokenError !== null) {
              return postTokenError;
            }
          }
          const result = repo.approveAgentProposal(proposalId, {
            previewHash: parsed.data.previewHash,
            expectedRevision: parsed.data.expectedRevision,
            uiSessionId: session.sessionId,
          });
          return reply.code(200).send(
            parseApproveAgentProposalResponseV1({
              contractVersion: CONTRACT_VERSION,
              proposal: result.proposal,
              mutation: formatMutationPayload(result.mutation),
            }),
          );
        } catch (error: unknown) {
          return sendStorageError(reply, error);
        }
      },
    );

    mutationApp.post<{ Params: { readonly proposalId: string } }>(
      `${EDIT_PROPOSALS_ENDPOINT_PATH}/:proposalId/reject`,
      async (request, reply) => {
        const proposalId = extractValidProposalId(request.params.proposalId);
        if (proposalId === null) {
          return sendInvalidRequest(reply, "Invalid proposal identifier.");
        }
        const parsed = rejectAgentProposalRequestV1Schema.safeParse(request.body ?? {});
        if (!parsed.success) {
          return sendInvalidRequest(reply, "Invalid proposal rejection payload.");
        }
        const session = options.uiSessions.getSessionFromRequest(request);
        if (session === null) {
          return reply.code(401).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "unauthorized",
              message: "An authenticated UI session is required to reject agent proposals.",
            }),
          );
        }
        try {
          const repo = await options.getRepositoryForWrite();
          const proposal = repo.rejectAgentProposal(proposalId, {
            ...(parsed.data.reason !== undefined ? { reason: parsed.data.reason } : {}),
            uiSessionId: session.sessionId,
          });
          return reply.code(200).send(
            parseRejectAgentProposalResponseV1({
              contractVersion: CONTRACT_VERSION,
              proposal,
            }),
          );
        } catch (error: unknown) {
          return sendStorageError(reply, error);
        }
      },
    );
  });
}
