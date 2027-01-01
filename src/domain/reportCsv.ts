import { formatDurationMs } from "./format.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import {
  formatOrganizationLabel,
  UNASSIGNED_FILTER_VALUE,
  type Category,
  type Project,
  type TimelineOrganizationFilter,
} from "./organization.ts";
import type { ReportBasis, ReportSourceInterval } from "./reports.ts";
import { formatLocalDateInTimeZone } from "./timeZone.ts";

export const REPORT_CSV_MIME_TYPE = "text/csv;charset=utf-8";
export const REPORT_CSV_UTF8_BOM = "\uFEFF";

export const REPORT_CSV_COLUMNS = [
  "record_type",
  "basis",
  "reporting_time_zone",
  "range_start",
  "range_end",
  "coverage_state",
  "device_id",
  "filter_project",
  "filter_category",
  "local_date",
  "interval_start",
  "interval_end",
  "duration_ms",
  "duration_minutes",
  "duration_formatted",
  "activity",
  "attribution_kind",
  "via_app",
  "project",
  "category",
  "interval_kind",
  "work_block",
] as const;

export interface SerializeReportCsvInput {
  readonly basis: ReportBasis;
  readonly reportingTimeZone: string;
  readonly deviceId: string;
  readonly range: {
    readonly start: string;
    readonly end: string;
  };
  readonly filter: TimelineOrganizationFilter;
  readonly partialCoverage?: boolean;
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
  readonly intervals: readonly ReportSourceInterval[];
  readonly includeUtf8Bom?: boolean;
}

export interface SerializedReportCsv {
  readonly filename: string;
  readonly mimeType: typeof REPORT_CSV_MIME_TYPE;
  readonly content: string;
  readonly intervalRowCount: number;
  readonly totalDurationMs: number;
  readonly isEmpty: boolean;
}

// Neutralize spreadsheet formula triggers (=, +, -, @, full-width equivalents, tab, CR, LF),
// including after leading ASCII or Unicode whitespace.
const CSV_FORMULA_TRIGGER_RE = /^[\s\u00A0\u200B\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20\t\r\n]/;
// Quote commas, quotes, CR/LF, tabs, AND semicolons (preventing EU-locale Excel column splits like `x;=1+1`).
const CSV_NEEDS_QUOTES_RE = /[",;\t\r\n]/;

/**
 * Escapes an arbitrary text value per RFC 4180 while guarding against spreadsheet formula
 * interpretation (Excel, Google Sheets, LibreOffice Calc) by prefixing dangerous triggers with `'`.
 */
export function escapeCsvTextCell(raw: string): string {
  const withoutNul = raw.replaceAll("\0", "");
  const formulaGuarded = CSV_FORMULA_TRIGGER_RE.test(withoutNul)
    ? `'${withoutNul}`
    : withoutNul;
  const needsQuotes =
    formulaGuarded !== withoutNul || CSV_NEEDS_QUOTES_RE.test(formulaGuarded);
  if (!needsQuotes) {
    return formulaGuarded;
  }
  return `"${formulaGuarded.replaceAll('"', '""')}"`;
}

function formatNumericCell(value: number, fractionDigits?: number): string {
  const safe = Number.isFinite(value) && value >= 0 ? value : 0;
  return fractionDigits !== undefined ? safe.toFixed(fractionDigits) : String(Math.round(safe));
}

function resolveFilterLabel(
  filterValue: string | null,
  map: ReadonlyMap<string, Project | Category>,
): string {
  if (filterValue === null) {
    return "All";
  }
  if (filterValue === UNASSIGNED_FILTER_VALUE) {
    return "Unassigned";
  }
  const item = map.get(filterValue);
  return item !== undefined ? (formatOrganizationLabel(item) ?? filterValue) : filterValue;
}

function resolveOrgCell(
  id: string | null,
  map: ReadonlyMap<string, Project | Category>,
): string {
  if (id === null) {
    return "Unassigned";
  }
  const item = map.get(id);
  return item !== undefined ? (formatOrganizationLabel(item) ?? id) : id;
}

function sanitizeFilenameSlug(value: string): string {
  const replaced = value.replace(/[^a-zA-Z0-9_-]+/g, "-");
  let start = 0;
  while (start < replaced.length && replaced[start] === "-") {
    start += 1;
  }
  let end = replaced.length;
  while (end > start && replaced[end - 1] === "-") {
    end -= 1;
  }
  return replaced.slice(start, end);
}

export function buildReportCsvFilename(input: {
  readonly basis: ReportBasis;
  readonly reportingTimeZone: string;
  readonly rangeStart: string;
  readonly rangeEnd: string;
}): string {
  const startMs = parseIsoInstantMs(input.rangeStart);
  const endMs = parseIsoInstantMs(input.rangeEnd);
  const startDate = formatLocalDateInTimeZone(startMs, input.reportingTimeZone);
  const inclusiveEndMs = Math.max(startMs, endMs - 1);
  const endDate = formatLocalDateInTimeZone(inclusiveEndMs, input.reportingTimeZone);
  const basisSlug = sanitizeFilenameSlug(input.basis);
  const datePart = startDate === endDate ? startDate : `${startDate}-to-${endDate}`;
  return `daysplice-report-${basisSlug}-${datePart}.csv`;
}

/**
 * Serializes ONLY the currently filtered report intervals into a rectangular RFC 4180 UTF-8 CSV
 * including basis, reporting timezone, range, coverage state, and active filters while omitting
 * private window titles, full query URLs, and saved entry notes.
 */
export function serializeReportCsv(input: SerializeReportCsvInput): SerializedReportCsv {
  const projectMap = new Map<string, Project>(input.projects.map((p) => [p.id, p]));
  const categoryMap = new Map<string, Category>(input.categories.map((c) => [c.id, c]));

  const coverageState = input.partialCoverage === true ? "partial" : "complete";
  const filterProject = resolveFilterLabel(input.filter.projectId, projectMap);
  const filterCategory = resolveFilterLabel(input.filter.categoryId, categoryMap);

  const commonPrefix = [
    escapeCsvTextCell(input.basis),
    escapeCsvTextCell(input.reportingTimeZone),
    escapeCsvTextCell(input.range.start),
    escapeCsvTextCell(input.range.end),
    escapeCsvTextCell(coverageState),
    escapeCsvTextCell(input.deviceId),
    escapeCsvTextCell(filterProject),
    escapeCsvTextCell(filterCategory),
  ];

  const lines: string[] = [REPORT_CSV_COLUMNS.join(",")];
  let totalDurationMs = 0;

  if (input.intervals.length === 0) {
    lines.push(
      [
        escapeCsvTextCell("empty"),
        ...commonPrefix,
        escapeCsvTextCell(""),
        escapeCsvTextCell(""),
        escapeCsvTextCell(""),
        formatNumericCell(0),
        formatNumericCell(0, 2),
        escapeCsvTextCell("0m"),
        escapeCsvTextCell("No matching intervals"),
        escapeCsvTextCell(""),
        escapeCsvTextCell(""),
        escapeCsvTextCell(""),
        escapeCsvTextCell(""),
        escapeCsvTextCell(""),
        escapeCsvTextCell(""),
      ].join(","),
    );
  } else {
    for (const interval of input.intervals) {
      const safeDurationMs =
        Number.isFinite(interval.durationMs) && interval.durationMs >= 0
          ? Math.round(interval.durationMs)
          : 0;
      totalDurationMs += safeDurationMs;
      const durationMinutes = safeDurationMs / 60_000;

      lines.push(
        [
          escapeCsvTextCell("interval"),
          ...commonPrefix,
          escapeCsvTextCell(interval.localDate),
          escapeCsvTextCell(interval.start),
          escapeCsvTextCell(interval.end),
          formatNumericCell(safeDurationMs),
          formatNumericCell(durationMinutes, 2),
          escapeCsvTextCell(formatDurationMs(safeDurationMs)),
          escapeCsvTextCell(interval.label),
          escapeCsvTextCell(interval.attributionKind),
          escapeCsvTextCell(interval.viaApp ?? ""),
          escapeCsvTextCell(resolveOrgCell(interval.projectId, projectMap)),
          escapeCsvTextCell(resolveOrgCell(interval.categoryId, categoryMap)),
          escapeCsvTextCell(interval.kind),
          escapeCsvTextCell(interval.workBlockLabel ?? ""),
        ].join(","),
      );
    }
  }

  const bom = input.includeUtf8Bom === false ? "" : REPORT_CSV_UTF8_BOM;
  const content = `${bom}${lines.join("\r\n")}\r\n`;

  return {
    filename: buildReportCsvFilename({
      basis: input.basis,
      reportingTimeZone: input.reportingTimeZone,
      rangeStart: input.range.start,
      rangeEnd: input.range.end,
    }),
    mimeType: REPORT_CSV_MIME_TYPE,
    content,
    intervalRowCount: input.intervals.length,
    totalDurationMs,
    isEmpty: input.intervals.length === 0,
  };
}
