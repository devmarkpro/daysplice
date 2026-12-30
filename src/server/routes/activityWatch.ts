import type { FastifyInstance, FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  DEVICES_ENDPOINT_PATH,
  deviceActivityQueryV1Schema,
  parseApiErrorResponseV1,
  type ApiErrorResponseV1,
  type DeviceActivityResponseV1,
  type DevicesResponseV1,
} from "../../contracts/index.ts";
import {
  ActivityWatchAdapterError,
  type ActivityWatchAdapter,
} from "../activitywatch/index.ts";

export interface ActivityWatchRouteOptions {
  readonly activityWatchAdapter: ActivityWatchAdapter;
}

function createResponseAbortSignal(reply: FastifyReply): {
  readonly signal: AbortSignal;
  readonly cleanup: () => void;
} {
  const controller = new AbortController();
  const onClose = (): void => {
    if (!reply.raw.writableEnded) {
      controller.abort();
    }
  };
  reply.raw.once("close", onClose);
  return {
    signal: controller.signal,
    cleanup: () => {
      reply.raw.off("close", onClose);
    },
  };
}

function sendAdapterError(
  reply: FastifyReply,
  error: ActivityWatchAdapterError,
): FastifyReply {
  const payload: ApiErrorResponseV1 = parseApiErrorResponseV1({
    contractVersion: CONTRACT_VERSION,
    code: error.code,
    message: error.message,
  });
  return reply.code(error.httpStatus).send(payload);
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
