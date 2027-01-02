import { watcherCatalog, type WatcherCatalog } from "../../shared/watcherContext.ts";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { AutoCommand, AutopilotResponse } from "../../contracts/autopilot.ts";
import type { PushRequest } from "../../contracts/webPush.ts";
import { DEFAULT_ICON_SETTINGS_V1, DEFAULT_REVIEW_SETTINGS_V1 } from "../../contracts/index.ts";
import type {
  AiPacketPreviewRequestV1, VerifyAiPacketRequestV1, PutAiDisclosurePolicyRequestV1,
  AiDisplayProviderIdV1,
  AiProvidersResponseV1,
  AiProviderTestResponseV1,
  ApiErrorCodeV1,
  ApproveAgentProposalRequestV1,
  ApproveAgentProposalResponseV1,
  BatchAssignRequestV1,
  CategoryV1,
  ConvertWorkBlockToEntryRequestV1,
  CorrectCapturedSpanRequestV1,
  CreateManualEntryRequestV1,
  CreateProjectRequestV1,
  CreateWorkBlockRequestV1,
  DevicesResponseV1,
  DiscoveredDeviceV1,
  EditedTimelineResponseV1,
  EditMutationResponseV1,
  EntryConflictSummaryV1,
  HealthResponseV1,
  HideCapturedSpanRequestV1,
  IconCacheClearResponseV1,
  IconCacheRefreshRequestV1,
  IconCacheRefreshResponseV1,
  IconCacheStatusResponseV1,
  IconSettingsV1,
  MergeEntriesRequestV1,
  MergeWorkBlocksRequestV1,
  PatchAiProviderSettingsRequestV1,
  PatchSettingsRequestV1,
  PreviewRulesRequestV1,
  OrganizationResponseV1,
  ProjectV1,
  RejectAgentProposalRequestV1,
  RejectAgentProposalResponseV1,
  RepairCorrectionsToWorkBlocksRequestV1,
  ReplaceRulesRequestV1,
  ReportSummaryResponseV1,
  RollupSummaryResponseV1,
  RestoreCorrectionRequestV1,
  ReviewSettingsV1,
  RevisionsResponseV1,
  RulesPreviewResponseV1,
  RulesResponseV1,
  SettingsResponseV1,
  SetSpanFieldOverrideRequestV1,
  SplitEntryRequestV1,
  SplitWorkBlockRequestV1,
  TestAiProviderRequestV1,
  UiAgentProposalsResponseV1,
  UpdateCategoryRequestV1,
  UpdateManualEntryRequestV1,
  UpdateProjectRequestV1,
  UpdateWorkBlockRequestV1,
} from "../../contracts/index.ts";
import {
  addCalendarDays,
  addCalendarMonths,
  buildReportRangeQuery,
  countInclusiveCalendarDays,
  createDefaultGlobalCategories,
  formatLocalDateInTimeZone,
  getLocalWeekRange,
  getLocalDayRange,
  getMonthKeyForDate,
  getQuarterKeyForDate,
  getYearKeyForDate,
  isValidIsoDate,
  MAX_LONG_RANGE_DAYS,
  UNASSIGNED_FILTER_VALUE,
  type LongRangeHorizon,
  type ReportRangePreset,
  type TimelineOrganizationFilter,
} from "../../domain/index.ts";
import {
  DayspliceApiError,
  type DayspliceClient,
  type RollupSummaryQuery,
} from "../api/index.ts";
import { isToolView, parseWorkspaceRoute, type WorkspaceRoute } from "./workspaceRoute.ts";
import {
  readHistoryReturnMetadata,
  useWorkspaceHistory,
  type HistoryReturnMetadata,
  type NonSettingsRangeView,
} from "./useWorkspaceHistory.ts";
import { createDemoClient, DEMO_DEFAULT_DATE } from "./demoClient.ts";

export type ReviewMode = "live" | "demo";
export type TimelineViewBasis = "edited" | "observed";
export type TimelineRangeView =
  | "day"
  | "week"
  | "month"
  | "quarter"
  | "year"
  | "custom"
  | "reports"
  | "organize"
  | "settings";

export function isLongRangeHorizonView(view: TimelineRangeView): view is LongRangeHorizon {
  return view === "month" || view === "quarter" || view === "year" || view === "custom";
}

export interface LoadError {
  readonly message: string;
  readonly code?: ApiErrorCodeV1;
  readonly status?: number;
}

export interface MutationError extends LoadError {
  readonly conflicts?: readonly EntryConflictSummaryV1[];
}

export type AsyncResource<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly data: T }
  | { readonly status: "error"; readonly error: LoadError };

export interface UseDayReviewOptions {
  readonly exampleClient?: DayspliceClient;
  readonly liveClient: DayspliceClient;
  readonly onHistoryRestore: (route: WorkspaceRoute, historyMeta: HistoryReturnMetadata) => void;
  readonly onGuardLeave?: (resume: () => void) => boolean;
  readonly returnView?: NonSettingsRangeView;
  readonly initialMode?: ReviewMode;
  readonly initialDate?: string;
  readonly initialDeviceId?: string;
  readonly initialRangeView?: TimelineRangeView;
}

export interface StatusAnnouncement {
  readonly id: number;
  readonly text: string;
}

interface CatalogCallbacks {
  readonly onCreated?: (result: EditMutationResponseV1) => void;
  readonly onFailure?: (error: MutationError) => void;
}

interface MutationCallbacks {
  readonly onFailure?: (error: MutationError) => void;
  readonly onEntryConflict?: () => void;
  readonly onEntrySaved?: (id: string) => void;
}

export interface DayReviewController {
  readonly aiData: {
    demo: boolean;
    watchers: (day: string, signal: AbortSignal) => Promise<WatcherCatalog>;
    autoDevice: () => Promise<string>;
    webPush: PushRequest;
    autopilot: (command: AutoCommand, signal?: AbortSignal) => Promise<AutopilotResponse>;
    autoStatus: AutopilotResponse | null;
    autoProvider: () => Promise<string | null>;
    readNarrative: (scope: Parameters<DayspliceClient["readNarrative"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["readNarrative"]>;
    generateNarrative: (input: Parameters<DayspliceClient["generateNarrative"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["generateNarrative"]>;
    corrections: (input: Parameters<DayspliceClient["corrections"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["corrections"]>;
    starter: (input: Parameters<DayspliceClient["starter"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["starter"]>;
    readCatalog: (scope: Parameters<DayspliceClient["readCatalog"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["readCatalog"]>;
    generateCatalog: (input: Parameters<DayspliceClient["generateCatalog"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["generateCatalog"]>;
    reviewCatalog: (input: Parameters<DayspliceClient["reviewCatalog"]>[0]) => ReturnType<DayspliceClient["reviewCatalog"]>;
    readAssignments: (scope: Parameters<DayspliceClient["readAssignments"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["readAssignments"]>;
    generateAssignments: (input: Parameters<DayspliceClient["generateAssignments"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["generateAssignments"]>;
    reviewAssignments: (input: Parameters<DayspliceClient["reviewAssignments"]>[0]) => ReturnType<DayspliceClient["reviewAssignments"]>;
    readTitles: (scope: Parameters<DayspliceClient["readTitles"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["readTitles"]>;
    generateTitles: (input: Parameters<DayspliceClient["generateTitles"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["generateTitles"]>;
    reviewTitles: (input: Parameters<DayspliceClient["reviewTitles"]>[0]) => ReturnType<DayspliceClient["reviewTitles"]>;
    readBrief: (scope: Parameters<DayspliceClient["readBrief"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["readBrief"]>;
    generateBrief: (input: Parameters<DayspliceClient["generateBrief"]>[0], signal: AbortSignal) => ReturnType<DayspliceClient["generateBrief"]>;
    load: DayspliceClient["getAiPolicy"];
    save: (input: PutAiDisclosurePolicyRequestV1) => ReturnType<DayspliceClient["putAiPolicy"]>;
    preview: (input: Omit<AiPacketPreviewRequestV1, "deviceId">) => ReturnType<DayspliceClient["previewAiPacket"]>;
    verify: (input: VerifyAiPacketRequestV1) => ReturnType<DayspliceClient["verifyAiPacket"]>;
    history: DayspliceClient["getAiRuns"];
    forget: () => ReturnType<DayspliceClient["clearAiRuns"]>;
  };
  readonly mode: ReviewMode;
  readonly setMode: (nextMode: ReviewMode) => void;
  readonly rangeView: TimelineRangeView;
  readonly setRangeView: (nextView: TimelineRangeView) => void;
  readonly viewBasis: TimelineViewBasis;
  readonly setViewBasis: (basis: TimelineViewBasis) => void;
  readonly organizationFilter: TimelineOrganizationFilter;
  readonly setProjectFilter: (projectId: string | null) => void;
  readonly setCategoryFilter: (categoryId: string | null) => void;
  readonly clearOrganizationFilters: () => void;
  readonly health: AsyncResource<HealthResponseV1>;
  /** True once the local service no longer knows this tab's session, so only a reload can bring it back. */
  readonly sessionLost: boolean;
  readonly devices: AsyncResource<DevicesResponseV1>;
  readonly timeline: AsyncResource<EditedTimelineResponseV1> | null;
  readonly weekTimeline: AsyncResource<EditedTimelineResponseV1> | null;
  readonly loadEditorDay: DayspliceClient["getEditedTimeline"];
  readonly loadReportSummary: DayspliceClient["getReportSummary"];
  readonly reportSummary: AsyncResource<ReportSummaryResponseV1> | null;
  readonly rollupSummary: AsyncResource<RollupSummaryResponseV1> | null;
  readonly reportPreset: ReportRangePreset;
  readonly reportCustomStartDate: string;
  readonly reportCustomEndDate: string;
  readonly reportRangeError: string | null;
  readonly setReportPreset: (preset: ReportRangePreset) => void;
  readonly setReportCustomDates: (startDate: string, endDate: string) => void;
  readonly customStartDate: string;
  readonly customEndDate: string;
  readonly customRangeError: string | null;
  readonly setCustomDates: (startDate: string, endDate: string) => void;
  readonly organization: AsyncResource<OrganizationResponseV1> | null;
  readonly catalogProjects: readonly ProjectV1[];
  readonly catalogCategories: readonly CategoryV1[];
  readonly selectedDeviceId: string | null;
  readonly selectedDate: string | null;
  readonly todayDate: string | null;
  readonly isMutating: boolean;
  readonly isRefreshing: boolean;
  readonly mutationError: MutationError | null;
  readonly statusAnnouncement: StatusAnnouncement | null;
  readonly setDeviceId: (deviceId: string) => void;
  readonly setDate: (isoDate: string) => void;
  readonly goToPreviousDay: () => void;
  readonly goToNextDay: () => void;
  readonly goToPreviousWeek: () => void;
  readonly goToNextWeek: () => void;
  readonly goToPreviousMonth: () => void;
  readonly goToNextMonth: () => void;
  readonly goToPreviousQuarter: () => void;
  readonly goToNextQuarter: () => void;
  readonly goToPreviousYear: () => void;
  readonly goToNextYear: () => void;
  readonly goToToday: () => void;
  readonly retry: () => void;
  readonly refreshTimeline: () => void;
  readonly clearMutationError: () => void;
  readonly createEntry: (
    request: Omit<CreateManualEntryRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly updateEntry: (
    entryId: string,
    request: Omit<UpdateManualEntryRequestV1, "expectedRevision">,
    options?: MutationCallbacks,
  ) => Promise<boolean>;
  readonly splitEntry: (
    entryId: string,
    request: Omit<SplitEntryRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly mergeEntries: (
    request: Omit<MergeEntriesRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly deleteEntry: (entryId: string) => Promise<boolean>;
  readonly hideSpan: (
    request: Omit<HideCapturedSpanRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly correctCapturedSpan: (
    request: Omit<CorrectCapturedSpanRequestV1, "expectedRevision">,
    options?: MutationCallbacks,
  ) => Promise<boolean>;
  readonly restoreSpan: (
    request: Omit<RestoreCorrectionRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly createOrganization: (
    kind: "project" | "category",
    request: CreateProjectRequestV1,
    callbacks?: CatalogCallbacks,
  ) => Promise<boolean>;
  readonly updateProject: (
    projectId: string,
    request: Omit<UpdateProjectRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly updateCategory: (
    categoryId: string,
    request: Omit<UpdateCategoryRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly setSpanFieldOverride: (
    request: Omit<SetSpanFieldOverrideRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly deleteSpanFieldOverride: (overrideId: string) => Promise<boolean>;
  readonly batchAssign: (
    request: Omit<BatchAssignRequestV1, "expectedRevision">,
    successMessage?: string,
  ) => Promise<boolean>;
  readonly createWorkBlock: (
    request: CreateWorkBlockRequestV1,
    successMessage?: string,
  ) => Promise<boolean>;
  readonly updateWorkBlock: (
    blockId: string,
    request: UpdateWorkBlockRequestV1,
    successMessage?: string,
  ) => Promise<boolean>;
  readonly deleteWorkBlock: (
    blockId: string,
    expectedRevision?: number,
  ) => Promise<boolean>;
  readonly splitWorkBlock: (
    blockId: string,
    request: SplitWorkBlockRequestV1,
  ) => Promise<boolean>;
  readonly mergeWorkBlocks: (
    request: MergeWorkBlocksRequestV1,
  ) => Promise<boolean>;
  readonly convertWorkBlockToEntry: (
    blockId: string,
    request: ConvertWorkBlockToEntryRequestV1,
  ) => Promise<boolean>;
  readonly repairCorrectionsToWorkBlocks: (
    request: Omit<RepairCorrectionsToWorkBlocksRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly loadRangeTimeline: (
    deviceId: string,
    startIso: string,
    endIso: string,
    signal?: AbortSignal,
  ) => Promise<EditedTimelineResponseV1>;
  readonly rulesRefreshVersion: number;
  readonly loadRules: (signal?: AbortSignal) => Promise<RulesResponseV1>;
  readonly previewRules: (
    request: PreviewRulesRequestV1,
    signal?: AbortSignal,
  ) => Promise<RulesPreviewResponseV1>;
  readonly replaceRules: (
    request: ReplaceRulesRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: RulesResponseV1 }
    | { readonly ok: false; readonly stalePreview: boolean; readonly message: string }
  >;
  readonly loadAgentProposals: (signal?: AbortSignal) => Promise<UiAgentProposalsResponseV1>;
  readonly loadRevisions: (signal?: AbortSignal) => Promise<RevisionsResponseV1>;
  readonly approveAgentProposal: (
    proposalId: string,
    request: ApproveAgentProposalRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: ApproveAgentProposalResponseV1 }
    | { readonly ok: false; readonly code?: ApiErrorCodeV1; readonly message: string }
  >;
  readonly rejectAgentProposal: (
    proposalId: string,
    request: RejectAgentProposalRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: RejectAgentProposalResponseV1 }
    | { readonly ok: false; readonly code?: ApiErrorCodeV1; readonly message: string }
  >;
  readonly loadWatcherEvidence: DayspliceClient["getWatcherEvidence"];
  readonly loadSettings: (signal?: AbortSignal) => Promise<SettingsResponseV1>;
  readonly updateSettings: (
    request: PatchSettingsRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: SettingsResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly iconSettings: IconSettingsV1;
  readonly iconCacheVersion: number;
  readonly iconSettingsLoaded: boolean;
  readonly reviewSettings: ReviewSettingsV1;
  readonly loadIconCacheStatus: (signal?: AbortSignal) => Promise<IconCacheStatusResponseV1>;
  readonly refreshIconCache: (
    request?: IconCacheRefreshRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: IconCacheRefreshResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly clearIconCache: () => Promise<
    | { readonly ok: true; readonly response: IconCacheClearResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly loadAiProviders: (signal?: AbortSignal) => Promise<AiProvidersResponseV1>;
  readonly updateAiProviderSettings: (
    request: PatchAiProviderSettingsRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: AiProvidersResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly testAiProvider: (
    providerId: AiDisplayProviderIdV1,
    request?: TestAiProviderRequestV1,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly ok: true; readonly response: AiProviderTestResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  /** Pass the revision the Undo is for, so a later change is never undone in its place. */
  readonly undoLatest: (expectedRevision?: number) => Promise<boolean>;
}

function toLoadError(error: unknown, fallbackMessage: string): LoadError {
  if (error instanceof DayspliceApiError) {
    return {
      message: error.message,
      status: error.status,
      ...(error.code !== undefined ? { code: error.code } : {}),
    };
  }
  return { message: fallbackMessage };
}

function toMutationError(error: unknown, fallbackMessage: string): MutationError {
  if (error instanceof DayspliceApiError) {
    return {
      message: error.message,
      status: error.status,
      ...(error.code !== undefined ? { code: error.code } : {}),
      ...(error.conflicts !== undefined ? { conflicts: error.conflicts } : {}),
    };
  }
  return { message: fallbackMessage };
}

function chooseDefaultDeviceId(
  devices: readonly DiscoveredDeviceV1[],
  preferredId: string | null,
): string | null {
  if (devices.length === 0) {
    return null;
  }
  if (preferredId !== null && devices.some((device) => device.deviceId === preferredId)) {
    return preferredId;
  }
  const withBothWatchers = devices.find(
    (device) => device.watchers.window === "present" && device.watchers.afk === "present",
  );
  if (withBothWatchers !== undefined) {
    return withBothWatchers.deviceId;
  }
  const withWindow = devices.find((device) => device.watchers.window === "present");
  return withWindow?.deviceId ?? devices[0]?.deviceId ?? null;
}

export function useDayReview(options: UseDayReviewOptions): DayReviewController {
  const demoClient = useMemo(
    () => options.exampleClient ?? createDemoClient({ sampleRules: true }),
    [options.exampleClient],
  );
  const urlDefaults = useMemo(() => {
    // The gallery owns its search parameters. A sample always starts from demo defaults.
    const url = options.exampleClient ? new URL("/demo", window.location.href) : new URL(window.location.href);
    return parseWorkspaceRoute(url);
  }, [options.exampleClient]);

  const [mode, setModeState] = useState<ReviewMode>(
    () => options.initialMode ?? urlDefaults.mode ?? "live",
  );
  const [rangeView, setRangeViewState] = useState<TimelineRangeView>(
    () => options.initialRangeView ?? urlDefaults.rangeView ?? "day",
  );
  const [viewBasis, setViewBasisState] = useState<TimelineViewBasis>(
    () => urlDefaults.viewBasis ?? "edited",
  );
  const [organizationFilter, setOrganizationFilter] = useState<TimelineOrganizationFilter>(() => ({
    projectId: urlDefaults.projectFilter ?? null,
    categoryId: urlDefaults.categoryFilter ?? null,
  }));
  const [initialHistoryMeta] = useState<HistoryReturnMetadata>(() =>
    options.exampleClient === undefined
      ? readHistoryReturnMetadata()
      : readHistoryReturnMetadata(null),
  );
  const [reportPreset, setReportPresetState] = useState<ReportRangePreset>(
    () =>
      isToolView(urlDefaults.rangeView) && initialHistoryMeta.reportPreset !== null
        ? initialHistoryMeta.reportPreset
        : (urlDefaults.reportPreset ?? "week"),
  );
  const [reportCustomDates, setReportCustomDatesState] = useState<{
    readonly touched: boolean;
    readonly startDate: string;
    readonly endDate: string;
  }>(() => {
    const start =
      urlDefaults.reportStart ??
      (isToolView(urlDefaults.rangeView) ? initialHistoryMeta.reportStart : null);
    const end =
      urlDefaults.reportEnd ??
      (isToolView(urlDefaults.rangeView) ? initialHistoryMeta.reportEnd : null);
    return {
      touched: start !== null && end !== null,
      startDate: start ?? "",
      endDate: end ?? "",
    };
  });
  const [customHorizonDatesByMode, setCustomHorizonDatesByMode] = useState<
    Readonly<
      Record<
        ReviewMode,
        {
          readonly touched: boolean;
          readonly startDate: string;
          readonly endDate: string;
        }
      >
    >
  >(() => {
    const customStart =
      urlDefaults.customStart ??
      (isToolView(urlDefaults.rangeView) ? initialHistoryMeta.customStart : null);
    const customEnd =
      urlDefaults.customEnd ??
      (isToolView(urlDefaults.rangeView) ? initialHistoryMeta.customEnd : null);
    const urlCustom = {
      touched: customStart !== null && customEnd !== null,
      startDate: customStart ?? "",
      endDate: customEnd ?? "",
    };
    const empty = { touched: false, startDate: "", endDate: "" };
    return {
      live: urlDefaults.mode !== "demo" ? urlCustom : empty,
      demo: urlDefaults.mode === "demo" ? urlCustom : empty,
    };
  });
  const [attempt, setAttempt] = useState(0);
  const [mutationRefresh, setMutationRefresh] = useState(0);
  const [isMutating, setIsMutating] = useState(false);
  const [mutationError, setMutationError] = useState<MutationError | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState<StatusAnnouncement | null>(null);

  const activeClient = mode === "demo" ? demoClient : options.liveClient;
  const sessionStatus = activeClient.sessionStatus;
  const subscribeSessionStatus = useCallback(
    (listener: () => void) => sessionStatus?.subscribe(listener) ?? (() => undefined),
    [sessionStatus],
  );
  const sessionLost = useSyncExternalStore(
    subscribeSessionStatus,
    () => sessionStatus?.isLost() ?? false,
    () => false,
  );
  const loadEditorDay = useCallback<DayspliceClient["getEditedTimeline"]>(
    (query, signal) => activeClient.getEditedTimeline(query, signal), [activeClient],
  );
  const loadReportSummary = useCallback<DayspliceClient["getReportSummary"]>(
    (query, signal) => activeClient.getReportSummary(query, signal), [activeClient],
  );
  const csrfTokenCacheRef = useRef<WeakMap<DayspliceClient, string>>(new WeakMap());
  const currentRevisionRef = useRef<number | undefined>(undefined);
  const announcementIdRef = useRef(0);

  const [preferredDeviceByMode, setPreferredDeviceByMode] = useState<
    Readonly<Record<ReviewMode, string | null>>
  >(() => ({
    live:
      options.initialDeviceId ??
      (urlDefaults.mode !== "demo" ? (urlDefaults.device ?? null) : null),
    demo:
      options.initialDeviceId ??
      (urlDefaults.mode === "demo" ? urlDefaults.device : null),
  }));

  const [dateByMode, setDateByMode] = useState<Readonly<Record<ReviewMode, string | null>>>(() => {
    const validInitial =
      options.initialDate !== undefined && isValidIsoDate(options.initialDate)
        ? options.initialDate
        : null;
    const validUrl =
      urlDefaults.date ??
      (isToolView(urlDefaults.rangeView) ? initialHistoryMeta.anchor : null);
    return {
      live: validInitial ?? (urlDefaults.mode !== "demo" ? validUrl : null),
      demo: validInitial ?? (urlDefaults.mode === "demo" ? validUrl : null),
    };
  });

  const [healthEntry, setHealthEntry] = useState<{
    readonly client: DayspliceClient;
    readonly key: string;
    readonly resource: AsyncResource<HealthResponseV1>;
  }>(() => ({
    client: activeClient,
    key: "",
    resource: { status: "loading" },
  }));

  const [devicesEntry, setDevicesEntry] = useState<{
    readonly client: DayspliceClient;
    readonly key: string;
    readonly resource: AsyncResource<DevicesResponseV1>;
  }>(() => ({
    client: activeClient,
    key: "",
    resource: { status: "loading" },
  }));

  const [timelineEntry, setTimelineEntry] = useState<{
    readonly client: DayspliceClient;
    readonly baseKey: string;
    readonly refreshVersion: number;
    readonly resource: AsyncResource<EditedTimelineResponseV1>;
  }>(() => ({
    client: activeClient,
    baseKey: "",
    refreshVersion: -1,
    resource: { status: "loading" },
  }));

  const [weekTimelineEntry, setWeekTimelineEntry] = useState<{
    readonly client: DayspliceClient;
    readonly baseKey: string;
    readonly refreshVersion: number;
    readonly resource: AsyncResource<EditedTimelineResponseV1>;
  }>(() => ({
    client: activeClient,
    baseKey: "",
    refreshVersion: -1,
    resource: { status: "loading" },
  }));

  const [reportEntry, setReportEntry] = useState<{
    readonly client: DayspliceClient;
    readonly baseKey: string;
    readonly refreshVersion: number;
    readonly resource: AsyncResource<ReportSummaryResponseV1>;
  }>(() => ({
    client: activeClient,
    baseKey: "",
    refreshVersion: -1,
    resource: { status: "loading" },
  }));

  const [rollupEntry, setRollupEntry] = useState<{
    readonly client: DayspliceClient;
    readonly baseKey: string;
    readonly refreshVersion: number;
    readonly resource: AsyncResource<RollupSummaryResponseV1>;
  }>(() => ({
    client: activeClient,
    baseKey: "",
    refreshVersion: -1,
    resource: { status: "loading" },
  }));

  const scopeKey = `${mode}:${String(attempt)}`;

  // 1. Load health (service readiness + canonical reportingTimeZone + server clock for Today)
  useEffect(() => {
    const controller = new AbortController();

    async function loadHealth(): Promise<void> {
      try {
        const data = await activeClient.getHealth(controller.signal);
        if (!controller.signal.aborted) {
          setHealthEntry({
            client: activeClient,
            key: scopeKey,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setHealthEntry({
          client: activeClient,
          key: scopeKey,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to reach the local Daysplice service."),
          },
        });
      }
    }

    void loadHealth();
    return () => {
      controller.abort();
    };
  }, [activeClient, scopeKey]);

  const health = useMemo<AsyncResource<HealthResponseV1>>(
    () =>
      healthEntry.client === activeClient && healthEntry.key === scopeKey
        ? healthEntry.resource
        : { status: "loading" },
    [healthEntry, activeClient, scopeKey],
  );

  // 2. Load devices once health is ready (skip contacting ActivityWatch while viewing Settings)
  const shouldLoadDevices = health.status === "ready" && rangeView !== "settings";
  useEffect(() => {
    if (!shouldLoadDevices) {
      return;
    }

    const controller = new AbortController();

    async function loadDevices(): Promise<void> {
      try {
        const data = await activeClient.getDevices(controller.signal);
        if (!controller.signal.aborted) {
          setDevicesEntry({
            client: activeClient,
            key: scopeKey,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setDevicesEntry({
          client: activeClient,
          key: scopeKey,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to discover local ActivityWatch devices."),
          },
        });
      }
    }

    void loadDevices();
    return () => {
      controller.abort();
    };
  }, [activeClient, scopeKey, shouldLoadDevices]);

  const devices = useMemo<AsyncResource<DevicesResponseV1>>(
    () =>
      devicesEntry.client === activeClient && devicesEntry.key === scopeKey
        ? devicesEntry.resource
        : { status: "loading" },
    [devicesEntry, activeClient, scopeKey],
  );

  const todayDate = useMemo(() => {
    if (mode === "demo") {
      return DEMO_DEFAULT_DATE;
    }
    if (health.status !== "ready") {
      return null;
    }
    const checkedMs = Date.parse(health.data.checkedAt);
    if (!Number.isFinite(checkedMs)) {
      return null;
    }
    return formatLocalDateInTimeZone(checkedMs, health.data.reportingTimeZone);
  }, [mode, health]);

  const selectedDate = dateByMode[mode] ?? todayDate;

  const selectedDeviceId = useMemo(() => {
    if (devices.status !== "ready") {
      return null;
    }
    const preferred = preferredDeviceByMode[mode] ?? (mode === "demo" ? "workstation-alpha" : null);
    return chooseDefaultDeviceId(devices.data.devices, preferred);
  }, [devices, preferredDeviceByMode, mode]);

  const reportingTimeZone =
    health.status === "ready"
      ? health.data.reportingTimeZone
      : devices.status === "ready"
        ? devices.data.reportingTimeZone
        : null;

  const weekRange = useMemo(() => {
    if (selectedDate === null || reportingTimeZone === null) {
      return null;
    }
    return getLocalWeekRange(selectedDate, reportingTimeZone);
  }, [selectedDate, reportingTimeZone]);

  const timelineBaseKey =
    selectedDeviceId !== null && selectedDate !== null
      ? `${scopeKey}:${selectedDeviceId}:${selectedDate}`
      : "";

  const weekBaseKey =
    selectedDeviceId !== null && weekRange !== null
      ? `${scopeKey}:${selectedDeviceId}:${weekRange.weekStartDate}`
      : "";

  // The catalog belongs to Daysplice. An empty or offline watcher must not block local edits.
  const [catalog, setCatalog] = useState<{
    client: DayspliceClient;
    scope: string;
    version: number;
    resource: AsyncResource<OrganizationResponseV1>;
  }>();
  const loadCatalog = isToolView(rangeView) && health.status === "ready";
  useEffect(() => {
    if (!loadCatalog) return;
    const controller = new AbortController();
    const publish = (resource: AsyncResource<OrganizationResponseV1>) => {
      if (!controller.signal.aborted) setCatalog({ client: activeClient, scope: scopeKey, version: mutationRefresh, resource });
    };
    void activeClient.getOrganization(controller.signal).then(
      (data) => publish({ status: "ready", data }),
      (error: unknown) => publish({ status: "error", error: toLoadError(error, "Unable to load projects and categories.") }),
    );
    return () => controller.abort();
  }, [activeClient, loadCatalog, scopeKey, mutationRefresh]);
  const catalogEntry = loadCatalog && catalog?.client === activeClient && catalog.scope === scopeKey ? catalog : null;
  const organization: AsyncResource<OrganizationResponseV1> | null = rangeView === "organize"
    ? catalogEntry?.resource ?? { status: "loading" } : null;
  const organizationData = organization?.status === "ready" ? organization.data : null;

  // 3a. Load single-day Observed + Edited timeline when in Day view
  useEffect(() => {
    if (
      rangeView !== "day" ||
      selectedDeviceId === null ||
      selectedDate === null ||
      timelineBaseKey === ""
    ) {
      return;
    }

    const controller = new AbortController();
    const deviceId = selectedDeviceId;
    const localDate = selectedDate;
    const baseKey = timelineBaseKey;
    const targetRefreshVersion = mutationRefresh;

    async function loadTimeline(): Promise<void> {
      try {
        const data = await activeClient.getEditedTimeline(
          {
            kind: "local-day",
            deviceId,
            localDate,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setTimelineEntry({
            client: activeClient,
            baseKey,
            refreshVersion: targetRefreshVersion,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setTimelineEntry({
          client: activeClient,
          baseKey,
          refreshVersion: targetRefreshVersion,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to load activity for this day."),
          },
        });
      }
    }

    void loadTimeline();
    return () => {
      controller.abort();
    };
  }, [rangeView, activeClient, selectedDeviceId, selectedDate, timelineBaseKey, mutationRefresh]);

  // 3b. Load atomic 7-day Observed + Edited timeline when in Week view
  useEffect(() => {
    if (
      rangeView !== "week" ||
      selectedDeviceId === null ||
      weekRange === null ||
      weekBaseKey === ""
    ) {
      return;
    }

    const controller = new AbortController();
    const deviceId = selectedDeviceId;
    const start = weekRange.start;
    const end = weekRange.end;
    const baseKey = weekBaseKey;
    const targetRefreshVersion = mutationRefresh;

    async function loadWeekTimeline(): Promise<void> {
      try {
        const data = await activeClient.getEditedTimeline(
          {
            kind: "half-open-range",
            deviceId,
            start,
            end,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setWeekTimelineEntry({
            client: activeClient,
            baseKey,
            refreshVersion: targetRefreshVersion,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setWeekTimelineEntry({
          client: activeClient,
          baseKey,
          refreshVersion: targetRefreshVersion,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to load activity for this week."),
          },
        });
      }
    }

    void loadWeekTimeline();
    return () => {
      controller.abort();
    };
  }, [rangeView, activeClient, selectedDeviceId, weekRange, weekBaseKey, mutationRefresh]);

  const effectiveReportCustomStart = reportCustomDates.touched
    ? reportCustomDates.startDate
    : (selectedDate ?? "");
  const effectiveReportCustomEnd = reportCustomDates.touched
    ? reportCustomDates.endDate
    : (selectedDate ?? "");

  const reportRangeResolution = useMemo(() => {
    if (
      rangeView !== "reports" ||
      selectedDeviceId === null ||
      selectedDate === null ||
      reportingTimeZone === null
    ) {
      return null;
    }
    return buildReportRangeQuery({
      preset: reportPreset,
      deviceId: selectedDeviceId,
      selectedDate,
      reportingTimeZone,
      customStartDate: effectiveReportCustomStart,
      customEndDate: effectiveReportCustomEnd,
    });
  }, [
    rangeView,
    selectedDeviceId,
    selectedDate,
    reportingTimeZone,
    reportPreset,
    effectiveReportCustomStart,
    effectiveReportCustomEnd,
  ]);

  const reportRangeError =
    reportRangeResolution !== null && !reportRangeResolution.ok
      ? reportRangeResolution.message
      : null;

  const reportBaseKey =
    reportRangeResolution !== null && reportRangeResolution.ok
      ? `${scopeKey}:${viewBasis}:${organizationFilter.projectId ?? ""}:${organizationFilter.categoryId ?? ""}:${JSON.stringify(reportRangeResolution.query)}`
      : "";

  // 3c. Load shared Report summary when in Reports view
  useEffect(() => {
    if (
      rangeView !== "reports" ||
      reportRangeResolution === null ||
      !reportRangeResolution.ok ||
      reportBaseKey === ""
    ) {
      return;
    }

    const controller = new AbortController();
    const timelineQuery = reportRangeResolution.query;
    const baseKey = reportBaseKey;
    const targetRefreshVersion = mutationRefresh;
    const basis = viewBasis;
    const projectId = organizationFilter.projectId;
    const categoryId = organizationFilter.categoryId;

    async function loadReport(): Promise<void> {
      try {
        const data = await activeClient.getReportSummary(
          {
            timelineQuery,
            basis,
            projectId,
            categoryId,
          },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setReportEntry({
            client: activeClient,
            baseKey,
            refreshVersion: targetRefreshVersion,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setReportEntry({
          client: activeClient,
          baseKey,
          refreshVersion: targetRefreshVersion,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to load report totals for this range."),
          },
        });
      }
    }

    void loadReport();
    return () => {
      controller.abort();
    };
  }, [
    rangeView,
    activeClient,
    reportRangeResolution,
    reportBaseKey,
    viewBasis,
    organizationFilter.projectId,
    organizationFilter.categoryId,
    mutationRefresh,
  ]);

  const customHorizonDates = customHorizonDatesByMode[mode];
  const defaultCustomStartDate = (() => {
    if (selectedDate === null) return "";
    try {
      const candidate = addCalendarDays(selectedDate, -29);
      return candidate < "0002-01-01" ? "0002-01-01" : candidate;
    } catch {
      return "0002-01-01";
    }
  })();
  const effectiveCustomStartDate = customHorizonDates.touched
    ? customHorizonDates.startDate
    : defaultCustomStartDate;
  const effectiveCustomEndDate = customHorizonDates.touched
    ? customHorizonDates.endDate
    : (selectedDate ?? "");

  const rollupQueryResolution = useMemo<
    | { readonly ok: true; readonly query: RollupSummaryQuery }
    | { readonly ok: false; readonly message: string }
    | null
  >(() => {
    if (
      !isLongRangeHorizonView(rangeView) ||
      selectedDeviceId === null ||
      selectedDate === null ||
      reportingTimeZone === null
    ) {
      return null;
    }
    const isSafeRollupYear = (isoDateOrKey: string): boolean => {
      const year = Number(isoDateOrKey.slice(0, 4));
      return Number.isInteger(year) && year >= 2 && year <= 9998;
    };
    const shared = {
      deviceId: selectedDeviceId,
      basis: viewBasis,
      projectId: organizationFilter.projectId,
      categoryId: organizationFilter.categoryId,
    };
    if (rangeView !== "custom" && !isSafeRollupYear(selectedDate)) {
      return { ok: false, message: "Long-range rollups support years 0002 through 9998." };
    }
    if (rangeView === "month") {
      return { ok: true, query: { ...shared, horizon: "month", month: getMonthKeyForDate(selectedDate) } };
    }
    if (rangeView === "quarter") {
      return {
        ok: true,
        query: { ...shared, horizon: "quarter", quarter: getQuarterKeyForDate(selectedDate) },
      };
    }
    if (rangeView === "year") {
      return { ok: true, query: { ...shared, horizon: "year", year: getYearKeyForDate(selectedDate) } };
    }
    if (!isValidIsoDate(effectiveCustomStartDate) || !isValidIsoDate(effectiveCustomEndDate)) {
      return { ok: false, message: "Choose valid start and end dates for the custom range." };
    }
    if (!isSafeRollupYear(effectiveCustomStartDate) || !isSafeRollupYear(effectiveCustomEndDate)) {
      return { ok: false, message: "Custom rollup dates must fall between years 0002 and 9998." };
    }
    if (effectiveCustomEndDate < effectiveCustomStartDate) {
      return { ok: false, message: "End date must be on or after start date." };
    }
    const dayCount = countInclusiveCalendarDays(effectiveCustomStartDate, effectiveCustomEndDate);
    if (dayCount > MAX_LONG_RANGE_DAYS) {
      return {
        ok: false,
        message: `Custom range cannot exceed ${String(MAX_LONG_RANGE_DAYS)} calendar days (selected ${String(dayCount)} days).`,
      };
    }
    return {
      ok: true,
      query: {
        ...shared,
        horizon: "custom",
        startDate: effectiveCustomStartDate,
        endDate: effectiveCustomEndDate,
      },
    };
  }, [
    rangeView,
    selectedDeviceId,
    selectedDate,
    reportingTimeZone,
    viewBasis,
    organizationFilter.projectId,
    organizationFilter.categoryId,
    effectiveCustomStartDate,
    effectiveCustomEndDate,
  ]);

  const customRangeError =
    rollupQueryResolution !== null && !rollupQueryResolution.ok
      ? rollupQueryResolution.message
      : null;

  const rollupBaseKey =
    rollupQueryResolution !== null && rollupQueryResolution.ok
      ? `${scopeKey}:${JSON.stringify(rollupQueryResolution.query)}`
      : "";

  // 3d. Load long-range rollup when in Month, Quarter, Year, or Custom horizon view
  useEffect(() => {
    if (
      !isLongRangeHorizonView(rangeView) ||
      rollupQueryResolution === null ||
      !rollupQueryResolution.ok ||
      rollupBaseKey === ""
    ) {
      return;
    }

    const controller = new AbortController();
    const rollupQuery = rollupQueryResolution.query;
    const baseKey = rollupBaseKey;
    const targetRefreshVersion = mutationRefresh;

    async function loadRollup(): Promise<void> {
      try {
        const data = await activeClient.getRollupSummary(rollupQuery, controller.signal);
        if (!controller.signal.aborted) {
          setRollupEntry({
            client: activeClient,
            baseKey,
            refreshVersion: targetRefreshVersion,
            resource: { status: "ready", data },
          });
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        setRollupEntry({
          client: activeClient,
          baseKey,
          refreshVersion: targetRefreshVersion,
          resource: {
            status: "error",
            error: toLoadError(error, "Unable to load long-range activity rollup."),
          },
        });
      }
    }

    void loadRollup();
    return () => {
      controller.abort();
    };
  }, [rangeView, activeClient, rollupQueryResolution, rollupBaseKey, mutationRefresh]);

  let timeline: AsyncResource<EditedTimelineResponseV1> | null = null;
  let isDayRefreshing = false;
  if (timelineBaseKey !== "") {
    const matchesBase =
      timelineEntry.client === activeClient && timelineEntry.baseKey === timelineBaseKey;
    timeline = matchesBase ? timelineEntry.resource : { status: "loading" };
    isDayRefreshing = matchesBase && timelineEntry.refreshVersion !== mutationRefresh;
  }

  let weekTimeline: AsyncResource<EditedTimelineResponseV1> | null = null;
  let isWeekRefreshing = false;
  if (weekBaseKey !== "") {
    const matchesBase =
      weekTimelineEntry.client === activeClient && weekTimelineEntry.baseKey === weekBaseKey;
    weekTimeline = matchesBase ? weekTimelineEntry.resource : { status: "loading" };
    isWeekRefreshing = matchesBase && weekTimelineEntry.refreshVersion !== mutationRefresh;
  }

  let reportSummary: AsyncResource<ReportSummaryResponseV1> | null = null;
  let isReportRefreshing = false;
  if (reportBaseKey !== "") {
    const matchesBase =
      reportEntry.client === activeClient && reportEntry.baseKey === reportBaseKey;
    reportSummary = matchesBase ? reportEntry.resource : { status: "loading" };
    isReportRefreshing = matchesBase && reportEntry.refreshVersion !== mutationRefresh;
  }

  let rollupSummary: AsyncResource<RollupSummaryResponseV1> | null = null;
  let isRollupRefreshing = false;
  if (rollupBaseKey !== "") {
    const matchesBase =
      rollupEntry.client === activeClient && rollupEntry.baseKey === rollupBaseKey;
    rollupSummary = matchesBase ? rollupEntry.resource : { status: "loading" };
    isRollupRefreshing = matchesBase && rollupEntry.refreshVersion !== mutationRefresh;
  }

  const isRefreshing = rangeView === "organize" ? catalogEntry?.version !== mutationRefresh :
    rangeView === "reports"
      ? isReportRefreshing
      : isLongRangeHorizonView(rangeView)
        ? isRollupRefreshing
        : rangeView === "week"
          ? isWeekRefreshing
          : isDayRefreshing;
  const activeTimelineResource = rangeView === "week" ? weekTimeline : timeline;

  const fallbackCatalogSource = (catalogEntry?.resource.status === "ready" ? catalogEntry.resource.data : null) ??
    (rangeView === "reports" && reportSummary?.status === "ready" ? reportSummary.data : null) ??
    (isLongRangeHorizonView(rangeView) && rollupSummary?.status === "ready"
      ? rollupSummary.data
      : null) ??
    (activeTimelineResource?.status === "ready" ? activeTimelineResource.data : null) ??
    (timelineEntry.client === activeClient && timelineEntry.resource.status === "ready"
      ? timelineEntry.resource.data
      : null) ??
    (weekTimelineEntry.client === activeClient && weekTimelineEntry.resource.status === "ready"
      ? weekTimelineEntry.resource.data
      : null) ??
    (reportEntry.client === activeClient && reportEntry.resource.status === "ready"
      ? reportEntry.resource.data
      : null) ??
    (rollupEntry.client === activeClient && rollupEntry.resource.status === "ready"
      ? rollupEntry.resource.data
      : null);

  const catalogProjects = useMemo(
    () => fallbackCatalogSource?.projects ?? [],
    [fallbackCatalogSource?.projects],
  );
  const catalogCategories = useMemo(
    () => fallbackCatalogSource?.categories ?? createDefaultGlobalCategories(),
    [fallbackCatalogSource?.categories],
  );

  // Retry is enabled by this commit. A passive effect can leave the previous revision visible to that click.
  useLayoutEffect(() => {
    if (rangeView === "organize") {
      currentRevisionRef.current = organizationData?.revision;
    } else if (rangeView === "reports") {
      currentRevisionRef.current =
        reportSummary?.status === "ready" ? reportSummary.data.revision : undefined;
    } else if (isLongRangeHorizonView(rangeView)) {
      currentRevisionRef.current =
        rollupSummary?.status === "ready" ? rollupSummary.data.revision : undefined;
    } else {
      currentRevisionRef.current =
        activeTimelineResource?.status === "ready"
          ? activeTimelineResource.data.revision
          : undefined;
    }
  }, [rangeView, activeTimelineResource, reportSummary, rollupSummary, organizationData]);

  const announce = useCallback((text: string) => {
    announcementIdRef.current += 1;
    setStatusAnnouncement({ id: announcementIdRef.current, text });
  }, []);

  const ensureCsrfToken = useCallback(
    async (forceRefresh = false, signal?: AbortSignal): Promise<string> => {
      if (!forceRefresh) {
        const cached = csrfTokenCacheRef.current.get(activeClient);
        if (cached !== undefined) {
          return cached;
        }
      }
      const session = await activeClient.getSession(signal);
      csrfTokenCacheRef.current.set(activeClient, session.csrfToken);
      return session.csrfToken;
    },
    [activeClient],
  );

  const runMutation = useCallback(
    async (
      execute: (
        csrfToken: string,
        expectedRevision: number | undefined,
      ) => Promise<EditMutationResponseV1>,
      successMessage: string,
      failureFallback: string,
      options?: MutationCallbacks,
    ): Promise<boolean> => {
      setIsMutating(true);
      setMutationError(null);
      try {
        const expectedRevision = currentRevisionRef.current;
        const token = await ensureCsrfToken(false);
        let result: EditMutationResponseV1;
        try {
          result = await execute(token, expectedRevision);
        } catch (firstError: unknown) {
          if (firstError instanceof DayspliceApiError && firstError.status === 401) {
            csrfTokenCacheRef.current.delete(activeClient);
            const refreshedToken = await ensureCsrfToken(true);
            result = await execute(refreshedToken, expectedRevision);
          } else {
            throw firstError;
          }
        }
        currentRevisionRef.current = result.revision;
        if (result.entry) options?.onEntrySaved?.(result.entry.id);
        announce(successMessage);
        setMutationRefresh((current) => current + 1);
        return true;
      } catch (error: unknown) {
        const mapped = toMutationError(error, failureFallback);
        if (options?.onFailure) options.onFailure(mapped);
        else setMutationError(mapped);
        // Automatically refresh latest revision in the background on 409 revision-conflict
        // or 409 entry-conflict so the editor reflects current colliding entries.
        if (mapped.code === "revision-conflict" || mapped.code === "entry-conflict") {
          setMutationRefresh((current) => current + 1);
        }
        if (mapped.code === "entry-conflict") {
          options?.onEntryConflict?.();
        }
        return false;
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, ensureCsrfToken],
  );

  const createEntry = useCallback(
    (request: Omit<CreateManualEntryRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.createEntry(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        `Saved manual entry "${request.label.trim()}".`,
        "Could not save the manual entry. Your draft was kept so you can retry.",
      ),
    [activeClient, runMutation],
  );

  const updateEntry = useCallback(
    (
      entryId: string,
      request: Omit<UpdateManualEntryRequestV1, "expectedRevision">,
      options?: MutationCallbacks,
    ) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.updateEntry(
            entryId,
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Updated entry.",
        "Could not save changes to this entry. Your edits were kept so you can retry.",
        options,
      ),
    [activeClient, runMutation],
  );

  const splitEntry = useCallback(
    (entryId: string, request: Omit<SplitEntryRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.splitEntry(
            entryId,
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Split entry into two intervals.",
        "Could not split this entry. Your split settings were kept so you can retry.",
      ),
    [activeClient, runMutation],
  );

  const mergeEntries = useCallback(
    (request: Omit<MergeEntriesRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.mergeEntries(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Merged entries into one interval.",
        "Could not merge the selected entries. Your selection was kept so you can retry.",
      ),
    [activeClient, runMutation],
  );

  const deleteEntry = useCallback(
    (entryId: string) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.deleteEntry(
            entryId,
            expectedRevision !== undefined ? { expectedRevision } : {},
            csrf,
          ),
        "Deleted entry.",
        "Could not delete this entry. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const hideSpan = useCallback(
    (request: Omit<HideCapturedSpanRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.hideSpan(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Hid captured interval from Edited totals.",
        "Could not hide this interval. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const correctCapturedSpan = useCallback(
    (
      request: Omit<CorrectCapturedSpanRequestV1, "expectedRevision">,
      options?: MutationCallbacks,
    ) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.correctCapturedSpan(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        `Moved captured interval to "${request.label.trim()}".`,
        "Could not save this captured-interval correction. Your draft was kept so you can retry.",
        options,
      ),
    [activeClient, runMutation],
  );

  const restoreSpan = useCallback(
    (request: Omit<RestoreCorrectionRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.restoreSpan(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Restored original captured interval.",
        "Could not restore this interval. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const createOrganization = useCallback<DayReviewController["createOrganization"]>(
    (kind, request, callbacks) => runMutation(
      async (csrf, fallbackRevision) => {
        const expectedRevision = request.expectedRevision ?? fallbackRevision;
        const payload = { ...request, ...(expectedRevision !== undefined ? { expectedRevision } : {}) };
        const result = kind === "project"
          ? await activeClient.createProject(payload, csrf)
          : await activeClient.createCategory(payload, csrf);
        callbacks?.onCreated?.(result);
        return result;
      },
      `Created ${kind === "project" ? "project" : "global category"} "${request.name.trim()}".`,
      `Could not create this ${kind}. Please retry.`,
      callbacks,
    ),
    [activeClient, runMutation],
  );

  const updateProject = useCallback(
    (projectId: string, request: Omit<UpdateProjectRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.updateProject(
            projectId,
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        request.archived === true
          ? "Archived project."
          : request.archived === false
            ? "Restored archived project."
            : "Updated project.",
        "Could not update this project. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const updateCategory = useCallback(
    (categoryId: string, request: Omit<UpdateCategoryRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.updateCategory(
            categoryId,
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        request.archived === true
          ? "Archived category."
          : request.archived === false
            ? "Restored archived category."
            : "Updated category.",
        "Could not update this category. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const setSpanFieldOverride = useCallback(
    (request: Omit<SetSpanFieldOverrideRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.setSpanFieldOverride(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Updated span assignment in Edited view.",
        "Could not save this field override. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const deleteSpanFieldOverride = useCallback(
    (overrideId: string) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.deleteSpanFieldOverride(
            overrideId,
            expectedRevision !== undefined ? { expectedRevision } : {},
            csrf,
          ),
        "Reset captured interval to automatic classification.",
        "Could not reset this field override. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const batchAssign = useCallback(
    (
      request: Omit<BatchAssignRequestV1, "expectedRevision">,
      successMessage = "Updated assignments in Edited view.",
    ) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.batchAssign(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        successMessage,
        "Could not save batch assignments. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const createWorkBlock = useCallback(
    (
      request: CreateWorkBlockRequestV1,
      successMessage = "Saved Work Block in Edited view.",
    ) =>
      runMutation(
        (csrf, fallbackRevision) => {
          const rev = request.expectedRevision ?? fallbackRevision;
          return activeClient.createWorkBlock(
            {
              ...request,
              ...(rev !== undefined ? { expectedRevision: rev } : {}),
            },
            csrf,
          );
        },
        successMessage,
        "Could not save this Work Block. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const updateWorkBlock = useCallback(
    (
      blockId: string,
      request: UpdateWorkBlockRequestV1,
      successMessage = "Updated Work Block in Edited view.",
    ) =>
      runMutation(
        (csrf, fallbackRevision) => {
          const rev = request.expectedRevision ?? fallbackRevision;
          return activeClient.updateWorkBlock(
            blockId,
            {
              ...request,
              ...(rev !== undefined ? { expectedRevision: rev } : {}),
            },
            csrf,
          );
        },
        successMessage,
        "Could not update this Work Block. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const deleteWorkBlock = useCallback(
    (blockId: string, pinnedRevision?: number) =>
      runMutation(
        (csrf, fallbackRevision) => {
          const rev = pinnedRevision ?? fallbackRevision;
          return activeClient.deleteWorkBlock(
            blockId,
            rev !== undefined ? { expectedRevision: rev } : {},
            csrf,
          );
        },
        "Removed Work Block (underlying captured activity preserved).",
        "Could not remove this Work Block. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const splitWorkBlock = useCallback(
    (blockId: string, request: SplitWorkBlockRequestV1) =>
      runMutation(
        (csrf, fallbackRevision) => {
          const rev = request.expectedRevision ?? fallbackRevision;
          return activeClient.splitWorkBlock(
            blockId,
            {
              ...request,
              ...(rev !== undefined ? { expectedRevision: rev } : {}),
            },
            csrf,
          );
        },
        "Split Work Block in Edited view.",
        "Could not split this Work Block. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const mergeWorkBlocks = useCallback(
    (request: MergeWorkBlocksRequestV1) =>
      runMutation(
        (csrf, fallbackRevision) => {
          const rev = request.expectedRevision ?? fallbackRevision;
          return activeClient.mergeWorkBlocks(
            {
              ...request,
              ...(rev !== undefined ? { expectedRevision: rev } : {}),
            },
            csrf,
          );
        },
        "Merged Work Blocks (idle breaks stayed idle).",
        "Could not merge these Work Blocks. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const convertWorkBlockToEntry = useCallback(
    (blockId: string, request: ConvertWorkBlockToEntryRequestV1) =>
      runMutation(
        (csrf, fallbackRevision) => {
          const rev = request.expectedRevision ?? fallbackRevision;
          return activeClient.convertWorkBlockToEntry(
            blockId,
            {
              ...request,
              ...(rev !== undefined ? { expectedRevision: rev } : {}),
            },
            csrf,
          );
        },
        "Converted Work Block into a claimed entry.",
        "Could not convert this Work Block. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const repairCorrectionsToWorkBlocks = useCallback(
    (request: Omit<RepairCorrectionsToWorkBlocksRequestV1, "expectedRevision">) =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.repairCorrectionsToWorkBlocks(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          ),
        "Repaired legacy label corrections into Captured Work Blocks.",
        "Could not repair legacy corrections. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const loadRangeTimeline = useCallback(
    (
      deviceId: string,
      startIso: string,
      endIso: string,
      signal?: AbortSignal,
    ): Promise<EditedTimelineResponseV1> =>
      activeClient.getEditedTimeline(
        { kind: "half-open-range", deviceId, start: startIso, end: endIso },
        signal,
      ),
    [activeClient],
  );

  // Reconcile active filters whenever the loaded catalog updates (for example, after Undo removes
  // a newly created project or category), preserving archived IDs and __unassigned__.
  const currentOrganization = catalogEntry?.version === mutationRefresh ? organizationData : null;
  const latestCatalogData = rangeView === "organize" ? currentOrganization :
    rangeView === "reports"
      ? reportSummary?.status === "ready"
        ? reportSummary.data
        : null
      : isLongRangeHorizonView(rangeView)
        ? rollupSummary?.status === "ready"
          ? rollupSummary.data
          : null
        : rangeView === "week"
          ? weekTimeline?.status === "ready"
            ? weekTimeline.data
            : null
          : timeline?.status === "ready"
            ? timeline.data
            : null;
  const loadedProjects = latestCatalogData?.projects;
  const loadedCategories = latestCatalogData?.categories;

  function validFilter(id: string | null, items?: readonly { id: string }[]) {
    if (!items || !id || id === UNASSIGNED_FILTER_VALUE) return id;
    return items.some((item) => item.id === id) ? id : null;
  }
  const projectId = validFilter(organizationFilter.projectId, loadedProjects);
  const categoryId = validFilter(organizationFilter.categoryId, loadedCategories);
  if (projectId !== organizationFilter.projectId || categoryId !== organizationFilter.categoryId) {
    setOrganizationFilter({ projectId, categoryId });
  }

  const setProjectFilter = useCallback((projectId: string | null) => {
    setOrganizationFilter((current) => ({ ...current, projectId }));
  }, []);

  const setCategoryFilter = useCallback((categoryId: string | null) => {
    setOrganizationFilter((current) => ({ ...current, categoryId }));
  }, []);

  const clearOrganizationFilters = useCallback(() => {
    setOrganizationFilter({ projectId: null, categoryId: null });
  }, []);

  const loadRules = useCallback(
    (signal?: AbortSignal): Promise<RulesResponseV1> => activeClient.getRules(signal),
    [activeClient],
  );

  const runWithCsrfRetry = useCallback(
    async <T,>(execute: (csrfToken: string) => Promise<T>, signal?: AbortSignal): Promise<T> => {
      const token = await ensureCsrfToken(false, signal);
      try {
        return await execute(token);
      } catch (firstError: unknown) {
        if (firstError instanceof DayspliceApiError && firstError.status === 401) {
          csrfTokenCacheRef.current.delete(activeClient);
          const refreshedToken = await ensureCsrfToken(true, signal);
          return execute(refreshedToken);
        }
        throw firstError;
      }
    },
    [activeClient, ensureCsrfToken],
  );

  const preferred = selectedDeviceId ?? preferredDeviceByMode[mode] ?? (mode === "demo" ? "workstation-alpha" : null);
  const [autoState, setAutoState] = useState<{ client: DayspliceClient; result: AutopilotResponse }>();
  const autoStatus = autoState?.client === activeClient ? autoState.result : null;
  const autoRequest = useRef(0);
  const autoWrite = useRef(0);
  const autopilot = useCallback(async (command: AutoCommand, signal?: AbortSignal) => {
    const ticket = ++autoRequest.current;
    if (command.action !== "status") autoWrite.current++;
    const result = await runWithCsrfRetry((csrf) => activeClient.autopilot(command, csrf, signal), signal)
      .finally(() => { if (command.action !== "status") autoWrite.current--; });
    if (!result.pendingHash && (command.action === "run" || command.action === "rollback")) setMutationRefresh((v) => v + 1);
    if (!signal?.aborted && ticket === autoRequest.current) {
      setAutoState((old) => old?.client === activeClient && JSON.stringify(old.result) === JSON.stringify(result) ? old : { client: activeClient, result });
      if (command.action !== "status" && !result.pendingHash) {
        if (result.message) announce(result.message);
      }
    }
    return result;
  }, [activeClient, runWithCsrfRetry, announce]);
  useEffect(() => {
    const controller = new AbortController();
    // A lost session only comes back with a reload, so the status poll would repeat the same 401.
    if (health.status !== "ready" || sessionLost) return;
    const refresh = () => { if (!autoWrite.current) void autopilot({ action: "status" }, controller.signal).catch(() => undefined); };
    refresh();
    const interval = mode === "live" ? setInterval(refresh, 60000) : undefined;
    return () => { controller.abort(); clearInterval(interval); };
  }, [autopilot, mutationRefresh, mode, health.status, sessionLost]);
  const aiActions = useMemo<Omit<DayReviewController["aiData"], "autoStatus">>(() => ({
    demo: mode === "demo", autopilot,
    webPush(command) {
      // Don't leave Disable waiting indefinitely on another tab's status check.
      const signal = AbortSignal.timeout(5000);
      return runWithCsrfRetry((csrf) => activeClient.webPush(command, csrf, signal), signal);
    },
    async watchers(day, signal) {
      const devices = await activeClient.getDevices(signal);
      const deviceId = selectedDeviceId ?? chooseDefaultDeviceId(devices.devices, preferred);
      if (!deviceId) throw new Error("Choose a device.");
      const bounds = getLocalDayRange(day, devices.reportingTimeZone);
      const query = { deviceId, start: new Date(bounds.startMs).toISOString(), end: new Date(bounds.endMs).toISOString() };
      return watcherCatalog(await activeClient.getWatcherEvidence(query, signal));
    },
    async autoDevice() {
      const deviceId = selectedDeviceId ?? chooseDefaultDeviceId((await activeClient.getDevices()).devices, preferred);
      if (!deviceId) throw new Error("Connect a device before enabling Autopilot.");
      return deviceId;
    },
    autoProvider: async () => mode === "demo" ? "demo" : (await runWithCsrfRetry(() => activeClient.getAiProviders())).settings.activeProvider,
    readNarrative: (scope, signal) => runWithCsrfRetry((csrf) => activeClient.readNarrative(scope, csrf, signal), signal),
    generateNarrative: (input, signal) => runWithCsrfRetry((csrf) => activeClient.generateNarrative(input, csrf, signal), signal),
    async corrections(input, signal) {
      const result = await runWithCsrfRetry((csrf) => activeClient.corrections(input, csrf, signal), signal);
      if (result.applied) setMutationRefresh((n) => n + 1);
      return result;
    },
    async starter(input, signal) {
      const result = await runWithCsrfRetry((csrf) => activeClient.starter(input, csrf, signal), signal);
      if (result.applied) setMutationRefresh((n) => n + 1);
      return result;
    },
    readCatalog: (scope, signal) => runWithCsrfRetry((csrf) => activeClient.readCatalog(scope, csrf, signal), signal),
    generateCatalog: (input, signal) => runWithCsrfRetry((csrf) => activeClient.generateCatalog(input, csrf, signal), signal),
    async reviewCatalog(input) {
      setIsMutating(true);
      try {
        const result = await runWithCsrfRetry((csrf) => activeClient.reviewCatalog(input, csrf));
        if (result.created) {
          announce(`Created ${result.created.field} “${result.created.name}”. Undo removes it.`);
          setMutationRefresh((n) => n + 1);
        }
        return result;
      } finally { setIsMutating(false); }
    },
    readAssignments: (scope, signal) => runWithCsrfRetry((csrf) => activeClient.readAssignments(scope, csrf, signal), signal),
    generateAssignments: (input, signal) => runWithCsrfRetry((csrf) => activeClient.generateAssignments(input, csrf, signal), signal),
    async reviewAssignments(input) {
      setIsMutating(true);
      try {
        const result = await runWithCsrfRetry((csrf) => activeClient.reviewAssignments(input, csrf));
        if (input.action !== "dismiss") {
          announce("Applied the selected suggestions. Undo restores the previous assignments or rules.");
          setMutationRefresh((n) => n + 1);
        }
        return result;
      } finally { setIsMutating(false); }
    },
    readTitles: (scope, signal) => runWithCsrfRetry((csrf) => activeClient.readTitles(scope, csrf, signal), signal),
    generateTitles: (input, signal) => runWithCsrfRetry((csrf) => activeClient.generateTitles(input, csrf, signal), signal),
    async reviewTitles(input) {
      setIsMutating(true);
      try {
        const result = await runWithCsrfRetry((csrf) => activeClient.reviewTitles(input, csrf));
        if (input.action === "approve") {
          announce(`Accepted ${result.changed} session ${result.changed === 1 ? "title" : "titles"}. Undo restores the previous labels.`);
          setMutationRefresh((n) => n + 1);
        }
        return result;
      } finally { setIsMutating(false); }
    },
    readBrief: (input, signal) => runWithCsrfRetry((csrf) => activeClient.readBrief(input, csrf, signal), signal),
    generateBrief: (input, signal) => runWithCsrfRetry((csrf) => activeClient.generateBrief(input, csrf, signal), signal),
    load: (signal) => runWithCsrfRetry(() => activeClient.getAiPolicy(signal), signal),
    save: (input) => runWithCsrfRetry((csrf) => activeClient.putAiPolicy(input, csrf)),
    async preview(input) {
      // Opening Settings stays independent of the watcher. Discover a device only on explicit preview.
      const deviceId = selectedDeviceId ?? chooseDefaultDeviceId((await activeClient.getDevices()).devices, preferred);
      if (!deviceId) throw new Error("Connect a device to preview your day.");
      return runWithCsrfRetry((csrf) => activeClient.previewAiPacket({ ...input, deviceId }, csrf));
    },
    verify: (input) => runWithCsrfRetry((csrf) => activeClient.verifyAiPacket(input, csrf)),
    history: (signal) => runWithCsrfRetry(() => activeClient.getAiRuns(signal), signal),
    forget: () => runWithCsrfRetry((csrf) => activeClient.clearAiRuns(csrf)),
  }), [activeClient, preferred, selectedDeviceId, runWithCsrfRetry, announce, mode, autopilot]);
  const aiData = useMemo(() => ({ ...aiActions, autoStatus }), [aiActions, autoStatus]);

  const previewRules = useCallback(
    (request: PreviewRulesRequestV1, signal?: AbortSignal): Promise<RulesPreviewResponseV1> =>
      runWithCsrfRetry((csrf) => activeClient.previewRules(request, csrf, signal), signal),
    [activeClient, runWithCsrfRetry],
  );

  const replaceRules = useCallback(
    async (
      request: ReplaceRulesRequestV1,
    ): Promise<
      | { readonly ok: true; readonly response: RulesResponseV1 }
      | { readonly ok: false; readonly stalePreview: boolean; readonly message: string }
    > => {
      setIsMutating(true);
      setMutationError(null);
      try {
        const response = await runWithCsrfRetry((csrf) => activeClient.replaceRules(request, csrf));
        currentRevisionRef.current = response.revision;
        announce(
          "Applied assignment ruleset across all history. Use Undo to restore the previous revision while keeping manual overrides.",
        );
        setMutationRefresh((current) => current + 1);
        return { ok: true, response };
      } catch (error: unknown) {
        const mapped = toMutationError(
          error,
          "Could not apply the assignment ruleset. Your draft was kept.",
        );
        const stalePreview = mapped.code === "revision-conflict";
        if (stalePreview) {
          setMutationRefresh((current) => current + 1);
        }
        return { ok: false, stalePreview, message: mapped.message };
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, runWithCsrfRetry],
  );

  const loadAgentProposals = useCallback(
    async (signal?: AbortSignal): Promise<UiAgentProposalsResponseV1> => {
      try {
        return await activeClient.listAgentProposals(signal);
      } catch (firstError: unknown) {
        if (firstError instanceof DayspliceApiError && firstError.status === 401) {
          await ensureCsrfToken(true, signal);
          return activeClient.listAgentProposals(signal);
        }
        throw firstError;
      }
    },
    [activeClient, ensureCsrfToken],
  );

  const loadRevisions = useCallback(
    (signal?: AbortSignal): Promise<RevisionsResponseV1> => activeClient.getRevisions(signal),
    [activeClient],
  );

  const [iconRuntimeState, setIconRuntimeState] = useState<{
    readonly client: DayspliceClient;
    readonly settings: IconSettingsV1;
    readonly cacheVersion: number;
    readonly loaded: boolean;
  }>(() => ({
    client: activeClient,
    settings: { ...DEFAULT_ICON_SETTINGS_V1 },
    cacheVersion: 0,
    loaded: mode === "demo",
  }));

  const effectiveIconRuntime =
    iconRuntimeState.client === activeClient
      ? iconRuntimeState
      : {
          client: activeClient,
          settings: { ...DEFAULT_ICON_SETTINGS_V1 },
          cacheVersion: 0,
          loaded: mode === "demo",
        };

  const [reviewRuntimeState, setReviewRuntimeState] = useState<{
    readonly client: DayspliceClient;
    readonly settings: ReviewSettingsV1;
  }>(() => ({
    client: activeClient,
    settings: { ...DEFAULT_REVIEW_SETTINGS_V1 },
  }));

  const effectiveReviewSettings =
    reviewRuntimeState.client === activeClient
      ? reviewRuntimeState.settings
      : DEFAULT_REVIEW_SETTINGS_V1;

  const iconSyncSeqRef = useRef(0);
  const reviewWriteSeqRef = useRef(0);
  const settingsReadSeqRef = useRef(0);
  const lastAppliedIconReadSeqRef = useRef(0);
  const lastAppliedReviewReadSeqRef = useRef(0);
  const iconRevalidatingRef = useRef(false);

  const syncIconsFromStatus = useCallback(
    (status: IconCacheStatusResponseV1, expectedSeq?: number): void => {
      if (expectedSeq !== undefined && iconSyncSeqRef.current !== expectedSeq) {
        return;
      }
      setIconRuntimeState({
        client: activeClient,
        settings: {
          enabled: status.enabled,
          fetchOnline: status.fetchOnline,
          source: status.source,
        },
        cacheVersion: status.cacheVersion,
        loaded: true,
      });
    },
    [activeClient],
  );

  const loadWatcherEvidence = useCallback<DayspliceClient["getWatcherEvidence"]>(
    async (query, signal) => {
      try {
        return await activeClient.getWatcherEvidence(query, signal);
      } catch (error) {
        if (!(error instanceof DayspliceApiError) || error.status !== 401 || signal?.aborted) throw error;
        await ensureCsrfToken(true, signal);
        return activeClient.getWatcherEvidence(query, signal);
      }
    },
    [activeClient, ensureCsrfToken],
  );

  const loadSettings = useCallback(
    async (signal?: AbortSignal): Promise<SettingsResponseV1> => {
      const iconSyncSeq = iconSyncSeqRef.current;
      const reviewSyncSeq = reviewWriteSeqRef.current;
      const readSeq = ++settingsReadSeqRef.current;
      let response: SettingsResponseV1;
      try {
        response = await activeClient.getSettings(signal);
      } catch (firstError: unknown) {
        if (firstError instanceof DayspliceApiError && firstError.status === 401) {
          await ensureCsrfToken(true, signal);
          response = await activeClient.getSettings(signal);
        } else {
          throw firstError;
        }
      }
      if (iconSyncSeqRef.current === iconSyncSeq && readSeq > lastAppliedIconReadSeqRef.current) {
        lastAppliedIconReadSeqRef.current = readSeq;
        setIconRuntimeState((prev) => ({
          client: activeClient,
          settings: { ...response.settings.icons },
          cacheVersion: prev.client === activeClient ? prev.cacheVersion : 0,
          loaded: true,
        }));
      }
      if (
        reviewWriteSeqRef.current === reviewSyncSeq &&
        readSeq > lastAppliedReviewReadSeqRef.current
      ) {
        lastAppliedReviewReadSeqRef.current = readSeq;
        setReviewRuntimeState({
          client: activeClient,
          settings: { ...response.settings.review },
        });
      }
      return response;
    },
    [activeClient, ensureCsrfToken],
  );

  const updateSettings = useCallback(
    async (
      request: PatchSettingsRequestV1,
    ): Promise<
      | { readonly ok: true; readonly response: SettingsResponseV1 }
      | { readonly ok: false; readonly message: string }
    > => {
      const startIconSeq = ++iconSyncSeqRef.current;
      const startReviewSeq = ++reviewWriteSeqRef.current;
      setIsMutating(true);
      try {
        const response = await runWithCsrfRetry((csrf) =>
          activeClient.updateSettings(request, csrf),
        );
        if (iconSyncSeqRef.current === startIconSeq) {
          // Bump again on settle so any status read that overlapped this mutation is rejected
          iconSyncSeqRef.current += 1;
          setIconRuntimeState((prev) => ({
            client: activeClient,
            settings: { ...response.settings.icons },
            cacheVersion: prev.client === activeClient ? prev.cacheVersion : 0,
            loaded: true,
          }));
        }
        if (reviewWriteSeqRef.current === startReviewSeq) {
          reviewWriteSeqRef.current += 1;
          setReviewRuntimeState({
            client: activeClient,
            settings: { ...response.settings.review },
          });
        }
        announce("Saved Daysplice settings.");
        return { ok: true, response };
      } catch (error: unknown) {
        const mapped = toMutationError(error, "Could not save settings. Please retry.");
        return { ok: false, message: mapped.message };
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, runWithCsrfRetry],
  );

  const loadIconCacheStatus = useCallback(
    async (signal?: AbortSignal): Promise<IconCacheStatusResponseV1> => {
      const readSeq = iconSyncSeqRef.current;
      let status: IconCacheStatusResponseV1;
      try {
        status = await activeClient.getIconCacheStatus(signal);
      } catch (firstError: unknown) {
        if (firstError instanceof DayspliceApiError && firstError.status === 401) {
          await ensureCsrfToken(true, signal);
          status = await activeClient.getIconCacheStatus(signal);
        } else {
          throw firstError;
        }
      }
      syncIconsFromStatus(status, readSeq);
      return status;
    },
    [activeClient, ensureCsrfToken, syncIconsFromStatus],
  );

  const refreshIconCache = useCallback(
    async (
      request?: IconCacheRefreshRequestV1,
    ): Promise<
      | { readonly ok: true; readonly response: IconCacheRefreshResponseV1 }
      | { readonly ok: false; readonly message: string }
    > => {
      const startSeq = ++iconSyncSeqRef.current;
      setIsMutating(true);
      try {
        const response = await runWithCsrfRetry((csrf) =>
          activeClient.refreshIconCache(request ?? { scope: "all" }, csrf),
        );
        if (iconSyncSeqRef.current === startSeq) {
          const settleSeq = ++iconSyncSeqRef.current;
          syncIconsFromStatus(response.status, settleSeq);
        }
        announce("Refreshed icon cache.");
        return { ok: true, response };
      } catch (error: unknown) {
        const mapped = toMutationError(error, "Could not refresh icon cache. Please retry.");
        return { ok: false, message: mapped.message };
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, runWithCsrfRetry, syncIconsFromStatus],
  );

  const clearIconCache = useCallback(
    async (): Promise<
      | { readonly ok: true; readonly response: IconCacheClearResponseV1 }
      | { readonly ok: false; readonly message: string }
    > => {
      const startSeq = ++iconSyncSeqRef.current;
      setIsMutating(true);
      try {
        const response = await runWithCsrfRetry((csrf) => activeClient.clearIconCache(csrf));
        if (iconSyncSeqRef.current === startSeq) {
          const settleSeq = ++iconSyncSeqRef.current;
          syncIconsFromStatus(response.status, settleSeq);
        }
        announce("Cleared local icon cache.");
        return { ok: true, response };
      } catch (error: unknown) {
        const mapped = toMutationError(error, "Could not clear icon cache. Please retry.");
        return { ok: false, message: mapped.message };
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, runWithCsrfRetry, syncIconsFromStatus],
  );

  const loadAiProviders = useCallback(
    async (signal?: AbortSignal): Promise<AiProvidersResponseV1> => {
      try {
        return await activeClient.getAiProviders(signal);
      } catch (firstError: unknown) {
        if (firstError instanceof DayspliceApiError && firstError.status === 401) {
          await ensureCsrfToken(true, signal);
          return activeClient.getAiProviders(signal);
        }
        throw firstError;
      }
    },
    [activeClient, ensureCsrfToken],
  );

  const updateAiProviderSettings = useCallback(
    async (
      request: PatchAiProviderSettingsRequestV1,
    ): Promise<
      | { readonly ok: true; readonly response: AiProvidersResponseV1 }
      | { readonly ok: false; readonly message: string }
    > => {
      setIsMutating(true);
      try {
        const response = await runWithCsrfRetry((csrf) =>
          activeClient.updateAiProviderSettings(request, csrf),
        );
        announce("Saved local AI provider settings.");
        return { ok: true, response };
      } catch (error: unknown) {
        const mapped = toMutationError(
          error,
          "Could not save AI provider settings. Please retry.",
        );
        return { ok: false, message: mapped.message };
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, runWithCsrfRetry],
  );

  const testAiProvider = useCallback(
    async (
      providerId: AiDisplayProviderIdV1,
      request: TestAiProviderRequestV1 = {},
      signal?: AbortSignal,
    ): Promise<
      | { readonly ok: true; readonly response: AiProviderTestResponseV1 }
      | { readonly ok: false; readonly message: string }
    > => {
      try {
        const response = await runWithCsrfRetry((csrf) =>
          activeClient.testAiProvider(providerId, request, csrf, signal),
        );
        return { ok: true, response };
      } catch (error: unknown) {
        const mapped = toMutationError(
          error,
          "Could not run synthetic provider test. Please retry.",
        );
        return { ok: false, message: mapped.message };
      }
    },
    [activeClient, runWithCsrfRetry],
  );

  // Hydrate icon preferences and cacheVersion once health is ready (never contacts ActivityWatch),
  // and revalidate in Live mode when the tab regains focus/visibility so CLI `icons refresh|clear`
  // or `config set` changes propagate automatically to open browser tabs.
  useEffect(() => {
    if (health.status !== "ready") {
      return;
    }
    const controller = new AbortController();

    async function hydrateIcons(): Promise<void> {
      try {
        await loadIconCacheStatus(controller.signal);
      } catch {
        if (!controller.signal.aborted) {
          setIconRuntimeState((prev) =>
            prev.client === activeClient && prev.loaded
              ? prev
              : {
                  client: activeClient,
                  settings: { ...DEFAULT_ICON_SETTINGS_V1 },
                  cacheVersion: 0,
                  loaded: true,
                },
          );
        }
      }
    }

    void hydrateIcons();
    void loadSettings(controller.signal).catch(() => undefined);

    if (mode !== "live") {
      return () => {
        controller.abort();
      };
    }

    const revalidateOnFocus = (): void => {
      if (
        controller.signal.aborted ||
        activeClient.sessionStatus?.isLost() === true ||
        iconRevalidatingRef.current ||
        (typeof document !== "undefined" && document.visibilityState === "hidden")
      ) {
        return;
      }
      iconRevalidatingRef.current = true;
      void Promise.allSettled([
        loadIconCacheStatus(controller.signal),
        loadSettings(controller.signal),
      ]).finally(() => {
        iconRevalidatingRef.current = false;
      });
    };

    window.addEventListener("focus", revalidateOnFocus);
    document.addEventListener("visibilitychange", revalidateOnFocus);
    return () => {
      controller.abort();
      window.removeEventListener("focus", revalidateOnFocus);
      document.removeEventListener("visibilitychange", revalidateOnFocus);
    };
  }, [activeClient, health.status, loadIconCacheStatus, loadSettings, mode]);

  const approveAgentProposal = useCallback(
    async (
      proposalId: string,
      request: ApproveAgentProposalRequestV1,
    ): Promise<
      | { readonly ok: true; readonly response: ApproveAgentProposalResponseV1 }
      | { readonly ok: false; readonly code?: ApiErrorCodeV1; readonly message: string }
    > => {
      setIsMutating(true);
      setMutationError(null);
      try {
        const response = await runWithCsrfRetry((csrf) =>
          activeClient.approveAgentProposal(proposalId, request, csrf),
        );
        currentRevisionRef.current = response.mutation.revision;
        announce(
          `Approved agent proposal (${response.proposal.preview.summary}). Use Undo to revert if needed.`,
        );
        setMutationRefresh((current) => current + 1);
        return { ok: true, response };
      } catch (error: unknown) {
        const mapped = toMutationError(
          error,
          "Could not approve this agent proposal. Refresh and verify the preview before retrying.",
        );
        if (
          mapped.code === "revision-conflict" ||
          mapped.code === "proposal-expired" ||
          mapped.code === "proposal-already-resolved" ||
          mapped.code === "entry-conflict"
        ) {
          setMutationRefresh((current) => current + 1);
        }
        return {
          ok: false,
          ...(mapped.code !== undefined ? { code: mapped.code } : {}),
          message: mapped.message,
        };
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, runWithCsrfRetry],
  );

  const rejectAgentProposal = useCallback(
    async (
      proposalId: string,
      request: RejectAgentProposalRequestV1,
    ): Promise<
      | { readonly ok: true; readonly response: RejectAgentProposalResponseV1 }
      | { readonly ok: false; readonly code?: ApiErrorCodeV1; readonly message: string }
    > => {
      setIsMutating(true);
      setMutationError(null);
      try {
        const response = await runWithCsrfRetry((csrf) =>
          activeClient.rejectAgentProposal(proposalId, request, csrf),
        );
        announce(`Rejected agent proposal (${response.proposal.preview.summary}).`);
        setMutationRefresh((current) => current + 1);
        return { ok: true, response };
      } catch (error: unknown) {
        const mapped = toMutationError(error, "Could not reject this agent proposal.");
        setMutationRefresh((current) => current + 1);
        return {
          ok: false,
          ...(mapped.code !== undefined ? { code: mapped.code } : {}),
          message: mapped.message,
        };
      } finally {
        setIsMutating(false);
      }
    },
    [activeClient, announce, runWithCsrfRetry],
  );

  const undoLatest = useCallback(
    (forRevision?: number) =>
      runMutation(
        (csrf, currentRevision) => {
          const expectedRevision = forRevision ?? currentRevision;
          return activeClient.undoLatest(
            expectedRevision !== undefined ? { expectedRevision } : {},
            csrf,
          );
        },
        "Undid the last edit.",
        "Could not undo the last edit. Please retry.",
      ),
    [activeClient, runMutation],
  );

  const clearMutationError = useCallback(() => {
    setMutationError(null);
  }, []);

  const setMode = useCallback((nextMode: ReviewMode) => {
    setMutationError(null);
    setStatusAnnouncement(null);
    setModeState(nextMode);
  }, []);

  const setViewBasis = setViewBasisState;
  const setRangeView = setRangeViewState;
  const setReportPreset = setReportPresetState;
  const setReportCustomDates = useCallback((startDate: string, endDate: string) => {
    setReportPresetState("custom");
    setReportCustomDatesState({ touched: true, startDate, endDate });
  }, []);
  const setCustomDates = useCallback(
    (startDate: string, endDate: string) => {
      setCustomHorizonDatesByMode((current) => ({
        ...current,
        [mode]: { touched: true, startDate, endDate },
      }));
    },
    [mode],
  );

  useWorkspaceHistory({
    mode, rangeView, viewBasis, reportPreset,
    date: dateByMode[mode], device: preferredDeviceByMode[mode],
    projectFilter: organizationFilter.projectId, categoryFilter: organizationFilter.categoryId,
    reportStart: effectiveReportCustomStart, reportEnd: effectiveReportCustomEnd,
    customStart: effectiveCustomStartDate, customEnd: effectiveCustomEndDate,
  }, selectedDate, (route, historyMeta) => {
    setMode(route.mode);
    setRangeView(route.rangeView);
    setViewBasis(route.viewBasis);
    setOrganizationFilter({ projectId: route.projectFilter, categoryId: route.categoryFilter });
    setPreferredDeviceByMode((current) => ({ ...current, [route.mode]: route.device }));
    setDateByMode((current) => ({ ...current, [route.mode]: route.date }));
    if (isToolView(route.rangeView)) {
      if (historyMeta.reportPreset !== null) {
        setReportPreset(historyMeta.reportPreset);
      }
      if (historyMeta.reportStart !== null && historyMeta.reportEnd !== null) {
        setReportCustomDatesState({
          touched: true,
          startDate: historyMeta.reportStart,
          endDate: historyMeta.reportEnd,
        });
      }
      if (historyMeta.customStart !== null && historyMeta.customEnd !== null) {
        setCustomHorizonDatesByMode((current) => ({
          ...current,
          [route.mode]: {
            touched: true,
            startDate: historyMeta.customStart as string,
            endDate: historyMeta.customEnd as string,
          },
        }));
      }
    } else {
      setReportPreset(route.reportPreset);
      setReportCustomDatesState({
        touched: route.reportStart !== null && route.reportEnd !== null,
        startDate: route.reportStart ?? "",
        endDate: route.reportEnd ?? "",
      });
      setCustomHorizonDatesByMode((current) => ({
        ...current,
        [route.mode]: {
          touched: route.customStart !== null && route.customEnd !== null,
          startDate: route.customStart ?? "",
          endDate: route.customEnd ?? "",
        },
      }));
    }
    options.onHistoryRestore(route, historyMeta);
  }, options.exampleClient === undefined, options.onGuardLeave, options.returnView);

  const setDeviceId = useCallback(
    (deviceId: string) => {
      setMutationError(null);
      setPreferredDeviceByMode((current) => ({ ...current, [mode]: deviceId }));
    },
    [mode],
  );

  const setDate = useCallback(
    (isoDate: string) => {
      if (!isValidIsoDate(isoDate)) {
        return;
      }
      setMutationError(null);
      setDateByMode((current) => ({ ...current, [mode]: isoDate }));
    },
    [mode],
  );

  const goToPreviousDay = useCallback(() => {
    if (selectedDate === null) {
      return;
    }
    setMutationError(null);
    const prev = addCalendarDays(selectedDate, -1);
    setDateByMode((current) => ({ ...current, [mode]: prev }));
  }, [mode, selectedDate]);

  const goToNextDay = useCallback(() => {
    if (selectedDate === null) {
      return;
    }
    setMutationError(null);
    const next = addCalendarDays(selectedDate, 1);
    setDateByMode((current) => ({ ...current, [mode]: next }));
  }, [mode, selectedDate]);

  const goToPreviousWeek = useCallback(() => {
    if (selectedDate === null) {
      return;
    }
    setMutationError(null);
    const prev = addCalendarDays(selectedDate, -7);
    setDateByMode((current) => ({ ...current, [mode]: prev }));
  }, [mode, selectedDate]);

  const goToNextWeek = useCallback(() => {
    if (selectedDate === null) {
      return;
    }
    setMutationError(null);
    const next = addCalendarDays(selectedDate, 7);
    setDateByMode((current) => ({ ...current, [mode]: next }));
  }, [mode, selectedDate]);

  const stepMonthsWithinSafeBounds = useCallback(
    (deltaMonths: number) => {
      if (selectedDate === null) {
        return;
      }
      setMutationError(null);
      try {
        const next = addCalendarMonths(selectedDate, deltaMonths);
        const nextYear = Number(next.slice(0, 4));
        if (nextYear < 2 || nextYear > 9998) {
          return;
        }
        setDateByMode((current) => ({ ...current, [mode]: next }));
      } catch {
        // Already at supported boundary year
      }
    },
    [mode, selectedDate],
  );

  const goToPreviousMonth = useCallback(
    () => stepMonthsWithinSafeBounds(-1),
    [stepMonthsWithinSafeBounds],
  );

  const goToNextMonth = useCallback(
    () => stepMonthsWithinSafeBounds(1),
    [stepMonthsWithinSafeBounds],
  );

  const goToPreviousQuarter = useCallback(
    () => stepMonthsWithinSafeBounds(-3),
    [stepMonthsWithinSafeBounds],
  );

  const goToNextQuarter = useCallback(
    () => stepMonthsWithinSafeBounds(3),
    [stepMonthsWithinSafeBounds],
  );

  const goToPreviousYear = useCallback(
    () => stepMonthsWithinSafeBounds(-12),
    [stepMonthsWithinSafeBounds],
  );

  const goToNextYear = useCallback(
    () => stepMonthsWithinSafeBounds(12),
    [stepMonthsWithinSafeBounds],
  );

  const goToToday = useCallback(() => {
    if (todayDate === null) {
      return;
    }
    setMutationError(null);
    setDateByMode((current) => ({ ...current, [mode]: todayDate }));
  }, [mode, todayDate]);

  const retry = useCallback(() => {
    setMutationError(null);
    setAttempt((current) => current + 1);
  }, []);

  const refreshTimeline = useCallback(() => {
    setMutationError(null);
    if (health.status === "ready" && devices.status === "ready") {
      setMutationRefresh((current) => current + 1);
    } else {
      setAttempt((current) => current + 1);
    }
  }, [health.status, devices.status]);

  return {
    mode,
    setMode,
    rangeView,
    setRangeView,
    viewBasis,
    setViewBasis,
    organizationFilter,
    setProjectFilter,
    setCategoryFilter,
    clearOrganizationFilters,
    health,
    sessionLost,
    devices,
    timeline,
    weekTimeline,
    reportSummary,
    rollupSummary,
    loadEditorDay,
    loadReportSummary,
    reportPreset,
    reportCustomStartDate: effectiveReportCustomStart,
    reportCustomEndDate: effectiveReportCustomEnd,
    reportRangeError,
    setReportPreset,
    setReportCustomDates,
    customStartDate: effectiveCustomStartDate,
    customEndDate: effectiveCustomEndDate,
    customRangeError,
    setCustomDates,
    organization,
    catalogProjects,
    catalogCategories,
    selectedDeviceId,
    selectedDate,
    todayDate,
    isMutating,
    isRefreshing,
    mutationError,
    statusAnnouncement,
    setDeviceId,
    setDate,
    goToPreviousDay,
    goToNextDay,
    goToPreviousWeek,
    goToNextWeek,
    goToPreviousMonth,
    goToNextMonth,
    goToPreviousQuarter,
    goToNextQuarter,
    goToPreviousYear,
    goToNextYear,
    goToToday,
    retry,
    refreshTimeline,
    clearMutationError,
    createEntry,
    updateEntry,
    splitEntry,
    mergeEntries,
    deleteEntry,
    hideSpan,
    correctCapturedSpan,
    restoreSpan,
    createOrganization,
    updateProject,
    updateCategory,
    setSpanFieldOverride,
    deleteSpanFieldOverride,
    batchAssign,
    createWorkBlock,
    updateWorkBlock,
    deleteWorkBlock,
    splitWorkBlock,
    mergeWorkBlocks,
    convertWorkBlockToEntry,
    repairCorrectionsToWorkBlocks,
    loadRangeTimeline,
    rulesRefreshVersion: mutationRefresh,
    loadRules,
    previewRules,
    replaceRules,
    loadAgentProposals,
    loadRevisions,
    approveAgentProposal,
    rejectAgentProposal,
    loadWatcherEvidence,
    loadSettings,
    updateSettings,
    iconSettings: effectiveIconRuntime.settings,
    iconCacheVersion: effectiveIconRuntime.cacheVersion,
    iconSettingsLoaded: effectiveIconRuntime.loaded,
    reviewSettings: effectiveReviewSettings,
    loadIconCacheStatus,
    refreshIconCache,
    clearIconCache,
    loadAiProviders,
    aiData,
    updateAiProviderSettings,
    testAiProvider,
    undoLatest,
  };
}
