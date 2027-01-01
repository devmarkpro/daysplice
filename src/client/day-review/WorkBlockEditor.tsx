import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  CapturedWorkBlockV1,
  CategoryV1,
  ConvertWorkBlockToEntryRequestV1,
  CreateWorkBlockRequestV1,
  EditedTimelineResponseV1,
  EditedTimelineSpanV1,
  MergeWorkBlocksRequestV1,
  ProjectV1,
  SpanFieldOverrideV1,
  SplitWorkBlockRequestV1,
  TimelineSpanV1,
  UpdateWorkBlockRequestV1,
} from "../../contracts/index.ts";
import {
  checkWorkBlockMergeEligibility,
  computeEvidenceFingerprintForRange,
  computeMidpointInstantIso,
  countIntervalOverridesInRange,
  formatExactDurationMs,
  formatLocalDateTimePreview,
  formatOrganizationLabel,
  getLocalDateTimeInputParts,
  isAmbiguousLocalWallTime,
  planMergedWorkBlockNote,
  previewConvertWorkBlockToClaimedEntry,
  resolveLocalDateTimeToInstantIso,
  snapRangeToActiveEvidence,
  validateSplitWorkBlock,
  type DstDisambiguation,
} from "../../domain/index.ts";
import type { MutationError } from "./useDayReview.ts";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import css from "./WorkBlockEditor.module.css";

const INHERIT_SENTINEL = "__inherit__";

export type WorkBlockEditorTarget =
  | {
      readonly mode: "create";
      readonly originLabel: string;
      readonly startIso: string;
      readonly endIso: string;
      readonly suggestedLabel?: string;
      readonly initialProjectMode?: "inherit" | "manual";
      readonly initialProjectId?: string | null;
      readonly initialCategoryMode?: "inherit" | "manual";
      readonly initialCategoryId?: string | null;
    }
  | {
      readonly mode: "edit";
      readonly block: CapturedWorkBlockV1;
      readonly fallbackLabel?: string;
    };

export interface WorkBlockEditorProps {
  readonly target: WorkBlockEditorTarget;
  readonly deviceId: string;
  readonly reportingTimeZone: string;
  readonly localDate: string;
  readonly rangeStartIso?: string;
  readonly rangeEndIso?: string;
  readonly rangeIncomplete?: boolean;
  readonly openedAtRevision?: number;
  readonly liveBlock?: CapturedWorkBlockV1 | null;
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly editedSpans: readonly EditedTimelineSpanV1[];
  readonly observedSpans: readonly TimelineSpanV1[];
  readonly fieldOverrides: readonly SpanFieldOverrideV1[];
  readonly allDeviceWorkBlocks: readonly CapturedWorkBlockV1[];
  readonly isMutating: boolean;
  readonly mutationError?: MutationError | null;
  readonly refreshError?: string | null;
  readonly onRetryRefresh?: () => void;
  readonly onClearError?: () => void;
  readonly onReloadLatest?: () => void;
  readonly loadFullRange?: (
    startIso: string,
    endIso: string,
    signal: AbortSignal,
  ) => Promise<EditedTimelineResponseV1>;
  readonly onClose: () => void;
  readonly onCreate: (request: CreateWorkBlockRequestV1) => Promise<boolean>;
  readonly onUpdate: (blockId: string, request: UpdateWorkBlockRequestV1) => Promise<boolean>;
  readonly onDelete: (blockId: string, expectedRevision?: number) => Promise<boolean>;
  readonly onSplit: (blockId: string, request: SplitWorkBlockRequestV1) => Promise<boolean>;
  readonly onMerge: (request: MergeWorkBlocksRequestV1) => Promise<boolean>;
  readonly onConvertToEntry: (
    blockId: string,
    request: ConvertWorkBlockToEntryRequestV1,
  ) => Promise<boolean>;
}

function toFieldSelectValue(mode: "inherit" | "manual", id: string | null): string {
  if (mode === "inherit") return INHERIT_SENTINEL;
  return id ?? "";
}

function fromFieldSelectValue(raw: string): {
  readonly mode: "inherit" | "manual";
  readonly value: string | null;
} {
  if (raw === INHERIT_SENTINEL) {
    return { mode: "inherit", value: null };
  }
  return { mode: "manual", value: raw === "" ? null : raw };
}

function resolveInputIso(
  localDate: string,
  localTime: string,
  timeZone: string,
  disambiguation: DstDisambiguation,
): string | null {
  if (localDate.trim().length === 0 || localTime.trim().length === 0) {
    return null;
  }
  try {
    const iso = resolveLocalDateTimeToInstantIso(localDate, localTime, timeZone, disambiguation);
    return iso.length > 0 ? iso : null;
  } catch {
    return null;
  }
}

function formatExactMillisDuration(ms: number): string {
  const safe = Math.max(0, Math.round(ms));
  const remMs = safe % 1000;
  if (remMs === 0) {
    return formatExactDurationMs(safe);
  }
  const wholeSecondsMs = safe - remMs;
  if (wholeSecondsMs === 0) {
    return `${String(remMs)}ms`;
  }
  return `${formatExactDurationMs(wholeSecondsMs)} ${String(remMs)}ms`;
}

function formatConversionDeltaDetail(preview: {
  readonly idleMsClaimed: number;
  readonly unknownMsClaimed: number;
  readonly hiddenMsClaimed: number;
}): string {
  const parts: string[] = [];
  if (preview.idleMsClaimed > 0) {
    parts.push(`${formatExactMillisDuration(preview.idleMsClaimed)} idle`);
  }
  if (preview.unknownMsClaimed > 0) {
    parts.push(`${formatExactMillisDuration(preview.unknownMsClaimed)} unknown`);
  }
  if (preview.hiddenMsClaimed > 0) {
    parts.push(`${formatExactMillisDuration(preview.hiddenMsClaimed)} hidden`);
  }
  return parts.length > 0 ? ` (+${parts.join(" + ")} claimed)` : " (no duration change)";
}

function isTimelineCoverageIncomplete(data: EditedTimelineResponseV1): boolean {
  return (
    data.truncated ||
    data.incompleteRanges.length > 0 ||
    (data.webIncompleteRanges?.length ?? 0) > 0
  );
}

const MAX_FULL_RANGE_FETCH_MS = 14 * 24 * 60 * 60 * 1000;

export function WorkBlockEditor({
  target,
  deviceId,
  reportingTimeZone,
  localDate,
  rangeStartIso,
  rangeEndIso,
  rangeIncomplete = false,
  openedAtRevision,
  liveBlock,
  projects,
  categories,
  editedSpans,
  observedSpans,
  fieldOverrides,
  allDeviceWorkBlocks,
  isMutating,
  mutationError = null,
  refreshError = null,
  onRetryRefresh,
  onClearError,
  onReloadLatest,
  loadFullRange,
  onClose,
  onCreate,
  onUpdate,
  onDelete,
  onSplit,
  onMerge,
  onConvertToEntry,
}: WorkBlockEditorProps) {
  const labelInputId = useId();
  const noteInputId = useId();
  const projectSelectId = useId();
  const categorySelectId = useId();
  const startDateId = useId();
  const startTimeId = useId();
  const startDstId = useId();
  const endDateId = useId();
  const endTimeId = useId();
  const endDstId = useId();
  const splitDateId = useId();
  const splitTimeId = useId();
  const splitDstId = useId();
  const splitLabelId = useId();
  const convertLabelId = useId();
  const labelRef = useRef<HTMLInputElement>(null);
  const keepEditingRef = useRef<HTMLButtonElement>(null);

  const initialStartIso = target.mode === "edit" ? target.block.start : target.startIso;
  const initialEndIso = target.mode === "edit" ? target.block.end : target.endIso;
  const initialStartParts = getLocalDateTimeInputParts(initialStartIso, reportingTimeZone);
  const initialEndParts = getLocalDateTimeInputParts(initialEndIso, reportingTimeZone);

  const initialProjectMode =
    target.mode === "edit" ? target.block.projectMode : (target.initialProjectMode ?? "inherit");
  const initialProjectId =
    target.mode === "edit" ? target.block.projectId : (target.initialProjectId ?? null);
  const initialCategoryMode =
    target.mode === "edit" ? target.block.categoryMode : (target.initialCategoryMode ?? "inherit");
  const initialCategoryId =
    target.mode === "edit" ? target.block.categoryId : (target.initialCategoryId ?? null);

  const [label, setLabel] = useState(
    target.mode === "edit" ? target.block.label : (target.suggestedLabel ?? ""),
  );
  const hasExistingNote = target.mode === "edit" && target.block.note.trim().length > 0;
  const [noteRevealed, setNoteRevealed] = useState(false);
  const [note, setNote] = useState(target.mode === "edit" ? target.block.note : "");

  // Preserve exact original / snapped instants (including milliseconds & DST occurrence) until edited!
  const [startDate, setStartDate] = useState(initialStartParts.localDate);
  const [startTime, setStartTime] = useState(initialStartParts.localTime);
  const [startDst, setStartDst] = useState<DstDisambiguation>(initialStartParts.dstOccurrence);
  const [startExactIso, setStartExactIso] = useState<string | null>(initialStartIso);

  const [endDate, setEndDate] = useState(initialEndParts.localDate);
  const [endTime, setEndTime] = useState(initialEndParts.localTime);
  const [endDst, setEndDst] = useState<DstDisambiguation>(initialEndParts.dstOccurrence);
  const [endExactIso, setEndExactIso] = useState<string | null>(initialEndIso);

  const [projectSelect, setProjectSelect] = useState(
    toFieldSelectValue(initialProjectMode, initialProjectId),
  );
  const [categorySelect, setCategorySelect] = useState(
    toFieldSelectValue(initialCategoryMode, initialCategoryId),
  );
  const [hidden, setHidden] = useState(target.mode === "edit" ? target.block.hidden : false);

  // Per-field exception replacement flags: default true ONLY when that field is actually changed!
  const [replaceProjectOverride, setReplaceProjectOverride] = useState<boolean | null>(null);
  const [replaceCategoryOverride, setReplaceCategoryOverride] = useState<boolean | null>(null);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);
  const [mergeSectionOpen, setMergeSectionOpen] = useState(false);
  const [mergeConfirmById, setMergeConfirmById] = useState<Readonly<Record<string, boolean>>>({});

  // Split state preserving DST occurrence & cross-midnight date (safe on 1ms blocks where duration < 2ms!)
  const canSplitInitial = Date.parse(initialEndIso) - Date.parse(initialStartIso) >= 2;
  const midpointIso = canSplitInitial
    ? computeMidpointInstantIso(initialStartIso, initialEndIso)
    : initialStartIso;
  const midpointParts = getLocalDateTimeInputParts(midpointIso, reportingTimeZone);
  const [splitDate, setSplitDate] = useState(midpointParts.localDate);
  const [splitTime, setSplitTime] = useState(midpointParts.localTime);
  const [splitDst, setSplitDst] = useState<DstDisambiguation>(midpointParts.dstOccurrence);
  const [splitExactIso, setSplitExactIso] = useState<string | null>(
    canSplitInitial ? midpointIso : null,
  );
  const [splitSecondLabel, setSplitSecondLabel] = useState("");
  const spansMultipleDates = initialStartParts.localDate !== initialEndParts.localDate;

  // Convert to claimed entry state
  const fallbackConvertLabel =
    target.mode === "edit"
      ? target.block.label.trim() || target.fallbackLabel || "Work session"
      : "";
  const [convertLabel, setConvertLabel] = useState(fallbackConvertLabel);

  // Full-range evidence loader for cross-midnight / out-of-window blocks (Finding 3)
  const [fullRangeState, setFullRangeState] = useState<
    | { readonly key: string; readonly status: "ready"; readonly data: EditedTimelineResponseV1 }
    | { readonly key: string; readonly status: "error" }
    | null
  >(null);

  useEffect(() => {
    labelRef.current?.focus();
  }, []);

  useEffect(() => {
    if (confirmingDiscard) {
      keepEditingRef.current?.focus();
    }
  }, [confirmingDiscard]);

  const startAmbiguous = useMemo(
    () => isAmbiguousLocalWallTime(startDate, startTime, reportingTimeZone),
    [startDate, startTime, reportingTimeZone],
  );
  const endAmbiguous = useMemo(
    () => isAmbiguousLocalWallTime(endDate, endTime, reportingTimeZone),
    [endDate, endTime, reportingTimeZone],
  );
  const splitAmbiguous = useMemo(
    () => isAmbiguousLocalWallTime(splitDate, splitTime, reportingTimeZone),
    [splitDate, splitTime, reportingTimeZone],
  );

  const resolvedStartIso = useMemo(
    () => startExactIso ?? resolveInputIso(startDate, startTime, reportingTimeZone, startDst),
    [startExactIso, startDate, startTime, reportingTimeZone, startDst],
  );
  const resolvedEndIso = useMemo(
    () => endExactIso ?? resolveInputIso(endDate, endTime, reportingTimeZone, endDst),
    [endExactIso, endDate, endTime, reportingTimeZone, endDst],
  );
  const rangeValid =
    resolvedStartIso !== null &&
    resolvedEndIso !== null &&
    Date.parse(resolvedEndIso) > Date.parse(resolvedStartIso);

  // Pre-compute structurally adjacent merge candidates so opening the Merge disclosure
  // automatically expands requiredWindow to cover both candidates and their gap (H2)!
  const structuralMergeCandidates = useMemo(() => {
    if (target.mode !== "edit") return [];
    const list: {
      readonly other: CapturedWorkBlockV1;
      readonly mergedStart: string;
      readonly mergedEnd: string;
    }[] = [];
    for (const candidate of allDeviceWorkBlocks) {
      if (candidate.id === target.block.id) continue;
      const check = checkWorkBlockMergeEligibility(target.block, candidate, allDeviceWorkBlocks);
      if (check.ok) {
        list.push({
          other: candidate,
          mergedStart: check.mergedStart,
          mergedEnd: check.mergedEnd,
        });
      }
    }
    return list;
  }, [target, allDeviceWorkBlocks]);

  // Compute required evidence window covering current draft, original edit block, and
  // (when Merge disclosure is open) eligible adjacent candidates + their gaps within 14 days!
  const requiredWindow = useMemo(() => {
    const starts: number[] = [];
    const ends: number[] = [];
    if (rangeValid && resolvedStartIso !== null && resolvedEndIso !== null) {
      starts.push(Date.parse(resolvedStartIso));
      ends.push(Date.parse(resolvedEndIso));
    }
    if (target.mode === "edit") {
      starts.push(Date.parse(target.block.start));
      ends.push(Date.parse(target.block.end));
    }
    if (starts.length === 0 || ends.length === 0) return null;
    let minS = Math.min(...starts);
    let maxE = Math.max(...ends);
    if (mergeSectionOpen && structuralMergeCandidates.length > 0) {
      for (const cand of structuralMergeCandidates) {
        const nextMin = Math.min(minS, Date.parse(cand.mergedStart));
        const nextMax = Math.max(maxE, Date.parse(cand.mergedEnd));
        if (nextMax - nextMin <= MAX_FULL_RANGE_FETCH_MS) {
          minS = nextMin;
          maxE = nextMax;
        }
      }
    }
    if (maxE <= minS) return null;
    return {
      startMs: minS,
      endMs: maxE,
      startIso: new Date(minS).toISOString(),
      endIso: new Date(maxE).toISOString(),
    };
  }, [rangeValid, resolvedStartIso, resolvedEndIso, target, mergeSectionOpen, structuralMergeCandidates]);

  const propsBoundsCoverRequired = useMemo(() => {
    if (requiredWindow === null) return true;
    if (rangeStartIso === undefined || rangeEndIso === undefined) return true;
    return (
      requiredWindow.startMs >= Date.parse(rangeStartIso) &&
      requiredWindow.endMs <= Date.parse(rangeEndIso)
    );
  }, [requiredWindow, rangeStartIso, rangeEndIso]);

  const propsCoverRequired = propsBoundsCoverRequired && !rangeIncomplete;

  const requiredWindowKey =
    requiredWindow !== null ? `${requiredWindow.startIso}..${requiredWindow.endIso}` : null;

  const fullRangeCache = fullRangeState?.status === "ready" ? fullRangeState : null;

  const cacheBoundsCoverRequired = useMemo(() => {
    if (requiredWindow === null || fullRangeCache === null) return false;
    return (
      requiredWindow.startMs >= Date.parse(fullRangeCache.data.range.start) &&
      requiredWindow.endMs <= Date.parse(fullRangeCache.data.range.end)
    );
  }, [requiredWindow, fullRangeCache]);

  const cacheIncomplete =
    fullRangeCache !== null && isTimelineCoverageIncomplete(fullRangeCache.data);
  const cacheCoversRequired = cacheBoundsCoverRequired && !cacheIncomplete;

  const evidenceIncomplete =
    !propsCoverRequired &&
    !cacheCoversRequired &&
    ((propsBoundsCoverRequired && rangeIncomplete) ||
      (cacheBoundsCoverRequired && cacheIncomplete));

  const needsFullRangeFetch =
    !propsBoundsCoverRequired &&
    !cacheBoundsCoverRequired &&
    requiredWindow !== null &&
    loadFullRange !== undefined &&
    !(fullRangeState?.status === "error" && fullRangeState.key === requiredWindowKey);

  useEffect(() => {
    if (
      !needsFullRangeFetch ||
      requiredWindow === null ||
      requiredWindowKey === null ||
      loadFullRange === undefined
    ) {
      return;
    }
    const controller = new AbortController();
    void loadFullRange(requiredWindow.startIso, requiredWindow.endIso, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setFullRangeState({ key: requiredWindowKey, status: "ready", data });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFullRangeState({ key: requiredWindowKey, status: "error" });
      });
    return () => controller.abort();
  }, [needsFullRangeFetch, requiredWindow, requiredWindowKey, loadFullRange]);

  const hasCompleteEvidence = propsCoverRequired || cacheCoversRequired;
  const isLoadingFullEvidence =
    !hasCompleteEvidence &&
    !evidenceIncomplete &&
    needsFullRangeFetch &&
    requiredWindowKey !== null &&
    fullRangeState?.key !== requiredWindowKey;
  const fullEvidenceUnavailable =
    !hasCompleteEvidence &&
    !evidenceIncomplete &&
    !isLoadingFullEvidence &&
    (loadFullRange === undefined ||
      (fullRangeState?.status === "error" && fullRangeState.key === requiredWindowKey));

  // Derive bounds, spans, and overrides strictly from one selected complete source so an
  // incomplete cached expanded fetch can NEVER override complete timeline props!
  const useCompleteCache = !propsCoverRequired && cacheCoversRequired && fullRangeCache !== null;

  const effectiveEditedSpans = useCompleteCache ? fullRangeCache.data.edited.spans : editedSpans;
  const effectiveObservedSpans = useCompleteCache
    ? fullRangeCache.data.observed.spans
    : observedSpans;
  const effectiveFieldOverrides = useMemo(
    () => (useCompleteCache ? (fullRangeCache.data.edited.fieldOverrides ?? []) : fieldOverrides),
    [useCompleteCache, fullRangeCache, fieldOverrides],
  );

  // Helper verifying whether a specific [startMs, endMs) window has complete, non-incomplete evidence
  const activeCompleteBounds = useMemo(() => {
    if (useCompleteCache) {
      return {
        startMs: Date.parse(fullRangeCache.data.range.start),
        endMs: Date.parse(fullRangeCache.data.range.end),
      };
    }
    if (propsCoverRequired) {
      if (rangeStartIso === undefined || rangeEndIso === undefined) {
        return { startMs: Number.NEGATIVE_INFINITY, endMs: Number.POSITIVE_INFINITY };
      }
      return { startMs: Date.parse(rangeStartIso), endMs: Date.parse(rangeEndIso) };
    }
    return null;
  }, [useCompleteCache, fullRangeCache, propsCoverRequired, rangeStartIso, rangeEndIso]);

  const initialLabel = target.mode === "edit" ? target.block.label : (target.suggestedLabel ?? "");
  const initialNote = target.mode === "edit" ? target.block.note : "";
  const initialHidden = target.mode === "edit" ? target.block.hidden : false;
  const initialProjectSelectValue = toFieldSelectValue(initialProjectMode, initialProjectId);
  const initialCategorySelectValue = toFieldSelectValue(initialCategoryMode, initialCategoryId);

  const isDraftDirty =
    label !== initialLabel ||
    note !== initialNote ||
    projectSelect !== initialProjectSelectValue ||
    categorySelect !== initialCategorySelectValue ||
    hidden !== initialHidden ||
    resolvedStartIso !== initialStartIso ||
    resolvedEndIso !== initialEndIso;

  function requestClose() {
    if (isMutating) return;
    if (isDraftDirty && !confirmingDiscard) {
      setConfirmingDiscard(true);
      return;
    }
    setConfirmingDiscard(false);
    onClose();
  }

  // Stale revision / concurrent edit / failed refresh guard
  const blockChangedExternally =
    target.mode === "edit" &&
    liveBlock !== undefined &&
    (liveBlock === null || liveBlock.updatedAt !== target.block.updatedAt);
  const isStale = mutationError?.code === "revision-conflict" || blockChangedExternally;
  const writesBlocked = isStale || refreshError !== null;

  const parsedProject = fromFieldSelectValue(projectSelect);
  const parsedCategory = fromFieldSelectValue(categorySelect);

  // Track ACTUAL user changes in both create and edit modes (H1)
  const projectFieldChanged =
    parsedProject.mode !== initialProjectMode || parsedProject.value !== initialProjectId;
  const categoryFieldChanged =
    parsedCategory.mode !== initialCategoryMode || parsedCategory.value !== initialCategoryId;

  const boundsChangedOnEdit =
    target.mode === "edit" &&
    resolvedStartIso !== null &&
    resolvedEndIso !== null &&
    (resolvedStartIso !== target.block.start || resolvedEndIso !== target.block.end);
  const resizeBlockedByMissingEvidence = boundsChangedOnEdit && !hasCompleteEvidence;

  const exceptionCounts = useMemo(() => {
    if (!hasCompleteEvidence || !rangeValid || resolvedStartIso === null || resolvedEndIso === null) {
      return { projectCount: 0, categoryCount: 0, totalCount: 0 };
    }
    return countIntervalOverridesInRange(
      effectiveFieldOverrides,
      deviceId,
      resolvedStartIso,
      resolvedEndIso,
    );
  }, [hasCompleteEvidence, rangeValid, resolvedStartIso, resolvedEndIso, effectiveFieldOverrides, deviceId]);

  const effectiveReplaceProject =
    exceptionCounts.projectCount > 0
      ? (replaceProjectOverride ?? projectFieldChanged)
      : false;
  const effectiveReplaceCategory =
    exceptionCounts.categoryCount > 0
      ? (replaceCategoryOverride ?? categoryFieldChanged)
      : false;

  const blockPreviewMetrics = useMemo(() => {
    if (!hasCompleteEvidence || !rangeValid || resolvedStartIso === null || resolvedEndIso === null) {
      return null;
    }
    return previewConvertWorkBlockToClaimedEntry(
      { start: resolvedStartIso, end: resolvedEndIso },
      effectiveEditedSpans,
    );
  }, [hasCompleteEvidence, rangeValid, resolvedStartIso, resolvedEndIso, effectiveEditedSpans]);

  const liveConversionPreview = useMemo(() => {
    if (target.mode !== "edit" || !hasCompleteEvidence) return null;
    return previewConvertWorkBlockToClaimedEntry(target.block, effectiveEditedSpans);
  }, [target, hasCompleteEvidence, effectiveEditedSpans]);

  const mergeCandidates = useMemo(() => {
    if (target.mode !== "edit") return [];
    const results: {
      readonly other: CapturedWorkBlockV1;
      readonly gapMs: number;
      readonly mergedStart: string;
      readonly mergedEnd: string;
      readonly suggestedLabel: string;
      readonly mergedNotePlan: ReturnType<typeof planMergedWorkBlockNote>;
      readonly evidenceComplete: boolean;
      readonly interveningActiveMs: number;
      readonly hiddenDiffers: boolean;
      readonly metadataDiffers: boolean;
      readonly requiresConfirm: boolean;
    }[] = [];
    for (const candidate of allDeviceWorkBlocks) {
      if (candidate.id === target.block.id) continue;
      const mergedStartMs = Math.min(Date.parse(target.block.start), Date.parse(candidate.start));
      const mergedEndMs = Math.max(Date.parse(target.block.end), Date.parse(candidate.end));
      const evidenceComplete =
        activeCompleteBounds !== null &&
        mergedStartMs >= activeCompleteBounds.startMs &&
        mergedEndMs <= activeCompleteBounds.endMs;
      const check = checkWorkBlockMergeEligibility(
        target.block,
        candidate,
        allDeviceWorkBlocks,
        evidenceComplete ? effectiveEditedSpans : undefined,
      );
      if (check.ok) {
        // Combine current draft note + other block's note in chronological order — NEVER drops or truncates!
        const firstNote = check.earlier.id === target.block.id ? note : candidate.note;
        const secondNote = check.later.id === target.block.id ? note : candidate.note;
        const mergedNotePlan = planMergedWorkBlockNote(firstNote, secondNote);
        const diffLabels =
          label.trim().length > 0 &&
          candidate.label.trim().length > 0 &&
          label.trim() !== candidate.label.trim();
        const diffAssignment =
          parsedProject.mode !== candidate.projectMode ||
          parsedProject.value !== candidate.projectId ||
          parsedCategory.mode !== candidate.categoryMode ||
          parsedCategory.value !== candidate.categoryId;
        const requiresConfirm =
          (evidenceComplete && check.interveningActiveMs > 0) || check.hiddenDiffers;
        results.push({
          other: candidate,
          gapMs: check.gapMs,
          mergedStart: check.mergedStart,
          mergedEnd: check.mergedEnd,
          suggestedLabel: check.suggestedLabel,
          mergedNotePlan,
          evidenceComplete,
          interveningActiveMs: evidenceComplete ? check.interveningActiveMs : 0,
          hiddenDiffers: check.hiddenDiffers,
          metadataDiffers: diffLabels || diffAssignment || check.notesDiffer,
          requiresConfirm,
        });
      }
    }
    return results;
  }, [
    target,
    allDeviceWorkBlocks,
    activeCompleteBounds,
    effectiveEditedSpans,
    note,
    label,
    parsedProject.mode,
    parsedProject.value,
    parsedCategory.mode,
    parsedCategory.value,
  ]);

  const selectableProjects = useMemo(
    () =>
      projects.filter(
        (item) => item.archivedAt === null || item.id === parsedProject.value,
      ),
    [projects, parsedProject.value],
  );
  const selectableCategories = useMemo(
    () =>
      categories.filter(
        (item) => item.archivedAt === null || item.id === parsedCategory.value,
      ),
    [categories, parsedCategory.value],
  );

  function handleSnapToEvidence() {
    if (!rangeValid || resolvedStartIso === null || resolvedEndIso === null) {
      return;
    }
    // Snap against Observed active evidence so hidden Work Blocks can still snap to underlying captures!
    const snapped = snapRangeToActiveEvidence(
      effectiveObservedSpans,
      Date.parse(resolvedStartIso),
      Date.parse(resolvedEndIso),
    );
    if (snapped === null) {
      setErrorMessage("No active captured activity falls inside this range to snap to.");
      return;
    }
    const sParts = getLocalDateTimeInputParts(snapped.start, reportingTimeZone);
    const eParts = getLocalDateTimeInputParts(snapped.end, reportingTimeZone);
    setStartDate(sParts.localDate);
    setStartTime(sParts.localTime);
    setStartDst(sParts.dstOccurrence);
    setStartExactIso(snapped.start);
    setEndDate(eParts.localDate);
    setEndTime(eParts.localTime);
    setEndDst(eParts.dstOccurrence);
    setEndExactIso(snapped.end);
    setErrorMessage(null);
  }

  async function handleSave() {
    if (writesBlocked || resizeBlockedByMissingEvidence) return;
    if (!rangeValid || resolvedStartIso === null || resolvedEndIso === null) {
      setErrorMessage("End time must be strictly after start time.");
      return;
    }
    setErrorMessage(null);
    onClearError?.();

    const boundsChanged =
      target.mode === "create" ||
      resolvedStartIso !== target.block.start ||
      resolvedEndIso !== target.block.end;

    const fingerprint = hasCompleteEvidence
      ? computeEvidenceFingerprintForRange(
          effectiveObservedSpans,
          Date.parse(resolvedStartIso),
          Date.parse(resolvedEndIso),
        )
      : target.mode === "edit"
        ? target.block.evidenceFingerprint
        : null;

    const clearIntervalOverrides =
      effectiveReplaceProject || effectiveReplaceCategory
        ? {
            ...(effectiveReplaceProject ? { project: true } : {}),
            ...(effectiveReplaceCategory ? { category: true } : {}),
          }
        : undefined;

    const ok =
      target.mode === "create"
        ? await onCreate({
            deviceId,
            start: resolvedStartIso,
            end: resolvedEndIso,
            label: label.trim(),
            note: noteRevealed ? note : "",
            projectMode: parsedProject.mode,
            projectId: parsedProject.value,
            categoryMode: parsedCategory.mode,
            categoryId: parsedCategory.value,
            hidden,
            ...(fingerprint !== null ? { evidenceFingerprint: fingerprint } : {}),
            ...(clearIntervalOverrides !== undefined ? { clearIntervalOverrides } : {}),
            ...(openedAtRevision !== undefined ? { expectedRevision: openedAtRevision } : {}),
          })
        : await onUpdate(target.block.id, {
            label: label.trim(),
            ...(noteRevealed ? { note } : {}),
            ...(boundsChanged ? { start: resolvedStartIso, end: resolvedEndIso } : {}),
            projectMode: parsedProject.mode,
            projectId: parsedProject.value,
            categoryMode: parsedCategory.mode,
            categoryId: parsedCategory.value,
            hidden,
            ...(hasCompleteEvidence ? { evidenceFingerprint: fingerprint } : {}),
            ...(clearIntervalOverrides !== undefined ? { clearIntervalOverrides } : {}),
            ...(openedAtRevision !== undefined ? { expectedRevision: openedAtRevision } : {}),
          });
    if (ok) {
      onClose();
    }
  }

  async function handleSplit() {
    if (target.mode !== "edit" || writesBlocked || !hasCompleteEvidence || !canSplitInitial) return;
    const splitIso =
      splitExactIso ?? resolveInputIso(splitDate, splitTime, reportingTimeZone, splitDst);
    if (splitIso === null) {
      setErrorMessage("Enter a valid split time.");
      return;
    }
    const validation = validateSplitWorkBlock(target.block, splitIso);
    if (!validation.ok) {
      setErrorMessage(validation.message);
      return;
    }
    setErrorMessage(null);
    onClearError?.();
    const firstFp = hasCompleteEvidence
      ? computeEvidenceFingerprintForRange(
          effectiveObservedSpans,
          Date.parse(target.block.start),
          Date.parse(validation.splitAtIso),
        )
      : null;
    const secondFp = hasCompleteEvidence
      ? computeEvidenceFingerprintForRange(
          effectiveObservedSpans,
          Date.parse(validation.splitAtIso),
          Date.parse(target.block.end),
        )
      : null;
    const ok = await onSplit(target.block.id, {
      splitAt: validation.splitAtIso,
      ...(splitSecondLabel.trim().length > 0 ? { secondLabel: splitSecondLabel.trim() } : {}),
      firstFingerprint: firstFp,
      secondFingerprint: secondFp,
      ...(openedAtRevision !== undefined ? { expectedRevision: openedAtRevision } : {}),
    });
    if (ok) {
      onClose();
    }
  }

  async function handleMergeWith(
    other: CapturedWorkBlockV1,
    suggestedLabel: string,
    mergedNotePlan: ReturnType<typeof planMergedWorkBlockNote>,
    evidenceComplete: boolean,
  ) {
    if (target.mode !== "edit" || writesBlocked || !evidenceComplete) return;
    if (!mergedNotePlan.ok) {
      setErrorMessage(
        `Combined private notes (${String(mergedNotePlan.combinedLength)} characters) exceed the ${String(mergedNotePlan.maxLength)}-character limit. Reveal and shorten the note before merging.`,
      );
      return;
    }
    setErrorMessage(null);
    onClearError?.();
    const mergedStartMs = Math.min(Date.parse(target.block.start), Date.parse(other.start));
    const mergedEndMs = Math.max(Date.parse(target.block.end), Date.parse(other.end));
    const mergedFp = computeEvidenceFingerprintForRange(
      effectiveObservedSpans,
      mergedStartMs,
      mergedEndMs,
    );
    const ok = await onMerge({
      deviceId,
      firstBlockId: target.block.id,
      secondBlockId: other.id,
      label: label.trim() || suggestedLabel,
      note: mergedNotePlan.note,
      projectMode: parsedProject.mode,
      projectId: parsedProject.value,
      categoryMode: parsedCategory.mode,
      categoryId: parsedCategory.value,
      hidden,
      evidenceFingerprint: mergedFp,
      ...(openedAtRevision !== undefined ? { expectedRevision: openedAtRevision } : {}),
    });
    if (ok) {
      onClose();
    }
  }

  async function handleConvert() {
    if (target.mode !== "edit" || writesBlocked || !hasCompleteEvidence) return;
    const trimmed = convertLabel.trim();
    if (trimmed.length === 0) {
      setErrorMessage("Enter a label before converting to a claimed entry.");
      return;
    }
    setErrorMessage(null);
    onClearError?.();
    const ok = await onConvertToEntry(target.block.id, {
      label: trimmed,
      ...(noteRevealed ? { note } : {}),
      projectId: parsedProject.mode === "manual" ? parsedProject.value : null,
      categoryId: parsedCategory.mode === "manual" ? parsedCategory.value : null,
      ...(openedAtRevision !== undefined ? { expectedRevision: openedAtRevision } : {}),
    });
    if (ok) {
      onClose();
    }
  }

  async function handleDelete() {
    if (target.mode !== "edit" || writesBlocked) return;
    setErrorMessage(null);
    onClearError?.();
    const ok = await onDelete(target.block.id, openedAtRevision);
    if (ok) {
      onClose();
    }
  }

  const dialogTitle =
    target.mode === "create" ? "Create Captured Work Block" : "Edit Captured Work Block";

  return (
    <WorkspaceDialog label={dialogTitle} busy={isMutating} onDismiss={requestClose}>
      <div className={css.dialogBody} data-testid="work-block-editor">
        <div className={css.header}>
          <div className={css.titleGroup}>
            <h2 className={css.title}>{dialogTitle}</h2>
            <p className={css.subtitle}>
              {target.mode === "create"
                ? target.originLabel
                : `${formatLocalDateTimePreview(target.block.start, reportingTimeZone, localDate)} – ${formatLocalDateTimePreview(target.block.end, reportingTimeZone, localDate)}`}
              {blockPreviewMetrics !== null
                ? ` · ${formatExactDurationMs(blockPreviewMetrics.blockActiveMs)} active evidence`
                : isLoadingFullEvidence
                  ? " · Loading full block evidence…"
                  : ""}
            </p>
          </div>
          <button
            type="button"
            className={css.secondaryButton}
            disabled={isMutating}
            onClick={requestClose}
          >
            Close
          </button>
        </div>

        {confirmingDiscard && (
          <div className={css.warningBox} role="alert" data-testid="work-block-discard-confirm">
            <strong>Discard unsaved Work Block changes?</strong>
            <div className={css.actions}>
              <button
                ref={keepEditingRef}
                type="button"
                className={css.secondaryButton}
                disabled={isMutating}
                onClick={() => setConfirmingDiscard(false)}
              >
                Keep editing
              </button>
              <button
                type="button"
                className={css.dangerButton}
                disabled={isMutating}
                onClick={() => {
                  setConfirmingDiscard(false);
                  onClose();
                }}
              >
                Discard changes
              </button>
            </div>
          </div>
        )}

        {refreshError !== null && (
          <div className={css.errorBox} role="alert" data-testid="work-block-refresh-error">
            <p className={css.errorText}>
              {refreshError} Your draft is kept here until refresh succeeds.
            </p>
            <div className={css.actions}>
              {onRetryRefresh !== undefined && (
                <button
                  type="button"
                  className={css.primaryButton}
                  disabled={isMutating}
                  onClick={onRetryRefresh}
                >
                  Retry refresh
                </button>
              )}
              <button
                type="button"
                className={css.secondaryButton}
                disabled={isMutating}
                onClick={onClose}
              >
                Discard draft
              </button>
            </div>
          </div>
        )}

        {isStale && refreshError === null && (
          <div className={css.errorBox} role="alert" data-testid="work-block-stale-banner">
            <p className={css.errorText}>
              {liveBlock === null
                ? "This Work Block was deleted or replaced elsewhere. Close or reload before making changes."
                : "This Work Block or timeline changed in another tab. Reload the latest version before saving to avoid overwriting newer edits."}
            </p>
            {onReloadLatest !== undefined && liveBlock !== null && (
              <div className={css.actions}>
                <button
                  type="button"
                  className={css.secondaryButton}
                  disabled={isMutating}
                  onClick={onReloadLatest}
                >
                  Reload latest
                </button>
              </div>
            )}
          </div>
        )}

        {isLoadingFullEvidence && (
          <p className={css.metaText} role="status" data-testid="work-block-loading-evidence">
            Loading complete evidence across the full block bounds…
          </p>
        )}

        {evidenceIncomplete && (
          <div className={css.warningBox} role="status" data-testid="work-block-incomplete-evidence">
            <strong>Upstream ActivityWatch coverage is incomplete for this time range.</strong>
            <span>
              Metadata edits stay available, while resize, split, merge, conversion, and evidence
              fingerprint updates are disabled until complete coverage is available.
            </span>
          </div>
        )}

        {fullEvidenceUnavailable && (
          <div className={css.warningBox} role="status" data-testid="work-block-partial-evidence">
            <strong>Full block evidence extends outside the current view and could not be loaded.</strong>
            <span>
              Metadata edits stay available, while resize, split, merge, conversion preview, and
              evidence fingerprint updates are disabled until the full range is loaded.
            </span>
          </div>
        )}

        <p className={css.metaText}>
          Captured Work Blocks preserve 100% of app and website attribution and count only active
          Observed evidence (idle breaks and 1ms gaps never become active time).
        </p>

        <div className={css.field}>
          <label htmlFor={labelInputId} className={css.label}>
            Session label (optional)
          </label>
          <input
            ref={labelRef}
            id={labelInputId}
            type="text"
            className={css.input}
            maxLength={200}
            placeholder="Leave blank to keep leading app or site name"
            value={label}
            disabled={isMutating || isStale}
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>

        <div className={css.field}>
          <span className={css.label}>Private note</span>
          {!noteRevealed ? (
            <div className={css.noteHiddenBox}>
              <span>
                {hasExistingNote
                  ? "Private note hidden until revealed."
                  : "No private note added."}
              </span>
              <button
                type="button"
                className={css.secondaryButton}
                data-testid="work-block-reveal-note"
                disabled={isMutating}
                onClick={() => setNoteRevealed(true)}
              >
                {hasExistingNote ? "Show private note" : "Add private note"}
              </button>
            </div>
          ) : (
            <textarea
              id={noteInputId}
              aria-label="Private note"
              className={css.textarea}
              maxLength={4000}
              placeholder="Private context (collapsed by default and redacted from logs & MCP)"
              value={note}
              disabled={isMutating || isStale}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </div>

        <div className={css.grid}>
          <div className={css.field}>
            <label htmlFor={projectSelectId} className={css.label}>
              Project
            </label>
            <select
              id={projectSelectId}
              className={css.select}
              value={projectSelect}
              disabled={isMutating || isStale}
              onChange={(event) => {
                setProjectSelect(event.target.value);
                setReplaceProjectOverride(null);
              }}
            >
              <option value={INHERIT_SENTINEL}>Inherit from rules</option>
              <option value="">Unassigned (manual)</option>
              {selectableProjects.map((project) => (
                <option key={project.id} value={project.id}>
                  {formatOrganizationLabel(project)}
                </option>
              ))}
            </select>
          </div>

          <div className={css.field}>
            <label htmlFor={categorySelectId} className={css.label}>
              Category
            </label>
            <select
              id={categorySelectId}
              className={css.select}
              value={categorySelect}
              disabled={isMutating || isStale}
              onChange={(event) => {
                setCategorySelect(event.target.value);
                setReplaceCategoryOverride(null);
              }}
            >
              <option value={INHERIT_SENTINEL}>Inherit from rules</option>
              <option value="">Unassigned (manual)</option>
              {selectableCategories.map((category) => (
                <option key={category.id} value={category.id}>
                  {formatOrganizationLabel(category)}
                </option>
              ))}
            </select>
          </div>
        </div>

        {exceptionCounts.projectCount > 0 && (
          <label className={css.checkboxLabel} data-testid="work-block-replace-project-exceptions">
            <input
              type="checkbox"
              checked={effectiveReplaceProject}
              disabled={isMutating || isStale}
              onChange={(event) => setReplaceProjectOverride(event.target.checked)}
            />
            <span>
              Replaces {String(exceptionCounts.projectCount)} project interval{" "}
              {exceptionCounts.projectCount === 1 ? "exception" : "exceptions"} inside this block
              {!projectFieldChanged ? " (kept unless checked)" : ""}
            </span>
          </label>
        )}

        {exceptionCounts.categoryCount > 0 && (
          <label className={css.checkboxLabel} data-testid="work-block-replace-category-exceptions">
            <input
              type="checkbox"
              checked={effectiveReplaceCategory}
              disabled={isMutating || isStale}
              onChange={(event) => setReplaceCategoryOverride(event.target.checked)}
            />
            <span>
              Replaces {String(exceptionCounts.categoryCount)} category interval{" "}
              {exceptionCounts.categoryCount === 1 ? "exception" : "exceptions"} inside this block
              {!categoryFieldChanged ? " (kept unless checked)" : ""}
            </span>
          </label>
        )}

        <div className={css.grid}>
          <div className={css.field}>
            <label htmlFor={startDateId} className={css.label}>
              Start date ({reportingTimeZone})
            </label>
            <input
              id={startDateId}
              type="date"
              className={css.input}
              value={startDate}
              disabled={isMutating || isStale}
              onChange={(event) => {
                setStartDate(event.target.value);
                setStartExactIso(null);
              }}
            />
          </div>
          <div className={css.field}>
            <label htmlFor={startTimeId} className={css.label}>
              Start time
            </label>
            <input
              id={startTimeId}
              type="time"
              step="1"
              className={css.input}
              value={startTime}
              disabled={isMutating || isStale}
              onChange={(event) => {
                setStartTime(event.target.value);
                setStartExactIso(null);
              }}
            />
          </div>
          {startAmbiguous && (
            <div className={css.field}>
              <label htmlFor={startDstId} className={css.label}>
                Start DST occurrence
              </label>
              <select
                id={startDstId}
                className={css.select}
                value={startDst}
                disabled={isMutating || isStale}
                onChange={(event) => {
                  setStartDst(event.target.value === "later" ? "later" : "earlier");
                  setStartExactIso(null);
                }}
              >
                <option value="earlier">Earlier (first occurrence)</option>
                <option value="later">Later (second occurrence)</option>
              </select>
            </div>
          )}
          <div className={css.field}>
            <label htmlFor={endDateId} className={css.label}>
              End date ({reportingTimeZone})
            </label>
            <input
              id={endDateId}
              type="date"
              className={css.input}
              value={endDate}
              disabled={isMutating || isStale}
              onChange={(event) => {
                setEndDate(event.target.value);
                setEndExactIso(null);
              }}
            />
          </div>
          <div className={css.field}>
            <label htmlFor={endTimeId} className={css.label}>
              End time
            </label>
            <input
              id={endTimeId}
              type="time"
              step="1"
              className={css.input}
              value={endTime}
              disabled={isMutating || isStale}
              onChange={(event) => {
                setEndTime(event.target.value);
                setEndExactIso(null);
              }}
            />
          </div>
          {endAmbiguous && (
            <div className={css.field}>
              <label htmlFor={endDstId} className={css.label}>
                End DST occurrence
              </label>
              <select
                id={endDstId}
                className={css.select}
                value={endDst}
                disabled={isMutating || isStale}
                onChange={(event) => {
                  setEndDst(event.target.value === "later" ? "later" : "earlier");
                  setEndExactIso(null);
                }}
              >
                <option value="earlier">Earlier (first occurrence)</option>
                <option value="later">Later (second occurrence)</option>
              </select>
            </div>
          )}
        </div>

        <div className={css.inlineRow}>
          <button
            type="button"
            className={css.secondaryButton}
            disabled={isMutating || isStale || !rangeValid || !hasCompleteEvidence}
            onClick={handleSnapToEvidence}
          >
            Snap to active evidence
          </button>
          <label className={css.checkboxLabel}>
            <input
              type="checkbox"
              checked={hidden}
              disabled={isMutating || isStale}
              onChange={(event) => setHidden(event.target.checked)}
            />
            <span>Hide active captures in Edited view</span>
          </label>
        </div>

        {hidden && blockPreviewMetrics !== null && (
          <p className={css.metaText} data-testid="work-block-hide-preview">
            Hiding excludes {formatExactDurationMs(blockPreviewMetrics.activeCapturedMs)} captured
            active time from Edited totals
            {blockPreviewMetrics.claimedEntryMs > 0
              ? ` (${formatExactDurationMs(blockPreviewMetrics.claimedEntryMs)} claimed entries stay visible)`
              : ""}
            {blockPreviewMetrics.idleMsClaimed > 0
              ? ` while keeping ${formatExactDurationMs(blockPreviewMetrics.idleMsClaimed)} idle exact`
              : ""}
            .
          </p>
        )}

        {(errorMessage !== null || (mutationError !== null && !isStale)) && (
          <div className={css.errorBox} role="alert" data-testid="work-block-error">
            <p className={css.errorText}>{errorMessage ?? mutationError?.message}</p>
            {mutationError?.conflicts !== undefined && mutationError.conflicts.length > 0 && (
              <p className={css.metaText}>
                Conflicts with:{" "}
                {mutationError.conflicts
                  .map(
                    (c) =>
                      `${c.label} (${formatLocalDateTimePreview(c.start, reportingTimeZone, localDate)}–${formatLocalDateTimePreview(c.end, reportingTimeZone, localDate)})`,
                  )
                  .join(", ")}
              </p>
            )}
          </div>
        )}

        {resizeBlockedByMissingEvidence && (
          <p className={css.errorText} role="alert" data-testid="work-block-resize-blocked">
            Complete evidence is required before resizing a Work Block. Restore original start and
            end times to save metadata-only changes.
          </p>
        )}

        <div className={css.actions}>
          <button
            type="button"
            className={css.secondaryButton}
            disabled={isMutating}
            onClick={requestClose}
          >
            Cancel
          </button>
          <button
            type="button"
            className={css.primaryButton}
            disabled={isMutating || writesBlocked || !rangeValid || resizeBlockedByMissingEvidence}
            onClick={() => void handleSave()}
          >
            {target.mode === "create" ? "Save Work Block" : "Save changes"}
          </button>
        </div>

        {target.mode === "edit" && (
          <div className={css.lifecycleSection}>
            <details className={css.disclosure}>
              <summary>Split Work Block</summary>
              <div className={css.disclosureBody}>
                {!canSplitInitial ? (
                  <p className={css.metaText}>This Work Block is too short (&lt;2ms) to split.</p>
                ) : (
                  <>
                    <div className={css.grid}>
                      {spansMultipleDates && (
                        <div className={css.field}>
                          <label htmlFor={splitDateId} className={css.label}>
                            Split date ({reportingTimeZone})
                          </label>
                          <input
                            id={splitDateId}
                            type="date"
                            className={css.input}
                            value={splitDate}
                            disabled={isMutating || writesBlocked}
                            onChange={(event) => {
                              setSplitDate(event.target.value);
                              setSplitExactIso(null);
                            }}
                          />
                        </div>
                      )}
                      <div className={css.field}>
                        <label htmlFor={splitTimeId} className={css.label}>
                          Split at ({splitDate})
                        </label>
                        <input
                          id={splitTimeId}
                          type="time"
                          step="1"
                          className={css.input}
                          value={splitTime}
                          disabled={isMutating || writesBlocked}
                          onChange={(event) => {
                            setSplitTime(event.target.value);
                            setSplitExactIso(null);
                          }}
                        />
                      </div>
                      {splitAmbiguous && (
                        <div className={css.field}>
                          <label htmlFor={splitDstId} className={css.label}>
                            Split DST occurrence
                          </label>
                          <select
                            id={splitDstId}
                            className={css.select}
                            value={splitDst}
                            disabled={isMutating || writesBlocked}
                            onChange={(event) => {
                              setSplitDst(event.target.value === "later" ? "later" : "earlier");
                              setSplitExactIso(null);
                            }}
                          >
                            <option value="earlier">Earlier (first occurrence)</option>
                            <option value="later">Later (second occurrence)</option>
                          </select>
                        </div>
                      )}
                      <div className={css.field}>
                        <label htmlFor={splitLabelId} className={css.label}>
                          Second block label (optional)
                        </label>
                        <input
                          id={splitLabelId}
                          type="text"
                          className={css.input}
                          maxLength={200}
                          placeholder="Inherits current label if blank"
                          value={splitSecondLabel}
                          disabled={isMutating || writesBlocked}
                          onChange={(event) => setSplitSecondLabel(event.target.value)}
                        />
                      </div>
                    </div>
                    <div className={css.actions}>
                      <button
                        type="button"
                        className={css.secondaryButton}
                        disabled={isMutating || writesBlocked || !hasCompleteEvidence}
                        onClick={() => void handleSplit()}
                      >
                        Split block
                      </button>
                    </div>
                  </>
                )}
              </div>
            </details>

            {mergeCandidates.length > 0 && (
              <details
                className={css.disclosure}
                onToggle={(event) => setMergeSectionOpen(event.currentTarget.open)}
              >
                <summary>Merge with adjacent Work Block</summary>
                <div className={css.disclosureBody}>
                  {mergeCandidates.map((cand) => {
                    const otherLabel =
                      cand.other.label.trim().length > 0
                        ? cand.other.label.trim()
                        : "Unlabeled block";
                    const otherBounds = `${formatLocalDateTimePreview(cand.other.start, reportingTimeZone, localDate)} – ${formatLocalDateTimePreview(cand.other.end, reportingTimeZone, localDate)}`;
                    const noteTooLong = !cand.mergedNotePlan.ok;
                    const confirmed = !cand.requiresConfirm || mergeConfirmById[cand.other.id] === true;
                    return (
                      <div key={cand.other.id} className={css.mergeCandidate}>
                        <div className={css.inlineRow}>
                          <div>
                            <strong>{otherLabel}</strong>{" "}
                            <span className={css.metaText}>({otherBounds})</span>
                            <p className={css.metaText}>
                              {!cand.evidenceComplete
                                ? isLoadingFullEvidence
                                  ? "Loading complete evidence across both blocks and the gap…"
                                  : "Complete evidence across both blocks and their gap is unavailable; merge is disabled."
                                : cand.interveningActiveMs > 0
                                  ? `${formatExactMillisDuration(cand.interveningActiveMs)} of active activity sits between these blocks and will be absorbed.`
                                  : cand.gapMs > 0
                                    ? `${formatExactMillisDuration(cand.gapMs)} gap stays non-active — active time will not increase.`
                                    : "Adjacent blocks — active time stays exact."}
                              {cand.evidenceComplete && cand.metadataDiffers
                                ? " Uses current label/project/category above and preserves both notes."
                                : ""}
                            </p>
                          </div>
                          <button
                            type="button"
                            className={css.secondaryButton}
                            disabled={
                              isMutating ||
                              writesBlocked ||
                              !cand.evidenceComplete ||
                              noteTooLong ||
                              !confirmed
                            }
                            onClick={() =>
                              void handleMergeWith(
                                cand.other,
                                cand.suggestedLabel,
                                cand.mergedNotePlan,
                                cand.evidenceComplete,
                              )
                            }
                          >
                            Merge blocks
                          </button>
                        </div>
                        {noteTooLong && !cand.mergedNotePlan.ok && (
                          <p className={css.errorText} data-testid="work-block-merge-note-limit">
                            Combined notes ({String(cand.mergedNotePlan.combinedLength)} chars)
                            exceed the {String(cand.mergedNotePlan.maxLength)}-character limit.
                            Reveal and shorten your note above before merging.
                          </p>
                        )}
                        {cand.evidenceComplete && cand.requiresConfirm && (
                          <label
                            className={css.checkboxLabel}
                            data-testid="work-block-merge-confirm"
                          >
                            <input
                              type="checkbox"
                              checked={mergeConfirmById[cand.other.id] === true}
                              disabled={isMutating || isStale}
                              onChange={(event) =>
                                setMergeConfirmById((curr) => ({
                                  ...curr,
                                  [cand.other.id]: event.target.checked,
                                }))
                              }
                            />
                            <span>
                              {cand.interveningActiveMs > 0 && cand.hiddenDiffers
                                ? `Confirm absorbing ${formatExactMillisDuration(cand.interveningActiveMs)} intervening active time and setting merged visibility to ${hidden ? "hidden" : "visible"}.`
                                : cand.interveningActiveMs > 0
                                  ? `Confirm absorbing ${formatExactMillisDuration(cand.interveningActiveMs)} of intervening active work into this block.`
                                  : `Blocks differ in visibility — confirm merged block will be ${hidden ? "hidden" : "visible"}.`}
                            </span>
                          </label>
                        )}
                      </div>
                    );
                  })}
                </div>
              </details>
            )}

            <details className={css.disclosure}>
              <summary>Convert to claimed entry</summary>
              <div className={css.disclosureBody}>
                {liveConversionPreview !== null ? (
                  <>
                    <div className={css.warningBox} data-testid="work-block-conversion-preview">
                      <strong>
                        Active time: {formatExactMillisDuration(liveConversionPreview.blockActiveMs)}{" "}
                        → {formatExactMillisDuration(liveConversionPreview.claimedDurationMs)}
                        {formatConversionDeltaDetail(liveConversionPreview)}
                      </strong>
                      {liveConversionPreview.losesAttribution && (
                        <span>
                          App and website breakdown (
                          {liveConversionPreview.affectedTools.slice(0, 4).join(", ")}
                          {liveConversionPreview.affectedTools.length > 4 ? "…" : ""}) will become
                          Unattributed in Reports.
                        </span>
                      )}
                    </div>
                    <div className={css.field}>
                      <label htmlFor={convertLabelId} className={css.label}>
                        Claimed entry label (required)
                      </label>
                      <input
                        id={convertLabelId}
                        type="text"
                        className={css.input}
                        maxLength={200}
                        value={convertLabel}
                        disabled={isMutating || isStale}
                        onChange={(event) => setConvertLabel(event.target.value)}
                      />
                    </div>
                    <div className={css.actions}>
                      <button
                        type="button"
                        className={css.dangerButton}
                        disabled={isMutating || writesBlocked || convertLabel.trim().length === 0}
                        onClick={() => void handleConvert()}
                      >
                        Convert to claimed entry
                      </button>
                    </div>
                  </>
                ) : (
                  <p className={css.metaText}>
                    {isLoadingFullEvidence
                      ? "Loading complete evidence across the full block range before previewing conversion…"
                      : "Full evidence for this block's time range is required before converting to a claimed entry."}
                  </p>
                )}
              </div>
            </details>

            <details className={css.disclosure}>
              <summary>Remove Work Block</summary>
              <div className={css.disclosureBody}>
                <p className={css.metaText} data-testid="work-block-delete-preview">
                  Underlying captured activity returns to automatic session grouping.
                  {hasCompleteEvidence && exceptionCounts.totalCount > 0
                    ? ` ${String(exceptionCounts.totalCount)} interval ${exceptionCounts.totalCount === 1 ? "exception stays" : "exceptions stay"}.`
                    : ""}
                </p>
                <div className={css.actions}>
                  <button
                    type="button"
                    className={css.dangerButton}
                    disabled={isMutating || writesBlocked}
                    onClick={() => void handleDelete()}
                  >
                    Delete Work Block
                  </button>
                </div>
              </div>
            </details>
          </div>
        )}
      </div>
    </WorkspaceDialog>
  );
}
