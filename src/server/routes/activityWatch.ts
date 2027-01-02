import type { FastifyInstance, FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  WATCHER_EVIDENCE_PATH,
  watcherEvidenceQuerySchema,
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
import type { UiSessionManager } from "../auth/index.ts";
import { createResponseAbortSignal, sendAdapterError, sendInvalidRequest } from "./routeHelpers.ts";

export interface ActivityWatchRouteOptions {
  readonly uiSessions: UiSessionManager;
  readonly activityWatchAdapter: ActivityWatchAdapter;
}

export function registerActivityWatchRoutes(
  app: FastifyInstance,
  options: ActivityWatchRouteOptions,
): void {
  app.get(WATCHER_EVIDENCE_PATH, async (request, reply) => {
    if (request.headers.authorization !== undefined || !options.uiSessions.getSessionFromRequest(request)) {
      const bearer = request.headers.authorization !== undefined;
      return reply.code(bearer ? 403 : 401).send(parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION, code: bearer ? "forbidden" : "unauthorized",
        message: "Watcher details require a UI session without bearer credentials.",
      }));
    }
    const query = watcherEvidenceQuerySchema.safeParse(request.query);
    if (!query.success) return sendInvalidRequest(reply, "Invalid watcher evidence interval.");
    const { signal, cleanup } = createResponseAbortSignal(reply);
    try {
      const adapter = options.activityWatchAdapter;
      if (!adapter.readWatcherEvidence) {
        throw new ActivityWatchAdapterError("activitywatch-unavailable", 503, "Watcher details are unavailable.");
      }
      const details = await adapter.readWatcherEvidence(query.data, signal);
      if (details !== null) return details;
      return reply.code(404).send(parseApiErrorResponseV1({
        contractVersion: CONTRACT_VERSION, code: "device-not-found", message: "The requested device was not found.",
      }));
    } catch (error) {
      if (error instanceof ActivityWatchAdapterError) return sendAdapterError(reply, error);
      return sendAdapterError(reply, new ActivityWatchAdapterError(
        "activitywatch-unavailable", 503, "Could not inspect this interval. Try a shorter range.",
      ));
    } finally {
      cleanup();
    }
  });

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
