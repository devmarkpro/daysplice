import { CORRECTIONS_PATH, correctionRequest, correctionResult, type CorrectionRequest, type CorrectionResult } from "../../contracts/corrections.ts";
import type { z } from "zod";
import { autopilotPaths, autopilotResponseSchema, type AutoCommand, type AutopilotResponse } from "../../contracts/autopilot.ts";
import { pushCommand, pushPath, pushResponse, type PushCommand, type PushResponse } from "../../contracts/webPush.ts";
import { NARRATIVE_PATH, NARRATIVE_GENERATE_PATH, narrativeResponseSchema, narrativeScopeSchema, generateNarrativeSchema,
  type NarrativeScope, type NarrativeResponse, type GenerateNarrative } from "../../contracts/aiNarrative.ts";
import { AI_ASSIGNMENTS_APPLY_PATH, AI_ASSIGNMENTS_GENERATE_PATH, AI_ASSIGNMENTS_PATH, assignmentGenerationSchema,
  assignmentReviewSchema, assignmentResultsSchema, type AssignmentGeneration, type AssignmentReview,
  type AssignmentResults } from "../../contracts/aiAssignments.ts";
import {
  AI_STARTER_PATH, starterSchema, starterResultSchema, type StarterRequest, type StarterResult,
  AI_CATALOG_GENERATE_PATH, AI_CATALOG_PATH, AI_CATALOG_REVIEW_PATH, catalogGenerationSchema, catalogResultsSchema,
  catalogReviewSchema, catalogScopeSchema, type CatalogGeneration, type CatalogResults, type CatalogReview, type CatalogScope,
} from "../../contracts/aiCatalog.ts";
import { AI_TITLES_PATH, AI_TITLES_GENERATE_PATH, AI_TITLES_REVIEW_PATH, titleGenerationSchema,
  titleReviewSchema, titleResultsSchema, type TitleGeneration, type TitleResults, type TitleReview } from "../../contracts/aiTitles.ts";
import { AI_BRIEF_PATH, AI_GENERATE_BRIEF_PATH, aiBriefScopeV1Schema, briefResponseV1Schema, generateBriefV1Schema,
  type AiBriefScopeV1, type BriefResponseV1, type GenerateBriefV1 } from "../../contracts/aiBrief.ts";
import {
  AI_PROVIDERS_ENDPOINT_PATH,
  AI_POLICY_ENDPOINT_PATH, AI_PACKETS_PREVIEW_ENDPOINT_PATH, AI_PACKETS_VERIFY_ENDPOINT_PATH, AI_RUNS_ENDPOINT_PATH,
  parseAiPolicyResponseV1, parseAiPacketPreviewResponseV1, parseAiRunsListResponseV1, parseAiRunsClearResponseV1,
  putAiDisclosurePolicyRequestV1Schema, aiPacketPreviewRequestV1Schema, verifyAiPacketRequestV1Schema,
  type AiPolicyResponseV1, type AiPacketPreviewRequestV1, type AiPacketPreviewResponseV1,
  type AiRunsListResponseV1, type AiRunsClearResponseV1, type PutAiDisclosurePolicyRequestV1, type VerifyAiPacketRequestV1,
  aiProviderIdV1Schema,
  apiErrorResponseV1Schema,
  approveAgentProposalRequestV1Schema,
  batchAssignRequestV1Schema,
  buildAiProviderTestEndpointPath,
  convertWorkBlockToEntryRequestV1Schema,
  correctCapturedSpanRequestV1Schema,
  createCategoryRequestV1Schema,
  createManualEntryRequestV1Schema,
  createProjectRequestV1Schema,
  createWorkBlockRequestV1Schema,
  deleteManualEntryRequestV1Schema,
  deleteSpanFieldOverrideRequestV1Schema,
  deleteWorkBlockRequestV1Schema,
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  WATCHER_EVIDENCE_PATH,
  watcherEvidenceQuerySchema,
  watcherEvidenceSchema,
  type WatcherEvidenceQuery,
  type WatcherEvidenceV1,
  DEVICES_ENDPOINT_PATH,
  deviceActivityQueryV1Schema,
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
  entryConflictResponseV1Schema,
  HEALTH_ENDPOINT_PATH,
  hideCapturedSpanRequestV1Schema,
  ICON_CACHE_ENDPOINT_PATH,
  ICON_CACHE_REFRESH_ENDPOINT_PATH,
  iconCacheRefreshRequestV1Schema,
  mergeEntriesRequestV1Schema,
  mergeWorkBlocksRequestV1Schema,
  parseAiProvidersResponseV1,
  parseAiProviderTestResponseV1,
  parseApproveAgentProposalResponseV1,
  parseDeviceActivityResponseV1,
  parseDevicesResponseV1,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseHealthResponseV1,
  parseIconCacheClearResponseV1,
  parseIconCacheRefreshResponseV1,
  parseIconCacheStatusResponseV1,
  parseOrganizationResponseV1,
  parseRejectAgentProposalResponseV1,
  parseReportSummaryResponseV1,
  parseRollupSummaryResponseV1,
  parseRevisionsResponseV1,
  parseRulesPreviewResponseV1,
  parseRulesResponseV1,
  parseSettingsResponseV1,
  parseTimelineResponseV1,
  parseUiAgentProposalsResponseV1,
  parseUiSessionResponseV1,
  patchAiProviderSettingsRequestV1Schema,
  patchSettingsRequestV1Schema,
  getPatchSettingsValidationMessage,
  previewRulesRequestV1Schema,
  rejectAgentProposalRequestV1Schema,
  repairCorrectionsToWorkBlocksRequestV1Schema,
  replaceRulesRequestV1Schema,
  REPORTS_ROLLUP_ENDPOINT_PATH,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  HIDDEN_COVERAGE_HEADER,
  rollupSummaryHttpQueryV1Schema,
  restoreCorrectionRequestV1Schema,
  SESSION_ENDPOINT_PATH,
  SETTINGS_ENDPOINT_PATH,
  setSpanFieldOverrideRequestV1Schema,
  splitEntryRequestV1Schema,
  splitWorkBlockRequestV1Schema,
  testAiProviderRequestV1Schema,
  TIMELINE_ENDPOINT_PATH,
  timelineQueryV1Schema,
  undoRevisionRequestV1Schema,
  updateCategoryRequestV1Schema,
  updateManualEntryRequestV1Schema,
  updateProjectRequestV1Schema,
  updateWorkBlockRequestV1Schema,
  type AiDisplayProviderIdV1,
  type AiProvidersResponseV1,
  type AiProviderTestResponseV1,
  type ApiErrorCodeV1,
  type ApproveAgentProposalRequestV1,
  type ApproveAgentProposalResponseV1,
  type BatchAssignRequestV1,
  type ConvertWorkBlockToEntryRequestV1,
  type CorrectCapturedSpanRequestV1,
  type CreateCategoryRequestV1,
  type CreateManualEntryRequestV1,
  type CreateProjectRequestV1,
  type CreateWorkBlockRequestV1,
  type DeleteManualEntryRequestV1,
  type DeleteSpanFieldOverrideRequestV1,
  type DeleteWorkBlockRequestV1,
  type DeviceActivityQueryV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
  type EditedTimelineResponseV1,
  type EditMutationResponseV1,
  type EntryConflictSummaryV1,
  type HealthResponseV1,
  type HideCapturedSpanRequestV1,
  type IconCacheClearResponseV1,
  type IconCacheRefreshRequestV1,
  type IconCacheRefreshResponseV1,
  type IconCacheStatusResponseV1,
  type MergeEntriesRequestV1,
  type MergeWorkBlocksRequestV1,
  type OrganizationResponseV1,
  type PatchAiProviderSettingsRequestV1,
  type PatchSettingsRequestV1,
  type PreviewRulesRequestV1,
  type RejectAgentProposalRequestV1,
  type RejectAgentProposalResponseV1,
  type RepairCorrectionsToWorkBlocksRequestV1,
  type ReplaceRulesRequestV1,
  type ReportBasisV1,
  type ReportSummaryResponseV1,
  type RollupSummaryResponseV1,
  type RestoreCorrectionRequestV1,
  type RevisionsResponseV1,
  type RulesPreviewResponseV1,
  type RulesResponseV1,
  type SettingsResponseV1,
  type SetSpanFieldOverrideRequestV1,
  type SplitEntryRequestV1,
  type SplitWorkBlockRequestV1,
  type TestAiProviderRequestV1,
  type TimelineQueryV1,
  type TimelineResponseV1,
  type UiAgentProposalsResponseV1,
  type UiSessionResponseV1,
  type UndoRevisionRequestV1,
  type UpdateCategoryRequestV1,
  type UpdateManualEntryRequestV1,
  type UpdateProjectRequestV1,
  type UpdateWorkBlockRequestV1,
} from "../../contracts/index.ts";
import {
  createSessionTracker,
  SESSION_CHECK_TIMEOUT_MS,
  SESSION_LOST_MESSAGE,
  type SessionStatus,
} from "./sessionStatus.ts";
import type { ClientTransport, TransportMethod } from "./transport.ts";

export class DayspliceApiError extends Error {
  readonly status: number;
  readonly code?: ApiErrorCodeV1;
  readonly conflicts?: readonly EntryConflictSummaryV1[];

  constructor(
    message: string,
    status: number,
    code?: ApiErrorCodeV1,
    conflicts?: readonly EntryConflictSummaryV1[],
  ) {
    super(message);
    this.name = "DayspliceApiError";
    this.status = status;
    if (code !== undefined) {
      this.code = code;
    }
    if (conflicts !== undefined) {
      this.conflicts = conflicts;
    }
  }
}

export interface ReportSummaryQuery {
  readonly timelineQuery: TimelineQueryV1;
  readonly basis?: ReportBasisV1;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
}

export type RollupSummaryQuery = (
  | { readonly horizon: "month"; readonly month: string }
  | { readonly horizon: "quarter"; readonly quarter: string }
  | { readonly horizon: "year"; readonly year: string }
  | { readonly horizon: "custom"; readonly startDate: string; readonly endDate: string }
) & {
  readonly deviceId: string;
  readonly basis?: ReportBasisV1;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
};

export interface DayspliceClient {
  /** Present on clients backed by the local service; a demo client never loses its session. */
  readonly sessionStatus?: SessionStatus;
  getAiPolicy(signal?: AbortSignal): Promise<AiPolicyResponseV1>;
  webPush(command: PushCommand, csrf: string, signal: AbortSignal): Promise<PushResponse>;
  autopilot(command: AutoCommand, csrf: string, signal?: AbortSignal): Promise<AutopilotResponse>;
  readNarrative(scope: NarrativeScope, csrf: string, signal?: AbortSignal): Promise<NarrativeResponse>;
  generateNarrative(input: GenerateNarrative, csrf: string, signal?: AbortSignal): Promise<NarrativeResponse>;
  readCatalog(scope: CatalogScope, csrf: string, signal?: AbortSignal): Promise<CatalogResults>;
  corrections(input: CorrectionRequest, csrf: string, signal?: AbortSignal): Promise<CorrectionResult>;
  starter(input: StarterRequest, csrf: string, signal?: AbortSignal): Promise<StarterResult>;
  generateCatalog(input: CatalogGeneration, csrf: string, signal?: AbortSignal): Promise<CatalogResults>;
  reviewCatalog(input: CatalogReview, csrf: string, signal?: AbortSignal): Promise<CatalogResults>;
  readAssignments(scope: AiBriefScopeV1, csrf: string, signal?: AbortSignal): Promise<AssignmentResults>;
  generateAssignments(input: AssignmentGeneration, csrf: string, signal?: AbortSignal): Promise<AssignmentResults>;
  reviewAssignments(input: AssignmentReview, csrf: string, signal?: AbortSignal): Promise<AssignmentResults>;
  readTitles(scope: AiBriefScopeV1, csrf: string, signal?: AbortSignal): Promise<TitleResults>;
  generateTitles(input: TitleGeneration, csrf: string, signal?: AbortSignal): Promise<TitleResults>;
  reviewTitles(input: TitleReview, csrf: string, signal?: AbortSignal): Promise<TitleResults>;
  readBrief(scope: AiBriefScopeV1, csrf: string, signal?: AbortSignal): Promise<BriefResponseV1>;
  generateBrief(input: GenerateBriefV1, csrf: string, signal?: AbortSignal): Promise<BriefResponseV1>;
  putAiPolicy(input: PutAiDisclosurePolicyRequestV1, csrf: string, signal?: AbortSignal): Promise<AiPolicyResponseV1>;
  previewAiPacket(input: AiPacketPreviewRequestV1, csrf: string, signal?: AbortSignal): Promise<AiPacketPreviewResponseV1>;
  verifyAiPacket(input: VerifyAiPacketRequestV1, csrf: string, signal?: AbortSignal): Promise<AiPolicyResponseV1>;
  getAiRuns(signal?: AbortSignal): Promise<AiRunsListResponseV1>;
  clearAiRuns(csrf: string, signal?: AbortSignal): Promise<AiRunsClearResponseV1>;
  getHealth(signal?: AbortSignal): Promise<HealthResponseV1>;
  getDevices(signal?: AbortSignal): Promise<DevicesResponseV1>;
  getWatcherEvidence(query: WatcherEvidenceQuery, signal?: AbortSignal): Promise<WatcherEvidenceV1>;
  getDeviceActivity(
    query: DeviceActivityQueryV1,
    signal?: AbortSignal,
  ): Promise<DeviceActivityResponseV1>;
  getTimeline(query: TimelineQueryV1, signal?: AbortSignal): Promise<TimelineResponseV1>;
  getSession(signal?: AbortSignal): Promise<UiSessionResponseV1>;
  establishSession(bootstrapSecret?: string, signal?: AbortSignal): Promise<UiSessionResponseV1>;
  getSettings(signal?: AbortSignal): Promise<SettingsResponseV1>;
  updateSettings(
    request: PatchSettingsRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<SettingsResponseV1>;
  getIconCacheStatus(signal?: AbortSignal): Promise<IconCacheStatusResponseV1>;
  refreshIconCache(
    request: IconCacheRefreshRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<IconCacheRefreshResponseV1>;
  clearIconCache(
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<IconCacheClearResponseV1>;
  getAiProviders(signal?: AbortSignal): Promise<AiProvidersResponseV1>;
  updateAiProviderSettings(
    request: PatchAiProviderSettingsRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<AiProvidersResponseV1>;
  testAiProvider(
    providerId: AiDisplayProviderIdV1,
    request: TestAiProviderRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<AiProviderTestResponseV1>;
  getEditedTimeline(
    query: TimelineQueryV1,
    signal?: AbortSignal,
  ): Promise<EditedTimelineResponseV1>;
  getReportSummary(
    query: ReportSummaryQuery,
    signal?: AbortSignal,
  ): Promise<ReportSummaryResponseV1>;
  getRollupSummary(
    query: RollupSummaryQuery,
    signal?: AbortSignal,
  ): Promise<RollupSummaryResponseV1>;
  getRevisions(signal?: AbortSignal): Promise<RevisionsResponseV1>;
  getOrganization(signal?: AbortSignal): Promise<OrganizationResponseV1>;
  createEntry(
    request: CreateManualEntryRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  updateEntry(
    entryId: string,
    request: UpdateManualEntryRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  splitEntry(
    entryId: string,
    request: SplitEntryRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  mergeEntries(
    request: MergeEntriesRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  deleteEntry(
    entryId: string,
    request: DeleteManualEntryRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  hideSpan(
    request: HideCapturedSpanRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  correctCapturedSpan(
    request: CorrectCapturedSpanRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  restoreSpan(
    request: RestoreCorrectionRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  createProject(
    request: CreateProjectRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  updateProject(
    projectId: string,
    request: UpdateProjectRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  createCategory(
    request: CreateCategoryRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  updateCategory(
    categoryId: string,
    request: UpdateCategoryRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  setSpanFieldOverride(
    request: SetSpanFieldOverrideRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  deleteSpanFieldOverride(
    overrideId: string,
    request: DeleteSpanFieldOverrideRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  batchAssign(
    request: BatchAssignRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  createWorkBlock(
    request: CreateWorkBlockRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  updateWorkBlock(
    blockId: string,
    request: UpdateWorkBlockRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  deleteWorkBlock(
    blockId: string,
    request: DeleteWorkBlockRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  splitWorkBlock(
    blockId: string,
    request: SplitWorkBlockRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  mergeWorkBlocks(
    request: MergeWorkBlocksRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  convertWorkBlockToEntry(
    blockId: string,
    request: ConvertWorkBlockToEntryRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  repairCorrectionsToWorkBlocks(
    request: RepairCorrectionsToWorkBlocksRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  getRules(signal?: AbortSignal): Promise<RulesResponseV1>;
  previewRules(
    request: PreviewRulesRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<RulesPreviewResponseV1>;
  replaceRules(
    request: ReplaceRulesRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<RulesResponseV1>;
  undoLatest(
    request: UndoRevisionRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<EditMutationResponseV1>;
  listAgentProposals(signal?: AbortSignal): Promise<UiAgentProposalsResponseV1>;
  approveAgentProposal(
    proposalId: string,
    request: ApproveAgentProposalRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<ApproveAgentProposalResponseV1>;
  rejectAgentProposal(
    proposalId: string,
    request: RejectAgentProposalRequestV1,
    csrfToken: string,
    signal?: AbortSignal,
  ): Promise<RejectAgentProposalResponseV1>;
}

function toApiError(body: unknown, status: number, fallbackMessage: string): DayspliceApiError {
  const conflict = entryConflictResponseV1Schema.safeParse(body);
  if (conflict.success) {
    return new DayspliceApiError(
      conflict.data.message,
      status,
      conflict.data.code,
      conflict.data.conflicts,
    );
  }
  const parsed = apiErrorResponseV1Schema.safeParse(body);
  if (parsed.success) {
    return new DayspliceApiError(parsed.data.message, status, parsed.data.code);
  }
  return new DayspliceApiError(fallbackMessage, status);
}

function buildTimelineSearchParams(query: TimelineQueryV1): URLSearchParams {
  const parsedQuery = timelineQueryV1Schema.safeParse(query);
  if (!parsedQuery.success) {
    throw new DayspliceApiError("Invalid timeline query parameters.", 400, "invalid-request");
  }
  return parsedQuery.data.kind === "local-day"
    ? new URLSearchParams({
        deviceId: parsedQuery.data.deviceId,
        date: parsedQuery.data.localDate,
      })
    : new URLSearchParams({
        deviceId: parsedQuery.data.deviceId,
        start: parsedQuery.data.start,
        end: parsedQuery.data.end,
      });
}

function validateInput<T>(schema: z.ZodType<T>, input: T, errorMessage: string): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new DayspliceApiError(errorMessage, 400, "invalid-request");
  }
  return parsed.data;
}

export function createDayspliceClient(transport: ClientTransport): DayspliceClient {
  const sessionTracker = createSessionTracker(
    async () =>
      (
        await transport.request({
          method: "GET",
          path: SESSION_ENDPOINT_PATH,
          signal: AbortSignal.timeout(SESSION_CHECK_TIMEOUT_MS),
        })
      ).status,
  );

  async function requestAndParse<T>(params: {
    readonly method: TransportMethod;
    readonly path: string;
    readonly headers?: Readonly<Record<string, string>>;
    readonly body?: unknown;
    readonly signal?: AbortSignal;
    readonly parse: (body: unknown) => T;
    readonly failurePrefix: string;
    readonly unexpectedMessage: string;
  }): Promise<T> {
    const isSessionCheck = params.path === SESSION_ENDPOINT_PATH && params.method === "GET";
    const isSessionEstablishment = params.path === SESSION_ENDPOINT_PATH && params.method === "POST";
    // Retry paths refresh the session after a 401; once it is gone, asking again only repeats the 401.
    if (isSessionCheck && sessionTracker.status.isLost()) {
      throw new DayspliceApiError(SESSION_LOST_MESSAGE, 401, "unauthorized");
    }
    const response = await transport.request({
      method: params.method,
      path: params.path,
      ...(params.headers !== undefined ? { headers: params.headers } : {}),
      ...(params.body !== undefined ? { body: params.body } : {}),
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });

    if (response.status < 200 || response.status >= 300) {
      // Every surface gets the same explanation, including dialogs that cover the page notice.
      if (await sessionTracker.explainFailure(isSessionCheck, response.status)) {
        throw new DayspliceApiError(SESSION_LOST_MESSAGE, response.status, "unauthorized");
      }
      throw toApiError(
        response.body,
        response.status,
        `${params.failurePrefix} with status ${String(response.status)}.`,
      );
    }
    if (isSessionEstablishment) sessionTracker.recordEstablished();
    else sessionTracker.recordSuccess(isSessionCheck);

    try {
      return params.parse(response.body);
    } catch {
      throw new DayspliceApiError(params.unexpectedMessage, response.status);
    }
  }

  function assignmentRequest<T>(path: string, schema: z.ZodType<T>, input: T, csrf: string, signal?: AbortSignal) {
    return requestAndParse({ method: "POST", path, parse: assignmentResultsSchema.parse,
      body: validateInput(schema, input, "Check the selected suggestions."),
      headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
      failurePrefix: "Assignment suggestions", unexpectedMessage: "Unexpected assignment suggestion response." });
  }

  function catalogRequest<T>(path: string, schema: z.ZodType<T>, input: T, csrf: string, signal?: AbortSignal) {
    return requestAndParse({ method: "POST", path, parse: catalogResultsSchema.parse,
      body: validateInput(schema, input, "Check the suggested names."),
      headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
      failurePrefix: "Suggested names", unexpectedMessage: "Unexpected suggested names response." });
  }

  function titleRequest<T>(path: string, schema: z.ZodType<T>, input: T, csrf: string, signal?: AbortSignal) {
    return requestAndParse({ method: "POST", path, parse: titleResultsSchema.parse,
      body: validateInput(schema, input, "Check the title and chosen sessions."),
      headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
      failurePrefix: "Session titles", unexpectedMessage: "Unexpected title suggestions response." });
  }

  async function runEditMutation<TBody>(params: {
    readonly method: "POST" | "PATCH" | "DELETE";
    readonly path: string;
    readonly schema: z.ZodType<TBody>;
    readonly input: TBody;
    readonly invalidMessage: string;
    readonly csrfToken: string;
    readonly signal?: AbortSignal;
  }): Promise<EditMutationResponseV1> {
    const validated = validateInput(params.schema, params.input, params.invalidMessage);
    return requestAndParse({
      method: params.method,
      path: params.path,
      headers: { "x-daysplice-csrf": params.csrfToken },
      body: validated,
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
      parse: parseEditMutationResponseV1,
      failurePrefix: "Timeline edit failed",
      unexpectedMessage: "The local Daysplice service returned an unexpected edit response.",
    });
  }

  return {
    sessionStatus: sessionTracker.status,
    getHealth(signal?: AbortSignal): Promise<HealthResponseV1> {
      return requestAndParse({
        method: "GET",
        path: HEALTH_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseHealthResponseV1,
        failurePrefix: "Health check failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected health response.",
      });
    },

    getDevices(signal?: AbortSignal): Promise<DevicesResponseV1> {
      return requestAndParse({
        method: "GET",
        path: DEVICES_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseDevicesResponseV1,
        failurePrefix: "Device discovery failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected devices response.",
      });
    },

    async getWatcherEvidence(query, signal) {
      const parsed = validateInput(watcherEvidenceQuerySchema, query, "Invalid inspection interval.");
      return requestAndParse({
        method: "GET",
        path: `${WATCHER_EVIDENCE_PATH}?${new URLSearchParams(parsed).toString()}`,
        ...(signal !== undefined ? { signal } : {}),
        parse: (value) => {
          const result = watcherEvidenceSchema.parse(value);
          const scope = result.query;
          if (scope.deviceId !== parsed.deviceId || scope.start !== parsed.start || scope.end !== parsed.end) {
            throw new Error("The inspection interval changed.");
          }
          return result;
        },
        failurePrefix: "Could not load watcher details",
        unexpectedMessage: "The service returned unexpected watcher details.",
      });
    },

    async getDeviceActivity(
      query: DeviceActivityQueryV1,
      signal?: AbortSignal,
    ): Promise<DeviceActivityResponseV1> {
      const parsed = validateInput(
        deviceActivityQueryV1Schema,
        query,
        "Invalid activity query parameters.",
      );
      const params = new URLSearchParams({
        deviceId: parsed.deviceId,
        start: parsed.start,
        end: parsed.end,
      });
      return requestAndParse({
        method: "GET",
        path: `${DEVICE_ACTIVITY_ENDPOINT_PATH}?${params.toString()}`,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseDeviceActivityResponseV1,
        failurePrefix: "Activity read failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected activity response.",
      });
    },

    async getTimeline(query: TimelineQueryV1, signal?: AbortSignal): Promise<TimelineResponseV1> {
      const params = buildTimelineSearchParams(query);
      return requestAndParse({
        method: "GET",
        path: `${TIMELINE_ENDPOINT_PATH}?${params.toString()}`,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseTimelineResponseV1,
        failurePrefix: "Timeline read failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected timeline response.",
      });
    },

    getSession(signal?: AbortSignal): Promise<UiSessionResponseV1> {
      return requestAndParse({
        method: "GET",
        path: SESSION_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseUiSessionResponseV1,
        failurePrefix: "UI session check failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected session response.",
      });
    },

    // Browsers obtain their HttpOnly UI session cookie via top-level HTML shell navigation
    // and call getSession(); desktop or headless hosts supply their bootstrap secret explicitly.
    establishSession(
      bootstrapSecret?: string,
      signal?: AbortSignal,
    ): Promise<UiSessionResponseV1> {
      return requestAndParse({
        method: "POST",
        path: SESSION_ENDPOINT_PATH,
        ...(bootstrapSecret !== undefined
          ? { headers: { "x-daysplice-bootstrap": bootstrapSecret } }
          : {}),
        ...(signal !== undefined ? { signal } : {}),
        parse: parseUiSessionResponseV1,
        failurePrefix: "UI session establishment failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected session response.",
      });
    },

    getSettings(signal?: AbortSignal): Promise<SettingsResponseV1> {
      return requestAndParse({
        method: "GET",
        path: SETTINGS_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseSettingsResponseV1,
        failurePrefix: "Settings read failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected settings response.",
      });
    },

    async updateSettings(
      request: PatchSettingsRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<SettingsResponseV1> {
      const parsed = patchSettingsRequestV1Schema.safeParse(request);
      if (!parsed.success) {
        throw new DayspliceApiError(
          getPatchSettingsValidationMessage(parsed.error, "Invalid settings update payload."),
          400,
          "invalid-request",
        );
      }
      const validated = parsed.data;
      return requestAndParse({
        method: "PATCH",
        path: SETTINGS_ENDPOINT_PATH,
        headers: { "x-daysplice-csrf": csrfToken },
        body: validated,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseSettingsResponseV1,
        failurePrefix: "Settings update failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected settings response.",
      });
    },

    getIconCacheStatus(signal?: AbortSignal): Promise<IconCacheStatusResponseV1> {
      return requestAndParse({
        method: "GET",
        path: ICON_CACHE_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseIconCacheStatusResponseV1,
        failurePrefix: "Icon cache status read failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected icon cache status response.",
      });
    },

    async refreshIconCache(
      request: IconCacheRefreshRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<IconCacheRefreshResponseV1> {
      const validated = validateInput(
        iconCacheRefreshRequestV1Schema,
        request,
        "Invalid icon cache refresh payload.",
      );
      return requestAndParse({
        method: "POST",
        path: ICON_CACHE_REFRESH_ENDPOINT_PATH,
        headers: { "x-daysplice-csrf": csrfToken },
        body: validated,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseIconCacheRefreshResponseV1,
        failurePrefix: "Icon cache refresh failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected icon cache refresh response.",
      });
    },

    clearIconCache(
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<IconCacheClearResponseV1> {
      return requestAndParse({
        method: "DELETE",
        path: ICON_CACHE_ENDPOINT_PATH,
        headers: { "x-daysplice-csrf": csrfToken },
        ...(signal !== undefined ? { signal } : {}),
        parse: parseIconCacheClearResponseV1,
        failurePrefix: "Icon cache clear failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected icon cache clear response.",
      });
    },

    corrections: (input, csrf, signal) => requestAndParse({ method: "POST", path: CORRECTIONS_PATH, parse: correctionResult.parse,
      body: validateInput(correctionRequest, input, "Check the correction."), headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
      failurePrefix: "Corrections", unexpectedMessage: "Unexpected corrections response." }),
    starter: (input, csrf, signal) => requestAndParse({ method: "POST", path: AI_STARTER_PATH, parse: starterResultSchema.parse,
      body: validateInput(starterSchema, input, "Check your selections."), headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
      failurePrefix: "First week", unexpectedMessage: "Unexpected first week response." }),
    readCatalog: (input, csrf, signal) => catalogRequest(AI_CATALOG_PATH, catalogScopeSchema, input, csrf, signal),
    generateCatalog: (input, csrf, signal) => catalogRequest(AI_CATALOG_GENERATE_PATH, catalogGenerationSchema, input, csrf, signal),
    reviewCatalog: (input, csrf, signal) => catalogRequest(AI_CATALOG_REVIEW_PATH, catalogReviewSchema, input, csrf, signal),
    readAssignments: (input, csrf, signal) => assignmentRequest(AI_ASSIGNMENTS_PATH, aiBriefScopeV1Schema, input, csrf, signal),
    generateAssignments: (input, csrf, signal) => assignmentRequest(AI_ASSIGNMENTS_GENERATE_PATH, assignmentGenerationSchema, input, csrf, signal),
    reviewAssignments: (input, csrf, signal) => assignmentRequest(AI_ASSIGNMENTS_APPLY_PATH, assignmentReviewSchema, input, csrf, signal),
    readTitles: (input, csrf, signal) => titleRequest(AI_TITLES_PATH, aiBriefScopeV1Schema, input, csrf, signal),
    generateTitles: (input, csrf, signal) => titleRequest(AI_TITLES_GENERATE_PATH, titleGenerationSchema, input, csrf, signal),
    reviewTitles: (input, csrf, signal) => titleRequest(AI_TITLES_REVIEW_PATH, titleReviewSchema, input, csrf, signal),
    readNarrative(input, csrf, signal) {
      return requestAndParse({ method: "POST", path: NARRATIVE_PATH, parse: narrativeResponseSchema.parse,
        body: validateInput(narrativeScopeSchema, input, "Check the period."), headers: { "x-daysplice-csrf": csrf },
        ...(signal ? { signal } : {}), failurePrefix: "Cannot read review", unexpectedMessage: "Unexpected review response." });
    },
    generateNarrative(input, csrf, signal) {
      return requestAndParse({ method: "POST", path: NARRATIVE_GENERATE_PATH, parse: narrativeResponseSchema.parse,
        body: validateInput(generateNarrativeSchema, input, "Check the preview."), headers: { "x-daysplice-csrf": csrf },
        ...(signal ? { signal } : {}), failurePrefix: "Cannot generate review", unexpectedMessage: "Unexpected review response." });
    },
    readBrief(input, csrf, signal) {
      return requestAndParse({ method: "POST", path: AI_BRIEF_PATH, parse: briefResponseV1Schema.parse,
        body: validateInput(aiBriefScopeV1Schema, input, "Choose a device and day."),
        headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
        failurePrefix: "Cannot read brief", unexpectedMessage: "Unexpected brief response." });
    },
    generateBrief(input, csrf, signal) {
      return requestAndParse({ method: "POST", path: AI_GENERATE_BRIEF_PATH, parse: briefResponseV1Schema.parse,
        body: validateInput(generateBriefV1Schema, input, "Check the preview and writing preferences."),
        headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
        failurePrefix: "Cannot generate brief", unexpectedMessage: "Unexpected brief response." });
    },
    webPush(command, csrf, signal) {
      return requestAndParse({ method: "POST", path: pushPath, parse: pushResponse.parse, signal,
        body: validateInput(pushCommand, command, "Check your browser's push subscription."),
        headers: { "x-daysplice-csrf": csrf }, failurePrefix: "Cannot update Web Push", unexpectedMessage: "Unexpected Web Push response." });
    },
    autopilot(command, csrf, signal) {
      const { action } = command;
      if (action === "quarantine-demo") throw new Error("Example available only in Demo.");
      const path = action === "run" ? autopilotPaths.runs : action === "rollback" ? `${autopilotPaths.runs}/${command.id}/rollback` : autopilotPaths[action];
      return requestAndParse({ method: action === "status" ? "GET" : action === "settings" ? "PUT" : "POST", path,
        parse: autopilotResponseSchema.parse, ...(signal ? { signal } : {}),
        ...(action === "status" ? {} : { headers: { "x-daysplice-csrf": csrf }, body: "input" in command ? command.input : {} }),
        failurePrefix: "Cannot update Autopilot", unexpectedMessage: "Unexpected Autopilot response." });
    },
    getAiPolicy(signal) {
      return requestAndParse({ method: "GET", path: AI_POLICY_ENDPOINT_PATH, parse: parseAiPolicyResponseV1,
        ...(signal ? { signal } : {}), failurePrefix: "Cannot read AI settings", unexpectedMessage: "Unexpected policy response." });
    },
    async putAiPolicy(input, csrf, signal) {
      return requestAndParse({ method: "PUT", path: AI_POLICY_ENDPOINT_PATH, parse: parseAiPolicyResponseV1,
        body: validateInput(putAiDisclosurePolicyRequestV1Schema, input, "Check the disclosure settings."),
        headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
        failurePrefix: "Cannot save AI settings", unexpectedMessage: "Unexpected policy response." });
    },
    async previewAiPacket(input, csrf, signal) {
      return requestAndParse({ method: "POST", path: AI_PACKETS_PREVIEW_ENDPOINT_PATH, parse: parseAiPacketPreviewResponseV1,
        body: validateInput(aiPacketPreviewRequestV1Schema, input, "Choose a device and date."),
        headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
        failurePrefix: "Cannot preview data", unexpectedMessage: "Unexpected preview response." });
    },
    async verifyAiPacket(input, csrf, signal) {
      return requestAndParse({ method: "POST", path: AI_PACKETS_VERIFY_ENDPOINT_PATH, parse: parseAiPolicyResponseV1,
        body: validateInput(verifyAiPacketRequestV1Schema, input, "Choose a fresh preview."),
        headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
        failurePrefix: "Cannot verify preview", unexpectedMessage: "Unexpected policy response." });
    },
    getAiRuns(signal) {
      return requestAndParse({ method: "GET", path: AI_RUNS_ENDPOINT_PATH, parse: parseAiRunsListResponseV1,
        ...(signal ? { signal } : {}), failurePrefix: "Cannot read history", unexpectedMessage: "Unexpected history response." });
    },
    clearAiRuns(csrf, signal) {
      return requestAndParse({ method: "DELETE", path: AI_RUNS_ENDPOINT_PATH, parse: parseAiRunsClearResponseV1,
        headers: { "x-daysplice-csrf": csrf }, ...(signal ? { signal } : {}),
        failurePrefix: "Cannot clear history", unexpectedMessage: "Unexpected history response." });
    },
    getAiProviders(signal?: AbortSignal): Promise<AiProvidersResponseV1> {
      return requestAndParse({
        method: "GET",
        path: AI_PROVIDERS_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseAiProvidersResponseV1,
        failurePrefix: "AI providers inspection failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected AI providers response.",
      });
    },

    async updateAiProviderSettings(
      request: PatchAiProviderSettingsRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<AiProvidersResponseV1> {
      const validated = validateInput(
        patchAiProviderSettingsRequestV1Schema,
        request,
        "Invalid AI provider settings payload.",
      );
      return requestAndParse({
        method: "PATCH",
        path: AI_PROVIDERS_ENDPOINT_PATH,
        headers: { "x-daysplice-csrf": csrfToken },
        body: validated,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseAiProvidersResponseV1,
        failurePrefix: "AI provider settings update failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected AI providers response.",
      });
    },

    async testAiProvider(
      providerId: AiDisplayProviderIdV1,
      request: TestAiProviderRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<AiProviderTestResponseV1> {
      const parsedId = aiProviderIdV1Schema.safeParse(providerId);
      if (!parsedId.success) {
        throw new DayspliceApiError(
          "Unknown AI provider id for live test connection.",
          400,
          "invalid-request",
        );
      }
      const validated = validateInput(
        testAiProviderRequestV1Schema,
        request,
        "Invalid AI provider test payload.",
      );
      return requestAndParse({
        method: "POST",
        path: buildAiProviderTestEndpointPath(parsedId.data),
        headers: { "x-daysplice-csrf": csrfToken },
        body: validated,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseAiProviderTestResponseV1,
        failurePrefix: "AI provider test connection failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected AI provider test response.",
      });
    },

    async getEditedTimeline(
      query: TimelineQueryV1,
      signal?: AbortSignal,
    ): Promise<EditedTimelineResponseV1> {
      const params = buildTimelineSearchParams(query);
      return requestAndParse({
        method: "GET",
        path: `${EDITED_TIMELINE_ENDPOINT_PATH}?${params.toString()}`,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseEditedTimelineResponseV1,
        failurePrefix: "Edited timeline read failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected edited timeline response.",
      });
    },

    async getReportSummary(
      query: ReportSummaryQuery,
      signal?: AbortSignal,
    ): Promise<ReportSummaryResponseV1> {
      const params = buildTimelineSearchParams(query.timelineQuery);
      if (query.basis !== undefined) {
        params.set("basis", query.basis);
      }
      if (query.projectId !== undefined && query.projectId !== null) {
        params.set("projectId", query.projectId);
      }
      if (query.categoryId !== undefined && query.categoryId !== null) {
        params.set("categoryId", query.categoryId);
      }
      return requestAndParse({
        method: "GET",
        path: `${REPORTS_SUMMARY_ENDPOINT_PATH}?${params.toString()}`,
        headers: { [HIDDEN_COVERAGE_HEADER]: "1" },
        ...(signal !== undefined ? { signal } : {}),
        parse: parseReportSummaryResponseV1,
        failurePrefix: "Report summary read failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected report summary response.",
      });
    },

    async getRollupSummary(
      query: RollupSummaryQuery,
      signal?: AbortSignal,
    ): Promise<RollupSummaryResponseV1> {
      const candidate: Record<string, unknown> = {
        horizon: query.horizon,
        deviceId: query.deviceId,
        ...(query.horizon === "month"
          ? { month: query.month }
          : query.horizon === "quarter"
            ? { quarter: query.quarter }
            : query.horizon === "year"
              ? { year: query.year }
              : { startDate: query.startDate, endDate: query.endDate }),
        ...(query.basis !== undefined ? { basis: query.basis } : {}),
        ...(query.projectId !== undefined && query.projectId !== null
          ? { projectId: query.projectId }
          : {}),
        ...(query.categoryId !== undefined && query.categoryId !== null
          ? { categoryId: query.categoryId }
          : {}),
      };
      const parsedResult = rollupSummaryHttpQueryV1Schema.safeParse(candidate);
      if (!parsedResult.success) {
        throw new DayspliceApiError(
          "Invalid rollup summary query parameters.",
          400,
          "invalid-request",
        );
      }
      const parsed = parsedResult.data;
      const params = new URLSearchParams({
        horizon: parsed.horizon,
        deviceId: parsed.deviceId,
      });
      if (parsed.horizon === "month") {
        params.set("month", parsed.month);
      } else if (parsed.horizon === "quarter") {
        params.set("quarter", parsed.quarter);
      } else if (parsed.horizon === "year") {
        params.set("year", parsed.year);
      } else {
        params.set("startDate", parsed.startDate);
        params.set("endDate", parsed.endDate);
      }
      if (parsed.basis !== undefined) {
        params.set("basis", parsed.basis);
      }
      if (parsed.projectId !== undefined) {
        params.set("projectId", parsed.projectId);
      }
      if (parsed.categoryId !== undefined) {
        params.set("categoryId", parsed.categoryId);
      }
      return requestAndParse({
        method: "GET",
        path: `${REPORTS_ROLLUP_ENDPOINT_PATH}?${params.toString()}`,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseRollupSummaryResponseV1,
        failurePrefix: "Rollup summary read failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected rollup summary response.",
      });
    },

    getRevisions(signal?: AbortSignal): Promise<RevisionsResponseV1> {
      return requestAndParse({
        method: "GET",
        path: EDIT_REVISIONS_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseRevisionsResponseV1,
        failurePrefix: "Revision history read failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected revision history response.",
      });
    },

    getOrganization(signal?: AbortSignal): Promise<OrganizationResponseV1> {
      return requestAndParse({
        method: "GET",
        path: EDIT_ORGANIZATION_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseOrganizationResponseV1,
        failurePrefix: "Organization catalog read failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected projects and categories response.",
      });
    },

    createEntry(
      request: CreateManualEntryRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_ENTRIES_ENDPOINT_PATH,
        schema: createManualEntryRequestV1Schema,
        input: request,
        invalidMessage: "Invalid manual entry payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    updateEntry(
      entryId: string,
      request: UpdateManualEntryRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = entryId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Invalid entry identifier.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "PATCH",
        path: `${EDIT_ENTRIES_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}`,
        schema: updateManualEntryRequestV1Schema,
        input: request,
        invalidMessage: "Invalid entry update payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    splitEntry(
      entryId: string,
      request: SplitEntryRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = entryId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Invalid entry identifier.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "POST",
        path: `${EDIT_ENTRIES_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}/split`,
        schema: splitEntryRequestV1Schema,
        input: request,
        invalidMessage: "Invalid split entry payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    mergeEntries(
      request: MergeEntriesRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_ENTRIES_MERGE_ENDPOINT_PATH,
        schema: mergeEntriesRequestV1Schema,
        input: request,
        invalidMessage: "Invalid merge entries payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    deleteEntry(
      entryId: string,
      request: DeleteManualEntryRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = entryId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Invalid entry identifier.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "DELETE",
        path: `${EDIT_ENTRIES_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}`,
        schema: deleteManualEntryRequestV1Schema,
        input: request,
        invalidMessage: "Invalid entry delete payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    hideSpan(
      request: HideCapturedSpanRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_HIDE_ENDPOINT_PATH,
        schema: hideCapturedSpanRequestV1Schema,
        input: request,
        invalidMessage: "Invalid hide span payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    correctCapturedSpan(
      request: CorrectCapturedSpanRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_CORRECT_ENDPOINT_PATH,
        schema: correctCapturedSpanRequestV1Schema,
        input: request,
        invalidMessage: "Invalid captured-span correction payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    restoreSpan(
      request: RestoreCorrectionRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_RESTORE_ENDPOINT_PATH,
        schema: restoreCorrectionRequestV1Schema,
        input: request,
        invalidMessage: "Invalid restore payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    createProject(
      request: CreateProjectRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_PROJECTS_ENDPOINT_PATH,
        schema: createProjectRequestV1Schema,
        input: request,
        invalidMessage: "Invalid project payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    updateProject(
      projectId: string,
      request: UpdateProjectRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = projectId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Invalid project identifier.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "PATCH",
        path: `${EDIT_PROJECTS_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}`,
        schema: updateProjectRequestV1Schema,
        input: request,
        invalidMessage: "Invalid project update payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    createCategory(
      request: CreateCategoryRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_CATEGORIES_ENDPOINT_PATH,
        schema: createCategoryRequestV1Schema,
        input: request,
        invalidMessage: "Invalid category payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    updateCategory(
      categoryId: string,
      request: UpdateCategoryRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = categoryId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Invalid category identifier.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "PATCH",
        path: `${EDIT_CATEGORIES_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}`,
        schema: updateCategoryRequestV1Schema,
        input: request,
        invalidMessage: "Invalid category update payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    setSpanFieldOverride(
      request: SetSpanFieldOverrideRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_OVERRIDES_ENDPOINT_PATH,
        schema: setSpanFieldOverrideRequestV1Schema,
        input: request,
        invalidMessage: "Invalid field override payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    batchAssign(
      request: BatchAssignRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
        schema: batchAssignRequestV1Schema,
        input: request,
        invalidMessage: "Invalid batch assignment payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    createWorkBlock(
      request: CreateWorkBlockRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_WORK_BLOCKS_ENDPOINT_PATH,
        schema: createWorkBlockRequestV1Schema,
        input: request,
        invalidMessage: "Invalid Work Block payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    updateWorkBlock(
      blockId: string,
      request: UpdateWorkBlockRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = blockId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Work Block identifier is required.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "PATCH",
        path: `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}`,
        schema: updateWorkBlockRequestV1Schema,
        input: request,
        invalidMessage: "Invalid Work Block update payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    deleteWorkBlock(
      blockId: string,
      request: DeleteWorkBlockRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = blockId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Work Block identifier is required.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "DELETE",
        path: `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}`,
        schema: deleteWorkBlockRequestV1Schema,
        input: request,
        invalidMessage: "Invalid Work Block delete payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    splitWorkBlock(
      blockId: string,
      request: SplitWorkBlockRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = blockId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Work Block identifier is required.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "POST",
        path: `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}/split`,
        schema: splitWorkBlockRequestV1Schema,
        input: request,
        invalidMessage: "Invalid Work Block split payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    mergeWorkBlocks(
      request: MergeWorkBlocksRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH,
        schema: mergeWorkBlocksRequestV1Schema,
        input: request,
        invalidMessage: "Invalid Work Block merge payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    convertWorkBlockToEntry(
      blockId: string,
      request: ConvertWorkBlockToEntryRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = blockId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Work Block identifier is required.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "POST",
        path: `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}/convert-to-entry`,
        schema: convertWorkBlockToEntryRequestV1Schema,
        input: request,
        invalidMessage: "Invalid Work Block conversion payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    repairCorrectionsToWorkBlocks(
      request: RepairCorrectionsToWorkBlocksRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
        schema: repairCorrectionsToWorkBlocksRequestV1Schema,
        input: request,
        invalidMessage: "Invalid legacy correction repair payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    deleteSpanFieldOverride(
      overrideId: string,
      request: DeleteSpanFieldOverrideRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      const trimmedId = overrideId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Invalid override identifier.", 400, "invalid-request"),
        );
      }
      return runEditMutation({
        method: "DELETE",
        path: `${EDIT_OVERRIDES_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}`,
        schema: deleteSpanFieldOverrideRequestV1Schema,
        input: request,
        invalidMessage: "Invalid field override delete payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    getRules(signal?: AbortSignal): Promise<RulesResponseV1> {
      return requestAndParse({
        method: "GET",
        path: EDIT_RULES_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseRulesResponseV1,
        failurePrefix: "Rules request failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected rules response.",
      });
    },

    async previewRules(
      request: PreviewRulesRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<RulesPreviewResponseV1> {
      const validated = validateInput(
        previewRulesRequestV1Schema,
        request,
        "Invalid rules preview payload.",
      );
      return requestAndParse({
        method: "POST",
        path: EDIT_RULES_PREVIEW_ENDPOINT_PATH,
        headers: { "x-daysplice-csrf": csrfToken },
        body: validated,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseRulesPreviewResponseV1,
        failurePrefix: "Rules preview failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected rules preview response.",
      });
    },

    async replaceRules(
      request: ReplaceRulesRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<RulesResponseV1> {
      const validated = validateInput(
        replaceRulesRequestV1Schema,
        request,
        "Invalid assignment rules payload.",
      );
      return requestAndParse({
        method: "PUT",
        path: EDIT_RULES_ENDPOINT_PATH,
        headers: { "x-daysplice-csrf": csrfToken },
        body: validated,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseRulesResponseV1,
        failurePrefix: "Rules update failed",
        unexpectedMessage: "The local Daysplice service returned an unexpected rules response.",
      });
    },

    undoLatest(
      request: UndoRevisionRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<EditMutationResponseV1> {
      return runEditMutation({
        method: "POST",
        path: EDIT_UNDO_ENDPOINT_PATH,
        schema: undoRevisionRequestV1Schema,
        input: request,
        invalidMessage: "Invalid undo payload.",
        csrfToken,
        ...(signal !== undefined ? { signal } : {}),
      });
    },

    listAgentProposals(signal?: AbortSignal): Promise<UiAgentProposalsResponseV1> {
      return requestAndParse({
        method: "GET",
        path: EDIT_PROPOSALS_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseUiAgentProposalsResponseV1,
        failurePrefix: "Agent proposals request failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected agent proposals response.",
      });
    },

    approveAgentProposal(
      proposalId: string,
      request: ApproveAgentProposalRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<ApproveAgentProposalResponseV1> {
      const trimmedId = proposalId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Invalid proposal identifier.", 400, "invalid-request"),
        );
      }
      const validated = validateInput(
        approveAgentProposalRequestV1Schema,
        request,
        "Invalid approval confirmation payload.",
      );
      return requestAndParse({
        method: "POST",
        path: `${EDIT_PROPOSALS_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}/approve`,
        headers: { "x-daysplice-csrf": csrfToken },
        body: validated,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseApproveAgentProposalResponseV1,
        failurePrefix: "Proposal approval failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected proposal approval response.",
      });
    },

    rejectAgentProposal(
      proposalId: string,
      request: RejectAgentProposalRequestV1,
      csrfToken: string,
      signal?: AbortSignal,
    ): Promise<RejectAgentProposalResponseV1> {
      const trimmedId = proposalId.trim();
      if (trimmedId.length === 0) {
        return Promise.reject(
          new DayspliceApiError("Invalid proposal identifier.", 400, "invalid-request"),
        );
      }
      const validated = validateInput(
        rejectAgentProposalRequestV1Schema,
        request,
        "Invalid proposal rejection payload.",
      );
      return requestAndParse({
        method: "POST",
        path: `${EDIT_PROPOSALS_ENDPOINT_PATH}/${encodeURIComponent(trimmedId)}/reject`,
        headers: { "x-daysplice-csrf": csrfToken },
        body: validated,
        ...(signal !== undefined ? { signal } : {}),
        parse: parseRejectAgentProposalResponseV1,
        failurePrefix: "Proposal rejection failed",
        unexpectedMessage:
          "The local Daysplice service returned an unexpected proposal rejection response.",
      });
    },
  };
}
