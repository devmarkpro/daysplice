import { Buffer } from "node:buffer";
import { z } from "zod";
import {
  CONTRACT_VERSION, MAX_EVIDENCE_BUCKETS, MAX_EVIDENCE_EVENTS, watcherEvidenceSchema,
  type WatcherBucketV1, type WatcherEventV1, type WatcherEvidenceQuery, type WatcherEvidenceV1,
} from "../../contracts/index.ts";
import { detectBrowserFamilyFromApp, detectBrowserFamilyFromBucket } from "../../domain/browserAttribution.ts";
import { contributingEventIds } from "../../domain/reconstruct.ts";
import type { ReadDeviceEvidenceResult } from "./adapter.ts";
import { inspectFields } from "./detailFields.ts";
import { ActivityWatchAdapterError } from "./errors.ts";
import { awBucketRawSchema, awDetailEventSchema, isSafeBucketId, type AwBucketRaw } from "./schemas.ts";

interface Inspection {
  query: WatcherEvidenceQuery;
  reportingTimeZone: string;
  inventory: Record<string, Record<string, unknown>>;
  limit: number;
  signal: AbortSignal;
  readTimeline: () => Promise<ReadDeviceEvidenceResult>;
  readEvents: (bucketId: string) => Promise<unknown>;
}

function rethrowFatal(error: unknown, signal: AbortSignal): void {
  signal.throwIfAborted();
  if (error instanceof ActivityWatchAdapterError && error.code === "activitywatch-auth-required") throw error;
}

async function traceTimeline(input: Inspection) {
  try {
    const result = await input.readTimeline();
    if (!result.found) return new Set<string>();
    const { windowEvents, idleEvents, webEvents, truncated, webIncompleteRanges } = result.evidence;
    if (truncated || webIncompleteRanges?.length) return null;
    return contributingEventIds({
      query: { kind: "half-open-range", ...input.query, reportingTimeZone: input.reportingTimeZone },
      windowEvents, idleEvents, webEvents: webEvents ?? [],
    });
  } catch (error) {
    rethrowFatal(error, input.signal);
    return null;
  }
}

function canCarryBrowserActivity(type: unknown) {
  return type === "currentwindow" || type === "web.tab.current";
}

function readInventory(input: Inspection) {
  const buckets: AwBucketRaw[] = [];
  let incomplete = false;
  let unknownPrivacy = false;
  for (const [id, raw] of Object.entries(input.inventory)) {
    if (raw.hostname !== input.query.deviceId) continue;
    const parsed = awBucketRawSchema.safeParse(raw);
    if (!parsed.success || !isSafeBucketId(id) || parsed.data.id !== id ||
        parsed.data.client.length > 256 || parsed.data.type.length > 256) {
      incomplete = true;
      if (canCarryBrowserActivity(raw.type)) unknownPrivacy = true;
      continue;
    }
    buckets.push(parsed.data);
  }
  buckets.sort((a, b) => a.id.localeCompare(b.id));
  const omitted = buckets.splice(MAX_EVIDENCE_BUCKETS);
  return {
    buckets, incomplete: incomplete || omitted.length > 0,
    unknownPrivacy: unknownPrivacy || omitted.some((bucket) => canCarryBrowserActivity(bucket.type)),
  };
}

function overlaps(start: number, end: number, query: WatcherEvidenceQuery) {
  const from = Date.parse(query.start);
  return start < Date.parse(query.end) && (end === start ? start >= from : end > from);
}

interface DetailContext {
  contributors: ReadonlySet<string> | null;
  unknownPrivacy: boolean;
  privateRanges: { family: string; start: number; end: number }[];
  query: WatcherEvidenceQuery;
}

function browserFamily(bucket: WatcherBucketV1, app: unknown, deviceId: string) {
  if (bucket.type === "web.tab.current") {
    return detectBrowserFamilyFromBucket(bucket.bucketId, bucket.client, deviceId);
  }
  const byApp = typeof app === "string" ? detectBrowserFamilyFromApp(app) : null;
  if (byApp) return byApp;
  const family = detectBrowserFamilyFromBucket(bucket.bucketId, bucket.client, deviceId);
  return family === "generic" ? null : family;
}

// The foreground window can repeat the title and URL of a private tab, and vice versa.
function removePrivateOverlaps(bucket: WatcherBucketV1, context: DetailContext) {
  bucket.events = bucket.events.filter((event) => {
    const family = browserFamily(bucket, event.data.app, context.query.deviceId);
    if (!family) return true;
    const start = Date.parse(event.start);
    const end = Math.max(start + 1, Date.parse(event.end));
    const hidden = context.unknownPrivacy || context.privateRanges.some((r) =>
      (r.family === "generic" || family === "generic" || r.family === family) && start < r.end && end > r.start,
    );
    if (hidden) bucket.withheld = true;
    return !hidden;
  });
}

function roleFor(bucketId: string, id: string | null, context: DetailContext) {
  if (!id || !context.contributors) return "unverified";
  return context.contributors.has(`${bucketId}:${id}`) ? "contributing" : "overlapping";
}

function projectEvent(bucket: WatcherBucketV1, raw: unknown, context: DetailContext): WatcherEventV1 | null {
  const { id, timestamp, duration, data } = awDetailEventSchema.parse(raw);
  const start = Date.parse(timestamp);
  const end = Math.round(start + duration * 1000);
  if (!overlaps(start, end, context.query)) return null;
  const family = browserFamily(bucket, data.app, context.query.deviceId);
  const { fields, privateEvent, limited } = inspectFields(data, family !== null);
  if (privateEvent) {
    bucket.withheld = true;
    if (family) context.privateRanges.push({ family, start, end: Math.max(end, start + 1) });
    return null;
  }
  const eventId = id == null || id === "" ? null : String(id);
  if ((eventId?.length ?? 0) > 256 || eventId?.includes("://") || new Date(end).getUTCFullYear() > 9999) {
    throw new RangeError("Invalid event metadata.");
  }
  if (limited) bucket.status = "partial";
  return {
    id: eventId, start: new Date(start).toISOString(), end: new Date(end).toISOString(),
    role: roleFor(bucket.bucketId, eventId, context), data: fields,
  };
}

function collectEvents(bucket: WatcherBucketV1, rows: unknown[], context: DetailContext) {
  let bytes = 0;
  for (const row of rows) {
    try {
      const event = projectEvent(bucket, row, context);
      if (!event) continue;
      const eventBytes = Buffer.byteLength(JSON.stringify(event));
      if (bytes + eventBytes > 65536 || bucket.events.length >= MAX_EVIDENCE_EVENTS) {
        bucket.status = "partial";
        continue;
      }
      bytes += eventBytes;
      bucket.events.push(event);
    } catch {
      if (canCarryBrowserActivity(bucket.type)) context.unknownPrivacy = true;
      bucket.status = "partial";
    }
  }
  bucket.events.sort((a, b) => a.start.localeCompare(b.start));
}

async function inspectBucket(input: Inspection, source: AwBucketRaw, context: DetailContext) {
  const bucket: WatcherBucketV1 = {
    bucketId: source.id, client: source.client, type: source.type, events: [], status: "ok", withheld: false,
  };
  try {
    const rows = z.array(z.unknown()).parse(await input.readEvents(source.id));
    if (rows.length >= input.limit) {
      bucket.status = "partial";
      if (canCarryBrowserActivity(source.type)) context.unknownPrivacy = true;
    }
    collectEvents(bucket, rows.slice(0, input.limit), context);
  } catch (error) {
    rethrowFatal(error, input.signal);
    bucket.status = "unavailable";
    if (canCarryBrowserActivity(source.type)) context.unknownPrivacy = true;
  }
  return bucket;
}

export async function inspectWatchers(input: Inspection): Promise<WatcherEvidenceV1> {
  const inventory = readInventory(input);
  const contributors = inventory.incomplete ? null : await traceTimeline(input);
  const context: DetailContext = {
    query: input.query, contributors, privateRanges: [], unknownPrivacy: inventory.unknownPrivacy,
  };
  const buckets: WatcherBucketV1[] = [];
  // Avoid flooding a local watcher server when profiles create many buckets.
  for (let i = 0; i < inventory.buckets.length; i += 4) {
    input.signal.throwIfAborted();
    const batch = inventory.buckets.slice(i, i + 4);
    buckets.push(...await Promise.all(batch.map((source) => inspectBucket(input, source, context))));
  }
  for (const bucket of buckets) removePrivateOverlaps(bucket, context);
  return watcherEvidenceSchema.parse({
    contractVersion: CONTRACT_VERSION, query: input.query, buckets,
    incomplete: inventory.incomplete || contributors === null || buckets.some((b) => b.status !== "ok"),
  });
}
