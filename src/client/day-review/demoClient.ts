import denseWeekRaw from "../../../fixtures/synthetic/dense-week.v1.json";
import {
  CONTRACT_VERSION,
  parseDevicesResponseV1,
  parseHealthResponseV1,
  parseSyntheticActivityDatasetV1,
  parseTimelineResponseV1,
  type ActivityReadStateV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
  type DiscoveredDeviceV1,
  type HealthResponseV1,
  type TimelineQueryV1,
  type TimelineResponseV1,
} from "../../contracts/index.ts";
import {
  reconstructObservedTimeline,
  type ObservedIdleEventInput,
  type ObservedTimelineQuery,
  type ObservedWindowEventInput,
} from "../../domain/index.ts";
import { DayspliceApiError, type DayspliceClient } from "../api/index.ts";

const parsedDemoDataset = parseSyntheticActivityDatasetV1(denseWeekRaw);

export const DEMO_DEFAULT_DATE = parsedDemoDataset.dateRange.startDate;
export const DEMO_DATE_RANGE = parsedDemoDataset.dateRange;
export const DEMO_REPORTING_TIME_ZONE = parsedDemoDataset.reportingTimeZone;

export const DEMO_DEVICE_DISPLAY_NAMES: Readonly<Record<string, string>> = Object.fromEntries(
  parsedDemoDataset.devices.map((device) => [device.deviceId, device.displayName]),
);

function compareLexicographically(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

function buildDemoDiscoveredDevices(): DiscoveredDeviceV1[] {
  return [...parsedDemoDataset.devices]
    .sort((left, right) => compareLexicographically(left.deviceId, right.deviceId))
    .map((device) => ({
      deviceId: device.deviceId,
      hostname: device.hostname,
      windowBucketId: device.windowBucketId,
      afkBucketId: device.afkBucketId,
      watchers: {
        window: device.windowBucketId !== null ? "present" : "missing",
        afk: device.afkBucketId !== null ? "present" : "missing",
      },
    }));
}

function buildDemoEvidenceForDevice(device: DiscoveredDeviceV1): {
  readonly windowEvents: ObservedWindowEventInput[];
  readonly idleEvents: ObservedIdleEventInput[];
} {
  const windowEvents: ObservedWindowEventInput[] = [];
  if (device.windowBucketId !== null) {
    const rawWindows = parsedDemoDataset.windowEventsByBucket[device.windowBucketId] ?? [];
    for (const raw of rawWindows) {
      const startMs = Date.parse(raw.timestamp);
      const endMs = Math.round(startMs + raw.durationSeconds * 1000);
      if (endMs > startMs) {
        windowEvents.push({
          eventId: `${device.windowBucketId}:${String(raw.id)}`,
          bucketId: device.windowBucketId,
          deviceId: device.deviceId,
          app: raw.data.app,
          title: raw.data.title,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
        });
      }
    }
  }

  const idleEvents: ObservedIdleEventInput[] = [];
  if (device.afkBucketId !== null) {
    const rawIdles = parsedDemoDataset.afkEventsByBucket[device.afkBucketId] ?? [];
    for (const raw of rawIdles) {
      const startMs = Date.parse(raw.timestamp);
      const endMs = Math.round(startMs + raw.durationSeconds * 1000);
      if (endMs > startMs) {
        idleEvents.push({
          eventId: `${device.afkBucketId}:${String(raw.id)}`,
          bucketId: device.afkBucketId,
          deviceId: device.deviceId,
          status: raw.data.status,
          start: new Date(startMs).toISOString(),
          end: new Date(endMs).toISOString(),
        });
      }
    }
  }

  return { windowEvents, idleEvents };
}

function toDomainQuery(query: TimelineQueryV1): ObservedTimelineQuery {
  if (query.kind === "local-day") {
    return {
      kind: "local-day",
      deviceId: query.deviceId,
      reportingTimeZone: parsedDemoDataset.reportingTimeZone,
      localDate: query.localDate,
    };
  }
  return {
    kind: "half-open-range",
    deviceId: query.deviceId,
    reportingTimeZone: parsedDemoDataset.reportingTimeZone,
    start: query.start,
    end: query.end,
  };
}

/**
 * Pure local synthetic DayspliceClient powered by fixtures/synthetic/dense-week.v1.json
 * and the shared domain reconstruction engine. Never sends any network or ActivityWatch traffic.
 */
export function createDemoClient(): DayspliceClient {
  const discoveredDevices = buildDemoDiscoveredDevices();
  const deviceMap = new Map(discoveredDevices.map((device) => [device.deviceId, device]));
  const evidenceByDevice = new Map(
    discoveredDevices.map((device) => [device.deviceId, buildDemoEvidenceForDevice(device)]),
  );

  return {
    async getHealth(): Promise<HealthResponseV1> {
      return parseHealthResponseV1({
        contractVersion: CONTRACT_VERSION,
        service: "daysplice",
        status: "ok",
        appVersion: "demo",
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        activityWatchMode: "not-contacted",
        checkedAt: "2026-03-09T18:00:00.000Z",
      });
    },

    async getDevices(): Promise<DevicesResponseV1> {
      const hasWindow = discoveredDevices.some((device) => device.watchers.window === "present");
      return parseDevicesResponseV1({
        contractVersion: CONTRACT_VERSION,
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        status: hasWindow ? "ready" : "missing-watchers",
        devices: discoveredDevices,
      });
    },

    async getDeviceActivity(): Promise<DeviceActivityResponseV1> {
      throw new DayspliceApiError(
        "Raw activity reads are not supported in synthetic demo mode; use getTimeline.",
        400,
        "invalid-request",
      );
    },

    async getTimeline(query: TimelineQueryV1): Promise<TimelineResponseV1> {
      const device = deviceMap.get(query.deviceId);
      if (device === undefined) {
        throw new DayspliceApiError(
          "The requested demo device was not found.",
          404,
          "device-not-found",
        );
      }

      const evidence = evidenceByDevice.get(device.deviceId) ?? { windowEvents: [], idleEvents: [] };
      const reconstructed = reconstructObservedTimeline({
        query: toDomainQuery(query),
        windowEvents: evidence.windowEvents,
        idleEvents: evidence.idleEvents,
      });

      let state: ActivityReadStateV1 = "ok";
      if (device.watchers.window === "missing") {
        state = "missing-watcher";
      } else if (reconstructed.spans.length === 0) {
        state = "empty";
      }

      return parseTimelineResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: "observed",
        reportingTimeZone: parsedDemoDataset.reportingTimeZone,
        device,
        query:
          query.kind === "local-day"
            ? { kind: "local-day", localDate: query.localDate }
            : { kind: "half-open-range" },
        range: {
          start: reconstructed.rangeStart,
          end: reconstructed.rangeEnd,
          durationMs: reconstructed.rangeDurationMs,
        },
        state,
        truncated: false,
        incompleteRanges: [],
        spans: reconstructed.spans,
        totals: reconstructed.totals,
      });
    },
  };
}
