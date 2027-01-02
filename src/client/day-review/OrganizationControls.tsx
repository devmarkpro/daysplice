import { OrganizationPicker } from "./OrganizationPicker.tsx";
import { useId, type ReactNode } from "react";
import type {
  CategoryV1,
  ProjectV1,
  SpanAssignmentExplanationV1,
} from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatOrganizationLabel,
  hasActiveOrganizationFilter,
  UNASSIGNED_FILTER_VALUE,
  type FieldAssignmentSource,
  type TimelineOrganizationFilter,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { getOrganizationColorStyle, getOrganizationToneVar } from "./organizationColors.ts";

export interface OrganizationTagBadgesProps {
  readonly project: ProjectV1 | undefined;
  readonly category: CategoryV1 | undefined;
  readonly showOverrideBadge?: boolean;
  readonly compact?: boolean;
}

export function OrganizationTagBadges({
  project,
  category,
  showOverrideBadge = false,
  compact = false,
}: OrganizationTagBadgesProps) {
  if (project === undefined && category === undefined && !showOverrideBadge) {
    return null;
  }

  return (
    <span className={compact ? styles.orgBadgeRowCompact : styles.orgBadgeRow}>
      {category !== undefined && (
        <span
          className={styles.orgCategoryBadge}
          data-testid="org-category-badge"
          style={getOrganizationColorStyle(category.color)}
        >
          <span className={styles.orgSwatch} aria-hidden="true" />
          <span className={styles.orgBadgeLabel}>{formatOrganizationLabel(category)}</span>
        </span>
      )}
      {project !== undefined && (
        <span className={styles.orgProjectBadge} data-testid="org-project-badge">
          <span
            className={styles.orgSwatch}
            aria-hidden="true"
            style={{ background: getOrganizationToneVar(project.color) }}
          />
          <span className={styles.orgBadgeLabel}>{formatOrganizationLabel(project)}</span>
        </span>
      )}
      {showOverrideBadge && (
        <span className={styles.orgOverrideBadge} data-testid="org-override-badge">
          Manual override
        </span>
      )}
    </span>
  );
}

export function AssignmentExplanationDetails({
  explanation,
}: {
  readonly explanation: SpanAssignmentExplanationV1 | undefined;
}) {
  if (explanation === undefined) {
    return null;
  }
  const hasDetail =
    explanation.project.source !== "unassigned" || explanation.category.source !== "unassigned";
  if (!hasDetail) {
    return null;
  }

  return (
    <dl className={styles.assignmentExplanation} data-testid="assignment-explanation">
      <div>
        <dt>Project:</dt>
        <dd>{explanation.project.reason}</dd>
      </div>
      <div>
        <dt>Category:</dt>
        <dd>{explanation.category.reason}</dd>
      </div>
    </dl>
  );
}

export interface OrganizationAssignmentControlsProps {
  readonly itemLabel: string;
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly projectSource?: FieldAssignmentSource;
  readonly categorySource?: FieldAssignmentSource;
  readonly isCapturedSpan: boolean;
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly disabled: boolean;
  readonly onChangeProject: (nextProjectId: string | null) => void;
  readonly onChangeCategory: (nextCategoryId: string | null) => void;
  readonly onResetToAutomatic?: () => void;
}

export function OrganizationAssignmentControls({
  itemLabel,
  projectId,
  categoryId,
  projectSource = "unassigned",
  categorySource = "unassigned",
  isCapturedSpan,
  projects,
  categories,
  disabled,
  onChangeProject,
  onChangeCategory,
  onResetToAutomatic,
}: OrganizationAssignmentControlsProps) {
  const projectSelectId = useId();
  const categorySelectId = useId();
  const hasManualOverride =
    isCapturedSpan && (projectSource === "manual" || categorySource === "manual");

  return (
    <div
      className={styles.assignmentRow}
      role="group"
      aria-label={`Project and category assignment for ${itemLabel}`}
      data-testid="organization-assignment-controls"
    >
      <div className={styles.assignmentField}>
        <label htmlFor={projectSelectId} className={styles.assignmentLabel}>
          Project
        </label>
        <OrganizationPicker id={projectSelectId} kind="project" items={projects}
          label={`Project for ${itemLabel}`} value={projectId ?? ""} disabled={disabled}
          onChange={(id) => onChangeProject(id || null)} />
      </div>

      <div className={styles.assignmentField}>
        <label htmlFor={categorySelectId} className={styles.assignmentLabel}>
          Category
        </label>
        <OrganizationPicker id={categorySelectId} kind="category" items={categories}
          label={`Category for ${itemLabel}`} value={categoryId ?? ""} disabled={disabled}
          onChange={(id) => onChangeCategory(id || null)} />
      </div>

      {isCapturedSpan && (
        <div className={styles.assignmentOverrideNote}>
          {hasManualOverride ? (
            <>
              <span className={styles.orgOverrideBadge}>Edited override only</span>
              {onResetToAutomatic !== undefined && (
                <button
                  type="button"
                  className={styles.nudgeButton}
                  disabled={disabled}
                  onClick={onResetToAutomatic}
                >
                  Reset to automatic
                </button>
              )}
              <span className={styles.metaText}>
                Clear the manual override to resume automatic rule classification.
              </span>
            </>
          ) : (
            <span className={styles.metaText}>
              Assigning stores an Edited field override without creating a manual time entry.
            </span>
          )}
        </div>
      )}
    </div>
  );
}

export interface OrganizationFilterBarProps {
  readonly savedViews?: ReactNode;
  readonly collapsed?: boolean;
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly filter: TimelineOrganizationFilter;
  readonly matchingDurationMs: number;
  readonly onChangeProjectFilter: (projectId: string | null) => void;
  readonly onChangeCategoryFilter: (categoryId: string | null) => void;
  readonly onClearFilters: () => void;
}

export function OrganizationFilterBar({
  savedViews,
  collapsed = false,
  projects,
  categories,
  filter,
  matchingDurationMs,
  onChangeProjectFilter,
  onChangeCategoryFilter,
  onClearFilters,
}: OrganizationFilterBarProps) {
  const projectFilterId = useId();
  const categoryFilterId = useId();
  const isFiltered = hasActiveOrganizationFilter(filter);

  return (
    <div
      className={styles.filterBar}
      role="region"
      aria-label="Filter timeline by project and category"
      data-testid="organization-filter-bar"
      data-collapsed={collapsed}
    >
      <div className={styles.filterControlGroup}>
        <label htmlFor={projectFilterId} className={styles.filterLabel}>
          Project
        </label>
        <OrganizationPicker id={projectFilterId} kind="project" items={projects} filter
          label="Filter by project" value={filter.projectId ?? ""}
          options={[{ value: "", label: "All projects" }, { value: UNASSIGNED_FILTER_VALUE, label: "Unassigned" }]}
          onChange={(id) => onChangeProjectFilter(id || null)} />
      </div>

      <div className={styles.filterControlGroup}>
        <label htmlFor={categoryFilterId} className={styles.filterLabel}>
          Category
        </label>
        <OrganizationPicker id={categoryFilterId} kind="category" items={categories} filter
          label="Filter by category" value={filter.categoryId ?? ""}
          options={[{ value: "", label: "All categories" }, { value: UNASSIGNED_FILTER_VALUE, label: "Unassigned" }]}
          onChange={(id) => onChangeCategoryFilter(id || null)} />
      </div>

      {!collapsed && savedViews}
      {isFiltered && (
        <div className={styles.filterSummary} data-testid="organization-filter-summary">
          <span className={styles.metaText}>
            Matching active: <strong>{formatDurationMs(matchingDurationMs)}</strong>
          </span>
          <button
            type="button"
            className={styles.nudgeButton}
            onClick={onClearFilters}
          >
            Clear filters
          </button>
        </div>
      )}
    </div>
  );
}
