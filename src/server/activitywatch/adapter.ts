import { Buffer } from "node:buffer";
import type { z } from "zod";
import {
  CONTRACT_VERSION,
  deviceActivityQueryV1Schema,
  parseDeviceActivityResponseV1,
  parseDevicesResponseV1,
  type ActivityIdleEventV1,
  type ActivityWindowEventV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
  type DiscoveredDeviceV1,
  type IncompleteRangeReasonV1,
  type IncompleteRangeV1,
} from "../../contracts/index.ts";
import {
  assertLoopbackActivityWatchUrl,
  assertSafeActivityWatchPath,
  stripTrailingSlashes,
  type ActivityWatchAdapterConfig,
} from "../config.ts";
import { ActivityWatchAdapterError } from "./errors.ts";
import {
  awAfkEventsArrayRawSchema,
  awBucketsMapRawSchema,
  awWindowEventsArrayRawSchema,
  isSafeBucketId,
  type AwAfkEventRaw,
  type AwBucketRaw,
  type AwWindowEventRaw,
} from "./schemas.ts";

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const STANDARD_WINDOW_CLIENT = "aw-watcher-window";
const STANDARD_AFK_CLIENT = "aw-watcher-afk";

export interface ActivityWatchAdapterOptions {
  readonly activityWatchUrl: string;
  readonly activityWatchApiKey?: string;
  readonly reportingTimeZone: string;
  readonly adapterConfig: ActivityWatchAdapterConfig;
}

export type ReadDeviceActivityResult =
  | { readonly found: false }
  | { readonly found: true; readonly response: DeviceActivityResponseV1 };

export interface ActivityWatchAdapter {
  discoverDevices(signal?: AbortSignal): Promise<DevicesResponseV1>;
  readDeviceActivity(
    query: { readonly deviceId: string; readonly start: string; readonly end: string },
    signal?: AbortSignal,
  ): Promise<ReadDeviceActivityResult>;
}

interface TimeChunk {
  readonly startMs: number;
  readonly endMs: number;
}

interface NumericIncompleteRange {
  readonly watcher: "window" | "afk";
  readonly bucketId: string;
  readonly startMs: number;
  readonly endMs: number;
  readonly reason: IncompleteRangeReasonV1;
}

interface ChunkReadResult<TRaw> {
  readonly fragments: readonly { readonly chunkIndex: number; readonly raw: TRaw }[];
  readonly incompleteRanges: readonly IncompleteRangeV1[];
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

function coalesceIncompleteRanges(
  ranges: readonly NumericIncompleteRange[],
): IncompleteRangeV1[] {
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
  readonly payloadKey: string;
  readonly payload: TPayload;
}

function normalizeAndStitchEvents<TRaw, TPayload, TOutput extends { readonly eventId: string }>(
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
  buildOutput: (params: {
    readonly eventId: string;
    readonly upstreamEventId: string | null;
    readonly startMs: number;
    readonly endMs: number;
    readonly payload: TPayload;
  }) => TOutput,
): TOutput[] {
  const keyed = new Map<
    string,
    {
      readonly upstreamEventId: string;
      startMs: number;
      endMs: number;
      readonly payload: TPayload;
    }
  >();
  const anonymous: NormalizedFragment<TPayload>[] = [];

  for (const fragment of fragments) {
    const extracted = extract(fragment.raw);
    const rawStartMs = Date.parse(extracted.timestamp);
    const rawEndMs = Math.round(rawStartMs + extracted.durationSeconds * 1000);
    if (!Number.isFinite(rawStartMs) || !Number.isFinite(rawEndMs)) {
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
      } else {
        keyed.set(eventId, {
          upstreamEventId,
          startMs,
          endMs,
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
      matched.lastChunkIndex = item.chunkIndex;
    } else {
      stitchedAnonymous.push({
        startMs: item.startMs,
        endMs: item.endMs,
        lastChunkIndex: item.chunkIndex,
        payloadKey: item.payloadKey,
        payload: item.payload,
      });
    }
  }

  const combined: {
    readonly startMs: number;
    readonly endMs: number;
    readonly output: TOutput;
  }[] = [];

  for (const [eventId, entry] of keyed.entries()) {
    combined.push({
      startMs: entry.startMs,
      endMs: entry.endMs,
      output: buildOutput({
        eventId,
        upstreamEventId: entry.upstreamEventId,
        startMs: entry.startMs,
        endMs: entry.endMs,
        payload: entry.payload,
      }),
    });
  }

  for (const [index, entry] of stitchedAnonymous.entries()) {
    combined.push({
      startMs: entry.startMs,
      endMs: entry.endMs,
      output: buildOutput({
        eventId: `${bucketId}:anon:${String(index)}`,
        upstreamEventId: null,
        startMs: entry.startMs,
        endMs: entry.endMs,
        payload: entry.payload,
      }),
    });
  }

  combined.sort(
    (a, b) =>
      a.startMs - b.startMs ||
      a.endMs - b.endMs ||
      compareLexicographically(a.output.eventId, b.output.eventId),
  );

  return combined.map((entry) => entry.output);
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

export function createActivityWatchAdapter(
  options: ActivityWatchAdapterOptions,
): ActivityWatchAdapter {
  const normalizedBaseUrl = assertLoopbackActivityWatchUrl(options.activityWatchUrl);
  const baseUrl = new URL(normalizedBaseUrl);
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

  async function readBucketEventsInRange<TRaw>(params: {
    readonly watcher: "window" | "afk";
    readonly bucketId: string;
    readonly rangeStartMs: number;
    readonly rangeEndMs: number;
    readonly schema: z.ZodType<TRaw[]>;
    readonly signal?: AbortSignal;
  }): Promise<ChunkReadResult<TRaw> & { readonly internalBoundaries: ReadonlySet<number> }> {
    const queue = buildInitialChunks(
      params.rangeStartMs,
      params.rangeEndMs,
      adapterConfig.chunkDurationMs,
    );
    const fragments: { readonly chunkIndex: number; readonly raw: TRaw }[] = [];
    const incompleteRanges: NumericIncompleteRange[] = [];
    const internalBoundaries = new Set<number>();

    let requestsUsed = 0;
    let nextChunkIndex = 0;

    while (queue.length > 0) {
      const chunk = queue.shift();
      if (chunk === undefined) {
        break;
      }

      if (chunk.startMs > params.rangeStartMs) {
        internalBoundaries.add(chunk.startMs);
      }

      if (requestsUsed >= adapterConfig.maxRequestsPerBucket) {
        incompleteRanges.push({
          watcher: params.watcher,
          bucketId: params.bucketId,
          startMs: chunk.startMs,
          endMs: chunk.endMs,
          reason: "request-budget-exceeded",
        });
        continue;
      }

      requestsUsed += 1;
      const chunkIndex = nextChunkIndex;
      nextChunkIndex += 1;

      const url = buildBucketEventsUrl(
        params.bucketId,
        new Date(chunk.startMs).toISOString(),
        new Date(chunk.endMs).toISOString(),
        adapterConfig.maxEventsPerRequest,
      );
      const rawJson = await fetchJson(url, params.signal);
      const parsed = params.schema.safeParse(rawJson);
      if (!parsed.success) {
        throw new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          "ActivityWatch returned events that failed schema validation.",
        );
      }

      const rawEvents = parsed.data;
      if (rawEvents.length >= adapterConfig.maxEventsPerRequest) {
        const chunkWidth = chunk.endMs - chunk.startMs;
        const mid = chunk.startMs + Math.floor(chunkWidth / 2);
        const canBisect =
          chunkWidth > adapterConfig.minChunkDurationMs && mid > chunk.startMs && mid < chunk.endMs;

        if (canBisect && requestsUsed < adapterConfig.maxRequestsPerBucket) {
          internalBoundaries.add(mid);
          queue.unshift(
            { startMs: chunk.startMs, endMs: mid },
            { startMs: mid, endMs: chunk.endMs },
          );
          continue;
        }

        incompleteRanges.push({
          watcher: params.watcher,
          bucketId: params.bucketId,
          startMs: chunk.startMs,
          endMs: chunk.endMs,
          reason: canBisect ? "request-budget-exceeded" : "limit-saturated",
        });
      }

      for (const raw of rawEvents) {
        fragments.push({ chunkIndex, raw });
      }
    }

    return {
      fragments,
      incompleteRanges: coalesceIncompleteRanges(incompleteRanges),
      internalBoundaries,
    };
  }

  async function discoverDevices(signal?: AbortSignal): Promise<DevicesResponseV1> {
    const rawJson = await fetchJson(buildBucketsUrl(), signal);
    const parsed = awBucketsMapRawSchema.safeParse(rawJson);
    if (!parsed.success) {
      throw new ActivityWatchAdapterError(
        "activitywatch-invalid-response",
        502,
        "ActivityWatch returned buckets that failed schema validation.",
      );
    }

    const byHostname = new Map<
      string,
      { window?: AwBucketRaw; afk?: AwBucketRaw }
    >();

    for (const bucket of Object.values(parsed.data)) {
      if (bucket.type !== "currentwindow" && bucket.type !== "afkstatus") {
        continue;
      }

      if (!isSafeBucketId(bucket.id)) {
        throw new ActivityWatchAdapterError(
          "activitywatch-invalid-response",
          502,
          "ActivityWatch returned a bucket with an invalid identifier.",
        );
      }

      const current = byHostname.get(bucket.hostname) ?? {};
      if (bucket.type === "currentwindow") {
        current.window = selectPreferredBucket(
          current.window,
          bucket,
          STANDARD_WINDOW_CLIENT,
        );
      } else {
        current.afk = selectPreferredBucket(current.afk, bucket, STANDARD_AFK_CLIENT);
      }
      byHostname.set(bucket.hostname, current);
    }

    const devices: DiscoveredDeviceV1[] = [...byHostname.entries()]
      .sort(([leftHost], [rightHost]) => compareLexicographically(leftHost, rightHost))
      .map(([hostname, buckets]) => ({
        deviceId: hostname,
        hostname,
        windowBucketId: buckets.window?.id ?? null,
        afkBucketId: buckets.afk?.id ?? null,
        watchers: {
          window: buckets.window !== undefined ? "present" : "missing",
          afk: buckets.afk !== undefined ? "present" : "missing",
        },
      }));

    const hasWindowWatcher = devices.some(
      (device) => device.watchers.window === "present",
    );

    return parseDevicesResponseV1({
      contractVersion: CONTRACT_VERSION,
      reportingTimeZone: options.reportingTimeZone,
      status: hasWindowWatcher ? "ready" : "missing-watchers",
      devices,
    });
  }

  async function readDeviceActivity(
    query: { readonly deviceId: string; readonly start: string; readonly end: string },
    signal?: AbortSignal,
  ): Promise<ReadDeviceActivityResult> {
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

    const discovery = await discoverDevices(signal);
    const device = discovery.devices.find(
      (candidate) => candidate.deviceId === parsedQuery.data.deviceId,
    );
    if (device === undefined) {
      return { found: false };
    }

    let windowEvents: ActivityWindowEventV1[] = [];
    let idleEvents: ActivityIdleEventV1[] = [];
    const incompleteRanges: IncompleteRangeV1[] = [];

    if (device.windowBucketId !== null) {
      const windowBucketId = device.windowBucketId;
      const result = await readBucketEventsInRange<AwWindowEventRaw>({
        watcher: "window",
        bucketId: windowBucketId,
        rangeStartMs,
        rangeEndMs,
        schema: awWindowEventsArrayRawSchema,
        ...(signal !== undefined ? { signal } : {}),
      });
      incompleteRanges.push(...result.incompleteRanges);
      windowEvents = normalizeAndStitchEvents(
        result.fragments,
        rangeStartMs,
        rangeEndMs,
        result.internalBoundaries,
        windowBucketId,
        (raw) => ({
          rawId: raw.id,
          timestamp: raw.timestamp,
          durationSeconds: raw.duration,
          payloadKey: JSON.stringify([raw.data.app, raw.data.title]),
          payload: raw.data,
        }),
        ({ eventId, upstreamEventId, startMs, endMs, payload }) => ({
          eventId,
          upstreamEventId,
          bucketId: windowBucketId,
          deviceId: device.deviceId,
          app: payload.app,
          title: payload.title,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
        }),
      );
    }

    if (device.afkBucketId !== null) {
      const afkBucketId = device.afkBucketId;
      const result = await readBucketEventsInRange<AwAfkEventRaw>({
        watcher: "afk",
        bucketId: afkBucketId,
        rangeStartMs,
        rangeEndMs,
        schema: awAfkEventsArrayRawSchema,
        ...(signal !== undefined ? { signal } : {}),
      });
      incompleteRanges.push(...result.incompleteRanges);
      idleEvents = normalizeAndStitchEvents(
        result.fragments,
        rangeStartMs,
        rangeEndMs,
        result.internalBoundaries,
        afkBucketId,
        (raw) => ({
          rawId: raw.id,
          timestamp: raw.timestamp,
          durationSeconds: raw.duration,
          payloadKey: raw.data.status,
          payload: raw.data,
        }),
        ({ eventId, upstreamEventId, startMs, endMs, payload }) => ({
          eventId,
          upstreamEventId,
          bucketId: afkBucketId,
          deviceId: device.deviceId,
          status: payload.status,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
        }),
      );
    }

    const state =
      device.watchers.window === "missing"
        ? "missing-watcher"
        : windowEvents.length === 0 &&
            idleEvents.length === 0 &&
            incompleteRanges.length === 0
          ? "empty"
          : "ok";

    const response = parseDeviceActivityResponseV1({
      contractVersion: CONTRACT_VERSION,
      reportingTimeZone: options.reportingTimeZone,
      device,
      range: {
        start: new Date(rangeStartMs).toISOString(),
        end: new Date(rangeEndMs).toISOString(),
      },
      state,
      truncated: incompleteRanges.length > 0,
      incompleteRanges,
      windowEvents,
      idleEvents,
    });

    return { found: true, response };
  }

  return {
    discoverDevices,
    readDeviceActivity,
  };
}
