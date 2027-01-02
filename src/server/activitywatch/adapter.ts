import { inspectWatchers } from "./watcherEvidence.ts";
import { Buffer } from "node:buffer";
import http from "node:http";
import https from "node:https";
import type { z } from "zod";
import {
  detectBrowserFamilyFromApp,
  detectBrowserFamilyFromBucket,
  sanitizeWebUrl,
  type BrowserFamily,
  type ObservedIdleEventInput,
  type ObservedWebEventInput,
  type ObservedWindowEventInput,
} from "../../domain/index.ts";
import {
  CONTRACT_VERSION,
  type WatcherEvidenceQuery,
  type WatcherEvidenceV1,
  deviceActivityQueryV1Schema,
  parseDeviceActivityResponseV1,
  parseDevicesResponseV1,
  type ActivityIdleEventV1,
  type ActivityReadStateV1,
  type ActivityWebEventV1,
  type ActivityWindowEventV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
  type DiscoveredDeviceV1,
  type IncompleteRangeReasonV1,
  type IncompleteRangeV1,
  type IncompleteWebRangeV1,
} from "../../contracts/index.ts";
import {
  assertLoopbackActivityWatchUrl,
  assertSafeActivityWatchPath,
  isContainerGatewayHost,
  isLoopbackHost,
  stripTrailingSlashes,
  type ActivityWatchAdapterConfig,
} from "../config.ts";
import { ActivityWatchAdapterError } from "./errors.ts";
import {
  awAfkEventsArrayRawSchema,
  awBucketRawSchema,
  awBucketsRawContainerSchema,
  awWebEventsArrayRawSchema,
  awWindowEventsArrayRawSchema,
  isSafeBucketId,
  SUPPORTED_AW_BUCKET_TYPES,
  type AwAfkEventRaw,
  type AwBucketRaw,
  type AwWebEventRaw,
  type AwWindowEventRaw,
} from "./schemas.ts";

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const STANDARD_WINDOW_CLIENT = "aw-watcher-window";
const STANDARD_AFK_CLIENT = "aw-watcher-afk";
const MAX_EVIDENCE_LOOKAROUND_MS = 48 * 60 * 60 * 1000;
const MIN_ISO_INSTANT_MS = Date.parse("0000-01-01T00:00:00.000Z");
const MAX_ISO_INSTANT_MS = Date.parse("9999-12-31T23:59:59.999Z");

export interface ActivityWatchAdapterOptions {
  readonly activityWatchUrl: string;
  readonly activityWatchApiKey?: string;
  readonly allowContainerGateway?: boolean;
  readonly reportingTimeZone: string;
  readonly adapterConfig: ActivityWatchAdapterConfig;
}

export type ReadDeviceActivityResult =
  | { readonly found: false }
  | { readonly found: true; readonly response: DeviceActivityResponseV1 };

export interface DeviceActivityEvidence {
  readonly reportingTimeZone: string;
  readonly device: DiscoveredDeviceV1;
  readonly range: {
    readonly start: string;
    readonly end: string;
  };
  readonly state: ActivityReadStateV1;
  readonly truncated: boolean;
  readonly incompleteRanges: readonly IncompleteRangeV1[];
  readonly webIncompleteRanges?: readonly IncompleteWebRangeV1[];
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly webEvents?: readonly ObservedWebEventInput[];
}

export type ReadDeviceEvidenceResult =
  | { readonly found: false }
  | { readonly found: true; readonly evidence: DeviceActivityEvidence };

export interface ActivityWatchAdapter {
  readWatcherEvidence?(query: WatcherEvidenceQuery, signal: AbortSignal): Promise<WatcherEvidenceV1 | null>;
  discoverDevices(signal?: AbortSignal): Promise<DevicesResponseV1>;
  readDeviceActivity(
    query: { readonly deviceId: string; readonly start: string; readonly end: string },
    signal?: AbortSignal,
  ): Promise<ReadDeviceActivityResult>;
  readDeviceEvidence(
    query: { readonly deviceId: string; readonly start: string; readonly end: string },
    signal?: AbortSignal,
  ): Promise<ReadDeviceEvidenceResult>;
}

interface TimeChunk {
  readonly startMs: number;
  readonly endMs: number;
}

interface MinimizedWebEventPayload {
  readonly site: string | null;
  readonly url: string | null;
  readonly incognito: boolean;
}

interface StitchedDeviceWebEvent {
  readonly bucketId: string;
  readonly browserFamily: BrowserFamily;
  readonly event: StitchedEvent<MinimizedWebEventPayload>;
}

interface NumericIncompleteRange {
  readonly watcher: "window" | "afk" | "web";
  readonly bucketId: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly reason: IncompleteRangeReasonV1;
}

function compareLexicographically(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

function parseCreatedMs(created: string | undefined): number {
  if (created === undefined) {
    return Number.NEGATIVE_INFINITY;
  }
  const parsed = Date.parse(created);
  return Number.isFinite(parsed) ? parsed : Number.NEGATIVE_INFINITY;
}

function selectPreferredBucket(
  existing: AwBucketRaw | undefined,
  candidate: AwBucketRaw,
  standardClient: string,
): AwBucketRaw {
  if (existing === undefined) {
    return candidate;
  }

  const expectedId = `${standardClient}_${candidate.hostname}`;
  const existingExact = existing.id === expectedId;
  const candidateExact = candidate.id === expectedId;
  if (existingExact !== candidateExact) {
    return candidateExact ? candidate : existing;
  }

  const existingStandard = existing.client === standardClient;
  const candidateStandard = candidate.client === standardClient;
  if (existingStandard !== candidateStandard) {
    return candidateStandard ? candidate : existing;
  }

  const existingCreated = parseCreatedMs(existing.created);
  const candidateCreated = parseCreatedMs(candidate.created);
  if (existingCreated !== candidateCreated) {
    return candidateCreated > existingCreated ? candidate : existing;
  }

  return compareLexicographically(candidate.id, existing.id) < 0 ? candidate : existing;
}

function normalizeUpstreamEventId(rawId: number | string | null | undefined): string | null {
  if (rawId === undefined || rawId === null) {
    return null;
  }
  const text = String(rawId);
  return text.length > 0 ? text : null;
}

interface CoalescedIncompleteRange {
  readonly watcher: "window" | "afk" | "web";
  readonly bucketId: string;
  readonly start: string;
  readonly end: string;
  readonly reason: IncompleteRangeReasonV1;
}

function coalesceIncompleteRanges(
  ranges: readonly NumericIncompleteRange[],
): CoalescedIncompleteRange[] {
  if (ranges.length === 0) {
    return [];
  }

  const sorted = [...ranges].sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.endMs - b.endMs ||
      compareLexicographically(a.reason, b.reason),
  );

  const merged: NumericIncompleteRange[] = [];
  for (const item of sorted) {
    const prev = merged[merged.length - 1];
    if (
      prev !== undefined &&
      prev.watcher === item.watcher &&
      prev.bucketId === item.bucketId &&
      prev.reason === item.reason &&
      item.startMs <= prev.endMs
    ) {
      merged[merged.length - 1] = {
        ...prev,
        endMs: Math.max(prev.endMs, item.endMs),
      };
    } else {
      merged.push(item);
    }
  }

  return merged.map((entry) => ({
    watcher: entry.watcher,
    bucketId: entry.bucketId,
    start: new Date(entry.startMs).toISOString(),
    end: new Date(entry.endMs).toISOString(),
    reason: entry.reason,
  }));
}

interface NormalizedFragment<TPayload> {
  readonly upstreamEventId: string | null;
  readonly chunkIndex: number;
  readonly startMs: number;
  readonly endMs: number;
  readonly originalStartMs: number;
  readonly originalEndMs: number;
  readonly payloadKey: string;
  readonly payload: TPayload;
}

interface StitchedEvent<TPayload> {
  readonly eventId: string;
  readonly upstreamEventId: string | null;
  readonly startMs: number;
  readonly endMs: number;
  readonly originalStartMs: number;
  readonly originalEndMs: number;
  readonly payload: TPayload;
}

function normalizeAndStitchEvents<TRaw, TPayload>(
  fragments: readonly { readonly chunkIndex: number; readonly raw: TRaw }[],
  rangeStartMs: number,
  rangeEndMs: number,
  internalBoundaries: ReadonlySet<number>,
  bucketId: string,
  extract: (raw: TRaw) => {
    readonly rawId: number | string | null | undefined;
    readonly timestamp: string;
    readonly durationSeconds: number;
    readonly payloadKey: string;
    readonly payload: TPayload;
  },
): StitchedEvent<TPayload>[] {
  const keyed = new Map<
    string,
    {
      readonly upstreamEventId: string;
      startMs: number;
      endMs: number;
      originalStartMs: number;
      originalEndMs: number;
      readonly payload: TPayload;
    }
  >();
  const anonymous: NormalizedFragment<TPayload>[] = [];

  for (const fragment of fragments) {
    const extracted = extract(fragment.raw);
    const rawStartMs = Date.parse(extracted.timestamp);
    const rawEndMs = Math.round(rawStartMs + extracted.durationSeconds * 1000);
    if (
      !Number.isFinite(rawStartMs) ||
      !Number.isFinite(rawEndMs) ||
      rawStartMs < MIN_ISO_INSTANT_MS ||
      rawEndMs > MAX_ISO_INSTANT_MS
    ) {
      continue;
    }

    const startMs = Math.max(rawStartMs, rangeStartMs);
    const endMs = Math.min(rawEndMs, rangeEndMs);
    if (endMs <= startMs) {
      continue;
    }

    const upstreamEventId = normalizeUpstreamEventId(extracted.rawId);
    if (upstreamEventId !== null) {
      const eventId = `${bucketId}:${upstreamEventId}`;
      const existing = keyed.get(eventId);
      if (existing !== undefined) {
        existing.startMs = Math.min(existing.startMs, startMs);
        existing.endMs = Math.max(existing.endMs, endMs);
        existing.originalStartMs = Math.min(existing.originalStartMs, rawStartMs);
        existing.originalEndMs = Math.max(existing.originalEndMs, rawEndMs);
      } else {
        keyed.set(eventId, {
          upstreamEventId,
          startMs,
          endMs,
          originalStartMs: rawStartMs,
          originalEndMs: rawEndMs,
          payload: extracted.payload,
        });
      }
      continue;
    }

    anonymous.push({
      upstreamEventId: null,
      chunkIndex: fragment.chunkIndex,
      startMs,
      endMs,
      originalStartMs: rawStartMs,
      originalEndMs: rawEndMs,
      payloadKey: extracted.payloadKey,
      payload: extracted.payload,
    });
  }

  anonymous.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.endMs - b.endMs ||
      compareLexicographically(a.payloadKey, b.payloadKey) ||
      a.chunkIndex - b.chunkIndex,
  );

  const stitchedAnonymous: {
    startMs: number;
    endMs: number;
    originalStartMs: number;
    originalEndMs: number;
    lastChunkIndex: number;
    readonly payloadKey: string;
    readonly payload: TPayload;
  }[] = [];

  for (const item of anonymous) {
    let matched: (typeof stitchedAnonymous)[number] | undefined;
    if (item.startMs > rangeStartMs && internalBoundaries.has(item.startMs)) {
      for (const candidate of stitchedAnonymous) {
        if (
          candidate.payloadKey === item.payloadKey &&
          candidate.endMs === item.startMs &&
          candidate.lastChunkIndex !== item.chunkIndex
        ) {
          matched = candidate;
          break;
        }
      }
    }

    if (matched !== undefined) {
      matched.endMs = Math.max(matched.endMs, item.endMs);
      matched.originalStartMs = Math.min(matched.originalStartMs, item.originalStartMs);
      matched.originalEndMs = Math.max(matched.originalEndMs, item.originalEndMs);
      matched.lastChunkIndex = item.chunkIndex;
    } else {
      stitchedAnonymous.push({
        startMs: item.startMs,
        endMs: item.endMs,
        originalStartMs: item.originalStartMs,
        originalEndMs: item.originalEndMs,
        lastChunkIndex: item.chunkIndex,
        payloadKey: item.payloadKey,
        payload: item.payload,
      });
    }
  }

  const combined: StitchedEvent<TPayload>[] = [];

  for (const [eventId, entry] of keyed.entries()) {
    combined.push({
      eventId,
      upstreamEventId: entry.upstreamEventId,
      startMs: entry.startMs,
      endMs: entry.endMs,
      originalStartMs: entry.originalStartMs,
      originalEndMs: entry.originalEndMs,
      payload: entry.payload,
    });
  }

  for (const [index, entry] of stitchedAnonymous.entries()) {
    combined.push({
      eventId: `${bucketId}:anon:${String(index)}`,
      upstreamEventId: null,
      startMs: entry.startMs,
      endMs: entry.endMs,
      originalStartMs: entry.originalStartMs,
      originalEndMs: entry.originalEndMs,
      payload: entry.payload,
    });
  }

  combined.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.endMs - b.endMs ||
      compareLexicographically(a.eventId, b.eventId),
  );

  return combined;
}

async function cancelResponseBody(response: Response): Promise<void> {
  if (response.body === null) {
    return;
  }
  try {
    await response.body.cancel();
  } catch {
    // Preserve the primary ActivityWatchAdapterError on rejected responses.
  }
}

async function readResponseTextWithCap(response: Response): Promise<string> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const parsedLength = Number(contentLengthHeader);
    if (Number.isFinite(parsedLength) && parsedLength > MAX_RESPONSE_BYTES) {
      await cancelResponseBody(response);
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch returned a response larger than the allowed limit.",
      );
    }
  }

  if (response.body === null) {
    throw new ActivityWatchAdapterError(
      "activitywatch-invalid-response",
      502,
      "ActivityWatch returned an empty response body.",
    );
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) {
        break;
      }
      totalBytes += result.value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          "ActivityWatch returned a response larger than the allowed limit.",
        );
      }
      chunks.push(result.value);
    }
  } catch (error: unknown) {
    if (error instanceof ActivityWatchAdapterError) {
      throw error;
    }
    throw new ActivityWatchAdapterError(
      "activitywatch-unavailable",
      503,
      "ActivityWatch connection was interrupted while reading the response.",
    );
  }

  return Buffer.concat(chunks, totalBytes).toString("utf8");
}

function buildInitialChunks(
  rangeStartMs: number,
  rangeEndMs: number,
  chunkDurationMs: number,
): TimeChunk[] {
  const chunks: TimeChunk[] = [];
  let cursor = rangeStartMs;
  while (cursor < rangeEndMs) {
    const next = Math.min(cursor + chunkDurationMs, rangeEndMs);
    chunks.push({ startMs: cursor, endMs: next });
    cursor = next;
  }
  return chunks;
}

function collectActiveForegroundBrowserFamilies(
  windowEvents: readonly StitchedEvent<AwWindowEventRaw["data"]>[],
  idleEvents: readonly StitchedEvent<AwAfkEventRaw["data"]>[],
  rangeStartMs: number,
  rangeEndMs: number,
): Set<BrowserFamily> {
  const notAfkIntervals: TimeChunk[] = [];
  for (const event of idleEvents) {
    if (event.payload.status !== "not-afk") {
      continue;
    }
    const startMs = Math.max(event.startMs, rangeStartMs);
    const endMs = Math.min(event.endMs, rangeEndMs);
    if (endMs > startMs) {
      notAfkIntervals.push({ startMs, endMs });
    }
  }

  const families = new Set<BrowserFamily>();
  if (notAfkIntervals.length === 0 || windowEvents.length === 0) {
    return families;
  }

  notAfkIntervals.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const mergedNotAfk: TimeChunk[] = [];
  for (const interval of notAfkIntervals) {
    const prev = mergedNotAfk[mergedNotAfk.length - 1];
    if (prev !== undefined && interval.startMs <= prev.endMs) {
      mergedNotAfk[mergedNotAfk.length - 1] = {
        startMs: prev.startMs,
        endMs: Math.max(prev.endMs, interval.endMs),
      };
    } else {
      mergedNotAfk.push(interval);
    }
  }

  let idleIdx = 0;
  for (const event of windowEvents) {
    const family = detectBrowserFamilyFromApp(event.payload.app);
    if (family === null || families.has(family)) {
      continue;
    }
    const winStartMs = Math.max(event.startMs, rangeStartMs);
    const winEndMs = Math.min(event.endMs, rangeEndMs);
    if (winEndMs <= winStartMs) {
      continue;
    }
    while (idleIdx < mergedNotAfk.length) {
      const candidate = mergedNotAfk[idleIdx];
      if (candidate === undefined || candidate.endMs > winStartMs) {
        break;
      }
      idleIdx += 1;
    }
    const candidate = mergedNotAfk[idleIdx];
    if (candidate !== undefined && candidate.startMs < winEndMs) {
      families.add(family);
    }
  }

  return families;
}

const ALLOWED_DIAGNOSTIC_FIELD_NAMES = new Set([
  "id",
  "type",
  "client",
  "hostname",
  "created",
  "timestamp",
  "duration",
  "data",
  "app",
  "title",
  "status",
  "url",
  "incognito",
]);

function formatSafeSchemaIssueSummary(
  error: z.ZodError,
  kind: "events" | "bucket" | "buckets-map",
): string {
  const first = error.issues[0];
  if (first === undefined) {
    return "unknown";
  }
  const pathSegments = first.path.map((segment, index) => {
    if (kind === "buckets-map" && index === 0) {
      return "buckets[*]";
    }
    if (typeof segment === "number") {
      return index === 0 && kind === "events"
        ? `events[${String(segment)}]`
        : `[${String(segment)}]`;
    }
    const label = ALLOWED_DIAGNOSTIC_FIELD_NAMES.has(String(segment))
      ? String(segment)
      : "<field>";
    if (index === 0) {
      return kind === "bucket" ? `buckets[*].${label}` : label;
    }
    return `.${label}`;
  });
  const pathLabel =
    pathSegments.length > 0 ? pathSegments.join("") : kind === "bucket" ? "buckets[*]" : "root";
  return `${pathLabel}: ${first.code}`;
}

interface BucketReadSession<TRaw> {
  readonly watcher: "window" | "afk" | "web";
  readonly bucketId: string;
  readonly schema: z.ZodType<TRaw[]>;
  readonly fragments: { readonly chunkIndex: number; readonly raw: TRaw }[];
  readonly incompleteRanges: NumericIncompleteRange[];
  readonly internalBoundaries: Set<number>;
  requestsUsed: number;
  nextChunkIndex: number;
}

export function formatLoopbackHostHeaderForPort(url: URL): string {
  return url.port !== "" ? `127.0.0.1:${url.port}` : "127.0.0.1";
}

function validateGatewayStatusError(status: number): ActivityWatchAdapterError | null {
  if (status >= 300 && status < 400) {
    return new ActivityWatchAdapterError(
      "activitywatch-invalid-response",
      502,
      "ActivityWatch returned an unexpected redirect response.",
    );
  }
  if (status === 401 || status === 403) {
    return new ActivityWatchAdapterError(
      "activitywatch-auth-required",
      502,
      "ActivityWatch rejected the request because authentication is required.",
    );
  }
  if (status === 408 || status === 429 || status >= 500) {
    return new ActivityWatchAdapterError(
      "activitywatch-unavailable",
      503,
      "The local ActivityWatch server is temporarily unavailable.",
    );
  }
  if (status < 200 || status >= 300) {
    return new ActivityWatchAdapterError(
      "activitywatch-invalid-response",
      502,
      "ActivityWatch returned an unexpected status code.",
    );
  }
  return null;
}

function parseDeclaredContentLength(headers: http.IncomingHttpHeaders): number | null {
  const raw = headers["content-length"];
  const headerValue = Array.isArray(raw) ? raw[0] : raw;
  if (headerValue === undefined) {
    return null;
  }
  const parsed = Number(headerValue);
  return Number.isFinite(parsed) ? parsed : null;
}

function attachGatewayResponseHandlers(
  req: http.ClientRequest,
  res: http.IncomingMessage,
  isSettled: () => boolean,
  settleResolve: (value: { readonly status: number; readonly rawText: string }) => void,
  settleReject: (error: ActivityWatchAdapterError) => void,
): void {
  const abortResponseAndRequest = (error: ActivityWatchAdapterError): void => {
    res.destroy();
    req.destroy();
    settleReject(error);
  };

  const status = res.statusCode ?? 0;
  const statusError = validateGatewayStatusError(status);
  if (statusError !== null) {
    abortResponseAndRequest(statusError);
    return;
  }

  const declaredLength = parseDeclaredContentLength(res.headers);
  if (declaredLength !== null && declaredLength > MAX_RESPONSE_BYTES) {
    abortResponseAndRequest(
      new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch returned a response larger than the allowed limit.",
      ),
    );
    return;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;

  res.on("data", (chunk: Buffer | string) => {
    if (isSettled()) {
      return;
    }
    const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_RESPONSE_BYTES) {
      abortResponseAndRequest(
        new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          "ActivityWatch returned a response larger than the allowed limit.",
        ),
      );
      return;
    }
    chunks.push(buf);
  });

  const onInterrupted = (): void => {
    req.destroy();
    settleReject(
      new ActivityWatchAdapterError(
        "activitywatch-unavailable",
        503,
        "ActivityWatch connection was interrupted while reading the response.",
      ),
    );
  };

  res.on("aborted", onInterrupted);
  res.on("error", onInterrupted);
  res.on("close", () => {
    if (!isSettled() && !res.complete) {
      onInterrupted();
    }
  });
  res.on("end", () => {
    if (!res.complete) {
      onInterrupted();
      return;
    }
    settleResolve({
      status,
      rawText: Buffer.concat(chunks, totalBytes).toString("utf8"),
    });
  });
}

export function fetchContainerGatewayJsonText(
  url: URL,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
): Promise<{ readonly status: number; readonly rawText: string }> {
  return new Promise((resolve, reject) => {
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      (!isLoopbackHost(url.hostname) && !isContainerGatewayHost(url.hostname))
    ) {
      reject(
        new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          "ActivityWatch container gateway request target is not an allowed host.",
        ),
      );
      return;
    }

    if (signal.aborted) {
      reject(
        new ActivityWatchAdapterError(
          "activitywatch-unavailable",
          503,
          "Unable to reach the local ActivityWatch server.",
        ),
      );
      return;
    }

    const isHttps = url.protocol === "https:";
    const defaultPort = isHttps ? 443 : 80;
    const port = url.port !== "" ? Number(url.port) : defaultPort;
    const requestHeaders: Record<string, string> = {
      ...headers,
      Host: formatLoopbackHostHeaderForPort(url),
      "Cache-Control": "no-store",
    };

    let settled = false;
    const settleResolve = (value: { readonly status: number; readonly rawText: string }): void => {
      if (!settled) {
        settled = true;
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      }
    };
    const settleReject = (error: ActivityWatchAdapterError): void => {
      if (!settled) {
        settled = true;
        signal.removeEventListener("abort", onAbort);
        reject(error);
      }
    };

    const req = isHttps
      ? https.request({
          hostname: url.hostname,
          port,
          path: `${url.pathname}${url.search}`,
          method: "GET",
          headers: requestHeaders,
          servername: url.hostname,
          rejectUnauthorized: true,
        })
      : http.request({
          hostname: url.hostname,
          port,
          path: `${url.pathname}${url.search}`,
          method: "GET",
          headers: requestHeaders,
        });

    const onAbort = (): void => {
      req.destroy();
      settleReject(
        new ActivityWatchAdapterError(
          "activitywatch-unavailable",
          503,
          "Unable to reach the local ActivityWatch server.",
        ),
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });

    req.on("error", () => {
      settleReject(
        new ActivityWatchAdapterError(
          "activitywatch-unavailable",
          503,
          "Unable to reach the local ActivityWatch server.",
        ),
      );
    });

    req.on("response", (res) => {
      attachGatewayResponseHandlers(req, res, () => settled, settleResolve, settleReject);
    });

    req.end();
  });
}

export function createActivityWatchAdapter(
  options: ActivityWatchAdapterOptions,
): ActivityWatchAdapter {
  const normalizedBaseUrl = assertLoopbackActivityWatchUrl(options.activityWatchUrl, {
    allowContainerGateway: options.allowContainerGateway === true,
  });
  const baseUrl = new URL(normalizedBaseUrl);
  const useContainerGatewayHostRewrite = isContainerGatewayHost(baseUrl.hostname);
  const basePathname = stripTrailingSlashes(baseUrl.pathname);

  const bucketsPath = assertSafeActivityWatchPath(
    options.adapterConfig.bucketsPath,
    "buckets",
  );
  const bucketEventsPathTemplate = assertSafeActivityWatchPath(
    options.adapterConfig.bucketEventsPathTemplate,
    "events-template",
  );
  const apiKey = options.activityWatchApiKey;
  const adapterConfig = options.adapterConfig;

  function buildBucketsUrl(): URL {
    const expectedPathname = `${basePathname}${bucketsPath}`;
    const url = new URL(`${baseUrl.origin}${expectedPathname}`);
    if (url.origin !== baseUrl.origin || url.pathname !== expectedPathname) {
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "Configured ActivityWatch buckets endpoint escaped the loopback base URL.",
      );
    }
    return url;
  }

  function buildBucketEventsUrl(
    bucketId: string,
    startIso: string,
    endIso: string,
    limit: number,
  ): URL {
    if (!isSafeBucketId(bucketId)) {
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch bucket identifier failed safety validation.",
      );
    }

    const encodedBucketId = encodeURIComponent(bucketId);
    const expectedPathname = `${basePathname}${bucketEventsPathTemplate.replace("{bucketId}", encodedBucketId)}`;
    const url = new URL(`${baseUrl.origin}${expectedPathname}`);
    if (url.origin !== baseUrl.origin || url.pathname !== expectedPathname) {
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch events endpoint escaped the loopback base URL.",
      );
    }

    url.searchParams.set("start", startIso);
    url.searchParams.set("end", endIso);
    url.searchParams.set("limit", String(limit));
    return url;
  }

  async function fetchJson(url: URL, signal?: AbortSignal): Promise<unknown> {
    if (url.origin !== baseUrl.origin) {
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch request origin did not match the configured loopback origin.",
      );
    }

    const timeoutSignal = AbortSignal.timeout(adapterConfig.requestTimeoutMs);
    const combinedSignal =
      signal !== undefined ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (apiKey !== undefined) {
      headers["Authorization"] = `Bearer ${apiKey}`;
    }

    if (useContainerGatewayHostRewrite) {
      const { rawText } = await fetchContainerGatewayJsonText(url, headers, combinedSignal);
      try {
        return JSON.parse(rawText) as unknown;
      } catch {
        throw new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          "ActivityWatch returned malformed JSON.",
        );
      }
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: "GET",
        redirect: "manual",
        cache: "no-store",
        headers,
        signal: combinedSignal,
      });
    } catch {
      throw new ActivityWatchAdapterError(
        "activitywatch-unavailable",
        503,
        "Unable to reach the local ActivityWatch server.",
      );
    }

    if (response.status >= 300 && response.status < 400) {
      await cancelResponseBody(response);
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch returned an unexpected redirect response.",
      );
    }

    if (response.status === 401 || response.status === 403) {
      await cancelResponseBody(response);
      throw new ActivityWatchAdapterError(
        "activitywatch-auth-required",
        502,
        "ActivityWatch rejected the request because authentication is required.",
      );
    }

    if (response.status === 408 || response.status === 429 || response.status >= 500) {
      await cancelResponseBody(response);
      throw new ActivityWatchAdapterError(
        "activitywatch-unavailable",
        503,
        "The local ActivityWatch server is temporarily unavailable.",
      );
    }

    if (response.status < 200 || response.status >= 300) {
      await cancelResponseBody(response);
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch returned an unexpected status code.",
      );
    }

    const rawText = await readResponseTextWithCap(response);
    try {
      return JSON.parse(rawText) as unknown;
    } catch {
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch returned malformed JSON.",
      );
    }
  }

  async function executeChunkQueue<TRaw>(
    session: BucketReadSession<TRaw>,
    initialChunks: readonly TimeChunk[],
    signal?: AbortSignal,
  ): Promise<NumericIncompleteRange[]> {
    const queue = [...initialChunks];
    const newlyIncomplete: NumericIncompleteRange[] = [];

    while (queue.length > 0) {
      const chunk = queue.shift();
      if (chunk === undefined) {
        break;
      }

      if (session.requestsUsed >= adapterConfig.maxRequestsPerBucket) {
        const entry: NumericIncompleteRange = {
          watcher: session.watcher,
          bucketId: session.bucketId,
          startMs: chunk.startMs,
          endMs: chunk.endMs,
          reason: "request-budget-exceeded",
        };
        newlyIncomplete.push(entry);
        continue;
      }

      session.requestsUsed += 1;
      const chunkIndex = session.nextChunkIndex;
      session.nextChunkIndex += 1;

      const url = buildBucketEventsUrl(
        session.bucketId,
        new Date(chunk.startMs).toISOString(),
        new Date(chunk.endMs).toISOString(),
        adapterConfig.maxEventsPerRequest,
      );
      const rawJson = await fetchJson(url, signal);
      const parsed = session.schema.safeParse(rawJson);
      if (!parsed.success) {
        const summary = formatSafeSchemaIssueSummary(parsed.error, "events");
        throw new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          `ActivityWatch returned ${session.watcher} events that failed schema validation (${summary}).`,
        );
      }

      const rawEvents = parsed.data;
      if (rawEvents.length >= adapterConfig.maxEventsPerRequest) {
        const chunkWidth = chunk.endMs - chunk.startMs;
        const mid = chunk.startMs + Math.floor(chunkWidth / 2);
        const canBisect =
          chunkWidth > adapterConfig.minChunkDurationMs && mid > chunk.startMs && mid < chunk.endMs;

        if (canBisect && session.requestsUsed < adapterConfig.maxRequestsPerBucket) {
          session.internalBoundaries.add(mid);
          queue.unshift(
            { startMs: chunk.startMs, endMs: mid },
            { startMs: mid, endMs: chunk.endMs },
          );
          continue;
        }

        newlyIncomplete.push({
          watcher: session.watcher,
          bucketId: session.bucketId,
          startMs: chunk.startMs,
          endMs: chunk.endMs,
          reason: canBisect ? "request-budget-exceeded" : "limit-saturated",
        });
      }

      for (const raw of rawEvents) {
        session.fragments.push({ chunkIndex, raw });
      }
    }

    return newlyIncomplete;
  }

  async function readAndStitchBucket<TRaw, TPayload>(params: {
    readonly watcher: "window" | "afk" | "web";
    readonly bucketId: string;
    readonly rangeStartMs: number;
    readonly rangeEndMs: number;
    readonly resolveClippedBoundaries: boolean;
    readonly schema: z.ZodType<TRaw[]>;
    readonly extract: (raw: TRaw) => {
      readonly rawId: number | string | null | undefined;
      readonly timestamp: string;
      readonly durationSeconds: number;
      readonly payloadKey: string;
      readonly payload: TPayload;
    };
    readonly signal?: AbortSignal;
  }): Promise<{
    readonly events: StitchedEvent<TPayload>[];
    readonly incompleteRanges: CoalescedIncompleteRange[];
  }> {
    const coreChunks = buildInitialChunks(
      params.rangeStartMs,
      params.rangeEndMs,
      adapterConfig.chunkDurationMs,
    );
    const session: BucketReadSession<TRaw> = {
      watcher: params.watcher,
      bucketId: params.bucketId,
      schema: params.schema,
      fragments: [],
      incompleteRanges: [],
      internalBoundaries: new Set(
        coreChunks.slice(1).map((chunk) => chunk.startMs),
      ),
      requestsUsed: 0,
      nextChunkIndex: 0,
    };

    const coreIncomplete = await executeChunkQueue(session, coreChunks, params.signal);
    session.incompleteRanges.push(...coreIncomplete);

    let leftBoundMs = params.rangeStartMs;
    let rightBoundMs = params.rangeEndMs;

    const stitchCurrent = (): StitchedEvent<TPayload>[] =>
      normalizeAndStitchEvents(
        session.fragments,
        leftBoundMs,
        rightBoundMs,
        session.internalBoundaries,
        params.bucketId,
        params.extract,
      );

    let stitched = stitchCurrent();

    if (params.resolveClippedBoundaries) {
      const maxLookaroundMs = Math.min(adapterConfig.maxRangeMs, MAX_EVIDENCE_LOOKAROUND_MS);
      const minAllowedStartMs = Math.max(MIN_ISO_INSTANT_MS, params.rangeStartMs - maxLookaroundMs);
      const maxAllowedEndMs = Math.min(MAX_ISO_INSTANT_MS, params.rangeEndMs + maxLookaroundMs);

      stitched = await expandLeftBoundary(
        session,
        stitched,
        {
          rangeStartMs: params.rangeStartMs,
          rangeEndMs: params.rangeEndMs,
          minAllowedStartMs,
          getLeftBoundMs: () => leftBoundMs,
          setLeftBoundMs: (next) => {
            leftBoundMs = next;
          },
          stitchCurrent,
        },
        params.signal,
      );

      stitched = await expandRightBoundary(
        session,
        stitched,
        {
          rangeStartMs: params.rangeStartMs,
          rangeEndMs: params.rangeEndMs,
          maxAllowedEndMs,
          getRightBoundMs: () => rightBoundMs,
          setRightBoundMs: (next) => {
            rightBoundMs = next;
          },
          stitchCurrent,
        },
        params.signal,
      );
    }

    const inRangeEvents = stitched.filter(
      (event) =>
        event.originalStartMs < params.rangeEndMs && event.originalEndMs > params.rangeStartMs,
    );

    return {
      events: inRangeEvents,
      incompleteRanges: coalesceIncompleteRanges(session.incompleteRanges),
    };
  }

  async function expandLeftBoundary<TRaw, TPayload>(
    session: BucketReadSession<TRaw>,
    initialStitched: StitchedEvent<TPayload>[],
    state: {
      readonly rangeStartMs: number;
      readonly rangeEndMs: number;
      readonly minAllowedStartMs: number;
      readonly getLeftBoundMs: () => number;
      readonly setLeftBoundMs: (next: number) => void;
      readonly stitchCurrent: () => StitchedEvent<TPayload>[];
    },
    signal?: AbortSignal,
  ): Promise<StitchedEvent<TPayload>[]> {
    let stitched = initialStitched;

    while (true) {
      const leftBoundMs = state.getLeftBoundMs();
      const touchingLeft = stitched.filter(
        (event) =>
          event.originalStartMs === leftBoundMs &&
          event.originalEndMs > state.rangeStartMs &&
          event.originalStartMs < state.rangeEndMs,
      );
      if (touchingLeft.length === 0) {
        return stitched;
      }

      const affectedEndMs = Math.min(
        state.rangeEndMs,
        Math.max(...touchingLeft.map((event) => event.originalEndMs)),
      );
      if (leftBoundMs <= state.minAllowedStartMs) {
        session.incompleteRanges.push({
          watcher: session.watcher,
          bucketId: session.bucketId,
          startMs: state.rangeStartMs,
          endMs: affectedEndMs,
          reason: "request-budget-exceeded",
        });
        return stitched;
      }

      const nextLeftMs = Math.max(
        state.minAllowedStartMs,
        leftBoundMs - adapterConfig.chunkDurationMs,
      );
      session.internalBoundaries.add(leftBoundMs);
      const expansionIncomplete = await executeChunkQueue(
        session,
        [{ startMs: nextLeftMs, endMs: leftBoundMs }],
        signal,
      );
      state.setLeftBoundMs(nextLeftMs);
      stitched = state.stitchCurrent();

      if (expansionIncomplete.length > 0) {
        const reason = expansionIncomplete[0]?.reason ?? "request-budget-exceeded";
        session.incompleteRanges.push({
          watcher: session.watcher,
          bucketId: session.bucketId,
          startMs: state.rangeStartMs,
          endMs: affectedEndMs,
          reason,
        });
        return stitched;
      }
    }
  }

  async function expandRightBoundary<TRaw, TPayload>(
    session: BucketReadSession<TRaw>,
    initialStitched: StitchedEvent<TPayload>[],
    state: {
      readonly rangeStartMs: number;
      readonly rangeEndMs: number;
      readonly maxAllowedEndMs: number;
      readonly getRightBoundMs: () => number;
      readonly setRightBoundMs: (next: number) => void;
      readonly stitchCurrent: () => StitchedEvent<TPayload>[];
    },
    signal?: AbortSignal,
  ): Promise<StitchedEvent<TPayload>[]> {
    let stitched = initialStitched;

    while (true) {
      const rightBoundMs = state.getRightBoundMs();
      const touchingRight = stitched.filter(
        (event) =>
          event.originalEndMs === rightBoundMs &&
          event.originalStartMs < state.rangeEndMs &&
          event.originalEndMs > state.rangeStartMs,
      );
      if (touchingRight.length === 0) {
        return stitched;
      }

      const affectedStartMs = Math.max(
        state.rangeStartMs,
        Math.min(...touchingRight.map((event) => event.originalStartMs)),
      );
      if (rightBoundMs >= state.maxAllowedEndMs) {
        session.incompleteRanges.push({
          watcher: session.watcher,
          bucketId: session.bucketId,
          startMs: affectedStartMs,
          endMs: state.rangeEndMs,
          reason: "request-budget-exceeded",
        });
        return stitched;
      }

      const nextRightMs = Math.min(
        state.maxAllowedEndMs,
        rightBoundMs + adapterConfig.chunkDurationMs,
      );
      session.internalBoundaries.add(rightBoundMs);
      const expansionIncomplete = await executeChunkQueue(
        session,
        [{ startMs: rightBoundMs, endMs: nextRightMs }],
        signal,
      );
      state.setRightBoundMs(nextRightMs);
      stitched = state.stitchCurrent();

      if (expansionIncomplete.length > 0) {
        const reason = expansionIncomplete[0]?.reason ?? "request-budget-exceeded";
        session.incompleteRanges.push({
          watcher: session.watcher,
          bucketId: session.bucketId,
          startMs: affectedStartMs,
          endMs: state.rangeEndMs,
          reason,
        });
        return stitched;
      }
    }
  }

  async function discoverDevicesInternal(signal?: AbortSignal, inventory?: Record<string, unknown>): Promise<{
    readonly response: DevicesResponseV1;
    readonly webBucketsByDeviceId: ReadonlyMap<string, readonly AwBucketRaw[]>;
  }> {
    const rawJson = inventory ?? await fetchJson(buildBucketsUrl(), signal);
    const parsedContainer = awBucketsRawContainerSchema.safeParse(rawJson);
    if (!parsedContainer.success) {
      const summary = formatSafeSchemaIssueSummary(parsedContainer.error, "buckets-map");
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        `ActivityWatch returned buckets that failed schema validation (${summary}).`,
      );
    }

    const byHostname = new Map<
      string,
      { window?: AwBucketRaw; afk?: AwBucketRaw; web: AwBucketRaw[] }
    >();

    for (const [key, rawBucket] of Object.entries(parsedContainer.data)) {
      // Ignore unrelated third-party/custom buckets before strict validation so
      // non-Daysplice watchers (e.g. stopwatch, mobile sync) never break device discovery.
      if (typeof rawBucket["type"] !== "string" || !SUPPORTED_AW_BUCKET_TYPES.has(rawBucket["type"])) {
        continue;
      }

      const parsedBucket = awBucketRawSchema.safeParse(rawBucket);
      if (!parsedBucket.success) {
        const summary = formatSafeSchemaIssueSummary(parsedBucket.error, "bucket");
        throw new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          `ActivityWatch returned buckets that failed schema validation (${summary}).`,
        );
      }
      const bucket = parsedBucket.data;
      if (bucket.id !== key) {
        throw new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          "ActivityWatch returned buckets that failed schema validation (buckets[*].id: custom).",
        );
      }

      if (!isSafeBucketId(bucket.id)) {
        throw new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          "ActivityWatch returned a bucket with an invalid identifier.",
        );
      }

      const current = byHostname.get(bucket.hostname) ?? { web: [] };
      if (bucket.type === "currentwindow") {
        current.window = selectPreferredBucket(
          current.window,
          bucket,
          STANDARD_WINDOW_CLIENT,
        );
      } else if (bucket.type === "afkstatus") {
        current.afk = selectPreferredBucket(current.afk, bucket, STANDARD_AFK_CLIENT);
      } else {
        current.web.push(bucket);
      }
      byHostname.set(bucket.hostname, current);
    }

    const webBucketsByDeviceId = new Map<string, readonly AwBucketRaw[]>();
    const devices: DiscoveredDeviceV1[] = [...byHostname.entries()]
      .filter(([, buckets]) => buckets.window !== undefined || buckets.afk !== undefined)
      .sort(([leftHost], [rightHost]) => compareLexicographically(leftHost, rightHost))
      .map(([hostname, buckets]) => {
        const sortedWebBuckets = [...buckets.web].sort((left, right) =>
          compareLexicographically(left.id, right.id),
        );
        webBucketsByDeviceId.set(hostname, sortedWebBuckets);
        const webBucketIds = sortedWebBuckets.map((bucket) => bucket.id);
        return {
          deviceId: hostname,
          hostname,
          windowBucketId: buckets.window?.id ?? null,
          afkBucketId: buckets.afk?.id ?? null,
          webBucketIds,
          watchers: {
            window: buckets.window !== undefined ? "present" : "missing",
            afk: buckets.afk !== undefined ? "present" : "missing",
            web: webBucketIds.length > 0 ? "present" : "missing",
          },
        };
      });

    const hasWindowWatcher = devices.some(
      (device) => device.watchers.window === "present",
    );

    const response = parseDevicesResponseV1({
      contractVersion: CONTRACT_VERSION,
      reportingTimeZone: options.reportingTimeZone,
      status: hasWindowWatcher ? "ready" : "missing-watchers",
      devices,
    });

    return { response, webBucketsByDeviceId };
  }

  async function discoverDevices(signal?: AbortSignal): Promise<DevicesResponseV1> {
    const { response } = await discoverDevicesInternal(signal);
    return response;
  }

  async function readStitchedDeviceBuckets(
    query: { readonly deviceId: string; readonly start: string; readonly end: string },
    resolveClippedBoundaries: boolean,
    signal?: AbortSignal,
    inventory?: Record<string, unknown>,
  ): Promise<
    | { readonly found: false }
    | {
        readonly found: true;
        readonly device: DiscoveredDeviceV1;
        readonly rangeStartIso: string;
        readonly rangeEndIso: string;
        readonly state: ActivityReadStateV1;
        readonly incompleteRanges: readonly IncompleteRangeV1[];
        readonly webIncompleteRanges: readonly IncompleteWebRangeV1[];
        readonly windowBucketId: string | null;
        readonly afkBucketId: string | null;
        readonly windowEvents: readonly StitchedEvent<AwWindowEventRaw["data"]>[];
        readonly idleEvents: readonly StitchedEvent<AwAfkEventRaw["data"]>[];
        readonly webEvents: readonly StitchedDeviceWebEvent[];
      }
  > {
    const parsedQuery = deviceActivityQueryV1Schema.safeParse(query);
    if (!parsedQuery.success) {
      throw new ActivityWatchAdapterError(
        "invalid-request",
        400,
        "Invalid activity query parameters.",
      );
    }

    const rangeStartMs = Date.parse(parsedQuery.data.start);
    const rangeEndMs = Date.parse(parsedQuery.data.end);
    if (rangeEndMs - rangeStartMs > adapterConfig.maxRangeMs) {
      throw new ActivityWatchAdapterError(
        "invalid-request",
        400,
        "Requested activity range exceeds the configured maximum.",
      );
    }

    const discovery = await discoverDevicesInternal(signal, inventory);
    const device = discovery.response.devices.find(
      (candidate) => candidate.deviceId === parsedQuery.data.deviceId,
    );
    if (device === undefined) {
      return { found: false };
    }

    let windowEvents: StitchedEvent<AwWindowEventRaw["data"]>[] = [];
    let idleEvents: StitchedEvent<AwAfkEventRaw["data"]>[] = [];
    const webEvents: StitchedDeviceWebEvent[] = [];
    const incompleteRanges: IncompleteRangeV1[] = [];
    const webIncompleteRanges: IncompleteWebRangeV1[] = [];
    const rangeStartIso = new Date(rangeStartMs).toISOString();
    const rangeEndIso = new Date(rangeEndMs).toISOString();

    if (device.windowBucketId !== null) {
      const result = await readAndStitchBucket<AwWindowEventRaw, AwWindowEventRaw["data"]>({
        watcher: "window",
        bucketId: device.windowBucketId,
        rangeStartMs,
        rangeEndMs,
        resolveClippedBoundaries,
        schema: awWindowEventsArrayRawSchema,
        extract: (raw) => ({
          rawId: raw.id,
          timestamp: raw.timestamp,
          durationSeconds: raw.duration,
          payloadKey: JSON.stringify([raw.data.app, raw.data.title]),
          payload: raw.data,
        }),
        ...(signal !== undefined ? { signal } : {}),
      });
      for (const entry of result.incompleteRanges) {
        if (entry.watcher === "window" || entry.watcher === "afk") {
          incompleteRanges.push({
            watcher: entry.watcher,
            bucketId: entry.bucketId,
            start: entry.start,
            end: entry.end,
            reason: entry.reason,
          });
        }
      }
      windowEvents = result.events;
    }

    if (device.afkBucketId !== null) {
      const result = await readAndStitchBucket<AwAfkEventRaw, AwAfkEventRaw["data"]>({
        watcher: "afk",
        bucketId: device.afkBucketId,
        rangeStartMs,
        rangeEndMs,
        resolveClippedBoundaries,
        schema: awAfkEventsArrayRawSchema,
        extract: (raw) => ({
          rawId: raw.id,
          timestamp: raw.timestamp,
          durationSeconds: raw.duration,
          payloadKey: raw.data.status,
          payload: raw.data,
        }),
        ...(signal !== undefined ? { signal } : {}),
      });
      for (const entry of result.incompleteRanges) {
        if (entry.watcher === "window" || entry.watcher === "afk") {
          incompleteRanges.push({
            watcher: entry.watcher,
            bucketId: entry.bucketId,
            start: entry.start,
            end: entry.end,
            reason: entry.reason,
          });
        }
      }
      idleEvents = result.events;
    }

    const deviceWebBuckets = discovery.webBucketsByDeviceId.get(device.deviceId) ?? [];
    if (deviceWebBuckets.length > 0 && windowEvents.length > 0 && idleEvents.length > 0) {
      const activeForegroundFamilies = collectActiveForegroundBrowserFamilies(
        windowEvents,
        idleEvents,
        rangeStartMs,
        rangeEndMs,
      );
      if (activeForegroundFamilies.size > 0) {
        for (const webBucket of deviceWebBuckets) {
          const browserFamily = detectBrowserFamilyFromBucket(
            webBucket.id,
            webBucket.client,
            device.hostname,
          );
          if (!activeForegroundFamilies.has(browserFamily)) {
            continue;
          }
          try {
            const result = await readAndStitchBucket<AwWebEventRaw, MinimizedWebEventPayload>({
              watcher: "web",
              bucketId: webBucket.id,
              rangeStartMs,
              rangeEndMs,
              resolveClippedBoundaries,
              schema: awWebEventsArrayRawSchema,
              extract: (raw) => {
                const incognito = raw.data.incognito === true;
                const sanitized = sanitizeWebUrl(raw.data.url, { incognito });
                const payload: MinimizedWebEventPayload = {
                  site: sanitized?.site ?? null,
                  url: sanitized?.url ?? null,
                  incognito,
                };
                return {
                  rawId: raw.id,
                  timestamp: raw.timestamp,
                  durationSeconds: raw.duration,
                  payloadKey: JSON.stringify([payload.incognito, payload.url]),
                  payload,
                };
              },
              ...(signal !== undefined ? { signal } : {}),
            });
            for (const entry of result.incompleteRanges) {
              webIncompleteRanges.push({
                bucketId: entry.bucketId,
                start: entry.start,
                end: entry.end,
                reason: entry.reason,
              });
            }
            for (const event of result.events) {
              webEvents.push({
                bucketId: webBucket.id,
                browserFamily,
                event,
              });
            }
          } catch (error: unknown) {
            if (
              signal?.aborted ||
              (error instanceof ActivityWatchAdapterError &&
                error.code === "activitywatch-auth-required")
            ) {
              throw error;
            }
            // Optional web bucket failure must not discard usable window and AFK evidence;
            // record explicit web incompleteness and fall back to browser app attribution.
            webIncompleteRanges.push({
              bucketId: webBucket.id,
              start: rangeStartIso,
              end: rangeEndIso,
              reason: "read-failed",
            });
          }
        }
        webEvents.sort(
          (left, right) =>
            left.event.startMs - right.event.startMs ||
            left.event.endMs - right.event.endMs ||
            compareLexicographically(left.event.eventId, right.event.eventId),
        );
      }
    }

    let state: ActivityReadStateV1 = "ok";
    if (device.watchers.window === "missing") {
      state = "missing-watcher";
    } else if (
      windowEvents.length === 0 &&
      idleEvents.length === 0 &&
      webEvents.length === 0 &&
      incompleteRanges.length === 0 &&
      webIncompleteRanges.length === 0
    ) {
      state = "empty";
    }

    return {
      found: true,
      device,
      rangeStartIso,
      rangeEndIso,
      state,
      incompleteRanges,
      webIncompleteRanges,
      windowBucketId: device.windowBucketId,
      afkBucketId: device.afkBucketId,
      windowEvents,
      idleEvents,
      webEvents,
    };
  }

  async function readDeviceActivity(
    query: { readonly deviceId: string; readonly start: string; readonly end: string },
    signal?: AbortSignal,
  ): Promise<ReadDeviceActivityResult> {
    const read = await readStitchedDeviceBuckets(query, false, signal);
    if (!read.found) {
      return { found: false };
    }

    const windowBucketId = read.windowBucketId ?? "";
    const afkBucketId = read.afkBucketId ?? "";
    const windowEvents: ActivityWindowEventV1[] = read.windowEvents.map((event) => ({
      eventId: event.eventId,
      upstreamEventId: event.upstreamEventId,
      bucketId: windowBucketId,
      deviceId: read.device.deviceId,
      app: event.payload.app,
      title: event.payload.title,
      start: new Date(event.startMs).toISOString(),
      end: new Date(event.endMs).toISOString(),
    }));
    const idleEvents: ActivityIdleEventV1[] = read.idleEvents.map((event) => ({
      eventId: event.eventId,
      upstreamEventId: event.upstreamEventId,
      bucketId: afkBucketId,
      deviceId: read.device.deviceId,
      status: event.payload.status,
      start: new Date(event.startMs).toISOString(),
      end: new Date(event.endMs).toISOString(),
    }));
    const webEvents: ActivityWebEventV1[] = read.webEvents.map((entry) => ({
      eventId: entry.event.eventId,
      upstreamEventId: entry.event.upstreamEventId,
      bucketId: entry.bucketId,
      deviceId: read.device.deviceId,
      browserFamily: entry.browserFamily,
      site: entry.event.payload.site,
      url: entry.event.payload.url,
      incognito: entry.event.payload.incognito,
      start: new Date(entry.event.startMs).toISOString(),
      end: new Date(entry.event.endMs).toISOString(),
    }));

    const response = parseDeviceActivityResponseV1({
      contractVersion: CONTRACT_VERSION,
      reportingTimeZone: options.reportingTimeZone,
      device: read.device,
      range: {
        start: read.rangeStartIso,
        end: read.rangeEndIso,
      },
      state: read.state,
      truncated: read.incompleteRanges.length > 0,
      incompleteRanges: read.incompleteRanges,
      ...(read.webIncompleteRanges.length > 0
        ? { webIncompleteRanges: read.webIncompleteRanges }
        : {}),
      windowEvents,
      idleEvents,
      webEvents,
    });

    return { found: true, response };
  }

  async function readDeviceEvidence(
    query: { readonly deviceId: string; readonly start: string; readonly end: string },
    signal?: AbortSignal,
    inventory?: Record<string, unknown>,
  ): Promise<ReadDeviceEvidenceResult> {
    const read = await readStitchedDeviceBuckets(query, true, signal, inventory);
    if (!read.found) {
      return { found: false };
    }

    const windowBucketId = read.windowBucketId ?? "";
    const afkBucketId = read.afkBucketId ?? "";
    const windowEvents: ObservedWindowEventInput[] = read.windowEvents.map((event) => ({
      eventId: event.eventId,
      bucketId: windowBucketId,
      deviceId: read.device.deviceId,
      app: event.payload.app,
      title: event.payload.title,
      start: new Date(event.originalStartMs).toISOString(),
      end: new Date(event.originalEndMs).toISOString(),
    }));
    const idleEvents: ObservedIdleEventInput[] = read.idleEvents.map((event) => ({
      eventId: event.eventId,
      bucketId: afkBucketId,
      deviceId: read.device.deviceId,
      status: event.payload.status,
      start: new Date(event.originalStartMs).toISOString(),
      end: new Date(event.originalEndMs).toISOString(),
    }));
    const webEvents: ObservedWebEventInput[] = read.webEvents.map((entry) => ({
      eventId: entry.event.eventId,
      bucketId: entry.bucketId,
      deviceId: read.device.deviceId,
      browserFamily: entry.browserFamily,
      url: entry.event.payload.url,
      incognito: entry.event.payload.incognito,
      start: new Date(entry.event.originalStartMs).toISOString(),
      end: new Date(entry.event.originalEndMs).toISOString(),
    }));

    return {
      found: true,
      evidence: {
        reportingTimeZone: options.reportingTimeZone,
        device: read.device,
        range: {
          start: read.rangeStartIso,
          end: read.rangeEndIso,
        },
        state: read.state,
        truncated: read.incompleteRanges.length > 0,
        incompleteRanges: read.incompleteRanges,
        ...(read.webIncompleteRanges.length > 0
          ? { webIncompleteRanges: read.webIncompleteRanges }
          : {}),
        windowEvents,
        idleEvents,
        webEvents,
      },
    };
  }

  async function readWatcherEvidence(query: WatcherEvidenceQuery, signal: AbortSignal) {
    if (Date.parse(query.end) - Date.parse(query.start) > adapterConfig.maxRangeMs) {
      throw new ActivityWatchAdapterError("invalid-request", 400, "Inspection exceeds the configured range.");
    }
    const bounded = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const inventory = awBucketsRawContainerSchema.safeParse(await fetchJson(buildBucketsUrl(), bounded));
    if (!inventory.success) {
      throw new ActivityWatchAdapterError("activitywatch-invalid-response", 502, "Invalid watcher inventory.");
    }
    const scoped = Object.fromEntries(Object.entries(inventory.data).filter(([, raw]) => raw.hostname === query.deviceId));
    if (Object.keys(scoped).length === 0) return null;
    // Check privacy across the bounded upstream sample, even beyond the displayed event cap.
    const limit = Math.min(1000, adapterConfig.maxEventsPerRequest);
    return inspectWatchers({
      query, inventory: scoped, signal: bounded, limit, reportingTimeZone: options.reportingTimeZone,
      readTimeline: () => readDeviceEvidence(query, bounded, scoped),
      readEvents: (id) => fetchJson(buildBucketEventsUrl(id, query.start, query.end, limit), bounded),
    });
  }

  return {
    readWatcherEvidence,
    discoverDevices,
    readDeviceActivity,
    readDeviceEvidence,
  };
}
