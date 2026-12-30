import { z } from "zod";
import {
  activityReadStateV1Schema,
  discoveredDeviceV1Schema,
  incompleteRangeV1Schema,
} from "./activityWatch.ts";
import {
  intervalTotalsV1Schema,
  timelineSpanV1Schema,
  type TimelineSpanV1,
} from "./intervalVectors.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const TIMELINE_ENDPOINT_PATH = "/api/v1/timeline" as const;

const ISO_CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function isRealCalendarDate(value: string): boolean {
  const match = ISO_CALENDAR_DATE_PATTERN.exec(value);
  if (match === null) {
    return false;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function validateHalfOpenRange(
  start: string,
  end: string,
  ctx: z.RefinementCtx,
  expectedDurationMs?: number,
): void {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    ctx.addIssue({
      code: "custom",
      message: `Invalid half-open interval [${start}, ${end}): end must be strictly after start.`,
      path: ["end"],
    });
    return;
  }
  if (expectedDurationMs !== undefined && endMs - startMs !== expectedDurationMs) {
    ctx.addIssue({
      code: "custom",
      message: `durationMs (${String(expectedDurationMs)}) must equal end - start (${String(endMs - startMs)}).`,
      path: ["durationMs"],
    });
  }
}

export const isoCalendarDateV1Schema = z.iso
  .date()
  .refine(isRealCalendarDate, "Expected a valid calendar date in YYYY-MM-DD format.");

export const timelineLocalDayQueryV1Schema = z.object({
  kind: z.literal("local-day"),
  deviceId: z.string().min(1).max(256),
  localDate: isoCalendarDateV1Schema,
});

export const timelineHalfOpenRangeQueryV1Schema = z
  .object({
    kind: z.literal("half-open-range"),
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
  })
  .superRefine((query, ctx) => {
    validateHalfOpenRange(query.start, query.end, ctx);
  });

export const timelineQueryV1Schema = z.discriminatedUnion("kind", [
  timelineLocalDayQueryV1Schema,
  timelineHalfOpenRangeQueryV1Schema,
]);

const timelineHttpLocalDayQuerySchema = z.strictObject({
  deviceId: z.string().min(1).max(256),
  date: isoCalendarDateV1Schema,
});

const timelineHttpHalfOpenRangeQuerySchema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
  })
  .superRefine((query, ctx) => {
    validateHalfOpenRange(query.start, query.end, ctx);
  });

export const timelineHttpQueryV1Schema = z.union([
  timelineHttpLocalDayQuerySchema.transform(
    (query): TimelineQueryV1 => ({
      kind: "local-day",
      deviceId: query.deviceId,
      localDate: query.date,
    }),
  ),
  timelineHttpHalfOpenRangeQuerySchema.transform(
    (query): TimelineQueryV1 => ({
      kind: "half-open-range",
      deviceId: query.deviceId,
      start: query.start,
      end: query.end,
    }),
  ),
]);

export const timelineResponseQueryV1Schema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("local-day"),
    localDate: isoCalendarDateV1Schema,
  }),
  z.object({
    kind: z.literal("half-open-range"),
  }),
]);

export const timelineRangeV1Schema = z
  .object({
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
  })
  .superRefine((range, ctx) => {
    validateHalfOpenRange(range.start, range.end, ctx, range.durationMs);
  });

function validateTimelineSpansAndTotals(
  spans: readonly TimelineSpanV1[],
  rangeStartMs: number,
  rangeEndMs: number,
  expectedTotals: { readonly activeMs: number; readonly idleMs: number; readonly unknownMs: number },
  ctx: z.RefinementCtx,
): void {
  let previousEndMs = rangeStartMs;
  let activeMs = 0;
  let idleMs = 0;
  let unknownMs = 0;

  for (const [index, span] of spans.entries()) {
    const startMs = Date.parse(span.start);
    const endMs = Date.parse(span.end);

    if (startMs < rangeStartMs || endMs > rangeEndMs) {
      ctx.addIssue({
        code: "custom",
        message: "Timeline span must lie within [range.start, range.end).",
        path: ["spans", index],
      });
    } else if (startMs < previousEndMs) {
      ctx.addIssue({
        code: "custom",
        message: "Timeline spans must be sorted chronologically without overlapping.",
        path: ["spans", index, "start"],
      });
    }

    previousEndMs = Math.max(previousEndMs, endMs);

    if (span.kind === "active") {
      activeMs += span.durationMs;
    } else if (span.kind === "idle") {
      idleMs += span.durationMs;
    } else {
      unknownMs += span.durationMs;
    }
  }

  if (
    expectedTotals.activeMs !== activeMs ||
    expectedTotals.idleMs !== idleMs ||
    expectedTotals.unknownMs !== unknownMs
  ) {
    ctx.addIssue({
      code: "custom",
      message: "totals must equal the exact millisecond sums of spans by kind.",
      path: ["totals"],
    });
  }
}

function validateTimelineStateInvariants(
  response: {
    readonly state: "ok" | "empty" | "missing-watcher";
    readonly device: { readonly watchers: { readonly window: "present" | "missing" } };
    readonly spans: readonly TimelineSpanV1[];
    readonly incompleteRanges: readonly unknown[];
  },
  ctx: z.RefinementCtx,
): void {
  if (response.state === "empty") {
    if (response.device.watchers.window !== "present") {
      ctx.addIssue({
        code: "custom",
        message: 'state "empty" requires an available window watcher.',
        path: ["state"],
      });
    }
    if (response.spans.length > 0 || response.incompleteRanges.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: 'state "empty" cannot include spans or incompleteRanges.',
        path: ["state"],
      });
    }
    return;
  }

  if (response.state === "missing-watcher") {
    if (response.device.watchers.window !== "missing") {
      ctx.addIssue({
        code: "custom",
        message: 'state "missing-watcher" requires watchers.window to be "missing".',
        path: ["state"],
      });
    }
    if (response.spans.some((span) => span.kind === "active")) {
      ctx.addIssue({
        code: "custom",
        message: 'state "missing-watcher" cannot include active spans.',
        path: ["spans"],
      });
    }
  }
}

export const timelineResponseV1Schema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    basis: z.literal("observed"),
    reportingTimeZone: z.string().min(1),
    device: discoveredDeviceV1Schema,
    query: timelineResponseQueryV1Schema,
    range: timelineRangeV1Schema,
    state: activityReadStateV1Schema,
    truncated: z.boolean(),
    incompleteRanges: z.array(incompleteRangeV1Schema),
    spans: z.array(timelineSpanV1Schema),
    totals: intervalTotalsV1Schema,
  })
  .superRefine((response, ctx) => {
    const expectedTruncated = response.incompleteRanges.length > 0;
    if (response.truncated !== expectedTruncated) {
      ctx.addIssue({
        code: "custom",
        message: "truncated must equal whether incompleteRanges is non-empty.",
        path: ["truncated"],
      });
    }

    const rangeStartMs = Date.parse(response.range.start);
    const rangeEndMs = Date.parse(response.range.end);
    if (Number.isFinite(rangeStartMs) && Number.isFinite(rangeEndMs) && rangeEndMs > rangeStartMs) {
      validateTimelineSpansAndTotals(
        response.spans,
        rangeStartMs,
        rangeEndMs,
        response.totals,
        ctx,
      );
    }

    validateTimelineStateInvariants(response, ctx);
  });

export type TimelineLocalDayQueryV1 = z.infer<typeof timelineLocalDayQueryV1Schema>;
export type TimelineHalfOpenRangeQueryV1 = z.infer<typeof timelineHalfOpenRangeQueryV1Schema>;
export type TimelineQueryV1 = z.infer<typeof timelineQueryV1Schema>;
export type TimelineResponseQueryV1 = z.infer<typeof timelineResponseQueryV1Schema>;
export type TimelineRangeV1 = z.infer<typeof timelineRangeV1Schema>;
export type TimelineResponseV1 = z.infer<typeof timelineResponseV1Schema>;

export function parseTimelineQueryV1(input: unknown): TimelineQueryV1 {
  return timelineQueryV1Schema.parse(input);
}

export function parseTimelineHttpQueryV1(input: unknown): TimelineQueryV1 {
  return timelineHttpQueryV1Schema.parse(input);
}

export function parseTimelineResponseV1(input: unknown): TimelineResponseV1 {
  return timelineResponseV1Schema.parse(input);
}
