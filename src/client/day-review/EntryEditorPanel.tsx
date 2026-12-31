import { useImperativeHandle, type RefObject, useEffect, useId, useRef, useState } from "react";
import type {
  CategoryV1,
  ConflictResolutionStrategyV1,
  ProjectV1,
  SavedTimelineEntryV1,
  SourceAnchorV1,
} from "../../contracts/index.ts";
import {
  checkMergeCompatibility,
  classifyCorrectionReason,
  computeMidpointInstantIso,
  formatDurationMs,
  formatExactLocalTimeInTimeZone,
  formatLocalDateTimePreview,
  formatLocalTimeInTimeZone,
  formatOrganizationLabel,
  getLocalDateTimeInputParts,
  isAmbiguousLocalWallTime,
  pickDefaultMergeTarget,
  planEntryConflictResolution,
  resolveLocalDateTimeToInstantIso,
  validateEntryDraftRange,
  validateSplitEntry,
  type DstDisambiguation,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { InlineAssignment, type AssignmentKind, type CreateAssignment } from "./InlineAssignment.tsx";
import { DayReviewIcon } from "./Icons.tsx";
import type { MutationError } from "./useDayReview.ts";

export interface DraftTimeOverride {
  readonly startDate: string;
  readonly startTime: string;
  readonly endDate: string;
  readonly endTime: string;
}

export type EntryEditorSession =
  | {
      readonly mode: "create";
      readonly originLabel: string;
      readonly initialLabel: string;
      readonly initialNote: string;
      readonly startDate: string;
      readonly startTime: string;
      readonly endDate: string;
      readonly endTime: string;
      readonly initialStartIso?: string;
      readonly initialEndIso?: string;
      readonly initialStartDst?: DstDisambiguation;
      readonly initialEndDst?: DstDisambiguation;
      readonly initialProjectId?: string | null;
      readonly initialCategoryId?: string | null;
    }
  | {
      readonly mode: "edit";
      readonly entry: SavedTimelineEntryV1;
      readonly overrideStartIso?: string;
      readonly overrideEndIso?: string;
      readonly overrideDraftTimes?: DraftTimeOverride;
      readonly hideNoteUntilRevealed?: boolean;
    }
  | {
      readonly mode: "correct";
      readonly originLabel: string;
      readonly initialLabel: string;
      readonly anchorStart: string;
      readonly anchorEnd: string;
      readonly overrideStartIso?: string;
      readonly overrideEndIso?: string;
      readonly overrideDraftTimes?: DraftTimeOverride;
      readonly initialProjectId?: string | null;
      readonly initialCategoryId?: string | null;
      readonly sourceAnchors: readonly SourceAnchorV1[];
    }
  | {
      readonly mode: "split";
      readonly entry: SavedTimelineEntryV1;
      readonly hideNoteUntilRevealed?: boolean;
    }
  | {
      readonly mode: "merge";
      readonly entry: SavedTimelineEntryV1;
    };

interface DraftGuard {
  readonly stale: boolean;
  readonly dirtyDraft: RefObject<boolean | null>;
  readonly onDismiss: () => void;
}

export interface EntryEditorPanelProps extends Omit<DraftGuard, "stale"> {
  readonly session: EntryEditorSession;
  readonly deviceId: string;
  readonly reportingTimeZone: string;
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly projects?: readonly ProjectV1[];
  readonly categories?: readonly CategoryV1[];
  readonly isMutating: boolean;
  readonly mutationError: MutationError | null;
  readonly onSaved: () => void;
  readonly onReload: () => void;
  readonly createProject: CreateAssignment;
  readonly createCategory: CreateAssignment;
  readonly clearError: () => void;
  readonly onCreate: (payload: {
    readonly deviceId: string;
    readonly label: string;
    readonly note: string;
    readonly start: string;
    readonly end: string;
    readonly projectId: string | null;
    readonly categoryId: string | null;
    readonly conflictResolution: ConflictResolutionStrategyV1;
  }) => Promise<boolean>;
  readonly onUpdate: (
    entryId: string,
    payload: {
      readonly label?: string;
      readonly note?: string;
      readonly start?: string;
      readonly end?: string;
      readonly projectId?: string | null;
      readonly categoryId?: string | null;
      readonly conflictResolution?: ConflictResolutionStrategyV1;
    },
  ) => Promise<boolean>;
  readonly onCorrect: (payload: {
    readonly deviceId: string;
    readonly label: string;
    readonly note: string;
    readonly anchorStart: string;
    readonly anchorEnd: string;
    readonly start: string;
    readonly end: string;
    readonly reason: "moved" | "resized";
    readonly projectId?: string | null;
    readonly categoryId?: string | null;
    readonly sourceAnchors: readonly SourceAnchorV1[];
    readonly conflictResolution: ConflictResolutionStrategyV1;
  }) => Promise<boolean>;
  readonly onSplit: (
    entryId: string,
    payload: {
      readonly splitAt: string;
      readonly secondLabel: string;
      readonly secondNote: string;
    },
  ) => Promise<boolean>;
  readonly onMerge: (payload: {
    readonly deviceId: string;
    readonly firstEntryId: string;
    readonly secondEntryId: string;
  }) => Promise<boolean>;
}

function StaleEntryWarning() {
  return <p className={styles.failedSaveBanner} role="alert">
    This entry changed or was deleted. Copy any changes you want to keep, then cancel and reopen the entry.
  </p>;
}

function FailedSaveBanner({
  error,
  reportingTimeZone,
  baseLocalDate,
  isMutating,
  onRetry,
  onRetryWithStrategy,
  onReload,
}: {
  readonly error: MutationError;
  readonly reportingTimeZone: string;
  readonly baseLocalDate?: string;
  readonly isMutating: boolean;
  readonly onRetry: () => void;
  readonly onRetryWithStrategy?: (strategy: ConflictResolutionStrategyV1) => void;
  readonly onReload: () => void;
}) {
  return (
    <div className={styles.failedSaveBanner} role="alert" data-testid="edit-error-banner">
      <div className={styles.failedSaveHeader}>
        <DayReviewIcon name="alert" />
        <strong>Save failed. Your draft is still here.</strong>
      </div>
      <p className={styles.failedSaveCopy}>
        {error.message}
        {error.code === "revision-conflict"
          ? " Latest day data was refreshed; select Retry save to apply your pending edit."
          : ""}
      </p>
      {error.conflicts !== undefined && error.conflicts.length > 0 && (
        <ul className={styles.conflictList}>
          {error.conflicts.map((conflict) => {
            const refDate = baseLocalDate ?? conflict.start.slice(0, 10);
            return (
              <li key={conflict.entryId}>
                <strong>{conflict.label}</strong> (
                {formatLocalDateTimePreview(conflict.start, reportingTimeZone, refDate)} –{" "}
                {formatLocalDateTimePreview(conflict.end, reportingTimeZone, refDate)})
              </li>
            );
          })}
        </ul>
      )}
      <div className={styles.editorActions}>
        <button
          type="button"
          className={styles.primaryButton}
          disabled={isMutating}
          onClick={onRetry}
        >
          Retry save
        </button>
        {error.code === "entry-conflict" && onRetryWithStrategy !== undefined && (
          <>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={isMutating}
              onClick={() => onRetryWithStrategy("trim-existing")}
            >
              Trim existing &amp; save
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={isMutating}
              onClick={() => onRetryWithStrategy("replace-existing")}
            >
              Replace existing &amp; save
            </button>
          </>
        )}
        {error.code === "revision-conflict" && (
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={isMutating}
            onClick={onReload}
          >
            Reload latest day
          </button>
        )}
      </div>
    </div>
  );
}

function CreateOrEditForm({
  session,
  deviceId,
  reportingTimeZone,
  savedEntries,
  projects,
  categories,
  createProject,
  createCategory,
  clearError,
  isMutating,
  mutationError,
  onSaved,
  onDismiss,
  dirtyDraft,
  stale,
  onReload,
  onCreate,
  onUpdate,
  onCorrect,
}: DraftGuard & {
  readonly session: Extract<EntryEditorSession, { readonly mode: "create" | "edit" | "correct" }>;
  readonly deviceId: string;
  readonly reportingTimeZone: string;
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly isMutating: boolean;
  readonly mutationError: MutationError | null;
  readonly onSaved: () => void;
  readonly onReload: () => void;
  readonly createProject: CreateAssignment;
  readonly createCategory: CreateAssignment;
  readonly clearError: () => void;
  readonly onCreate: EntryEditorPanelProps["onCreate"];
  readonly onUpdate: EntryEditorPanelProps["onUpdate"];
  readonly onCorrect: EntryEditorPanelProps["onCorrect"];
}) {
  const headingId = useId();
  const labelId = useId();
  const labelErrorId = useId();
  const rangeErrorId = useId();
  const startDateId = useId();
  const startTimeId = useId();
  const startDstId = useId();
  const endDateId = useId();
  const endTimeId = useId();
  const endDstId = useId();
  const [creating, setCreating] = useState<AssignmentKind | null>(null);
  const projectSelect = useRef<HTMLSelectElement>(null);
  const categorySelect = useRef<HTMLSelectElement>(null);
  const restoreSelect = useRef<AssignmentKind | null>(null);
  useEffect(() => {
    if (creating === null && !isMutating && restoreSelect.current) {
      const target = restoreSelect.current === "project" ? projectSelect : categorySelect;
      target.current?.focus();
      restoreSelect.current = null;
    }
  }, [creating, isMutating]);

  function closeCreation() {
    clearError();
    restoreSelect.current = creating;
    setCreating(null);
  }

  const projectIdField = useId();
  const categoryIdField = useId();
  const noteId = useId();
  const conflictId = useId();
  const labelInputRef = useRef<HTMLInputElement>(null);

  const initialFields = (() => {
    if (session.mode === "create") {
      return {
        label: session.initialLabel,
        note: session.initialNote,
        startDate: session.startDate,
        startTime: session.startTime,
        endDate: session.endDate,
        endTime: session.endTime,
        initialStartIso: session.initialStartIso,
        initialEndIso: session.initialEndIso,
        startDst: session.initialStartDst ?? ("earlier" as DstDisambiguation),
        endDst: session.initialEndDst ?? ("earlier" as DstDisambiguation),
      };
    }
    if (session.mode === "edit") {
      if (session.overrideDraftTimes !== undefined) {
        return {
          label: session.entry.label,
          note: session.entry.note,
          startDate: session.overrideDraftTimes.startDate,
          startTime: session.overrideDraftTimes.startTime,
          endDate: session.overrideDraftTimes.endDate,
          endTime: session.overrideDraftTimes.endTime,
          initialStartIso: undefined,
          initialEndIso: undefined,
          startDst: "earlier" as DstDisambiguation,
          endDst: "earlier" as DstDisambiguation,
        };
      }
      const effectiveStart = session.overrideStartIso ?? session.entry.start;
      const effectiveEnd = session.overrideEndIso ?? session.entry.end;
      const startParts = getLocalDateTimeInputParts(effectiveStart, reportingTimeZone);
      const endParts = getLocalDateTimeInputParts(effectiveEnd, reportingTimeZone);
      return {
        label: session.entry.label,
        note: session.entry.note,
        startDate: startParts.localDate,
        startTime: startParts.localTime,
        endDate: endParts.localDate,
        endTime: endParts.localTime,
        initialStartIso: effectiveStart,
        initialEndIso: effectiveEnd,
        startDst: startParts.dstOccurrence,
        endDst: endParts.dstOccurrence,
      };
    }
    if (session.overrideDraftTimes !== undefined) {
      return {
        label: session.initialLabel,
        note: "",
        startDate: session.overrideDraftTimes.startDate,
        startTime: session.overrideDraftTimes.startTime,
        endDate: session.overrideDraftTimes.endDate,
        endTime: session.overrideDraftTimes.endTime,
        initialStartIso: undefined,
        initialEndIso: undefined,
        startDst: "earlier" as DstDisambiguation,
        endDst: "earlier" as DstDisambiguation,
      };
    }
    const effectiveStart = session.overrideStartIso ?? session.anchorStart;
    const effectiveEnd = session.overrideEndIso ?? session.anchorEnd;
    const startParts = getLocalDateTimeInputParts(effectiveStart, reportingTimeZone);
    const endParts = getLocalDateTimeInputParts(effectiveEnd, reportingTimeZone);
    return {
      label: session.initialLabel,
      note: "",
      startDate: startParts.localDate,
      startTime: startParts.localTime,
      endDate: endParts.localDate,
      endTime: endParts.localTime,
      initialStartIso: effectiveStart,
      initialEndIso: effectiveEnd,
      startDst: startParts.dstOccurrence,
      endDst: endParts.dstOccurrence,
    };
  })();

  const [label, setLabel] = useState(initialFields.label);
  const [note, setNote] = useState(initialFields.note);
  const [noteRevealed, setNoteRevealed] = useState(
    !(
      session.mode === "edit" &&
      session.hideNoteUntilRevealed === true &&
      session.entry.note.trim().length > 0
    ),
  );
  const [startDate, setStartDate] = useState(initialFields.startDate);
  const [startTime, setStartTime] = useState(initialFields.startTime);
  const [startDst, setStartDst] = useState<DstDisambiguation>(initialFields.startDst);
  const [endDate, setEndDate] = useState(initialFields.endDate);
  const [endTime, setEndTime] = useState(initialFields.endTime);
  const [endDst, setEndDst] = useState<DstDisambiguation>(initialFields.endDst);
  const [startModified, setStartModified] = useState(false);
  const [endModified, setEndModified] = useState(false);
  const initialProjectId = (session.mode === "edit" ? session.entry.projectId : session.initialProjectId) ?? null;
  const initialCategoryId = (session.mode === "edit" ? session.entry.categoryId : session.initialCategoryId) ?? null;
  const [projectId, setProjectId] = useState(initialProjectId);
  const [categoryId, setCategoryId] = useState(initialCategoryId);
  const [conflictResolution, setConflictResolution] =
    useState<ConflictResolutionStrategyV1>("reject");
  const [submittedOnce, setSubmittedOnce] = useState(false);

  useEffect(() => {
    labelInputRef.current?.focus();
  }, []);

  const isStartAmbiguous = isAmbiguousLocalWallTime(startDate, startTime, reportingTimeZone);
  const isEndAmbiguous = isAmbiguousLocalWallTime(endDate, endTime, reportingTimeZone);

  const rangeCheck = validateEntryDraftRange({
    startDate,
    startTime,
    endDate,
    endTime,
    reportingTimeZone,
    startDisambiguation: startDst,
    endDisambiguation: endDst,
    ...(!startModified && initialFields.initialStartIso !== undefined
      ? { preservedStartIso: initialFields.initialStartIso }
      : {}),
    ...(!endModified && initialFields.initialEndIso !== undefined
      ? { preservedEndIso: initialFields.initialEndIso }
      : {}),
  });

  const excludeEntryId = session.mode === "edit" ? session.entry.id : undefined;
  const conflictPlan = rangeCheck.ok
    ? planEntryConflictResolution(
        savedEntries,
        deviceId,
        rangeCheck.startIso,
        rangeCheck.endIso,
        conflictResolution,
        excludeEntryId,
      )
    : null;

  const projectChanged = projectId !== initialProjectId;
  const categoryChanged = categoryId !== initialCategoryId;
  const timingChanged = startDate !== initialFields.startDate || startTime !== initialFields.startTime ||
    endDate !== initialFields.endDate || endTime !== initialFields.endTime ||
    startDst !== initialFields.startDst || endDst !== initialFields.endDst;
  useImperativeHandle(dirtyDraft, () => label !== initialFields.label || note !== initialFields.note ||
    timingChanged || projectChanged || categoryChanged || creating !== null);

  const trimmedLabel = label.trim();
  const hasBlockingConflict = conflictPlan !== null && !conflictPlan.ok;
  const canSubmit =
    !stale && creating === null && !isMutating && trimmedLabel.length > 0 && rangeCheck.ok && !hasBlockingConflict;

  async function submitWithStrategy(strategyOverride?: ConflictResolutionStrategyV1): Promise<void> {
    if (stale || creating !== null || isMutating) return;
    setSubmittedOnce(true);
    const chosenStrategy = strategyOverride ?? conflictResolution;
    if (strategyOverride !== undefined) {
      setConflictResolution(strategyOverride);
    }
    if (trimmedLabel.length === 0) {
      labelInputRef.current?.focus();
      return;
    }
    if (!rangeCheck.ok) {
      return;
    }

    const planForSubmit = planEntryConflictResolution(
      savedEntries,
      deviceId,
      rangeCheck.startIso,
      rangeCheck.endIso,
      chosenStrategy,
      excludeEntryId,
    );
    if (!planForSubmit.ok) {
      return;
    }

    let ok: boolean;
    if (session.mode === "create") {
      ok = await onCreate({
        deviceId,
        label: trimmedLabel,
        note,
        start: rangeCheck.startIso,
        end: rangeCheck.endIso,
        projectId,
        categoryId,
        conflictResolution: chosenStrategy,
      });
    } else if (session.mode === "edit") {
      const labelChanged = trimmedLabel !== session.entry.label;
      const noteChanged = note !== session.entry.note;
      const updateTiming = rangeCheck.startIso !== session.entry.start || rangeCheck.endIso !== session.entry.end;
      if (!labelChanged && !noteChanged && !projectChanged && !categoryChanged && !updateTiming) {
        onSaved();
        return;
      }
      ok = await onUpdate(session.entry.id, {
        ...(labelChanged ? { label: trimmedLabel } : {}),
        ...(noteChanged ? { note } : {}),
        ...(projectChanged ? { projectId } : {}),
        ...(categoryChanged ? { categoryId } : {}),
        ...(updateTiming
          ? {
              start: rangeCheck.startIso,
              end: rangeCheck.endIso,
              conflictResolution: chosenStrategy,
            }
          : {}),
      });
    } else {
      const reason = classifyCorrectionReason(
        session.anchorStart,
        session.anchorEnd,
        rangeCheck.startIso,
        rangeCheck.endIso,
      );
      const initialProject = session.initialProjectId ?? null;
      const initialCategory = session.initialCategoryId ?? null;
      const projectModified = projectId !== initialProject;
      const categoryModified = categoryId !== initialCategory;
      ok = await onCorrect({
        deviceId,
        label: trimmedLabel,
        note,
        anchorStart: session.anchorStart,
        anchorEnd: session.anchorEnd,
        start: rangeCheck.startIso,
        end: rangeCheck.endIso,
        reason,
        ...(projectModified || initialProject !== null ? { projectId } : {}),
        ...(categoryModified || initialCategory !== null ? { categoryId } : {}),
        sourceAnchors: session.sourceAnchors,
        conflictResolution: chosenStrategy,
      });
    }

    if (ok) {
      onSaved();
    }
  }

  let title = "New manual entry";
  let subtitle: string;
  if (session.mode === "create") {
    subtitle = `Times in ${reportingTimeZone}. This replaces covered time in Edited only.`;
  } else if (session.mode === "edit") {
    title = "Edit entry";
    subtitle = `Editing saved ${session.entry.kind === "correction" ? "correction" : "manual entry"} in ${reportingTimeZone}.`;
  } else {
    title = "Move or adjust captured interval";
    subtitle = `${session.originLabel} · ${reportingTimeZone}. Only Edited changes. You can restore the original interval.`;
  }

  return (
    <section
      className={styles.editorPanel}
      aria-labelledby={headingId}
      data-testid="entry-editor-panel"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          if (isMutating) return;
          if (creating !== null) closeCreation();
          else onDismiss();
        }
      }}
    >
      {stale && <StaleEntryWarning />}
      <div className={styles.editorHeader}>
        <div>
          <h2 id={headingId} className={styles.editorTitle}>
            {title}
          </h2>
          <p className={styles.editorSubtitle}>{subtitle}</p>
        </div>
        {rangeCheck.ok && (
          <span className={styles.durationBadge} data-testid="editor-duration-preview">
            Duration: {formatDurationMs(rangeCheck.durationMs)}
          </span>
        )}
      </div>

      {rangeCheck.ok &&
        (Date.parse(rangeCheck.startIso) % 1000 !== 0 || Date.parse(rangeCheck.endIso) % 1000 !== 0) && (
          <p className={styles.editorSubtitle}>
            {formatExactLocalTimeInTimeZone(rangeCheck.startIso, reportingTimeZone, { milliseconds: true })} to{" "}
            {formatExactLocalTimeInTimeZone(rangeCheck.endIso, reportingTimeZone, { milliseconds: true })}
            {rangeCheck.durationMs < 1000 && ` (${rangeCheck.durationMs} ms)`}. Editing a time sets it to whole seconds.
          </p>
        )}
      {creating === null && mutationError !== null && (
        <FailedSaveBanner
          error={mutationError}
          reportingTimeZone={reportingTimeZone}
          baseLocalDate={startDate}
          isMutating={isMutating}
          onRetry={() => void submitWithStrategy()}
          onRetryWithStrategy={(strategy) => void submitWithStrategy(strategy)}
          onReload={onReload}
        />
      )}

      <form
        className={styles.editorForm}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submitWithStrategy();
        }}
      >
        <fieldset className={styles.editorFieldset} disabled={isMutating}>
        <div className={styles.fieldGroup}>
          <label htmlFor={labelId} className={styles.fieldLabel}>
            Label
          </label>
          <input
            ref={labelInputRef}
            id={labelId}
            type="text"
            className={styles.textInput}
            placeholder="e.g., Design sync, Client phone call"
            value={label}
            maxLength={200}
            required
            aria-invalid={submittedOnce && trimmedLabel.length === 0}
            aria-describedby={trimmedLabel.length === 0 ? labelErrorId : undefined}
            onChange={(event) => setLabel(event.target.value)}
          />
          {trimmedLabel.length === 0 && (
            <p
              id={labelErrorId}
              className={submittedOnce ? styles.inlineError : styles.editorSubtitle}
              role={submittedOnce ? "alert" : "status"}
            >
              Enter a label to save this entry.
            </p>
          )}
        </div>

        <div className={styles.dateTimeGrid}>
          <div className={styles.fieldGroup}>
            <label htmlFor={startDateId} className={styles.fieldLabel}>
              Start date
            </label>
            <input
              id={startDateId}
              type="date"
              required
              aria-invalid={!rangeCheck.ok}
              aria-describedby={!rangeCheck.ok ? rangeErrorId : undefined}
              className={styles.textInput}
              value={startDate}
              onChange={(event) => {
                setStartDate(event.target.value);
                setStartModified(true);
              }}
            />
          </div>
          <div className={styles.fieldGroup}>
            <label htmlFor={startTimeId} className={styles.fieldLabel}>
              Start time
            </label>
            <input
              id={startTimeId}
              type="time"
              step="1"
              required
              aria-invalid={!rangeCheck.ok}
              aria-describedby={!rangeCheck.ok ? rangeErrorId : undefined}
              className={styles.textInput}
              value={startTime}
              onChange={(event) => {
                setStartTime(event.target.value);
                setStartModified(true);
              }}
            />
          </div>
          <div className={styles.fieldGroup}>
            <label htmlFor={endDateId} className={styles.fieldLabel}>
              End date
            </label>
            <input
              id={endDateId}
              type="date"
              required
              aria-invalid={!rangeCheck.ok}
              aria-describedby={!rangeCheck.ok ? rangeErrorId : undefined}
              className={styles.textInput}
              value={endDate}
              onChange={(event) => {
                setEndDate(event.target.value);
                setEndModified(true);
              }}
            />
          </div>
          <div className={styles.fieldGroup}>
            <label htmlFor={endTimeId} className={styles.fieldLabel}>
              End time
            </label>
            <input
              id={endTimeId}
              type="time"
              step="1"
              required
              aria-invalid={!rangeCheck.ok}
              aria-describedby={!rangeCheck.ok ? rangeErrorId : undefined}
              className={styles.textInput}
              value={endTime}
              onChange={(event) => {
                setEndTime(event.target.value);
                setEndModified(true);
              }}
            />
          </div>
        </div>

        {(isStartAmbiguous || isEndAmbiguous) && (
          <p className={styles.weekDstAlert} data-dst-status="ambiguous" role="status" data-testid="editor-dst-notice">
            Selected time falls inside a repeated daylight-saving fall-back hour in{" "}
            {reportingTimeZone}. Choose the earlier or later occurrence before saving.
          </p>
        )}

        {(isStartAmbiguous || isEndAmbiguous) && (
          <div className={styles.dateTimeGrid}>
            {isStartAmbiguous && (
              <div className={styles.fieldGroup}>
                <label htmlFor={startDstId} className={styles.fieldLabel}>
                  Start DST occurrence (repeated fall-back hour)
                </label>
                <select
                  id={startDstId}
                  className={styles.selectInput}
                  value={startDst}
                  onChange={(event) => {
                    setStartDst(event.target.value as DstDisambiguation);
                    setStartModified(true);
                  }}
                >
                  <option value="earlier">Earlier occurrence (before fall-back)</option>
                  <option value="later">Later occurrence (after fall-back)</option>
                </select>
              </div>
            )}
            {isEndAmbiguous && (
              <div className={styles.fieldGroup}>
                <label htmlFor={endDstId} className={styles.fieldLabel}>
                  End DST occurrence (repeated fall-back hour)
                </label>
                <select
                  id={endDstId}
                  className={styles.selectInput}
                  value={endDst}
                  onChange={(event) => {
                    setEndDst(event.target.value as DstDisambiguation);
                    setEndModified(true);
                  }}
                >
                  <option value="earlier">Earlier occurrence (before fall-back)</option>
                  <option value="later">Later occurrence (after fall-back)</option>
                </select>
              </div>
            )}
          </div>
        )}

        {!rangeCheck.ok && (
          <p
            id={rangeErrorId}
            className={styles.inlineError}
            role={submittedOnce ? "alert" : "status"}
            aria-live="polite"
            data-testid="editor-validation-error"
          >
            {rangeCheck.message}
          </p>
        )}

        {conflictPlan !== null && conflictPlan.conflicts.length > 0 && (
          <div
            className={styles.conflictPreview}
            role="status"
            aria-live="polite"
            data-testid="editor-conflict-preview"
          >
            <p className={styles.conflictHeading}>
              {conflictPlan.ok
                ? "Overlap resolution selected:"
                : "Conflict: this interval overlaps an existing saved entry:"}
            </p>
            <ul className={styles.conflictList}>
              {conflictPlan.conflicts.map((conflict) => (
                <li key={conflict.entryId}>
                  <strong>{conflict.label}</strong> (
                  {formatLocalDateTimePreview(conflict.start, reportingTimeZone, startDate)} –{" "}
                  {formatLocalDateTimePreview(conflict.end, reportingTimeZone, startDate)})
                </li>
              ))}
            </ul>
            <div className={styles.fieldGroup}>
              <label htmlFor={conflictId} className={styles.fieldLabel}>
                Conflict resolution
              </label>
              <select
                id={conflictId}
                className={styles.selectInput}
                value={conflictResolution}
                onChange={(event) =>
                  setConflictResolution(event.target.value as ConflictResolutionStrategyV1)
                }
              >
                <option value="reject">Block overlapping save (default)</option>
                <option value="trim-existing">Trim or split overlapping entries</option>
                <option value="replace-existing">Replace overlapping entries</option>
              </select>
            </div>
          </div>
        )}

        <div className={styles.orgEditorGrid}>
          <div className={styles.fieldGroup}>
            <div className={styles.assignmentHeading}>
              <label htmlFor={projectIdField} className={styles.fieldLabel}>Project</label>
              <button type="button" className={styles.addAssignment}
                disabled={creating !== null} onClick={() => { clearError(); setCreating("project"); }}>
                <DayReviewIcon name="plus" />New project
              </button>
            </div>
            <select
              ref={projectSelect}
              id={projectIdField}
              className={styles.selectInput}
              value={projectId ?? ""}
              onChange={(event) =>
                setProjectId(event.target.value === "" ? null : event.target.value)
              }
            >
              <option value="">Unassigned</option>
              {projects
                .filter((item) => item.archivedAt === null || item.id === projectId)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatOrganizationLabel(item)}
                  </option>
                ))}
            </select>
          </div>
          <div className={styles.fieldGroup}>
            <div className={styles.assignmentHeading}>
              <label htmlFor={categoryIdField} className={styles.fieldLabel}>Category</label>
              <button type="button" className={styles.addAssignment}
                disabled={creating !== null} onClick={() => { clearError(); setCreating("category"); }}>
                <DayReviewIcon name="plus" />New category
              </button>
            </div>
            <select
              ref={categorySelect}
              id={categoryIdField}
              className={styles.selectInput}
              value={categoryId ?? ""}
              onChange={(event) =>
                setCategoryId(event.target.value === "" ? null : event.target.value)
              }
            >
              <option value="">Unassigned</option>
              {categories
                .filter((item) => item.archivedAt === null || item.id === categoryId)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatOrganizationLabel(item)}
                  </option>
                ))}
            </select>
          </div>
        </div>

        {creating !== null && (
          <InlineAssignment
            kind={creating}
            busy={isMutating}
            error={mutationError?.message}
            create={creating === "project" ? createProject : createCategory}
            onSelect={(id) => {
              if (creating === "project") setProjectId(id);
              else setCategoryId(id);
              closeCreation();
            }}
            onCancel={closeCreation}
          />
        )}

        <div className={styles.fieldGroup}>
          {noteRevealed ? (
            <>
              <label htmlFor={noteId} className={styles.fieldLabel}>
                Notes (kept hidden until card is expanded)
              </label>
              <textarea
                id={noteId}
                className={styles.textArea}
                rows={2}
                maxLength={4000}
                placeholder="Optional context or meeting summary"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </>
          ) : (
            <>
              <span className={styles.fieldLabel}>
                Notes (kept hidden until card is expanded)
              </span>
              <div className={styles.editorActions}>
                <span className={styles.cardMetaText}>
                  Existing private note stays hidden and will be preserved unchanged unless
                  revealed.
                </span>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setNoteRevealed(true)}
                >
                  Show saved note
                </button>
              </div>
            </>
          )}
        </div>
        </fieldset>

        <div className={styles.editorActions}>
          <button type="submit" className={styles.primaryButton} disabled={!canSubmit}>
            {isMutating ? "Saving…" : session.mode === "edit" ? "Save changes" : "Save entry"}
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={isMutating}
            onClick={onDismiss}
          >
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}

function SplitEntryForm({
  entry,
  hideNoteUntilRevealed = false,
  reportingTimeZone,
  isMutating,
  mutationError,
  onSaved,
  onDismiss,
  dirtyDraft,
  stale,
  onReload,
  onSplit,
}: DraftGuard & {
  readonly entry: SavedTimelineEntryV1;
  readonly hideNoteUntilRevealed?: boolean;
  readonly reportingTimeZone: string;
  readonly isMutating: boolean;
  readonly mutationError: MutationError | null;
  readonly onSaved: () => void;
  readonly onReload: () => void;
  readonly onSplit: EntryEditorPanelProps["onSplit"];
}) {
  const headingId = useId();
  const splitDateId = useId();
  const splitTimeId = useId();
  const splitDstId = useId();
  const splitErrorId = useId();
  const secondLabelId = useId();
  const secondLabelErrorId = useId();
  const secondNoteId = useId();
  const splitTimeInputRef = useRef<HTMLInputElement>(null);

  const defaultMidIso = computeMidpointInstantIso(entry.start, entry.end);
  const midParts = getLocalDateTimeInputParts(defaultMidIso, reportingTimeZone);

  const [splitDate, setSplitDate] = useState(midParts.localDate);
  const [splitTime, setSplitTime] = useState(midParts.localTime);
  const [splitDst, setSplitDst] = useState<DstDisambiguation>(midParts.dstOccurrence);
  const [splitModified, setSplitModified] = useState(false);
  const [secondLabel, setSecondLabel] = useState(entry.label);
  const [secondNote, setSecondNote] = useState(entry.note);
  const [noteRevealed, setNoteRevealed] = useState(
    () => !(hideNoteUntilRevealed && entry.note.trim().length > 0),
  );

  useEffect(() => {
    splitTimeInputRef.current?.focus();
  }, []);

  const isSplitAmbiguous = isAmbiguousLocalWallTime(splitDate, splitTime, reportingTimeZone);

  const splitValidation = (() => {
    let splitAtIso: string;
    if (!splitModified) {
      splitAtIso = defaultMidIso;
    } else {
      try {
        splitAtIso = resolveLocalDateTimeToInstantIso(
          splitDate,
          splitTime,
          reportingTimeZone,
          splitDst,
        );
      } catch (error) {
        return {
          ok: false as const,
          message: error instanceof Error ? error.message : "Invalid split date or time.",
        };
      }
    }
    return validateSplitEntry(entry, splitAtIso);
  })();

  useImperativeHandle(dirtyDraft, () => splitDate !== midParts.localDate || splitTime !== midParts.localTime ||
    splitDst !== midParts.dstOccurrence || secondLabel !== entry.label || secondNote !== entry.note);
  const trimmedSecondLabel = secondLabel.trim();
  const canSubmit = !stale && !isMutating && splitValidation.ok && trimmedSecondLabel.length > 0;

  async function submitSplit(): Promise<void> {
    if (!canSubmit || !splitValidation.ok) {
      return;
    }
    const ok = await onSplit(entry.id, {
      splitAt: splitValidation.splitAtIso,
      secondLabel: trimmedSecondLabel,
      secondNote,
    });
    if (ok) {
      onSaved();
    }
  }

  return (
    <section
      className={styles.editorPanel}
      aria-labelledby={headingId}
      data-testid="entry-editor-panel"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          if (!isMutating) onDismiss();
        }
      }}
    >
      {stale && <StaleEntryWarning />}
      <div className={styles.editorHeader}>
        <div>
          <h2 id={headingId} className={styles.editorTitle}>
            Split entry &ldquo;{entry.label}&rdquo;
          </h2>
          <p className={styles.editorSubtitle}>
            Original range: {formatLocalTimeInTimeZone(entry.start, reportingTimeZone)} –{" "}
            {formatLocalTimeInTimeZone(entry.end, reportingTimeZone)} ({reportingTimeZone})
          </p>
        </div>
        {splitValidation.ok && (
          <span className={styles.durationBadge} data-testid="split-preview-badge">
            Part 1: {formatDurationMs(splitValidation.firstDurationMs)} · Part 2:{" "}
            {formatDurationMs(splitValidation.secondDurationMs)}
          </span>
        )}
      </div>

      {mutationError !== null && (
        <FailedSaveBanner
          error={mutationError}
          reportingTimeZone={reportingTimeZone}
          isMutating={isMutating}
          onRetry={() => void submitSplit()}
          onReload={onReload}
        />
      )}

      <form
        className={styles.editorForm}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submitSplit();
        }}
      >
        <fieldset className={styles.editorFieldset} disabled={isMutating}>
        <div className={styles.dateTimeGrid}>
          <div className={styles.fieldGroup}>
            <label htmlFor={splitDateId} className={styles.fieldLabel}>
              Split date
            </label>
            <input
              id={splitDateId}
              type="date"
              required
              aria-invalid={!splitValidation.ok}
              aria-describedby={!splitValidation.ok ? splitErrorId : undefined}
              className={styles.textInput}
              value={splitDate}
              onChange={(event) => {
                setSplitDate(event.target.value);
                setSplitModified(true);
              }}
            />
          </div>
          <div className={styles.fieldGroup}>
            <label htmlFor={splitTimeId} className={styles.fieldLabel}>
              Split time
            </label>
            <input
              ref={splitTimeInputRef}
              id={splitTimeId}
              type="time"
              step="1"
              required
              aria-invalid={!splitValidation.ok}
              aria-describedby={!splitValidation.ok ? splitErrorId : undefined}
              className={styles.textInput}
              value={splitTime}
              onChange={(event) => {
                setSplitTime(event.target.value);
                setSplitModified(true);
              }}
            />
          </div>
          {isSplitAmbiguous && (
            <div className={styles.fieldGroup}>
              <label htmlFor={splitDstId} className={styles.fieldLabel}>
                Split DST occurrence
              </label>
              <select
                id={splitDstId}
                className={styles.selectInput}
                value={splitDst}
                onChange={(event) => {
                  setSplitDst(event.target.value as DstDisambiguation);
                  setSplitModified(true);
                }}
              >
                <option value="earlier">Earlier occurrence (before fall-back)</option>
                <option value="later">Later occurrence (after fall-back)</option>
              </select>
            </div>
          )}
        </div>

        {!splitValidation.ok && (
          <p
            id={splitErrorId}
            className={styles.inlineError}
            role="status"
            aria-live="polite"
            data-testid="editor-validation-error"
          >
            {splitValidation.message}
          </p>
        )}

        <div className={styles.fieldGroup}>
          <label htmlFor={secondLabelId} className={styles.fieldLabel}>
            Second interval label
          </label>
          <input
            id={secondLabelId}
            type="text"
            required
            aria-invalid={trimmedSecondLabel.length === 0}
            aria-describedby={trimmedSecondLabel.length === 0 ? secondLabelErrorId : undefined}
            className={styles.textInput}
            value={secondLabel}
            maxLength={200}
            onChange={(event) => setSecondLabel(event.target.value)}
          />
          {trimmedSecondLabel.length === 0 && (
            <p id={secondLabelErrorId} className={styles.inlineError} role="status" aria-live="polite">
              Second interval label must not be empty.
            </p>
          )}
        </div>

        <div className={styles.fieldGroup}>
          {noteRevealed ? (
            <>
              <label htmlFor={secondNoteId} className={styles.fieldLabel}>
                Second interval notes
              </label>
              <textarea
                id={secondNoteId}
                className={styles.textArea}
                rows={2}
                maxLength={4000}
                value={secondNote}
                onChange={(event) => setSecondNote(event.target.value)}
              />
            </>
          ) : (
            <>
              <span className={styles.fieldLabel}>Second interval notes</span>
              <div className={styles.editorActions}>
                <span className={styles.cardMetaText}>
                  Existing private note stays hidden and will be copied to the second half unless
                  revealed.
                </span>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => setNoteRevealed(true)}
                >
                  Show saved note
                </button>
              </div>
            </>
          )}
        </div>
        </fieldset>

        <div className={styles.editorActions}>
          <button type="submit" className={styles.primaryButton} disabled={!canSubmit}>
            {isMutating ? "Splitting…" : "Confirm split"}
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={isMutating}
            onClick={onDismiss}
          >
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}

function MergeEntriesForm({
  entry,
  deviceId,
  reportingTimeZone,
  savedEntries,
  isMutating,
  mutationError,
  onSaved,
  onDismiss,
  dirtyDraft,
  stale,
  onReload,
  onMerge,
}: DraftGuard & {
  readonly entry: SavedTimelineEntryV1;
  readonly deviceId: string;
  readonly reportingTimeZone: string;
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly isMutating: boolean;
  readonly mutationError: MutationError | null;
  readonly onSaved: () => void;
  readonly onReload: () => void;
  readonly onMerge: EntryEditorPanelProps["onMerge"];
}) {
  const headingId = useId();
  const targetId = useId();
  const mergeErrorId = useId();
  const selectRef = useRef<HTMLSelectElement>(null);

  const candidates = savedEntries.filter((candidate) => candidate.id !== entry.id);
  const defaultTarget = pickDefaultMergeTarget(entry, savedEntries);

  const [selectedTargetId, setSelectedTargetId] = useState(defaultTarget?.id ?? "");

  useEffect(() => {
    selectRef.current?.focus();
  }, []);

  useImperativeHandle(dirtyDraft, () => selectedTargetId !== (defaultTarget?.id ?? ""));
  const targetEntry = candidates.find((candidate) => candidate.id === selectedTargetId) ?? null;
  const compatibility =
    targetEntry !== null ? checkMergeCompatibility(entry, targetEntry, savedEntries) : null;

  const canSubmit = !stale && !isMutating && compatibility !== null && compatibility.ok;

  async function submitMerge(): Promise<void> {
    if (!canSubmit || targetEntry === null) {
      return;
    }
    const ok = await onMerge({
      deviceId,
      firstEntryId: entry.id,
      secondEntryId: targetEntry.id,
    });
    if (ok) {
      onSaved();
    }
  }

  return (
    <section
      className={styles.editorPanel}
      aria-labelledby={headingId}
      data-testid="entry-editor-panel"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          if (!isMutating) onDismiss();
        }
      }}
    >
      {stale && <StaleEntryWarning />}
      <div className={styles.editorHeader}>
        <div>
          <h2 id={headingId} className={styles.editorTitle}>
            Merge &ldquo;{entry.label}&rdquo;
          </h2>
          <p className={styles.editorSubtitle}>
            Selected: {formatLocalTimeInTimeZone(entry.start, reportingTimeZone)} –{" "}
            {formatLocalTimeInTimeZone(entry.end, reportingTimeZone)} ({reportingTimeZone})
          </p>
        </div>
        {compatibility !== null && compatibility.ok && (
          <span className={styles.durationBadge} data-testid="merge-preview-badge">
            Merged: {formatDurationMs(compatibility.mergedDurationMs)}
          </span>
        )}
      </div>

      {mutationError !== null && (
        <FailedSaveBanner
          error={mutationError}
          reportingTimeZone={reportingTimeZone}
          isMutating={isMutating}
          onRetry={() => void submitMerge()}
          onReload={onReload}
        />
      )}

      <form
        className={styles.editorForm}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submitMerge();
        }}
      >
        <fieldset className={styles.editorFieldset} disabled={isMutating}>
        <div className={styles.fieldGroup}>
          <label htmlFor={targetId} className={styles.fieldLabel}>
            Merge with entry
          </label>
          <select
            ref={selectRef}
            id={targetId}
            aria-invalid={compatibility !== null && !compatibility.ok}
            aria-describedby={compatibility !== null && !compatibility.ok ? mergeErrorId : undefined}
            className={styles.selectInput}
            value={selectedTargetId}
            onChange={(event) => setSelectedTargetId(event.target.value)}
          >
            {candidates.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>
                {candidate.label} ({formatLocalTimeInTimeZone(candidate.start, reportingTimeZone)} –{" "}
                {formatLocalTimeInTimeZone(candidate.end, reportingTimeZone)})
              </option>
            ))}
          </select>
        </div>

        {compatibility !== null && !compatibility.ok && (
          <div
            id={mergeErrorId}
            className={styles.conflictPreview}
            role="status"
            aria-live="polite"
            data-testid="merge-incompatible-alert"
          >
            <p className={styles.conflictHeading}>Entries cannot be merged yet:</p>
            <ul className={styles.conflictList}>
              {compatibility.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
          </div>
        )}

        {compatibility !== null && compatibility.ok && (
          <p className={styles.editorPreviewNote} data-testid="merge-compatible-summary">
            Resulting entry: <strong>{compatibility.label}</strong> (
            {formatLocalTimeInTimeZone(compatibility.mergedStart, reportingTimeZone)} –{" "}
            {formatLocalTimeInTimeZone(compatibility.mergedEnd, reportingTimeZone)}
            {compatibility.gapMs > 0
              ? `, absorbing a ${formatDurationMs(compatibility.gapMs)} gap between them`
              : ", adjacent intervals"}
            ).
          </p>
        )}
        </fieldset>

        <div className={styles.editorActions}>
          <button type="submit" className={styles.primaryButton} disabled={!canSubmit}>
            {isMutating ? "Merging…" : "Confirm merge"}
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={isMutating}
            onClick={onDismiss}
          >
            Cancel
          </button>
        </div>
      </form>
    </section>
  );
}

function entryChanged(original: SavedTimelineEntryV1, entries: readonly SavedTimelineEntryV1[]) {
  const latest = entries.find((entry) => entry.id === original.id);
  return !latest || latest.updatedAt !== original.updatedAt || latest.label !== original.label ||
    latest.note !== original.note || latest.start !== original.start || latest.end !== original.end ||
    latest.categoryId !== original.categoryId || latest.projectId !== original.projectId;
}

export function EntryEditorPanel(props: EntryEditorPanelProps) {
  // Catalog writes can refresh the revision while this form still holds the old entry.
  const stale = "entry" in props.session && entryChanged(props.session.entry, props.savedEntries);
  const guard = { stale, dirtyDraft: props.dirtyDraft, onDismiss: props.onDismiss };
  const mutationError = stale ? null : props.mutationError;
  if (props.session.mode === "split") {
    return (
      <SplitEntryForm
        entry={props.session.entry}
        {...(props.session.hideNoteUntilRevealed !== undefined
          ? { hideNoteUntilRevealed: props.session.hideNoteUntilRevealed }
          : {})}
        reportingTimeZone={props.reportingTimeZone}
        isMutating={props.isMutating}
        mutationError={mutationError}
        {...guard}
        onSaved={props.onSaved}
        onReload={props.onReload}
        onSplit={props.onSplit}
      />
    );
  }

  if (props.session.mode === "merge") {
    return (
      <MergeEntriesForm
        entry={props.session.entry}
        deviceId={props.deviceId}
        reportingTimeZone={props.reportingTimeZone}
        savedEntries={props.savedEntries}
        isMutating={props.isMutating}
        mutationError={mutationError}
        {...guard}
        onSaved={props.onSaved}
        onReload={props.onReload}
        onMerge={props.onMerge}
      />
    );
  }

  return (
    <CreateOrEditForm
      session={props.session}
      deviceId={props.deviceId}
      reportingTimeZone={props.reportingTimeZone}
      savedEntries={props.savedEntries}
      projects={props.projects ?? []}
      categories={props.categories ?? []}
      isMutating={props.isMutating}
      mutationError={mutationError}
      {...guard}
      onSaved={props.onSaved}
      onReload={props.onReload}
      createProject={props.createProject}
      createCategory={props.createCategory}
      clearError={props.clearError}
      onCreate={props.onCreate}
      onUpdate={props.onUpdate}
      onCorrect={props.onCorrect}
    />
  );
}
