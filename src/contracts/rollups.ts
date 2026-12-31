import { z } from "zod";
import {
  activityReadStateV1Schema,
  discoveredDeviceV1Schema,
  incompleteRangeV1Schema,
  incompleteWebRangeV1Schema,
} from "./activityWatch.ts";
import {
  categoryV1Schema,
  organizationColorV1Schema,
  projectV1Schema,
} from "./organization.ts";
import {
  reportAttributionKindV1Schema,
  reportBasisV1Schema,
  reportFilterV1Schema,
  reportTotalsV1Schema,
  validateReportTotalsAndBreakdowns,
} from "./reports.ts";
import { isoCalendarDateV1Schema } from "./timeline.ts";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const REPORTS_ROLLUP_ENDPOINT_PATH = "/api/v1/reports/rollup" as const;
export const ROLLUP_MAX_DAYS = 366 as const;
export const ROLLUP_MAX_ATTRIBUTION_ROWS = 50 as const;
export const ROLLUP_MAX_INCOMPLETE_RANGES = 100 as const;

const MS_PER_UTC_DAY = 24 * 60 * 60_000;
const ISO_MONTH_KEY_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_QUARTER_KEY_REGEX = /^\d{4}-Q[1-4]$/;
const ISO_YEAR_KEY_REGEX = /^\d{4}$/;
const ISO_WEEK_KEY_REGEX = /^\d{4}-W(0[1-9]|[1-4]\d|5[0-3])$/;

// Keep rollup queries inside 0002..9998 so exclusive next-day bounds, ICU/V8 year-0
// formatting (0000-12-31 formats as year 1 BC), and ISO week metadata stay exact.
export const ROLLUP_MIN_SAFE_YEAR = 2 as const;
export const ROLLUP_MAX_SAFE_YEAR = 9998 as const;

function hasSafeRollupQueryYear(keyOrDate: string): boolean {
  const year = Number(keyOrDate.slice(0, 4));
  return Number.isInteger(year) && year >= ROLLUP_MIN_SAFE_YEAR && year <= ROLLUP_MAX_SAFE_YEAR;
}

function countContractCalendarDays(startDate: string, endDate: string): number {
  const [sy, sm, sd] = startDate.split("-").map(Number);
  const [ey, em, ed] = endDate.split("-").map(Number);
  if (
    sy === undefined ||
    sm === undefined ||
    sd === undefined ||
    ey === undefined ||
    em === undefined ||
    ed === undefined
  ) {
    return Number.NaN;
  }
  const s = new Date(0);
  s.setUTCFullYear(sy, sm - 1, sd);
  s.setUTCHours(0, 0, 0, 0);
  const e = new Date(0);
  e.setUTCFullYear(ey, em - 1, ed);
  e.setUTCHours(0, 0, 0, 0);
  return Math.round((e.getTime() - s.getTime()) / MS_PER_UTC_DAY) + 1;
}

export const isoMonthKeyV1Schema = z
  .string()
  .regex(ISO_MONTH_KEY_REGEX, "Expected an ISO month key in YYYY-MM format.");

export const isoQuarterKeyV1Schema = z
  .string()
  .regex(ISO_QUARTER_KEY_REGEX, "Expected an ISO quarter key in YYYY-Q1..YYYY-Q4 format.");

export const isoYearKeyV1Schema = z
  .string()
  .regex(ISO_YEAR_KEY_REGEX, "Expected an ISO year key in YYYY format.");

export const isoWeekKeyV1Schema = z
  .string()
  .regex(ISO_WEEK_KEY_REGEX, "Expected an ISO week key in YYYY-Www format.");

const safeRollupMonthQueryKeySchema = isoMonthKeyV1Schema.refine(
  hasSafeRollupQueryYear,
  "Rollup query year must be between 0002 and 9998.",
);

const safeRollupQuarterQueryKeySchema = isoQuarterKeyV1Schema.refine(
  hasSafeRollupQueryYear,
  "Rollup query year must be between 0002 and 9998.",
);

const safeRollupYearQueryKeySchema = isoYearKeyV1Schema.refine(
  hasSafeRollupQueryYear,
  "Rollup query year must be between 0002 and 9998.",
);

const safeRollupDateQuerySchema = isoCalendarDateV1Schema.refine(
  hasSafeRollupQueryYear,
  "Rollup query date year must be between 0002 and 9998.",
);

export const rollupHorizonV1Schema = z.enum(["month", "quarter", "year", "custom"]);
export const rollupGranularityV1Schema = z.enum(["day", "week", "month"]);
export const rollupDayCoverageStateV1Schema = z.enum([
  "complete",
  "partial",
  "empty",
  "missing-watcher",
]);

const rollupSharedHttpFields = {
  deviceId: z.string().min(1).max(256),
  basis: reportBasisV1Schema.optional(),
  projectId: z.string().min(1).max(128).optional(),
  categoryId: z.string().min(1).max(128).optional(),
};

function validateCustomQueryBounds(
  query: { readonly startDate: string; readonly endDate: string },
  ctx: z.RefinementCtx,
): void {
  const dayCount = countContractCalendarDays(query.startDate, query.endDate);
  if (!Number.isFinite(dayCount) || dayCount < 1) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: "endDate must be on or after startDate.",
    });
    return;
  }
  if (dayCount > ROLLUP_MAX_DAYS) {
    ctx.addIssue({
      code: "custom",
      path: ["endDate"],
      message: `Custom rollup range cannot exceed ${String(ROLLUP_MAX_DAYS)} calendar days.`,
    });
  }
}

export const rollupSummaryHttpQueryV1Schema = z.discriminatedUnion("horizon", [
  z.strictObject({
    horizon: z.literal("month"),
    month: safeRollupMonthQueryKeySchema,
    ...rollupSharedHttpFields,
  }),
  z.strictObject({
    horizon: z.literal("quarter"),
    quarter: safeRollupQuarterQueryKeySchema,
    ...rollupSharedHttpFields,
  }),
  z.strictObject({
    horizon: z.literal("year"),
    year: safeRollupYearQueryKeySchema,
    ...rollupSharedHttpFields,
  }),
  z
    .strictObject({
      horizon: z.literal("custom"),
      startDate: safeRollupDateQuerySchema,
      endDate: safeRollupDateQuerySchema,
      ...rollupSharedHttpFields,
    })
    .superRefine(validateCustomQueryBounds),
]);

export const rollupResponseQueryV1Schema = z.discriminatedUnion("horizon", [
  z.strictObject({ horizon: z.literal("month"), month: isoMonthKeyV1Schema }),
  z.strictObject({ horizon: z.literal("quarter"), quarter: isoQuarterKeyV1Schema }),
  z.strictObject({ horizon: z.literal("year"), year: isoYearKeyV1Schema }),
  z
    .strictObject({
      horizon: z.literal("custom"),
      startDate: isoCalendarDateV1Schema,
      endDate: isoCalendarDateV1Schema,
    })
    .superRefine(validateCustomQueryBounds),
]);

export const rollupRangeV1Schema = z
  .strictObject({
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    startDate: isoCalendarDateV1Schema,
    endDate: isoCalendarDateV1Schema,
    dayCount: z.number().int().min(1).max(ROLLUP_MAX_DAYS),
  })
  .superRefine((range, ctx) => {
    validateHalfOpenPair(range.start, range.end, ctx, range.durationMs);
    if (countContractCalendarDays(range.startDate, range.endDate) !== range.dayCount) {
      ctx.addIssue({
        code: "custom",
        path: ["dayCount"],
        message: "range.dayCount must equal inclusive calendar days between startDate and endDate.",
      });
    }
  });

export const rollupCoverageSummaryV1Schema = z.strictObject({
  totalDays: z.number().int().min(1).max(ROLLUP_MAX_DAYS),
  completeDays: z.number().int().nonnegative(),
  partialDays: z.number().int().nonnegative(),
  emptyDays: z.number().int().nonnegative(),
  missingWatcherDays: z.number().int().nonnegative(),
  activeDays: z.number().int().nonnegative(),
  webIncompleteDays: z.number().int().nonnegative(),
  truncated: z.boolean(),
  incompleteRangeCount: z.number().int().nonnegative(),
  webIncompleteRangeCount: z.number().int().nonnegative(),
});

const rollupSliceSharedFields = {
  filterValue: z.string().min(1).max(128),
  durationMs: z.number().int().positive(),
};

export const rollupBucketCategorySliceV1Schema = z.strictObject({
  categoryId: z.string().min(1).max(128).nullable(),
  ...rollupSliceSharedFields,
});

export const rollupBucketProjectSliceV1Schema = z.strictObject({
  projectId: z.string().min(1).max(128).nullable(),
  ...rollupSliceSharedFields,
});

const rollupOrgRowSharedFields = {
  filterValue: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  color: organizationColorV1Schema,
  archived: z.boolean(),
  durationMs: z.number().int().positive(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  activeDays: z.number().int().min(1).max(ROLLUP_MAX_DAYS),
};

export const rollupCategoryRowV1Schema = z.strictObject({
  categoryId: z.string().min(1).max(128).nullable(),
  ...rollupOrgRowSharedFields,
});

export const rollupProjectRowV1Schema = z.strictObject({
  projectId: z.string().min(1).max(128).nullable(),
  ...rollupOrgRowSharedFields,
});

export const rollupAttributionRowV1Schema = z.strictObject({
  kind: reportAttributionKindV1Schema,
  key: z.string().min(1),
  label: z.string().min(1),
  viaApps: z.array(z.string().min(1)),
  durationMs: z.number().int().positive(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  activeDays: z.number().int().min(1).max(ROLLUP_MAX_DAYS),
});

export const rollupOtherAttributionV1Schema = z
  .strictObject({
    itemCount: z.number().int().nonnegative(),
    durationMs: z.number().int().nonnegative(),
    shareRatio: z.number().min(0).max(1),
    percent: z.number().int().min(0).max(100),
  })
  .superRefine((other, ctx) => {
    if ((other.itemCount === 0) !== (other.durationMs === 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["durationMs"],
        message: "otherAttribution.itemCount and durationMs must either both be zero or both positive.",
      });
    }
  });

const rollupBucketMetricFields = {
  rangeDurationMs: z.number().int().positive(),
  filteredActiveMs: z.number().int().nonnegative(),
  totalActiveMs: z.number().int().nonnegative(),
  observedActiveMs: z.number().int().nonnegative(),
  manualEntryMs: z.number().int().nonnegative(),
  idleMs: z.number().int().nonnegative(),
  unknownMs: z.number().int().nonnegative(),
  hiddenMs: z.number().int().nonnegative(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  byCategory: z.array(rollupBucketCategorySliceV1Schema),
  byProject: z.array(rollupBucketProjectSliceV1Schema),
};

function createGroupDayCountFields(maxDays: number) {
  return {
    clippedStartDate: isoCalendarDateV1Schema,
    clippedEndDate: isoCalendarDateV1Schema,
    dayCount: z.number().int().min(1).max(maxDays),
    activeDays: z.number().int().min(0).max(maxDays),
    partialDays: z.number().int().min(0).max(maxDays),
    missingWatcherDays: z.number().int().min(0).max(maxDays),
  };
}

export const rollupDayBucketV1Schema = z.strictObject({
  localDate: isoCalendarDateV1Schema,
  weekKey: isoWeekKeyV1Schema,
  monthKey: isoMonthKeyV1Schema,
  coverageState: rollupDayCoverageStateV1Schema,
  incomplete: z.boolean(),
  webIncomplete: z.boolean(),
  ...rollupBucketMetricFields,
});

export const rollupWeekBucketV1Schema = z.strictObject({
  weekKey: isoWeekKeyV1Schema,
  weekStartDate: isoCalendarDateV1Schema,
  weekEndDate: isoCalendarDateV1Schema,
  ...createGroupDayCountFields(7),
  ...rollupBucketMetricFields,
});

export const rollupMonthBucketV1Schema = z.strictObject({
  monthKey: isoMonthKeyV1Schema,
  ...createGroupDayCountFields(31),
  ...rollupBucketMetricFields,
});

interface RollupBucketLike {
  readonly rangeDurationMs: number;
  readonly filteredActiveMs: number;
  readonly totalActiveMs: number;
  readonly observedActiveMs: number;
  readonly manualEntryMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly hiddenMs: number;
  readonly byCategory: readonly { readonly durationMs: number }[];
  readonly byProject: readonly { readonly durationMs: number }[];
}

const BUCKET_TOTAL_KEYS = [
  "rangeDurationMs",
  "filteredActiveMs",
  "totalActiveMs",
  "observedActiveMs",
  "manualEntryMs",
  "idleMs",
  "unknownMs",
  "hiddenMs",
] as const;

function validateBucketSeriesConservation(
  seriesName: "byDay" | "byWeek" | "byMonth",
  rows: readonly RollupBucketLike[],
  totals: z.infer<typeof reportTotalsV1Schema>,
  ctx: z.RefinementCtx,
): void {
  const sums = {
    rangeDurationMs: 0,
    filteredActiveMs: 0,
    totalActiveMs: 0,
    observedActiveMs: 0,
    manualEntryMs: 0,
    idleMs: 0,
    unknownMs: 0,
    hiddenMs: 0,
  };

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    if (row === undefined) {
      continue;
    }
    if (row.filteredActiveMs > row.totalActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: [seriesName, i, "filteredActiveMs"],
        message: `${seriesName}[${String(i)}].filteredActiveMs cannot exceed totalActiveMs.`,
      });
    }
    if (row.observedActiveMs + row.manualEntryMs !== row.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: [seriesName, i, "filteredActiveMs"],
        message: `${seriesName}[${String(i)}].observedActiveMs + manualEntryMs must equal filteredActiveMs.`,
      });
    }
    if (row.byCategory.reduce((acc, s) => acc + s.durationMs, 0) !== row.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: [seriesName, i, "byCategory"],
        message: `${seriesName}[${String(i)}].byCategory durations must sum to filteredActiveMs.`,
      });
    }
    if (row.byProject.reduce((acc, s) => acc + s.durationMs, 0) !== row.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: [seriesName, i, "byProject"],
        message: `${seriesName}[${String(i)}].byProject durations must sum to filteredActiveMs.`,
      });
    }
    for (const key of BUCKET_TOTAL_KEYS) {
      sums[key] += row[key];
    }
  }

  for (const key of BUCKET_TOTAL_KEYS) {
    if (sums[key] !== totals[key]) {
      ctx.addIssue({
        code: "custom",
        path: [seriesName],
        message: `${seriesName}.${key} must sum to totals.${key}.`,
      });
    }
  }
}

export const rollupSummaryResponseV1Schema = z
  .strictObject({
    contractVersion: z.literal(CONTRACT_VERSION),
    basis: reportBasisV1Schema,
    reportingTimeZone: z.string().min(1),
    device: discoveredDeviceV1Schema,
    query: rollupResponseQueryV1Schema,
    range: rollupRangeV1Schema,
    recommendedGranularity: rollupGranularityV1Schema,
    state: activityReadStateV1Schema,
    truncated: z.boolean(),
    incompleteRanges: z.array(incompleteRangeV1Schema).max(ROLLUP_MAX_INCOMPLETE_RANGES),
    webIncompleteRanges: z
      .array(incompleteWebRangeV1Schema)
      .max(ROLLUP_MAX_INCOMPLETE_RANGES)
      .optional(),
    coverage: rollupCoverageSummaryV1Schema,
    revision: z.number().int().nonnegative(),
    projects: z.array(projectV1Schema),
    categories: z.array(categoryV1Schema),
    filter: reportFilterV1Schema,
    totals: reportTotalsV1Schema,
    byCategory: z.array(rollupCategoryRowV1Schema),
    byProject: z.array(rollupProjectRowV1Schema),
    byAttribution: z.array(rollupAttributionRowV1Schema).max(ROLLUP_MAX_ATTRIBUTION_ROWS),
    otherAttribution: rollupOtherAttributionV1Schema,
    byDay: z.array(rollupDayBucketV1Schema).min(1).max(ROLLUP_MAX_DAYS),
    byWeek: z.array(rollupWeekBucketV1Schema).min(1).max(54),
    byMonth: z.array(rollupMonthBucketV1Schema).min(1).max(13),
  })
  .superRefine((response, ctx) => {
    const { totals, coverage, range } = response;
    const add = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });

    if (response.truncated !== (response.incompleteRanges.length > 0)) {
      add(["truncated"], "truncated must equal incompleteRanges.length > 0.");
    }
    if (coverage.truncated !== response.truncated) {
      add(["coverage", "truncated"], "coverage.truncated must match truncated.");
    }
    if (response.truncated !== (coverage.incompleteRangeCount > 0)) {
      add(["coverage", "incompleteRangeCount"], "coverage.incompleteRangeCount > 0 must match truncated.");
    }
    if (response.incompleteRanges.length > coverage.incompleteRangeCount) {
      add(["incompleteRanges"], "incompleteRanges.length cannot exceed coverage.incompleteRangeCount.");
    }
    const webCount = response.webIncompleteRanges?.length ?? 0;
    if (webCount > coverage.webIncompleteRangeCount) {
      add(["webIncompleteRanges"], "webIncompleteRanges.length cannot exceed coverage.webIncompleteRangeCount.");
    }
    if ((webCount > 0) !== (coverage.webIncompleteRangeCount > 0)) {
      add(["coverage", "webIncompleteRangeCount"], "webIncompleteRanges presence must match coverage.webIncompleteRangeCount > 0.");
    }
    if (coverage.totalDays !== range.dayCount || response.byDay.length !== range.dayCount) {
      add(["coverage", "totalDays"], "coverage.totalDays and byDay.length must match range.dayCount.");
    }
    if (
      coverage.completeDays + coverage.partialDays + coverage.emptyDays + coverage.missingWatcherDays !==
      coverage.totalDays
    ) {
      add(["coverage"], "completeDays + partialDays + emptyDays + missingWatcherDays must equal coverage.totalDays.");
    }
    if (coverage.activeDays !== response.byDay.filter((row) => row.filteredActiveMs > 0).length) {
      add(["coverage", "activeDays"], "coverage.activeDays must match byDay rows with filteredActiveMs > 0.");
    }
    validateReportTotalsAndBreakdowns(
      {
        basis: response.basis,
        rangeDurationMs: range.durationMs,
        totals,
        byCategory: response.byCategory,
        byProject: response.byProject,
        byAttribution: response.byAttribution,
        otherAttributionDurationMs: response.otherAttribution.durationMs,
        label: "rollups",
      },
      ctx,
    );
    if (
      response.byDay[0]?.localDate !== range.startDate ||
      response.byDay[response.byDay.length - 1]?.localDate !== range.endDate
    ) {
      add(["byDay"], "byDay must begin at range.startDate and end at range.endDate.");
    }
    for (let i = 1; i < response.byDay.length; i += 1) {
      const prev = response.byDay[i - 1];
      const curr = response.byDay[i];
      if (prev !== undefined && curr !== undefined && curr.localDate <= prev.localDate) {
        add(["byDay", i, "localDate"], "byDay dates must be strictly ascending.");
      }
    }
    if (response.byWeek.reduce((acc, r) => acc + r.dayCount, 0) !== range.dayCount) {
      add(["byWeek"], "byWeek.dayCount must sum to range.dayCount.");
    }
    if (response.byMonth.reduce((acc, r) => acc + r.dayCount, 0) !== range.dayCount) {
      add(["byMonth"], "byMonth.dayCount must sum to range.dayCount.");
    }

    validateBucketSeriesConservation("byDay", response.byDay, totals, ctx);
    validateBucketSeriesConservation("byWeek", response.byWeek, totals, ctx);
    validateBucketSeriesConservation("byMonth", response.byMonth, totals, ctx);
  });

export type RollupHorizonV1 = z.infer<typeof rollupHorizonV1Schema>;
export type RollupGranularityV1 = z.infer<typeof rollupGranularityV1Schema>;
export type RollupDayCoverageStateV1 = z.infer<typeof rollupDayCoverageStateV1Schema>;
export type RollupSummaryHttpQueryV1 = z.infer<typeof rollupSummaryHttpQueryV1Schema>;
export type RollupResponseQueryV1 = z.infer<typeof rollupResponseQueryV1Schema>;
export type RollupRangeV1 = z.infer<typeof rollupRangeV1Schema>;
export type RollupCoverageSummaryV1 = z.infer<typeof rollupCoverageSummaryV1Schema>;
export type RollupBucketCategorySliceV1 = z.infer<typeof rollupBucketCategorySliceV1Schema>;
export type RollupBucketProjectSliceV1 = z.infer<typeof rollupBucketProjectSliceV1Schema>;
export type RollupCategoryRowV1 = z.infer<typeof rollupCategoryRowV1Schema>;
export type RollupProjectRowV1 = z.infer<typeof rollupProjectRowV1Schema>;
export type RollupAttributionRowV1 = z.infer<typeof rollupAttributionRowV1Schema>;
export type RollupOtherAttributionV1 = z.infer<typeof rollupOtherAttributionV1Schema>;
export type RollupDayBucketV1 = z.infer<typeof rollupDayBucketV1Schema>;
export type RollupWeekBucketV1 = z.infer<typeof rollupWeekBucketV1Schema>;
export type RollupMonthBucketV1 = z.infer<typeof rollupMonthBucketV1Schema>;
export type RollupSummaryResponseV1 = z.infer<typeof rollupSummaryResponseV1Schema>;

export function parseRollupSummaryHttpQueryV1(input: unknown): RollupSummaryHttpQueryV1 {
  return rollupSummaryHttpQueryV1Schema.parse(input);
}

export function parseRollupSummaryResponseV1(input: unknown): RollupSummaryResponseV1 {
  return rollupSummaryResponseV1Schema.parse(input);
}
