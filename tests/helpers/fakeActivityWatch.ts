import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { parseSyntheticActivityDatasetV1 } from "../../src/contracts/index.ts";

export interface FakeAwRawBucket {
  readonly id: string;
  readonly type: string;
  readonly client: string;
  readonly hostname: string;
  readonly created?: string;
}

export function createStandardWebBuckets(hostname = "work-mac"): Record<string, FakeAwRawBucket> {
  return {
    [`aw-watcher-window_${hostname}`]: {
      id: `aw-watcher-window_${hostname}`,
      type: "currentwindow",
      client: "aw-watcher-window",
      hostname,
    },
    [`aw-watcher-afk_${hostname}`]: {
      id: `aw-watcher-afk_${hostname}`,
      type: "afkstatus",
      client: "aw-watcher-afk",
      hostname,
    },
    [`aw-watcher-web-chrome_${hostname}`]: {
      id: `aw-watcher-web-chrome_${hostname}`,
      type: "web.tab.current",
      client: "aw-watcher-web-chrome",
      hostname,
    },
  };
}

export interface FakeAwRawEvent {
  readonly id?: number | string | null;
  readonly timestamp: string;
  readonly duration: number;
  readonly data: Record<string, unknown>;
}

export interface RecordedAwRequest {
  readonly method: string;
  readonly url: string;
  readonly pathname: string;
  readonly searchParams: Readonly<Record<string, string>>;
  readonly authorization: string | undefined;
}

export interface FakeAwBehavior {
  buckets?: Record<string, FakeAwRawBucket>;
  eventsByBucket?: Record<string, FakeAwRawEvent[]>;
  bucketsPath?: string;
  eventsPathPrefix?: string;
  requiredApiKey?: string | undefined;
  authFailureStatus?: 401 | 403;
  bucketsStatusOverride?: number | undefined;
  eventsStatusOverride?: number | undefined;
  bucketStatusOverrides?: Record<string, number> | undefined;
  invalidSchemaBuckets?: Record<string, boolean> | undefined;
  redirectTo?: string | undefined;
  malformedJson?: boolean;
  invalidSchema?: "buckets" | "events" | undefined;
  delayMs?: number;
  clipEventsToQueryRange?: boolean;
  maxServerLimit?: number | undefined;
}

export interface FakeActivityWatchServer {
  readonly url: string;
  readonly port: number;
  readonly requests: RecordedAwRequest[];
  readonly behavior: FakeAwBehavior;
  close(): Promise<void>;
}

export function loadDenseWeekFakeAwData(): {
  readonly buckets: Record<string, FakeAwRawBucket>;
  readonly eventsByBucket: Record<string, FakeAwRawEvent[]>;
} {
  const fixturePath = path.resolve(process.cwd(), "fixtures/synthetic/dense-week.v1.json");
  const dataset = parseSyntheticActivityDatasetV1(
    JSON.parse(fs.readFileSync(fixturePath, "utf8")),
  );

  const buckets: Record<string, FakeAwRawBucket> = {};
  for (const bucket of dataset.buckets) {
    buckets[bucket.id] = {
      id: bucket.id,
      type: bucket.type,
      client: bucket.client,
      hostname: bucket.hostname,
      created: bucket.created,
    };
  }

  const eventsByBucket: Record<string, FakeAwRawEvent[]> = {};
  for (const [bucketId, events] of Object.entries(dataset.windowEventsByBucket)) {
    eventsByBucket[bucketId] = events.map((event) => ({
      id: event.id,
      timestamp: event.timestamp,
      duration: event.durationSeconds,
      data: { app: event.data.app, title: event.data.title },
    }));
  }
  for (const [bucketId, events] of Object.entries(dataset.afkEventsByBucket)) {
    eventsByBucket[bucketId] = events.map((event) => ({
      id: event.id,
      timestamp: event.timestamp,
      duration: event.durationSeconds,
      data: { status: event.data.status },
    }));
  }

  return { buckets, eventsByBucket };
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function startFakeActivityWatch(
  initialBehavior: FakeAwBehavior = {},
): Promise<FakeActivityWatchServer> {
  const defaults = loadDenseWeekFakeAwData();
  const behavior: FakeAwBehavior = {
    buckets: defaults.buckets,
    eventsByBucket: defaults.eventsByBucket,
    bucketsPath: "/api/0/buckets/",
    eventsPathPrefix: "/api/0/buckets/",
    authFailureStatus: 401,
    delayMs: 0,
    malformedJson: false,
    clipEventsToQueryRange: false,
    ...initialBehavior,
  };
  const requests: RecordedAwRequest[] = [];

  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? "/";
    const parsedUrl = new URL(rawUrl, "http://127.0.0.1");
    const searchParams: Record<string, string> = {};
    for (const [key, value] of parsedUrl.searchParams.entries()) {
      searchParams[key] = value;
    }

    requests.push({
      method: req.method ?? "GET",
      url: rawUrl,
      pathname: parsedUrl.pathname,
      searchParams,
      authorization:
        typeof req.headers.authorization === "string"
          ? req.headers.authorization
          : undefined,
    });

    const handle = (): void => {
      if (behavior.redirectTo !== undefined) {
        res.writeHead(302, { Location: behavior.redirectTo });
        res.end();
        return;
      }

      if (behavior.requiredApiKey !== undefined) {
        const expected = `Bearer ${behavior.requiredApiKey}`;
        if (req.headers.authorization !== expected) {
          sendJson(res, behavior.authFailureStatus ?? 401, {
            message: "Authentication required",
            receivedAuth: req.headers.authorization ?? null,
          });
          return;
        }
      }

      const bucketsPath = behavior.bucketsPath ?? "/api/0/buckets/";
      if (parsedUrl.pathname === bucketsPath) {
        if (behavior.bucketsStatusOverride !== undefined) {
          sendJson(res, behavior.bucketsStatusOverride, {
            message: "Synthetic buckets error",
          });
          return;
        }
        if (behavior.malformedJson) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end("{not-valid-json");
          return;
        }
        if (behavior.invalidSchema === "buckets") {
          sendJson(res, 200, { bad: { id: "mismatched" } });
          return;
        }
        sendJson(res, 200, behavior.buckets ?? {});
        return;
      }

      const prefix = behavior.eventsPathPrefix ?? "/api/0/buckets/";
      if (parsedUrl.pathname.startsWith(prefix) && parsedUrl.pathname.endsWith("/events")) {
        const encodedBucketId = parsedUrl.pathname.slice(
          prefix.length,
          parsedUrl.pathname.length - "/events".length,
        );
        const bucketId = decodeURIComponent(encodedBucketId);

        const perBucketStatus = behavior.bucketStatusOverrides?.[bucketId];
        if (perBucketStatus !== undefined) {
          sendJson(res, perBucketStatus, {
            message: `Synthetic bucket ${bucketId} error`,
          });
          return;
        }
        if (behavior.eventsStatusOverride !== undefined) {
          sendJson(res, behavior.eventsStatusOverride, {
            message: "Synthetic events error",
          });
          return;
        }
        if (behavior.malformedJson) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end("[{broken");
          return;
        }
        if (behavior.invalidSchema === "events" || behavior.invalidSchemaBuckets?.[bucketId]) {
          sendJson(res, 200, [{ timestamp: "not-a-date", duration: -5, data: {} }]);
          return;
        }

        const rawEvents = behavior.eventsByBucket?.[bucketId] ?? [];
        const startParam = parsedUrl.searchParams.get("start");
        const endParam = parsedUrl.searchParams.get("end");
        const limitParam = parsedUrl.searchParams.get("limit");

        const queryStartMs = startParam !== null ? Date.parse(startParam) : Number.NEGATIVE_INFINITY;
        const queryEndMs = endParam !== null ? Date.parse(endParam) : Number.POSITIVE_INFINITY;
        const requestedLimit = limitParam !== null ? Number(limitParam) : Number.POSITIVE_INFINITY;
        const effectiveLimit =
          behavior.maxServerLimit !== undefined
            ? Math.min(requestedLimit, behavior.maxServerLimit)
            : requestedLimit;

        let filtered = rawEvents
          .filter((event) => {
            const eventStartMs = Date.parse(event.timestamp);
            const eventEndMs = eventStartMs + event.duration * 1000;
            return eventStartMs < queryEndMs && eventEndMs > queryStartMs;
          })
          .map((event) => {
            if (!behavior.clipEventsToQueryRange) {
              return event;
            }
            const eventStartMs = Date.parse(event.timestamp);
            const eventEndMs = eventStartMs + event.duration * 1000;
            const clippedStartMs = Math.max(eventStartMs, queryStartMs);
            const clippedEndMs = Math.min(eventEndMs, queryEndMs);
            return {
              ...event,
              timestamp: new Date(clippedStartMs).toISOString(),
              duration: (clippedEndMs - clippedStartMs) / 1000,
            };
          });

        if (Number.isFinite(effectiveLimit) && effectiveLimit >= 0) {
          filtered = filtered.slice(0, effectiveLimit);
        }

        sendJson(res, 200, filtered);
        return;
      }

      sendJson(res, 404, { message: "Not found" });
    };

    const delayMs = behavior.delayMs ?? 0;
    if (delayMs > 0) {
      const timer = setTimeout(handle, delayMs);
      res.once("close", () => clearTimeout(timer));
    } else {
      handle();
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const info = server.address() as AddressInfo;
  let closePromise: Promise<void> | undefined;
  return {
    url: `http://127.0.0.1:${String(info.port)}`,
    port: info.port,
    requests,
    behavior,
    close: () => {
      closePromise ??= new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      return closePromise;
    },
  };
}
