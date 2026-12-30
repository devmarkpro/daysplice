import {
  apiErrorResponseV1Schema,
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  DEVICES_ENDPOINT_PATH,
  deviceActivityQueryV1Schema,
  HEALTH_ENDPOINT_PATH,
  parseDeviceActivityResponseV1,
  parseDevicesResponseV1,
  parseHealthResponseV1,
  parseTimelineResponseV1,
  TIMELINE_ENDPOINT_PATH,
  timelineQueryV1Schema,
  type ApiErrorCodeV1,
  type DeviceActivityQueryV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
  type HealthResponseV1,
  type TimelineQueryV1,
  type TimelineResponseV1,
} from "../../contracts/index.ts";
import type { ClientTransport } from "./transport.ts";

export class DayspliceApiError extends Error {
  readonly status: number;
  readonly code?: ApiErrorCodeV1;

  constructor(message: string, status: number, code?: ApiErrorCodeV1) {
    super(message);
    this.name = "DayspliceApiError";
    this.status = status;
    if (code !== undefined) {
      this.code = code;
    }
  }
}

export interface DayspliceClient {
  getHealth(signal?: AbortSignal): Promise<HealthResponseV1>;
  getDevices(signal?: AbortSignal): Promise<DevicesResponseV1>;
  getDeviceActivity(
    query: DeviceActivityQueryV1,
    signal?: AbortSignal,
  ): Promise<DeviceActivityResponseV1>;
  getTimeline(query: TimelineQueryV1, signal?: AbortSignal): Promise<TimelineResponseV1>;
}

function toApiError(body: unknown, status: number, fallbackMessage: string): DayspliceApiError {
  const parsed = apiErrorResponseV1Schema.safeParse(body);
  if (parsed.success) {
    return new DayspliceApiError(parsed.data.message, status, parsed.data.code);
  }
  return new DayspliceApiError(fallbackMessage, status);
}

export function createDayspliceClient(transport: ClientTransport): DayspliceClient {
  return {
    async getHealth(signal?: AbortSignal): Promise<HealthResponseV1> {
      const response = await transport.request({
        method: "GET",
        path: HEALTH_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
      });

      if (response.status < 200 || response.status >= 300) {
        throw toApiError(
          response.body,
          response.status,
          `Health check failed with status ${String(response.status)}.`,
        );
      }

      try {
        return parseHealthResponseV1(response.body);
      } catch {
        throw new DayspliceApiError(
          "The local Daysplice service returned an unexpected health response.",
          response.status,
        );
      }
    },

    async getDevices(signal?: AbortSignal): Promise<DevicesResponseV1> {
      const response = await transport.request({
        method: "GET",
        path: DEVICES_ENDPOINT_PATH,
        ...(signal !== undefined ? { signal } : {}),
      });

      if (response.status < 200 || response.status >= 300) {
        throw toApiError(
          response.body,
          response.status,
          `Device discovery failed with status ${String(response.status)}.`,
        );
      }

      try {
        return parseDevicesResponseV1(response.body);
      } catch {
        throw new DayspliceApiError(
          "The local Daysplice service returned an unexpected devices response.",
          response.status,
        );
      }
    },

    async getDeviceActivity(
      query: DeviceActivityQueryV1,
      signal?: AbortSignal,
    ): Promise<DeviceActivityResponseV1> {
      const parsedQuery = deviceActivityQueryV1Schema.safeParse(query);
      if (!parsedQuery.success) {
        throw new DayspliceApiError(
          "Invalid activity query parameters.",
          400,
          "invalid-request",
        );
      }

      const params = new URLSearchParams({
        deviceId: parsedQuery.data.deviceId,
        start: parsedQuery.data.start,
        end: parsedQuery.data.end,
      });

      const response = await transport.request({
        method: "GET",
        path: `${DEVICE_ACTIVITY_ENDPOINT_PATH}?${params.toString()}`,
        ...(signal !== undefined ? { signal } : {}),
      });

      if (response.status < 200 || response.status >= 300) {
        throw toApiError(
          response.body,
          response.status,
          `Activity read failed with status ${String(response.status)}.`,
        );
      }

      try {
        return parseDeviceActivityResponseV1(response.body);
      } catch {
        throw new DayspliceApiError(
          "The local Daysplice service returned an unexpected activity response.",
          response.status,
        );
      }
    },

    async getTimeline(
      query: TimelineQueryV1,
      signal?: AbortSignal,
    ): Promise<TimelineResponseV1> {
      const parsedQuery = timelineQueryV1Schema.safeParse(query);
      if (!parsedQuery.success) {
        throw new DayspliceApiError(
          "Invalid timeline query parameters.",
          400,
          "invalid-request",
        );
      }

      const params =
        parsedQuery.data.kind === "local-day"
          ? new URLSearchParams({
              deviceId: parsedQuery.data.deviceId,
              date: parsedQuery.data.localDate,
            })
          : new URLSearchParams({
              deviceId: parsedQuery.data.deviceId,
              start: parsedQuery.data.start,
              end: parsedQuery.data.end,
            });

      const response = await transport.request({
        method: "GET",
        path: `${TIMELINE_ENDPOINT_PATH}?${params.toString()}`,
        ...(signal !== undefined ? { signal } : {}),
      });

      if (response.status < 200 || response.status >= 300) {
        throw toApiError(
          response.body,
          response.status,
          `Timeline read failed with status ${String(response.status)}.`,
        );
      }

      try {
        return parseTimelineResponseV1(response.body);
      } catch {
        throw new DayspliceApiError(
          "The local Daysplice service returned an unexpected timeline response.",
          response.status,
        );
      }
    },
  };
}
