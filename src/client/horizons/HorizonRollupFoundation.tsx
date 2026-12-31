import { useState } from "react";
import type {
  OrganizationColorV1,
  RollupGranularityV1,
  RollupSummaryResponseV1,
} from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatLocalMonthLabel,
  formatShortLocalDateLabel,
  groupDenseReportItems,
  type LongRangeHorizon,
} from "../../domain/index.ts";
import { getOrganizationToneVar } from "../day-review/organizationColors.ts";
import type { AsyncResource } from "../day-review/useDayReview.ts";
import styles from "./HorizonRollupFoundation.module.css";

export interface HorizonRollupFoundationProps {
  readonly horizon: LongRangeHorizon;
  readonly rollupResource: AsyncResource<RollupSummaryResponseV1> | null;
  readonly customStartDate: string;
  readonly customEndDate: string;
  readonly customRangeError: string | null;
  readonly onChangeCustomDates: (startDate: string, endDate: string) => void;
  readonly onRetry: () => void;
  readonly onOpenDay: (localDate: string) => void;
  readonly onOpenWeek: (localDate: string) => void;
  readonly onOpenMonth: (monthKey: string) => void;
}

function defaultGranularityForHorizon(
  horizon: LongRangeHorizon,
  recommended: RollupGranularityV1,
): RollupGranularityV1 {
  if (horizon === "month") return "day";
  if (horizon === "quarter") return "week";
  if (horizon === "year") return "month";
  return recommended;
}

function formatCoverageStateLabel(
  state: "complete" | "partial" | "empty" | "missing-watcher",
): string {
  switch (state) {
    case "complete":
      return "Complete";
    case "partial":
      return "Partial";
    case "empty":
      return "Empty";
    case "missing-watcher":
      return "No window watcher";
  }
}

interface OrgBreakdownCardProps {
  readonly title: string;
  readonly columnLabel: string;
  readonly sectionLabel: string;
  readonly tableLabel: string;
  readonly swatchClass: string | undefined;
  readonly rows: readonly {
    readonly filterValue: string;
    readonly name: string;
    readonly color: OrganizationColorV1;
    readonly durationMs: number;
    readonly percent: number;
    readonly activeDays: number;
  }[];
}

function OrgBreakdownCard({
  title,
  columnLabel,
  sectionLabel,
  tableLabel,
  swatchClass,
  rows,
}: OrgBreakdownCardProps) {
  return (
    <section className={styles.sectionCard} aria-label={sectionLabel}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {rows.length === 0 ? (
        <p className={styles.metaText}>No matching active time in this horizon.</p>
      ) : (
        <div className={styles.tableWrap}>
          <table className={styles.dataTable} aria-label={tableLabel}>
            <thead>
              <tr>
                <th scope="col">{columnLabel}</th>
                <th scope="col" className={styles.numericCell}>
                  Duration
                </th>
                <th scope="col" className={styles.numericCell}>
                  Share
                </th>
                <th scope="col" className={styles.numericCell}>
                  Days
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.filterValue}>
                  <td>
                    <span className={styles.nameCell}>
                      <span
                        className={swatchClass}
                        style={{ backgroundColor: getOrganizationToneVar(row.color) }}
                        aria-hidden="true"
                      />
                      <span>{row.name}</span>
                    </span>
                  </td>
                  <td className={styles.numericCell}>{formatDurationMs(row.durationMs)}</td>
                  <td className={styles.numericCell}>{String(row.percent)}%</td>
                  <td className={styles.numericCell}>{String(row.activeDays)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

interface GroupedPeriodRow {
  readonly key: string;
  readonly primaryLabel: string;
  readonly spanText: string;
  readonly filteredActiveMs: number;
  readonly percent: number;
  readonly activeDaysText: string;
  readonly actionText: string;
  readonly actionAriaLabel: string;
  readonly onOpen: () => void;
}

function GroupedPeriodTable({
  tableLabel,
  periodColumnLabel,
  rows,
}: {
  readonly tableLabel: string;
  readonly periodColumnLabel: string;
  readonly rows: readonly GroupedPeriodRow[];
}) {
  return (
    <table className={styles.dataTable} aria-label={tableLabel}>
      <thead>
        <tr>
          <th scope="col">{periodColumnLabel}</th>
          <th scope="col">Span</th>
          <th scope="col" className={styles.numericCell}>
            Active
          </th>
          <th scope="col" className={styles.numericCell}>
            Share
          </th>
          <th scope="col" className={styles.numericCell}>
            Active days
          </th>
          <th scope="col">Drill down</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.key}>
            <td>{row.primaryLabel}</td>
            <td>{row.spanText}</td>
            <td className={styles.numericCell}>{formatDurationMs(row.filteredActiveMs)}</td>
            <td className={styles.numericCell}>{String(row.percent)}%</td>
            <td className={styles.numericCell}>{row.activeDaysText}</td>
            <td>
              <button
                type="button"
                className={styles.compactButton}
                aria-label={row.actionAriaLabel}
                onClick={row.onOpen}
              >
                {row.actionText}
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function HorizonRollupFoundation({
  horizon,
  rollupResource,
  customStartDate,
  customEndDate,
  customRangeError,
  onChangeCustomDates,
  onRetry,
  onOpenDay,
  onOpenWeek,
  onOpenMonth,
}: HorizonRollupFoundationProps) {
  const [granularityOverride, setGranularityOverride] = useState<{
    readonly scope: string;
    readonly value: RollupGranularityV1;
  } | null>(null);
  const [expandedOtherScope, setExpandedOtherScope] = useState<string | null>(null);
  const [showTailNoteScope, setShowTailNoteScope] = useState<string | null>(null);

  const rollup = rollupResource?.status === "ready" ? rollupResource.data : null;
  const scope = rollup
    ? `${horizon}:${rollup.range.startDate}:${rollup.range.endDate}:${rollup.basis}:${rollup.filter.projectId ?? ""}:${rollup.filter.categoryId ?? ""}`
    : horizon;
  const otherRowsExpanded = expandedOtherScope === scope;
  const showTailNote = showTailNoteScope === scope;
  const isPending =
    (rollupResource === null || rollupResource.status === "loading") && customRangeError === null;
  const activeGranularity: RollupGranularityV1 =
    granularityOverride !== null && granularityOverride.scope === scope
      ? granularityOverride.value
      : rollup !== null
        ? defaultGranularityForHorizon(horizon, rollup.recommendedGranularity)
        : horizon === "month"
          ? "day"
          : horizon === "quarter"
            ? "week"
            : "month";

  const groupedAttributions =
    rollup !== null
      ? groupDenseReportItems(rollup.byAttribution, rollup.totals.filteredActiveMs, {
          maxVisible: 10,
          expanded: otherRowsExpanded,
        })
      : [];

  return (
    <div className={styles.workspace} data-testid="horizon-rollup-workspace" data-horizon={horizon}>
      <div className={styles.controlsPanel}>
        <div className={styles.controlsRow}>
          {horizon === "custom" ? (
            <div className={styles.customDateRow} role="group" aria-label="Custom date range">
              <label className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>Start date</span>
                <input
                  type="date"
                  className={styles.dateInput}
                  aria-label="Custom start date"
                  value={customStartDate}
                  onChange={(event) => onChangeCustomDates(event.target.value, customEndDate)}
                />
              </label>
              <label className={styles.fieldGroup}>
                <span className={styles.fieldLabel}>End date</span>
                <input
                  type="date"
                  className={styles.dateInput}
                  aria-label="Custom end date"
                  value={customEndDate}
                  onChange={(event) => onChangeCustomDates(customStartDate, event.target.value)}
                />
              </label>
            </div>
          ) : (
            <p className={styles.metaText}>
              {rollup !== null
                ? `${rollup.range.startDate} to ${rollup.range.endDate} · ${String(rollup.range.dayCount)} ${rollup.range.dayCount === 1 ? "day" : "days"} · ${rollup.reportingTimeZone}`
                : "Bounded long-range rollup across local calendar days."}
            </p>
          )}

          {rollup !== null && (
            <div className={styles.modeSwitch} role="group" aria-label="Rollup bucket granularity">
              {(["day", "week", "month"] as const).map((grain) => (
                <button
                  key={grain}
                  type="button"
                  aria-pressed={activeGranularity === grain}
                  onClick={() => setGranularityOverride({ scope, value: grain })}
                >
                  {grain === "day" ? "Daily" : grain === "week" ? "Weekly" : "Monthly"}
                </button>
              ))}
            </div>
          )}
        </div>

        {customRangeError !== null && (
          <div className={styles.errorBanner} role="alert" data-testid="custom-range-error">
            <span>{customRangeError}</span>
          </div>
        )}
      </div>

      {rollupResource?.status === "error" && (
        <div className={styles.errorBanner} role="alert">
          <span>{rollupResource.error.message}</span>
          <button type="button" className={styles.compactButton} onClick={onRetry}>
            Retry rollup
          </button>
        </div>
      )}

      {isPending && (
        <div className={styles.statePanel} role="status" aria-live="polite">
          <h2>Loading {horizon} rollup…</h2>
          <p className={styles.metaText}>
            Aggregating bounded daily rollups without loading raw private details.
          </p>
        </div>
      )}

      {rollup !== null && (
        <>
          {(rollup.truncated ||
            rollup.coverage.partialDays > 0 ||
            rollup.coverage.missingWatcherDays > 0 ||
            rollup.state === "missing-watcher" ||
            (rollup.webIncompleteRanges?.length ?? 0) > 0 ||
            rollup.coverage.emptyDays > 0) && (
            <div className={styles.coverageBanner} role="status" data-testid="rollup-coverage-banner">
              <div>
                <strong>Coverage summary:</strong> {String(rollup.coverage.completeDays)} complete ·{" "}
                {String(rollup.coverage.emptyDays)} empty
                {rollup.coverage.partialDays > 0
                  ? ` · ${String(rollup.coverage.partialDays)} partial${
                      rollup.coverage.incompleteRangeCount > 0
                        ? ` (${String(rollup.coverage.incompleteRangeCount)} incomplete read ${
                            rollup.coverage.incompleteRangeCount === 1 ? "range" : "ranges"
                          })`
                        : ""
                    }`
                  : ""}
                {rollup.coverage.missingWatcherDays > 0
                  ? ` · ${String(rollup.coverage.missingWatcherDays)} missing window watcher`
                  : ""}
                {rollup.coverage.webIncompleteRangeCount > 0
                  ? ` · ${String(rollup.coverage.webIncompleteRangeCount)} partial website attribution ${
                      rollup.coverage.webIncompleteRangeCount === 1 ? "range" : "ranges"
                    }`
                  : ""}
                .
              </div>
              {rollup.truncated && (
                <button type="button" className={styles.compactButton} onClick={onRetry}>
                  Retry incomplete reads
                </button>
              )}
            </div>
          )}

          <section className={styles.summaryGrid} aria-label="Horizon rollup totals">
            <div className={`${styles.summaryCard} ${styles.summaryCardPrimary}`}>
              <div className={styles.summaryLabelRow}>
                <span className={styles.summaryLabel}>
                  {rollup.filter.projectId !== null || rollup.filter.categoryId !== null
                    ? "Filtered active"
                    : "Total active"}
                </span>
                <span className={styles.basisPill} data-testid="rollup-basis-pill">
                  {rollup.basis === "edited" ? "Edited" : "Observed"}
                </span>
              </div>
              <strong className={styles.summaryValue} data-testid="rollup-filtered-active-total">
                {formatDurationMs(rollup.totals.filteredActiveMs)}
              </strong>
              <span className={styles.metaText}>
                {String(rollup.coverage.activeDays)} of {String(rollup.coverage.totalDays)} active{" "}
                {rollup.coverage.totalDays === 1 ? "day" : "days"}
                {rollup.basis === "edited" && rollup.totals.manualEntryMs > 0
                  ? ` · ${formatDurationMs(rollup.totals.manualEntryMs)} manual`
                  : ""}
              </span>
            </div>

            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Unassigned active</span>
              <strong className={styles.summaryValue} data-testid="rollup-unassigned-total">
                {formatDurationMs(rollup.totals.unassignedAnyMs)}
              </strong>
              <span className={styles.metaText}>
                Missing project ({formatDurationMs(rollup.totals.unassignedProjectMs)}) or category (
                {formatDurationMs(rollup.totals.unassignedCategoryMs)})
              </span>
            </div>

            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Unattributed active</span>
              <strong className={styles.summaryValue} data-testid="rollup-unattributed-total">
                {formatDurationMs(rollup.totals.unattributedMs)}
              </strong>
              <span className={styles.metaText}>Manual entries or spans without app/site</span>
            </div>

            <div className={styles.summaryCard}>
              <span className={styles.summaryLabel}>Idle</span>
              <strong className={styles.summaryValue} data-testid="rollup-idle-total">
                {formatDurationMs(rollup.totals.idleMs)}
              </strong>
              <span className={styles.metaText}>Confirmed AFK time</span>
            </div>

            <div className={`${styles.summaryCard} ${styles.summaryCardUnknown}`}>
              <span className={styles.summaryLabel}>Unknown coverage</span>
              <strong className={styles.summaryValue} data-testid="rollup-unknown-total">
                {formatDurationMs(rollup.totals.unknownMs)}
              </strong>
              <span className={styles.metaText}>
                Missing or unconfirmed watcher coverage
                {rollup.basis === "edited" && rollup.totals.hiddenMs > 0
                  ? ` · ${formatDurationMs(rollup.totals.hiddenMs)} hidden`
                  : ""}
              </span>
            </div>
          </section>

          <section className={styles.sectionCard} aria-label="Period rollup buckets">
            <div className={styles.sectionHeader}>
              <div>
                <h2 className={styles.sectionTitle}>
                  {activeGranularity === "day"
                    ? "Daily totals"
                    : activeGranularity === "week"
                      ? "Weekly totals"
                      : "Monthly totals"}
                </h2>
                <p className={styles.metaText}>
                  {activeGranularity === "day"
                    ? "Every local calendar day in the selected horizon, including empty and partial days."
                    : activeGranularity === "week"
                      ? "ISO Monday–Sunday weeks clipped cleanly to the selected horizon."
                      : "Calendar months clipped cleanly to the selected horizon."}
                </p>
              </div>
              <span className={styles.metaText}>
                Recommended granularity: <strong>{rollup.recommendedGranularity}</strong>
              </span>
            </div>

            <div className={styles.tableWrap}>
              {activeGranularity === "day" ? (
                <table className={styles.dataTable} aria-label="Daily rollup summary">
                  <thead>
                    <tr>
                      <th scope="col">Date</th>
                      <th scope="col" className={styles.numericCell}>
                        Active
                      </th>
                      <th scope="col" className={styles.numericCell}>
                        Share
                      </th>
                      <th scope="col" className={styles.numericCell}>
                        Idle
                      </th>
                      <th scope="col" className={styles.numericCell}>
                        Unknown
                      </th>
                      <th scope="col">Coverage</th>
                      <th scope="col">Drill down</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rollup.byDay.map((row) => (
                      <tr key={row.localDate}>
                        <td>
                          {formatShortLocalDateLabel(row.localDate, rollup.reportingTimeZone)} (
                          {row.localDate})
                        </td>
                        <td className={styles.numericCell}>
                          {formatDurationMs(row.filteredActiveMs)}
                        </td>
                        <td className={styles.numericCell}>{String(row.percent)}%</td>
                        <td className={styles.numericCell}>{formatDurationMs(row.idleMs)}</td>
                        <td className={styles.numericCell}>{formatDurationMs(row.unknownMs)}</td>
                        <td>
                          <span className={styles.statusBadge} data-coverage={row.coverageState}>
                            {formatCoverageStateLabel(row.coverageState)}
                          </span>
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.compactButton}
                            aria-label={`Open day ${row.localDate}`}
                            onClick={() => onOpenDay(row.localDate)}
                          >
                            Open day
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : activeGranularity === "week" ? (
                <GroupedPeriodTable
                  tableLabel="Weekly rollup summary"
                  periodColumnLabel="Week"
                  rows={rollup.byWeek.map((row) => ({
                    key: row.weekKey,
                    primaryLabel: row.weekKey,
                    spanText: `${row.clippedStartDate} – ${row.clippedEndDate}${
                      row.partialDays > 0 ? ` (${String(row.partialDays)} partial)` : ""
                    }`,
                    filteredActiveMs: row.filteredActiveMs,
                    percent: row.percent,
                    activeDaysText: `${String(row.activeDays)} / ${String(row.dayCount)}`,
                    actionText: "Open week",
                    actionAriaLabel: `Open week ${row.weekKey} (${row.clippedStartDate} to ${row.clippedEndDate})`,
                    onOpen: () => onOpenWeek(row.clippedStartDate),
                  }))}
                />
              ) : (
                <GroupedPeriodTable
                  tableLabel="Monthly rollup summary"
                  periodColumnLabel="Month"
                  rows={rollup.byMonth.map((row) => {
                    const monthLabel = formatLocalMonthLabel(row.monthKey, rollup.reportingTimeZone);
                    return {
                      key: row.monthKey,
                      primaryLabel: monthLabel,
                      spanText: `${row.clippedStartDate} – ${row.clippedEndDate}${
                        row.partialDays > 0 ? ` (${String(row.partialDays)} partial)` : ""
                      }`,
                      filteredActiveMs: row.filteredActiveMs,
                      percent: row.percent,
                      activeDaysText: `${String(row.activeDays)} / ${String(row.dayCount)}`,
                      actionText: "Open month",
                      actionAriaLabel: `Open month ${monthLabel}`,
                      onOpen: () => onOpenMonth(row.monthKey),
                    };
                  })}
                />
              )}
            </div>
          </section>

          <div className={styles.breakdownGrid}>
            <OrgBreakdownCard
              title="Categories"
              columnLabel="Category"
              sectionLabel="Categories breakdown"
              tableLabel="Rollup categories"
              swatchClass={styles.categoryDot}
              rows={rollup.byCategory}
            />
            <OrgBreakdownCard
              title="Projects"
              columnLabel="Project"
              sectionLabel="Projects breakdown"
              tableLabel="Rollup projects"
              swatchClass={styles.projectSquare}
              rows={rollup.byProject}
            />

            <section className={styles.sectionCard} aria-label="Top apps and sites">
              <h2 className={styles.sectionTitle}>Apps &amp; sites</h2>
              {rollup.byAttribution.length === 0 ? (
                <p className={styles.metaText}>No matching active time in this horizon.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.dataTable} aria-label="Rollup apps and sites">
                    <thead>
                      <tr>
                        <th scope="col">App or site</th>
                        <th scope="col" className={styles.numericCell}>
                          Duration
                        </th>
                        <th scope="col" className={styles.numericCell}>
                          Share
                        </th>
                        <th scope="col" className={styles.numericCell}>
                          Days
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {groupedAttributions.map((entry) =>
                        entry.isOther ? (
                          <tr key={entry.key}>
                            <td>
                              <button
                                type="button"
                                className={styles.compactButton}
                                aria-expanded={false}
                                onClick={() => setExpandedOtherScope(scope)}
                              >
                                Expand {entry.label}
                              </button>
                            </td>
                            <td className={styles.numericCell}>
                              {formatDurationMs(entry.durationMs)}
                            </td>
                            <td className={styles.numericCell}>{String(entry.percent)}%</td>
                            <td className={styles.numericCell}>—</td>
                          </tr>
                        ) : (
                          <tr key={entry.key}>
                            <td>
                              <span>{entry.label}</span>
                              {entry.item !== null &&
                              entry.item.kind === "site" &&
                              entry.item.viaApps.length > 0 ? (
                                <span className={styles.metaText}>
                                  {" "}
                                  via {entry.item.viaApps.join(", ")}
                                </span>
                              ) : null}
                            </td>
                            <td className={styles.numericCell}>
                              {formatDurationMs(entry.durationMs)}
                            </td>
                            <td className={styles.numericCell}>{String(entry.percent)}%</td>
                            <td className={styles.numericCell}>
                              {entry.item !== null ? String(entry.item.activeDays) : "—"}
                            </td>
                          </tr>
                        ),
                      )}
                      {otherRowsExpanded && rollup.byAttribution.length > 11 && (
                        <tr>
                          <td colSpan={4}>
                            <button
                              type="button"
                              className={styles.compactButton}
                              aria-expanded={true}
                              onClick={() => setExpandedOtherScope(null)}
                            >
                              Collapse extra tools
                            </button>
                          </td>
                        </tr>
                      )}
                      {rollup.otherAttribution.itemCount > 0 && (
                        <>
                          <tr>
                            <td>
                              <button
                                type="button"
                                className={styles.compactButton}
                                aria-expanded={showTailNote}
                                onClick={() => setShowTailNoteScope(showTailNote ? null : scope)}
                              >
                                Other beyond top {String(rollup.byAttribution.length)} (
                                {String(rollup.otherAttribution.itemCount)} tools)
                              </button>
                            </td>
                            <td className={styles.numericCell}>
                              {formatDurationMs(rollup.otherAttribution.durationMs)}
                            </td>
                            <td className={styles.numericCell}>
                              {String(rollup.otherAttribution.percent)}%
                            </td>
                            <td className={styles.numericCell}>—</td>
                          </tr>
                          {showTailNote && (
                            <tr>
                              <td colSpan={4} className={styles.metaText}>
                                Long-range rollups keep the top{" "}
                                {String(rollup.byAttribution.length)} ranked apps and sites (plus
                                Unattributed) to keep multi-month payloads fast. Drill down into a
                                Week or Day above to inspect the remaining{" "}
                                {String(rollup.otherAttribution.itemCount)} lower-duration tools.
                              </td>
                            </tr>
                          )}
                        </>
                      )}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
