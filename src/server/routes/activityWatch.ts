import type { FastifyInstance, FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  DEVICES_ENDPOINT_PATH,
  deviceActivityQueryV1Schema,
  parseApiErrorResponseV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
} from "../../contracts/index.ts";
import {
  ActivityWatchAdapterError,
  type ActivityWatchAdapter,
} from "../activitywatch/index.ts";
import { createResponseAbortSignal, sendAdapterError } from "./routeHelpers.ts";

export interface ActivityWatchRouteOptions {
  readonly activityWatchAdapter: ActivityWatchAdapter;
}

export function registerActivityWatchRoutes(
  app: FastifyInstance,
  options: ActivityWatchRouteOptions,
): void {
  app.get(
    DEVICES_ENDPOINT_PATH,
    async (_request, reply): Promise<DevicesResponseV1 | FastifyReply> => {
      const { signal, cleanup } = createResponseAbortSignal(reply);
      try {
        return await options.activityWatchAdapter.discoverDevices(signal);
      } catch (error: unknown) {
        if (error instanceof ActivityWatchAdapterError) {
          return sendAdapterError(reply, error);
        }
        throw error;
      } finally {
        cleanup();
      }
    },
  );

  app.get(
    DEVICE_ACTIVITY_ENDPOINT_PATH,
    async (request, reply): Promise<DeviceActivityResponseV1 | FastifyReply> => {
      const parsedQuery = deviceActivityQueryV1Schema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "invalid-request",
            message: "Invalid activity query parameters.",
          }),
        );
      }

      const { signal, cleanup } = createResponseAbortSignal(reply);
      try {
        const result = await options.activityWatchAdapter.readDeviceActivity(
          parsedQuery.data,
          signal,
        );
        if (!result.found) {
          return reply.code(404).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "device-not-found",
              message: "The requested device was not found in ActivityWatch.",
            }),
          );
        }
        return result.response;
      } catch (error: unknown) {
        if (error instanceof ActivityWatchAdapterError) {
          return sendAdapterError(reply, error);
        }
        throw error;
      } finally {
        cleanup();
      }
    },
  );
}
