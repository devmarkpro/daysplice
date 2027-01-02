import { z } from "zod";
import { CONTRACT_VERSION } from "./version.ts";
import { isoCalendarDateV1Schema as date } from "./timeline.ts";
import { reportBasisV1Schema as basis, reportTotalsV1Schema } from "./reports.ts";
import { rollupCategoryRowV1Schema, rollupProjectRowV1Schema, rollupRangeV1Schema, rollupCoverageSummaryV1Schema,
  rollupHorizonV1Schema, rollupDayCoverageStateV1Schema } from "./rollups.ts";
import { autopilotRunSchema } from "./autopilot.ts";
import { MCP_MAX_OFFSET, mcpPrivacyNoticeV1Schema, validateExclusiveDateOrHalfOpenRange } from "./mcp.ts";
import { watcherHint } from "./watcherContext.ts";
import { periodV1Schema } from "./aiPolicy.ts";

export const insightPaths = { watchers: "/api/v1/mcp/watchers", rollup: "/api/v1/mcp/reports/rollup", sessions: "/api/v1/mcp/sessions", focus: "/api/v1/mcp/reports/focus",
  artifacts: "/api/v1/mcp/ai/artifacts", runs: "/api/v1/mcp/ai/autopilot/runs" } as const;
const deviceId = z.string().min(1).max(256);
const id = z.string().min(1).max(128);
const ms = z.number().int().nonnegative();
const score = z.number().min(0).max(100).nullable();
const common = { deviceId, basis: basis.optional(), projectId: id.optional(), categoryId: id.optional() };
const instant = z.iso.datetime({ offset: true });
const bounds = { limit: z.int().min(1).max(100).optional(), offset: ms.max(MCP_MAX_OFFSET).optional() };
export const insightInputs = {
  watchers: z.strictObject({ deviceId, date, ...bounds }),
  rollup: z.strictObject({ ...common, horizon: rollupHorizonV1Schema, month: z.string().max(7).optional(), quarter: z.string().max(7).optional(),
    year: z.string().length(4).optional(), startDate: date.optional(), endDate: date.optional() }),
  sessions: z.strictObject({ ...common, date, ...bounds }),
  focus: z.strictObject({ ...common, date: date.optional(), start: instant.optional(), end: instant.optional(), compare: z.boolean().optional() })
    .superRefine((input, ctx) => validateExclusiveDateOrHalfOpenRange(input, ctx)),
  artifacts: z.strictObject({ ...common, date: date.optional(), startDate: date.optional(), endDate: date.optional() }).refine((v) =>
    v.date ? !v.startDate && !v.endDate && !v.projectId && !v.categoryId && v.basis !== "observed" :
      periodV1Schema.safeParse({ startDate: v.startDate, endDate: v.endDate, categoryId: v.categoryId ?? null, projectId: v.projectId ?? null }).success,
  "Choose date for a Daily Brief or startDate and endDate for a review."),
  runs: z.strictObject({ deviceId: deviceId.optional(), ...bounds }),
};
const envelope = { contractVersion: z.literal(CONTRACT_VERSION), privacyNotice: mcpPrivacyNoticeV1Schema };
const scope = { ...envelope, deviceId, basis, revision: ms, reportingTimeZone: z.string().min(1), truncated: z.boolean() };
const day = z.strictObject({ localDate: date, coverageState: rollupDayCoverageStateV1Schema, incomplete: z.boolean(), webIncomplete: z.boolean(),
  totalActiveMs: ms, filteredActiveMs: ms, observedActiveMs: ms, manualEntryMs: ms, idleMs: ms, hiddenMs: ms, unknownMs: ms });
const session = z.strictObject({ start: instant, end: instant, blockId: id.nullable(), label: z.string().max(200).nullable(),
  note: z.string().max(4000).nullable(), drift: z.enum(["none", "matched", "changed", "missing", "outside-range"]),
  continuesBefore: z.boolean(), continuesAfter: z.boolean(), activeMs: ms, idleMs: ms, hiddenMs: ms, unknownMs: ms, matchingMs: ms,
  captures: ms, collapsedFlickers: ms, titles: z.array(z.string().max(256)).max(4), urls: z.array(z.string().max(512)).max(4) });
const focusDay = z.strictObject({ localDate: date, observationState: z.enum(["complete", "partial", "empty", "missing"]), activeMs: ms,
  idleMs: ms, unknownMs: ms, focusScore: score, contextChanges: ms, distractions: ms, longestRunMs: ms });
const rendered = z.strictObject({ kind: z.enum(["daily-brief", "range-review"]), createdAt: instant, stale: z.boolean(),
  text: z.string().max(32768), citations: z.array(z.strictObject({ handle: z.string(), target: z.string(), date, start: instant.optional(), categoryId: id.nullable().optional() })).max(128) });
const digest = autopilotRunSchema.pick({ id: true, date: true, trigger: true, status: true, startedAt: true, reason: true,
  calls: true, bytes: true, labels: true, assignments: true, rules: true, rejected: true, revision: true, rollbackRevision: true });
export const insightResponses = {
  watchers: z.strictObject({ ...envelope, date, totalCount: ms, offset: ms, truncated: z.boolean(),
    items: z.array(z.strictObject({ session: z.string().max(32), start: instant.optional(), end: instant.optional(), context: watcherHint })).max(100) }),
  rollup: z.strictObject({ ...scope, range: rollupRangeV1Schema, coverage: rollupCoverageSummaryV1Schema, totals: reportTotalsV1Schema,
    byDay: z.array(day).min(1).max(366), byProject: z.array(rollupProjectRowV1Schema).max(40), byCategory: z.array(rollupCategoryRowV1Schema).max(40) }),
  sessions: z.strictObject({ ...scope, date, totalCount: ms, offset: ms, sessions: z.array(session).max(100) }),
  focus: z.strictObject({ ...scope, start: instant, end: instant, overallFocusScore: score, totalContextChanges: ms, totalDistractions: ms,
    unknownMs: ms, daily: z.array(focusDay).max(16), topDrivers: z.array(z.strictObject({ from: z.string(), to: z.string(), count: ms })).max(10),
    peakHours: z.array(z.strictObject({ hour: ms.max(23), activeMs: ms })).max(5),
    comparison: z.strictObject({ start: instant, end: instant, focusDelta: z.number().nullable(), contextChangesDelta: z.int(), distractionsDelta: z.int(), unknownMs: ms }).nullable() }),
  artifacts: z.strictObject({ ...envelope, artifacts: z.array(rendered).max(1), withheld: z.boolean() }),
  runs: z.strictObject({ ...envelope, totalCount: ms, offset: ms, runs: z.array(digest).max(100) }),
};
export type Insight = keyof typeof insightPaths;
export type InsightInput<K extends Insight> = z.infer<(typeof insightInputs)[K]>;
export type InsightResult<K extends Insight> = z.infer<(typeof insightResponses)[K]>;
