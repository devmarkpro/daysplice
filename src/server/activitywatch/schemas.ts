import { z } from "zod";

export const SAFE_BUCKET_ID_REGEX = /^[A-Za-z0-9._:@-]+$/;

export function isSafeBucketId(bucketId: string): boolean {
  if (bucketId.length === 0 || bucketId.length > 256) {
    return false;
  }
  if (bucketId === "." || bucketId === ".." || bucketId.includes("..")) {
    return false;
  }
  return SAFE_BUCKET_ID_REGEX.test(bucketId);
}

export const MAX_AW_EVENT_DURATION_SECONDS = 366 * 24 * 60 * 60;
const MIN_TOLERATED_CLOCK_DRIFT_SECONDS = -60;
const STRICT_ISO_DATETIME_WITH_OFFSET = z.iso.datetime({ offset: true });
const AW_TIMESTAMP_PRE_RE =
  /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:[Zz]|[+-]\d{2}:?\d{2})?$/;

export const SUPPORTED_AW_BUCKET_TYPES = new Set([
  "currentwindow",
  "afkstatus",
  "web.tab.current",
]);

/**
 * Normalizes valid ActivityWatch timestamp variants (space date/time separator,
 * lowercase t/z, `±HHMM` offsets without colon, or legacy naive UTC timestamps)
 * into strict ISO-8601 with offset while rejecting invalid calendar dates and non-dates.
 */
export function normalizeAwTimestamp(raw: string): string | null {
  const trimmed = raw.trim();
  if (!AW_TIMESTAMP_PRE_RE.test(trimmed)) {
    return null;
  }
  let normalized = trimmed.replace(/[ t]/, "T").replace(/z$/, "Z");
  if (/[+-]\d{4}$/.test(normalized)) {
    normalized = `${normalized.slice(0, -2)}:${normalized.slice(-2)}`;
  } else if (!/(?:Z|[+-]\d{2}:\d{2})$/.test(normalized)) {
    normalized = `${normalized}Z`;
  }
  if (!STRICT_ISO_DATETIME_WITH_OFFSET.safeParse(normalized).success) {
    return null;
  }
  return Number.isFinite(Date.parse(normalized)) ? normalized : null;
}

const awTimestampRawSchema = z.string().transform((raw, ctx) => {
  const normalized = normalizeAwTimestamp(raw);
  if (normalized === null) {
    ctx.addIssue({
      code: "custom",
      message: "Invalid ActivityWatch ISO-8601 timestamp.",
    });
    return z.NEVER;
  }
  return normalized;
});

/**
 * Accepts finite event durations up to MAX_AW_EVENT_DURATION_SECONDS, clamping
 * tiny negative clock/NTP-drift durations (`>= -60s`) and null/missing values
 * to `0` while still rejecting corrupt huge or wildly negative durations.
 */
const awDurationRawSchema = z
  .number()
  .finite()
  .min(MIN_TOLERATED_CLOCK_DRIFT_SECONDS)
  .max(MAX_AW_EVENT_DURATION_SECONDS)
  .nullable()
  .optional()
  .transform((value) => (value === null || value === undefined || value < 0 ? 0 : value));

const awEventIdRawSchema = z.union([z.number().int(), z.string()]).nullable().optional();

export const awBucketRawSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  client: z.string().min(1),
  hostname: z.string().min(1).max(256),
  created: awTimestampRawSchema
    .nullable()
    .optional()
    .transform((value) => value ?? undefined),
});

export const awBucketsRawContainerSchema = z.record(
  z.string().min(1),
  z.record(z.string(), z.unknown()),
);

export const awBucketsMapRawSchema = z
  .record(z.string().min(1), awBucketRawSchema)
  .superRefine((buckets, ctx) => {
    for (const [key, bucket] of Object.entries(buckets)) {
      if (bucket.id !== key) {
        ctx.addIssue({
          code: "custom",
          message: "Bucket map key must match bucket.id.",
          path: [key, "id"],
        });
      }
    }
  });

export const awWindowEventRawSchema = z.object({
  id: awEventIdRawSchema,
  timestamp: awTimestampRawSchema,
  duration: awDurationRawSchema,
  data: z
    .object({
      app: z.string().nullable().optional(),
      title: z.string().nullable().optional(),
    })
    .nullable()
    .optional()
    .transform((data) => {
      const trimmedApp = (data?.app ?? "").trim();
      return {
        app: trimmedApp.length > 0 ? trimmedApp : "Unknown",
        title: data?.title ?? "",
      };
    }),
});

export const awAfkEventRawSchema = z.object({
  id: awEventIdRawSchema,
  timestamp: awTimestampRawSchema,
  duration: awDurationRawSchema,
  data: z.object({
    status: z.enum(["afk", "not-afk"]),
  }),
});

export const awWebEventRawSchema = z.object({
  id: awEventIdRawSchema,
  timestamp: awTimestampRawSchema,
  duration: awDurationRawSchema,
  data: z
    .object({
      url: z.string().nullable().optional(),
      incognito: z
        .union([z.boolean(), z.literal(0), z.literal(1)])
        .nullable()
        .optional(),
    })
    .nullable()
    .optional()
    .transform((data) => ({
      url: data?.url ?? null,
      incognito: data?.incognito === true || data?.incognito === 1,
    })),
});

export const awWindowEventsArrayRawSchema = z.array(awWindowEventRawSchema);
export const awAfkEventsArrayRawSchema = z.array(awAfkEventRawSchema);
export const awWebEventsArrayRawSchema = z.array(awWebEventRawSchema);

export type AwBucketRaw = z.infer<typeof awBucketRawSchema>;
export type AwBucketsMapRaw = z.infer<typeof awBucketsMapRawSchema>;
export type AwWindowEventRaw = z.infer<typeof awWindowEventRawSchema>;
export type AwAfkEventRaw = z.infer<typeof awAfkEventRawSchema>;
export type AwWebEventRaw = z.infer<typeof awWebEventRawSchema>;

// Validate the envelope independently from the watcher's open-ended JSON fields.
export const awDetailEventSchema = z.object({
  id: awEventIdRawSchema,
  timestamp: awTimestampRawSchema,
  duration: awDurationRawSchema,
  data: z.record(z.string(), z.unknown()),
});
