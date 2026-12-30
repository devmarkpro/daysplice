import { z } from "zod";
import { CONTRACT_VERSION } from "./version.ts";

export const DEVICES_ENDPOINT_PATH = "/api/v1/devices" as const;
export const DEVICE_ACTIVITY_ENDPOINT_PATH = "/api/v1/activity" as const;

function parseInstantMs(isoTimestamp: string): number {
  return Date.parse(isoTimestamp);
}

function validateHalfOpenPair(start: string, end: string, ctx: z.RefinementCtx): void {
  const startMs = parseInstantMs(start);
  const endMs = parseInstantMs(end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    ctx.addIssue({
      code: "custom",
      message: `Invalid half-open interval [${start}, ${end}): end must be strictly after start.`,
      path: ["end"],
    });
  }
}

export const apiErrorCodeV1Schema = z.enum([
  "invalid-request",
  "forbidden",
  "not-found",
  "method-not-allowed",
  "device-not-found",
  "activitywatch-unavailable",
  "activitywatch-auth-required",
  "activitywatch-invalid-response",
  "internal-error",
]);

export const apiErrorResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  code: apiErrorCodeV1Schema,
  message: z.string().min(1),
});

export const watcherStatusV1Schema = z.enum(["present", "missing"]);

export const discoveredDeviceV1Schema = z
  .object({
    deviceId: z.string().min(1).max(256),
    hostname: z.string().min(1).max(256),
    windowBucketId: z.string().min(1).nullable(),
    afkBucketId: z.string().min(1).nullable(),
    watchers: z.object({
      window: watcherStatusV1Schema,
      afk: watcherStatusV1Schema,
    }),
  })
  .superRefine((device, ctx) => {
    const windowExpected = device.windowBucketId !== null ? "present" : "missing";
    if (device.watchers.window !== windowExpected) {
      ctx.addIssue({
        code: "custom",
        message: "watchers.window must match whether windowBucketId is present.",
        path: ["watchers", "window"],
      });
    }

    const afkExpected = device.afkBucketId !== null ? "present" : "missing";
    if (device.watchers.afk !== afkExpected) {
      ctx.addIssue({
        code: "custom",
        message: "watchers.afk must match whether afkBucketId is present.",
        path: ["watchers", "afk"],
      });
    }

    if (device.windowBucketId === null && device.afkBucketId === null) {
      ctx.addIssue({
        code: "custom",
        message: "A discovered device must have at least one supported watcher bucket.",
        path: ["windowBucketId"],
      });
    }
  });

export const devicesResponseV1Schema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    reportingTimeZone: z.string().min(1),
    status: z.enum(["ready", "missing-watchers"]),
    devices: z.array(discoveredDeviceV1Schema),
  })
  .superRefine((response, ctx) => {
    for (let index = 1; index < response.devices.length; index += 1) {
      const prev = response.devices[index - 1];
      const curr = response.devices[index];
      if (prev !== undefined && curr !== undefined && prev.deviceId >= curr.deviceId) {
        ctx.addIssue({
          code: "custom",
          message: "devices must have unique deviceId values sorted lexicographically ascending.",
          path: ["devices", index, "deviceId"],
        });
        break;
      }
    }

    const hasWindowWatcher = response.devices.some(
      (device) => device.watchers.window === "present",
    );
    const expectedStatus = hasWindowWatcher ? "ready" : "missing-watchers";
    if (response.status !== expectedStatus) {
      ctx.addIssue({
        code: "custom",
        message: `status must be "${expectedStatus}" given discovered devices.`,
        path: ["status"],
      });
    }
  });

export const deviceActivityQueryV1Schema = z
  .object({
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
  })
  .superRefine((query, ctx) => {
    validateHalfOpenPair(query.start, query.end, ctx);
  });

export const activityWindowEventV1Schema = z
  .object({
    eventId: z.string().min(1),
    upstreamEventId: z.string().min(1).nullable(),
    bucketId: z.string().min(1),
    deviceId: z.string().min(1),
    app: z.string().min(1),
    title: z.string(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
  })
  .superRefine((event, ctx) => {
    validateHalfOpenPair(event.start, event.end, ctx);
  });

export const activityIdleEventV1Schema = z
  .object({
    eventId: z.string().min(1),
    upstreamEventId: z.string().min(1).nullable(),
    bucketId: z.string().min(1),
    deviceId: z.string().min(1),
    status: z.enum(["afk", "not-afk"]),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
  })
  .superRefine((event, ctx) => {
    validateHalfOpenPair(event.start, event.end, ctx);
  });

export const incompleteRangeReasonV1Schema = z.enum([
  "limit-saturated",
  "request-budget-exceeded",
]);

export const incompleteRangeV1Schema = z
  .object({
    watcher: z.enum(["window", "afk"]),
    bucketId: z.string().min(1),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    reason: incompleteRangeReasonV1Schema,
  })
  .superRefine((incomplete, ctx) => {
    validateHalfOpenPair(incomplete.start, incomplete.end, ctx);
  });

export const activityReadStateV1Schema = z.enum(["ok", "empty", "missing-watcher"]);

export const deviceActivityResponseV1Schema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    reportingTimeZone: z.string().min(1),
    device: discoveredDeviceV1Schema,
    range: z.object({
      start: z.iso.datetime(),
      end: z.iso.datetime(),
    }),
    state: activityReadStateV1Schema,
    truncated: z.boolean(),
    incompleteRanges: z.array(incompleteRangeV1Schema),
    windowEvents: z.array(activityWindowEventV1Schema),
    idleEvents: z.array(activityIdleEventV1Schema),
  })
  .superRefine((response, ctx) => {
    const rangeStartMs = parseInstantMs(response.range.start);
    const rangeEndMs = parseInstantMs(response.range.end);

    if (!Number.isFinite(rangeStartMs) || !Number.isFinite(rangeEndMs) || rangeEndMs <= rangeStartMs) {
      ctx.addIssue({
        code: "custom",
        message: "range.end must be strictly after range.start.",
        path: ["range", "end"],
      });
      return;
    }

    const expectedTruncated = response.incompleteRanges.length > 0;
    if (response.truncated !== expectedTruncated) {
      ctx.addIssue({
        code: "custom",
        message: "truncated must equal whether incompleteRanges is non-empty.",
        path: ["truncated"],
      });
    }

    for (const [index, event] of response.windowEvents.entries()) {
      if (event.deviceId !== response.device.deviceId) {
        ctx.addIssue({
          code: "custom",
          message: "windowEvents entry deviceId must match response.device.deviceId.",
          path: ["windowEvents", index, "deviceId"],
        });
      }
      const startMs = parseInstantMs(event.start);
      const endMs = parseInstantMs(event.end);
      if (startMs < rangeStartMs || endMs > rangeEndMs) {
        ctx.addIssue({
          code: "custom",
          message: "windowEvents entry must lie within [range.start, range.end).",
          path: ["windowEvents", index],
        });
      }
    }

    for (const [index, event] of response.idleEvents.entries()) {
      if (event.deviceId !== response.device.deviceId) {
        ctx.addIssue({
          code: "custom",
          message: "idleEvents entry deviceId must match response.device.deviceId.",
          path: ["idleEvents", index, "deviceId"],
        });
      }
      const startMs = parseInstantMs(event.start);
      const endMs = parseInstantMs(event.end);
      if (startMs < rangeStartMs || endMs > rangeEndMs) {
        ctx.addIssue({
          code: "custom",
          message: "idleEvents entry must lie within [range.start, range.end).",
          path: ["idleEvents", index],
        });
      }
    }

    if (response.state === "empty") {
      if (response.device.watchers.window !== "present") {
        ctx.addIssue({
          code: "custom",
          message: 'state "empty" requires an available window watcher.',
          path: ["state"],
        });
      }
      if (
        response.windowEvents.length > 0 ||
        response.idleEvents.length > 0 ||
        response.incompleteRanges.length > 0
      ) {
        ctx.addIssue({
          code: "custom",
          message: 'state "empty" cannot include events or incompleteRanges.',
          path: ["state"],
        });
      }
    }

    if (response.state === "missing-watcher") {
      if (response.device.watchers.window !== "missing") {
        ctx.addIssue({
          code: "custom",
          message: 'state "missing-watcher" requires watchers.window to be "missing".',
          path: ["state"],
        });
      }
      if (response.windowEvents.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: 'state "missing-watcher" cannot include windowEvents.',
          path: ["windowEvents"],
        });
      }
    }
  });

export type ApiErrorCodeV1 = z.infer<typeof apiErrorCodeV1Schema>;
export type ApiErrorResponseV1 = z.infer<typeof apiErrorResponseV1Schema>;
export type WatcherStatusV1 = z.infer<typeof watcherStatusV1Schema>;
export type DiscoveredDeviceV1 = z.infer<typeof discoveredDeviceV1Schema>;
export type DevicesResponseV1 = z.infer<typeof devicesResponseV1Schema>;
export type DeviceActivityQueryV1 = z.infer<typeof deviceActivityQueryV1Schema>;
export type ActivityWindowEventV1 = z.infer<typeof activityWindowEventV1Schema>;
export type ActivityIdleEventV1 = z.infer<typeof activityIdleEventV1Schema>;
export type IncompleteRangeReasonV1 = z.infer<typeof incompleteRangeReasonV1Schema>;
export type IncompleteRangeV1 = z.infer<typeof incompleteRangeV1Schema>;
export type ActivityReadStateV1 = z.infer<typeof activityReadStateV1Schema>;
export type DeviceActivityResponseV1 = z.infer<typeof deviceActivityResponseV1Schema>;

export function parseApiErrorResponseV1(input: unknown): ApiErrorResponseV1 {
  return apiErrorResponseV1Schema.parse(input);
}

export function parseDevicesResponseV1(input: unknown): DevicesResponseV1 {
  return devicesResponseV1Schema.parse(input);
}

export function parseDeviceActivityQueryV1(input: unknown): DeviceActivityQueryV1 {
  return deviceActivityQueryV1Schema.parse(input);
}

export function parseDeviceActivityResponseV1(input: unknown): DeviceActivityResponseV1 {
  return deviceActivityResponseV1Schema.parse(input);
}
