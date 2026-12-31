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
  .regex(ISO_MONTH_KEY_REGEX, "Expected an ISO month key in YYYY-MM format.")
  .refine((value) => value !== "9999-12", "Month 9999-12 exceeds the representable exclusive end date.");

export const isoQuarterKeyV1Schema = z
  .string()
  .regex(ISO_QUARTER_KEY_REGEX, "Expected an ISO quarter key in YYYY-Q1..YYYY-Q4 format.")
  .refine(
    (value) => value !== "9999-Q4",
    "Quarter 9999-Q4 exceeds the representable exclusive end date.",
  );

export const isoYearKeyV1Schema = z
  .string()
  .regex(ISO_YEAR_KEY_REGEX, "Expected an ISO year key in YYYY format.")
  .refine((value) => value !== "9999", "Year 9999 exceeds the representable exclusive end date.");

export const isoWeekKeyV1Schema = z
  .string()
  .regex(ISO_WEEK_KEY_REGEX, "Expected an ISO week key in YYYY-Www format.");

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

const rollupHttpMonthQuerySchema = z.strictObject({
  horizon: z.literal("month"),
  month: isoMonthKeyV1Schema,
  ...rollupSharedHttpFields,
});

const rollupHttpQuarterQuerySchema = z.strictObject({
  horizon: z.literal("quarter"),
  quarter: isoQuarterKeyV1Schema,
  ...rollupSharedHttpFields,
});

const rollupHttpYearQuerySchema = z.strictObject({
  horizon: z.literal("year"),
  year: isoYearKeyV1Schema,
  ...rollupSharedHttpFields,
});

const rollupHttpCustomQuerySchema = z
  .strictObject({
    horizon: z.literal("custom"),
    startDate: isoCalendarDateV1Schema,
    endDate: isoCalendarDateV1Schema,
    ...rollupSharedHttpFields,
  })
  .superRefine((query, ctx) => {
    if (query.endDate === "9999-12-31") {
      ctx.addIssue({
        code: "custom",
        path: ["endDate"],
        message: "endDate 9999-12-31 exceeds the representable exclusive end date.",
      });
      return;
    }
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
  });

export const rollupSummaryHttpQueryV1Schema = z.discriminatedUnion("horizon", [
  rollupHttpMonthQuerySchema,
  rollupHttpQuarterQuerySchema,
  rollupHttpYearQuerySchema,
  rollupHttpCustomQuerySchema,
]);

export const rollupResponseQueryV1Schema = z.discriminatedUnion("horizon", [
  z.strictObject({
    horizon: z.literal("month"),
    month: isoMonthKeyV1Schema,
  }),
  z.strictObject({
    horizon: z.literal("quarter"),
    quarter: isoQuarterKeyV1Schema,
  }),
  z.strictObject({
    horizon: z.literal("year"),
    year: isoYearKeyV1Schema,
  }),
  z
    .strictObject({
      horizon: z.literal("custom"),
      startDate: isoCalendarDateV1Schema,
      endDate: isoCalendarDateV1Schema,
    })
    .superRefine((query, ctx) => {
      const dayCount = countContractCalendarDays(query.startDate, query.endDate);
      if (!Number.isFinite(dayCount) || dayCount < 1 || dayCount > ROLLUP_MAX_DAYS) {
        ctx.addIssue({
          code: "custom",
          path: ["endDate"],
          message: `Custom rollup query must span 1..${String(ROLLUP_MAX_DAYS)} calendar days.`,
        });
      }
    }),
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
    const computedDays = countContractCalendarDays(range.startDate, range.endDate);
    if (computedDays !== range.dayCount) {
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

export const rollupBucketCategorySliceV1Schema = z.strictObject({
  categoryId: z.string().min(1).max(128).nullable(),
  filterValue: z.string().min(1).max(128),
  durationMs: z.number().int().positive(),
});

export const rollupBucketProjectSliceV1Schema = z.strictObject({
  projectId: z.string().min(1).max(128).nullable(),
  filterValue: z.string().min(1).max(128),
  durationMs: z.number().int().positive(),
});

export const rollupCategoryRowV1Schema = z.strictObject({
  categoryId: z.string().min(1).max(128).nullable(),
  filterValue: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  color: organizationColorV1Schema,
  archived: z.boolean(),
  durationMs: z.number().int().positive(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  activeDays: z.number().int().min(1).max(ROLLUP_MAX_DAYS),
});

export const rollupProjectRowV1Schema = z.strictObject({
  projectId: z.string().min(1).max(128).nullable(),
  filterValue: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  color: organizationColorV1Schema,
  archived: z.boolean(),
  durationMs: z.number().int().positive(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  activeDays: z.number().int().min(1).max(ROLLUP_MAX_DAYS),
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

export const rollupDayBucketV1Schema = z.strictObject({
  localDate: isoCalendarDateV1Schema,
  weekKey: isoWeekKeyV1Schema,
  monthKey: isoMonthKeyV1Schema,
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
  coverageState: rollupDayCoverageStateV1Schema,
  incomplete: z.boolean(),
  webIncomplete: z.boolean(),
  byCategory: z.array(rollupBucketCategorySliceV1Schema),
  byProject: z.array(rollupBucketProjectSliceV1Schema),
});

export const rollupWeekBucketV1Schema = z.strictObject({
  weekKey: isoWeekKeyV1Schema,
  weekStartDate: isoCalendarDateV1Schema,
  weekEndDate: isoCalendarDateV1Schema,
  clippedStartDate: isoCalendarDateV1Schema,
  clippedEndDate: isoCalendarDateV1Schema,
  dayCount: z.number().int().min(1).max(7),
  activeDays: z.number().int().min(0).max(7),
  partialDays: z.number().int().min(0).max(7),
  missingWatcherDays: z.number().int().min(0).max(7),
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
});

export const rollupMonthBucketV1Schema = z.strictObject({
  monthKey: isoMonthKeyV1Schema,
  clippedStartDate: isoCalendarDateV1Schema,
  clippedEndDate: isoCalendarDateV1Schema,
  dayCount: z.number().int().min(1).max(31),
  activeDays: z.number().int().min(0).max(31),
  partialDays: z.number().int().min(0).max(31),
  missingWatcherDays: z.number().int().min(0).max(31),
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

function validateBucketSeriesConservation(
  seriesName: "byDay" | "byWeek" | "byMonth",
  rows: readonly RollupBucketLike[],
  totals: z.infer<typeof reportTotalsV1Schema>,
  ctx: z.RefinementCtx,
): void {
  let sumRange = 0;
  let sumFiltered = 0;
  let sumTotal = 0;
  let sumObserved = 0;
  let sumManual = 0;
  let sumIdle = 0;
  let sumUnknown = 0;
  let sumHidden = 0;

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
    const catSum = row.byCategory.reduce((acc, slice) => acc + slice.durationMs, 0);
    if (catSum !== row.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: [seriesName, i, "byCategory"],
        message: `${seriesName}[${String(i)}].byCategory durations must sum to filteredActiveMs.`,
      });
    }
    const projSum = row.byProject.reduce((acc, slice) => acc + slice.durationMs, 0);
    if (projSum !== row.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: [seriesName, i, "byProject"],
        message: `${seriesName}[${String(i)}].byProject durations must sum to filteredActiveMs.`,
      });
    }
    sumRange += row.rangeDurationMs;
    sumFiltered += row.filteredActiveMs;
    sumTotal += row.totalActiveMs;
    sumObserved += row.observedActiveMs;
    sumManual += row.manualEntryMs;
    sumIdle += row.idleMs;
    sumUnknown += row.unknownMs;
    sumHidden += row.hiddenMs;
  }

  if (sumRange !== totals.rangeDurationMs) {
    ctx.addIssue({
      code: "custom",
      path: [seriesName],
      message: `${seriesName}.rangeDurationMs must sum to totals.rangeDurationMs.`,
    });
  }
  if (sumFiltered !== totals.filteredActiveMs) {
    ctx.addIssue({
      code: "custom",
      path: [seriesName],
      message: `${seriesName}.filteredActiveMs must sum to totals.filteredActiveMs.`,
    });
  }
  if (sumTotal !== totals.totalActiveMs) {
    ctx.addIssue({
      code: "custom",
      path: [seriesName],
      message: `${seriesName}.totalActiveMs must sum to totals.totalActiveMs.`,
    });
  }
  if (sumObserved !== totals.observedActiveMs) {
    ctx.addIssue({
      code: "custom",
      path: [seriesName],
      message: `${seriesName}.observedActiveMs must sum to totals.observedActiveMs.`,
    });
  }
  if (sumManual !== totals.manualEntryMs) {
    ctx.addIssue({
      code: "custom",
      path: [seriesName],
      message: `${seriesName}.manualEntryMs must sum to totals.manualEntryMs.`,
    });
  }
  if (sumIdle !== totals.idleMs) {
    ctx.addIssue({
      code: "custom",
      path: [seriesName],
      message: `${seriesName}.idleMs must sum to totals.idleMs.`,
    });
  }
  if (sumUnknown !== totals.unknownMs) {
    ctx.addIssue({
      code: "custom",
      path: [seriesName],
      message: `${seriesName}.unknownMs must sum to totals.unknownMs.`,
    });
  }
  if (sumHidden !== totals.hiddenMs) {
    ctx.addIssue({
      code: "custom",
      path: [seriesName],
      message: `${seriesName}.hiddenMs must sum to totals.hiddenMs.`,
    });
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

    if (response.truncated !== (response.incompleteRanges.length > 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["truncated"],
        message: "truncated must equal incompleteRanges.length > 0.",
      });
    }
    if (coverage.truncated !== response.truncated) {
      ctx.addIssue({
        code: "custom",
        path: ["coverage", "truncated"],
        message: "coverage.truncated must match truncated.",
      });
    }
    if (response.truncated !== (coverage.incompleteRangeCount > 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["coverage", "incompleteRangeCount"],
        message: "coverage.incompleteRangeCount > 0 must match truncated.",
      });
    }
    if (response.incompleteRanges.length > coverage.incompleteRangeCount) {
      ctx.addIssue({
        code: "custom",
        path: ["incompleteRanges"],
        message: "incompleteRanges.length cannot exceed coverage.incompleteRangeCount.",
      });
    }
    const webCount = response.webIncompleteRanges?.length ?? 0;
    if (webCount > coverage.webIncompleteRangeCount) {
      ctx.addIssue({
        code: "custom",
        path: ["webIncompleteRanges"],
        message: "webIncompleteRanges.length cannot exceed coverage.webIncompleteRangeCount.",
      });
    }
    if ((webCount > 0) !== (coverage.webIncompleteRangeCount > 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["coverage", "webIncompleteRangeCount"],
        message: "webIncompleteRanges presence must match coverage.webIncompleteRangeCount > 0.",
      });
    }

    if (totals.rangeDurationMs !== range.durationMs) {
      ctx.addIssue({
        code: "custom",
        path: ["totals", "rangeDurationMs"],
        message: "totals.rangeDurationMs must match range.durationMs.",
      });
    }
    if (coverage.totalDays !== range.dayCount || response.byDay.length !== range.dayCount) {
      ctx.addIssue({
        code: "custom",
        path: ["coverage", "totalDays"],
        message: "coverage.totalDays and byDay.length must match range.dayCount.",
      });
    }
    if (
      coverage.completeDays +
        coverage.partialDays +
        coverage.emptyDays +
        coverage.missingWatcherDays !==
      coverage.totalDays
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["coverage"],
        message:
          "completeDays + partialDays + emptyDays + missingWatcherDays must equal coverage.totalDays.",
      });
    }
    const actualActiveDays = response.byDay.filter((row) => row.filteredActiveMs > 0).length;
    if (coverage.activeDays !== actualActiveDays) {
      ctx.addIssue({
        code: "custom",
        path: ["coverage", "activeDays"],
        message: "coverage.activeDays must match the count of byDay rows with filteredActiveMs > 0.",
      });
    }

    if (totals.filteredActiveMs > totals.totalActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: ["totals", "filteredActiveMs"],
        message: "totals.filteredActiveMs cannot exceed totals.totalActiveMs.",
      });
    }
    if (totals.observedActiveMs + totals.manualEntryMs !== totals.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: ["totals", "filteredActiveMs"],
        message: "observedActiveMs + manualEntryMs must equal filteredActiveMs.",
      });
    }
    if (
      totals.unassignedAnyMs < Math.max(totals.unassignedProjectMs, totals.unassignedCategoryMs) ||
      totals.unassignedAnyMs >
        Math.min(totals.filteredActiveMs, totals.unassignedProjectMs + totals.unassignedCategoryMs)
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["totals", "unassignedAnyMs"],
        message:
          "unassignedAnyMs must lie between max(unassignedProjectMs, unassignedCategoryMs) and min(filteredActiveMs, unassignedProjectMs + unassignedCategoryMs).",
      });
    }
    if (response.basis === "observed" && (totals.manualEntryMs !== 0 || totals.hiddenMs !== 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["basis"],
        message: "Observed rollups must have zero manualEntryMs and hiddenMs.",
      });
    }

    const sumCategory = response.byCategory.reduce((acc, row) => acc + row.durationMs, 0);
    if (sumCategory !== totals.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: ["byCategory"],
        message: "byCategory durations must sum to totals.filteredActiveMs.",
      });
    }
    const unassignedCatRowMs =
      response.byCategory.find((row) => row.categoryId === null)?.durationMs ?? 0;
    if (unassignedCatRowMs !== totals.unassignedCategoryMs) {
      ctx.addIssue({
        code: "custom",
        path: ["totals", "unassignedCategoryMs"],
        message: "totals.unassignedCategoryMs must match the Unassigned byCategory row.",
      });
    }

    const sumProject = response.byProject.reduce((acc, row) => acc + row.durationMs, 0);
    if (sumProject !== totals.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: ["byProject"],
        message: "byProject durations must sum to totals.filteredActiveMs.",
      });
    }
    const unassignedProjRowMs =
      response.byProject.find((row) => row.projectId === null)?.durationMs ?? 0;
    if (unassignedProjRowMs !== totals.unassignedProjectMs) {
      ctx.addIssue({
        code: "custom",
        path: ["totals", "unassignedProjectMs"],
        message: "totals.unassignedProjectMs must match the Unassigned byProject row.",
      });
    }

    const sumAttr =
      response.byAttribution.reduce((acc, row) => acc + row.durationMs, 0) +
      response.otherAttribution.durationMs;
    if (sumAttr !== totals.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: ["byAttribution"],
        message: "byAttribution + otherAttribution durations must sum to totals.filteredActiveMs.",
      });
    }
    const unattributedRowMs =
      response.byAttribution.find((row) => row.kind === "unattributed")?.durationMs ?? 0;
    if (unattributedRowMs !== totals.unattributedMs) {
      ctx.addIssue({
        code: "custom",
        path: ["totals", "unattributedMs"],
        message: "totals.unattributedMs must match the Unattributed byAttribution row.",
      });
    }

    const firstDay = response.byDay[0];
    const lastDay = response.byDay[response.byDay.length - 1];
    if (firstDay?.localDate !== range.startDate || lastDay?.localDate !== range.endDate) {
      ctx.addIssue({
        code: "custom",
        path: ["byDay"],
        message: "byDay must begin at range.startDate and end at range.endDate.",
      });
    }
    for (let i = 1; i < response.byDay.length; i += 1) {
      const prev = response.byDay[i - 1];
      const curr = response.byDay[i];
      if (prev !== undefined && curr !== undefined && curr.localDate <= prev.localDate) {
        ctx.addIssue({
          code: "custom",
          path: ["byDay", i, "localDate"],
          message: "byDay dates must be strictly ascending.",
        });
      }
    }

    const weekDayCount = response.byWeek.reduce((acc, row) => acc + row.dayCount, 0);
    if (weekDayCount !== range.dayCount) {
      ctx.addIssue({
        code: "custom",
        path: ["byWeek"],
        message: "byWeek.dayCount must sum to range.dayCount.",
      });
    }
    const monthDayCount = response.byMonth.reduce((acc, row) => acc + row.dayCount, 0);
    if (monthDayCount !== range.dayCount) {
      ctx.addIssue({
        code: "custom",
        path: ["byMonth"],
        message: "byMonth.dayCount must sum to range.dayCount.",
      });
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
