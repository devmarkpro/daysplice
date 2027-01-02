import { z } from "zod";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const WATCHER_EVIDENCE_PATH = "/api/v1/watcher-evidence";
export const MAX_EVIDENCE_BUCKETS = 32;
export const MAX_EVIDENCE_EVENTS = 100;
export const watcherEvidenceQuerySchema = z.strictObject({
  deviceId: z.string().min(1).max(256),
  start: z.iso.datetime({ offset: true }),
  end: z.iso.datetime({ offset: true }),
}).superRefine(({ start, end }, ctx) => {
  validateHalfOpenPair(start, end, ctx);
  if (Date.parse(end) - Date.parse(start) > 26 * 60 * 60 * 1000) {
    ctx.addIssue({ code: "custom", message: "Inspect at most one reporting day (26 hours)." });
  }
});

const eventSchema = z.strictObject({
  id: z.string().max(256).nullable(),
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  role: z.enum(["contributing", "overlapping", "unverified"]),
  data: z.record(z.string(), z.json()),
}).refine((row) => Date.parse(row.start) <= Date.parse(row.end));

export const watcherEvidenceSchema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  query: watcherEvidenceQuerySchema,
  incomplete: z.boolean(),
  buckets: z.array(z.strictObject({
    bucketId: z.string().min(1).max(256),
    client: z.string().min(1).max(256),
    type: z.string().min(1).max(256),
    status: z.enum(["ok", "partial", "unavailable"]),
    withheld: z.boolean(),
    events: z.array(eventSchema).max(MAX_EVIDENCE_EVENTS),
  })).max(MAX_EVIDENCE_BUCKETS),
});

export type WatcherEvidenceQuery = z.infer<typeof watcherEvidenceQuerySchema>;
export type WatcherEvidenceV1 = z.infer<typeof watcherEvidenceSchema>;
export type WatcherBucketV1 = WatcherEvidenceV1["buckets"][number];
export type WatcherEventV1 = WatcherBucketV1["events"][number];
