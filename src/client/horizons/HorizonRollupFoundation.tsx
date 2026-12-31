import { useState } from "react";
import type {
  RollupGranularityV1,
  RollupSummaryResponseV1,
} from "../../contracts/index.ts";
import type { LongRangeHorizon, RollupColorBy } from "../../domain/index.ts";
import type { AsyncResource } from "../day-review/useDayReview.ts";
import styles from "./HorizonRollupFoundation.module.css";
import {
  HorizonBreakdownSection,
  HorizonCoverageBanner,
  HorizonDailyTable,
  HorizonGroupedPeriodTable,
  HorizonSummaryStrip,
  buildMonthlyTableRows,
  buildWeeklyTableRows,
} from "./HorizonRollupShared.tsx";
import {
  MonthHorizonView,
  type MonthDisplayMode,
  type MonthTableTab,
} from "./MonthHorizonView.tsx";
import {
  QuarterHorizonView,
  type QuarterDisplayMode,
  type QuarterTableTab,
} from "./QuarterHorizonView.tsx";
import {
  YearHorizonView,
  type YearDisplayMode,
  type YearTableTab,
} from "./YearHorizonView.tsx";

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
  readonly onOpenQuarter: (quarterKey: string) => void;
  readonly onOpenYear: (yearKey: string) => void;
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
  onOpenQuarter,
  onOpenYear,
}: HorizonRollupFoundationProps) {
  const [granularityOverride, setGranularityOverride] = useState<{
    readonly scope: string;
    readonly value: RollupGranularityV1;
  } | null>(null);
  // Keep Month, Quarter, and Year presentation choices above loading boundaries so changing
  // period/filter/basis never resets Color by, display mode, or table tab selections.
  const [monthColorBy, setMonthColorBy] = useState<RollupColorBy>("category");
  const [monthDisplayMode, setMonthDisplayMode] = useState<MonthDisplayMode>("visual");
  const [monthTableTab, setMonthTableTab] = useState<MonthTableTab>("day");
  const [quarterColorBy, setQuarterColorBy] = useState<RollupColorBy>("category");
  const [quarterDisplayMode, setQuarterDisplayMode] = useState<QuarterDisplayMode>("visual");
  const [quarterTableTab, setQuarterTableTab] = useState<QuarterTableTab>("week");
  const [yearColorBy, setYearColorBy] = useState<RollupColorBy>("category");
  const [yearDisplayMode, setYearDisplayMode] = useState<YearDisplayMode>("visual");
  const [yearTableTab, setYearTableTab] = useState<YearTableTab>("month");

  const rollup = rollupResource?.status === "ready" ? rollupResource.data : null;
  const scope = rollup
    ? `${horizon}:${rollup.range.startDate}:${rollup.range.endDate}:${rollup.basis}:${rollup.filter.projectId ?? ""}:${rollup.filter.categoryId ?? ""}`
    : horizon;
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

  const hasSpecializedView =
    (horizon === "month" || horizon === "quarter" || horizon === "year") && rollup !== null;

  return (
    <div className={styles.workspace} data-testid="horizon-rollup-workspace" data-horizon={horizon}>
      {!hasSpecializedView && (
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
      )}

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

      {rollup !== null && horizon === "month" && (
        <MonthHorizonView
          rollup={rollup}
          colorBy={monthColorBy}
          displayMode={monthDisplayMode}
          tableTab={monthTableTab}
          onChangeColorBy={setMonthColorBy}
          onChangeDisplayMode={setMonthDisplayMode}
          onChangeTableTab={setMonthTableTab}
          onRetry={onRetry}
          onOpenDay={onOpenDay}
          onOpenWeek={onOpenWeek}
          onOpenMonth={onOpenMonth}
        />
      )}

      {rollup !== null && horizon === "quarter" && (
        <QuarterHorizonView
          rollup={rollup}
          colorBy={quarterColorBy}
          displayMode={quarterDisplayMode}
          tableTab={quarterTableTab}
          onChangeColorBy={setQuarterColorBy}
          onChangeDisplayMode={setQuarterDisplayMode}
          onChangeTableTab={setQuarterTableTab}
          onRetry={onRetry}
          onOpenDay={onOpenDay}
          onOpenWeek={onOpenWeek}
          onOpenMonth={onOpenMonth}
          onOpenQuarter={onOpenQuarter}
        />
      )}

      {rollup !== null && horizon === "year" && (
        <YearHorizonView
          rollup={rollup}
          colorBy={yearColorBy}
          displayMode={yearDisplayMode}
          tableTab={yearTableTab}
          onChangeColorBy={setYearColorBy}
          onChangeDisplayMode={setYearDisplayMode}
          onChangeTableTab={setYearTableTab}
          onRetry={onRetry}
          onOpenDay={onOpenDay}
          onOpenWeek={onOpenWeek}
          onOpenMonth={onOpenMonth}
          onOpenQuarter={onOpenQuarter}
          onOpenYear={onOpenYear}
        />
      )}

      {rollup !== null && horizon !== "month" && horizon !== "quarter" && horizon !== "year" && (
        <>
          <HorizonCoverageBanner rollup={rollup} onRetry={onRetry} />
          <HorizonSummaryStrip rollup={rollup} />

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
                <HorizonDailyTable
                  days={rollup.byDay}
                  reportingTimeZone={rollup.reportingTimeZone}
                  onOpenDay={onOpenDay}
                />
              ) : activeGranularity === "week" ? (
                <HorizonGroupedPeriodTable
                  tableLabel="Weekly rollup summary"
                  periodColumnLabel="Week"
                  rows={buildWeeklyTableRows(rollup, onOpenWeek)}
                />
              ) : (
                <HorizonGroupedPeriodTable
                  tableLabel="Monthly rollup summary"
                  periodColumnLabel="Month"
                  rows={buildMonthlyTableRows(rollup, onOpenMonth)}
                />
              )}
            </div>
          </section>

          <HorizonBreakdownSection rollup={rollup} scope={scope} />
        </>
      )}
    </div>
  );
}
