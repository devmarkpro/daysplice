import { z } from "zod";
import {
  activityReadStateV1Schema,
  discoveredDeviceV1Schema,
  incompleteRangeV1Schema,
  incompleteWebRangeV1Schema,
} from "./activityWatch.ts";
import {
  intervalTotalsV1Schema,
  timelineSpanV1Schema,
} from "./intervalVectors.ts";
import {
  validateHalfOpenPair,
  validateObservedSpansAndTotals,
  validateObservedStateInvariants,
} from "./validation.ts";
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

export const isoCalendarDateV1Schema = z.iso
  .date()
  .refine(isRealCalendarDate, "Expected a valid calendar date in YYYY-MM-DD format.");

export const timelineLocalDayQueryV1Schema = z.strictObject({
  kind: z.literal("local-day"),
  deviceId: z.string().min(1).max(256),
  localDate: isoCalendarDateV1Schema,
});

export const timelineHalfOpenRangeQueryV1Schema = z
  .strictObject({
    kind: z.literal("half-open-range"),
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
  })
  .superRefine((query, ctx) => {
    validateHalfOpenPair(query.start, query.end, ctx);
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
    validateHalfOpenPair(query.start, query.end, ctx);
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
    validateHalfOpenPair(range.start, range.end, ctx, range.durationMs);
  });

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
    webIncompleteRanges: z.array(incompleteWebRangeV1Schema).optional(),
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

    if (
      (response.state === "empty" || response.state === "missing-watcher") &&
      response.webIncompleteRanges !== undefined &&
      response.webIncompleteRanges.length > 0
    ) {
      ctx.addIssue({
        code: "custom",
        message: `state "${response.state}" cannot include webIncompleteRanges.`,
        path: ["webIncompleteRanges"],
      });
    }

    const rangeStartMs = Date.parse(response.range.start);
    const rangeEndMs = Date.parse(response.range.end);
    if (Number.isFinite(rangeStartMs) && Number.isFinite(rangeEndMs) && rangeEndMs > rangeStartMs) {
      validateObservedSpansAndTotals(
        response.spans,
        rangeStartMs,
        rangeEndMs,
        response.totals,
        [],
        ctx,
      );
    }

    validateObservedStateInvariants(
      {
        state: response.state,
        device: response.device,
        spans: response.spans,
        incompleteRanges: response.incompleteRanges,
        spansPath: ["spans"],
      },
      ctx,
    );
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
