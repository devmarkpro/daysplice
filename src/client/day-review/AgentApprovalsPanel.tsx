import { useCallback, useEffect, useRef, useState, type Ref } from "react";
import { DEFAULT_AI_PROVIDER_CATALOG_V1, aiProviderIdV1Schema } from "../../contracts/ai.ts";
import type {
  AgentProposalOperationV1,
  AgentProposalRecordV1,
  AgentRulesProposalPreviewV1,
  ApiErrorCodeV1,
  ApproveAgentProposalRequestV1,
  ApproveAgentProposalResponseV1,
  CategoryV1,
  McpRulesetPreviewExampleV1,
  ProjectV1,
  RejectAgentProposalRequestV1,
  RejectAgentProposalResponseV1,
  RevisionsResponseV1,
  UiAgentProposalsResponseV1,
} from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatLocalDateInTimeZone,
  formatLocalTimeInTimeZone,
  formatOrganizationLabel,
} from "../../domain/index.ts";
import styles from "./AgentApprovalsPanel.module.css";

export interface AgentApprovalsPanelProps {
  readonly headingRef?: Ref<HTMLHeadingElement>;
  readonly mode: "live" | "demo";
  readonly reportingTimeZone: string;
  readonly projects?: readonly ProjectV1[];
  readonly categories?: readonly CategoryV1[];
  readonly refreshVersion: number;
  readonly isMutating: boolean;
  readonly canUndo: boolean;
  readonly onClose: () => void;
  readonly onLoadProposals: (signal?: AbortSignal) => Promise<UiAgentProposalsResponseV1>;
  readonly onLoadRevisions: (signal?: AbortSignal) => Promise<RevisionsResponseV1>;
  readonly onApproveProposal: (
    proposalId: string,
    request: ApproveAgentProposalRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: ApproveAgentProposalResponseV1 }
    | { readonly ok: false; readonly code?: ApiErrorCodeV1; readonly message: string }
  >;
  readonly onRejectProposal: (
    proposalId: string,
    request: RejectAgentProposalRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: RejectAgentProposalResponseV1 }
    | { readonly ok: false; readonly code?: ApiErrorCodeV1; readonly message: string }
  >;
  readonly onUndoLatest: () => Promise<boolean>;
  readonly onPendingCountChange?: (count: number) => void;
}

const OPERATION_LABELS: Readonly<Record<AgentProposalOperationV1, string>> = {
  "create-entry": "Create entry",
  "create-work-block": "Create Work Block",
  "update-work-block": "Update Work Block",
  "delete-work-block": "Delete Work Block",
  "split-work-block": "Split Work Block",
  "merge-work-blocks": "Merge Work Blocks",
  "update-entry": "Update entry",
  "split-entry": "Split entry",
  "merge-entries": "Merge entries",
  "delete-entry": "Delete entry",
  "hide-span": "Hide captured span",
  "correct-span": "Correct captured span",
  "restore-span": "Restore span",
  "set-field-override": "Set field override",
  "delete-field-override": "Reset field override",
  "create-project": "Create project",
  "update-project": "Update project",
  "create-category": "Create category",
  "update-category": "Update category",
  "replace-rules": "Replace assignment rules",
};

const TIMESTAMP_DIFF_FIELDS = new Set<string>([
  "start",
  "end",
  "splitAt",
  "firstEnd",
  "secondStart",
  "secondEnd",
]);

const FIELD_LABELS: Readonly<Record<string, string>> = {
  label: "Label",
  name: "Name",
  color: "Color",
  archived: "Archive state",
  start: "Start",
  end: "End",
  duration: "Duration",
  project: "Project",
  category: "Category",
  note: "Note",
  splitAt: "Split at",
  firstEnd: "First entry end",
  secondStart: "Second entry start",
  secondEnd: "Second entry end",
  secondLabel: "Second entry label",
  secondNote: "Second entry note",
  entries: "Merged entries",
  entry: "Correction entry",
  hiddenSpan: "Captured span",
  override: "Field override",
  reason: "Correction reason",
  sourceAnchors: "Source anchors",
  rulesCount: "Ruleset size",
  matchedSpans: "Matched spans",
  changedSpans: "Changed spans",
  manualOverrideConflicts: "Manual overrides",
};

function formatDomainBadge(domain: AgentProposalRecordV1["domain"]): string {
  if (domain === "rules") {
    return "Rules";
  }
  return domain === "organization" ? "Projects & categories" : "Entries";
}

function formatRuleFieldAssignment(
  state: { readonly projectId: string | null; readonly categoryId: string | null },
  projectNameById: ReadonlyMap<string, string>,
  categoryNameById: ReadonlyMap<string, string>,
): string {
  const proj =
    state.projectId !== null ? (projectNameById.get(state.projectId) ?? state.projectId) : "Unassigned";
  const cat =
    state.categoryId !== null
      ? (categoryNameById.get(state.categoryId) ?? state.categoryId)
      : "Unassigned";
  return `${proj} / ${cat}`;
}

function formatExampleFieldWhy(
  field: McpRulesetPreviewExampleV1["after"]["explanation"]["project"],
  rulesExpanded: boolean,
): string {
  if (rulesExpanded || field.source !== "rule") {
    return field.reason;
  }
  const count = field.matchedConditions.length;
  const condLabel = count === 1 ? "1 condition" : `${String(count)} conditions`;
  return field.ruleName !== null
    ? `Matched rule "${field.ruleName}" (${condLabel}; expand proposed rules to view patterns)`
    : `Matched rule (${condLabel}; expand proposed rules to view patterns)`;
}

function RuleProposalPreviewBlock({
  proposalId,
  rulesPreview,
  rulesCountBefore,
  rulesCountAfter,
  reportingTimeZone,
  projectNameById,
  categoryNameById,
  rulesExpanded,
  onToggleRules,
}: {
  readonly proposalId: string;
  readonly rulesPreview: AgentRulesProposalPreviewV1;
  readonly rulesCountBefore: string | null;
  readonly rulesCountAfter: string | null;
  readonly reportingTimeZone: string;
  readonly projectNameById: ReadonlyMap<string, string>;
  readonly categoryNameById: ReadonlyMap<string, string>;
  readonly rulesExpanded: boolean;
  readonly onToggleRules: () => void;
}) {
  const isClearingAllRules = rulesPreview.proposedRules.length === 0;
  return (
    <div className={styles.rulesPreviewBlock} data-testid={`proposal-rules-preview-${proposalId}`}>
      <div
        className={styles.scopeWarningBanner}
        role="note"
        data-testid="proposal-rules-scope-warning"
      >
        {rulesPreview.scopeWarning}
      </div>

      {rulesCountBefore !== null && rulesCountAfter !== null && (
        <p className={styles.metaText} data-testid="proposal-rules-size-diff">
          Ruleset replacement: {rulesCountBefore} → {rulesCountAfter}
          {isClearingAllRules
            ? " (clears all automatic rules; existing manual overrides remain intact)"
            : ""}
        </p>
      )}

      <div className={styles.rulesMetricGrid}>
        <div className={styles.rulesMetricCard}>
          <span className={styles.metaText}>Sampled active spans</span>
          <strong className={styles.rulesMetricValue} data-testid="proposal-rules-total-spans">
            {String(rulesPreview.summary.totalActiveSpans)}
          </strong>
        </div>
        <div className={styles.rulesMetricCard}>
          <span className={styles.metaText}>Matched spans</span>
          <strong className={styles.rulesMetricValue} data-testid="proposal-rules-matched-spans">
            {String(rulesPreview.summary.matchedSpanCount)}
          </strong>
        </div>
        <div className={styles.rulesMetricCard}>
          <span className={styles.metaText}>Changed spans</span>
          <strong className={styles.rulesMetricValue} data-testid="proposal-rules-changed-spans">
            {String(rulesPreview.summary.changedSpanCount)}
          </strong>
          <span className={styles.metaText}>
            {String(rulesPreview.summary.changedProjectCount)} project ·{" "}
            {String(rulesPreview.summary.changedCategoryCount)} category
          </span>
        </div>
        <div className={styles.rulesMetricCard}>
          <span className={styles.metaText}>Manual override conflicts</span>
          <strong
            className={styles.rulesMetricValue}
            data-testid="proposal-rules-override-conflicts"
          >
            {String(rulesPreview.summary.manualOverrideConflictCount)}
          </strong>
          <span className={styles.metaText}>Manual overrides stay intact</span>
        </div>
      </div>

      {rulesPreview.examples.length > 0 ? (
        <div className={styles.auditTableWrap}>
          <table
            className={`${styles.diffTable} ${styles.rulesExamplesTable}`}
            aria-label="Rule preview before and after examples"
            data-testid="proposal-rules-examples-table"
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
              {rulesPreview.examples.map((ex, idx) => {
                const blocked =
                  ex.blockedByManualOverride.project || ex.blockedByManualOverride.category;
                const activityText = ex.site !== undefined ? `${ex.site} (${ex.app})` : ex.app;
                const whyParts = [
                  `Project: ${formatExampleFieldWhy(ex.after.explanation.project, rulesExpanded)}`,
                  `Category: ${formatExampleFieldWhy(ex.after.explanation.category, rulesExpanded)}`,
                ];
                return (
                  <tr key={`${proposalId}:ex:${String(idx)}:${ex.start}`}>
                    <td>
                      {formatProposalTimestamp(ex.start, reportingTimeZone)} ({formatDurationMs(ex.durationMs)})
                    </td>
                    <td>{activityText}</td>
                    <td>{formatRuleFieldAssignment(ex.before, projectNameById, categoryNameById)}</td>
                    <td>
                      {formatRuleFieldAssignment(ex.after, projectNameById, categoryNameById)}
                      {blocked && (
                        <div>
                          <span className={styles.overrideBadge}>Manual override preserved</span>
                        </div>
                      )}
                    </td>
                    <td>{whyParts.join(" · ")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className={styles.metaText}>
          No assignment changes or manual-override conflicts detected in this sample range.
        </p>
      )}

      <div className={styles.disclosureRow}>
        <button
          type="button"
          className={styles.secondaryButton}
          aria-expanded={rulesExpanded}
          onClick={onToggleRules}
        >
          {rulesExpanded
            ? `Hide proposed rules (${String(rulesPreview.proposedRules.length)})`
            : `Show proposed rules (${String(rulesPreview.proposedRules.length)})`}
        </button>
      </div>

      {rulesExpanded && (
        <div className={styles.disclosureBox} data-testid="proposal-rules-content">
          <strong>Proposed assignment rules (untrusted agent text):</strong>
          {rulesPreview.proposedRules.length === 0 ? (
            <p className={styles.metaText}>Empty ruleset (clears all automatic rules).</p>
          ) : (
            <ol className={styles.rulesDisclosureList}>
              {rulesPreview.proposedRules.map((rule) => (
                <li key={rule.id} className={styles.rulesDisclosureItem}>
                  <span>
                    #{String(rule.priority)} · {rule.name} ({rule.enabled ? "enabled" : "disabled"},{" "}
                    match {rule.matchMode}) → Project: {rule.projectName ?? "Unchanged"} · Category:{" "}
                    {rule.categoryName ?? "Unchanged"}
                  </span>
                  <span className={styles.metaText}>
                    {rule.conditions
                      .map(
                        (cond) =>
                          `${cond.field} ${cond.operator} ${cond.value ?? "[redacted]"}${cond.caseSensitive === true ? " (case-sensitive)" : ""}`,
                      )
                      .join(rule.matchMode === "all" ? " AND " : " OR ")}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}

function formatDiffFieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field;
}

function formatProposalTimestamp(iso: string, timeZone: string): string {
  try {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) {
      return iso;
    }
    return `${formatLocalDateInTimeZone(ms, timeZone)} ${formatLocalTimeInTimeZone(iso, timeZone)}`;
  } catch {
    return iso;
  }
}

function formatDiffFieldValue(field: string, value: string | null, timeZone: string): string {
  if (value === null) {
    return "—";
  }
  if (TIMESTAMP_DIFF_FIELDS.has(field) && /^\d{4}-\d{2}-\d{2}T/.test(value)) {
    return formatProposalTimestamp(value, timeZone);
  }
  return value;
}

export function AgentApprovalsPanel({
  headingRef,
  mode,
  reportingTimeZone,
  projects = [],
  categories = [],
  refreshVersion,
  isMutating,
  canUndo,
  onClose,
  onLoadProposals,
  onLoadRevisions,
  onApproveProposal,
  onRejectProposal,
  onUndoLatest,
  onPendingCountChange,
}: AgentApprovalsPanelProps) {
  const [proposalsState, setProposalsState] = useState<UiAgentProposalsResponseV1 | null>(null);
  const [revisionsState, setRevisionsState] = useState<RevisionsResponseV1 | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyProposalId, setBusyProposalId] = useState<string | null>(null);
  const [expandedNotes, setExpandedNotes] = useState<ReadonlySet<string>>(() => new Set());
  const [expandedRationales, setExpandedRationales] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [expandedRuleLists, setExpandedRuleLists] = useState<ReadonlySet<string>>(() => new Set());
  const projectNameById = new Map(
    projects.map((project) => [project.id, formatOrganizationLabel(project) ?? project.name]),
  );
  const categoryNameById = new Map(
    categories.map((category) => [category.id, formatOrganizationLabel(category) ?? category.name]),
  );

  const requestSeqRef = useRef(0);
  const activeControllerRef = useRef<AbortController | null>(null);

  const fetchAll = useCallback(async () => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    setLoading(true);
    setLoadError(null);
    try {
      const [nextProposals, nextRevisions] = await Promise.all([
        onLoadProposals(controller.signal),
        onLoadRevisions(controller.signal),
      ]);
      if (controller.signal.aborted || requestSeqRef.current !== seq) {
        return;
      }
      setProposalsState(nextProposals);
      setRevisionsState(nextRevisions);
      onPendingCountChange?.(nextProposals.pendingCount);
    } catch (error: unknown) {
      if (controller.signal.aborted || requestSeqRef.current !== seq) {
        return;
      }
      const message =
        error instanceof Error
          ? error.message
          : "Could not load agent proposals and audit history.";
      setLoadError(message);
    } finally {
      if (!controller.signal.aborted && requestSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [onLoadProposals, onLoadRevisions, onPendingCountChange]);

  useEffect(() => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    Promise.all([onLoadProposals(controller.signal), onLoadRevisions(controller.signal)])
      .then(([nextProposals, nextRevisions]) => {
        if (controller.signal.aborted || requestSeqRef.current !== seq) {
          return;
        }
        setProposalsState(nextProposals);
        setRevisionsState(nextRevisions);
        setLoadError(null);
        onPendingCountChange?.(nextProposals.pendingCount);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || requestSeqRef.current !== seq) {
          return;
        }
        const message =
          error instanceof Error
            ? error.message
            : "Could not load agent proposals and audit history.";
        setLoadError(message);
      })
      .finally(() => {
        if (!controller.signal.aborted && requestSeqRef.current === seq) {
          setLoading(false);
        }
      });
    return () => {
      requestSeqRef.current += 1;
      controller.abort();
      if (activeControllerRef.current === controller) {
        activeControllerRef.current = null;
      }
    };
  }, [onLoadProposals, onLoadRevisions, onPendingCountChange, refreshVersion]);

  function toggleSetKey(
    setter: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>,
    id: string,
  ): void {
    setter((current) => {
      const next = new Set(current);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  async function handleApprove(proposal: AgentProposalRecordV1): Promise<void> {
    setActionError(null);
    setBusyProposalId(proposal.id);
    try {
      const result = await onApproveProposal(proposal.id, {
        previewHash: proposal.previewHash,
        expectedRevision: proposal.baseRevision,
      });
      if (!result.ok) {
        setActionError(result.message);
      }
      await fetchAll();
    } finally {
      setBusyProposalId(null);
    }
  }

  async function handleReject(proposal: AgentProposalRecordV1): Promise<void> {
    setActionError(null);
    setBusyProposalId(proposal.id);
    try {
      const result = await onRejectProposal(proposal.id, {
        reason: "Rejected in Daysplice UI.",
      });
      if (!result.ok) {
        setActionError(result.message);
      }
      await fetchAll();
    } finally {
      setBusyProposalId(null);
    }
  }

  const allProposals = proposalsState?.proposals ?? [];
  const pendingProposals = allProposals.filter((item) => item.status === "pending");
  const resolvedProposals = allProposals.filter((item) => item.status !== "pending");
  const currentRevision = proposalsState?.currentRevision ?? revisionsState?.currentRevision ?? 0;
  const effectiveCanUndo = canUndo || proposalsState?.canUndo === true || revisionsState?.canUndo === true;

  return (
    <section
      className={styles.panel}
      aria-label="Agent approvals and audit history"
      data-testid="agent-approvals-panel"
    >
      <div className={styles.header}>
        <div className={styles.titleGroup}>
          <h2 className={styles.title} ref={headingRef} tabIndex={-1}>Agent approvals &amp; audit</h2>
          <p className={styles.subtitle}>
            Only you can approve MCP proposals from this authenticated UI session. Raw ActivityWatch
            evidence stays immutable, and every approved change can be undone.
          </p>
        </div>
        <div className={styles.headerActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={loading || isMutating}
            onClick={() => void fetchAll()}
          >
            Refresh proposals
          </button>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={!effectiveCanUndo || isMutating}
            onClick={() => {
              setActionError(null);
              void onUndoLatest().then((undone) => {
                if (!undone) {
                  setActionError(
                    "Could not undo the latest edit. Refresh proposals and revisions, then try again.",
                  );
                }
                return fetchAll();
              });
            }}
          >
            Undo latest edit
          </button>
          <button type="button" className={styles.secondaryButton} onClick={onClose}>
            Close
          </button>
        </div>
      </div>

      {mode === "demo" && (
        <div className={styles.statusBanner} role="status">
          Demo mode uses synthetic local data and never accepts live MCP proposals. Switch to Live
          mode to review local agent proposals.
        </div>
      )}

      {loadError !== null && (
        <div className={styles.errorBanner} role="alert" data-testid="proposals-load-error">
          <span className={styles.errorTitle}>Could not load agent proposals</span>
          <p className={styles.metaText}>{loadError}</p>
        </div>
      )}

      {actionError !== null && (
        <div className={styles.errorBanner} role="alert" data-testid="proposal-action-error">
          <span className={styles.errorTitle}>Proposal action rejected</span>
          <p className={styles.metaText}>{actionError}</p>
        </div>
      )}

      {loading && proposalsState === null ? (
        <div className={styles.statusBanner} role="status">
          Loading agent proposals and audit history…
        </div>
      ) : (
        <>
          <div className={styles.sectionHeadingRow}>
            <h3 className={styles.sectionTitle}>
              Pending proposals ({String(pendingProposals.length)})
            </h3>
            <p className={styles.metaText}>
              Current revision: r{String(currentRevision)} · Times in {reportingTimeZone}
            </p>
          </div>

          {pendingProposals.length === 0 ? (
            <div className={styles.statusBanner} role="status" data-testid="no-pending-proposals">
              No pending agent proposals waiting for approval.
            </div>
          ) : (
            <ul className={styles.proposalList} data-testid="pending-proposals-list">
              {pendingProposals.map((proposal) => {
                const isStale = proposal.baseRevision !== currentRevision;
                const isBusy = isMutating || busyProposalId === proposal.id;
                const noteExpanded = expandedNotes.has(proposal.id);
                const rationaleExpanded = expandedRationales.has(proposal.id);
                const hasNote =
                  proposal.preview.proposedNote !== null &&
                  proposal.preview.proposedNote.length > 0;
                const hasRationale = proposal.rationale !== null && proposal.rationale.length > 0;

                return (
                  <li
                    key={proposal.id}
                    className={styles.proposalCard}
                    data-testid={`proposal-card-${proposal.id}`}
                    data-stale={isStale ? "true" : "false"}
                  >
                    <div className={styles.cardHeader}>
                      <div className={styles.badgeRow}>
                        <span className={`${styles.pill} ${styles.pillAccent}`}>
                          {OPERATION_LABELS[proposal.operation]}
                        </span>
                        <span className={styles.pill}>
                          {formatDomainBadge(proposal.domain)}
                        </span>
                        {isStale && (
                          <span className={`${styles.pill} ${styles.pillError}`}>
                            Stale (previewed at r{String(proposal.baseRevision)}, current r
                            {String(currentRevision)})
                          </span>
                        )}
                      </div>
                      <span className={styles.metaText}>
                        Base r{String(proposal.baseRevision)} · Expires{" "}
                        {formatProposalTimestamp(proposal.expiresAt, reportingTimeZone)}
                      </span>
                    </div>

                    <p id={`proposal-summary-${proposal.id}`} className={styles.summaryText}>
                      {proposal.preview.summary}
                    </p>

                    <div className={styles.metaGrid}>
                      <span>
                        Proposed by: {proposal.tokenLabel} ({proposal.tokenId})
                      </span>
                      {proposal.preview.affectedRange !== null && (
                        <span>
                          Range:{" "}
                          {formatProposalTimestamp(
                            proposal.preview.affectedRange.start,
                            reportingTimeZone,
                          )}{" "}
                          →{" "}
                          {formatProposalTimestamp(
                            proposal.preview.affectedRange.end,
                            reportingTimeZone,
                          )}{" "}
                          ({formatDurationMs(proposal.preview.affectedRange.durationMs)})
                        </span>
                      )}
                      <span>Preview digest: {proposal.previewHash.slice(0, 12)}…</span>
                    </div>

                    {proposal.preview.rulesPreview !== undefined && (
                      <RuleProposalPreviewBlock
                        proposalId={proposal.id}
                        rulesPreview={proposal.preview.rulesPreview}
                        rulesCountBefore={
                          proposal.preview.changes.find((c) => c.field === "rulesCount")?.before ??
                          null
                        }
                        rulesCountAfter={
                          proposal.preview.changes.find((c) => c.field === "rulesCount")?.after ??
                          null
                        }
                        reportingTimeZone={reportingTimeZone}
                        projectNameById={projectNameById}
                        categoryNameById={categoryNameById}
                        rulesExpanded={expandedRuleLists.has(proposal.id)}
                        onToggleRules={() => toggleSetKey(setExpandedRuleLists, proposal.id)}
                      />
                    )}

                    {proposal.preview.changes.length > 0 &&
                      proposal.preview.rulesPreview === undefined && (
                      <div className={styles.auditTableWrap}>
                        <table className={styles.diffTable} aria-label="Proposed field changes">
                          <thead>
                            <tr>
                              <th scope="col">Field</th>
                              <th scope="col">Before</th>
                              <th scope="col">After</th>
                            </tr>
                          </thead>
                          <tbody>
                            {proposal.preview.changes.map((change) => (
                              <tr key={`${proposal.id}:${change.field}`}>
                                <td>{formatDiffFieldLabel(change.field)}</td>
                                <td>
                                  {formatDiffFieldValue(
                                    change.field,
                                    change.before,
                                    reportingTimeZone,
                                  )}
                                </td>
                                <td>
                                  {formatDiffFieldValue(
                                    change.field,
                                    change.after,
                                    reportingTimeZone,
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {proposal.preview.conflicts.length > 0 && (
                      <div className={styles.conflictBox} role="note">
                        <strong>
                          Overlaps {String(proposal.preview.conflicts.length)} saved{" "}
                          {proposal.preview.conflicts.length === 1 ? "entry" : "entries"} (strategy:{" "}
                          {proposal.preview.conflictResolution ?? "reject"})
                        </strong>
                        {proposal.preview.conflicts.map((conflict) => (
                          <span key={conflict.entryId}>
                            • {conflict.label} (
                            {formatProposalTimestamp(conflict.start, reportingTimeZone)} →{" "}
                            {formatProposalTimestamp(conflict.end, reportingTimeZone)})
                          </span>
                        ))}
                      </div>
                    )}

                    {(hasNote || hasRationale) && (
                      <div className={styles.disclosureRow}>
                        {hasNote && (
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            aria-expanded={noteExpanded}
                            onClick={() => toggleSetKey(setExpandedNotes, proposal.id)}
                          >
                            {noteExpanded ? "Hide proposed note" : "Show proposed note"}
                          </button>
                        )}
                        {hasRationale && (
                          <button
                            type="button"
                            className={styles.secondaryButton}
                            aria-expanded={rationaleExpanded}
                            onClick={() => toggleSetKey(setExpandedRationales, proposal.id)}
                          >
                            {rationaleExpanded ? "Hide agent rationale" : "Show agent rationale"}
                          </button>
                        )}
                      </div>
                    )}

                    {hasNote && noteExpanded && (
                      <div className={styles.disclosureBox} data-testid="proposal-note-content">
                        <strong>Proposed note (untrusted agent text):</strong>
                        {"\n"}
                        {proposal.preview.proposedNote}
                      </div>
                    )}

                    {hasRationale && rationaleExpanded && (
                      <div className={styles.disclosureBox} data-testid="proposal-rationale-content">
                        <strong>Agent rationale (untrusted agent text):</strong>
                        {"\n"}
                        {proposal.rationale}
                      </div>
                    )}

                    <div className={styles.cardActions}>
                      <button
                        type="button"
                        className={styles.primaryButton}
                        disabled={isBusy || isStale}
                        aria-describedby={
                          isStale
                            ? `proposal-summary-${proposal.id} proposal-stale-${proposal.id}`
                            : `proposal-summary-${proposal.id}`
                        }
                        onClick={() => void handleApprove(proposal)}
                      >
                        Approve change
                      </button>
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        disabled={isBusy}
                        aria-describedby={`proposal-summary-${proposal.id}`}
                        onClick={() => void handleReject(proposal)}
                      >
                        Reject
                      </button>
                      {isStale && (
                        <span id={`proposal-stale-${proposal.id}`} className={styles.metaText}>
                          Timeline changed since preview; reject and ask the agent for a fresh
                          preview.
                        </span>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          <div className={styles.auditSection}>
            <h3 className={styles.sectionTitle}>Proposal audit history</h3>
            {resolvedProposals.length === 0 ? (
              <p className={styles.metaText}>No resolved agent proposals yet.</p>
            ) : (
              <div className={styles.auditTableWrap}>
                <table
                  className={styles.diffTable}
                  aria-label="Resolved agent proposals"
                  data-testid="resolved-proposals-table"
                >
                  <thead>
                    <tr>
                      <th scope="col">Status</th>
                      <th scope="col">Operation</th>
                      <th scope="col">Summary</th>
                      <th scope="col">Agent token</th>
                      <th scope="col">Revision</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resolvedProposals.slice(0, 20).map((item) => (
                      <tr key={item.id}>
                        <td>{item.status}</td>
                        <td>{OPERATION_LABELS[item.operation]}</td>
                        <td>{item.preview.summary}</td>
                        <td>
                          {item.tokenLabel} ({item.tokenId})
                        </td>
                        <td>
                          {item.appliedRevision !== null ? `r${String(item.appliedRevision)}` : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <h3 className={styles.sectionTitle}>Recent revision audit log</h3>
            {(revisionsState?.revisions.length ?? 0) === 0 ? (
              <p className={styles.metaText}>No saved edit revisions yet.</p>
            ) : (
              <div className={styles.auditTableWrap}>
                <table
                  className={styles.diffTable}
                  aria-label="Recent edit revisions"
                  data-testid="revisions-audit-table"
                >
                  <thead>
                    <tr>
                      <th scope="col">Rev</th>
                      <th scope="col">Operation</th>
                      <th scope="col">Actor</th>
                      <th scope="col">State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(revisionsState?.revisions ?? []).slice(0, 15).map((rev) => (
                      <tr key={rev.revision}>
                        <td>r{String(rev.revision)}</td>
                        <td>{rev.operation}</td>
                        <td>
                          {rev.actorKind === "autopilot" ? "Autopilot" : rev.sourceSuggestionId ? `Accepted AI suggestion (${sourceLabel(rev.sourceProvider)})` : rev.actorKind === "mcp-approved"
                            ? `MCP approved (${rev.actorTokenLabel ?? rev.actorTokenId ?? "token"})`
                            : "Daysplice UI"}
                        </td>
                        <td>
                          {rev.undoneByRevision !== null
                            ? `Undone by r${String(rev.undoneByRevision)}`
                            : "Active"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}
function sourceLabel(id?: string) {
  const provider = aiProviderIdV1Schema.safeParse(id);
  return provider.success ? DEFAULT_AI_PROVIDER_CATALOG_V1[provider.data].label : id === "demo" ? "Demo provider" : "Local provider";
}
