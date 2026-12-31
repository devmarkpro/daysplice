import { useState } from "react";
import type { RollupGranularityV1, RollupSummaryResponseV1 } from "../../contracts/index.ts";
import {
  formatDurationMs,
  formatLocalMonthLabel,
  formatShortLocalDateLabel,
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
  const scope = rollup ? `${horizon}:${rollup.range.startDate}:${rollup.range.endDate}` : horizon;
  const otherRowsExpanded = expandedOtherScope === scope;
  const showTailNote = showTailNoteScope === scope;
  const isPending = (rollupResource === null || rollupResource.status === "loading") && customRangeError === null;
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
            rollup.state === "missing-watcher" ||
            (rollup.webIncompleteRanges?.length ?? 0) > 0 ||
            rollup.coverage.emptyDays > 0) && (
            <div className={styles.coverageBanner} role="status" data-testid="rollup-coverage-banner">
              <div>
                <strong>Coverage summary:</strong> {String(rollup.coverage.completeDays)} complete ·{" "}
                {String(rollup.coverage.emptyDays)} empty
                {rollup.coverage.partialDays > 0
                  ? ` · ${String(rollup.coverage.partialDays)} partial (${String(rollup.coverage.incompleteRangeCount)} incomplete read ${rollup.coverage.incompleteRangeCount === 1 ? "range" : "ranges"})`
                  : ""}
                {rollup.coverage.missingWatcherDays > 0
                  ? ` · ${String(rollup.coverage.missingWatcherDays)} missing window watcher`
                  : ""}
                {rollup.coverage.webIncompleteRangeCount > 0
                  ? ` · ${String(rollup.coverage.webIncompleteRangeCount)} partial website attribution ${rollup.coverage.webIncompleteRangeCount === 1 ? "range" : "ranges"}`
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
                <table className={styles.dataTable} aria-label="Weekly rollup summary">
                  <thead>
                    <tr>
                      <th scope="col">Week</th>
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
                    {rollup.byWeek.map((row) => (
                      <tr key={row.weekKey}>
                        <td>{row.weekKey}</td>
                        <td>
                          {row.clippedStartDate} – {row.clippedEndDate}
                          {row.partialDays > 0 ? ` (${String(row.partialDays)} partial)` : ""}
                        </td>
                        <td className={styles.numericCell}>
                          {formatDurationMs(row.filteredActiveMs)}
                        </td>
                        <td className={styles.numericCell}>{String(row.percent)}%</td>
                        <td className={styles.numericCell}>
                          {String(row.activeDays)} / {String(row.dayCount)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.compactButton}
                            aria-label={`Open week ${row.weekKey} (${row.clippedStartDate} to ${row.clippedEndDate})`}
                            onClick={() => onOpenWeek(row.clippedStartDate)}
                          >
                            Open week
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className={styles.dataTable} aria-label="Monthly rollup summary">
                  <thead>
                    <tr>
                      <th scope="col">Month</th>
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
                    {rollup.byMonth.map((row) => (
                      <tr key={row.monthKey}>
                        <td>{formatLocalMonthLabel(row.monthKey, rollup.reportingTimeZone)}</td>
                        <td>
                          {row.clippedStartDate} – {row.clippedEndDate}
                          {row.partialDays > 0 ? ` (${String(row.partialDays)} partial)` : ""}
                        </td>
                        <td className={styles.numericCell}>
                          {formatDurationMs(row.filteredActiveMs)}
                        </td>
                        <td className={styles.numericCell}>{String(row.percent)}%</td>
                        <td className={styles.numericCell}>
                          {String(row.activeDays)} / {String(row.dayCount)}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={styles.compactButton}
                            aria-label={`Open month ${formatLocalMonthLabel(row.monthKey, rollup.reportingTimeZone)}`}
                            onClick={() => onOpenMonth(row.monthKey)}
                          >
                            Open month
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <div className={styles.breakdownGrid}>
            <section className={styles.sectionCard} aria-label="Categories breakdown">
              <h2 className={styles.sectionTitle}>Categories</h2>
              {rollup.byCategory.length === 0 ? (
                <p className={styles.metaText}>No matching active time in this horizon.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.dataTable} aria-label="Rollup categories">
                    <thead>
                      <tr>
                        <th scope="col">Category</th>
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
                      {rollup.byCategory.map((row) => (
                          <tr key={row.filterValue}>
                            <td>
                              <span className={styles.nameCell}>
                                <span
                                  className={styles.categoryDot}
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

            <section className={styles.sectionCard} aria-label="Projects breakdown">
              <h2 className={styles.sectionTitle}>Projects</h2>
              {rollup.byProject.length === 0 ? (
                <p className={styles.metaText}>No matching active time in this horizon.</p>
              ) : (
                <div className={styles.tableWrap}>
                  <table className={styles.dataTable} aria-label="Rollup projects">
                    <thead>
                      <tr>
                        <th scope="col">Project</th>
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
                      {rollup.byProject.map((row) => (
                          <tr key={row.filterValue}>
                            <td>
                              <span className={styles.nameCell}>
                                <span
                                  className={styles.projectSquare}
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
                      {(() => {
                        const visibleLimit = 10;
                        const collapseTail =
                          !otherRowsExpanded && rollup.byAttribution.length > visibleLimit + 1;
                        const shownRows = collapseTail
                          ? rollup.byAttribution.slice(0, visibleLimit)
                          : rollup.byAttribution;
                        const hiddenRows = collapseTail
                          ? rollup.byAttribution.slice(visibleLimit)
                          : [];
                        const hiddenMs = hiddenRows.reduce((acc, item) => acc + item.durationMs, 0);
                        const hiddenPercent =
                          rollup.totals.filteredActiveMs > 0
                            ? Math.round((hiddenMs / rollup.totals.filteredActiveMs) * 100)
                            : 0;

                        return (
                          <>
                            {shownRows.map((row) => (
                              <tr key={row.key}>
                                <td>
                                  <span>{row.label}</span>
                                  {row.kind === "site" && row.viaApps.length > 0 ? (
                                    <span className={styles.metaText}>
                                      {" "}
                                      via {row.viaApps.join(", ")}
                                    </span>
                                  ) : null}
                                </td>
                                <td className={styles.numericCell}>
                                  {formatDurationMs(row.durationMs)}
                                </td>
                                <td className={styles.numericCell}>{String(row.percent)}%</td>
                                <td className={styles.numericCell}>{String(row.activeDays)}</td>
                              </tr>
                            ))}
                            {rollup.byAttribution.length > visibleLimit + 1 && (
                              <tr>
                                <td>
                                  <button
                                    type="button"
                                    className={styles.compactButton}
                                    aria-expanded={otherRowsExpanded}
                                    onClick={() =>
                                      setExpandedOtherScope(otherRowsExpanded ? null : scope)
                                    }
                                  >
                                    {otherRowsExpanded
                                      ? "Collapse extra tools"
                                      : `Expand Other (${String(hiddenRows.length)} tools)`}
                                  </button>
                                </td>
                                <td className={styles.numericCell}>
                                  {otherRowsExpanded ? "—" : formatDurationMs(hiddenMs)}
                                </td>
                                <td className={styles.numericCell}>
                                  {otherRowsExpanded ? "—" : `${String(hiddenPercent)}%`}
                                </td>
                                <td className={styles.numericCell}>—</td>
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
                                      onClick={() =>
                                        setShowTailNoteScope(showTailNote ? null : scope)
                                      }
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
                                      {String(rollup.byAttribution.length)} ranked apps and sites
                                      (plus Unattributed) to keep multi-month payloads fast. Drill
                                      down into a Week or Day above to inspect the remaining{" "}
                                      {String(rollup.otherAttribution.itemCount)} lower-duration
                                      tools.
                                    </td>
                                  </tr>
                                )}
                              </>
                            )}
                          </>
                        );
                      })()}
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
