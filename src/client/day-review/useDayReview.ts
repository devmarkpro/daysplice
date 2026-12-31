import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  ApiErrorCodeV1,
  ApproveAgentProposalRequestV1,
  ApproveAgentProposalResponseV1,
  CategoryV1,
  CorrectCapturedSpanRequestV1,
  CreateCategoryRequestV1,
  CreateManualEntryRequestV1,
  CreateProjectRequestV1,
  DevicesResponseV1,
  DiscoveredDeviceV1,
  EditedTimelineResponseV1,
  EditMutationResponseV1,
  EntryConflictSummaryV1,
  HealthResponseV1,
  HideCapturedSpanRequestV1,
  MergeEntriesRequestV1,
  PreviewRulesRequestV1,
  ProjectV1,
  RejectAgentProposalRequestV1,
  RejectAgentProposalResponseV1,
  ReplaceRulesRequestV1,
  ReportSummaryResponseV1,
  RestoreCorrectionRequestV1,
  RevisionsResponseV1,
  RulesPreviewResponseV1,
  RulesResponseV1,
  SetSpanFieldOverrideRequestV1,
  SplitEntryRequestV1,
  UiAgentProposalsResponseV1,
  UpdateCategoryRequestV1,
  UpdateManualEntryRequestV1,
  UpdateProjectRequestV1,
} from "../../contracts/index.ts";
import {
  addCalendarDays,
  buildReportRangeQuery,
  createDefaultGlobalCategories,
  formatLocalDateInTimeZone,
  getLocalWeekRange,
  isValidIsoDate,
  UNASSIGNED_FILTER_VALUE,
  type ReportRangePreset,
  type TimelineOrganizationFilter,
} from "../../domain/index.ts";
import { DayspliceApiError, type DayspliceClient } from "../api/index.ts";
import { createDemoClient, DEMO_DEFAULT_DATE } from "./demoClient.ts";

export type ReviewMode = "live" | "demo";
export type TimelineViewBasis = "edited" | "observed";
export type TimelineRangeView = "day" | "week" | "reports";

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
  readonly liveClient: DayspliceClient;
  readonly initialMode?: ReviewMode;
  readonly initialDate?: string;
  readonly initialDeviceId?: string;
  readonly initialRangeView?: TimelineRangeView;
}

export interface StatusAnnouncement {
  readonly id: number;
  readonly text: string;
}

export interface DayReviewController {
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
  readonly devices: AsyncResource<DevicesResponseV1>;
  readonly timeline: AsyncResource<EditedTimelineResponseV1> | null;
  readonly weekTimeline: AsyncResource<EditedTimelineResponseV1> | null;
  readonly loadReportSummary: DayspliceClient["getReportSummary"];
  readonly reportSummary: AsyncResource<ReportSummaryResponseV1> | null;
  readonly reportPreset: ReportRangePreset;
  readonly reportCustomStartDate: string;
  readonly reportCustomEndDate: string;
  readonly reportRangeError: string | null;
  readonly setReportPreset: (preset: ReportRangePreset) => void;
  readonly setReportCustomDates: (startDate: string, endDate: string) => void;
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
    options?: { readonly onEntryConflict?: () => void },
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
    options?: { readonly onEntryConflict?: () => void },
  ) => Promise<boolean>;
  readonly restoreSpan: (
    request: Omit<RestoreCorrectionRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly createProject: (
    request: Omit<CreateProjectRequestV1, "expectedRevision">,
    onCreated?: (project: ProjectV1) => void,
  ) => Promise<boolean>;
  readonly updateProject: (
    projectId: string,
    request: Omit<UpdateProjectRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly createCategory: (
    request: Omit<CreateCategoryRequestV1, "expectedRevision">,
    onCreated?: (category: CategoryV1) => void,
  ) => Promise<boolean>;
  readonly updateCategory: (
    categoryId: string,
    request: Omit<UpdateCategoryRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly setSpanFieldOverride: (
    request: Omit<SetSpanFieldOverrideRequestV1, "expectedRevision">,
  ) => Promise<boolean>;
  readonly deleteSpanFieldOverride: (overrideId: string) => Promise<boolean>;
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
  readonly undoLatest: () => Promise<boolean>;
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

function readInitialUrlSelection(): {
  readonly mode?: ReviewMode;
  readonly date?: string;
  readonly device?: string;
  readonly rangeView?: TimelineRangeView;
  readonly viewBasis?: TimelineViewBasis;
  readonly projectFilter?: string;
  readonly categoryFilter?: string;
  readonly reportPreset?: ReportRangePreset;
  readonly reportStart?: string;
  readonly reportEnd?: string;
} {
  try {
    const pathname = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    const modeParam = params.get("mode");
    const dateParam = params.get("date");
    const deviceParam = params.get("device");
    const viewParam = params.get("view");
    const basisParam = params.get("basis");
    const projectParam = params.get("project");
    const categoryParam = params.get("category");
    const reportPresetParam = params.get("reportPreset");
    const reportStartParam = params.get("reportStart");
    const reportEndParam = params.get("reportEnd");

    let mode: ReviewMode | undefined;
    if (pathname === "/demo" || modeParam === "demo") {
      mode = "demo";
    } else if (modeParam === "live") {
      mode = "live";
    }

    let rangeView: TimelineRangeView | undefined;
    if (viewParam === "week" || viewParam === "day" || viewParam === "reports") {
      rangeView = viewParam;
    }

    let viewBasis: TimelineViewBasis | undefined;
    if (basisParam === "edited" || basisParam === "observed") {
      viewBasis = basisParam;
    }

    let reportPreset: ReportRangePreset | undefined;
    if (
      reportPresetParam === "day" ||
      reportPresetParam === "week" ||
      reportPresetParam === "custom"
    ) {
      reportPreset = reportPresetParam;
    }

    const SAFE_DEVICE_ID_RE = /^[a-zA-Z0-9._-]{1,128}$/;
    const SAFE_FILTER_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
    const trimmedDevice = deviceParam?.trim() ?? "";
    const trimmedProject = projectParam?.trim() ?? "";
    const trimmedCategory = categoryParam?.trim() ?? "";

    const date = dateParam !== null && isValidIsoDate(dateParam) ? dateParam : undefined;
    const device = SAFE_DEVICE_ID_RE.test(trimmedDevice) ? trimmedDevice : undefined;
    const projectFilter = SAFE_FILTER_ID_RE.test(trimmedProject) ? trimmedProject : undefined;
    const categoryFilter = SAFE_FILTER_ID_RE.test(trimmedCategory) ? trimmedCategory : undefined;
    const reportStart =
      reportStartParam !== null && isValidIsoDate(reportStartParam) ? reportStartParam : undefined;
    const reportEnd =
      reportEndParam !== null && isValidIsoDate(reportEndParam) ? reportEndParam : undefined;

    return {
      ...(mode !== undefined ? { mode } : {}),
      ...(date !== undefined ? { date } : {}),
      ...(device !== undefined ? { device } : {}),
      ...(rangeView !== undefined ? { rangeView } : {}),
      ...(viewBasis !== undefined ? { viewBasis } : {}),
      ...(projectFilter !== undefined ? { projectFilter } : {}),
      ...(categoryFilter !== undefined ? { categoryFilter } : {}),
      ...(reportPreset !== undefined ? { reportPreset } : {}),
      ...(reportStart !== undefined ? { reportStart } : {}),
      ...(reportEnd !== undefined ? { reportEnd } : {}),
    };
  } catch {
    return {};
  }
}

function syncReportParamsToUrl(
  preset: ReportRangePreset,
  customStart: string,
  customEnd: string,
  hasCustomDates: boolean,
): void {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set("reportPreset", preset);
    if (preset === "custom" && hasCustomDates) {
      url.searchParams.set("reportStart", customStart);
      url.searchParams.set("reportEnd", customEnd);
    } else {
      url.searchParams.delete("reportStart");
      url.searchParams.delete("reportEnd");
    }
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore restricted history environments
  }
}

function syncFilterParamsToUrl(next: TimelineOrganizationFilter): void {
  try {
    const url = new URL(window.location.href);
    if (next.projectId !== null) {
      url.searchParams.set("project", next.projectId);
    } else {
      url.searchParams.delete("project");
    }
    if (next.categoryId !== null) {
      url.searchParams.set("category", next.categoryId);
    } else {
      url.searchParams.delete("category");
    }
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // Ignore restricted history environments
  }
}

export function useDayReview(options: UseDayReviewOptions): DayReviewController {
  const demoClient = useMemo(() => createDemoClient({ sampleRules: true }), []);
  const urlDefaults = useMemo(() => readInitialUrlSelection(), []);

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
  const [reportPreset, setReportPresetState] = useState<ReportRangePreset>(
    () => urlDefaults.reportPreset ?? "week",
  );
  const [reportCustomDates, setReportCustomDatesState] = useState<{
    readonly touched: boolean;
    readonly startDate: string;
    readonly endDate: string;
  }>(() => ({
    touched: urlDefaults.reportStart !== undefined && urlDefaults.reportEnd !== undefined,
    startDate: urlDefaults.reportStart ?? "",
    endDate: urlDefaults.reportEnd ?? "",
  }));
  const [attempt, setAttempt] = useState(0);
  const [mutationRefresh, setMutationRefresh] = useState(0);
  const [isMutating, setIsMutating] = useState(false);
  const [mutationError, setMutationError] = useState<MutationError | null>(null);
  const [statusAnnouncement, setStatusAnnouncement] = useState<StatusAnnouncement | null>(null);

  const activeClient = mode === "demo" ? demoClient : options.liveClient;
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
      (urlDefaults.mode === "demo" ? urlDefaults.device : undefined) ??
      "workstation-alpha",
  }));

  const [dateByMode, setDateByMode] = useState<Readonly<Record<ReviewMode, string | null>>>(() => {
    const validInitial =
      options.initialDate !== undefined && isValidIsoDate(options.initialDate)
        ? options.initialDate
        : null;
    const validUrl = urlDefaults.date ?? null;
    return {
      live: validInitial ?? (urlDefaults.mode !== "demo" ? validUrl : null),
      demo: validInitial ?? (urlDefaults.mode === "demo" ? validUrl : null) ?? DEMO_DEFAULT_DATE,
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

  // 2. Load devices once health is ready
  const shouldLoadDevices = health.status === "ready";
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
      !shouldLoadDevices || devicesEntry.client !== activeClient || devicesEntry.key !== scopeKey
        ? { status: "loading" }
        : devicesEntry.resource,
    [shouldLoadDevices, devicesEntry, activeClient, scopeKey],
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
    return chooseDefaultDeviceId(devices.data.devices, preferredDeviceByMode[mode]);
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

  const isRefreshing =
    rangeView === "reports"
      ? isReportRefreshing
      : rangeView === "week"
        ? isWeekRefreshing
        : isDayRefreshing;
  const activeTimelineResource = rangeView === "week" ? weekTimeline : timeline;

  const fallbackCatalogSource =
    (rangeView === "reports" && reportSummary?.status === "ready" ? reportSummary.data : null) ??
    (activeTimelineResource?.status === "ready" ? activeTimelineResource.data : null) ??
    (timelineEntry.client === activeClient && timelineEntry.resource.status === "ready"
      ? timelineEntry.resource.data
      : null) ??
    (weekTimelineEntry.client === activeClient && weekTimelineEntry.resource.status === "ready"
      ? weekTimelineEntry.resource.data
      : null) ??
    (reportEntry.client === activeClient && reportEntry.resource.status === "ready"
      ? reportEntry.resource.data
      : null);

  const catalogProjects = useMemo(
    () => fallbackCatalogSource?.projects ?? [],
    [fallbackCatalogSource?.projects],
  );
  const catalogCategories = useMemo(
    () => fallbackCatalogSource?.categories ?? createDefaultGlobalCategories(),
    [fallbackCatalogSource?.categories],
  );

  useEffect(() => {
    if (rangeView === "reports") {
      currentRevisionRef.current =
        reportSummary?.status === "ready" ? reportSummary.data.revision : undefined;
    } else {
      currentRevisionRef.current =
        activeTimelineResource?.status === "ready"
          ? activeTimelineResource.data.revision
          : undefined;
    }
  }, [rangeView, activeTimelineResource, reportSummary]);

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
      options?: { readonly onEntryConflict?: () => void },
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
        announce(successMessage);
        setMutationRefresh((current) => current + 1);
        return true;
      } catch (error: unknown) {
        const mapped = toMutationError(error, failureFallback);
        setMutationError(mapped);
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
      options?: { readonly onEntryConflict?: () => void },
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
      options?: { readonly onEntryConflict?: () => void },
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

  const createProject = useCallback(
    (request: Omit<CreateProjectRequestV1, "expectedRevision">, onCreated?: (project: ProjectV1) => void) =>
      runMutation(
        async (csrf, expectedRevision) => {
          const result = await activeClient.createProject(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          );
          if (result.project) onCreated?.(result.project);
          return result;
        },
        `Created project "${request.name.trim()}".`,
        "Could not create this project. Please retry.",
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

  const createCategory = useCallback(
    (request: Omit<CreateCategoryRequestV1, "expectedRevision">, onCreated?: (category: CategoryV1) => void) =>
      runMutation(
        async (csrf, expectedRevision) => {
          const result = await activeClient.createCategory(
            {
              ...request,
              ...(expectedRevision !== undefined ? { expectedRevision } : {}),
            },
            csrf,
          );
          if (result.category) onCreated?.(result.category);
          return result;
        },
        `Created global category "${request.name.trim()}".`,
        "Could not create this category. Please retry.",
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

  const filterDirtyRef = useRef(false);

  // Synchronize committed filter changes to URL query parameters outside React state updaters
  useEffect(() => {
    if (!filterDirtyRef.current) {
      return;
    }
    syncFilterParamsToUrl(organizationFilter);
  }, [organizationFilter]);

  // Reconcile active filters whenever the loaded catalog updates (for example, after Undo removes
  // a newly created project or category), preserving archived IDs and __unassigned__.
  const latestCatalogData =
    rangeView === "reports"
      ? reportSummary?.status === "ready"
        ? reportSummary.data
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

  useEffect(() => {
    if (loadedProjects === undefined && loadedCategories === undefined) {
      return;
    }
    setOrganizationFilter((current) => {
      let nextProjectId = current.projectId;
      let nextCategoryId = current.categoryId;
      if (
        loadedProjects !== undefined &&
        nextProjectId !== null &&
        nextProjectId !== UNASSIGNED_FILTER_VALUE &&
        !loadedProjects.some((item) => item.id === nextProjectId)
      ) {
        nextProjectId = null;
      }
      if (
        loadedCategories !== undefined &&
        nextCategoryId !== null &&
        nextCategoryId !== UNASSIGNED_FILTER_VALUE &&
        !loadedCategories.some((item) => item.id === nextCategoryId)
      ) {
        nextCategoryId = null;
      }
      if (nextProjectId === current.projectId && nextCategoryId === current.categoryId) {
        return current;
      }
      filterDirtyRef.current = true;
      return { projectId: nextProjectId, categoryId: nextCategoryId };
    });
  }, [loadedProjects, loadedCategories]);

  const setProjectFilter = useCallback((projectId: string | null) => {
    filterDirtyRef.current = true;
    setOrganizationFilter((current) => ({ ...current, projectId }));
  }, []);

  const setCategoryFilter = useCallback((categoryId: string | null) => {
    filterDirtyRef.current = true;
    setOrganizationFilter((current) => ({ ...current, categoryId }));
  }, []);

  const clearOrganizationFilters = useCallback(() => {
    filterDirtyRef.current = true;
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
    () =>
      runMutation(
        (csrf, expectedRevision) =>
          activeClient.undoLatest(
            expectedRevision !== undefined ? { expectedRevision } : {},
            csrf,
          ),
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
    // A reload must not silently switch a demo session back to a real device.
    try {
      const url = new URL(window.location.href);
      url.pathname = nextMode === "demo" ? "/demo" : "/";
      for (const key of ["mode", "device", "date"]) url.searchParams.delete(key);
      window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // Restricted webviews can still switch the in-memory client.
    }
    setModeState(nextMode);
  }, []);

  const setViewBasis = useCallback((basis: TimelineViewBasis) => {
    setViewBasisState(basis);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("basis") || basis === "observed") {
        url.searchParams.set("basis", basis);
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore restricted history environments
    }
  }, []);

  const setReportPreset = useCallback(
    (preset: ReportRangePreset) => {
      setReportPresetState(preset);
      syncReportParamsToUrl(
        preset,
        effectiveReportCustomStart,
        effectiveReportCustomEnd,
        reportCustomDates.touched,
      );
    },
    [effectiveReportCustomStart, effectiveReportCustomEnd, reportCustomDates.touched],
  );

  const setReportCustomDates = useCallback((startDate: string, endDate: string) => {
    setReportPresetState("custom");
    setReportCustomDatesState({ touched: true, startDate, endDate });
    syncReportParamsToUrl("custom", startDate, endDate, true);
  }, []);

  const setRangeView = useCallback((nextView: TimelineRangeView) => {
    setRangeViewState(nextView);
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has("view") || nextView !== "day") {
        url.searchParams.set("view", nextView);
        window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
      }
    } catch {
      // Ignore restricted history environments
    }
  }, []);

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
    devices,
    timeline,
    weekTimeline,
    reportSummary,
    loadReportSummary,
    reportPreset,
    reportCustomStartDate: effectiveReportCustomStart,
    reportCustomEndDate: effectiveReportCustomEnd,
    reportRangeError,
    setReportPreset,
    setReportCustomDates,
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
    createProject,
    updateProject,
    createCategory,
    updateCategory,
    setSpanFieldOverride,
    deleteSpanFieldOverride,
    rulesRefreshVersion: mutationRefresh,
    loadRules,
    previewRules,
    replaceRules,
    loadAgentProposals,
    loadRevisions,
    approveAgentProposal,
    rejectAgentProposal,
    undoLatest,
  };
}
