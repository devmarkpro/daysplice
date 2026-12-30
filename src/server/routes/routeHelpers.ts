import type { FastifyReply, FastifyRequest } from "fastify";
import {
  CONTRACT_VERSION,
  parseApiErrorResponseV1,
  timelineHttpQueryV1Schema,
  type ApiErrorResponseV1,
  type TimelineQueryV1,
  type TimelineResponseQueryV1,
} from "../../contracts/index.ts";
import {
  reconstructObservedTimeline,
  resolveObservedTimelineRange,
  type ObservedTimelineQuery,
  type ReconstructedObservedTimeline,
} from "../../domain/index.ts";
import {
  ActivityWatchAdapterError,
  type ActivityWatchAdapter,
  type DeviceActivityEvidence,
} from "../activitywatch/index.ts";

export function getOptionalWebIncompleteRangesField(
  evidence: DeviceActivityEvidence,
): { readonly webIncompleteRanges: NonNullable<DeviceActivityEvidence["webIncompleteRanges"]> } | Record<string, never> {
  return evidence.webIncompleteRanges !== undefined && evidence.webIncompleteRanges.length > 0
    ? { webIncompleteRanges: evidence.webIncompleteRanges }
    : {};
}

export function createResponseAbortSignal(reply: FastifyReply): {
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

export function sendAdapterError(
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

export function sendInvalidRequest(reply: FastifyReply, message: string): FastifyReply {
  return reply.code(400).send(
    parseApiErrorResponseV1({
      contractVersion: CONTRACT_VERSION,
      code: "invalid-request",
      message,
    }),
  );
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

function toResponseTimelineQuery(query: TimelineQueryV1): TimelineResponseQueryV1 {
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

export type ObservedTimelineReadResult =
  | { readonly ok: false; readonly reply: FastifyReply }
  | {
      readonly ok: true;
      readonly deviceId: string;
      readonly responseQuery: TimelineResponseQueryV1;
      readonly evidence: DeviceActivityEvidence;
      readonly observed: ReconstructedObservedTimeline;
    };

export async function readObservedTimelineForRequest(
  request: FastifyRequest,
  reply: FastifyReply,
  options: {
    readonly reportingTimeZone: string;
    readonly activityWatchAdapter: ActivityWatchAdapter;
  },
): Promise<ObservedTimelineReadResult> {
  const parsedQuery = timelineHttpQueryV1Schema.safeParse(request.query);
  if (!parsedQuery.success) {
    return {
      ok: false,
      reply: sendInvalidRequest(reply, "Invalid timeline query parameters."),
    };
  }

  const domainQuery = toDomainTimelineQuery(parsedQuery.data, options.reportingTimeZone);
  let resolvedRange;
  try {
    resolvedRange = resolveObservedTimelineRange(domainQuery);
  } catch {
    return {
      ok: false,
      reply: sendInvalidRequest(reply, "Invalid timeline date or range parameters."),
    };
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
      return {
        ok: false,
        reply: reply.code(404).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "device-not-found",
            message: "The requested device was not found in ActivityWatch.",
          }),
        ),
      };
    }

    const uncertainIdleRanges = result.evidence.incompleteRanges
      .filter((entry) => entry.watcher === "afk")
      .map((entry) => ({ start: entry.start, end: entry.end }));

    const observed = reconstructObservedTimeline({
      query: domainQuery,
      windowEvents: result.evidence.windowEvents,
      idleEvents: result.evidence.idleEvents,
      ...(result.evidence.webEvents !== undefined ? { webEvents: result.evidence.webEvents } : {}),
      uncertainIdleRanges,
    });

    return {
      ok: true,
      deviceId: parsedQuery.data.deviceId,
      responseQuery: toResponseTimelineQuery(parsedQuery.data),
      evidence: result.evidence,
      observed,
    };
  } catch (error: unknown) {
    if (error instanceof ActivityWatchAdapterError) {
      return { ok: false, reply: sendAdapterError(reply, error) };
    }
    throw error;
  } finally {
    cleanup();
  }
}
