import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import {
  CONTRACT_VERSION,
  parseReportSummaryResponseV1,
  reportBasisV1Schema,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  timelineHttpQueryV1Schema,
  type ReportSummaryResponseV1,
} from "../../contracts/index.ts";
import { MAX_REPORT_RANGE_MS } from "../../domain/index.ts";
import type { ActivityWatchAdapter } from "../activitywatch/index.ts";
import type { TimelineStorageRepository } from "../storage/index.ts";
import {
  getOptionalWebIncompleteRangesField,
  readReportSummaryForQuery,
  sendInvalidRequest,
} from "./routeHelpers.ts";

export interface ReportRouteOptions {
  readonly reportingTimeZone: string;
  readonly activityWatchAdapter: ActivityWatchAdapter;
  readonly getRepositoryForRead: () => TimelineStorageRepository | null;
}

const reportFilterQuerySchema = z.strictObject({
  basis: reportBasisV1Schema.optional(),
  projectId: z.string().min(1).max(128).optional(),
  categoryId: z.string().min(1).max(128).optional(),
});

export function registerReportRoutes(
  app: FastifyInstance,
  options: ReportRouteOptions,
): void {
  app.get(
    REPORTS_SUMMARY_ENDPOINT_PATH,
    async (request, reply): Promise<ReportSummaryResponseV1 | FastifyReply> => {
      const rawQuery =
        typeof request.query === "object" && request.query !== null
          ? (request.query as Record<string, unknown>)
          : {};
      const { basis: rawBasis, projectId: rawProjectId, categoryId: rawCategoryId, ...rawTimeline } =
        rawQuery;

      const parsedTimelineQuery = timelineHttpQueryV1Schema.safeParse(rawTimeline);
      if (!parsedTimelineQuery.success) {
        return sendInvalidRequest(reply, "Invalid report date or range parameters.");
      }

      const parsedFilters = reportFilterQuerySchema.safeParse({
        ...(rawBasis !== undefined ? { basis: rawBasis } : {}),
        ...(rawProjectId !== undefined ? { projectId: rawProjectId } : {}),
        ...(rawCategoryId !== undefined ? { categoryId: rawCategoryId } : {}),
      });
      if (!parsedFilters.success) {
        return sendInvalidRequest(
          reply,
          "Invalid report basis or organization filter parameters.",
        );
      }

      const basis = parsedFilters.data.basis ?? "edited";
      const filter = {
        projectId: parsedFilters.data.projectId ?? null,
        categoryId: parsedFilters.data.categoryId ?? null,
      };

      const read = await readReportSummaryForQuery(
        parsedTimelineQuery.data,
        { basis, filter },
        reply,
        {
          reportingTimeZone: options.reportingTimeZone,
          activityWatchAdapter: options.activityWatchAdapter,
          getRepositoryForRead: options.getRepositoryForRead,
          maxRangeMs: MAX_REPORT_RANGE_MS,
        },
      );
      if (!read.ok) {
        return read.reply;
      }

      return parseReportSummaryResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: read.report.basis,
        reportingTimeZone: read.report.reportingTimeZone,
        device: read.evidence.device,
        query: read.responseQuery,
        range: read.report.range,
        state: read.evidence.state,
        truncated: read.evidence.truncated,
        incompleteRanges: read.evidence.incompleteRanges,
        ...getOptionalWebIncompleteRangesField(read.evidence),
        revision: read.deviceState.revision,
        projects: read.deviceState.projects,
        categories: read.deviceState.categories,
        filter: read.report.filter,
        totals: read.report.totals,
        byCategory: read.report.byCategory,
        byProject: read.report.byProject,
        byAttribution: read.report.byAttribution,
        byDay: read.report.byDay,
        intervals: read.report.intervals,
        coverageSpans: read.report.coverageSpans,
      });
    },
  );
}
