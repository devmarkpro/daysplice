import { useId } from "react";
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

function buildSelectableOptions<
  T extends { readonly id: string; readonly name: string; readonly archivedAt: string | null },
>(items: readonly T[], currentId: string | null): T[] {
  return items.filter((item) => item.archivedAt === null || item.id === currentId);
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
  const projectOptions = buildSelectableOptions(projects, projectId);
  const categoryOptions = buildSelectableOptions(categories, categoryId);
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
        <select
          id={projectSelectId}
          aria-label={`Project for ${itemLabel}`}
          className={styles.assignmentSelect}
          value={projectId ?? ""}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            onChangeProject(next === "" ? null : next);
          }}
        >
          <option value="">Unassigned</option>
          {projectOptions.map((project) => (
            <option key={project.id} value={project.id}>
              {formatOrganizationLabel(project)}
            </option>
          ))}
        </select>
      </div>

      <div className={styles.assignmentField}>
        <label htmlFor={categorySelectId} className={styles.assignmentLabel}>
          Category
        </label>
        <select
          id={categorySelectId}
          aria-label={`Category for ${itemLabel}`}
          className={styles.assignmentSelect}
          value={categoryId ?? ""}
          disabled={disabled}
          onChange={(event) => {
            const next = event.target.value;
            onChangeCategory(next === "" ? null : next);
          }}
        >
          <option value="">Unassigned</option>
          {categoryOptions.map((category) => (
            <option key={category.id} value={category.id}>
              {formatOrganizationLabel(category)}
            </option>
          ))}
        </select>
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
        <select
          id={projectFilterId}
          aria-label="Filter by project"
          className={styles.filterSelect}
          value={filter.projectId ?? ""}
          onChange={(event) => {
            const val = event.target.value;
            onChangeProjectFilter(val === "" ? null : val);
          }}
        >
          <option value="">All projects</option>
          <option value={UNASSIGNED_FILTER_VALUE}>Unassigned</option>
          {projects.map((project) => (
            <option key={project.id} value={project.id}>
              {formatOrganizationLabel(project)}
            </option>
          ))}
        </select>
      </div>

      <div className={styles.filterControlGroup}>
        <label htmlFor={categoryFilterId} className={styles.filterLabel}>
          Category
        </label>
        <select
          id={categoryFilterId}
          aria-label="Filter by category"
          className={styles.filterSelect}
          value={filter.categoryId ?? ""}
          onChange={(event) => {
            const val = event.target.value;
            onChangeCategoryFilter(val === "" ? null : val);
          }}
        >
          <option value="">All categories</option>
          <option value={UNASSIGNED_FILTER_VALUE}>Unassigned</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {formatOrganizationLabel(category)}
            </option>
          ))}
        </select>
      </div>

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
