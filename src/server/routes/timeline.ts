import type { FastifyInstance, FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  parseTimelineResponseV1,
  TIMELINE_ENDPOINT_PATH,
  type TimelineResponseV1,
} from "../../contracts/index.ts";
import type { ActivityWatchAdapter } from "../activitywatch/index.ts";
import type { TimelineStorageRepository } from "../storage/index.ts";
import {
  getOptionalWebIncompleteRangesField,
  readObservedTimelineForRequest,
} from "./routeHelpers.ts";

export interface TimelineRouteOptions {
  readonly reportingTimeZone: string;
  readonly activityWatchAdapter: ActivityWatchAdapter;
  readonly getRepositoryForRead?: () => TimelineStorageRepository | null;
}

export function registerTimelineRoutes(
  app: FastifyInstance,
  options: TimelineRouteOptions,
): void {
  app.get(
    TIMELINE_ENDPOINT_PATH,
    async (request, reply): Promise<TimelineResponseV1 | FastifyReply> => {
      const read = await readObservedTimelineForRequest(request, reply, options);
      if (!read.ok) {
        return read.reply;
      }

      return parseTimelineResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: "observed",
        reportingTimeZone: options.reportingTimeZone,
        device: read.evidence.device,
        query: read.responseQuery,
        range: {
          start: read.observed.rangeStart,
          end: read.observed.rangeEnd,
          durationMs: read.observed.rangeDurationMs,
        },
        state: read.evidence.state,
        truncated: read.evidence.truncated,
        incompleteRanges: read.evidence.incompleteRanges,
        ...getOptionalWebIncompleteRangesField(read.evidence),
        spans: read.observed.spans,
        totals: read.observed.totals,
      });
    },
  );
}
