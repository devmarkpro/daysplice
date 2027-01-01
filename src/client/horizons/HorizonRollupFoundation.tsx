import { usePhoneLayout } from "../ui/usePhoneLayout.ts";
import { HorizonCoverageMetrics } from "./HorizonRollupShared.tsx";
import { useMemo, useState } from "react";
import type {
  RollupGranularityV1,
  RollupSummaryResponseV1,
} from "../../contracts/index.ts";
import type { LongRangeHorizon, RollupColorBy } from "../../domain/index.ts";
import type { AsyncResource } from "../day-review/useDayReview.ts";
import {
  CustomHorizonView,
  CustomRangeControlsPanel,
  buildCustomRollupModel,
  type CustomDisplayMode,
  type CustomTableTab,
} from "./CustomHorizonView.tsx";
import styles from "./HorizonRollupFoundation.module.css";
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
  readonly narrative?: React.ReactNode;
  readonly horizon: LongRangeHorizon;
  readonly rollupResource: AsyncResource<RollupSummaryResponseV1> | null;
  readonly customStartDate: string;
  readonly customEndDate: string;
  readonly customRangeError: string | null;
  readonly anchorDate?: string | null;
  readonly onChangeCustomDates: (startDate: string, endDate: string) => void;
  readonly onRetry: () => void;
  readonly onOpenDay: (localDate: string) => void;
  readonly onOpenWeek: (localDate: string) => void;
  readonly onOpenMonth: (monthKey: string) => void;
  readonly onOpenQuarter: (quarterKey: string) => void;
  readonly onOpenYear: (yearKey: string) => void;
  readonly onOpenReportsRange?: (startDate: string, endDate: string) => void;
}

export function HorizonRollupFoundation({
  horizon,
  rollupResource,
  narrative,
  customStartDate,
  customEndDate,
  customRangeError,
  anchorDate = null,
  onChangeCustomDates,
  onRetry,
  onOpenDay,
  onOpenWeek,
  onOpenMonth,
  onOpenQuarter,
  onOpenYear,
  onOpenReportsRange,
}: HorizonRollupFoundationProps) {
  // Keep presentation choices above loading boundaries so changing period/filter/basis
  // never resets Color by, display mode, or table tab selections.
  const [monthColorBy, setMonthColorBy] = useState<RollupColorBy>("category");
  const [monthDisplayMode, setMonthDisplayMode] = useState<MonthDisplayMode>("visual");
  const [monthTableTab, setMonthTableTab] = useState<MonthTableTab>("day");
  const [quarterColorBy, setQuarterColorBy] = useState<RollupColorBy>("category");
  const [quarterDisplayMode, setQuarterDisplayMode] = useState<QuarterDisplayMode>("visual");
  const [quarterTableTab, setQuarterTableTab] = useState<QuarterTableTab>("week");
  const [yearColorBy, setYearColorBy] = useState<RollupColorBy>("category");
  const [yearDisplayMode, setYearDisplayMode] = useState<YearDisplayMode>("visual");
  const [yearTableTab, setYearTableTab] = useState<YearTableTab>("month");
  const [customColorBy, setCustomColorBy] = useState<RollupColorBy>("category");
  const [customDisplayMode, setCustomDisplayMode] = useState<CustomDisplayMode>("visual");
  const [customGranularityOverride, setCustomGranularityOverride] = useState<{
    readonly rangeKey: string;
    readonly value: RollupGranularityV1;
  } | null>(null);
  const [customTableTabOverride, setCustomTableTabOverride] = useState<{
    readonly rangeKey: string;
    readonly value: CustomTableTab;
  } | null>(null);

  const phone = usePhoneLayout();
  const rollup = rollupResource?.status === "ready" ? rollupResource.data : null;
  const isPending =
    (rollupResource === null || rollupResource.status === "loading") && customRangeError === null;

  const customModel = useMemo(
    () =>
      horizon === "custom" && rollup !== null
        ? buildCustomRollupModel(rollup, customColorBy)
        : null,
    [horizon, rollup, customColorBy],
  );

  const customRangeKey =
    rollup !== null ? `${rollup.range.startDate}:${rollup.range.endDate}` : "";
  const recommendedCustomGranularity: RollupGranularityV1 =
    customModel?.recommendedGranularity ?? rollup?.recommendedGranularity ?? "day";
  const hasManualCustomGranularity =
    customGranularityOverride !== null &&
    customGranularityOverride.rangeKey === customRangeKey &&
    customGranularityOverride.value !== recommendedCustomGranularity;
  const activeCustomGranularity: RollupGranularityV1 = hasManualCustomGranularity
    ? customGranularityOverride.value
    : recommendedCustomGranularity;
  const activeCustomTableTab: CustomTableTab =
    customTableTabOverride !== null && customTableTabOverride.rangeKey === customRangeKey
      ? customTableTabOverride.value
      : activeCustomGranularity;

  const handleChangeCustomDates = (nextStart: string, nextEnd: string): void => {
    if (nextStart !== customStartDate || nextEnd !== customEndDate) {
      setCustomGranularityOverride(null);
      setCustomTableTabOverride(null);
    }
    onChangeCustomDates(nextStart, nextEnd);
  };

  return (
    <div className={styles.workspace} data-testid="horizon-rollup-workspace" data-horizon={horizon}>
      {horizon === "custom" && (
        <CustomRangeControlsPanel
          customStartDate={customStartDate}
          customEndDate={customEndDate}
          customRangeError={customRangeError}
          anchorDate={anchorDate}
          rollup={rollup}
          model={customModel}
          activeGranularity={activeCustomGranularity}
          isManualGranularity={hasManualCustomGranularity}
          colorBy={customColorBy}
          displayMode={customDisplayMode}
          onChangeCustomDates={handleChangeCustomDates}
          onChangeGranularity={(granularity) => {
            if (customRangeKey === "") return;
            setCustomGranularityOverride({ rangeKey: customRangeKey, value: granularity });
            setCustomTableTabOverride({ rangeKey: customRangeKey, value: granularity });
          }}
          onResetGranularity={() => {
            setCustomGranularityOverride(null);
            setCustomTableTabOverride(null);
          }}
          onChangeColorBy={setCustomColorBy}
          onChangeDisplayMode={setCustomDisplayMode}
          {...(onOpenReportsRange !== undefined ? { onOpenReportsRange } : {})}
        />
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

      {rollup !== null && !(phone && horizon === "custom") && narrative}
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

      {rollup !== null && horizon === "custom" && customModel !== null && (
        <CustomHorizonView
          rollup={rollup}
          model={customModel}
          activeGranularity={activeCustomGranularity}
          isManualGranularity={hasManualCustomGranularity}
          colorBy={customColorBy}
          displayMode={customDisplayMode}
          tableTab={activeCustomTableTab}
          onChangeTableTab={(tab) =>
            setCustomTableTabOverride({ rangeKey: customRangeKey, value: tab })
          }
          onRetry={onRetry}
          onOpenDay={onOpenDay}
          onOpenWeek={onOpenWeek}
          onOpenMonth={onOpenMonth}
          onOpenQuarter={onOpenQuarter}
        />
      )}
      {phone && rollup && horizon === "custom" && narrative}
      {phone && rollup && (
        <section className={styles.summaryGrid} aria-label="Range coverage details">
          <HorizonCoverageMetrics rollup={rollup} />
        </section>
      )}
    </div>
  );
}
