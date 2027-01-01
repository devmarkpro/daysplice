import { OrganizationPicker } from "./OrganizationPicker.tsx";
import { AssignmentPanel } from "../ai/AssignmentPanel.tsx";
import type { AiDataApi } from "../ai/AiSettingsTabs.tsx";
import { WorkspaceDialog } from "./WorkspaceDialog.tsx";
import { useToolDismiss } from "./useToolDismiss.tsx";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  RULES_APPLY_SCOPE_WARNING,
  type AssignmentRuleConditionV1,
  type AssignmentRuleDraftInputV1,
  type AssignmentRuleFieldV1,
  type AssignmentRuleOperatorV1,
  type AssignmentRuleV1,
  type CategoryV1,
  type PreviewRulesRequestV1,
  type ProjectV1,
  type ReplaceRulesRequestV1,
  type RulesPreviewResponseV1,
  type RulesResponseV1,
} from "../../contracts/index.ts";
import {
  ASSIGNMENT_RULE_FIELDS,
  ASSIGNMENT_RULE_OPERATORS,
  buildRulesPreviewRangeQuery,
  evaluateAssignmentRules,
  formatDurationMs,
  isValidIsoDate,
  formatLocalDateInTimeZone,
  formatLocalDateTimePreview,
  formatOrganizationLabel,
  formatShortLocalDateLabel,
  validateAssignmentRuleset,
  type AssignmentRuleValidationIssue,
  type RulesPreviewScope,
} from "../../domain/index.ts";
import styles from "./DayReview.module.css";
import { DayReviewIcon } from "./Icons.tsx";

export interface RulesPanelProps {
  readonly aiData?: AiDataApi;
  readonly deviceId: string;
  readonly selectedDate: string;
  readonly reportingTimeZone: string;
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly isMutating: boolean;
  readonly isSaving: boolean;
  readonly rulesRefreshVersion: number;
  readonly onRetryCatalog?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly onLoadRules: (signal?: AbortSignal) => Promise<RulesResponseV1>;
  readonly onPreviewRules: (
    request: PreviewRulesRequestV1,
    signal?: AbortSignal,
  ) => Promise<RulesPreviewResponseV1>;
  readonly onApplyRules: (
    request: ReplaceRulesRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: RulesResponseV1 }
    | { readonly ok: false; readonly stalePreview: boolean; readonly message: string }
  >;
  /** A rule another view prepared, added after the saved rules so it still goes through the dry run. */
  readonly initialDraft?: AssignmentRuleDraftInputV1 | undefined;
  /** The range that prepared the draft, previewed instead of a single day. */
  readonly initialPreviewDates?: { readonly startDate: string; readonly endDate: string } | undefined;
  /** Called after an apply that still includes the prepared rule, with its saved name and the new revision. */
  readonly onInitialDraftApplied?: ((applied: { readonly ruleName: string; readonly revision: number }) => void) | undefined;
}

const FIELD_LABELS: Readonly<Record<AssignmentRuleFieldV1, string>> = {
  app: "App",
  title: "Window title",
  site: "Website host (site)",
  url: "Sanitized URL",
};

const OPERATOR_LABELS: Readonly<Record<AssignmentRuleOperatorV1, string>> = {
  equals: "Equals",
  contains: "Contains",
  "starts-with": "Starts with",
  "ends-with": "Ends with",
  "domain-matches": "Domain matches",
  glob: "Wildcard (glob)",
};

interface LocalConditionDraft extends AssignmentRuleConditionV1 {
  readonly clientKey: string;
}

interface LocalRuleDraft extends Omit<AssignmentRuleDraftInputV1, "conditions"> {
  readonly conditions: readonly LocalConditionDraft[];
}

function toContractDraft(rule: LocalRuleDraft, index: number): AssignmentRuleDraftInputV1 {
  return {
    id: rule.id,
    name: rule.name,
    enabled: rule.enabled,
    priority: index,
    matchMode: rule.matchMode,
    conditions: rule.conditions.map((cond) => ({
      field: cond.field,
      operator: cond.operator,
      value: cond.value,
      ...(cond.caseSensitive !== undefined ? { caseSensitive: cond.caseSensitive } : {}),
    })),
    projectId: rule.projectId,
    categoryId: rule.categoryId,
  };
}

function toContractDrafts(rules: readonly LocalRuleDraft[]): AssignmentRuleDraftInputV1[] {
  return rules.map((rule, index) => toContractDraft(rule, index));
}

function reindexLocalDrafts(rules: readonly LocalRuleDraft[]): LocalRuleDraft[] {
  return rules.map((rule, index) => ({ ...rule, priority: index }));
}

function serializeContractDrafts(rules: readonly AssignmentRuleDraftInputV1[]): string {
  return JSON.stringify(rules);
}

function resolveEntityName(
  id: string | null,
  map: ReadonlyMap<string, { readonly name: string; readonly archivedAt: string | null }>,
): string {
  if (id === null) {
    return "Unassigned";
  }
  const found = map.get(id);
  return found !== undefined ? (formatOrganizationLabel(found) ?? id) : id;
}

function isRulesetLevelIssue(
  issue: AssignmentRuleValidationIssue,
  ruleCount: number,
): boolean {
  return issue.code === "too-many-rules" || issue.ruleIndex < 0 || issue.ruleIndex >= ruleCount;
}

function RuleCardEditor({
  rule,
  index,
  totalRules,
  issues,
  projects,
  categories,
  disabled,
  nextConditionKey,
  onChange,
  onMove,
  onDelete,
  onCreationError,
}: {
  readonly rule: LocalRuleDraft;
  readonly index: number;
  readonly totalRules: number;
  readonly issues: readonly AssignmentRuleValidationIssue[];
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  readonly disabled: boolean;
  readonly nextConditionKey: () => string;
  readonly onChange: (next: LocalRuleDraft) => void;
  readonly onMove: (direction: -1 | 1) => void;
  readonly onDelete: () => void;
  readonly onCreationError: (failed: boolean) => void;
}) {
  const nameId = useId();
  const modeId = useId();
  const projectSelectId = useId();
  const categorySelectId = useId();

  const ruleLevelIssues = issues.filter((issue) => issue.conditionIndex === null);
  const displayName =
    rule.name.trim().length > 0 ? rule.name.trim() : `Rule #${String(index + 1)}`;

  return (
    <article
      className={styles.ruleCard}
      data-disabled={!rule.enabled}
      data-invalid={issues.length > 0}
      data-testid={`rule-card-${String(index)}`}
    >
      <div className={styles.ruleCardHeader}>
        <span className={styles.ruleOrderBadge} aria-label={`Priority ${String(index + 1)}`}>
          #{String(index + 1)}
        </span>

        <div className={styles.ruleOrderControls} role="group" aria-label={`Order for ${displayName}`}>
          <button
            type="button"
            className={styles.nudgeButton}
            data-rule-move-id={`${rule.id}:up`}
            aria-label={`Move ${displayName} up to priority ${String(index)}`}
            disabled={disabled || index === 0}
            onClick={() => onMove(-1)}
          >
            ↑ Up
          </button>
          <button
            type="button"
            className={styles.nudgeButton}
            data-rule-move-id={`${rule.id}:down`}
            aria-label={`Move ${displayName} down to priority ${String(index + 2)}`}
            disabled={disabled || index === totalRules - 1}
            onClick={() => onMove(1)}
          >
            ↓ Down
          </button>
        </div>

        <label className={styles.ruleToggleLabel}>
          <input
            type="checkbox"
            checked={rule.enabled}
            disabled={disabled}
            onChange={(event) => onChange({ ...rule, enabled: event.target.checked })}
          />
          <span>Enabled</span>
        </label>

        <button
          type="button"
          className={styles.cardDangerButton}
          aria-label={`Delete rule ${displayName}`}
          disabled={disabled}
          onClick={onDelete}
        >
          Remove rule
        </button>
      </div>

      <div className={styles.ruleMetaGrid}>
        <div className={styles.fieldGroup}>
          <label htmlFor={nameId} className={styles.fieldLabel}>
            Rule name
          </label>
          <input
            id={nameId}
            type="text"
            className={styles.textInput}
            maxLength={120}
            placeholder="e.g. Atlas workspace"
            value={rule.name}
            disabled={disabled}
            onChange={(event) => onChange({ ...rule, name: event.target.value })}
          />
        </div>

        <div className={styles.fieldGroup}>
          <label htmlFor={modeId} className={styles.fieldLabel}>
            Match mode
          </label>
          <select
            id={modeId}
            className={styles.selectInput}
            value={rule.matchMode}
            disabled={disabled}
            onChange={(event) =>
              onChange({
                ...rule,
                matchMode: event.target.value === "any" ? "any" : "all",
              })
            }
          >
            <option value="all">Match ALL conditions</option>
            <option value="any">Match ANY condition</option>
          </select>
        </div>
      </div>

      <div className={styles.ruleConditionsBlock}>
        <div className={styles.ruleSubHeader}>
          <strong className={styles.fieldLabel}>Conditions</strong>
          <button
            type="button"
            className={styles.nudgeButton}
            disabled={disabled || rule.conditions.length >= 10}
            onClick={() =>
              onChange({
                ...rule,
                conditions: [
                  ...rule.conditions,
                  {
                    clientKey: nextConditionKey(),
                    field: "title",
                    operator: "contains",
                    value: "",
                  },
                ],
              })
            }
          >
            + Add condition
          </button>
        </div>

        <ul className={styles.ruleConditionList}>
          {rule.conditions.map((cond, condIndex) => {
            const condIssues = issues.filter((issue) => issue.conditionIndex === condIndex);
            const caseUnsupported =
              cond.field === "site" || cond.operator === "domain-matches";

            return (
              <li key={cond.clientKey} className={styles.ruleConditionItem}>
                <div className={styles.ruleConditionRow}>
                  <select
                    aria-label={`Condition ${String(condIndex + 1)} field for ${displayName}`}
                    className={styles.selectInput}
                    value={cond.field}
                    disabled={disabled}
                    onChange={(event) => {
                      const nextField = event.target.value as AssignmentRuleFieldV1;
                      const nextConditions = rule.conditions.map((c, idx) =>
                        idx === condIndex
                          ? {
                              ...c,
                              field: nextField,
                              ...(nextField === "site" ? { caseSensitive: false } : {}),
                            }
                          : c,
                      );
                      onChange({ ...rule, conditions: nextConditions });
                    }}
                  >
                    {ASSIGNMENT_RULE_FIELDS.map((field) => (
                      <option key={field} value={field}>
                        {FIELD_LABELS[field]}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={`Condition ${String(condIndex + 1)} operator for ${displayName}`}
                    className={styles.selectInput}
                    value={cond.operator}
                    disabled={disabled}
                    onChange={(event) => {
                      const nextOp = event.target.value as AssignmentRuleOperatorV1;
                      const nextConditions = rule.conditions.map((c, idx) =>
                        idx === condIndex
                          ? {
                              ...c,
                              operator: nextOp,
                              ...(nextOp === "domain-matches" ? { caseSensitive: false } : {}),
                            }
                          : c,
                      );
                      onChange({ ...rule, conditions: nextConditions });
                    }}
                  >
                    {ASSIGNMENT_RULE_OPERATORS.map((op) => (
                      <option key={op} value={op}>
                        {OPERATOR_LABELS[op]}
                      </option>
                    ))}
                  </select>

                  <input
                    type="text"
                    aria-label={`Condition ${String(condIndex + 1)} pattern for ${displayName}`}
                    className={styles.textInput}
                    placeholder={
                      cond.operator === "domain-matches"
                        ? "docs.example.test"
                        : "Pattern to match"
                    }
                    value={cond.value}
                    disabled={disabled}
                    onChange={(event) => {
                      const nextConditions = rule.conditions.map((c, idx) =>
                        idx === condIndex ? { ...c, value: event.target.value } : c,
                      );
                      onChange({ ...rule, conditions: nextConditions });
                    }}
                  />

                  <label className={styles.ruleToggleLabel}>
                    <input
                      type="checkbox"
                      aria-label={`Case sensitive for condition ${String(condIndex + 1)} of ${displayName}`}
                      checked={cond.caseSensitive === true}
                      disabled={disabled || caseUnsupported}
                      onChange={(event) => {
                        const nextConditions = rule.conditions.map((c, idx) =>
                          idx === condIndex
                            ? { ...c, caseSensitive: event.target.checked }
                            : c,
                        );
                        onChange({ ...rule, conditions: nextConditions });
                      }}
                    />
                    <span>Case</span>
                  </label>

                  {rule.conditions.length > 1 && (
                    <button
                      type="button"
                      className={styles.nudgeButton}
                      aria-label={`Remove condition ${String(condIndex + 1)} from ${displayName}`}
                      disabled={disabled}
                      onClick={() =>
                        onChange({
                          ...rule,
                          conditions: rule.conditions.filter((_, idx) => idx !== condIndex),
                        })
                      }
                    >
                      Remove
                    </button>
                  )}
                </div>

                {condIssues.length > 0 && (
                  <ul className={styles.ruleErrorList} role="alert">
                    {condIssues.map((issue, idx) => (
                      <li key={`${issue.code}:${String(idx)}`}>{issue.message}</li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </div>

      <div className={styles.ruleMetaGrid}>
        <div className={styles.fieldGroup}>
          <label htmlFor={projectSelectId} className={styles.fieldLabel}>
            Assign project
          </label>
          <OrganizationPicker id={projectSelectId} kind="project" items={projects}
            label="Assign project" value={rule.projectId ?? ""} disabled={disabled}
            onCreationError={onCreationError}
            options={[{ value: "", label: "Leave unchanged" }]}
            onChange={(id) => onChange({ ...rule, projectId: id || null })} />
        </div>

        <div className={styles.fieldGroup}>
          <label htmlFor={categorySelectId} className={styles.fieldLabel}>
            Assign category
          </label>
          <OrganizationPicker id={categorySelectId} kind="category" items={categories}
            label="Assign category" value={rule.categoryId ?? ""} disabled={disabled}
            onCreationError={onCreationError}
            options={[{ value: "", label: "Leave unchanged" }]}
            onChange={(id) => onChange({ ...rule, categoryId: id || null })} />
        </div>
      </div>

      {ruleLevelIssues.length > 0 && (
        <ul className={styles.ruleErrorList} role="alert">
          {ruleLevelIssues.map((issue, idx) => (
            <li key={`${issue.code}:${String(idx)}`}>{issue.message}</li>
          ))}
        </ul>
      )}
    </article>
  );
}

function SampleMatchSandbox({
  draftRules,
  projectMap,
  categoryMap,
}: {
  readonly draftRules: readonly AssignmentRuleDraftInputV1[];
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
}) {
  const headingId = useId();
  const appId = useId();
  const titleId = useId();
  const siteId = useId();
  const urlId = useId();

  const [sampleApp, setSampleApp] = useState("Code Studio");
  const [sampleTitle, setSampleTitle] = useState("Atlas - interval-partitioner.ts");
  const [sampleSite, setSampleSite] = useState("");
  const [sampleUrl, setSampleUrl] = useState("");

  const sampleOutcome = useMemo(
    () =>
      evaluateAssignmentRules(draftRules, {
        app: sampleApp,
        title: sampleTitle,
        ...(sampleSite.trim().length > 0 ? { site: sampleSite.trim() } : {}),
        ...(sampleUrl.trim().length > 0 ? { url: sampleUrl.trim() } : {}),
      }),
    [draftRules, sampleApp, sampleTitle, sampleSite, sampleUrl],
  );

  return (
    <section
      className={styles.ruleSubPanel}
      aria-labelledby={headingId}
      data-testid="rules-sample-tester"
    >
      <div className={styles.ruleSubHeader}>
        <h3 id={headingId} className={styles.ruleSectionTitle}>
          Test sample match
        </h3>
        <span className={styles.metaText}>
          Try an example without changing your activity.
        </span>
      </div>

      <div className={styles.ruleSampleGrid}>
        <div className={styles.fieldGroup}>
          <label htmlFor={appId} className={styles.fieldLabel}>
            Sample app
          </label>
          <input
            id={appId}
            type="text"
            className={styles.textInput}
            value={sampleApp}
            onChange={(event) => setSampleApp(event.target.value)}
          />
        </div>
        <div className={styles.fieldGroup}>
          <label htmlFor={titleId} className={styles.fieldLabel}>
            Sample title
          </label>
          <input
            id={titleId}
            type="text"
            className={styles.textInput}
            value={sampleTitle}
            onChange={(event) => setSampleTitle(event.target.value)}
          />
        </div>
        <div className={styles.fieldGroup}>
          <label htmlFor={siteId} className={styles.fieldLabel}>
            Sample site (optional)
          </label>
          <input
            id={siteId}
            type="text"
            className={styles.textInput}
            placeholder="docs.example.test"
            value={sampleSite}
            onChange={(event) => setSampleSite(event.target.value)}
          />
        </div>
        <div className={styles.fieldGroup}>
          <label htmlFor={urlId} className={styles.fieldLabel}>
            Sample sanitized URL (optional)
          </label>
          <input
            id={urlId}
            type="text"
            className={styles.textInput}
            placeholder="https://docs.example.test/guide"
            value={sampleUrl}
            onChange={(event) => setSampleUrl(event.target.value)}
          />
        </div>
      </div>

      <dl className={styles.assignmentExplanation} data-testid="rules-sample-result">
        <div>
          <dt>Project:</dt>
          <dd>
            <strong>{resolveEntityName(sampleOutcome.projectId, projectMap)}</strong> ·{" "}
            {sampleOutcome.explanation.project.reason}
          </dd>
        </div>
        <div>
          <dt>Category:</dt>
          <dd>
            <strong>{resolveEntityName(sampleOutcome.categoryId, categoryMap)}</strong> ·{" "}
            {sampleOutcome.explanation.category.reason}
          </dd>
        </div>
      </dl>
    </section>
  );
}

function PreviewResultsView({
  preview,
  reportingTimeZone,
  projectMap,
  categoryMap,
}: {
  readonly preview: RulesPreviewResponseV1;
  readonly reportingTimeZone: string;
  readonly projectMap: ReadonlyMap<string, ProjectV1>;
  readonly categoryMap: ReadonlyMap<string, CategoryV1>;
}) {
  const rangeStartDate = formatLocalDateInTimeZone(
    Date.parse(preview.range.start),
    reportingTimeZone,
  );
  const rangeEndInstantMs = Math.max(
    Date.parse(preview.range.start),
    Date.parse(preview.range.end) - 1,
  );
  const rangeEndDate = formatLocalDateInTimeZone(rangeEndInstantMs, reportingTimeZone);
  const sampledRangeLabel =
    rangeStartDate === rangeEndDate
      ? formatShortLocalDateLabel(rangeStartDate, reportingTimeZone)
      : `${formatShortLocalDateLabel(rangeStartDate, reportingTimeZone)} – ${formatShortLocalDateLabel(rangeEndDate, reportingTimeZone)}`;

  return (
    <div className={styles.rulePreviewResults} data-testid="rules-preview-results">
      <p className={styles.metaText} data-testid="preview-sampled-range">
        Sampled {sampledRangeLabel} on {preview.deviceId} ({reportingTimeZone}) · based on revision
        #{String(preview.baseRevision)}
      </p>

      {!preview.validation.valid && preview.validation.issues.length > 0 && (
        <ul className={styles.ruleErrorList} role="alert" data-testid="preview-server-validation">
          {preview.validation.issues.map((issue, idx) => (
            <li key={`${issue.code}:${String(idx)}`}>{issue.message}</li>
          ))}
        </ul>
      )}

      <div className={styles.ruleMetricGrid}>
        <div className={styles.ruleMetricCard}>
          <span className={styles.metaText}>Active spans sampled</span>
          <strong data-testid="preview-total-spans">
            {String(preview.summary.totalActiveSpans)}
          </strong>
        </div>
        <div className={styles.ruleMetricCard}>
          <span className={styles.metaText}>Matched spans</span>
          <strong data-testid="preview-matched-spans">
            {String(preview.summary.matchedSpanCount)}
          </strong>
        </div>
        <div className={styles.ruleMetricCard}>
          <span className={styles.metaText}>Changed assignments</span>
          <strong data-testid="preview-changed-spans">
            {String(preview.summary.changedSpanCount)}
          </strong>
          <span className={styles.metaText}>
            {String(preview.summary.changedProjectCount)} project ·{" "}
            {String(preview.summary.changedCategoryCount)} category
          </span>
        </div>
        <div className={styles.ruleMetricCard}>
          <span className={styles.metaText}>Manual override conflicts</span>
          <strong data-testid="preview-override-conflicts">
            {String(preview.summary.manualOverrideConflictCount)}
          </strong>
          <span className={styles.metaText}>Manual overrides stay intact</span>
        </div>
      </div>

      {preview.summary.ruleMatchCounts.length > 0 && (
        <div className={styles.ruleMatchBreakdown}>
          <strong className={styles.fieldLabel}>Matches by rule (sample range)</strong>
          <ul className={styles.ruleMatchList}>
            {preview.summary.ruleMatchCounts.map((item) => (
              <li key={item.ruleId} className={styles.ruleMatchRow}>
                <span>{item.ruleName || item.ruleId}</span>
                <span className={styles.metaText}>
                  {String(item.projectMatches)} project · {String(item.categoryMatches)} category ·{" "}
                  {formatDurationMs(item.totalDurationMs)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {preview.examples.length > 0 ? (
        <div className={styles.ruleExamplesWrap}>
          <strong className={styles.fieldLabel}>
            Before / after examples ({String(preview.examples.length)})
          </strong>
          <div className={styles.ruleExamplesTableScroll}>
            <table
              className={styles.ruleExamplesTable}
              aria-label="Dry-run before and after assignment examples"
            >
              <thead>
                <tr>
                  <th scope="col">Interval</th>
                  <th scope="col">Activity</th>
                  <th scope="col">Before</th>
                  <th scope="col">After</th>
                  <th scope="col">Why</th>
                </tr>
              </thead>
              <tbody>
                {preview.examples.map((ex, idx) => {
                  const baseDate = formatLocalDateInTimeZone(
                    Date.parse(ex.start),
                    reportingTimeZone,
                  );
                  const startLabel = formatLocalDateTimePreview(
                    ex.start,
                    reportingTimeZone,
                    baseDate,
                  );
                  const endLabel = formatLocalDateTimePreview(ex.end, reportingTimeZone, baseDate);
                  const hasConflict =
                    ex.blockedByManualOverride.project || ex.blockedByManualOverride.category;
                  return (
                    <tr key={`${ex.start}:${ex.end}:${String(idx)}`}>
                      <td>
                        <div>
                          {formatShortLocalDateLabel(baseDate, reportingTimeZone)} · {startLabel} –{" "}
                          {endLabel}
                        </div>
                        <span className={styles.metaText}>{formatDurationMs(ex.durationMs)}</span>
                      </td>
                      <td>
                        <strong>{ex.site ?? ex.app}</strong>
                        {ex.site !== undefined && (
                          <div className={styles.metaText}>via {ex.app}</div>
                        )}
                      </td>
                      <td>
                        <div>
                          <span className={styles.metaText}>Project:</span>{" "}
                          {resolveEntityName(ex.before.projectId, projectMap)}
                        </div>
                        <div className={styles.metaText}>
                          Category: {resolveEntityName(ex.before.categoryId, categoryMap)}
                        </div>
                      </td>
                      <td>
                        <div>
                          <span className={styles.metaText}>Project:</span>{" "}
                          {resolveEntityName(ex.after.projectId, projectMap)}
                        </div>
                        <div className={styles.metaText}>
                          Category: {resolveEntityName(ex.after.categoryId, categoryMap)}
                        </div>
                        {hasConflict && (
                          <span className={styles.orgOverrideBadge}>
                            Manual override preserved
                          </span>
                        )}
                      </td>
                      <td>
                        <div>
                          <span className={styles.metaText}>Project:</span>{" "}
                          {ex.after.explanation.project.reason}
                        </div>
                        <div className={styles.metaText}>
                          Category: {ex.after.explanation.category.reason}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <p className={styles.metaText}>
          No assignment changes or manual-override conflicts detected in this sample range.
        </p>
      )}
    </div>
  );
}

export function RulesPanel({
  aiData,
  deviceId,
  selectedDate: reviewDate,
  reportingTimeZone,
  projects,
  categories,
  isMutating,
  isSaving,
  rulesRefreshVersion,
  onRetryCatalog,
  onClose,
  onLoadRules,
  onPreviewRules,
  onApplyRules,
  initialDraft,
  initialPreviewDates,
  onInitialDraftApplied,
}: RulesPanelProps) {
  const panelHeadingId = useId();
  const previewHeadingId = useId();
  const customStartId = useId();
  const customEndId = useId();

  const panelRef = useRef<HTMLElement>(null);
  const isMountedRef = useRef(true);
  const nextRuleCounterRef = useRef(1);
  const nextCondCounterRef = useRef(1);
  const previewAbortRef = useRef<AbortController | null>(null);
  const hasLoadedOnceRef = useRef(false);
  const savedKeyRef = useRef("[]");
  // The id the prepared rule got, which differs from the draft's when a saved rule already used it.
  const preparedRuleIdRef = useRef<string | null>(null);
  const pendingReorderFocusRef = useRef<string | null>(null);

  const [loadAttempt, setLoadAttempt] = useState(0);
  const [loadState, setLoadState] = useState<"loading" | "ready" | "error">("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [savedRules, setSavedRules] = useState<LocalRuleDraft[]>([]);
  const [draftRules, setDraftRules] = useState<LocalRuleDraft[]>([]);
  const [previewDate, setPreviewDate] = useState<string | null>(null);
  const selectedDate = previewDate ?? reviewDate;
  const [previewScope, setPreviewScope] = useState<RulesPreviewScope>(
    initialPreviewDates !== undefined ? "custom" : "day",
  );
  const [customDates, setCustomDates] = useState<{
    readonly touched: boolean;
    readonly startDate: string;
    readonly endDate: string;
  }>(
    initialPreviewDates !== undefined
      ? { touched: true, ...initialPreviewDates }
      : { touched: false, startDate: selectedDate, endDate: selectedDate },
  );

  const effectiveCustomStartDate = customDates.touched ? customDates.startDate : selectedDate;
  const effectiveCustomEndDate = customDates.touched ? customDates.endDate : selectedDate;

  const [previewingQueryKey, setPreviewingQueryKey] = useState<string | null>(null);
  const [previewErrorState, setPreviewErrorState] = useState<{
    readonly queryKey: string;
    readonly message: string;
  } | null>(null);
  const [previewSnapshot, setPreviewSnapshot] = useState<{
    readonly result: RulesPreviewResponseV1;
    readonly draftKey: string;
    readonly queryKey: string;
  } | null>(null);
  const [stalePreviewMessage, setStalePreviewMessage] = useState<string | null>(null);
  const [applyError, setApplyError] = useState<string | null>(null);

  function nextConditionKey(): string {
    const key = `cond-${String(nextCondCounterRef.current)}`;
    nextCondCounterRef.current += 1;
    return key;
  }

  function toLocalDraft(rule: AssignmentRuleV1 | AssignmentRuleDraftInputV1, index: number): LocalRuleDraft {
    return {
      id: rule.id,
      name: rule.name,
      enabled: rule.enabled,
      priority: index,
      matchMode: rule.matchMode,
      conditions: rule.conditions.map((cond) => ({
        clientKey: nextConditionKey(),
        field: cond.field,
        operator: cond.operator,
        value: cond.value,
        ...(cond.caseSensitive !== undefined ? { caseSensitive: cond.caseSensitive } : {}),
      })),
      projectId: rule.projectId,
      categoryId: rule.categoryId,
    };
  }

  function withInitialDraft(loaded: LocalRuleDraft[], draft: AssignmentRuleDraftInputV1): LocalRuleDraft[] {
    const taken = new Set(loaded.map((rule) => rule.id));
    let id = draft.id;
    for (let suffix = 2; taken.has(id); suffix += 1) id = `${draft.id}-${String(suffix)}`;
    preparedRuleIdRef.current = id;
    return [...loaded, toLocalDraft({ ...draft, id }, loaded.length)];
  }

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.id, c])), [categories]);

  const contractSavedRules = useMemo(() => toContractDrafts(savedRules), [savedRules]);
  const contractDraftRules = useMemo(() => toContractDrafts(draftRules), [draftRules]);

  const savedKey = useMemo(
    () => serializeContractDrafts(contractSavedRules),
    [contractSavedRules],
  );
  const draftKey = useMemo(
    () => serializeContractDrafts(contractDraftRules),
    [contractDraftRules],
  );
  const previewQueryKey = useMemo(
    () =>
      JSON.stringify({
        deviceId,
        previewScope,
        selectedDate,
        reportingTimeZone,
        customStartDate: previewScope === "custom" ? effectiveCustomStartDate : "",
        customEndDate: previewScope === "custom" ? effectiveCustomEndDate : "",
      }),
    [
      deviceId,
      previewScope,
      selectedDate,
      reportingTimeZone,
      effectiveCustomStartDate,
      effectiveCustomEndDate,
    ],
  );

  const [creationError, setCreationError] = useState(false);
  const isDirty = creationError || draftKey !== savedKey;
  const { requestClose, confirmation } = useToolDismiss(isDirty, isSaving, onClose);
  const isPreviewing = previewingQueryKey === previewQueryKey;
  const previewError =
    previewErrorState !== null && previewErrorState.queryKey === previewQueryKey
      ? previewErrorState.message
      : null;
  const previewResult = previewSnapshot?.result ?? null;
  const isDraftOutdated = previewSnapshot !== null && previewSnapshot.draftKey !== draftKey;
  const isQueryOutdated = previewSnapshot !== null && previewSnapshot.queryKey !== previewQueryKey;
  const hasFreshPreview =
    previewSnapshot !== null &&
    previewSnapshot.result.validation.valid &&
    !isDraftOutdated &&
    !isQueryOutdated &&
    stalePreviewMessage === null;

  const liveValidation = useMemo(
    () => validateAssignmentRuleset(contractDraftRules, { projects, categories }),
    [contractDraftRules, projects, categories],
  );
  const previewBlocked = isMutating || creationError || !liveValidation.valid;

  const rulesetLevelIssues = useMemo(
    () =>
      liveValidation.issues.filter((issue) =>
        isRulesetLevelIssue(issue, contractDraftRules.length),
      ),
    [liveValidation.issues, contractDraftRules.length],
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      previewAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    return () => {
      // A cancelled request skips its finally cleanup. Returning to this date must allow a new preview.
      previewAbortRef.current?.abort();
      if (isMountedRef.current) {
        setPreviewingQueryKey((current) => current === previewQueryKey ? null : current);
      }
    };
  }, [previewQueryKey]);

  // Restore focus to the moved rule's enabled direction button after keyboard reorder hits a list edge
  useEffect(() => {
    const targetMoveId = pendingReorderFocusRef.current;
    if (targetMoveId === null) {
      return;
    }
    pendingReorderFocusRef.current = null;
    const panel = panelRef.current;
    if (panel === null) {
      return;
    }
    const button = panel.querySelector<HTMLButtonElement>(
      `button[data-rule-move-id="${CSS.escape(targetMoveId)}"]`,
    );
    if (button !== null && !button.disabled) {
      button.focus();
    }
  }, [draftRules]);

  // Sync saved rules on mount, explicit retry, and whenever revisions refresh (e.g. Apply or toolbar Undo)
  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    async function fetchSavedRules(): Promise<void> {
      if (!hasLoadedOnceRef.current) {
        setLoadState("loading");
      }
      try {
        const res = await onLoadRules(controller.signal);
        if (!active || controller.signal.aborted) {
          return;
        }
        const loadedLocal = res.rules.map((rule, index) => toLocalDraft(rule, index));
        const prevSavedKey = savedKeyRef.current;
        const nextSavedKey = serializeContractDrafts(toContractDrafts(loadedLocal));
        const isFirstLoad = !hasLoadedOnceRef.current;
        hasLoadedOnceRef.current = true;
        savedKeyRef.current = nextSavedKey;

        setSavedRules(loadedLocal);
        const prepared = isFirstLoad && initialDraft !== undefined ? withInitialDraft(loadedLocal, initialDraft) : null;
        setDraftRules((currentDraft) =>
          prepared ??
          (isFirstLoad || serializeContractDrafts(toContractDrafts(currentDraft)) === prevSavedKey
            ? loadedLocal
            : currentDraft),
        );
        if (prepared !== null) {
          const index = prepared.length - 1;
          requestAnimationFrame(() =>
            document.querySelector<HTMLInputElement>(`[data-testid="rule-card-${String(index)}"] input[type="text"]`)?.focus(),
          );
        }
        setPreviewSnapshot((current) =>
          current !== null && current.result.baseRevision !== res.revision ? null : current,
        );
        setLoadState("ready");
        setLoadError(null);
        setRefreshError(null);
      } catch (error: unknown) {
        if (!active || controller.signal.aborted) {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Could not load active assignment rules.";
        if (!hasLoadedOnceRef.current) {
          setLoadState("error");
          setLoadError(message);
        } else {
          // Keep unsaved draft mounted on transient background refresh failures
          setRefreshError(message);
        }
      }
    }

    void fetchSavedRules();
    return () => {
      active = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onLoadRules, rulesRefreshVersion, loadAttempt]);

  function updateDraftRules(next: LocalRuleDraft[]): void {
    setDraftRules(reindexLocalDrafts(next));
    setStalePreviewMessage(null);
    setApplyError(null);
  }

  function handleAddRule(): void {
    const existingIds = new Set(draftRules.map((r) => r.id));
    let candidateId = `rule-draft-${String(nextRuleCounterRef.current)}`;
    nextRuleCounterRef.current += 1;
    while (existingIds.has(candidateId)) {
      candidateId = `rule-draft-${String(nextRuleCounterRef.current)}`;
      nextRuleCounterRef.current += 1;
    }

    const defaultCategoryId = categories.find((c) => c.archivedAt === null)?.id ?? null;

    updateDraftRules([
      ...draftRules,
      {
        id: candidateId,
        name: "",
        enabled: true,
        priority: draftRules.length,
        matchMode: "all",
        conditions: [
          {
            clientKey: nextConditionKey(),
            field: "title",
            operator: "contains",
            value: "",
          },
        ],
        projectId: null,
        categoryId: defaultCategoryId,
      },
    ]);
  }

  function handleMoveRule(index: number, direction: -1 | 1): void {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= draftRules.length) {
      return;
    }
    const copy = [...draftRules];
    const current = copy[index];
    const swap = copy[targetIndex];
    if (current === undefined || swap === undefined) {
      return;
    }
    copy[index] = swap;
    copy[targetIndex] = current;

    // If the clicked Up/Down button will become disabled at the new edge, move focus to its enabled sibling
    if (direction === -1 && targetIndex === 0) {
      pendingReorderFocusRef.current = `${current.id}:down`;
    } else if (direction === 1 && targetIndex === copy.length - 1) {
      pendingReorderFocusRef.current = `${current.id}:up`;
    } else {
      pendingReorderFocusRef.current = `${current.id}:${direction === -1 ? "up" : "down"}`;
    }
    updateDraftRules(copy);
  }

  async function handleRunPreview(): Promise<void> {
    if (previewBlocked) {
      return;
    }
    const built = buildRulesPreviewRangeQuery({
      scope: previewScope,
      deviceId,
      selectedDate,
      reportingTimeZone,
      customStartDate: effectiveCustomStartDate,
      customEndDate: effectiveCustomEndDate,
    });
    if (!built.ok) {
      setPreviewErrorState({ queryKey: previewQueryKey, message: built.message });
      return;
    }

    previewAbortRef.current?.abort();
    const controller = new AbortController();
    previewAbortRef.current = controller;

    setPreviewingQueryKey(previewQueryKey);
    setPreviewErrorState(null);
    setStalePreviewMessage(null);
    setApplyError(null);
    const snapshotDraftKey = draftKey;
    const snapshotQueryKey = previewQueryKey;

    try {
      const result = await onPreviewRules(
        {
          query: built.query,
          rules: contractDraftRules,
          maxExamples: 25,
        },
        controller.signal,
      );
      if (controller.signal.aborted || !isMountedRef.current) {
        return;
      }
      setPreviewSnapshot({
        result,
        draftKey: snapshotDraftKey,
        queryKey: snapshotQueryKey,
      });
    } catch (error: unknown) {
      if (controller.signal.aborted || !isMountedRef.current) {
        return;
      }
      setPreviewErrorState({
        queryKey: snapshotQueryKey,
        message: error instanceof Error ? error.message : "Could not run the dry-run preview.",
      });
    } finally {
      if (!controller.signal.aborted && isMountedRef.current) {
        setPreviewingQueryKey((current) => (current === snapshotQueryKey ? null : current));
      }
    }
  }

  async function handleApplyRules(): Promise<void> {
    if (!hasFreshPreview || previewResult === null || previewBlocked) {
      return;
    }
    previewAbortRef.current?.abort();
    setPreviewingQueryKey(null);
    setApplyError(null);
    setStalePreviewMessage(null);

    const outcome = await onApplyRules({
      rules: contractDraftRules,
      expectedRevision: previewResult.baseRevision,
    });
    if (!isMountedRef.current) {
      return;
    }
    if (outcome.ok) {
      const appliedLocal = outcome.response.rules.map((rule, index) => toLocalDraft(rule, index));
      savedKeyRef.current = serializeContractDrafts(toContractDrafts(appliedLocal));
      setSavedRules(appliedLocal);
      setDraftRules(appliedLocal);
      setPreviewSnapshot(null);
      const prepared = outcome.response.rules.find((rule) => rule.id === preparedRuleIdRef.current);
      if (prepared !== undefined) {
        preparedRuleIdRef.current = null;
        onInitialDraftApplied?.({ ruleName: prepared.name, revision: outcome.response.revision });
      }
      return;
    }

    if (outcome.stalePreview) {
      setPreviewSnapshot(null);
      setStalePreviewMessage(
        "This preview is stale because edits or rules changed since it was generated. Run a fresh dry-run preview before applying.",
      );
      return;
    }

    setApplyError(outcome.message);
  }

  function handleDiscardDraft(): void {
    previewAbortRef.current?.abort();
    setPreviewingQueryKey(null);
    setDraftRules(savedRules);
    setPreviewSnapshot(null);
    setPreviewErrorState(null);
    setStalePreviewMessage(null);
    setApplyError(null);
  }

  const panel = (
    <section
      ref={panelRef}
      className={styles.editorPanel}
      aria-labelledby={panelHeadingId}
      data-testid="rules-editor-panel"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) {
          event.preventDefault();
          requestClose();
        }
      }}
    >
      <div className={styles.editorHeader}>
        <div>
          <h2 id={panelHeadingId} className={styles.editorTitle}>
            Assignment rules
          </h2>
          <p className={styles.editorSubtitle}>
            Rules run from top to bottom. Your manual assignments take priority.
          </p>
        </div>
        <div className={styles.editorActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={loadState !== "ready" || isMutating || draftRules.length >= 200}
            onClick={handleAddRule}
          >
            + Add rule
          </button>
          <button type="button" className={styles.secondaryButton} disabled={isSaving} onClick={requestClose}>
            Close
          </button>
        </div>
      </div>

      <div className={styles.noticeBanner} role="note" data-testid="rules-scope-explanation">
        <DayReviewIcon name="info" />
        <span>{RULES_APPLY_SCOPE_WARNING}</span>
      </div>

      {loadState === "loading" && (
        <p className={styles.metaText} role="status">
          Loading active ruleset…
        </p>
      )}

      {loadState === "error" && loadError !== null && (
        <div className={styles.failedSaveBanner} role="alert" data-testid="rules-load-error">
          <p className={styles.failedSaveCopy}>{loadError}</p>
          <div className={styles.editorActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setLoadAttempt((current) => current + 1)}
            >
              Retry loading rules
            </button>
          </div>
        </div>
      )}

      {onRetryCatalog && (
        <div className={styles.failedSaveBanner} role="alert">
          <p className={styles.failedSaveCopy}>Couldn't refresh projects and categories. Your rule draft is still here.</p>
          <button type="button" className={styles.secondaryButton} onClick={onRetryCatalog}>Retry refresh</button>
        </div>
      )}

      {!onRetryCatalog && refreshError !== null && loadState === "ready" && (
        <div className={styles.failedSaveBanner} role="alert" data-testid="rules-refresh-error">
          <p className={styles.failedSaveCopy}>
            Could not refresh the latest saved rules ({refreshError}). Your unsaved draft is intact.
          </p>
          <div className={styles.editorActions}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => setLoadAttempt((current) => current + 1)}
            >
              Retry refresh
            </button>
          </div>
        </div>
      )}

      {loadState === "ready" && (
        <div className={styles.rulesBody}>
          {aiData && <AssignmentPanel key={`${deviceId}:${selectedDate}`} api={aiData} deviceId={deviceId} date={selectedDate}
            zone={reportingTimeZone} projects={projectMap} categories={categoryMap} blocked={isDirty || isMutating}
            onEdit={(rule) => {
              const existing = draftRules.findIndex((draft) => draft.id === rule.id);
              const index = existing >= 0 ? existing : draftRules.length;
              if (existing < 0) updateDraftRules([...draftRules, toLocalDraft(rule, index)]);
              requestAnimationFrame(() => document.querySelector<HTMLInputElement>(`[data-testid="rule-card-${index}"] input[type="text"]`)?.focus());
            }} />}
          {rulesetLevelIssues.length > 0 && (
            <ul className={styles.ruleErrorList} role="alert" data-testid="ruleset-level-errors">
              {rulesetLevelIssues.map((issue, idx) => (
                <li key={`${issue.code}:${String(idx)}`}>{issue.message}</li>
              ))}
            </ul>
          )}

          {draftRules.length === 0 ? (
            <div className={styles.ruleEmptyState}>
              <p className={styles.metaText}>
                No assignment rules configured yet. Add a rule to classify matching apps, window
                titles, websites, or sanitized URLs automatically.
              </p>
            </div>
          ) : (
            <div className={styles.ruleCardList} aria-label="Ordered assignment rules">
              {draftRules.map((rule, index) => (
                <RuleCardEditor
                  key={rule.id}
                  rule={rule}
                  index={index}
                  totalRules={draftRules.length}
                  issues={liveValidation.issues.filter(
                    (issue) =>
                      !isRulesetLevelIssue(issue, contractDraftRules.length) &&
                      issue.ruleIndex === index,
                  )}
                  projects={projects}
                  categories={categories}
                  disabled={isMutating}
                  onCreationError={setCreationError}
                  nextConditionKey={nextConditionKey}
                  onChange={(nextRule) =>
                    updateDraftRules(
                      draftRules.map((item, idx) => (idx === index ? nextRule : item)),
                    )
                  }
                  onMove={(dir) => handleMoveRule(index, dir)}
                  onDelete={() =>
                    updateDraftRules(draftRules.filter((_, idx) => idx !== index))
                  }
                />
              ))}
            </div>
          )}

          <SampleMatchSandbox
            draftRules={contractDraftRules}
            projectMap={projectMap}
            categoryMap={categoryMap}
          />

          <section
            className={styles.ruleSubPanel}
            aria-labelledby={previewHeadingId}
            data-testid="rules-preview-section"
          >
            <div className={styles.ruleSubHeader}>
              <h3 id={previewHeadingId} className={styles.ruleSectionTitle}>
                Dry-run preview &amp; apply
              </h3>
              <span className={styles.metaText}>
                Preview for {deviceId}. Nothing is saved until you apply the rules.
              </span>
            </div>

            <div className={styles.rulePreviewControls}>
              {previewScope !== "custom" && (
                <label className={styles.fieldLabel}>
                  Preview date
                  <input className={styles.textInput} type="date" value={selectedDate} disabled={isMutating}
                    onChange={(event) => {
                      if (isValidIsoDate(event.target.value)) setPreviewDate(event.target.value);
                    }} />
                </label>
              )}
              <div className={styles.modeSwitch} role="group" aria-label="Preview sample range">
                <button
                  type="button"
                  disabled={isMutating}
                  aria-pressed={previewScope === "day"}
                  onClick={() => setPreviewScope("day")}
                >
                  Selected day
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  aria-pressed={previewScope === "week"}
                  onClick={() => setPreviewScope("week")}
                >
                  Selected week
                </button>
                <button
                  type="button"
                  disabled={isMutating}
                  aria-pressed={previewScope === "custom"}
                  onClick={() => setPreviewScope("custom")}
                >
                  Custom range
                </button>
              </div>

              {previewScope === "custom" && (
                <div className={styles.ruleCustomDateRow}>
                  <div className={styles.fieldGroup}>
                    <label htmlFor={customStartId} className={styles.fieldLabel}>
                      Preview from
                    </label>
                    <input
                      id={customStartId}
                      type="date"
                      disabled={isMutating}
                      className={styles.textInput}
                      value={effectiveCustomStartDate}
                      onChange={(event) =>
                        setCustomDates({
                          touched: true,
                          startDate: event.target.value,
                          endDate: effectiveCustomEndDate,
                        })
                      }
                    />
                  </div>
                  <div className={styles.fieldGroup}>
                    <label htmlFor={customEndId} className={styles.fieldLabel}>
                      Preview to
                    </label>
                    <input
                      id={customEndId}
                      type="date"
                      disabled={isMutating}
                      className={styles.textInput}
                      value={effectiveCustomEndDate}
                      onChange={(event) =>
                        setCustomDates({
                          touched: true,
                          startDate: effectiveCustomStartDate,
                          endDate: event.target.value,
                        })
                      }
                    />
                  </div>
                </div>
              )}

              <button
                type="button"
                className={styles.secondaryButton}
                disabled={previewBlocked || isPreviewing}
                onClick={() => void handleRunPreview()}
              >
                {isPreviewing ? "Running preview…" : "Run dry-run preview"}
              </button>
            </div>

            {!liveValidation.valid && (
              <p className={styles.inlineError} role="status">
                Fix the highlighted validation issues above before running a dry-run preview or
                applying.
              </p>
            )}

            {previewError !== null && (
              <div className={styles.failedSaveBanner} role="alert">
                <p className={styles.failedSaveCopy}>{previewError}</p>
              </div>
            )}

            {stalePreviewMessage !== null && (
              <div
                className={styles.failedSaveBanner}
                role="alert"
                data-testid="rules-stale-preview-alert"
              >
                <p className={styles.failedSaveCopy}>{stalePreviewMessage}</p>
              </div>
            )}

            {applyError !== null && (
              <div className={styles.failedSaveBanner} role="alert">
                <p className={styles.failedSaveCopy}>{applyError}</p>
              </div>
            )}

            {(isDraftOutdated || isQueryOutdated) && (
              <p className={styles.inlineError} role="status" data-testid="rules-preview-outdated">
                {isDraftOutdated
                  ? "Draft rules changed since the last preview. Run dry-run preview again before applying."
                  : "Preview sample range or device changed since the last preview. Run dry-run preview again before applying."}
              </p>
            )}

            {previewResult !== null && (
              <PreviewResultsView
                preview={previewResult}
                reportingTimeZone={reportingTimeZone}
                projectMap={projectMap}
                categoryMap={categoryMap}
              />
            )}

            <div className={styles.editorActions}>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={previewBlocked || !isDirty || !hasFreshPreview || isPreviewing}
                onClick={() => void handleApplyRules()}
              >
                Apply ruleset to all history
              </button>
              {isDirty && (
                <button
                  type="button"
                  className={styles.secondaryButton}
                  disabled={isMutating}
                  onClick={handleDiscardDraft}
                >
                  Discard draft
                </button>
              )}
            </div>
          </section>
        </div>
      )}
    </section>
  );

  return (
    <WorkspaceDialog wide label="Assignment rules" busy={isSaving} onDismiss={requestClose}>
      {confirmation}
      {panel}
    </WorkspaceDialog>
  );
}
