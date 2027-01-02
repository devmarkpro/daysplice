import { useDesktopAlerts } from "../ai/Notifications.tsx";
import { linkedRun } from "../ai/webPush.ts";
import { SavedViews } from "./SavedViews.tsx";
import { AutopilotTab } from "../ai/AutopilotTab.tsx";
import { isToolView } from "./workspaceRoute.ts";
import { OrganizationCreation, type CreateOrganization } from "./OrganizationPicker.tsx";
import { DiscardDialog } from "./useToolDismiss.tsx";
import { CalendarNavigation, RangePicker, usePhoneNavigation } from "./CalendarNavigation.tsx";
import { AppearanceContext } from "../appearance/appearance.ts";
import { AppearanceControl } from "../appearance/AppearanceControl.tsx";
import { WatcherAccess } from "./WatcherDetails.tsx";
import { IconsProvider } from "../icons/IconsContext.tsx";
import { ReportEditContext } from "../reports/ReportEditButton.tsx";
import { useReportEdit } from "./useReportEdit.ts";
import {DaySessions, WeekOverview} from "./SessionReview.tsx";
import { DayMap } from "./DayMap.tsx";
import { TimeInspector } from "./TimeInspector.tsx";
import { SessionRestartNotice } from "./SessionRestartNotice.tsx";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type {
  CategoryV1,
  EditedTimelineResponseV1,
  ProjectV1,
  DiscoveredDeviceV1,
  ReportSourceIntervalV1,
  SavedTimelineEntryV1,
  SourceAnchorV1,
} from "../../contracts/index.ts";
import {
  chooseRulesPreviewDate,
  listDatesWithActiveTotals,
  listLocalDatesWithActivity,
  computeFilteredActiveDurationMs,
  formatDurationMs,
  formatShortLocalDateLabel,
  hasActiveOrganizationFilter,
  preferOverview,
  formatLocalCustomRangeLabel,
  formatLocalDateLabel,
  formatLocalDateTimePreview,
  formatLocalMonthLabel,
  formatLocalQuarterLabel,
  formatLocalWeekRangeLabel,
  formatLocalYearLabel,
  getLocalDateTimeInputParts,
  getLocalWeekDates,
  getMonthKeyForDate,
  getQuarterKeyForDate,
  getTimelineSpanSelectionKey,
  getYearKeyForDate,
  getZonedDateTimeParts,
  isFoldedGap,
  isValidIsoDate,
  parseIsoQuarterKey,
  sliceWeeklyEditedTimeline,
  type ReportRangePreset,
  type WeeklyGesturePreview,
} from "../../domain/index.ts";
import type { DayspliceClient } from "../api/index.ts";
import { HorizonRollupFoundation } from "../horizons/HorizonRollupFoundation.tsx";
import { SettingsView } from "../settings/SettingsView.tsx";
import {
  ReportsWorkspace,
  type ReportUiSnapshot,
} from "../reports/ReportsWorkspace.tsx";
import reportStyles from "../reports/ReportsWorkspace.module.css";
import type { OrganizeApi, OrganizeRuleRequest } from "../reports/OrganizeSection.tsx";
import { AgentApprovalsPanel } from "./AgentApprovalsPanel.tsx";
import { BriefPanel } from "../ai/BriefPanel.tsx";
import { NarrativePanel } from "../ai/NarrativePanel.tsx";
import { TitlePanel, useTitleReview } from "../ai/TitlePanel.tsx";
import approvalsStyles from "./AgentApprovalsPanel.module.css";
import styles from "./DayReview.module.css";
import { DaySummarySidebar } from "./DaySummarySidebar.tsx";
import { DEMO_DEVICE_DISPLAY_NAMES } from "./demoClient.ts";
import {
  EntryEditorPanel,
  type DraftTimeOverride,
  type EntryEditorSession,
} from "./EntryEditorPanel.tsx";
import { DayReviewIcon } from "./Icons.tsx";
import { OrganizationFilterBar } from "./OrganizationControls.tsx";
import { OrganizationPanel } from "./OrganizationPanel.tsx";
import { RulesPanel } from "./RulesPanel.tsx";
import { TimelineCardList, type TimelineCardEditHandlers } from "./TimelineCardList.tsx";
import { EMPTY_DAY_SELECTION, getTimelineRowKey, type DaySelection } from "./daySelection.ts";
import { WorkBlockEditor, type WorkBlockEditorTarget } from "./WorkBlockEditor.tsx";
import {
  isLongRangeHorizonView,
  useDayReview,
  type LoadError,
  type ReviewMode,
  type TimelineRangeView,
} from "./useDayReview.ts";
import { readHistoryReturnMetadata, type NonSettingsRangeView } from "./useWorkspaceHistory.ts";
import {
  WeekTimelineGrid,
  type SelectedIntervalRef,
  type WeekScrollPosition,
} from "./WeekTimelineGrid.tsx";
import type { WeekGestureTarget } from "./useWeekTimelineGesture.ts";

export interface DayReviewProps {
  readonly exampleName?: string;
  readonly liveClient: DayspliceClient;
  readonly initialMode?: ReviewMode;
  readonly initialDate?: string;
  readonly initialDeviceId?: string;
  readonly initialRangeView?: TimelineRangeView;
}

function getDeviceLabel(device: DiscoveredDeviceV1, mode: ReviewMode): string {
  const baseName =
    mode === "demo"
      ? (DEMO_DEVICE_DISPLAY_NAMES[device.deviceId] ?? device.hostname)
      : device.hostname;
  if (device.watchers.window === "missing") {
    return `${baseName} (No window watcher)`;
  }
  if (device.watchers.afk === "missing" && !baseName.includes("No Idle Watcher")) {
    return `${baseName} (No idle watcher)`;
  }
  return baseName;
}

function ErrorStatePanel({
  error,
  onRetry,
  onOpenDemo,
}: {
  readonly error: LoadError;
  readonly onRetry: () => void;
  readonly onOpenDemo: (() => void) | undefined;
}) {
  const isAuthError = error.code === "activitywatch-auth-required";
  const isUnavailable = error.code === "activitywatch-unavailable";

  let heading = "Unable to load activity";
  let description = error.message;
  if (isAuthError) {
    heading = "ActivityWatch authentication required";
    description =
      "ActivityWatch rejected the request because credentials are required. Configure an owner-only API key on the local Daysplice service and retry.";
  } else if (isUnavailable) {
    heading = "ActivityWatch is unavailable";
    description =
      "Could not connect to the local ActivityWatch server. Start ActivityWatch locally and retry, or explore the synthetic demo.";
  }

  return (
    <div className={styles.statePanel} role="alert" data-state={isAuthError ? "auth" : "error"}>
      <span className={styles.stateIcon} data-tone="error">
        <DayReviewIcon name={isAuthError ? "lock" : "alert"} />
      </span>
      <h2>{heading}</h2>
      <p className={styles.stateCopy}>{description}</p>
      <div className={styles.stateActions}>
        <button type="button" className={styles.primaryButton} onClick={onRetry}>
          Retry connection
        </button>
        {onOpenDemo && (
          <button type="button" className={styles.secondaryButton} onClick={onOpenDemo}>
            Open Demo mode
          </button>
        )}
      </div>
    </div>
  );
}

function resolveReportingTimeZone(review: ReturnType<typeof useDayReview>): string | null {
  if (review.rangeView === "reports" && review.reportSummary?.status === "ready") {
    return review.reportSummary.data.reportingTimeZone;
  }
  if (isLongRangeHorizonView(review.rangeView) && review.rollupSummary?.status === "ready") {
    return review.rollupSummary.data.reportingTimeZone;
  }
  const activeTimeline = review.rangeView === "week" ? review.weekTimeline : review.timeline;
  if (activeTimeline?.status === "ready") {
    return activeTimeline.data.reportingTimeZone;
  }
  if (review.devices.status === "ready") {
    return review.devices.data.reportingTimeZone;
  }
  if (review.health.status === "ready") {
    return review.health.data.reportingTimeZone;
  }
  return null;
}

/** Local dates in the loaded range with active or manual time, used to start a rule preview on a useful day. */
function resolveDatesWithActivity(review: ReturnType<typeof useDayReview>, zone: string | null): readonly string[] {
  if (review.rangeView === "reports") {
    return review.reportSummary?.status === "ready" ? listDatesWithActiveTotals(review.reportSummary.data.byDay) : [];
  }
  if (isLongRangeHorizonView(review.rangeView)) {
    return review.rollupSummary?.status === "ready" ? listDatesWithActiveTotals(review.rollupSummary.data.byDay) : [];
  }
  if (review.rangeView === "week" && review.weekTimeline?.status === "ready" && zone !== null) {
    return listLocalDatesWithActivity(review.weekTimeline.data.edited.spans, zone);
  }
  return [];
}

function resolveActiveError(review: ReturnType<typeof useDayReview>): LoadError | null {
  if (review.rangeView === "settings") {
    return null;
  }
  if (review.health.status === "error") {
    return review.health.error;
  }
  if (review.organization) return review.organization.status === "error" ? review.organization.error : null;
  if (review.devices.status === "error") {
    return review.devices.error;
  }
  if (review.rangeView === "reports" || isLongRangeHorizonView(review.rangeView)) {
    return null;
  }
  const activeTimeline = review.rangeView === "week" ? review.weekTimeline : review.timeline;
  if (activeTimeline?.status === "error") {
    return activeTimeline.error;
  }
  return null;
}

function restoreEditorFocus(button: HTMLElement) {
  button.focus({ preventScroll: true });
  // WebKit can still treat the background as inert just after closing a modal.
  if (document.activeElement !== button) {
    requestAnimationFrame(() => {
      if (button.isConnected && document.activeElement === document.body && !document.querySelector("dialog[open]")) {
        button.focus({ preventScroll: true });
      }
    });
  }
}

function restoreIntervalFocus(panel: HTMLElement, trigger: HTMLElement, correctionId: string | null) {
  const { editStart, editScope, editDate } = trigger.dataset;
  const editEntry = correctionId ?? trigger.dataset["editEntry"];
  const buttons = panel.querySelectorAll<HTMLButtonElement>("button[data-edit-start]:enabled");
  const candidates = Array.from(buttons).filter(({ dataset }) =>
    dataset["editScope"] === editScope &&
    (editEntry ? dataset["editEntry"] === editEntry : dataset["editStart"] === editStart),
  );
  // An overnight entry can have two rows in the same detail table.
  const match = candidates.find(({ dataset }) => dataset["editDate"] === editDate) ?? candidates[0];
  if (!match) return false;
  restoreEditorFocus(match);
  return true;
}

export function DayReview({
  exampleName,
  liveClient,
  initialMode,
  initialDate,
  initialDeviceId,
  initialRangeView,
}: DayReviewProps) {
  const newEntryButtonRef = useRef<HTMLButtonElement>(null);
  const undoButtonRef = useRef<HTMLButtonElement>(null);
  const lastEditorTriggerRef = useRef<HTMLElement | null>(null);
  const savedCorrectionIdRef = useRef<string | null>(null);
  const pendingFocusTargetRef = useRef<HTMLElement | "undo" | null>(null);
  const dayScrollYRef = useRef<{ page: boolean; top: number } | null>(null);
  const weekScrollPosRef = useRef<WeekScrollPosition | null>(null);

  const [selectedInterval, setSelectedInterval] = useState<SelectedIntervalRef | null>(null);
  const dirtyDraft = useRef(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [editorState, setEditorState] = useState<{
    readonly scope: string;
    readonly session: EntryEditorSession;
    readonly deviceId: string;
    readonly zone: string;
    readonly entries: readonly SavedTimelineEntryV1[];
    readonly projects: readonly ProjectV1[];
    readonly categories: readonly CategoryV1[];
  } | null>(null);
  const [organizationPanelOpen, setOrganizationPanelOpen] = useState(false);
  const [rulesPanelOpen, setRulesPanelOpen] = useState(false);
  // A rule prepared in Reports > Organize; it still goes through the rule builder's dry run.
  const [rulesPrefill, setRulesPrefill] = useState<OrganizeRuleRequest | null>(null);
  // Kept with the source it was applied in, so leaving Demo never offers its Undo against live data.
  const [organizeApplied, setOrganizeApplied] = useState<
    (NonNullable<OrganizeApi["applied"]> & { readonly mode: ReviewMode }) | null
  >(null);
  const [approvalsPanelOpen, setApprovalsPanelOpen] = useState(false);
  const [briefOpen, setBriefOpen] = useState(false);
  const [titlesOpen, setTitlesOpen] = useState(false);
  const titlesTrigger = useRef<HTMLButtonElement>(null);
  const briefTrigger = useRef<HTMLButtonElement>(null);
  const approvalHeadingRef = useRef<HTMLHeadingElement>(null);
  const queueTriggerRef = useRef<HTMLButtonElement>(null);
  const queueReturn = useRef(false);
  const [pendingProposalCount, setPendingProposalCount] = useState(0);
  const [reportReturnContext, setReportReturnContext] = useState<{
    readonly mode: ReviewMode;
    readonly returnDate: string | null;
    readonly preset: ReportRangePreset;
    readonly customStartDate: string;
    readonly customEndDate: string;
    readonly projectId: string | null;
    readonly categoryId: string | null;
    readonly basis: "edited" | "observed";
    readonly deviceId: string | null;
    readonly snapshot: ReportUiSnapshot;
  } | null>(null);
  const [horizonReturnContext, setHorizonReturnContext] = useState<{
    readonly mode: ReviewMode;
    readonly horizon: "month" | "quarter" | "year" | "custom";
    readonly label: string;
    readonly returnDate: string | null;
    readonly customStartDate: string;
    readonly customEndDate: string;
    readonly projectId: string | null;
    readonly categoryId: string | null;
    readonly basis: "edited" | "observed";
    readonly deviceId: string | null;
  } | null>(null);
  const [restoredReportSnapshot, setRestoredReportSnapshot] = useState<{
    readonly id: number;
    readonly snapshot: ReportUiSnapshot;
  } | null>(null);
  const restoredReportIdRef = useRef(0);
  const [failedDirectAction, setFailedDirectAction] = useState<{
    readonly label: string;
    readonly retry: () => Promise<boolean>;
  } | null>(null);
  const organizeButtonRef = useRef<HTMLButtonElement>(null);
  const rulesButtonRef = useRef<HTMLButtonElement>(null);
  const approvalsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsDirtyRef = useRef(false);
  const [settingsResetVersion, setSettingsResetVersion] = useState(0);
  const [pendingSettingsLeave, setPendingSettingsLeave] = useState<(() => void) | null>(null);
  const [lastNonSettingsView, setLastNonSettingsView] = useState<NonSettingsRangeView>(() =>
    exampleName ? "day" : (readHistoryReturnMetadata().returnView ?? "day"),
  );
  const handleSettingsDirtyChange = useCallback((dirty: boolean) => {
    settingsDirtyRef.current = dirty;
  }, []);

  const review = useDayReview({
    liveClient,
    ...(exampleName ? { exampleClient: liveClient } : {}),
    returnView: lastNonSettingsView,
    onGuardLeave: (resume) => {
      if (settingsDirtyRef.current) {
        setPendingSettingsLeave(() => resume);
        return true;
      }
      return false;
    },
    onHistoryRestore: (route, historyMeta) => {
      if (!isToolView(route.rangeView)) {
        setLastNonSettingsView(route.rangeView);
      } else if (historyMeta.returnView !== null) {
        setLastNonSettingsView(historyMeta.returnView);
      }
      if (route.rangeView === "reports" && route.mode === reportReturnContext?.mode && reportReturnContext) {
        setRestoredReportSnapshot({ id: ++restoredReportIdRef.current, snapshot: reportReturnContext.snapshot });
      } else {
        setRestoredReportSnapshot(null);
      }
      setReportReturnContext(null);
      setHorizonReturnContext(null);
      setSelectedInterval(null);
      dayScrollYRef.current = null;
      weekScrollPosRef.current = null;
    },
    ...(initialMode !== undefined ? { initialMode } : {}),
    ...(initialDate !== undefined ? { initialDate } : {}),
    ...(initialDeviceId !== undefined ? { initialDeviceId } : {}),
    ...(initialRangeView !== undefined ? { initialRangeView } : {}),
  });

  const isSettingsView = review.rangeView === "settings";
  const isTool = isToolView(review.rangeView);
  const toolTitle = isSettingsView ? "Settings" : "Organize";
  const isLongRangeView = isLongRangeHorizonView(review.rangeView);
  const isFullWidthView = review.rangeView === "reports" || isLongRangeView || isTool;
  const reportingTimeZone = resolveReportingTimeZone(review);
  const activeTimelineResource = review.rangeView === "week" ? review.weekTimeline : review.timeline;
  const readyReport =
    review.rangeView === "reports" && review.reportSummary?.status === "ready"
      ? review.reportSummary.data
      : null;
  const readyRollup =
    isLongRangeView && review.rollupSummary?.status === "ready"
      ? review.rollupSummary.data
      : null;

  const headingLabel = (() => {
    if (isTool) {
      return toolTitle;
    }
    if (review.rangeView === "reports") {
      if (review.selectedDate === null || reportingTimeZone === null) {
        return "Reports";
      }
      if (review.reportPreset === "week") {
        const weekDates = getLocalWeekDates(review.selectedDate);
        return `Reports · ${formatLocalWeekRangeLabel(weekDates[0], weekDates[6], reportingTimeZone)}`;
      }
      if (review.reportPreset === "day") {
        return `Reports · ${formatLocalDateLabel(review.selectedDate, reportingTimeZone)}`;
      }
      return "Reports · Custom range";
    }
    if (review.rangeView === "custom") {
      if (
        reportingTimeZone !== null &&
        isValidIsoDate(review.customStartDate) &&
        isValidIsoDate(review.customEndDate) &&
        review.customEndDate >= review.customStartDate
      ) {
        return formatLocalCustomRangeLabel(
          review.customStartDate,
          review.customEndDate,
          reportingTimeZone,
        );
      }
      return "Custom range";
    }
    if (review.selectedDate === null || reportingTimeZone === null) {
      if (review.rangeView === "week") return "Week review";
      if (review.rangeView === "month") return "Month review";
      if (review.rangeView === "quarter") return "Quarter review";
      if (review.rangeView === "year") return "Year review";
      return "Day review";
    }
    if (review.rangeView === "month") {
      return formatLocalMonthLabel(review.selectedDate, reportingTimeZone);
    }
    if (review.rangeView === "quarter") {
      return formatLocalQuarterLabel(review.selectedDate);
    }
    if (review.rangeView === "year") {
      return formatLocalYearLabel(review.selectedDate);
    }
    if (review.rangeView === "week") {
      const weekDates = getLocalWeekDates(review.selectedDate);
      return formatLocalWeekRangeLabel(weekDates[0], weekDates[6], reportingTimeZone);
    }
    return formatLocalDateLabel(review.selectedDate, reportingTimeZone);
  })();

  const deviceList = review.devices.status === "ready" ? review.devices.data.devices : [];
  const { preference, dark, update: updateAppearance } = useContext(AppearanceContext);
  const { colorBy } = preference;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const { phone, moreOpen, setMoreOpen } = usePhoneNavigation();
  const toolReturn = useRef<{ location: string; offset: number } | null>(null);
  const filterButtonRef = useRef<HTMLButtonElement>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [hideSummary, setHideSummary] = useState(false);
  const [inspectorHost, setInspectorHost] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (review.rangeView === "week" && selectedInterval && railRef.current) {
      railRef.current.scrollTop = 0;
    }
  }, [selectedInterval, review.rangeView]);

  const isDateNavigationReady =
    review.selectedDate !== null &&
    review.rangeView !== "custom" &&
    !(review.rangeView === "reports" && review.reportPreset === "custom");
  const activeError = resolveActiveError(review);
  const catalogRefreshFailed = activeError !== null ||
    (review.rangeView === "reports" && review.reportSummary?.status === "error") ||
    (isLongRangeView && review.rollupSummary?.status === "error");

  const isLoading = review.organization ? review.organization.status === "loading" :
    !isSettingsView &&
    activeError === null &&
    (review.health.status === "loading" ||
      review.devices.status === "loading" ||
      (review.rangeView === "reports"
        ? review.reportSummary?.status === "loading"
        : isLongRangeView
          ? review.rollupSummary?.status === "loading"
          : activeTimelineResource?.status === "loading"));

  const currentWeekStartDate =
    review.selectedDate !== null ? getLocalWeekDates(review.selectedDate)[0] : null;

  const readyTimeline =
    !isFullWidthView && activeTimelineResource?.status === "ready"
      ? activeTimelineResource.data
      : null;

  const fallbackReadyTimeline =
    readyTimeline ??
    (review.timeline?.status === "ready"
      ? review.timeline.data
      : review.weekTimeline?.status === "ready"
        ? review.weekTimeline.data
        : null);

  const hasLoadedCatalogContext = review.organization ? review.organization.status === "ready" :
    fallbackReadyTimeline !== null || readyReport !== null || readyRollup !== null;
  const catalogProjects = review.catalogProjects;
  const catalogCategories = review.catalogCategories;
  const rulesPanelDeviceId = review.organization ? review.selectedDeviceId :
    review.selectedDeviceId ??
    fallbackReadyTimeline?.device.deviceId ??
    readyReport?.device.deviceId ??
    readyRollup?.device.deviceId ??
    null;

  const slicedWeek = useMemo(() => {
    if (review.rangeView !== "week" || readyTimeline === null || currentWeekStartDate === null) {
      return null;
    }
    return sliceWeeklyEditedTimeline({
      anchorDate: currentWeekStartDate,
      reportingTimeZone: readyTimeline.reportingTimeZone,
      observedSpans: readyTimeline.observed.spans,
      editedSpans: readyTimeline.edited.spans,
    });
  }, [review.rangeView, readyTimeline, currentWeekStartDate]);

  const [dayAnchor,setDayAnchor]=useState<string|null>(null);
  const [workBlockEditorState, setWorkBlockEditorState] = useState<{
    readonly target: WorkBlockEditorTarget;
    readonly scope: string;
    readonly openedAtRevision: number;
    readonly deviceId: string;
    readonly reportingTimeZone: string;
    readonly localDate: string;
    readonly rangeStartIso: string;
    readonly rangeEndIso: string;
    readonly rangeIncomplete: boolean;
    readonly editedSpans: readonly EditedTimelineResponseV1["edited"]["spans"][number][];
    readonly observedSpans: readonly EditedTimelineResponseV1["observed"]["spans"][number][];
    readonly fieldOverrides: readonly NonNullable<
      EditedTimelineResponseV1["edited"]["fieldOverrides"]
    >[number][];
    readonly workBlocks: readonly NonNullable<
      EditedTimelineResponseV1["edited"]["workBlocks"]
    >[number][];
    readonly projects: readonly ProjectV1[];
    readonly categories: readonly CategoryV1[];
  } | null>(null);
  const workBlockTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [scale, setScale] = useState<Partial<Record<TimelineRangeView, boolean>>>({});
  const [initialScale, setInitialScale] = useState<{visit:string;grouped:boolean}|null>(null);
  const foldGapsUnderSeconds = review.reviewSettings.foldGapsUnderSeconds;
  const settingFoldBelowMs = foldGapsUnderSeconds * 1000;
  // Keeps Show gaps for the visit across days, and starts folded again whenever the setting changes.
  const [foldOverride, setFoldOverride] = useState<{
    readonly limit: number;
    readonly show: boolean;
  }>({ limit: foldGapsUnderSeconds, show: false });
  if (foldOverride.limit !== foldGapsUnderSeconds) {
    setFoldOverride({ limit: foldGapsUnderSeconds, show: false });
  }
  const showFoldedGaps =
    foldOverride.limit === foldGapsUnderSeconds && foldOverride.show && foldGapsUnderSeconds > 0;
  const foldBelowMs = showFoldedGaps ? 0 : settingFoldBelowMs;
  const visit = readyTimeline && JSON.stringify([review.mode,review.rangeView,readyTimeline.device.deviceId,readyTimeline.range.start]);
  // Only the first successful read chooses a scale. A save can change the row count substantially.
  if (readyTimeline && visit && initialScale?.visit !== visit) {
    setInitialScale({visit,grouped:preferOverview(readyTimeline[review.viewBasis].spans,review.rangeView === "week")});
  }
  const overview = readyTimeline !== null && (scale[review.rangeView] ?? initialScale?.grouped ?? false);
  // The strip groups sessions exactly as the Sessions list does, including saved Work Blocks in Edited.
  const stripSessionOptions = useMemo(() => readyTimeline === null ? undefined : {
    ...(review.viewBasis === "edited" ? { workBlocks: readyTimeline.edited.workBlocks ?? [] } : {}),
    observedSpans: readyTimeline.observed.spans,
    rangeStartMs: Date.parse(readyTimeline.range.start),
    rangeEndMs: Date.parse(readyTimeline.range.end),
  }, [readyTimeline, review.viewBasis]);
  // The strip, the Intervals checkboxes and Sessions share one selection for a day on one device and basis.
  // It belongs to that scope, so moving to another day, device or basis starts empty without an effect.
  const selectionScope = readyTimeline === null || review.rangeView !== "day"
    ? null
    : `${review.mode}:${review.viewBasis}:${readyTimeline.device.deviceId}:${readyTimeline.range.start}`;
  const [selectionState, setSelectionState] = useState<{ readonly scope: string | null; readonly selection: DaySelection }>(
    { scope: null, selection: EMPTY_DAY_SELECTION },
  );
  const daySelection = selectionScope !== null && selectionState.scope === selectionScope
    ? selectionState.selection : EMPTY_DAY_SELECTION;
  const updateDaySelection = useCallback((update: (current: DaySelection) => DaySelection) => {
    setSelectionState((state) => ({
      scope: selectionScope,
      selection: update(state.scope === selectionScope ? state.selection : EMPTY_DAY_SELECTION),
    }));
  }, [selectionScope]);
  const canSelect = selectionScope !== null && review.viewBasis === "edited";
  const stripSelection = useMemo(
    () => (canSelect ? { keys: daySelection, onChange: (keys: DaySelection) => updateDaySelection(() => keys) } : undefined),
    [canSelect, daySelection, updateDaySelection],
  );
  // Assign in Intervals unmounts the Sessions notice it was pressed in, so focus moves to the batch bar.
  const focusSelectionBar = useRef(false);
  useLayoutEffect(() => {
    if (!focusSelectionBar.current || overview) return;
    focusSelectionBar.current = false;
    panelRef.current
      ?.querySelector<HTMLElement>('[data-testid="intervals-batch-assign-bar"] :is(input, select, button):not(:disabled)')
      ?.focus();
  });
  const showTitles = titlesOpen && review.rangeView === "day" && review.viewBasis === "edited";
  const inspectRequested = useRef(false);
  function changeScale(grouped: boolean) {
    if (review.rangeView === "day") dayScrollYRef.current = null;
    else weekScrollPosRef.current = null;
    if (grouped && review.rangeView === "day" && selectedInterval && readyTimeline) {
      const selected=readyTimeline[review.viewBasis].spans.find(span=>getTimelineSpanSelectionKey(span)===selectedInterval.selectionKey);
      if (selected) setDayAnchor(selected.start);
    }
    setScale(previous => ({ ...previous, [review.rangeView]: grouped }));
  }
  function handleToggleFoldedGaps() {
    dayScrollYRef.current = null;
    if (showFoldedGaps) {
      setFoldOverride({ limit: foldGapsUnderSeconds, show: false });
      if (readyTimeline !== null && settingFoldBelowMs > 0) {
        const currentSpans =
          review.viewBasis === "edited" ? readyTimeline.edited.spans : readyTimeline.observed.spans;
        const foldedKeys = new Set(
          currentSpans
            .filter((span) => isFoldedGap(span, settingFoldBelowMs))
            .map(getTimelineRowKey),
        );
        if (foldedKeys.size > 0) {
          updateDaySelection((current) => {
            let changed = false;
            const next = new Set<string>();
            for (const key of current) {
              if (foldedKeys.has(key)) changed = true;
              else next.add(key);
            }
            return changed ? next : current;
          });
        }
      }
    } else {
      setFoldOverride({ limit: foldGapsUnderSeconds, show: true });
    }
  }
  function inspectMember(next: SelectedIntervalRef) {
    inspectRequested.current = true;
    if (review.rangeView === "week") handleSelectDate(next.localDate);
    handleSelectInterval(next);
    changeScale(false);
  }
  function jumpToInterval(next: SelectedIntervalRef) {
    // Do not restore a previous visit's scroll offset over an explicit ruler jump.
    dayScrollYRef.current = null;
    handleSelectInterval(next);
  }
  function openQueueSession(start: string) {
    dayScrollYRef.current = null;
    setDayAnchor(start);
    setScale((previous) => ({ ...previous, day: true }));
    requestAnimationFrame(() => {
      const chapter = panelRef.current?.querySelector<HTMLButtonElement>('[data-story-end] > button[aria-expanded="true"]');
      chapter?.focus({ preventScroll: true });
      chapter?.scrollIntoView({ block: "center" });
    });
  }
  function landOnBriefSession(start: string) {
    setDayAnchor(null);
    dayScrollYRef.current = null;
    setScale((previous) => ({ ...previous, day: true }));
    requestAnimationFrame(() => {
      const chapters = panelRef.current?.querySelectorAll<HTMLElement>("[data-story-start-ms]");
      const instant = Date.parse(start);
      const target = Array.from(chapters ?? []).find((element) => Number(element.dataset["storyStartMs"]) <= instant
        && Number(element.dataset["storyEndMs"]) > instant);
      const button = target?.querySelector("button");
      button?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "center" });
    });
  }
  useLayoutEffect(() => {
    if (overview || !inspectRequested.current) return;
    inspectRequested.current = false;
    const selected = panelRef.current?.querySelector<HTMLElement>('[data-selected="true"]');
    const target = selected?.querySelector<HTMLButtonElement>("button:enabled") ?? selected?.closest("li");
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:"center",inline:"nearest"});
  }, [overview, selectedInterval]);

  const editorScope = `${review.mode}:${review.selectedDeviceId ?? ""}:${currentWeekStartDate ?? ""}`;
  const workBlockEditorScope = `${review.mode}:${review.viewBasis}:${review.selectedDeviceId ?? ""}:${review.selectedDate ?? ""}:${review.rangeView}`;
  const activeEditorSession =
    editorState !== null && editorState.scope === editorScope ? editorState.session : null;
  const activeWorkBlockEditor =
    review.viewBasis === "edited" &&
    workBlockEditorState !== null &&
    workBlockEditorState.scope === workBlockEditorScope
      ? workBlockEditorState
      : null;

  function closeWorkBlockEditor() {
    setWorkBlockEditorState(null);
    review.clearMutationError();
    const trigger = workBlockTriggerRef.current;
    workBlockTriggerRef.current = null;
    if (trigger !== null && trigger.isConnected) {
      queueMicrotask(() => trigger.focus());
    }
  }

  const reportEdit = useReportEdit(readyReport, review.loadEditorDay, (session, day) => {
    // A catalog refresh must update validation inputs without replacing the draft.
    setEditorState((current) => current ?? {
      session, scope: editorScope, deviceId: day.device.deviceId, zone: day.reportingTimeZone,
      entries: day.edited.entries, projects: day.projects ?? catalogProjects, categories: day.categories ?? catalogCategories,
    });
  });
  const isEditBusy = review.isMutating || review.isRefreshing || reportEdit.loading;
  const { loadEditorDay, replaceRules, undoLatest, rulesRefreshVersion } = review;
  const appliedHere = organizeApplied?.mode === review.mode ? organizeApplied : null;
  // Rebuilt each render so its handlers always see the current panels; nothing keys on its identity.
  const organizeApi: OrganizeApi = {
    loadEditedTimeline: loadEditorDay,
    projects: catalogProjects,
    categories: catalogCategories,
    refreshVersion: rulesRefreshVersion,
    busy: isEditBusy,
    applied: appliedHere,
    names: review.aiData,
    onReviewRule: (request) => {
      leaveToolMenu(true);
      closeEditor({ restoreFocus: false });
      setOrganizationPanelOpen(false);
      setApprovalsPanelOpen(false);
      setRulesPrefill(request);
      setRulesPanelOpen(true);
    },
    onUndo: () => {
      if (appliedHere === null) return;
      const { revision } = appliedHere;
      // The cleanup lives in the action, because Retry after a failure repeats only the action.
      void runDirectAction("Undo rule", async () => {
        const undone = await undoLatest(revision);
        if (undone) setOrganizeApplied(null);
        return undone;
      });
    },
    onAppliedFocused: () => setOrganizeApplied((current) => (current === null ? null : { ...current, focus: false })),
  };
  const titleReview = useTitleReview(review.aiData, readyTimeline?.device.deviceId, review.selectedDate,
    readyTimeline?.revision, showTitles, isEditBusy);

  function handleOpenIntervalFromReport(
    interval: ReportSourceIntervalV1,
    snapshot: ReportUiSnapshot,
  ): void {
    setScale(previous=>({...previous,day:false}));
    setHorizonReturnContext(null);
    setReportReturnContext({
      mode: review.mode,
      returnDate: review.selectedDate,
      preset: review.reportPreset,
      customStartDate: review.reportCustomStartDate,
      customEndDate: review.reportCustomEndDate,
      projectId: review.organizationFilter.projectId,
      categoryId: review.organizationFilter.categoryId,
      basis: review.viewBasis,
      deviceId: review.selectedDeviceId,
      snapshot,
    });
    setSelectedInterval({
      localDate: interval.localDate,
      selectionKey: interval.selectionKey,
      continuationGroupId: interval.selectionKey,
    });
    dayScrollYRef.current = null;
    review.setDate(interval.localDate);
    review.setRangeView("day");
  }

  function handleReturnToReport(): void {
    if (reportReturnContext === null) {
      review.setRangeView("reports");
      return;
    }
    const ctx = reportReturnContext;
    if (ctx.deviceId !== null) {
      review.setDeviceId(ctx.deviceId);
    }
    review.setViewBasis(ctx.basis);
    review.setProjectFilter(ctx.projectId);
    review.setCategoryFilter(ctx.categoryId);
    if (ctx.returnDate !== null) {
      review.setDate(ctx.returnDate);
    }
    if (ctx.preset === "custom") {
      review.setReportCustomDates(ctx.customStartDate, ctx.customEndDate);
    } else {
      review.setReportPreset(ctx.preset);
    }
    restoredReportIdRef.current += 1;
    setRestoredReportSnapshot({
      id: restoredReportIdRef.current,
      snapshot: ctx.snapshot,
    });
    setReportReturnContext(null);
    review.setRangeView("reports");
  }

  function handleDrillDownFromHorizon(
    targetView: "day" | "week" | "month" | "quarter",
    targetDate: string,
  ): void {
    if (isLongRangeHorizonView(review.rangeView)) {
      setReportReturnContext(null);
      setHorizonReturnContext({
        mode: review.mode,
        horizon: review.rangeView,
        label: headingLabel,
        returnDate: review.selectedDate,
        customStartDate: review.customStartDate,
        customEndDate: review.customEndDate,
        projectId: review.organizationFilter.projectId,
        categoryId: review.organizationFilter.categoryId,
        basis: review.viewBasis,
        deviceId: review.selectedDeviceId,
      });
    }
    setSelectedInterval(null);
    if (targetView === "day") {
      dayScrollYRef.current = null;
    } else if (targetView === "week") {
      weekScrollPosRef.current = null;
    }
    review.setDate(targetDate);
    review.setRangeView(targetView);
  }

  function handleReturnToHorizon(): void {
    if (horizonReturnContext === null) {
      return;
    }
    const ctx = horizonReturnContext;
    if (ctx.deviceId !== null && ctx.deviceId !== review.selectedDeviceId) {
      review.setDeviceId(ctx.deviceId);
    }
    review.setViewBasis(ctx.basis);
    review.setProjectFilter(ctx.projectId);
    review.setCategoryFilter(ctx.categoryId);
    if (ctx.returnDate !== null) {
      review.setDate(ctx.returnDate);
    }
    if (ctx.horizon === "custom") {
      review.setCustomDates(ctx.customStartDate, ctx.customEndDate);
    }
    setSelectedInterval(null);
    setHorizonReturnContext(null);
    review.setRangeView(ctx.horizon);
  }

  function guardSettingsLeave(action: () => void): void {
    if (isTool && settingsDirtyRef.current) {
      setPendingSettingsLeave(() => action);
      return;
    }
    action();
  }

  function switchSource(mode: ReviewMode) {
    guardSettingsLeave(() => {
      setReportReturnContext(null);
      setHorizonReturnContext(null);
      setRestoredReportSnapshot(null);
      setDayAnchor(null);
      review.setMode(mode);
    });
  }

  function switchRangeView(nextView: TimelineRangeView): void {
    if (nextView === review.rangeView) {
      return;
    }
    guardSettingsLeave(() => {
      if (!isToolView(review.rangeView)) {
        setLastNonSettingsView(review.rangeView);
      }
      if (review.rangeView === "day") {
        const list = panelRef.current?.querySelector<HTMLElement>(`.${styles.timelineViewport}`);
        if (list && getComputedStyle(list).overflowY === "visible") {
          dayScrollYRef.current = { page: true, top: window.scrollY };
        }
      }
      if (nextView === "reports") {
        setRestoredReportSnapshot(null);
        setReportReturnContext(null);
        setHorizonReturnContext(null);
      } else if (isLongRangeHorizonView(nextView)) {
        setHorizonReturnContext(null);
      }
      // The fixed phone navigation can be activated far below the date controls.
      // Day restores its saved offset when its list mounts.
      if (phone) window.scrollTo(0, 0);
      review.setRangeView(nextView);
    });
  }

  function handleSelectInterval(next: SelectedIntervalRef): void {
    setSelectedInterval((previous) => {
      const changed =
        previous === null ||
        previous.localDate !== next.localDate ||
        previous.selectionKey !== next.selectionKey;
      if (changed) {
        if (review.rangeView === "week") {
          dayScrollYRef.current = null;
        } else {
          weekScrollPosRef.current = null;
        }
      }
      return next;
    });
  }

  function handleSelectDate(isoDate: string): void {
    if (isoDate !== review.selectedDate) {
      dayScrollYRef.current = null;
      const nextWeekStart = getLocalWeekDates(isoDate)[0];
      if (nextWeekStart !== currentWeekStartDate) {
        weekScrollPosRef.current = null;
      }
    }
    review.setDate(isoDate);
  }

  function handleOpenInDay(isoDate: string, selection: SelectedIntervalRef | null): void {
    if (selection) setScale(previous=>({...previous,day:false}));
    if (selection !== null) {
      handleSelectInterval(selection);
    }
    if (isoDate !== review.selectedDate) {
      dayScrollYRef.current = null;
      review.setDate(isoDate);
    }
    review.setRangeView("day");
  }

  function commitGestureMutation(params: {
    readonly target:
      | {
          readonly targetKind: "saved-entry";
          readonly entry: SavedTimelineEntryV1;
          readonly hideNoteUntilRevealed: boolean;
        }
      | {
          readonly targetKind: "captured-active";
          readonly app: string;
          readonly label: string;
          readonly originalStart: string;
          readonly originalEnd: string;
          readonly projectId?: string | null;
          readonly categoryId?: string | null;
          readonly sourceAnchors: readonly SourceAnchorV1[];
        };
    readonly nextStart: string;
    readonly nextEnd: string;
    readonly correctionReason: "moved" | "resized";
    readonly requiresEditorHandoff: boolean;
    readonly overrideDraftTimes?: DraftTimeOverride;
    readonly correctOriginLabel: string;
    readonly actionLabelPrefix: string;
    readonly focusSavedEntryOnSuccess?: "undo";
    readonly onSavedEntrySuccess?: () => void;
    readonly onCapturedSuccess?: () => void;
  }): void {
    if (readyTimeline === null) {
      return;
    }

    const timeOverrides =
      params.overrideDraftTimes !== undefined
        ? { overrideDraftTimes: params.overrideDraftTimes }
        : {
            overrideStartIso: params.nextStart,
            overrideEndIso: params.nextEnd,
          };

    const openHandoffEditor = (preserveMutationError: boolean): void => {
      if (params.target.targetKind === "saved-entry") {
        openEditor(
          {
            mode: "edit",
            entry: params.target.entry,
            ...timeOverrides,
            hideNoteUntilRevealed: params.target.hideNoteUntilRevealed,
          },
          { preserveMutationError },
        );
      } else {
        openEditor(
          {
            mode: "correct",
            originLabel: params.correctOriginLabel,
            initialLabel: params.target.label,
            anchorStart: params.target.originalStart,
            anchorEnd: params.target.originalEnd,
            ...(params.target.projectId !== undefined
              ? { initialProjectId: params.target.projectId }
              : {}),
            ...(params.target.categoryId !== undefined
              ? { initialCategoryId: params.target.categoryId }
              : {}),
            ...timeOverrides,
            sourceAnchors: params.target.sourceAnchors,
          },
          { preserveMutationError },
        );
      }
    };

    if (params.requiresEditorHandoff) {
      openHandoffEditor(false);
      return;
    }

    if (params.target.targetKind === "saved-entry") {
      const savedEntryId = params.target.entry.id;
      void runDirectAction(
        `${params.actionLabelPrefix} entry`,
        () =>
          review.updateEntry(
            savedEntryId,
            {
              start: params.nextStart,
              end: params.nextEnd,
            },
            {
              onEntryConflict: () => {
                openHandoffEditor(true);
              },
            },
          ),
        {
          ...(params.onSavedEntrySuccess !== undefined
            ? { onSuccess: params.onSavedEntrySuccess }
            : {}),
          ...(params.focusSavedEntryOnSuccess !== undefined
            ? { focusTargetOnSuccess: params.focusSavedEntryOnSuccess }
            : {}),
        },
      );
      return;
    }

    const capturedTarget = params.target;
    void runDirectAction(
      `${params.actionLabelPrefix} captured interval`,
      () =>
        review.correctCapturedSpan(
          {
            deviceId: readyTimeline.device.deviceId,
            label: capturedTarget.label,
            anchorStart: capturedTarget.originalStart,
            anchorEnd: capturedTarget.originalEnd,
            start: params.nextStart,
            end: params.nextEnd,
            reason: params.correctionReason,
            ...(capturedTarget.projectId !== undefined && capturedTarget.projectId !== null
              ? { projectId: capturedTarget.projectId }
              : {}),
            ...(capturedTarget.categoryId !== undefined && capturedTarget.categoryId !== null
              ? { categoryId: capturedTarget.categoryId }
              : {}),
            sourceAnchors: [...capturedTarget.sourceAnchors],
          },
          {
            onEntryConflict: () => {
              openHandoffEditor(true);
            },
          },
        ),
      {
        ...(params.onCapturedSuccess !== undefined ? { onSuccess: params.onCapturedSuccess } : {}),
        focusTargetOnSuccess: "undo",
      },
    );
  }

  function handleCommitWeekGesture(
    target: WeekGestureTarget,
    preview: WeeklyGesturePreview,
  ): void {
    if (readyTimeline === null) {
      return;
    }

    const originalStartDate = getZonedDateTimeParts(
      Date.parse(preview.originalStart),
      readyTimeline.reportingTimeZone,
    ).isoDate;
    const movedAcrossDates =
      preview.kind === "move" &&
      (preview.dayOffset !== 0 || preview.targetLocalDate !== originalStartDate);
    const nonexistentDraft =
      preview.dstStatus.kind === "nonexistent"
        ? {
            startDate: preview.dstStatus.localDate,
            startTime: preview.dstStatus.localTime,
            endDate: preview.dstStatus.endLocalDate,
            endTime: preview.dstStatus.endLocalTime,
          }
        : undefined;

    commitGestureMutation({
      target:
        target.targetKind === "saved-entry"
          ? {
              targetKind: "saved-entry",
              entry: target.entry,
              hideNoteUntilRevealed: true,
            }
          : target,
      nextStart: preview.nextStart,
      nextEnd: preview.nextEnd,
      correctionReason: preview.correctionReason,
      requiresEditorHandoff: preview.requiresEditorHandoff,
      ...(nonexistentDraft !== undefined ? { overrideDraftTimes: nonexistentDraft } : {}),
      correctOriginLabel:
        target.targetKind === "captured-active"
          ? `Reschedule captured ${target.label} (${formatLocalDateTimePreview(target.originalStart, readyTimeline.reportingTimeZone, target.originLocalDate)})`
          : "",
      actionLabelPrefix: "Move or resize across dates:",
      focusSavedEntryOnSuccess: "undo",
      onSavedEntrySuccess: () => {
        if (movedAcrossDates && preview.targetLocalDate !== review.selectedDate) {
          handleSelectDate(preview.targetLocalDate);
        }
        if (target.targetKind === "saved-entry") {
          setSelectedInterval({
            localDate: movedAcrossDates ? preview.targetLocalDate : target.originLocalDate,
            selectionKey: `entry:${target.entry.id}`,
            continuationGroupId: `entry:${target.entry.id}`,
          });
        }
      },
      onCapturedSuccess: () => {
        if (movedAcrossDates && preview.targetLocalDate !== review.selectedDate) {
          handleSelectDate(preview.targetLocalDate);
        }
      },
    });
  }

  useEffect(() => {
    const pending = pendingFocusTargetRef.current;
    if (
      pending === null ||
      reportEdit.requested ||
      activeEditorSession !== null ||
      organizationPanelOpen ||
      rulesPanelOpen ||
      approvalsPanelOpen ||
      isEditBusy
    ) {
      return;
    }
    pendingFocusTargetRef.current = null;
    const correctionId = savedCorrectionIdRef.current;
    savedCorrectionIdRef.current = null;

    if (pending === "undo") {
      const undoEl = undoButtonRef.current;
      if (undoEl !== null && !undoEl.disabled) {
        undoEl.focus();
      } else {
        newEntryButtonRef.current?.focus();
      }
      return;
    }

    const isDisabledButton =
      pending instanceof HTMLButtonElement && pending.disabled;
    if (!correctionId && pending.isConnected && !isDisabledButton) {
      restoreEditorFocus(pending);
      return;
    }

    // A save can replace the trigger, and a correction can move away from its
    // original start. Prefer the saved ID when the editor returns one.
    if (pending.dataset["weekEdit"]) {
      const host = hideSummary ? panelRef.current : railRef.current;
      const replacement = host?.querySelector<HTMLButtonElement>("button[data-week-edit]:enabled");
      if (replacement) {
        restoreEditorFocus(replacement);
        return;
      }
    }
    const panel = pending.dataset["editScope"] === "sessions" && review.rangeView === "week" && !hideSummary ? railRef.current : panelRef.current;
    if (pending.dataset["editStart"] && panel) {
      if (restoreIntervalFocus(panel, pending, correctionId)) return;
      // Compare replaces both tables while its second read catches up.
      const loading = panel.querySelector("[data-comparison-loading]");
      if (loading?.parentElement && pending.dataset["editScope"]) {
        const observer = new MutationObserver(() => {
          if (loading.isConnected && loading.hasAttribute("data-comparison-loading")) return;
          observer.disconnect();
          if (document.activeElement === document.body) restoreIntervalFocus(panel, pending, correctionId);
        });
        observer.observe(loading.parentElement, { childList: true });
        return () => observer.disconnect();
      }
    }
    newEntryButtonRef.current?.focus({ preventScroll: true });
  }, [
    reportEdit.requested,
    review.rangeView,
    hideSummary,
    activeEditorSession,
    organizationPanelOpen,
    rulesPanelOpen,
    approvalsPanelOpen,
    isEditBusy,
    readyTimeline?.canUndo,
  ]);

  const displayedPendingProposalCount = review.mode === "live" ? pendingProposalCount : 0;
  const { sessionLost } = review;
  const loadAgentProposalsFn = review.loadAgentProposals;
  const badgeRequestSeqRef = useRef(0);

  // Keep the live Agent approvals badge updated in Live mode once service health is ready,
  // serializing updates by request sequence so older responses never overwrite newer counts.
  useEffect(() => {
    // A lost session only comes back with a reload, so polling would just repeat the same 401.
    if (review.mode !== "live" || review.health.status !== "ready" || sessionLost) {
      return;
    }
    let activeController: AbortController | null = null;
    const refreshBadge = (): void => {
      activeController?.abort();
      const controller = new AbortController();
      activeController = controller;
      const seq = badgeRequestSeqRef.current + 1;
      badgeRequestSeqRef.current = seq;
      void loadAgentProposalsFn(controller.signal)
        .then((res) => {
          if (!controller.signal.aborted && badgeRequestSeqRef.current === seq) {
            setPendingProposalCount(res.pendingCount);
          }
        })
        .catch(() => {
          // Ignore when UI session is not yet established or transport does not expose proposals
        });
    };
    refreshBadge();
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        refreshBadge();
      }
    }, 15_000);
    window.addEventListener("focus", refreshBadge);
    return () => {
      badgeRequestSeqRef.current += 1;
      activeController?.abort();
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshBadge);
    };
  }, [review.mode, review.health.status, review.rulesRefreshVersion, loadAgentProposalsFn, sessionLost]);

  function openEditor(
    session: EntryEditorSession,
    options?: { readonly preserveMutationError?: boolean; readonly trigger?: HTMLButtonElement },
  ): void {
    if (!readyTimeline) return;
    // Pointer activation need not focus the button. Only gestures lack an explicit trigger.
    const active = document.activeElement;
    lastEditorTriggerRef.current = options?.trigger ??
      (active instanceof HTMLElement && active !== document.body ? active : null);
    if (options?.preserveMutationError !== true) {
      review.clearMutationError();
    }
    setFailedDirectAction(null);
    setOrganizationPanelOpen(false);
    setRulesPanelOpen(false);
    setApprovalsPanelOpen(false);
    review.setViewBasis("edited");
    // The form must stay mounted even if the read following a catalog write fails.
    // Keep only its initial inputs, never raw capture evidence, for that recovery UI.
    setEditorState({
      scope: editorScope,
      session,
      deviceId: readyTimeline.device.deviceId,
      zone: readyTimeline.reportingTimeZone,
      entries: readyTimeline.edited.entries,
      projects: catalogProjects,
      categories: catalogCategories,
    });
  }

  function closeEditor(options?: { readonly restoreFocus?: boolean }): void {
    review.clearMutationError();
    setConfirmDiscard(false);
    reportEdit.close();
    setEditorState(null);
    const trigger = lastEditorTriggerRef.current;
    lastEditorTriggerRef.current = null;
    if (options?.restoreFocus !== false) {
      pendingFocusTargetRef.current = trigger;
    }
  }

  function openBlankCreateForm(event: React.MouseEvent<HTMLButtonElement>): void {
    const baseDate = review.selectedDate ?? "2026-03-09";
    openEditor({
      mode: "create",
      originLabel: `New entry on ${baseDate}`,
      initialLabel: "",
      initialNote: "",
      startDate: baseDate,
      startTime: "09:00",
      endDate: baseDate,
      endTime: "09:30",
    }, { trigger: event.currentTarget });
  }

  async function runDirectAction(
    label: string,
    action: () => Promise<boolean>,
    options?: {
      readonly focusTargetOnSuccess?: "undo";
      readonly onSuccess?: () => void;
    },
  ): Promise<void> {
    setFailedDirectAction(null);
    const ok = await action();
    if (!ok) {
      setFailedDirectAction({ label, retry: action });
    } else {
      options?.onSuccess?.();
      if (options?.focusTargetOnSuccess !== undefined) {
        pendingFocusTargetRef.current = options.focusTargetOnSuccess;
      }
    }
  }

  const editHandlers: TimelineCardEditHandlers | undefined =
    readyTimeline !== null && review.viewBasis === "edited"
      ? {
          savedEntries: readyTimeline.edited.entries,
          isMutating: isEditBusy,
          onCreateFromSpan: (trigger, { originLabel, suggestedLabel, startIso, endIso, targetDate }) => {
            if (targetDate !== undefined && targetDate !== review.selectedDate) {
              handleSelectDate(targetDate);
            }
            const startParts = getLocalDateTimeInputParts(startIso, readyTimeline.reportingTimeZone);
            const endParts = getLocalDateTimeInputParts(endIso, readyTimeline.reportingTimeZone);
            openEditor({
              mode: "create",
              originLabel,
              initialLabel: suggestedLabel,
              initialNote: "",
              startDate: startParts.localDate,
              startTime: startParts.localTime,
              endDate: endParts.localDate,
              endTime: endParts.localTime,
              initialStartIso: startIso,
              initialEndIso: endIso,
              initialStartDst: startParts.dstOccurrence,
              initialEndDst: endParts.dstOccurrence,
            }, { trigger });
          },
          onCorrectCaptured: (trigger, {
            originLabel,
            suggestedLabel,
            anchorStart,
            anchorEnd,
            projectId,
            categoryId,
            sourceAnchors,
          }) => {
            openEditor({
              mode: "correct",
              originLabel,
              initialLabel: suggestedLabel,
              anchorStart,
              anchorEnd,
              ...(projectId !== undefined ? { initialProjectId: projectId } : {}),
              ...(categoryId !== undefined ? { initialCategoryId: categoryId } : {}),
              sourceAnchors,
            }, { trigger });
          },
          onHideCaptured: ({ startIso, endIso, sourceAnchors }) => {
            void runDirectAction("Hide captured interval", () =>
              review.hideSpan({
                deviceId: readyTimeline.device.deviceId,
                start: startIso,
                end: endIso,
                sourceAnchors: [...sourceAnchors],
              }),
            );
          },
          onEditEntry: (trigger, entry, options) => {
            openEditor({
              mode: "edit",
              entry,
              ...(options?.hideNoteUntilRevealed !== undefined
                ? { hideNoteUntilRevealed: options.hideNoteUntilRevealed }
                : {}),
            }, { trigger });
          },
          onSplitEntry: (trigger, entry, options) => {
            openEditor({
              mode: "split",
              entry,
              ...(options?.hideNoteUntilRevealed !== undefined
                ? { hideNoteUntilRevealed: options.hideNoteUntilRevealed }
                : {}),
            }, { trigger });
          },
          onMergeEntry: (trigger, entry) => {
            openEditor({ mode: "merge", entry }, { trigger });
          },
          onDeleteEntry: (entryId) => {
            void runDirectAction("Delete entry", async () => {
              const ok = await review.deleteEntry(entryId);
              if (ok) {
                pendingFocusTargetRef.current = "undo";
              }
              return ok;
            });
          },
          onRestoreSpan: (params) => {
            void runDirectAction("Restore interval", () =>
              review.restoreSpan({
                deviceId: readyTimeline.device.deviceId,
                ...(params.hiddenSpanId !== undefined ? { hiddenSpanId: params.hiddenSpanId } : {}),
                ...(params.entryId !== undefined ? { entryId: params.entryId } : {}),
              }),
            );
          },
          onUpdateEntryOrganization: (entryId, fields) => {
            void runDirectAction("Update entry project or category", () =>
              review.updateEntry(entryId, fields),
            );
          },
          onSetSpanFieldOverride: (params) => {
            void runDirectAction("Update captured span assignment", () =>
              review.setSpanFieldOverride({
                deviceId: readyTimeline.device.deviceId,
                start: params.startIso,
                end: params.endIso,
                ...(params.project !== undefined ? { project: params.project } : {}),
                ...(params.category !== undefined ? { category: params.category } : {}),
                sourceAnchors: [...params.sourceAnchors],
              }),
            );
          },
          onBatchAssign: (params) => {
            void runDirectAction("Batch assign intervals", () =>
              review.batchAssign(
                {
                  deviceId: readyTimeline.device.deviceId,
                  ranges: [...params.ranges],
                  entryUpdates: [...(params.entryUpdates ?? [])],
                  ...(params.pinWorkBlock !== undefined
                    ? { pinWorkBlock: params.pinWorkBlock }
                    : {}),
                  ...(params.updateWorkBlock !== undefined
                    ? { updateWorkBlock: params.updateWorkBlock }
                    : {}),
                },
                params.successMessage,
              ),
            );
          },
          onOpenWorkBlockEditor: (trigger, target) => {
            if (review.viewBasis !== "edited" || review.selectedDate === null) return;
            workBlockTriggerRef.current = trigger;
            review.clearMutationError();
            setWorkBlockEditorState({
              target,
              scope: workBlockEditorScope,
              openedAtRevision: readyTimeline.revision,
              deviceId: readyTimeline.device.deviceId,
              reportingTimeZone: readyTimeline.reportingTimeZone,
              localDate: review.selectedDate,
              rangeStartIso: readyTimeline.range.start,
              rangeEndIso: readyTimeline.range.end,
              rangeIncomplete:
                readyTimeline.truncated ||
                readyTimeline.incompleteRanges.length > 0 ||
                (readyTimeline.webIncompleteRanges?.length ?? 0) > 0,
              editedSpans: readyTimeline.edited.spans,
              observedSpans: readyTimeline.observed.spans,
              fieldOverrides: readyTimeline.edited.fieldOverrides ?? [],
              workBlocks: readyTimeline.edited.workBlocks ?? [],
              projects: catalogProjects,
              categories: catalogCategories,
            });
          },
          onUpdateWorkBlock: (blockId, request, successMessage) => {
            void runDirectAction("Update Work Block", () =>
              review.updateWorkBlock(blockId, request, successMessage),
            );
          },
          onRepairCorrections: (correctionIds) => {
            void runDirectAction("Repair legacy corrections", () =>
              review.repairCorrectionsToWorkBlocks({
                deviceId: readyTimeline.device.deviceId,
                correctionIds: [...correctionIds],
              }),
            );
          },
          onCommitGesture: (target, preview) => {
            const movedOutOfDay = preview.crossesMidnightBefore || preview.crossesMidnightAfter;
            commitGestureMutation({
              target:
                target.targetKind === "saved-entry"
                  ? {
                      targetKind: "saved-entry",
                      entry: target.entry,
                      hideNoteUntilRevealed: !target.isExpanded,
                    }
                  : target,
              nextStart: preview.nextStart,
              nextEnd: preview.nextEnd,
              correctionReason: preview.correctionReason,
              requiresEditorHandoff: preview.conflicts.length > 0,
              correctOriginLabel:
                target.targetKind === "captured-active"
                  ? `Resolve conflict for moved ${target.label}`
                  : "",
              actionLabelPrefix: "Move or resize",
              ...(movedOutOfDay ? { focusSavedEntryOnSuccess: "undo" as const } : {}),
            });
          },
        }
      : undefined;

  let editorOrErrorContent = null;
  if (
    rulesPanelOpen &&
    activeEditorSession === null &&
    !organizationPanelOpen &&
    rulesPanelDeviceId !== null &&
    review.selectedDate !== null &&
    reportingTimeZone !== null
  ) {
    editorOrErrorContent = (
      <RulesPanel
        key={review.mode}
        aiData={review.aiData}
        deviceId={rulesPanelDeviceId}
        selectedDate={chooseRulesPreviewDate(review.selectedDate, resolveDatesWithActivity(review, reportingTimeZone))}
        reportingTimeZone={reportingTimeZone}
        projects={catalogProjects}
        categories={catalogCategories}
        isSaving={review.isMutating}
        isMutating={isEditBusy || isLoading || !hasLoadedCatalogContext || catalogRefreshFailed}
        onRetryCatalog={catalogRefreshFailed ? review.refreshTimeline : undefined}
        rulesRefreshVersion={review.rulesRefreshVersion}
        onClose={() => {
          review.clearMutationError();
          setRulesPanelOpen(false);
          setRulesPrefill(null);
          pendingFocusTargetRef.current = rulesButtonRef.current ?? moreRef.current;
        }}
        onLoadRules={review.loadRules}
        onPreviewRules={review.previewRules}
        onApplyRules={replaceRules}
        onInitialDraftApplied={({ ruleName, revision }) => {
          // Go back to Organize, which offers Undo for exactly this revision.
          setOrganizeApplied({ ruleName, revision, focus: true, mode: review.mode });
          review.clearMutationError();
          setRulesPanelOpen(false);
          setRulesPrefill(null);
        }}
        initialDraft={rulesPrefill?.draft}
        initialPreviewDates={rulesPrefill !== null ? { startDate: rulesPrefill.startDate, endDate: rulesPrefill.endDate } : undefined}
      />
    );
  } else if (approvalsPanelOpen) {
    editorOrErrorContent = (
      <AgentApprovalsPanel
        headingRef={approvalHeadingRef}
        key={review.mode}
        mode={review.mode}
        reportingTimeZone={reportingTimeZone ?? "UTC"}
        projects={catalogProjects}
        categories={catalogCategories}
        refreshVersion={review.rulesRefreshVersion}
        isMutating={isEditBusy}
        canUndo={readyTimeline?.canUndo ?? false}
        onClose={() => {
          review.clearMutationError();
          setApprovalsPanelOpen(false);
          pendingFocusTargetRef.current = (queueReturn.current && queueTriggerRef.current) ||
            approvalsButtonRef.current || moreRef.current;
          queueReturn.current = false;
        }}
        onLoadProposals={review.loadAgentProposals}
        onLoadRevisions={review.loadRevisions}
        onApproveProposal={review.approveAgentProposal}
        onRejectProposal={review.rejectAgentProposal}
        onUndoLatest={review.undoLatest}
        onPendingCountChange={setPendingProposalCount}
      />
    );
  } else if (activeError === null && organizationPanelOpen && hasLoadedCatalogContext) {
    editorOrErrorContent = (
      <OrganizationPanel
        projects={catalogProjects}
        categories={catalogCategories}
        isSaving={review.isMutating}
        isMutating={isEditBusy || isLoading}
        mutationError={review.mutationError}
        onClose={() => {
          review.clearMutationError();
          setOrganizationPanelOpen(false);
          pendingFocusTargetRef.current = organizeButtonRef.current ?? moreRef.current;
        }}
        onCreateProject={(request) => review.createOrganization("project", request)}
        onUpdateProject={(projectId, request) => review.updateProject(projectId, request)}
        onCreateCategory={(request) => review.createOrganization("category", request)}
        onUpdateCategory={(categoryId, request) => review.updateCategory(categoryId, request)}
      />
    );
  } else if (activeEditorSession !== null && editorState !== null) {
    function requestClose() {
      if (dirtyDraft.current) setConfirmDiscard(true);
      else closeEditor();
    }
    const editorTimeline = reportEdit.requested ? reportEdit.day : readyTimeline;
    const needsRefresh = (!editorTimeline && !reportEdit.loading) || activeError !== null;
    // During a background read, the ready timeline still predates the catalog write.
    const useDraftCatalog = needsRefresh || review.isRefreshing || reportEdit.loading;
    let editorKey: string;
    if (activeEditorSession.mode === "create") {
      editorKey = `create:${activeEditorSession.startDate}:${activeEditorSession.startTime}:${activeEditorSession.endDate}:${activeEditorSession.endTime}:${activeEditorSession.initialLabel}`;
    } else if (activeEditorSession.mode === "correct") {
      const draftKey = activeEditorSession.overrideDraftTimes
        ? `${activeEditorSession.overrideDraftTimes.startDate}:${activeEditorSession.overrideDraftTimes.startTime}`
        : `${activeEditorSession.overrideStartIso ?? ""}:${activeEditorSession.overrideEndIso ?? ""}`;
      editorKey = `correct:${activeEditorSession.anchorStart}:${activeEditorSession.anchorEnd}:${draftKey}`;
    } else if (activeEditorSession.mode === "edit") {
      const draftKey = activeEditorSession.overrideDraftTimes
        ? `${activeEditorSession.overrideDraftTimes.startDate}:${activeEditorSession.overrideDraftTimes.startTime}`
        : `${activeEditorSession.overrideStartIso ?? ""}:${activeEditorSession.overrideEndIso ?? ""}`;
      editorKey = `edit:${activeEditorSession.entry.id}:${draftKey}`;
    } else {
      editorKey = `${activeEditorSession.mode}:${activeEditorSession.entry.id}`;
    }

    editorOrErrorContent = (
      <WorkspaceDialog label="Entry editor" busy={isEditBusy} onDismiss={requestClose}>
        {confirmDiscard && (
          <DiscardDialog
            message="You’ll lose your unsaved entry changes. New projects and categories will stay in your catalog."
            keep={() => setConfirmDiscard(false)} discard={() => closeEditor()} />
        )}
        <div className={styles.srOnly} role="status">{review.statusAnnouncement?.text}</div>
        {needsRefresh && (
          <div className={styles.refreshAlert} role="alert">
            <strong>{reportEdit.error ?? "We couldn't refresh the timeline. Your draft is here."}</strong>
            <span>Refresh to check the latest entries and assignments before saving.</span>
            <div className={styles.editorActions}>
              <button type="button" className={styles.primaryButton} disabled={isEditBusy}
                onClick={review.refreshTimeline}>Retry refresh</button>
              <button type="button" className={styles.secondaryButton} disabled={isEditBusy}
                onClick={requestClose}>Discard draft</button>
            </div>
          </div>
        )}
        <fieldset className={styles.draftGuard} disabled={needsRefresh}>
          <EntryEditorPanel
            key={editorKey}
            dirtyDraft={dirtyDraft}
            onDismiss={requestClose}
            session={activeEditorSession}
            deviceId={editorState.deviceId}
            reportingTimeZone={editorState.zone}
            savedEntries={editorTimeline?.edited.entries ?? editorState.entries}
            projects={useDraftCatalog ? editorState.projects : catalogProjects}
            categories={useDraftCatalog ? editorState.categories : catalogCategories}
            isMutating={isEditBusy || isLoading}
            mutationError={review.mutationError}
            onSaved={() => closeEditor()}
            onReload={() => review.refreshTimeline()}
            onCreate={(payload) => review.createEntry(payload)}
            onUpdate={(entryId, payload) => review.updateEntry(entryId, payload, {
              onEntrySaved: () => {
                if (overview && review.rangeView === "day" && payload.start) setDayAnchor(payload.start);
              },
            })}
            onCorrect={async (payload) => {
              if (activeEditorSession.mode === "correct" && payload.label === activeEditorSession.initialLabel.trim() &&
                !payload.note && payload.start === payload.anchorStart && payload.end === payload.anchorEnd) {
                const project = payload.projectId !== undefined && payload.projectId !== (activeEditorSession.initialProjectId ?? null);
                const category = payload.categoryId !== undefined && payload.categoryId !== (activeEditorSession.initialCategoryId ?? null);
                if (!project && !category) return true;
                const saved = await review.setSpanFieldOverride({
                  deviceId: payload.deviceId, start: payload.start, end: payload.end,
                  sourceAnchors: [...payload.sourceAnchors],
                  ...(project ? {project:{mode:"manual", value:payload.projectId ?? null}} : {}),
                  ...(category ? {category:{mode:"manual", value:payload.categoryId ?? null}} : {}),
                });
                if (saved && overview && review.rangeView === "day") setDayAnchor(payload.start);
                return saved;
              }
              return review.correctCapturedSpan({
                ...payload,
                sourceAnchors: [...payload.sourceAnchors],
              }, {
                onEntrySaved: (id) => {
                  if (review.rangeView === "reports" || overview) savedCorrectionIdRef.current = id;
                  if (overview && review.rangeView === "day") setDayAnchor(payload.start);
                  if (review.rangeView === "week" && selectedInterval) {
                    const key = `entry:${id}`;
                    setSelectedInterval({localDate: selectedInterval.localDate, selectionKey: key, continuationGroupId: key});
                  }
                },
              });
            }}
            onSplit={(entryId, payload) => review.splitEntry(entryId, payload)}
            onMerge={(payload) => review.mergeEntries(payload)}
          />
        </fieldset>
      </WorkspaceDialog>
    );
  } else if (reportEdit.requested) {
    editorOrErrorContent = (
      <WorkspaceDialog compact label="Open entry" onDismiss={() => closeEditor()}>
        <div className={styles.appearance}>
          {reportEdit.error || !readyReport ? (
            <>
              <p role="alert">{reportEdit.error ?? "Couldn’t load the report."}</p>
              <button type="button" className={styles.primaryButton} disabled={review.isRefreshing}
                onClick={review.refreshTimeline}>Refresh report</button>
            </>
          ) : <p role="status">Loading entry…</p>}
          <button type="button" className={styles.secondaryButton} onClick={() => closeEditor()}>Cancel</button>
        </div>
      </WorkspaceDialog>
    );
  } else if (activeError === null && fallbackReadyTimeline && review.mutationError !== null) {
    editorOrErrorContent = (
      <div className={styles.failedSaveBanner} role="alert" data-testid="edit-error-banner">
        <div className={styles.failedSaveHeader}>
          <DayReviewIcon name="alert" />
          <strong>
            {failedDirectAction !== null
              ? `${failedDirectAction.label} failed`
              : "Edit action failed"}
          </strong>
        </div>
        <p className={styles.failedSaveCopy}>{review.mutationError.message}</p>
        <div className={styles.editorActions}>
          {failedDirectAction !== null && (
            <button
              type="button"
              className={styles.primaryButton}
              disabled={isEditBusy}
              onClick={() => void runDirectAction(failedDirectAction.label, failedDirectAction.retry)}
            >
              Retry action
            </button>
          )}
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              setFailedDirectAction(null);
              review.clearMutationError();
            }}
          >
            Dismiss
          </button>
        </div>
      </div>
    );
  }

  function narrative() {
    const dates = review.rangeView === "week" && review.selectedDate ? getLocalWeekDates(review.selectedDate) : null;
    const startDate = readyRollup?.range.startDate ?? readyReport?.byDay[0]?.localDate ?? dates?.[0];
    const endDate = readyRollup?.range.endDate ?? readyReport?.byDay.at(-1)?.localDate ?? dates?.[6];
    const deviceId = review.selectedDeviceId;
    const source = readyRollup ?? readyReport ?? readyTimeline;
    if (!source || !deviceId || !startDate || !endDate) return null;
    const { categoryId, projectId } = review.organizationFilter;
    const scope = { deviceId, basis: review.viewBasis, period: { startDate, endDate, projectId, categoryId } };
    return <NarrativePanel key={JSON.stringify([scope, source.revision, review.mode])} api={review.aiData} scope={scope} evidence={source}
      demo={review.mode === "demo"} onOpen={(target) => {
        if (target.target === "category") {
          review.setCategoryFilter(target.categoryId);
          // Keep long rollups on their current calendar bounds, including DST days.
          if (readyRollup) return;
          review.setReportCustomDates(startDate, endDate);
          review.setRangeView("reports");
          window.location.hash = "breakdown";
        } else if (isLongRangeHorizonView(review.rangeView)) handleDrillDownFromHorizon(target.target, target.date);
        else { review.setDate(target.date); review.setRangeView(target.target); }
      }} />;
  }

  const [notificationRun, setNotificationRun] = useState<string | null>(linkedRun);
  const clearNotificationRun = useCallback(() => setNotificationRun(null), []);
  useDesktopAlerts(review.mode === "demo" || !!exampleName, review.aiData.autoStatus?.runs, reportingTimeZone, (id) => {
    if (review.mode === "demo" || document.querySelector("dialog[open]")) return;
    guardSettingsLeave(() => {
      setNotificationRun(id);
      switchRangeView("organize");
    });
  });
  const savedViews = review.selectedDeviceId && reportingTimeZone && <SavedViews
    key={`${review.mode}:${review.selectedDeviceId}`} review={review} deviceId={review.selectedDeviceId} zone={reportingTimeZone}
    apply={(value) => guardSettingsLeave(() => {
      review.setProjectFilter(value.projectId);
      review.setCategoryFilter(value.categoryId);
      if (review.rangeView === "organize") switchRangeView(lastNonSettingsView);
    })} />;

  function renderMainContent() {
    if (review.rangeView === "organize") {
      return <div className={styles.organizeHome}>
        <AutopilotTab standalone target={notificationRun} onFocused={clearNotificationRun} zone={reportingTimeZone} catalog={{ today: review.todayDate, projects: catalogProjects, categories: catalogCategories }} starter={review.selectedDeviceId && review.todayDate && reportingTimeZone
          ? { deviceId: review.selectedDeviceId, today: review.todayDate, zone: reportingTimeZone } : undefined} key={`${review.mode}:${settingsResetVersion}`} api={review.aiData}
          date={review.selectedDate} onDirtyChange={handleSettingsDirtyChange} />
        <aside className={styles.organizeLibrary} aria-label="Organization tools">
          <h2>Manual tools</h2>
          <p>Manage projects, categories and rules here, even with Autopilot off.</p>
          <div className={styles.mastheadTools}>{manualTools}{savedViews}</div>
          {review.devices.status === "loading" && <p role="status">Looking for devices…</p>}
          {review.devices.status === "ready" && !rulesPanelDeviceId && <p>Connect a device to preview rules.</p>}
          {review.devices.status === "error" && !activeError && <div role="alert">
            <p>Device discovery failed. Projects and categories are still available.</p>
            <button type="button" className={styles.secondaryButton} onClick={review.retry}>Retry discovery</button>
          </div>}
        </aside>
        {activeError && <ErrorStatePanel error={activeError} onRetry={review.retry} onOpenDemo={undefined} />}
      </div>;
    }
    if (isSettingsView) {
      return (
        <SettingsView
          key={`${review.mode}:${String(settingsResetVersion)}`}
          mode={review.mode}
          loadSettings={review.loadSettings}
          updateSettings={review.updateSettings}
          loadIconCacheStatus={review.loadIconCacheStatus}
          refreshIconCache={review.refreshIconCache}
          clearIconCache={review.clearIconCache}
          loadAiProviders={review.loadAiProviders}
          aiData={review.aiData}
          catalog={{ today: review.todayDate, projects: catalogProjects, categories: catalogCategories }}
          previewDate={review.selectedDate}
          basis={review.viewBasis}
          updateAiProviderSettings={review.updateAiProviderSettings}
          testAiProvider={review.testAiProvider}
          onDirtyChange={handleSettingsDirtyChange}
        />
      );
    }

    if (activeError !== null) {
      return (
        <ErrorStatePanel
          error={activeError}
          onRetry={review.retry}
          onOpenDemo={exampleName ? undefined : () => switchSource("demo")}
        />
      );
    }

    if (review.devices.status === "ready" && review.devices.data.devices.length === 0) {
      return (
        <div className={styles.statePanel} role="status">
          <span className={styles.stateIcon} data-tone="neutral">
            <DayReviewIcon name="monitor" />
          </span>
          <h2>No ActivityWatch watchers found</h2>
          <p className={styles.stateCopy}>
            ActivityWatch is reachable, but no window or idle watcher buckets were discovered yet.
          </p>
          <div className={styles.stateActions}>
            <button type="button" className={styles.primaryButton} onClick={review.retry}>
              Retry discovery
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => switchSource("demo")}
            >
              Open Demo mode
            </button>
          </div>
        </div>
      );
    }

    if (isLongRangeHorizonView(review.rangeView)) {
      return (
        <HorizonRollupFoundation
          narrative={narrative()}
          horizon={review.rangeView}
          rollupResource={review.rollupSummary}
          customStartDate={review.customStartDate}
          customEndDate={review.customEndDate}
          customRangeError={review.customRangeError}
          anchorDate={review.todayDate}
          onChangeCustomDates={review.setCustomDates}
          onRetry={review.refreshTimeline}
          onOpenDay={(localDate) => {
            handleDrillDownFromHorizon("day", localDate);
          }}
          onOpenWeek={(localDate) => {
            handleDrillDownFromHorizon("week", localDate);
          }}
          onOpenMonth={(monthKey) => {
            if (review.rangeView === "custom") {
              handleDrillDownFromHorizon("month", `${monthKey}-01`);
              return;
            }
            setHorizonReturnContext(null);
            review.setDate(`${monthKey}-01`);
            review.setRangeView("month");
          }}
          onOpenQuarter={(quarterKey) => {
            const { year, quarter } = parseIsoQuarterKey(quarterKey);
            const startMonth = String((quarter - 1) * 3 + 1).padStart(2, "0");
            const startDate = `${String(year).padStart(4, "0")}-${startMonth}-01`;
            if (review.rangeView === "custom") {
              handleDrillDownFromHorizon("quarter", startDate);
              return;
            }
            setHorizonReturnContext(null);
            review.setDate(startDate);
            review.setRangeView("quarter");
          }}
          onOpenYear={(yearKey) => {
            setHorizonReturnContext(null);
            review.setDate(`${yearKey}-01-01`);
            review.setRangeView("year");
          }}
          onOpenReportsRange={(startDate, endDate) => {
            setReportReturnContext(null);
            setHorizonReturnContext(null);
            setRestoredReportSnapshot(null);
            review.setReportCustomDates(startDate, endDate);
            review.setRangeView("reports");
          }}
        />
      );
    }

    if (review.rangeView === "reports") {
      return (
        <ReportEditContext.Provider value={readyReport?.basis === "edited" ? {
          busy: isEditBusy,
          open: (interval, trigger) => {
            review.clearMutationError();
            lastEditorTriggerRef.current = trigger;
            reportEdit.open(interval);
          },
        } : null}>
        <ReportsWorkspace
          narrative={narrative()}
          organize={organizeApi}
          key={`${review.mode}:${String(restoredReportSnapshot?.id ?? 0)}`}
          reportResource={review.reportSummary}
          loadReportSummary={review.loadReportSummary}
          rangeError={review.reportRangeError}
          preset={review.reportPreset}
          customStartDate={review.reportCustomStartDate}
          customEndDate={review.reportCustomEndDate}
          initialSnapshot={restoredReportSnapshot?.snapshot ?? null}
          onChangePreset={review.setReportPreset}
          onChangeCustomDates={review.setReportCustomDates}
          onRetry={review.refreshTimeline}
          onOpenIntervalInDayView={handleOpenIntervalFromReport}
        />
        </ReportEditContext.Provider>
      );
    }

    if (isLoading) {
      return (
        <div className={styles.statePanel} role="status" aria-live="polite">
          <span className={styles.stateIcon} data-tone="neutral">
            <DayReviewIcon name="clock" />
          </span>
          <h2>{review.rangeView === "week" ? "Loading week activity…" : "Loading day activity…"}</h2>
          <p className={styles.stateCopy}>
            Reconstructing observed intervals in {reportingTimeZone ?? "reporting timezone"}.
          </p>
        </div>
      );
    }

    if (readyTimeline === null) {
      return null;
    }

    const activeSpans =
      review.viewBasis === "edited" ? readyTimeline.edited.spans : readyTimeline.observed.spans;

    const groupedProps = {
      autoLabels: new Set(review.aiData.autoStatus?.details?.filter((row) => row.owned).map((row) => row.id)),
      ...(review.rangeView === "day" && review.viewBasis === "edited" ? {
        titleReview: showTitles ? titleReview : undefined,
        titleControl: <button type="button" ref={titlesTrigger} className={styles.secondaryButton} aria-controls="title-review"
          aria-expanded={showTitles} onClick={() => { setHideSummary(false); setBriefOpen(false); setTitlesOpen(!titlesOpen); }}>Title my day</button>,
      } : {}),
      spans: activeSpans,
      zone: readyTimeline.reportingTimeZone,
      filter: review.organizationFilter,
      projects: catalogProjects,
      categories: catalogCategories,
      basis: review.viewBasis,
      colorBy,
      handlers: editHandlers,
      onInspect: inspectMember,
      onSwitchToEdited: () => review.setViewBasis("edited"),
      deviceId: readyTimeline.device.deviceId,
      workBlocks: readyTimeline.edited.workBlocks ?? [],
      observedSpans: readyTimeline.observed.spans,
      fieldOverrides: readyTimeline.edited.fieldOverrides ?? [],
      hiddenSpans: readyTimeline.edited.hiddenSpans,
      rangeStartIso: readyTimeline.range.start,
      rangeEndIso: readyTimeline.range.end,
      rangeIncomplete:
        readyTimeline.truncated ||
        readyTimeline.incompleteRanges.length > 0 ||
        (readyTimeline.webIncompleteRanges?.length ?? 0) > 0,
    };
    const groupKey = `${review.mode}:${review.viewBasis}:${readyTimeline.device.deviceId}:${readyTimeline.range.start}`;
    const showEmptyState =
      (readyTimeline.state === "empty" && activeSpans.length === 0) ||
      (readyTimeline.state === "missing-watcher" && activeSpans.length === 0);

    return (
      <>
        {readyTimeline.device.watchers.afk === "missing" && (
          <div className={styles.noticeBanner} role="status">
            <DayReviewIcon name="info" />
            <span>
              Idle watcher missing for this device. Confirmed active total stays 0m; expand Unknown
              cards below to inspect captured window details.
            </span>
          </div>
        )}

        {readyTimeline.state === "missing-watcher" && (
          <div className={styles.noticeBanner} role="status">
            <DayReviewIcon name="info" />
            <span>
              Window watcher missing for this device. Only idle, missing-window, and manual spans
              can be shown.
            </span>
          </div>
        )}

        {readyTimeline.truncated && (
          <div className={styles.noticeBanner} role="status">
            <DayReviewIcon name="alert" />
            <span>
              Partial coverage: {String(readyTimeline.incompleteRanges.length)} upstream read{" "}
              {readyTimeline.incompleteRanges.length === 1 ? "range was" : "ranges were"} incomplete.
              {readyTimeline.incompleteRanges.some((range) => range.watcher === "afk")
                ? " Uncertain idle periods are excluded from confirmed active totals."
                : " Window evidence may be incomplete for the affected range."}
            </span>
          </div>
        )}

        {(readyTimeline.webIncompleteRanges?.length ?? 0) > 0 && (
          <div className={styles.noticeBanner} role="status" data-testid="web-incomplete-notice">
            <DayReviewIcon name="info" />
            <span>
              Partial website attribution: {String(readyTimeline.webIncompleteRanges?.length ?? 0)}{" "}
              optional browser watcher{" "}
              {(readyTimeline.webIncompleteRanges?.length ?? 0) === 1
                ? "range was"
                : "ranges were"}{" "}
              incomplete. Uncovered browser time fell back to the browser app name without changing
              confirmed active totals.
            </span>
          </div>
        )}

        {overview && review.rangeView === "week" && slicedWeek ? (
          <WeekOverview inspectorHost={hideSummary?null:inspectorHost} selectedDate={review.selectedDate} key={groupKey} {...groupedProps} week={slicedWeek} basis={review.viewBasis} today={review.todayDate} onDate={handleSelectDate} scrollRef={weekScrollPosRef} onScrollPosition={pos=>{weekScrollPosRef.current=pos}} />
        ) : overview && review.rangeView === "day" && review.selectedDate && !showEmptyState ? (
          <DaySessions anchor={dayAnchor} onAnchor={setDayAnchor} key={groupKey} {...groupedProps} date={review.selectedDate} scrollRef={dayScrollYRef} onScrollPosition={top=>{dayScrollYRef.current={page:false,top}}}
            selection={daySelection} selectedInterval={selectedInterval} foldBelowMs={foldBelowMs} onAssignSelection={() => { focusSelectionBar.current = true; changeScale(false); }}
            onClearSelection={() => updateDaySelection(() => EMPTY_DAY_SELECTION)} />
        ) : review.rangeView === "week" && slicedWeek !== null && review.selectedDate !== null ? (
          <WeekTimelineGrid
            inspectorHost={hideSummary ? null : inspectorHost}
            deviceId={readyTimeline.device.deviceId}
            slicedWeek={slicedWeek}
            viewBasis={review.viewBasis}
            selectedDate={review.selectedDate}
            selectedInterval={selectedInterval}
            reportingTimeZone={readyTimeline.reportingTimeZone}
            savedEntries={readyTimeline.edited.entries}
            unclippedEditedSpans={readyTimeline.edited.spans}
            projects={catalogProjects}
            categories={catalogCategories}
            organizationFilter={review.organizationFilter}
            missingWindowWatcher={readyTimeline.state === "missing-watcher"}
            savedScrollPositionRef={weekScrollPosRef}
            onScrollPositionChange={(pos) => {
              weekScrollPosRef.current = pos;
            }}
            onSelectDate={handleSelectDate}
            onSelectInterval={handleSelectInterval}
            onOpenInDay={handleOpenInDay}
            onCommitWeekGesture={handleCommitWeekGesture}
            editHandlers={editHandlers}
          />
        ) : showEmptyState ? (
          <div className={styles.statePanel} role="status">
            <span className={styles.stateIcon} data-tone="neutral">
              <DayReviewIcon name={readyTimeline.state === "missing-watcher" ? "info" : "clock"} />
            </span>
            <h2>
              {readyTimeline.state === "missing-watcher"
                ? "Window watcher missing"
                : "No activity recorded"}
            </h2>
            <p className={styles.stateCopy}>
              {readyTimeline.state === "missing-watcher"
                ? `This device does not report a window watcher bucket, and no spans were found for ${headingLabel}.`
                : `No window or idle events were returned for ${headingLabel}. Use the date controls above or add a manual entry for offline work.`}
            </p>
            <div className={styles.stateActions}>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={isEditBusy}
                onClick={openBlankCreateForm}
              >
                Add manual entry
              </button>
            </div>
          </div>
        ) : (
          <TimelineCardList
            key={`${review.mode}:${review.viewBasis}:${readyTimeline.device.deviceId}:${readyTimeline.range.start}`}
            deviceId={readyTimeline.device.deviceId}
            spans={activeSpans}
            workBlocks={readyTimeline.edited.workBlocks ?? []}
            reportingTimeZone={readyTimeline.reportingTimeZone}
            rangeStartIso={readyTimeline.range.start}
            rangeEndIso={readyTimeline.range.end}
            projects={catalogProjects}
            categories={catalogCategories}
            organizationFilter={review.organizationFilter}
            selectedInterval={selectedInterval}
            onSelectInterval={handleSelectInterval}
            focusOnArrival={reportReturnContext !== null}
            savedScrollTopRef={dayScrollYRef}
            onScrollTopChange={(scrollTop) => {
              dayScrollYRef.current = { page: false, top: scrollTop };
            }}
            editHandlers={editHandlers}
            selection={daySelection}
            onSelectionChange={updateDaySelection}
            foldBelowMs={foldBelowMs}
            foldSettingSeconds={foldGapsUnderSeconds}
            showFoldedGaps={showFoldedGaps}
            onToggleFoldedGaps={handleToggleFoldedGaps}
          />
        )}
      </>
    );
  }

  function leaveToolMenu(openingApprovals = false) {
    if (phone && openingApprovals) {
      toolReturn.current = { location: window.location.href, offset: window.scrollY };
    }
    setMoreOpen(false);
  }

  function openApprovals(fromQueue = false) {
    queueReturn.current = fromQueue;
    leaveToolMenu(true);
    closeEditor({ restoreFocus: false });
    setOrganizationPanelOpen(false);
    setRulesPanelOpen(false);
    setApprovalsPanelOpen(true);
    if (fromQueue) requestAnimationFrame(() => {
      approvalHeadingRef.current?.focus({ preventScroll: true });
      approvalHeadingRef.current?.scrollIntoView({ block: "nearest" });
    });
  }

  useLayoutEffect(() => {
    if (phone && approvalsPanelOpen) {
      window.scrollTo(0, 0);
      headingRef.current?.focus({ preventScroll: true });
    } else {
      const origin = toolReturn.current;
      toolReturn.current = null;
      if (phone && origin?.location === window.location.href) window.scrollTo(0, origin.offset);
    }
  }, [phone, approvalsPanelOpen]);

  const devicePicker = (
    <div className={styles.deviceControl}>
      <label className={styles.deviceSelectShell}>
        <span className={styles.selectIconLeft}>
          <DayReviewIcon name="monitor" />
        </span>
        <select
          aria-label="Device"
          value={review.selectedDeviceId ?? ""}
          disabled={deviceList.length === 0}
          onChange={(event) => { setDayAnchor(null); review.setDeviceId(event.target.value); }}
        >
          {deviceList.length === 0 ? (
            <option value="">No devices</option>
          ) : (
            deviceList.map((device) => (
              <option key={device.deviceId} value={device.deviceId}>
                {getDeviceLabel(device, review.mode)}
              </option>
            ))
          )}
        </select>
        <span className={styles.selectIconRight}>
          <DayReviewIcon name="down" />
        </span>
      </label>
    </div>
  );
  const manualTools = (
    <>
      <button
        ref={organizeButtonRef}
        type="button"
        className={styles.toolButton}
        aria-label="Projects &amp; categories" title="Projects &amp; categories"
        aria-expanded={organizationPanelOpen}
        disabled={!hasLoadedCatalogContext || isEditBusy}
        onClick={() => {
          leaveToolMenu();
          if (organizationPanelOpen) {
            review.clearMutationError();
            setOrganizationPanelOpen(false);
          } else {
            closeEditor({ restoreFocus: false });
            setRulesPanelOpen(false);
            setApprovalsPanelOpen(false);
            setOrganizationPanelOpen(true);
          }
        }}
      >
        <DayReviewIcon name="folder" /><span>Projects &amp; categories</span>
      </button>

      <button
        ref={rulesButtonRef}
        type="button"
        className={styles.toolButton}
        aria-label="Rules" title="Rules"
        aria-expanded={rulesPanelOpen}
        disabled={
          isEditBusy ||
          (!rulesPanelOpen &&
            (!hasLoadedCatalogContext ||
              rulesPanelDeviceId === null ||
              review.selectedDate === null ||
              reportingTimeZone === null))
        }
        onClick={() => {
          leaveToolMenu();
          if (rulesPanelOpen) {
            review.clearMutationError();
            setRulesPanelOpen(false);
          } else {
            closeEditor({ restoreFocus: false });
            setOrganizationPanelOpen(false);
            setApprovalsPanelOpen(false);
            setRulesPanelOpen(true);
          }
        }}
      >
        <DayReviewIcon name="rules" /><span>Rules</span>
      </button>
    </>
  );
  const workspaceTools = (
    <div className={styles.mastheadTools}>
      {review.rangeView !== "organize" && manualTools}
      <button
        ref={approvalsButtonRef}
        type="button"
        className={styles.toolButton} title="Agent approvals"
        aria-expanded={approvalsPanelOpen}
        aria-label={
          displayedPendingProposalCount > 0
            ? `Agent approvals (${String(displayedPendingProposalCount)} pending)`
            : "Agent approvals"
        }
        disabled={isEditBusy}
        onClick={() => {
          if (approvalsPanelOpen) {
            leaveToolMenu();
            review.clearMutationError();
            setApprovalsPanelOpen(false);
          } else {
            openApprovals();
          }
        }}
      >
        <DayReviewIcon name="approvals" /><span>Agent approvals</span>
        {displayedPendingProposalCount > 0 && (
          <span
            className={approvalsStyles.pendingBadge}
            aria-hidden="true"
            data-testid="agent-approvals-badge"
          >
            {String(displayedPendingProposalCount)}
          </span>
        )}
      </button>
      <button
        ref={settingsButtonRef}
        type="button"
        className={styles.toolButton}
        aria-label="Settings"
        title="Settings"
        aria-current={isSettingsView ? "page" : undefined}
        disabled={isEditBusy}
        onClick={() => {
          leaveToolMenu();
          closeEditor({ restoreFocus: false });
          setOrganizationPanelOpen(false);
          setRulesPanelOpen(false);
          setApprovalsPanelOpen(false);
          switchRangeView("settings");
        }}
      >
        <DayReviewIcon name="settings" /><span>Settings</span>
      </button>
    </div>
  );
  const homePath = review.mode === "demo" ? "/demo" : "/";
  const phoneDay = phone && review.rangeView === "day";
  const canShowBrief = review.rangeView === "day" && review.viewBasis === "edited" && !!review.selectedDate && !!readyTimeline;
  const dayActive = phoneDay && readyTimeline ? formatDurationMs(readyTimeline[review.viewBasis].totals.activeMs) : null;
  const filtered = hasActiveOrganizationFilter(review.organizationFilter);
  const showFilters = !phoneDay || filtersOpen;
  const shortDate = phoneDay && review.selectedDate && reportingTimeZone
    ? formatShortLocalDateLabel(review.selectedDate, reportingTimeZone) : headingLabel;

  const createForPicker: CreateOrganization = async (kind, request) => {
    let created: Awaited<ReturnType<CreateOrganization>> | undefined;
    await review.createOrganization(kind, request, {
      onFailure: (error) => {
        created = { error: error.message, saved: false, conflict: error.code === "revision-conflict" };
      },
      onCreated: ({ project, category, revision }) => {
        const item = kind === "project" ? project : category;
        if (!item) return;
        created = { item, revision };
        // Keep the editor's fallback catalog usable even if the next read fails.
        if (activeEditorSession && editorState) {
          setEditorState({ ...editorState,
            projects: project ? [...catalogProjects, project] : catalogProjects,
            categories: category ? [...catalogCategories, category] : catalogCategories,
          });
        }
      },
    });
    return created ?? { error: `Saved. Select the ${kind} from the refreshed list.`, saved: true };
  };

  const watcherAccess = useMemo(() => ({
    deviceId: review.selectedDeviceId, mode: review.mode, load: review.loadWatcherEvidence,
  }), [review.selectedDeviceId, review.mode, review.loadWatcherEvidence]);
  const iconsContextValue = useMemo(
    () => ({
      mode: review.mode,
      settings: review.iconSettings,
      cacheVersion: review.iconCacheVersion,
      loaded: review.iconSettingsLoaded,
    }),
    [review.iconCacheVersion, review.iconSettings, review.iconSettingsLoaded, review.mode],
  );

  return (
    <WatcherAccess.Provider value={sessionLost ? null : watcherAccess}>
    <IconsProvider value={iconsContextValue}>
    <OrganizationCreation.Provider value={createForPicker}>
    <div className={styles.page} data-approvals={approvalsPanelOpen}>
      <header className={styles.masthead}>
        <div className={styles.container}>
          <a
            href={exampleName ? "/design/controls" : homePath}
            className={styles.brand}
            onClick={(event) => {
              if (
                exampleName ||
                !isTool ||
                !settingsDirtyRef.current ||
                event.metaKey ||
                event.ctrlKey ||
                event.shiftKey ||
                event.altKey ||
                event.button !== 0
              ) {
                return;
              }
              event.preventDefault();
              guardSettingsLeave(() => {
                review.setRangeView("day");
              });
            }}
          >
            <img src={dark ? "/assets/daysplice-dark.svg" : "/assets/daysplice.svg"} alt="" />
            Daysplice
          </a>
          <CalendarNavigation phone={phone} current={review.rangeView} onRange={switchRangeView}
            moreRef={moreRef} open={moreOpen} onOpen={setMoreOpen} tools={workspaceTools}
            device={devicePicker} pending={displayedPendingProposalCount} returnView={lastNonSettingsView} />
          <div className={styles.sourceTools}>
            {exampleName ? (
              <a className={styles.designLink} data-testid="demo-badge" href="/design/controls">
                Gallery · {exampleName}
              </a>
            ) : review.mode === "demo" && (
              <>
                <span className={styles.demoPill} data-testid="demo-badge">Demo data</span>
                <button type="button" className={styles.toolButton}
                  onClick={() => {
                    switchSource("live");
                    headingRef.current?.focus();
                  }}>Exit demo</button>
              </>
            )}
            <AppearanceControl />
          </div>
          {review.aiData.autoStatus?.settings.state === "active" && <button type="button" className={styles.toolButton}
            onClick={() => void review.aiData.autopilot({ action: "pause" }).catch(() => window.alert("Could not pause. Check Autopilot in Organize."))}>
            Autopilot · {review.aiData.autoStatus.runs[0]?.status ?? "ready"} · Pause</button>}
        </div>
      </header>
      <main className={styles.container}>
        {sessionLost && (
          <SessionRestartNotice hasUnsavedChanges={() => dirtyDraft.current || settingsDirtyRef.current} />
        )}
        {pendingSettingsLeave !== null && (
          <DiscardDialog
            message="Your unsaved settings changes will be lost. Saved preferences will stay in place."
            keep={() => setPendingSettingsLeave(null)}
            discard={() => {
              const nextAction = pendingSettingsLeave;
              settingsDirtyRef.current = false;
              setSettingsResetVersion((current) => current + 1);
              setPendingSettingsLeave(null);
              nextAction();
            }}
          />
        )}
        {isTool ? (
          <div className={styles.toolbar}>
            <div className={styles.dateControls}>
              <h1 ref={headingRef} tabIndex={-1} className={styles.pageTitle}>
                {toolTitle}
              </h1>
            </div>
            <div className={styles.toolbarRight}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => switchRangeView(lastNonSettingsView)}
              >
                ← Back to {lastNonSettingsView === "reports" ? "reports" : "review"}
              </button>
            </div>
          </div>
        ) : (
        <div className={styles.toolbar}>
          <div className={styles.dateControls}>
            <div className={styles.dateHeading}>
              <h1 ref={headingRef} tabIndex={-1} className={styles.pageTitle} aria-label={headingLabel}>{shortDate}</h1>
              <label className={styles.datePicker} title="Select date">
                <DayReviewIcon name="down" />
                <input
                  type="date"
                  className={styles.dateInput}
                  aria-label="Select date"
                  value={review.selectedDate ?? ""}
                  disabled={!isDateNavigationReady}
                  onChange={(event) => handleSelectDate(event.target.value)}
                />
              </label>
            </div>
            <div className={styles.stepButtons}>
              <button
                type="button"
                aria-label={
                  review.rangeView === "month"
                    ? "Previous month"
                    : review.rangeView === "quarter"
                      ? "Previous quarter"
                      : review.rangeView === "year"
                        ? "Previous year"
                        : review.rangeView === "week" ||
                            (review.rangeView === "reports" && review.reportPreset === "week")
                          ? "Previous week"
                          : "Previous day"
                }
                disabled={!isDateNavigationReady}
                onClick={() => {
                  dayScrollYRef.current = null;
                  weekScrollPosRef.current = null;
                  if (review.rangeView === "month") {
                    review.goToPreviousMonth();
                  } else if (review.rangeView === "quarter") {
                    review.goToPreviousQuarter();
                  } else if (review.rangeView === "year") {
                    review.goToPreviousYear();
                  } else if (
                    review.rangeView === "week" ||
                    (review.rangeView === "reports" && review.reportPreset === "week")
                  ) {
                    review.goToPreviousWeek();
                  } else {
                    review.goToPreviousDay();
                  }
                }}
              >
                <DayReviewIcon name="left" />
              </button>
              <button
                type="button"
                className={styles.todayButton}
                disabled={
                  !isDateNavigationReady ||
                  review.todayDate === null ||
                  (review.rangeView === "month"
                    ? getMonthKeyForDate(review.selectedDate ?? review.todayDate) ===
                      getMonthKeyForDate(review.todayDate)
                    : review.rangeView === "quarter"
                      ? getQuarterKeyForDate(review.selectedDate ?? review.todayDate) ===
                        getQuarterKeyForDate(review.todayDate)
                      : review.rangeView === "year"
                        ? getYearKeyForDate(review.selectedDate ?? review.todayDate) ===
                          getYearKeyForDate(review.todayDate)
                        : review.selectedDate === review.todayDate)
                }
                onClick={() => {
                  dayScrollYRef.current = null;
                  weekScrollPosRef.current = null;
                  review.goToToday();
                }}
              >
                {review.mode === "demo" ? "Demo day 1" : "Today"}
              </button>
              <button
                type="button"
                aria-label={
                  review.rangeView === "month"
                    ? "Next month"
                    : review.rangeView === "quarter"
                      ? "Next quarter"
                      : review.rangeView === "year"
                        ? "Next year"
                        : review.rangeView === "week" ||
                            (review.rangeView === "reports" && review.reportPreset === "week")
                          ? "Next week"
                          : "Next day"
                }
                disabled={!isDateNavigationReady}
                onClick={() => {
                  dayScrollYRef.current = null;
                  weekScrollPosRef.current = null;
                  if (review.rangeView === "month") {
                    review.goToNextMonth();
                  } else if (review.rangeView === "quarter") {
                    review.goToNextQuarter();
                  } else if (review.rangeView === "year") {
                    review.goToNextYear();
                  } else if (
                    review.rangeView === "week" ||
                    (review.rangeView === "reports" && review.reportPreset === "week")
                  ) {
                    review.goToNextWeek();
                  } else {
                    review.goToNextDay();
                  }
                }}
              >
                <DayReviewIcon name="right" />
              </button>
            </div>
          </div>
          {!phone && <RangePicker current={review.rangeView} onRange={switchRangeView} />}
          <div className={styles.toolbarRight}>
            {!phone && devicePicker}
            {!isFullWidthView && (
              <>
                <button
                  ref={undoButtonRef}
                  type="button"
                  className={styles.toolButton} title="Undo last edit"
                  aria-label="Undo last edit"
                  disabled={readyTimeline === null || !readyTimeline.canUndo || isEditBusy}
                  onClick={() => void runDirectAction("Undo last edit", () => review.undoLatest())}
                >
                  <DayReviewIcon name="undo" /><span>Undo</span>
                </button>
                <button
                  ref={newEntryButtonRef}
                  type="button"
                  className={styles.primaryButton}
                  aria-label="New entry"
                  disabled={readyTimeline === null || isEditBusy}
                  onClick={openBlankCreateForm}
                >
                  <DayReviewIcon name="plus" /><span>New entry</span>
                </button>
              </>
            )}
          </div>
        </div>
        )}

        <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
          {review.statusAnnouncement !== null ? (
            <span key={review.statusAnnouncement.id}>{review.statusAnnouncement.text}</span>
          ) : null}
        </div>

        {editorOrErrorContent}
        <div
          className={styles.workspace}
          data-range-view={review.rangeView}
          data-layout={isFullWidthView ? "full-width" : "timeline"}
          data-focus={hideSummary}
        >
          <section
            ref={panelRef}
            className={styles.timelinePanel}
            data-color-by={colorBy}
            aria-label={
              isTool
                ? `Daysplice ${toolTitle.toLowerCase()}`
                : review.rangeView === "reports"
                  ? review.viewBasis === "edited"
                    ? "Edited activity reports"
                    : "Observed activity reports"
                  : isLongRangeView
                    ? review.viewBasis === "edited"
                      ? `Edited ${review.rangeView} rollup`
                      : `Observed ${review.rangeView} rollup`
                    : review.rangeView === "week"
                      ? review.viewBasis === "edited"
                        ? "Edited week activity"
                        : "Observed week activity"
                      : review.viewBasis === "edited"
                        ? "Edited day activity"
                        : "Observed day activity"
            }
          >
            {!isFullWidthView && reportReturnContext !== null && (
              <div
                className={reportStyles.backToReportBanner}
                role="region"
                aria-label="Return to report"
                data-testid="back-to-report-banner"
              >
                <div>
                  <strong>Inspecting interval from report</strong>
                  {reportReturnContext.snapshot.drilldown !== null && (
                    <p className={reportStyles.metaText}>
                      Slice: {reportReturnContext.snapshot.drilldown.label} · Filters and report
                      range will be restored on return.
                    </p>
                  )}
                </div>
                <div className={reportStyles.controlsGroup}>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    onClick={handleReturnToReport}
                  >
                    ← Back to report
                  </button>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    onClick={() => setReportReturnContext(null)}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {!isTool &&
              reportReturnContext === null &&
              horizonReturnContext !== null &&
              horizonReturnContext.mode === review.mode &&
              review.rangeView !== horizonReturnContext.horizon &&
              review.rangeView !== "reports" && (
                <div
                  className={reportStyles.backToReportBanner}
                  role="region"
                  aria-label={`Return to ${horizonReturnContext.label}`}
                  data-testid="back-to-horizon-banner"
                >
                  <div>
                    <strong>Drilled down from {horizonReturnContext.label}</strong>
                    <p className={reportStyles.metaText}>
                      Filters and{" "}
                      {horizonReturnContext.basis === "edited" ? "Edited" : "Observed"} basis will
                      be restored on return.
                    </p>
                  </div>
                  <div className={reportStyles.controlsGroup}>
                    <button
                      type="button"
                      className={styles.primaryButton}
                      onClick={handleReturnToHorizon}
                    >
                      ← Back to {horizonReturnContext.label}
                    </button>
                    <button
                      type="button"
                      className={styles.secondaryButton}
                      onClick={() => setHorizonReturnContext(null)}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}

            {!isTool && (
            <div className={styles.panelHeader}>
              <div className={styles.viewControls}>
                {dayActive !== null && <h2 className={styles.srOnly}>Timeline</h2>}
                {dayActive !== null ? (
                  <button type="button" className={styles.phoneTotal}
                    aria-label={`${review.viewBasis === "edited" ? "Edited" : "Observed"} active time, ${dayActive}. Go to summary`}
                    onClick={() => document.getElementById(`${review.viewBasis}-totals-heading`)?.focus()}>
                    {dayActive} <DayReviewIcon name="down" />
                  </button>
                ) : <h2>
                  {review.rangeView === "reports"
                    ? "Reports"
                    : review.rangeView === "month"
                      ? "Month rollup"
                      : review.rangeView === "quarter"
                        ? "Quarter rollup"
                        : review.rangeView === "year"
                          ? "Year rollup"
                          : review.rangeView === "custom"
                            ? "Custom rollup"
                            : "Timeline"}
                </h2>}
                <div className={styles.modeSwitch} role="group" aria-label="Timeline view">
                  <button
                    type="button"
                    aria-pressed={review.viewBasis === "edited"}
                    onClick={() => review.setViewBasis("edited")}
                  >
                    Edited
                  </button>
                  <button
                    type="button"
                    aria-pressed={review.viewBasis === "observed"}
                    onClick={() => {
                      closeEditor({ restoreFocus: false });
                      setWorkBlockEditorState(null);
                      review.setViewBasis("observed");
                    }}
                  >
                    Observed
                  </button>
                </div>
              </div>
              {readyTimeline && <div className={styles.modeSwitch} role="group" aria-label="Timeline detail">
                <button type="button" aria-pressed={overview} onClick={()=>changeScale(true)}>{review.rangeView==="week"?"Overview":"Sessions"}</button>
                <button type="button" aria-pressed={!overview} onClick={()=>changeScale(false)}>Intervals</button>
              </div>}
              {readyTimeline && review.selectedDate && (
                <TimeInspector key={`${visit}:${review.selectedDate}:${review.viewBasis}:${readyTimeline.revision}`}
                  timeline={readyTimeline} week={slicedWeek} date={review.selectedDate}
                  basis={review.viewBasis} filter={review.organizationFilter}
                  pending={displayedPendingProposalCount} onApprovals={() => openApprovals(true)}
                  autopilot={(review.aiData.autoStatus?.runs ?? []).filter((r) => r.deviceId === readyTimeline.device.deviceId &&
                    (r.status === "quarantined" || (r.status === "applied" && r.rejected))).map((r) => ({ source: "autopilot" as const, date: r.date, rejected: r.rejected }))}
                  onAutopilot={() => switchRangeView("organize")}
                  onAssign={review.viewBasis === "edited" ? (submission) => review.batchAssign({
                    deviceId: readyTimeline.device.deviceId, ranges: [...submission.ranges], entryUpdates: [],
                  }, submission.successMessage) : undefined}
                  triggerRef={queueTriggerRef}
                  onSession={openQueueSession} busy={isEditBusy}
                  selected={selectedInterval} onReveal={inspectMember} />
              )}
              {phoneDay && readyTimeline && (
                <button type="button" ref={filterButtonRef} className={styles.toolButton} aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen(!filtersOpen)}>
                  Filters{filtered && " (active)"}
                </button>
              )}
              {!isFullWidthView && showFilters && (
                <label className={styles.colorControl}>
                  Color by
                  <select value={colorBy} onChange={(event) => updateAppearance({
                    ...preference, colorBy: event.target.value === "category" ? "category" : "tool",
                  })}>
                    <option value="category">Category</option>
                    <option value="tool">Tool</option>
                  </select>
                </label>
              )}
              {!isFullWidthView && (
                <details className={styles.help}>
                  <summary><DayReviewIcon name="info" />How to review</summary>
                  <div>
                    <p>Observed is the original capture. Edited includes your changes. Window titles and notes stay hidden until expanded.</p>
                    {review.rangeView === "day" && <p>Pick a time on the strip to jump there. Colors follow your Color by selection. Thin lines show gaps. Sessions keep breaks separate.</p>}
                    {review.viewBasis === "edited" && (
                      <p>In Intervals, drag a block to move it or pull either edge to resize. With the keyboard, use Alt + arrows to move, Alt + [ or ] to adjust the start and Alt + minus or equals for the end. Enter applies, Escape cancels.</p>
                    )}
                  </div>
                </details>
              )}
              {!isFullWidthView && (
                <button type="button" aria-pressed={hideSummary} aria-label="Full width timeline"
                  title={hideSummary ? "Show summary" : "Full width timeline"}
                  className={styles.focusButton} onClick={() => setHideSummary(!hideSummary)}>
                  <DayReviewIcon name={hideSummary ? "restore" : "expand"} />
                </button>
              )}
              <span className={styles.panelZone}>
                <DayReviewIcon name="clock" />{reportingTimeZone ?? "Local time"}
              </span>
            </div>
            )}
            {review.rangeView === "day" && readyTimeline !== null && (
              <DayMap grouped={overview}
                foldBelowMs={foldBelowMs}
                selectedKey={selectedInterval?.selectionKey}
                onJump={jumpToInterval}
                spans={review.viewBasis === "edited" ? readyTimeline.edited.spans : readyTimeline.observed.spans}
                zone={readyTimeline.reportingTimeZone}
                filter={review.organizationFilter}
                panel={panelRef}
                colorBy={colorBy}
                categories={catalogCategories}
                projects={catalogProjects}
                sessionOptions={stripSessionOptions}
                selection={stripSelection}
              />
            )}
            {!isTool && (showFilters || filtered) && (readyTimeline !== null || readyReport !== null || readyRollup !== null) && (
              <OrganizationFilterBar
                savedViews={savedViews}
                collapsed={!showFilters}
                projects={catalogProjects}
                categories={catalogCategories}
                filter={review.organizationFilter}
                matchingDurationMs={
                  readyReport !== null
                    ? readyReport.totals.filteredActiveMs
                    : readyRollup !== null
                      ? readyRollup.totals.filteredActiveMs
                      : readyTimeline !== null
                        ? computeFilteredActiveDurationMs(
                            review.viewBasis === "edited"
                              ? readyTimeline.edited.spans
                              : readyTimeline.observed.spans,
                            review.organizationFilter,
                          )
                        : 0
                }
                onChangeProjectFilter={review.setProjectFilter}
                onChangeCategoryFilter={review.setCategoryFilter}
                onClearFilters={() => {
                  review.clearOrganizationFilters();
                  filterButtonRef.current?.focus();
                }}
              />
            )}

            {renderMainContent()}
          </section>

          {!isFullWidthView && (
            <div ref={railRef} className={styles.rail}>
              <div ref={setInspectorHost} className={styles.inspectorHost} />
              {review.rangeView === "week" && narrative()}
              {showTitles && readyTimeline && <TitlePanel review={titleReview} zone={readyTimeline.reportingTimeZone}
                settings={() => switchRangeView("settings")} close={() => {
                  setTitlesOpen(false);
                  requestAnimationFrame(() => titlesTrigger.current?.focus());
                }} />}
              {briefOpen && canShowBrief && readyTimeline && review.selectedDate && <BriefPanel
                key={visit} timeline={readyTimeline} api={review.aiData} demo={review.mode === "demo"}
                deviceId={readyTimeline.device.deviceId} date={review.selectedDate} onCitation={landOnBriefSession}
                onSettings={() => switchRangeView("settings")}
                onClose={() => { setBriefOpen(false); requestAnimationFrame(() => briefTrigger.current?.focus()); }} />}
              <DaySummarySidebar
                briefControl={canShowBrief && <button type="button" ref={briefTrigger} className={styles.secondaryButton}
                  aria-expanded={briefOpen} onClick={() => { setTitlesOpen(false); setBriefOpen(!briefOpen); }}>
                  <DayReviewIcon name="notebook" />{briefOpen ? "Close daily brief" : "Daily brief & standup"}
                </button>}
                mode={review.mode}
                rangeView={review.rangeView === "week" ? "week" : "day"}
                viewBasis={review.viewBasis}
                selectedDate={review.selectedDate}
                reportingTimeZone={reportingTimeZone}
                health={review.health}
                timeline={activeTimelineResource}
                slicedWeek={slicedWeek}
                categories={catalogCategories}
                organizationFilter={review.organizationFilter}
                onSelectCategoryFilter={review.setCategoryFilter}
                onRefresh={review.refreshTimeline}
              />
            </div>
          )}
        </div>
      </main>
      {activeWorkBlockEditor !== null &&
        review.viewBasis === "edited" && (() => {
          const wbTarget = activeWorkBlockEditor.target;
          const wbWorkBlocks =
            readyTimeline !== null
              ? (readyTimeline.edited.workBlocks ?? [])
              : activeWorkBlockEditor.workBlocks;
          const wbLiveBlock =
            wbTarget.mode === "edit" && readyTimeline !== null
              ? (wbWorkBlocks.find((b) => b.id === wbTarget.block.id) ?? null)
              : undefined;
          const wbRefreshError =
            activeTimelineResource?.status === "error"
              ? activeTimelineResource.error.message
              : null;
          return (
            <WorkBlockEditor
              key={
                wbTarget.mode === "edit"
                  ? `edit:${wbTarget.block.id}:${wbTarget.block.updatedAt}:${String(activeWorkBlockEditor.openedAtRevision)}`
                  : `create:${wbTarget.startIso}:${wbTarget.endIso}:${String(activeWorkBlockEditor.openedAtRevision)}`
              }
              target={wbTarget}
              deviceId={readyTimeline?.device.deviceId ?? activeWorkBlockEditor.deviceId}
              reportingTimeZone={
                readyTimeline?.reportingTimeZone ?? activeWorkBlockEditor.reportingTimeZone
              }
              localDate={review.selectedDate ?? activeWorkBlockEditor.localDate}
              rangeStartIso={readyTimeline?.range.start ?? activeWorkBlockEditor.rangeStartIso}
              rangeEndIso={readyTimeline?.range.end ?? activeWorkBlockEditor.rangeEndIso}
              rangeIncomplete={
                readyTimeline !== null
                  ? readyTimeline.truncated ||
                    readyTimeline.incompleteRanges.length > 0 ||
                    (readyTimeline.webIncompleteRanges?.length ?? 0) > 0
                  : activeWorkBlockEditor.rangeIncomplete
              }
              openedAtRevision={activeWorkBlockEditor.openedAtRevision}
              {...(wbLiveBlock !== undefined ? { liveBlock: wbLiveBlock } : {})}
              projects={readyTimeline !== null ? catalogProjects : activeWorkBlockEditor.projects}
              categories={
                readyTimeline !== null ? catalogCategories : activeWorkBlockEditor.categories
              }
              editedSpans={readyTimeline?.edited.spans ?? activeWorkBlockEditor.editedSpans}
              observedSpans={readyTimeline?.observed.spans ?? activeWorkBlockEditor.observedSpans}
              fieldOverrides={
                readyTimeline !== null
                  ? (readyTimeline.edited.fieldOverrides ?? [])
                  : activeWorkBlockEditor.fieldOverrides
              }
              allDeviceWorkBlocks={wbWorkBlocks}
              isMutating={isEditBusy || activeTimelineResource?.status === "loading"}
              mutationError={review.mutationError}
              refreshError={wbRefreshError}
              onRetryRefresh={review.refreshTimeline}
              onClearError={review.clearMutationError}
              onReloadLatest={() => {
                if (readyTimeline === null) {
                  review.refreshTimeline();
                  return;
                }
                review.clearMutationError();
                if (wbTarget.mode === "edit") {
                  if (wbLiveBlock !== null && wbLiveBlock !== undefined) {
                    setWorkBlockEditorState({
                      ...activeWorkBlockEditor,
                      target: {
                        mode: "edit",
                        block: wbLiveBlock,
                        ...(wbTarget.fallbackLabel !== undefined
                          ? { fallbackLabel: wbTarget.fallbackLabel }
                          : {}),
                      },
                      scope: workBlockEditorScope,
                      openedAtRevision: readyTimeline.revision,
                      editedSpans: readyTimeline.edited.spans,
                      observedSpans: readyTimeline.observed.spans,
                      fieldOverrides: readyTimeline.edited.fieldOverrides ?? [],
                      workBlocks: wbWorkBlocks,
                      projects: catalogProjects,
                      categories: catalogCategories,
                    });
                  } else {
                    closeWorkBlockEditor();
                  }
                } else {
                  setWorkBlockEditorState({
                    ...activeWorkBlockEditor,
                    target: wbTarget,
                    scope: workBlockEditorScope,
                    openedAtRevision: readyTimeline.revision,
                    editedSpans: readyTimeline.edited.spans,
                    observedSpans: readyTimeline.observed.spans,
                    fieldOverrides: readyTimeline.edited.fieldOverrides ?? [],
                    workBlocks: wbWorkBlocks,
                    projects: catalogProjects,
                    categories: catalogCategories,
                  });
                }
              }}
              loadFullRange={(startIso, endIso, signal) =>
                review.loadRangeTimeline(
                  readyTimeline?.device.deviceId ?? activeWorkBlockEditor.deviceId,
                  startIso,
                  endIso,
                  signal,
                )
              }
              onClose={closeWorkBlockEditor}
              onCreate={(request) => review.createWorkBlock(request)}
              onUpdate={(blockId, request) => review.updateWorkBlock(blockId, request)}
              onDelete={(blockId, expectedRevision) =>
                review.deleteWorkBlock(blockId, expectedRevision)
              }
              onSplit={(blockId, request) => review.splitWorkBlock(blockId, request)}
              onMerge={(request) => review.mergeWorkBlocks(request)}
              onConvertToEntry={(blockId, request) =>
                review.convertWorkBlockToEntry(blockId, request)
              }
            />
          );
        })()}
    </div>
    </OrganizationCreation.Provider>
    </IconsProvider>
    </WatcherAccess.Provider>
  );
}
