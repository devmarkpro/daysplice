import { z } from "zod";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const DEVICES_ENDPOINT_PATH = "/api/v1/devices" as const;
export const DEVICE_ACTIVITY_ENDPOINT_PATH = "/api/v1/activity" as const;

function parseInstantMs(isoTimestamp: string): number {
  return Date.parse(isoTimestamp);
}

export const apiErrorCodeV1Schema = z.enum([
  "invalid-request",
  "unauthorized",
  "forbidden",
  "insufficient-scope",
  "not-found",
  "method-not-allowed",
  "entry-conflict",
  "revision-conflict",
  "duplicate-proposal",
  "proposal-expired",
  "proposal-already-resolved",
  "proposal-queue-full",
  "packet-changed",
  "suggestion-stale",
  "packet-expired",
  "device-not-found",
  "response-too-large",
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

export const browserFamilyV1Schema = z.enum([
  "chrome",
  "chromium",
  "firefox",
  "brave",
  "edge",
  "safari",
  "arc",
  "vivaldi",
  "opera",
  "zen",
  "orion",
  "generic",
]);

const CONTRACT_PORT_REGEX = /^[1-9]\d{0,4}$/;
const CONTRACT_HEX_GROUP_REGEX = /^[0-9a-f]{1,4}$/;
const CONTRACT_IPV4_OCTET_REGEX = /^(?:0|[1-9]\d{0,2})$/;

function isValidContractIpv6(literal: string): boolean {
  if (literal.length < 2 || literal.length > 45 || !literal.includes(":")) {
    return false;
  }
  const halves = literal.split("::");
  if (halves.length > 2) {
    return false;
  }
  const parseSide = (side: string, allowIpv4: boolean): number | null => {
    if (side.length === 0) {
      return 0;
    }
    const parts = side.split(":");
    let groups = 0;
    for (let idx = 0; idx < parts.length; idx += 1) {
      const part = parts[idx] ?? "";
      if (idx === parts.length - 1 && allowIpv4 && part.includes(".")) {
        const octets = part.split(".");
        if (
          octets.length !== 4 ||
          !octets.every((o) => CONTRACT_IPV4_OCTET_REGEX.test(o) && Number(o) <= 255)
        ) {
          return null;
        }
        groups += 2;
      } else if (CONTRACT_HEX_GROUP_REGEX.test(part)) {
        groups += 1;
      } else {
        return null;
      }
    }
    return groups;
  };

  if (halves.length === 2) {
    const left = parseSide(halves[0] ?? "", false);
    const right = parseSide(halves[1] ?? "", true);
    return left !== null && right !== null && left + right < 8;
  }
  return parseSide(literal, true) === 8;
}

function isValidContractHost(host: string): boolean {
  if (host.startsWith("[")) {
    return host.endsWith("]") && isValidContractIpv6(host.slice(1, -1));
  }
  if (host.length === 0 || host.length > 253 || host.startsWith(".") || host.endsWith(".")) {
    return false;
  }
  const labels = host.split(".");
  for (const label of labels) {
    if (label.length === 0 || label.startsWith("-") || label.endsWith("-")) {
      return false;
    }
    for (let index = 0; index < label.length; index += 1) {
      const code = label.charCodeAt(index);
      const allowedAscii =
        (code >= 0x30 && code <= 0x39) ||
        (code >= 0x61 && code <= 0x7a) ||
        code === 0x2d ||
        code === 0x5f;
      if (!allowedAscii && code <= 0x7f) {
        return false;
      }
    }
  }
  return true;
}

function isMinimizedHttpUrl(value: string): boolean {
  if (!(value.startsWith("http://") || value.startsWith("https://"))) {
    return false;
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) {
      return false;
    }
  }
  if (value.includes("?") || value.includes("#")) {
    return false;
  }
  const afterScheme = value.slice(value.indexOf("://") + 3);
  const slashIdx = afterScheme.indexOf("/");
  const authority = slashIdx >= 0 ? afterScheme.slice(0, slashIdx) : afterScheme;
  if (authority.length === 0 || authority.includes("@") || authority.includes("\\")) {
    return false;
  }
  let hostPart = authority;
  let portPart: string | null = null;
  if (authority.startsWith("[")) {
    const closeIdx = authority.indexOf("]");
    if (closeIdx < 0) {
      return false;
    }
    hostPart = authority.slice(0, closeIdx + 1);
    const tail = authority.slice(closeIdx + 1);
    if (tail.length > 0) {
      if (!tail.startsWith(":")) {
        return false;
      }
      portPart = tail.slice(1);
    }
  } else {
    const colonIdx = authority.indexOf(":");
    if (colonIdx >= 0) {
      if (authority.indexOf(":", colonIdx + 1) >= 0) {
        return false;
      }
      hostPart = authority.slice(0, colonIdx);
      portPart = authority.slice(colonIdx + 1);
    }
  }
  if (portPart !== null && (!CONTRACT_PORT_REGEX.test(portPart) || Number(portPart) > 65535)) {
    return false;
  }
  return isValidContractHost(hostPart);
}

export const sanitizedWebUrlV1Schema = z
  .string()
  .min(8)
  .max(512)
  .refine(
    isMinimizedHttpUrl,
    "Expected a sanitized http(s) URL without credentials, query string, or fragment.",
  );

export const discoveredDeviceV1Schema = z
  .object({
    deviceId: z.string().min(1).max(256),
    hostname: z.string().min(1).max(256),
    windowBucketId: z.string().min(1).nullable(),
    afkBucketId: z.string().min(1).nullable(),
    webBucketIds: z.array(z.string().min(1)).optional(),
    watchers: z.object({
      window: watcherStatusV1Schema,
      afk: watcherStatusV1Schema,
      web: watcherStatusV1Schema.optional(),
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

    if (device.webBucketIds !== undefined) {
      for (let index = 1; index < device.webBucketIds.length; index += 1) {
        const prev = device.webBucketIds[index - 1];
        const curr = device.webBucketIds[index];
        if (prev !== undefined && curr !== undefined && prev >= curr) {
          ctx.addIssue({
            code: "custom",
            message: "webBucketIds must be unique and sorted lexicographically ascending.",
            path: ["webBucketIds", index],
          });
          break;
        }
      }
      const webExpected = device.webBucketIds.length > 0 ? "present" : "missing";
      if (device.watchers.web !== undefined && device.watchers.web !== webExpected) {
        ctx.addIssue({
          code: "custom",
          message: "watchers.web must match whether webBucketIds is non-empty.",
          path: ["watchers", "web"],
        });
      } else if (device.watchers.web === undefined && device.webBucketIds.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: 'watchers.web must be "present" when webBucketIds is non-empty.',
          path: ["watchers", "web"],
        });
      }
    } else if (device.watchers.web === "present") {
      ctx.addIssue({
        code: "custom",
        message: 'watchers.web cannot be "present" when webBucketIds is omitted.',
        path: ["watchers", "web"],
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

export const activityWebEventV1Schema = z
  .object({
    eventId: z.string().min(1),
    upstreamEventId: z.string().min(1).nullable(),
    bucketId: z.string().min(1),
    deviceId: z.string().min(1),
    browserFamily: browserFamilyV1Schema,
    site: z.string().min(1).max(260).nullable(),
    url: sanitizedWebUrlV1Schema.nullable(),
    incognito: z.boolean(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
  })
  .superRefine((event, ctx) => {
    validateHalfOpenPair(event.start, event.end, ctx);
    if (event.incognito && (event.site !== null || event.url !== null)) {
      ctx.addIssue({
        code: "custom",
        message: "Incognito web events must not include site or URL values.",
        path: ["url"],
      });
    }
    if ((event.site === null) !== (event.url === null)) {
      ctx.addIssue({
        code: "custom",
        message: "site and url must either both be present or both be null.",
        path: ["site"],
      });
    }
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

export const incompleteWebRangeReasonV1Schema = z.enum([
  "limit-saturated",
  "request-budget-exceeded",
  "read-failed",
]);

export const incompleteWebRangeV1Schema = z
  .object({
    bucketId: z.string().min(1),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    reason: incompleteWebRangeReasonV1Schema,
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
    webIncompleteRanges: z.array(incompleteWebRangeV1Schema).optional(),
    windowEvents: z.array(activityWindowEventV1Schema),
    idleEvents: z.array(activityIdleEventV1Schema),
    webEvents: z.array(activityWebEventV1Schema).optional(),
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

    for (const [index, event] of (response.webEvents ?? []).entries()) {
      if (event.deviceId !== response.device.deviceId) {
        ctx.addIssue({
          code: "custom",
          message: "webEvents entry deviceId must match response.device.deviceId.",
          path: ["webEvents", index, "deviceId"],
        });
      }
      const startMs = parseInstantMs(event.start);
      const endMs = parseInstantMs(event.end);
      if (startMs < rangeStartMs || endMs > rangeEndMs) {
        ctx.addIssue({
          code: "custom",
          message: "webEvents entry must lie within [range.start, range.end).",
          path: ["webEvents", index],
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
        (response.webEvents !== undefined && response.webEvents.length > 0) ||
        response.incompleteRanges.length > 0 ||
        (response.webIncompleteRanges !== undefined && response.webIncompleteRanges.length > 0)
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
      if (response.webEvents !== undefined && response.webEvents.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: 'state "missing-watcher" cannot include webEvents.',
          path: ["webEvents"],
        });
      }
      if (response.webIncompleteRanges !== undefined && response.webIncompleteRanges.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: 'state "missing-watcher" cannot include webIncompleteRanges.',
          path: ["webIncompleteRanges"],
        });
      }
    }
  });

export type ApiErrorCodeV1 = z.infer<typeof apiErrorCodeV1Schema>;
export type ApiErrorResponseV1 = z.infer<typeof apiErrorResponseV1Schema>;
export type WatcherStatusV1 = z.infer<typeof watcherStatusV1Schema>;
export type BrowserFamilyV1 = z.infer<typeof browserFamilyV1Schema>;
export type DiscoveredDeviceV1 = z.infer<typeof discoveredDeviceV1Schema>;
export type DevicesResponseV1 = z.infer<typeof devicesResponseV1Schema>;
export type DeviceActivityQueryV1 = z.infer<typeof deviceActivityQueryV1Schema>;
export type ActivityWindowEventV1 = z.infer<typeof activityWindowEventV1Schema>;
export type ActivityIdleEventV1 = z.infer<typeof activityIdleEventV1Schema>;
export type ActivityWebEventV1 = z.infer<typeof activityWebEventV1Schema>;
export type IncompleteRangeReasonV1 = z.infer<typeof incompleteRangeReasonV1Schema>;
export type IncompleteRangeV1 = z.infer<typeof incompleteRangeV1Schema>;
export type IncompleteWebRangeReasonV1 = z.infer<typeof incompleteWebRangeReasonV1Schema>;
export type IncompleteWebRangeV1 = z.infer<typeof incompleteWebRangeV1Schema>;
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
