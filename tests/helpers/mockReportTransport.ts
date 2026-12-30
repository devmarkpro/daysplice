import type { ClientTransport } from "../../src/client/api/index.ts";
import {
  CONTRACT_VERSION,
  DEVICES_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
  type DiscoveredDeviceV1,
  type IncompleteRangeV1,
} from "../../src/contracts/index.ts";
import {
  computeActivityReport,
  type Category,
  type Project,
  type ReconstructedEditedTimeline,
  type ReconstructedObservedTimeline,
} from "../../src/domain/index.ts";

export const DEFAULT_MOCK_REPORT_DEVICE: DiscoveredDeviceV1 = {
  deviceId: "workstation-alpha",
  hostname: "workstation-alpha",
  windowBucketId: "aw-watcher-window_workstation-alpha",
  afkBucketId: "aw-watcher-afk_workstation-alpha",
  webBucketIds: [],
  watchers: { window: "present", afk: "present", web: "missing" },
};

export function createMockReportTransport(input: {
  readonly device: DiscoveredDeviceV1;
  readonly observed: ReconstructedObservedTimeline;
  readonly edited: ReconstructedEditedTimeline;
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
  readonly reportingTimeZone?: string;
  readonly defaultDayDate?: string;
  readonly failFirstReportOnce?: boolean;
  readonly truncated?: boolean;
  readonly incompleteRanges?: readonly IncompleteRangeV1[];
  readonly revision?: number;
}): {
  readonly transport: ClientTransport;
  readonly requestedReportUrls: string[];
} {
  const tz = input.reportingTimeZone ?? "UTC";
  const defaultDate = input.defaultDayDate ?? "2026-03-09";
  const revision = input.revision ?? 1;
  let reportCalls = 0;
  const requestedReportUrls: string[] = [];

  const transport: ClientTransport = {
    async request(req) {
      if (req.path === HEALTH_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone: tz,
            activityWatchMode: "not-contacted",
            checkedAt: `${defaultDate}T12:00:00.000Z`,
          },
        };
      }
      if (req.path === SESSION_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            authenticated: true,
            csrfToken: "csrf-report-test",
            expiresAt: "2026-03-10T12:00:00.000Z",
          },
        };
      }
      if (req.path === DEVICES_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            reportingTimeZone: tz,
            status: "ready",
            devices: [input.device],
          },
        };
      }
      if (req.path.startsWith(`${REPORTS_SUMMARY_ENDPOINT_PATH}?`)) {
        reportCalls += 1;
        requestedReportUrls.push(req.path);
        if (input.failFirstReportOnce && reportCalls === 1) {
          return {
            status: 500,
            body: {
              contractVersion: CONTRACT_VERSION,
              code: "internal-error",
              message: "Temporary report failure.",
            },
          };
        }
        const url = new URL(`http://127.0.0.1${req.path}`);
        const basis = url.searchParams.get("basis") === "observed" ? "observed" : "edited";
        const report = computeActivityReport({
          basis,
          reportingTimeZone: tz,
          rangeStart: input.observed.rangeStart,
          rangeEnd: input.observed.rangeEnd,
          rangeDurationMs: input.observed.rangeDurationMs,
          observed: input.observed,
          edited: input.edited,
          projects: input.projects,
          categories: input.categories,
          filter: {
            projectId: url.searchParams.get("projectId"),
            categoryId: url.searchParams.get("categoryId"),
          },
        });
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            basis: report.basis,
            reportingTimeZone: report.reportingTimeZone,
            device: input.device,
            query: { kind: "half-open-range" },
            range: report.range,
            state: "ok",
            truncated: input.truncated ?? false,
            incompleteRanges: input.incompleteRanges ?? [],
            revision,
            projects: input.projects,
            categories: input.categories,
            filter: report.filter,
            totals: report.totals,
            byCategory: report.byCategory,
            byProject: report.byProject,
            byAttribution: report.byAttribution,
            byDay: report.byDay,
            intervals: report.intervals,
            coverageSpans: report.coverageSpans,
          },
        };
      }
      if (req.path.startsWith(`${EDITED_TIMELINE_ENDPOINT_PATH}?`)) {
        return {
          status: 200,
          body: {
            contractVersion: CONTRACT_VERSION,
            reportingTimeZone: tz,
            device: input.device,
            query: { kind: "local-day", localDate: defaultDate },
            range: {
              start: `${defaultDate}T00:00:00.000Z`,
              end: "2026-03-10T00:00:00.000Z",
              durationMs: 24 * 60 * 60_000,
            },
            state: "empty",
            truncated: false,
            incompleteRanges: [],
            revision,
            canUndo: false,
            projects: input.projects,
            categories: input.categories,
            observed: {
              basis: "observed",
              spans: [],
              totals: { activeMs: 0, idleMs: 0, unknownMs: 0 },
            },
            edited: {
              basis: "edited",
              spans: [],
              totals: {
                activeMs: 0,
                observedActiveMs: 0,
                manualEntryMs: 0,
                hiddenMs: 0,
                idleMs: 0,
                unknownMs: 0,
              },
              entries: [],
              hiddenSpans: [],
              fieldOverrides: [],
            },
          },
        };
      }
      throw new Error(`Unexpected request: ${req.method} ${req.path}`);
    },
  };

  return { transport, requestedReportUrls };
}
