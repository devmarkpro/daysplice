import { useEffect, useId, useMemo, useRef, useState } from "react";
import type {
  AssignmentRuleDraftInputV1,
  CategoryV1,
  EditedTimelineSpanV1,
  ProjectV1,
  ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatLocalDateInTimeZone,
  formatLocalTimeInTimeZone,
  formatShortLocalDateLabel,
  matchesOrganizationFilter,
  organizeUnassignedTime,
  type OrganizeGroup,
} from "../../domain/index.ts";
import type { DayspliceClient } from "../api/index.ts";
import { DayReviewIcon } from "../day-review/Icons.tsx";
import { OrganizationPicker } from "../day-review/OrganizationPicker.tsx";
import { ToolIcon } from "../ui/ToolIcon.tsx";
import dayStyles from "../day-review/DayReview.module.css";
import reportStyles from "./ReportsWorkspace.module.css";
import css from "./OrganizeSection.module.css";
import { NamesPanel, SuggestedName, useCatalogNames, type CatalogNames, type OrganizeNamesApi } from "./OrganizeNames.tsx";

export interface OrganizeRuleRequest {
  readonly draft: AssignmentRuleDraftInputV1;
  readonly startDate: string;
  readonly endDate: string;
}

export interface OrganizeApi {
  readonly loadEditedTimeline: DayspliceClient["getEditedTimeline"];
  readonly projects: readonly ProjectV1[];
  readonly categories: readonly CategoryV1[];
  /** Changes after rules or edits are saved, so the groups reflect the latest assignments. */
  readonly refreshVersion: number;
  readonly busy: boolean;
  readonly onReviewRule: (request: OrganizeRuleRequest) => void;
  /**
   * The rule applied from this section and the revision it made, offered for Undo until anything else changes.
   * `focus` asks for the status to take focus once, because the rule builder closed over this section.
   */
  readonly applied: { readonly ruleName: string; readonly revision: number; readonly focus: boolean } | null;
  readonly onUndo: () => void;
  readonly onAppliedFocused: () => void;
  /** AI names for new projects and categories; absent where the AI routes aren't available. */
  readonly names: OrganizeNamesApi | null;
}

const KIND_LABEL = { site: "Website", app: "App", title: "Title word" } as const;
function ruleText({ field, operator, value }: OrganizeGroup["condition"]) {
  if (field === "title") return `Window title contains “${value}”`;
  if (field === "app") return `App equals ${value}`;
  return operator === "domain-matches" ? `Website host matches ${value}` : `Website host is ${value}`;
}

type Loaded =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | {
      readonly status: "ready";
      readonly key: string;
      readonly spans: readonly EditedTimelineSpanV1[];
      readonly truncated: boolean;
      readonly revision: number;
      readonly canUndo: boolean;
    };

function percent(part: number, whole: number) {
  return whole > 0 ? Math.round((100 * part) / whole) : 0;
}

function GroupIcon({ group }: { readonly group: OrganizeGroup }) {
  if (group.kind === "title") return <DayReviewIcon name="folder" />;
  return <ToolIcon label={group.label} kind={group.kind} size="compact" />;
}

function GroupRow({
  group,
  api,
  zone,
  range,
  assignableMs,
  refreshing,
  names,
}: {
  readonly group: OrganizeGroup;
  readonly api: OrganizeApi;
  readonly zone: string;
  readonly range: { readonly startDate: string; readonly endDate: string };
  readonly assignableMs: number;
  /** The groups came from an older timeline and are about to change. */
  readonly refreshing: boolean;
  readonly names: CatalogNames;
}) {
  const headingId = useId();
  const projectId = useId();
  const categoryId = useId();
  const hintId = useId();
  const [targets, setTargets] = useState({ project: "", category: "" });
  const [showHint, setShowHint] = useState(false);
  const [showSamples, setShowSamples] = useState(false);
  const missing = [
    group.missingProjectMs > 0 ? "project" : null,
    group.missingCategoryMs > 0 ? "category" : null,
  ].filter(Boolean).join(" and ");
  const chosen = targets.project !== "" || targets.category !== "";
  const share = percent(group.durationMs, assignableMs);

  function choose(field: "project" | "category", id: string) {
    setTargets((current) => ({ ...current, [field]: id }));
    if (id !== "") setShowHint(false);
  }

  const [deciding, setDeciding] = useState(false);
  const suggestions = names.suggestionsFor(group.key).filter((row) =>
    row.field === "project" ? group.missingProjectMs > 0 : group.missingCategoryMs > 0);

  function review() {
    // The button stays enabled so a press explains what is missing instead of doing nothing.
    if (!chosen) {
      setShowHint(true);
      document.getElementById(projectId)?.focus();
      return;
    }
    openRule(targets);
  }

  async function decide(action: "accept" | "dismiss", row: (typeof suggestions)[number]) {
    setDeciding(true);
    try {
      const created = await names.decide(action, row);
      if (!created) return;
      // The new item fills its field, and a choice the person already made for the other field stays.
      const next = { ...targets, [created.field]: created.id };
      setTargets(next);
      openRule(next);
    } finally {
      setDeciding(false);
    }
  }

  function openRule(chosenTargets: { readonly project: string; readonly category: string }) {
    api.onReviewRule({
      startDate: range.startDate,
      endDate: range.endDate,
      draft: {
        id: `rule-organize-${Date.now().toString(36)}`,
        name: `${KIND_LABEL[group.kind]}: ${group.label}`.slice(0, 120),
        enabled: true,
        priority: 0,
        matchMode: "all",
        conditions: [{ ...group.condition }],
        projectId: chosenTargets.project || null,
        categoryId: chosenTargets.category || null,
      },
    });
  }

  return (
    <li className={css.group} aria-labelledby={headingId} data-testid="organize-group" data-kind={group.kind}>
      <div className={css.groupHead}>
        <span className={css.groupIcon} aria-hidden="true">
          <GroupIcon group={group} />
        </span>
        <div className={css.groupText}>
          <strong id={headingId}>{group.label}</strong>
          <span>
            {KIND_LABEL[group.kind]} · {group.captureCount} {group.captureCount === 1 ? "capture" : "captures"} · missing{" "}
            {missing}
          </span>
        </div>
        <strong className={css.groupDuration}>{formatDurationMs(group.durationMs)}</strong>
      </div>
      <div className={css.share}>
        <span className={css.shareTrack} aria-hidden="true">
          <span style={{ inlineSize: `${String(Math.max(share, 1))}%` }} />
        </span>
        <span>{share}% of assignable time</span>
      </div>
      {suggestions.length > 0 && (
        <div className={css.suggestions}>
          {suggestions.map((row) => (
            <SuggestedName key={row.id} row={row} busy={api.busy || refreshing || deciding}
              onAccept={() => void decide("accept", row)} onDismiss={() => void decide("dismiss", row)} />
          ))}
        </div>
      )}
      <div className={css.groupBody}>
        <p className={css.ruleText}>
          <span className={css.ruleLabel}>When</span>
          <code className={css.ruleChip}>{ruleText(group.condition)}</code>
        </p>
        <div className={css.groupActions}>
          <div className={css.picker}>
            <label htmlFor={projectId}>Project</label>
            <OrganizationPicker id={projectId} kind="project" items={api.projects} label={`Project for ${group.label}`}
              value={targets.project} disabled={api.busy} options={[{ value: "", label: "Leave unchanged" }]}
              onChange={(id) => choose("project", id)} />
          </div>
          <div className={css.picker}>
            <label htmlFor={categoryId}>Category</label>
            <OrganizationPicker id={categoryId} kind="category" items={api.categories} label={`Category for ${group.label}`}
              value={targets.category} disabled={api.busy} options={[{ value: "", label: "Leave unchanged" }]}
              onChange={(id) => choose("category", id)} />
          </div>
          <button type="button" className={chosen ? dayStyles.primaryButton : dayStyles.secondaryButton}
            disabled={api.busy || refreshing} aria-describedby={showHint ? hintId : undefined} onClick={review}>
            Review rule
          </button>
        </div>
        {showHint && (
          <p id={hintId} className={css.hint} role="status">
            Choose a project or a category for this rule first.
          </p>
        )}
        <details className={css.samples} open={showSamples} onToggle={(event) => setShowSamples(event.currentTarget.open)}>
          <summary>Sample captures</summary>
          {showSamples && (
            <ul>
              {group.samples.map((sample) => (
                <li key={`${sample.start}:${sample.title}`}>
                  <span className={css.sampleTime}>
                    {formatShortLocalDateLabel(formatLocalDateInTimeZone(Date.parse(sample.start), zone), zone)}{" "}
                    {formatLocalTimeInTimeZone(sample.start, zone)}
                  </span>
                  <span className={css.sampleTitle}>{sample.title || "No window title"}</span>
                  <span className={css.sampleMeta}>
                    {sample.site ?? sample.app} · {formatDurationMs(sample.durationMs)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </details>
      </div>
    </li>
  );
}

/**
 * Groups the unassigned time in the report range and turns a group into a reviewed rule.
 * Titles load through the local timeline read and never leave this tab.
 */
export function OrganizeSection({ api, report }: { readonly api: OrganizeApi; readonly report: ReportSummaryResponseV1 }) {
  const headingId = useId();
  const zone = report.reportingTimeZone;
  const query = useMemo(
    () => ({
      kind: "half-open-range" as const,
      deviceId: report.device.deviceId,
      start: report.range.start,
      end: report.range.end,
    }),
    [report.device.deviceId, report.range.start, report.range.end],
  );
  const loadKey = `${query.deviceId}:${query.start}:${query.end}:${String(api.refreshVersion)}`;
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const { loadEditedTimeline } = api;
  const names = useCatalogNames(api.names, report, api.refreshVersion);

  useEffect(() => {
    const controller = new AbortController();
    loadEditedTimeline(query, controller.signal).then(
      (response) => {
        if (controller.signal.aborted) return;
        setLoaded({
          status: "ready",
          key: loadKey,
          spans: response.edited.spans,
          truncated: response.truncated,
          revision: response.revision,
          canUndo: response.canUndo,
        });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setLoaded({ status: "error", message: error instanceof Error ? error.message : "Couldn’t load the range." });
      },
    );
    return () => controller.abort();
  }, [loadEditedTimeline, query, loadKey, attempt]);

  const { projectId: filterProjectId, categoryId: filterCategoryId } = report.filter;
  const result = useMemo(() => {
    if (loaded.status !== "ready") return null;
    const filter = { projectId: filterProjectId, categoryId: filterCategoryId };
    return organizeUnassignedTime(loaded.spans.filter((span) => matchesOrganizationFilter(span, filter)));
  }, [loaded, filterProjectId, filterCategoryId]);
  const range = useMemo(() => {
    const endMs = Math.max(Date.parse(report.range.start), Date.parse(report.range.end) - 1);
    return {
      startDate: formatLocalDateInTimeZone(Date.parse(report.range.start), zone),
      endDate: formatLocalDateInTimeZone(endMs, zone),
    };
  }, [report.range.start, report.range.end, zone]);
  const stale = loaded.status === "ready" && loaded.key !== loadKey;
  const { applied, onAppliedFocused } = api;
  const showApplied =
    applied !== null && !stale && loaded.status === "ready" && loaded.canUndo && loaded.revision === applied.revision;
  const appliedRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const undoPressedRef = useRef(false);
  useEffect(() => {
    if (!showApplied || !applied.focus) return;
    appliedRef.current?.focus();
    onAppliedFocused();
  }, [showApplied, applied, onAppliedFocused]);
  useEffect(() => {
    // Only a successful Undo clears `applied`. It removes the status that held focus, so focus
    // moves to the section it updated.
    if (applied !== null || !undoPressedRef.current) return;
    undoPressedRef.current = false;
    headingRef.current?.focus();
  }, [applied]);

  return (
    <section className={reportStyles.sectionPanel} id="organize" aria-labelledby={headingId} aria-busy={stale || loaded.status === "loading"}>
      <div className={reportStyles.sectionHeader}>
        <div>
          <h2 ref={headingRef} id={headingId} tabIndex={-1} className={reportStyles.sectionTitle}>
            How much of this time is organized?
          </h2>
          <p className={reportStyles.metaText}>
            Turn the largest unassigned groups into rules. Nothing changes until you apply a rule, explicit
            assignments keep priority, and window titles stay on this device.
            {report.basis === "observed" && " Organize always uses Edited time, because that is where rules apply."}
          </p>
        </div>
      </div>

      {showApplied && (
        <div ref={appliedRef} tabIndex={-1} className={css.applied} role="status" data-testid="organize-applied">
          <span>Rule “{applied.ruleName}” applied to all history.</span>
          <button type="button" className={reportStyles.secondaryButton} disabled={api.busy}
            onClick={() => {
              undoPressedRef.current = true;
              api.onUndo();
            }}>
            Undo
          </button>
        </div>
      )}

      {loaded.status === "loading" && <p role="status">Loading the range…</p>}
      {loaded.status === "error" && (
        <div className={css.error} role="alert">
          <span>{loaded.message}</span>
          <button type="button" className={reportStyles.secondaryButton}
            onClick={() => {
              setLoaded({ status: "loading" });
              setAttempt((value) => value + 1);
            }}>
            Retry
          </button>
        </div>
      )}

      {result !== null && (
        <>
          {loaded.status === "ready" && loaded.truncated && (
            <p className={reportStyles.metaText} role="note">
              ActivityWatch returned only part of this range, so the groups cover the time it sent.
            </p>
          )}
          <div className={css.coverage} data-testid="organize-coverage">
            <p className={css.headline}>
              <strong>{percent(result.coverage.organizedMs, result.coverage.activeMs)}%</strong> of{" "}
              {formatDurationMs(result.coverage.activeMs)} active time has a project and a category
            </p>
            <div className={css.meter} aria-hidden="true">
              <span data-part="organized" style={{ flexGrow: result.coverage.organizedMs }} />
              <span data-part="ready" style={{ flexGrow: result.coverage.ruleReadyMs }} />
              <span data-part="manual" style={{ flexGrow: result.coverage.unassignedMs - result.coverage.ruleReadyMs }} />
            </div>
            <dl className={css.legend}>
              <div data-part="organized">
                <dt>Organized</dt>
                <dd>{formatDurationMs(result.coverage.organizedMs)}</dd>
              </div>
              <div data-part="ready">
                <dt>A rule can assign</dt>
                <dd>{formatDurationMs(result.coverage.ruleReadyMs)}</dd>
              </div>
              <div data-part="manual">
                <dt>Needs a manual choice</dt>
                <dd>{formatDurationMs(result.coverage.unassignedMs - result.coverage.ruleReadyMs)}</dd>
              </div>
            </dl>
          </div>

          {result.coverage.unassignedMs === 0 ? (
            <p className={css.empty}>Everything in this range has a project and a category.</p>
          ) : result.groups.length === 0 ? (
            <p className={css.empty}>
              No group is large enough to suggest a rule. Saved entries, private browsing and cleared fields need a
              manual choice in Day or Week.
            </p>
          ) : (
            <>
              {api.names && <NamesPanel names={names} demo={api.names.demo} groupCount={result.groups.length}
                hasTitleGroups={result.groups.some((group) => group.kind === "title")} />}
              <p className={reportStyles.metaText}>
                Largest groups first. A capture can be in an app group and a title word group, so the shares can add
                up to more than 100%.
              </p>
              <ol className={css.groups}>
                {result.groups.map((group) => (
                  <GroupRow key={group.key} group={group} api={api} zone={zone} range={range}
                    assignableMs={result.coverage.ruleReadyMs} refreshing={stale} names={names} />
                ))}
              </ol>
            </>
          )}
        </>
      )}
    </section>
  );
}
