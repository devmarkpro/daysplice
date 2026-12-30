import fs from "node:fs";
import path from "node:path";
import { parseSyntheticActivityDatasetV1 } from "../../src/contracts/index.ts";
import {
  computeActivityReport,
  computeCategoryHeatmap,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  type ActivityReport,
  type AssignmentRuleDraftInput,
  type Category,
  type CategoryHeatmapModel,
  type HeatmapBinMinutes,
  type ObservedIdleEventInput,
  type ObservedTimelineQuery,
  type ObservedWindowEventInput,
  type Project,
} from "../../src/domain/index.ts";

export function parseRfc4180Csv(raw: string): string[][] {
  const text = raw.startsWith("\uFEFF") ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch ?? "";
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      i += 1;
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch ?? "";
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function loadDenseWeekWorkstationAlpha() {
  const datasetPath = path.resolve(process.cwd(), "fixtures/synthetic/dense-week.v1.json");
  const dataset = parseSyntheticActivityDatasetV1(JSON.parse(fs.readFileSync(datasetPath, "utf8")));
  const device = dataset.devices[0];
  if (device === undefined) {
    throw new Error("Expected primary device in dense-week.v1.json");
  }

  const toIso = (timestamp: string, durationSeconds: number): { start: string; end: string } => {
    const startMs = Date.parse(timestamp);
    return {
      start: new Date(startMs).toISOString(),
      end: new Date(Math.round(startMs + durationSeconds * 1000)).toISOString(),
    };
  };

  const windowEvents: ObservedWindowEventInput[] = (
    dataset.windowEventsByBucket[device.windowBucketId] ?? []
  ).map((raw) => ({
    eventId: `${device.windowBucketId}:${String(raw.id)}`,
    bucketId: device.windowBucketId,
    deviceId: device.deviceId,
    app: raw.data.app,
    title: raw.data.title,
    ...toIso(raw.timestamp, raw.durationSeconds),
  }));

  const idleEvents: ObservedIdleEventInput[] = (
    dataset.afkEventsByBucket[device.afkBucketId ?? ""] ?? []
  ).map((raw) => ({
    eventId: `${device.afkBucketId ?? ""}:${String(raw.id)}`,
    bucketId: device.afkBucketId ?? "",
    deviceId: device.deviceId,
    status: raw.data.status,
    ...toIso(raw.timestamp, raw.durationSeconds),
  }));

  return { dataset, device, windowEvents, idleEvents };
}

export const STANDARD_TEST_CATEGORY_RULES: readonly AssignmentRuleDraftInput[] = [
  {
    id: "r-dev",
    name: "Dev",
    enabled: true,
    priority: 0,
    matchMode: "any",
    conditions: [
      { field: "app", operator: "equals", value: "Code Studio" },
      { field: "app", operator: "equals", value: "Terminal" },
    ],
    projectId: null,
    categoryId: "cat-development",
  },
  {
    id: "r-meet",
    name: "Meeting",
    enabled: true,
    priority: 1,
    matchMode: "all",
    conditions: [{ field: "app", operator: "equals", value: "Video Call" }],
    projectId: null,
    categoryId: "cat-meeting",
  },
  {
    id: "r-research",
    name: "Research",
    enabled: true,
    priority: 2,
    matchMode: "all",
    conditions: [{ field: "app", operator: "equals", value: "Docs Reader" }],
    projectId: null,
    categoryId: "cat-research",
  },
];

export function winEvt(
  id: string,
  start: string,
  end: string,
  app: string,
  options?: { readonly deviceId?: string; readonly bucketId?: string; readonly title?: string },
): ObservedWindowEventInput {
  return {
    bucketId: options?.bucketId ?? "w",
    eventId: id,
    deviceId: options?.deviceId ?? "work-mac",
    start,
    end,
    app,
    title: options?.title ?? "p",
  };
}

export function afkEvt(
  id: string,
  start: string,
  end: string,
  status: "afk" | "not-afk" = "not-afk",
  options?: { readonly deviceId?: string; readonly bucketId?: string },
): ObservedIdleEventInput {
  return {
    bucketId: options?.bucketId ?? "a",
    eventId: id,
    deviceId: options?.deviceId ?? "work-mac",
    start,
    end,
    status,
  };
}

export function buildEditedActivityReport(input: {
  readonly query: ObservedTimelineQuery;
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly rules?: readonly AssignmentRuleDraftInput[];
  readonly projects?: readonly Project[];
  readonly categories: readonly Category[];
}): ActivityReport {
  const observed = reconstructObservedTimeline({
    query: input.query,
    windowEvents: input.windowEvents,
    idleEvents: input.idleEvents,
    ...(input.rules !== undefined ? { rules: input.rules } : {}),
  });
  const edited = reconstructEditedTimeline({
    deviceId: input.query.deviceId,
    observed,
    entries: [],
    hiddenSpans: [],
    fieldOverrides: [],
  });
  return computeActivityReport({
    basis: "edited",
    reportingTimeZone: input.query.reportingTimeZone,
    rangeStart: observed.rangeStart,
    rangeEnd: observed.rangeEnd,
    rangeDurationMs: observed.rangeDurationMs,
    observed,
    edited,
    projects: input.projects ?? [],
    categories: input.categories,
    filter: { projectId: null, categoryId: null },
  });
}

export function buildEditedReportAndHeatmap(input: {
  readonly query: ObservedTimelineQuery;
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly rules?: readonly AssignmentRuleDraftInput[];
  readonly projects?: readonly Project[];
  readonly categories: readonly Category[];
  readonly binMinutes?: HeatmapBinMinutes;
}): {
  readonly report: ActivityReport;
  readonly heatmap: CategoryHeatmapModel;
} {
  const observed = reconstructObservedTimeline({
    query: input.query,
    windowEvents: input.windowEvents,
    idleEvents: input.idleEvents,
    ...(input.rules !== undefined ? { rules: input.rules } : {}),
  });
  const edited = reconstructEditedTimeline({
    deviceId: input.query.deviceId,
    observed,
    entries: [],
    hiddenSpans: [],
    fieldOverrides: [],
  });
  const report = computeActivityReport({
    basis: "edited",
    reportingTimeZone: input.query.reportingTimeZone,
    rangeStart: observed.rangeStart,
    rangeEnd: observed.rangeEnd,
    rangeDurationMs: observed.rangeDurationMs,
    observed,
    edited,
    projects: input.projects ?? [],
    categories: input.categories,
    filter: { projectId: null, categoryId: null },
  });
  const heatmap = computeCategoryHeatmap({
    reportingTimeZone: report.reportingTimeZone,
    rangeStart: report.range.start,
    rangeEnd: report.range.end,
    byDay: report.byDay,
    intervals: report.intervals,
    coverageSpans: report.coverageSpans,
    categories: input.categories,
    binMinutes: input.binMinutes ?? 60,
  });
  return { report, heatmap };
}
