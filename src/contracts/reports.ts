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
  isoCalendarDateV1Schema,
  timelineRangeV1Schema,
  timelineResponseQueryV1Schema,
} from "./timeline.ts";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const HIDDEN_COVERAGE_HEADER = "x-daysplice-hidden-coverage";
export const REPORTS_SUMMARY_ENDPOINT_PATH = "/api/v1/reports/summary" as const;

export const reportBasisV1Schema = z.enum(["edited", "observed"]);
export const reportAttributionKindV1Schema = z.enum(["site", "app", "unattributed"]);

export const reportFilterV1Schema = z.strictObject({
  projectId: z.string().min(1).max(128).nullable(),
  categoryId: z.string().min(1).max(128).nullable(),
});

export const reportTotalsV1Schema = z.strictObject({
  rangeDurationMs: z.number().int().positive(),
  totalActiveMs: z.number().int().nonnegative(),
  filteredActiveMs: z.number().int().nonnegative(),
  observedActiveMs: z.number().int().nonnegative(),
  manualEntryMs: z.number().int().nonnegative(),
  unassignedAnyMs: z.number().int().nonnegative(),
  unassignedProjectMs: z.number().int().nonnegative(),
  unassignedCategoryMs: z.number().int().nonnegative(),
  unattributedMs: z.number().int().nonnegative(),
  idleMs: z.number().int().nonnegative(),
  unknownMs: z.number().int().nonnegative(),
  hiddenMs: z.number().int().nonnegative(),
});

export const reportCategoryRowV1Schema = z.strictObject({
  categoryId: z.string().min(1).max(128).nullable(),
  filterValue: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  color: organizationColorV1Schema,
  archived: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  spanCount: z.number().int().nonnegative(),
});

export const reportProjectRowV1Schema = z.strictObject({
  projectId: z.string().min(1).max(128).nullable(),
  filterValue: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  color: organizationColorV1Schema,
  archived: z.boolean(),
  durationMs: z.number().int().nonnegative(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  spanCount: z.number().int().nonnegative(),
});

// Aligned with activeTimelineSpanV1Schema (unbounded app name, site up to 260 chars + prefix)
export const reportAttributionRowV1Schema = z.strictObject({
  kind: reportAttributionKindV1Schema,
  key: z.string().min(1),
  label: z.string().min(1),
  viaApps: z.array(z.string().min(1)),
  durationMs: z.number().int().nonnegative(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  spanCount: z.number().int().nonnegative(),
});

export const reportDailyRowV1Schema = z.strictObject({
  localDate: isoCalendarDateV1Schema,
  filteredActiveMs: z.number().int().nonnegative(),
  shareRatio: z.number().min(0).max(1),
  percent: z.number().int().min(0).max(100),
  totalActiveMs: z.number().int().nonnegative(),
  idleMs: z.number().int().nonnegative(),
  unknownMs: z.number().int().nonnegative(),
  hiddenMs: z.number().int().nonnegative(),
});

export const reportSourceIntervalV1Schema = z
  .strictObject({
    id: z.string().min(1),
    selectionKey: z.string().min(1),
    kind: z.enum(["active", "manual-entry"]),
    entryId: z.string().min(1).max(128).nullable(),
    localDate: isoCalendarDateV1Schema,
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    label: z.string().min(1),
    attributionKind: reportAttributionKindV1Schema,
    attributionKey: z.string().min(1),
    viaApp: z.string().min(1).nullable(),
    projectId: z.string().min(1).max(128).nullable(),
    categoryId: z.string().min(1).max(128).nullable(),
    workBlockLabel: z.string().min(1).max(200).optional(),
  })
  .superRefine((interval, ctx) => {
    validateHalfOpenPair(interval.start, interval.end, ctx, interval.durationMs);
  });

const coverageBounds = {
  localDate: isoCalendarDateV1Schema,
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  durationMs: z.number().int().positive(),
};

const hiddenCoverageSchema = z.strictObject(coverageBounds).superRefine((span, ctx) => {
  validateHalfOpenPair(span.start, span.end, ctx, span.durationMs);
});

export const reportCoverageSpanV1Schema = z
  .strictObject({ ...coverageBounds, kind: z.enum(["idle", "unknown"]) })
  .superRefine((span, ctx) => {
    validateHalfOpenPair(span.start, span.end, ctx, span.durationMs);
  });

export interface ReportBreakdownValidationTarget {
  readonly basis: z.infer<typeof reportBasisV1Schema>;
  readonly rangeDurationMs: number;
  readonly totals: z.infer<typeof reportTotalsV1Schema>;
  readonly byCategory: readonly { readonly categoryId: string | null; readonly durationMs: number }[];
  readonly byProject: readonly { readonly projectId: string | null; readonly durationMs: number }[];
  readonly byAttribution: readonly {
    readonly kind: z.infer<typeof reportAttributionKindV1Schema>;
    readonly durationMs: number;
  }[];
  readonly otherAttributionDurationMs?: number;
  readonly label: "reports" | "rollups";
}

export function validateReportTotalsAndBreakdowns(
  target: ReportBreakdownValidationTarget,
  ctx: z.RefinementCtx,
): void {
  const { totals } = target;
  const add = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: "custom", path, message });

  if (totals.rangeDurationMs !== target.rangeDurationMs) {
    add(["totals", "rangeDurationMs"], "totals.rangeDurationMs must match range.durationMs.");
  }
  if (totals.filteredActiveMs > totals.totalActiveMs) {
    add(["totals", "filteredActiveMs"], "totals.filteredActiveMs cannot exceed totals.totalActiveMs.");
  }
  if (totals.observedActiveMs + totals.manualEntryMs !== totals.filteredActiveMs) {
    add(
      ["totals", "filteredActiveMs"],
      "observedActiveMs + manualEntryMs must equal filteredActiveMs.",
    );
  }
  if (
    totals.unassignedAnyMs < Math.max(totals.unassignedProjectMs, totals.unassignedCategoryMs) ||
    totals.unassignedAnyMs >
      Math.min(totals.filteredActiveMs, totals.unassignedProjectMs + totals.unassignedCategoryMs)
  ) {
    add(
      ["totals", "unassignedAnyMs"],
      "unassignedAnyMs must lie between max(unassignedProjectMs, unassignedCategoryMs) and min(filteredActiveMs, unassignedProjectMs + unassignedCategoryMs).",
    );
  }
  if (target.basis === "observed" && (totals.manualEntryMs !== 0 || totals.hiddenMs !== 0)) {
    add(["basis"], `Observed ${target.label} must have zero manualEntryMs and hiddenMs.`);
  }
  if (target.byCategory.reduce((acc, row) => acc + row.durationMs, 0) !== totals.filteredActiveMs) {
    add(["byCategory"], "byCategory durations must sum to totals.filteredActiveMs.");
  }
  if (
    (target.byCategory.find((row) => row.categoryId === null)?.durationMs ?? 0) !==
    totals.unassignedCategoryMs
  ) {
    add(
      ["totals", "unassignedCategoryMs"],
      "totals.unassignedCategoryMs must match the Unassigned byCategory row.",
    );
  }
  if (target.byProject.reduce((acc, row) => acc + row.durationMs, 0) !== totals.filteredActiveMs) {
    add(["byProject"], "byProject durations must sum to totals.filteredActiveMs.");
  }
  if (
    (target.byProject.find((row) => row.projectId === null)?.durationMs ?? 0) !==
    totals.unassignedProjectMs
  ) {
    add(
      ["totals", "unassignedProjectMs"],
      "totals.unassignedProjectMs must match the Unassigned byProject row.",
    );
  }
  const attributionSum =
    target.byAttribution.reduce((acc, row) => acc + row.durationMs, 0) +
    (target.otherAttributionDurationMs ?? 0);
  if (attributionSum !== totals.filteredActiveMs) {
    add(
      ["byAttribution"],
      target.otherAttributionDurationMs !== undefined
        ? "byAttribution + otherAttribution durations must sum to totals.filteredActiveMs."
        : "byAttribution durations must sum to totals.filteredActiveMs.",
    );
  }
  if (
    (target.byAttribution.find((row) => row.kind === "unattributed")?.durationMs ?? 0) !==
    totals.unattributedMs
  ) {
    add(
      ["totals", "unattributedMs"],
      "totals.unattributedMs must match the Unattributed byAttribution row.",
    );
  }
}

export const reportSummaryResponseV1Schema = z
  .strictObject({
    contractVersion: z.literal(CONTRACT_VERSION),
    basis: reportBasisV1Schema,
    reportingTimeZone: z.string().min(1),
    device: discoveredDeviceV1Schema,
    query: timelineResponseQueryV1Schema,
    range: timelineRangeV1Schema,
    state: activityReadStateV1Schema,
    truncated: z.boolean(),
    incompleteRanges: z.array(incompleteRangeV1Schema),
    webIncompleteRanges: z.array(incompleteWebRangeV1Schema).optional(),
    revision: z.number().int().nonnegative(),
    projects: z.array(projectV1Schema),
    categories: z.array(categoryV1Schema),
    filter: reportFilterV1Schema,
    totals: reportTotalsV1Schema,
    byCategory: z.array(reportCategoryRowV1Schema),
    byProject: z.array(reportProjectRowV1Schema),
    byAttribution: z.array(reportAttributionRowV1Schema),
    byDay: z.array(reportDailyRowV1Schema),
    intervals: z.array(reportSourceIntervalV1Schema),
    coverageSpans: z.array(reportCoverageSpanV1Schema).optional(),
    hiddenCoverage: z.array(hiddenCoverageSchema).optional(),
  })
  .superRefine((response, ctx) => {
    const { totals } = response;
    if (response.truncated !== (response.incompleteRanges.length > 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["truncated"],
        message: "truncated must equal incompleteRanges.length > 0.",
      });
    }
    validateReportTotalsAndBreakdowns(
      {
        basis: response.basis,
        rangeDurationMs: response.range.durationMs,
        totals,
        byCategory: response.byCategory,
        byProject: response.byProject,
        byAttribution: response.byAttribution,
        label: "reports",
      },
      ctx,
    );

    const sumDayFiltered = response.byDay.reduce((acc, row) => acc + row.filteredActiveMs, 0);
    if (sumDayFiltered !== totals.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: ["byDay"],
        message: "byDay.filteredActiveMs must sum to totals.filteredActiveMs.",
      });
    }
    const sumDayTotal = response.byDay.reduce((acc, row) => acc + row.totalActiveMs, 0);
    if (sumDayTotal !== totals.totalActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: ["byDay"],
        message: "byDay.totalActiveMs must sum to totals.totalActiveMs.",
      });
    }
    const sumDayIdle = response.byDay.reduce((acc, row) => acc + row.idleMs, 0);
    if (sumDayIdle !== totals.idleMs) {
      ctx.addIssue({
        code: "custom",
        path: ["byDay"],
        message: "byDay.idleMs must sum to totals.idleMs.",
      });
    }
    const sumDayUnknown = response.byDay.reduce((acc, row) => acc + row.unknownMs, 0);
    if (sumDayUnknown !== totals.unknownMs) {
      ctx.addIssue({
        code: "custom",
        path: ["byDay"],
        message: "byDay.unknownMs must sum to totals.unknownMs.",
      });
    }
    const sumDayHidden = response.byDay.reduce((acc, row) => acc + row.hiddenMs, 0);
    if (sumDayHidden !== totals.hiddenMs) {
      ctx.addIssue({
        code: "custom",
        path: ["byDay"],
        message: "byDay.hiddenMs must sum to totals.hiddenMs.",
      });
    }

    const sumIntervals = response.intervals.reduce((acc, row) => acc + row.durationMs, 0);
    if (sumIntervals !== totals.filteredActiveMs) {
      ctx.addIssue({
        code: "custom",
        path: ["intervals"],
        message: "intervals durations must sum to totals.filteredActiveMs.",
      });
    }

    if (response.hiddenCoverage) {
      const remaining = new Map(response.byDay.map((day) => [day.localDate, day.hiddenMs]));
      for (const slice of response.hiddenCoverage) {
        const available = remaining.get(slice.localDate) ?? 0;
        remaining.set(slice.localDate, available - slice.durationMs);
      }
      if ([...remaining.values()].some((ms) => ms !== 0)) {
        ctx.addIssue({ code: "custom", path: ["hiddenCoverage"], message: "Hidden slices must reconcile with each day." });
      }
    }
    if (response.coverageSpans !== undefined) {
      const sumCovIdle = response.coverageSpans
        .filter((span) => span.kind === "idle")
        .reduce((acc, span) => acc + span.durationMs, 0);
      if (sumCovIdle !== totals.idleMs) {
        ctx.addIssue({
          code: "custom",
          path: ["coverageSpans"],
          message: "coverageSpans idle durations must sum to totals.idleMs.",
        });
      }
      const sumCovUnknown = response.coverageSpans
        .filter((span) => span.kind === "unknown")
        .reduce((acc, span) => acc + span.durationMs, 0);
      if (sumCovUnknown !== totals.unknownMs) {
        ctx.addIssue({
          code: "custom",
          path: ["coverageSpans"],
          message: "coverageSpans unknown durations must sum to totals.unknownMs.",
        });
      }
    }
  });

export type ReportBasisV1 = z.infer<typeof reportBasisV1Schema>;
export type ReportAttributionKindV1 = z.infer<typeof reportAttributionKindV1Schema>;
export type ReportFilterV1 = z.infer<typeof reportFilterV1Schema>;
export type ReportTotalsV1 = z.infer<typeof reportTotalsV1Schema>;
export type ReportCategoryRowV1 = z.infer<typeof reportCategoryRowV1Schema>;
export type ReportProjectRowV1 = z.infer<typeof reportProjectRowV1Schema>;
export type ReportAttributionRowV1 = z.infer<typeof reportAttributionRowV1Schema>;
export type ReportDailyRowV1 = z.infer<typeof reportDailyRowV1Schema>;
export type ReportSourceIntervalV1 = z.infer<typeof reportSourceIntervalV1Schema>;
export type ReportCoverageSpanV1 = z.infer<typeof reportCoverageSpanV1Schema>;
export type ReportSummaryResponseV1 = z.infer<typeof reportSummaryResponseV1Schema>;

export function parseReportSummaryResponseV1(input: unknown): ReportSummaryResponseV1 {
  return reportSummaryResponseV1Schema.parse(input);
}
