import { OrganizationPicker } from "./OrganizationPicker.tsx";
import { useId, useMemo, useState, type ReactNode } from "react";
import type {
  BatchAssignEntryUpdateRequestV1,
  BatchAssignPinWorkBlockV1,
  BatchAssignRangeRequestV1,
  CategoryV1,
  ProjectV1,
} from "../../contracts/index.ts";
import {
  buildBatchAssignPlan,
  formatDurationMs,
  formatLocalDateTimePreview,
  SUB_SECOND_FLICKER_MS,
  type BatchFieldIntent,
  type EditedTimelineSpan,
  type FieldSelectionSummary,
  type RangeSelectionPlan,
} from "../../domain/index.ts";
import css from "./BatchAssignControls.module.css";

const KEEP_SENTINEL = "__keep__";
const AUTO_SENTINEL = "__auto__";

export interface BatchAssignSubmission {
  readonly ranges: readonly BatchAssignRangeRequestV1[];
  readonly entryUpdates: readonly BatchAssignEntryUpdateRequestV1[];
  readonly pinWorkBlock?: BatchAssignPinWorkBlockV1;
  readonly projectIntent: BatchFieldIntent;
  readonly categoryIntent: BatchFieldIntent;
  readonly successMessage: string;
}

export interface BatchAssignControlsProps {
  readonly heading: string;
  readonly scopeLabel: string;
  readonly variant: "inline" | "sticky";
  readonly plan: RangeSelectionPlan;
  readonly contextSpans?: readonly EditedTimelineSpan[];
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly isMutating: boolean;
  readonly includedEntryIds: ReadonlySet<string>;
  readonly showEntryOptIn?: boolean;
  readonly boundsLabel?: string;
  readonly onToggleEntryId?: ((entryId: string) => void) | undefined;
  readonly reportingTimeZone?: string;
  readonly localDate?: string;
  readonly selectedRowCount?: number;
  readonly readOnly?: boolean;
  readonly onSwitchToEdited?: (() => void) | undefined;
  readonly onApply: (submission: BatchAssignSubmission) => void;
  readonly onClearSelection?: (() => void) | undefined;
  readonly extraActions?: ReactNode;
  readonly extraNote?: string;
  readonly testId?: string;
}

interface DraftState {
  readonly signature: string;
  readonly projectSelect: string;
  readonly categorySelect: string;
  readonly projectOnlyUnassigned: boolean;
  readonly categoryOnlyUnassigned: boolean;
}

function defaultSelectValue(summary: FieldSelectionSummary): string {
  if (summary.state === "mixed") {
    return KEEP_SENTINEL;
  }
  return summary.uniformValue ?? "";
}

function batchOptions(summary: FieldSelectionSummary, hasCaptures: boolean) {
  const options = [{ value: "", label: "Unassigned" }];
  if (summary.state === "mixed") {
    options.unshift({ value: KEEP_SENTINEL, label: `Keep mixed (${summary.breakdown.length})` });
  }
  if (hasCaptures && summary.hasManualOverride) {
    options.push({ value: AUTO_SENTINEL, label: "Reset to automatic" });
  }
  return options;
}

function isAssignment(value: string) {
  return value !== "" && value !== KEEP_SENTINEL && value !== AUTO_SENTINEL;
}

function resolveDraftValue(
  value: string | undefined,
  summary: FieldSelectionSummary,
  catalog: readonly { id: string; archivedAt: string | null }[],
  refreshing: boolean,
) {
  // A just-created item is absent until refresh. After Undo it is gone for good.
  if (value === undefined) return defaultSelectValue(summary);
  if (refreshing || !isAssignment(value)) return value;
  return catalog.some((item) => item.id === value && item.archivedAt === null)
    ? value : defaultSelectValue(summary);
}

function buildFieldIntent(
  selectValue: string,
  summary: FieldSelectionSummary,
  onlyUnassigned: boolean,
): BatchFieldIntent {
  if (selectValue === KEEP_SENTINEL) {
    return { mode: "keep" };
  }
  if (selectValue === AUTO_SENTINEL) {
    return { mode: "reset-automatic" };
  }
  const targetValue = selectValue === "" ? null : selectValue;
  if (summary.state !== "mixed" && summary.uniformValue === targetValue) {
    return { mode: "keep" };
  }
  if (
    summary.state === "mixed" &&
    onlyUnassigned &&
    summary.unassignedCount > 0 &&
    summary.unassignedCount < summary.totalCount
  ) {
    return { mode: "only-unassigned", value: targetValue };
  }
  return { mode: "set-all", value: targetValue };
}

function buildSummaryParts(
  plan: RangeSelectionPlan,
  includedEntryCount: number,
  selectedRowCount: number | undefined,
): string[] {
  const parts: string[] = [];
  if (selectedRowCount !== undefined) {
    parts.push(`${String(selectedRowCount)} selected`);
  }
  if (plan.activeCaptureCount > 0) {
    const captureLabel =
      plan.activeCaptureCount === 1
        ? "1 active capture"
        : `${String(plan.activeCaptureCount)} active captures`;
    const runSuffix =
      plan.activeRuns.length > 1 ? ` (${String(plan.activeRuns.length)} runs)` : "";
    parts.push(`${captureLabel}${runSuffix}`);
    parts.push(`${formatDurationMs(plan.activeMs)} active`);
  }
  if (includedEntryCount > 0) {
    parts.push(
      includedEntryCount === 1 ? "1 saved entry" : `${String(includedEntryCount)} saved entries`,
    );
  }
  if (plan.seamCount > 0) {
    parts.push(
      plan.seamCount === 1 ? "1 seam excluded" : `${String(plan.seamCount)} seams excluded`,
    );
  }
  if (plan.unchangedIdleMs > 0) {
    parts.push(`${formatDurationMs(plan.unchangedIdleMs)} idle unchanged`);
  }
  // Watcher seams and sub-second flickers are noise the Day list folds away, so the summary leaves them out.
  const substantiveUnknownMs = Math.max(0, plan.unchangedUnknownMs - plan.seamCount);
  if (substantiveUnknownMs >= SUB_SECOND_FLICKER_MS) {
    parts.push(`${formatDurationMs(substantiveUnknownMs)} unknown unchanged`);
  }
  if (plan.unchangedHiddenMs > 0) {
    parts.push(`${formatDurationMs(plan.unchangedHiddenMs)} hidden unchanged`);
  }
  return parts;
}

export function BatchAssignControls({
  heading,
  scopeLabel,
  variant,
  plan,
  contextSpans,
  projects,
  categories,
  isMutating,
  includedEntryIds,
  showEntryOptIn = false,
  boundsLabel = "slot",
  onToggleEntryId,
  reportingTimeZone,
  localDate,
  selectedRowCount,
  readOnly = false,
  onSwitchToEdited,
  onApply,
  onClearSelection,
  extraActions,
  extraNote,
  testId,
}: BatchAssignControlsProps) {
  const projectSelectId = useId();
  const categorySelectId = useId();

  const includedEntryList = useMemo(
    () => plan.entries.filter((entry) => includedEntryIds.has(entry.entryId)),
    [plan.entries, includedEntryIds],
  );
  const includedKey = useMemo(
    () =>
      includedEntryList
        .map((entry) => entry.entryId)
        .sort()
        .join(","),
    [includedEntryList],
  );

  const planSignature = `${plan.fingerprint.digest}:${String(plan.activeCaptureCount)}:${plan.projectSummary.state}:${plan.projectSummary.uniformValue ?? ""}:${String(plan.projectSummary.hasManualOverride)}:${plan.categorySummary.state}:${plan.categorySummary.uniformValue ?? ""}:${String(plan.categorySummary.hasManualOverride)}:${includedKey}`;

  const [draft, setDraft] = useState<DraftState | null>(null);
  const [creationError, setCreationError] = useState(false);
  const writesBlocked = isMutating || creationError;

  const current = draft?.signature === planSignature ? draft : null;
  const currentProjectSelect = resolveDraftValue(current?.projectSelect, plan.projectSummary, projects, isMutating);
  const currentCategorySelect = resolveDraftValue(current?.categorySelect, plan.categorySummary, categories, isMutating);
  const currentProjectOnlyUnassigned = current?.projectSelect === currentProjectSelect && current.projectOnlyUnassigned;
  const currentCategoryOnlyUnassigned = current?.categorySelect === currentCategorySelect && current.categoryOnlyUnassigned;

  const updateDraft = (patch: Partial<Omit<DraftState, "signature">>) => {
    setDraft({
      signature: planSignature,
      projectSelect: patch.projectSelect ?? currentProjectSelect,
      categorySelect: patch.categorySelect ?? currentCategorySelect,
      projectOnlyUnassigned: patch.projectOnlyUnassigned ?? currentProjectOnlyUnassigned,
      categoryOnlyUnassigned: patch.categoryOnlyUnassigned ?? currentCategoryOnlyUnassigned,
    });
  };

  const { projectIntent, categoryIntent, batchPlan } = useMemo(() => {
    const projectIntent = buildFieldIntent(currentProjectSelect, plan.projectSummary, currentProjectOnlyUnassigned);
    const categoryIntent = buildFieldIntent(currentCategorySelect, plan.categorySummary, currentCategoryOnlyUnassigned);
    const batchPlan = buildBatchAssignPlan({
      plan,
      project: projectIntent,
      category: categoryIntent,
      includeEntryIds: includedEntryIds,
      ...(contextSpans !== undefined ? { contextSpans } : {}),
    });
    return { projectIntent, categoryIntent, batchPlan };
  }, [
    plan, currentProjectSelect, currentProjectOnlyUnassigned, currentCategorySelect,
    currentCategoryOnlyUnassigned, includedEntryIds, contextSpans,
  ]);

  const canResetToAuto =
    plan.activeRuns.length > 0 &&
    (plan.projectSummary.hasManualOverride || plan.categorySummary.hasManualOverride);

  const hasClassifiableTargets = plan.activeRuns.length > 0 || includedEntryList.length > 0;

  const showProjectScopeToggle =
    plan.projectSummary.state === "mixed" &&
    isAssignment(currentProjectSelect) &&
    plan.projectSummary.unassignedCount > 0 &&
    plan.projectSummary.unassignedCount < plan.projectSummary.totalCount;

  const showCategoryScopeToggle =
    plan.categorySummary.state === "mixed" &&
    isAssignment(currentCategorySelect) &&
    plan.categorySummary.unassignedCount > 0 &&
    plan.categorySummary.unassignedCount < plan.categorySummary.totalCount;

  const summaryParts = buildSummaryParts(plan, includedEntryList.length, selectedRowCount);

  if (readOnly) {
    return (
      <div
        className={css.readOnlyBar}
        role="region"
        aria-label={`Read-only notice for ${scopeLabel}`}
        data-testid={testId ?? "batch-assign-readonly"}
      >
        <span>
          Observed view is read-only. Switch to Edited to assign Project or Category across{" "}
          {scopeLabel}.
        </span>
        {onSwitchToEdited !== undefined && (
          <button
            type="button"
            className={css.secondaryButton}
            onClick={onSwitchToEdited}
          >
            Switch to Edited
          </button>
        )}
      </div>
    );
  }

  function handleApply() {
    if (batchPlan.isNoOp || batchPlan.exceedsLimit || writesBlocked) {
      return;
    }
    onApply({
      ranges: batchPlan.ranges.map((range) => ({
        start: range.start,
        end: range.end,
        ...(range.project !== undefined ? { project: range.project } : {}),
        ...(range.category !== undefined ? { category: range.category } : {}),
        ...(range.sourceAnchors.length > 0 ? { sourceAnchors: [...range.sourceAnchors] } : {}),
      })),
      entryUpdates: batchPlan.entryUpdates.map((item) => ({
        entryId: item.entryId,
        ...(item.projectId !== undefined ? { projectId: item.projectId } : {}),
        ...(item.categoryId !== undefined ? { categoryId: item.categoryId } : {}),
      })),
      projectIntent,
      categoryIntent,
      successMessage: `Updated assignments for ${scopeLabel} in Edited view.`,
    });
  }

  function handleResetToAuto() {
    if (!canResetToAuto || writesBlocked) {
      return;
    }
    const resetPlan = buildBatchAssignPlan({
      plan,
      project: { mode: "reset-automatic" },
      category: { mode: "reset-automatic" },
      includeEntryIds: new Set<string>(),
      ...(contextSpans !== undefined ? { contextSpans } : {}),
    });
    if (resetPlan.isNoOp || resetPlan.exceedsLimit) {
      return;
    }
    onApply({
      ranges: resetPlan.ranges.map((range) => ({
        start: range.start,
        end: range.end,
        ...(range.project !== undefined ? { project: range.project } : {}),
        ...(range.category !== undefined ? { category: range.category } : {}),
        ...(range.sourceAnchors.length > 0 ? { sourceAnchors: [...range.sourceAnchors] } : {}),
      })),
      entryUpdates: [],
      projectIntent: { mode: "reset-automatic" },
      categoryIntent: { mode: "reset-automatic" },
      successMessage: `Reset captured assignments for ${scopeLabel} to automatic.`,
    });
  }

  return (
    <div
      className={variant === "sticky" ? `${css.panel} ${css.sticky}` : css.panel}
      role="region"
      aria-label={`Batch assign ${scopeLabel}`}
      data-testid={testId ?? "batch-assign-controls"}
    >
      <div className={css.summaryRow}>
        <strong className={css.summaryTitle}>{heading}</strong>
        <p className={css.summaryMeta}>
          {summaryParts.length > 0 ? summaryParts.join(" · ") : "No classifiable intervals selected"}
        </p>
      </div>

      {hasClassifiableTargets ? (
        <>
          <div className={css.controlsRow}>
            <div className={css.field}>
              <label htmlFor={projectSelectId} className={css.fieldLabel}>
                Project
              </label>
              <OrganizationPicker id={projectSelectId} kind="project" items={projects}
                label={`Batch project for ${scopeLabel}`} disabled={isMutating} value={currentProjectSelect}
                onCreationError={setCreationError}
                options={batchOptions(plan.projectSummary, plan.activeRuns.length > 0)}
                onChange={(value) => updateDraft({
                  projectSelect: value, projectOnlyUnassigned: isAssignment(value) && currentProjectOnlyUnassigned,
                })} />
            </div>

            <div className={css.field}>
              <label htmlFor={categorySelectId} className={css.fieldLabel}>
                Category
              </label>
              <OrganizationPicker id={categorySelectId} kind="category" items={categories}
                label={`Batch category for ${scopeLabel}`} disabled={isMutating} value={currentCategorySelect}
                onCreationError={setCreationError}
                options={batchOptions(plan.categorySummary, plan.activeRuns.length > 0)}
                onChange={(value) => updateDraft({
                  categorySelect: value, categoryOnlyUnassigned: isAssignment(value) && currentCategoryOnlyUnassigned,
                })} />
            </div>

            <div className={css.actions}>
              <button
                type="button"
                className={css.applyButton}
                disabled={writesBlocked || batchPlan.isNoOp || batchPlan.exceedsLimit}
                onClick={handleApply}
              >
                Apply
              </button>
              {canResetToAuto && (
                <button
                  type="button"
                  className={css.secondaryButton}
                  disabled={writesBlocked}
                  onClick={handleResetToAuto}
                >
                  Reset to auto
                </button>
              )}
              {extraActions}
              {onClearSelection !== undefined && (
                <button
                  type="button"
                  className={css.secondaryButton}
                  disabled={isMutating}
                  onClick={onClearSelection}
                >
                  Clear
                </button>
              )}
            </div>
          </div>

          {extraNote !== undefined && <p className={css.note}>{extraNote}</p>}

          {(showProjectScopeToggle || showCategoryScopeToggle) && (
            <div className={css.scopeList}>
              {showProjectScopeToggle && (
                <label className={css.checkboxLabel}>
                  <input
                    type="checkbox"
                    checked={currentProjectOnlyUnassigned}
                    disabled={isMutating}
                    onChange={(event) =>
                      updateDraft({ projectOnlyUnassigned: event.target.checked })
                    }
                  />
                  <span>
                    Only unassigned projects ({String(plan.projectSummary.unassignedCount)} of{" "}
                    {String(plan.projectSummary.totalCount)})
                  </span>
                </label>
              )}
              {showCategoryScopeToggle && (
                <label className={css.checkboxLabel}>
                  <input
                    type="checkbox"
                    checked={currentCategoryOnlyUnassigned}
                    disabled={isMutating}
                    onChange={(event) =>
                      updateDraft({ categoryOnlyUnassigned: event.target.checked })
                    }
                  />
                  <span>
                    Only unassigned categories ({String(plan.categorySummary.unassignedCount)} of{" "}
                    {String(plan.categorySummary.totalCount)})
                  </span>
                </label>
              )}
              {(currentProjectOnlyUnassigned || currentCategoryOnlyUnassigned) && (
                <p className={css.note}>
                  Applies only to currently unassigned active captures; already-assigned captures
                  keep their current classification.
                </p>
              )}
            </div>
          )}

          {batchPlan.exceedsLimit && (
            <p className={css.warning} role="alert">
              Selection spans more than 200 separate runs or entries. Narrow the selection and
              retry.
            </p>
          )}
        </>
      ) : (
        <div className={css.actions}>
          <p className={css.note}>
            {showEntryOptIn && plan.entries.length > 0
              ? "Check a saved entry below to assign Project or Category to its full interval."
              : "Selected idle, unknown, or hidden intervals stay untouched."}
          </p>
          {extraActions}
          {onClearSelection !== undefined && (
            <button
              type="button"
              className={css.secondaryButton}
              disabled={isMutating}
              onClick={onClearSelection}
            >
              Clear
            </button>
          )}
        </div>
      )}

      {showEntryOptIn && plan.entries.length > 0 && onToggleEntryId !== undefined && (
        <div className={css.entryList} role="group" aria-label={`Saved entries in ${scopeLabel}`}>
          {plan.entries.map((entry) => {
            const checked = includedEntryIds.has(entry.entryId);
            const boundsText =
              reportingTimeZone !== undefined && localDate !== undefined
                ? `${formatLocalDateTimePreview(entry.start, reportingTimeZone, localDate)} – ${formatLocalDateTimePreview(entry.end, reportingTimeZone, localDate)}`
                : formatDurationMs(entry.durationMs);
            return (
              <label key={entry.entryId} className={css.checkboxLabel}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={isMutating}
                  onChange={() => onToggleEntryId(entry.entryId)}
                />
                <span>
                  Include saved entry <strong>{entry.label}</strong>{" "}
                  <span className={css.checkboxMeta}>
                    ({boundsText}
                    {entry.extendsBeyondBounds ? ` · extends beyond ${boundsLabel}` : ""})
                  </span>
                </span>
              </label>
            );
          })}
        </div>
      )}
    </div>
  );
}
