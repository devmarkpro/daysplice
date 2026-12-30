import type { FastifyInstance, FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  parseApiErrorResponseV1,
  parseTimelineResponseV1,
  TIMELINE_ENDPOINT_PATH,
  timelineHttpQueryV1Schema,
  type TimelineQueryV1,
  type TimelineResponseQueryV1,
  type TimelineResponseV1,
} from "../../contracts/index.ts";
import {
  reconstructObservedTimeline,
  resolveObservedTimelineRange,
  type ObservedTimelineQuery,
} from "../../domain/index.ts";
import {
  ActivityWatchAdapterError,
  type ActivityWatchAdapter,
} from "../activitywatch/index.ts";
import { createResponseAbortSignal, sendAdapterError } from "./routeHelpers.ts";

export interface TimelineRouteOptions {
  readonly reportingTimeZone: string;
  readonly activityWatchAdapter: ActivityWatchAdapter;
}

function toDomainTimelineQuery(
  query: TimelineQueryV1,
  reportingTimeZone: string,
): ObservedTimelineQuery {
  if (query.kind === "local-day") {
    return {
      kind: "local-day",
      deviceId: query.deviceId,
      reportingTimeZone,
      localDate: query.localDate,
    };
  }
  return {
    kind: "half-open-range",
    deviceId: query.deviceId,
    reportingTimeZone,
    start: query.start,
    end: query.end,
  };
}

function toResponseQuery(query: TimelineQueryV1): TimelineResponseQueryV1 {
  if (query.kind === "local-day") {
    return {
      kind: "local-day",
      localDate: query.localDate,
    };
  }
  return {
    kind: "half-open-range",
  };
}

export function registerTimelineRoutes(
  app: FastifyInstance,
  options: TimelineRouteOptions,
): void {
  app.get(
    TIMELINE_ENDPOINT_PATH,
    async (request, reply): Promise<TimelineResponseV1 | FastifyReply> => {
      const parsedQuery = timelineHttpQueryV1Schema.safeParse(request.query);
      if (!parsedQuery.success) {
        return reply.code(400).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "invalid-request",
            message: "Invalid timeline query parameters.",
          }),
        );
      }

      const domainQuery = toDomainTimelineQuery(parsedQuery.data, options.reportingTimeZone);
      let resolvedRange;
      try {
        resolvedRange = resolveObservedTimelineRange(domainQuery);
      } catch {
        return reply.code(400).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "invalid-request",
            message: "Invalid timeline date or range parameters.",
          }),
        );
      }

      const { signal, cleanup } = createResponseAbortSignal(reply);
      try {
        const result = await options.activityWatchAdapter.readDeviceEvidence(
          {
            deviceId: parsedQuery.data.deviceId,
            start: resolvedRange.rangeStart,
            end: resolvedRange.rangeEnd,
          },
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

        const uncertainIdleRanges = result.evidence.incompleteRanges
          .filter((entry) => entry.watcher === "afk")
          .map((entry) => ({ start: entry.start, end: entry.end }));

        const reconstructed = reconstructObservedTimeline({
          query: domainQuery,
          windowEvents: result.evidence.windowEvents,
          idleEvents: result.evidence.idleEvents,
          uncertainIdleRanges,
        });

        return parseTimelineResponseV1({
          contractVersion: CONTRACT_VERSION,
          basis: "observed",
          reportingTimeZone: options.reportingTimeZone,
          device: result.evidence.device,
          query: toResponseQuery(parsedQuery.data),
          range: {
            start: reconstructed.rangeStart,
            end: reconstructed.rangeEnd,
            durationMs: reconstructed.rangeDurationMs,
          },
          state: result.evidence.state,
          truncated: result.evidence.truncated,
          incompleteRanges: result.evidence.incompleteRanges,
          spans: reconstructed.spans,
          totals: reconstructed.totals,
        });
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
