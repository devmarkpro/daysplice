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
  formatOrganizationLabel,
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

function buildOptions<
  T extends { readonly id: string; readonly name: string; readonly archivedAt: string | null },
>(items: readonly T[], summary: FieldSelectionSummary): T[] {
  const referencedIds = new Set(
    summary.breakdown.map((item) => item.value).filter((value): value is string => value !== null),
  );
  return items.filter((item) => item.archivedAt === null || referencedIds.has(item.id));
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
  const substantiveUnknownMs = Math.max(0, plan.unchangedUnknownMs - plan.seamCount);
  if (substantiveUnknownMs > 0) {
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

  const currentProjectSelect =
    draft !== null && draft.signature === planSignature
      ? draft.projectSelect
      : defaultSelectValue(plan.projectSummary);
  const currentCategorySelect =
    draft !== null && draft.signature === planSignature
      ? draft.categorySelect
      : defaultSelectValue(plan.categorySummary);
  const currentProjectOnlyUnassigned =
    draft !== null && draft.signature === planSignature ? draft.projectOnlyUnassigned : false;
  const currentCategoryOnlyUnassigned =
    draft !== null && draft.signature === planSignature ? draft.categoryOnlyUnassigned : false;

  const updateDraft = (patch: Partial<Omit<DraftState, "signature">>) => {
    setDraft({
      signature: planSignature,
      projectSelect: patch.projectSelect ?? currentProjectSelect,
      categorySelect: patch.categorySelect ?? currentCategorySelect,
      projectOnlyUnassigned: patch.projectOnlyUnassigned ?? currentProjectOnlyUnassigned,
      categoryOnlyUnassigned: patch.categoryOnlyUnassigned ?? currentCategoryOnlyUnassigned,
    });
  };

  const projectOptions = useMemo(
    () => buildOptions(projects, plan.projectSummary),
    [projects, plan.projectSummary],
  );
  const categoryOptions = useMemo(
    () => buildOptions(categories, plan.categorySummary),
    [categories, plan.categorySummary],
  );

  const projectIntent = buildFieldIntent(
    currentProjectSelect,
    plan.projectSummary,
    currentProjectOnlyUnassigned,
  );
  const categoryIntent = buildFieldIntent(
    currentCategorySelect,
    plan.categorySummary,
    currentCategoryOnlyUnassigned,
  );

  const batchPlan = useMemo(
    () =>
      buildBatchAssignPlan({
        plan,
        project: projectIntent,
        category: categoryIntent,
        includeEntryIds: includedEntryIds,
        ...(contextSpans !== undefined ? { contextSpans } : {}),
      }),
    [plan, projectIntent, categoryIntent, includedEntryIds, contextSpans],
  );

  const canResetToAuto =
    plan.activeRuns.length > 0 &&
    (plan.projectSummary.hasManualOverride || plan.categorySummary.hasManualOverride);

  const hasClassifiableTargets = plan.activeRuns.length > 0 || includedEntryList.length > 0;

  const showProjectScopeToggle =
    plan.projectSummary.state === "mixed" &&
    currentProjectSelect !== "" &&
    currentProjectSelect !== KEEP_SENTINEL &&
    currentProjectSelect !== AUTO_SENTINEL &&
    plan.projectSummary.unassignedCount > 0 &&
    plan.projectSummary.unassignedCount < plan.projectSummary.totalCount;

  const showCategoryScopeToggle =
    plan.categorySummary.state === "mixed" &&
    currentCategorySelect !== "" &&
    currentCategorySelect !== KEEP_SENTINEL &&
    currentCategorySelect !== AUTO_SENTINEL &&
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
    if (batchPlan.isNoOp || batchPlan.exceedsLimit || isMutating) {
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
    if (!canResetToAuto || isMutating) {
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
              <select
                id={projectSelectId}
                aria-label={`Batch project for ${scopeLabel}`}
                className={css.select}
                value={currentProjectSelect}
                disabled={isMutating}
                onChange={(event) =>
                  updateDraft({
                    projectSelect: event.target.value,
                    projectOnlyUnassigned:
                      event.target.value === "" ||
                      event.target.value === KEEP_SENTINEL ||
                      event.target.value === AUTO_SENTINEL
                        ? false
                        : currentProjectOnlyUnassigned,
                  })
                }
              >
                {plan.projectSummary.state === "mixed" && (
                  <option value={KEEP_SENTINEL}>
                    Keep mixed ({String(plan.projectSummary.breakdown.length)})
                  </option>
                )}
                <option value="">Unassigned</option>
                {projectOptions.map((project) => (
                  <option key={project.id} value={project.id}>
                    {formatOrganizationLabel(project)}
                  </option>
                ))}
                {plan.activeRuns.length > 0 && plan.projectSummary.hasManualOverride && (
                  <option value={AUTO_SENTINEL}>Reset to automatic</option>
                )}
              </select>
            </div>

            <div className={css.field}>
              <label htmlFor={categorySelectId} className={css.fieldLabel}>
                Category
              </label>
              <select
                id={categorySelectId}
                aria-label={`Batch category for ${scopeLabel}`}
                className={css.select}
                value={currentCategorySelect}
                disabled={isMutating}
                onChange={(event) =>
                  updateDraft({
                    categorySelect: event.target.value,
                    categoryOnlyUnassigned:
                      event.target.value === "" ||
                      event.target.value === KEEP_SENTINEL ||
                      event.target.value === AUTO_SENTINEL
                        ? false
                        : currentCategoryOnlyUnassigned,
                  })
                }
              >
                {plan.categorySummary.state === "mixed" && (
                  <option value={KEEP_SENTINEL}>
                    Keep mixed ({String(plan.categorySummary.breakdown.length)})
                  </option>
                )}
                <option value="">Unassigned</option>
                {categoryOptions.map((category) => (
                  <option key={category.id} value={category.id}>
                    {formatOrganizationLabel(category)}
                  </option>
                ))}
                {plan.activeRuns.length > 0 && plan.categorySummary.hasManualOverride && (
                  <option value={AUTO_SENTINEL}>Reset to automatic</option>
                )}
              </select>
            </div>

            <div className={css.actions}>
              <button
                type="button"
                className={css.applyButton}
                disabled={isMutating || batchPlan.isNoOp || batchPlan.exceedsLimit}
                onClick={handleApply}
              >
                Apply
              </button>
              {canResetToAuto && (
                <button
                  type="button"
                  className={css.secondaryButton}
                  disabled={isMutating}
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
