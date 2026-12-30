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
import {
  computeActivityReport,
  createDefaultGlobalCategories,
  MAX_REPORT_RANGE_DAYS,
  MAX_REPORT_RANGE_MS,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  resolveObservedTimelineRange,
  type ObservedTimelineQuery,
} from "../../domain/index.ts";
import type { ActivityWatchAdapter } from "../activitywatch/index.ts";
import type { TimelineStorageRepository } from "../storage/index.ts";
import {
  getOptionalWebIncompleteRangesField,
  readObservedEvidenceForQuery,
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

      const timelineQuery = parsedTimelineQuery.data;
      const domainQuery: ObservedTimelineQuery =
        timelineQuery.kind === "local-day"
          ? {
              kind: "local-day",
              deviceId: timelineQuery.deviceId,
              reportingTimeZone: options.reportingTimeZone,
              localDate: timelineQuery.localDate,
            }
          : {
              kind: "half-open-range",
              deviceId: timelineQuery.deviceId,
              reportingTimeZone: options.reportingTimeZone,
              start: timelineQuery.start,
              end: timelineQuery.end,
            };

      let resolvedRange;
      try {
        resolvedRange = resolveObservedTimelineRange(domainQuery);
      } catch {
        return sendInvalidRequest(reply, "Invalid report date or range parameters.");
      }

      if (resolvedRange.rangeDurationMs > MAX_REPORT_RANGE_MS) {
        return sendInvalidRequest(
          reply,
          `Report range cannot exceed ${String(MAX_REPORT_RANGE_DAYS)} days (336 hours).`,
        );
      }

      const evidenceRead = await readObservedEvidenceForQuery(timelineQuery, reply, options);
      if (!evidenceRead.ok) {
        return evidenceRead.reply;
      }

      const repo = options.getRepositoryForRead();
      const activeRules = repo?.listRules().rules ?? [];

      const observed = reconstructObservedTimeline({
        query: evidenceRead.domainQuery,
        windowEvents: evidenceRead.evidence.windowEvents,
        idleEvents: evidenceRead.evidence.idleEvents,
        ...(evidenceRead.evidence.webEvents !== undefined
          ? { webEvents: evidenceRead.evidence.webEvents }
          : {}),
        ...(activeRules.length > 0 ? { rules: activeRules } : {}),
        uncertainIdleRanges: evidenceRead.uncertainIdleRanges,
      });

      const deviceState =
        repo !== null
          ? repo.listDeviceState(evidenceRead.deviceId, {
              start: observed.rangeStart,
              end: observed.rangeEnd,
            })
          : {
              revision: 0,
              canUndo: false,
              entries: [],
              hiddenSpans: [],
              fieldOverrides: [],
              projects: [],
              categories: createDefaultGlobalCategories(),
            };

      const edited = reconstructEditedTimeline({
        deviceId: evidenceRead.deviceId,
        observed,
        entries: deviceState.entries,
        hiddenSpans: deviceState.hiddenSpans,
        fieldOverrides: deviceState.fieldOverrides,
      });

      const basis = parsedFilters.data.basis ?? "edited";
      const filter = {
        projectId: parsedFilters.data.projectId ?? null,
        categoryId: parsedFilters.data.categoryId ?? null,
      };

      const report = computeActivityReport({
        basis,
        reportingTimeZone: options.reportingTimeZone,
        rangeStart: observed.rangeStart,
        rangeEnd: observed.rangeEnd,
        rangeDurationMs: observed.rangeDurationMs,
        observed,
        edited,
        projects: deviceState.projects,
        categories: deviceState.categories,
        filter,
      });

      return parseReportSummaryResponseV1({
        contractVersion: CONTRACT_VERSION,
        basis: report.basis,
        reportingTimeZone: report.reportingTimeZone,
        device: evidenceRead.evidence.device,
        query: evidenceRead.responseQuery,
        range: report.range,
        state: evidenceRead.evidence.state,
        truncated: evidenceRead.evidence.truncated,
        incompleteRanges: evidenceRead.evidence.incompleteRanges,
        ...getOptionalWebIncompleteRangesField(evidenceRead.evidence),
        revision: deviceState.revision,
        projects: deviceState.projects,
        categories: deviceState.categories,
        filter: report.filter,
        totals: report.totals,
        byCategory: report.byCategory,
        byProject: report.byProject,
        byAttribution: report.byAttribution,
        byDay: report.byDay,
        intervals: report.intervals,
        coverageSpans: report.coverageSpans,
      });
    },
  );
}
