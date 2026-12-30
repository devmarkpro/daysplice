import { describe, expect, it } from "vitest";
import {
  computeActivityReport,
  createDefaultGlobalCategories,
  escapeCsvTextCell,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  REPORT_CSV_COLUMNS,
  REPORT_CSV_UTF8_BOM,
  serializeReportCsv,
  UNASSIGNED_FILTER_VALUE,
  type Project,
  type SavedTimelineEntry,
} from "../../src/domain/index.ts";
import { afkEvt, parseRfc4180Csv, winEvt } from "../helpers/reportFixtures.ts";

describe("domain filtered report CSV export (#22)", () => {
  const categories = createDefaultGlobalCategories();

  it("guards formula-injection triggers, escapes commas/quotes/multiline text, and preserves Unicode", () => {
    expect(escapeCsvTextCell("=SUM(A1:A5)")).toBe(`"'=SUM(A1:A5)"`);
    expect(escapeCsvTextCell("+2+3")).toBe(`"'+2+3"`);
    expect(escapeCsvTextCell("-1+1")).toBe(`"'-1+1"`);
    expect(escapeCsvTextCell("@CMD|' /C calc'!A0")).toBe(`"'@CMD|' /C calc'!A0"`);
    expect(escapeCsvTextCell("  =HYPERLINK(\"https://evil.test\")")).toBe(
      `"'  =HYPERLINK(""https://evil.test"")"`,
    );
    expect(escapeCsvTextCell("\t=1+1")).toBe(`"'\t=1+1"`);
    expect(escapeCsvTextCell("\r=1+1")).toBe(`"'\r=1+1"`);
    expect(escapeCsvTextCell("\n=1+1")).toBe(`"'\n=1+1"`);
    expect(escapeCsvTextCell("\u00A0=1+1")).toBe(`"'\u00A0=1+1"`);
    expect(escapeCsvTextCell("\u3000=1+1")).toBe(`"'\u3000=1+1"`);
    expect(escapeCsvTextCell("\uFF1D1+1")).toBe(`"'\uFF1D1+1"`);
    expect(escapeCsvTextCell("x;=1+cmd|' /C calc'!A0")).toBe(`"x;=1+cmd|' /C calc'!A0"`);
    expect(escapeCsvTextCell("Alpha, Beta")).toBe(`"Alpha, Beta"`);
    expect(escapeCsvTextCell(`Say "hello"`)).toBe(`"Say ""hello"""`);
    expect(escapeCsvTextCell("Line 1\nLine 2")).toBe(`"Line 1\nLine 2"`);
    expect(escapeCsvTextCell("Café 東京 🚀")).toBe("Café 東京 🚀");
    expect(escapeCsvTextCell("Null\0Byte")).toBe("NullByte");
  });

  it("exports ONLY filtered rows with selected basis, timezone, range, exact duration reconciliation, formula/Unicode/multiline escaping, and zero private leakage", () => {
    const projects: Project[] = [
      {
        id: "proj-special",
        name: `Café "Alpha", 東京 🚀`,
        color: "teal",
        archivedAt: null,
        createdAt: "2026-03-09T00:00:00.000Z",
        updatedAt: "2026-03-09T00:00:00.000Z",
      },
      {
        id: "proj-other",
        name: "Excluded Project",
        color: "violet",
        archivedAt: "2026-03-08T00:00:00.000Z",
        createdAt: "2026-03-01T00:00:00.000Z",
        updatedAt: "2026-03-08T00:00:00.000Z",
      },
    ];

    const observed = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "work-mac",
        localDate: "2026-03-09",
        reportingTimeZone: "America/New_York",
      },
      windowEvents: [
        winEvt("w1", "2026-03-09T13:00:00.000Z", "2026-03-09T13:30:00.000Z", "Google Chrome", {
          title: "SECRET_WINDOW_TITLE",
        }),
        winEvt("w2", "2026-03-09T14:00:00.000Z", "2026-03-09T14:30:00.000Z", "Code Studio", {
          title: "Excluded work",
        }),
      ],
      idleEvents: [
        afkEvt("a1", "2026-03-09T13:00:00.000Z", "2026-03-09T14:30:00.000Z"),
      ],
      webEvents: [
        {
          bucketId: "web",
          eventId: "web1",
          deviceId: "work-mac",
          browserFamily: "chrome",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T13:30:00.000Z",
          url: "https://docs.example.test/private/path?token=SECRET_TOKEN#frag",
          incognito: false,
        },
      ],
      rules: [
        {
          id: "r1",
          name: "Site",
          enabled: true,
          priority: 0,
          matchMode: "all",
          conditions: [{ field: "site", operator: "equals", value: "docs.example.test" }],
          projectId: "proj-special",
          categoryId: "cat-research",
        },
        {
          id: "r2",
          name: "Other",
          enabled: true,
          priority: 1,
          matchMode: "all",
          conditions: [{ field: "app", operator: "equals", value: "Code Studio" }],
          projectId: "proj-other",
          categoryId: "cat-development",
        },
      ],
    });

    // Manual entry with formula-like + comma + quote + multiline + Unicode label AND a private note!
    const manualFormula: SavedTimelineEntry = {
      id: "m-csv",
      deviceId: "work-mac",
      kind: "manual",
      start: "2026-03-09T15:00:00.000Z",
      end: "2026-03-09T15:20:00.000Z",
      label: `=SUM(A1:A2), "Call"\nLine 2 🚀`,
      note: "PRIVATE_ENTRY_NOTE_DO_NOT_EXPORT",
      projectId: "proj-special",
      categoryId: "cat-meeting",
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: "2026-03-09T16:00:00.000Z",
      updatedAt: "2026-03-09T16:00:00.000Z",
    };

    const edited = reconstructEditedTimeline({
      deviceId: "work-mac",
      observed,
      entries: [manualFormula],
      hiddenSpans: [],
      fieldOverrides: [],
    });

    // Filter strictly to proj-special -> Code Studio (proj-other) MUST be excluded!
    const report = computeActivityReport({
      basis: "edited",
      reportingTimeZone: "America/New_York",
      rangeStart: observed.rangeStart,
      rangeEnd: observed.rangeEnd,
      rangeDurationMs: observed.rangeDurationMs,
      observed,
      edited,
      projects,
      categories,
      filter: { projectId: "proj-special", categoryId: null },
    });

    const csv = serializeReportCsv({
      basis: report.basis,
      reportingTimeZone: report.reportingTimeZone,
      deviceId: "work-mac",
      range: report.range,
      filter: report.filter,
      partialCoverage: true,
      projects,
      categories,
      intervals: report.intervals,
    });

    expect(csv.filename).toBe("daysplice-report-edited-2026-03-09.csv");
    expect(csv.content.startsWith(REPORT_CSV_UTF8_BOM)).toBe(true);
    expect(csv.intervalRowCount).toBe(2);
    expect(csv.totalDurationMs).toBe(report.totals.filteredActiveMs);

    // Zero private leakage anywhere in the raw CSV string!
    expect(csv.content).not.toContain("SECRET_WINDOW_TITLE");
    expect(csv.content).not.toContain("SECRET_TOKEN");
    expect(csv.content).not.toContain("/private/path");
    expect(csv.content).not.toContain("PRIVATE_ENTRY_NOTE_DO_NOT_EXPORT");
    expect(csv.content).not.toContain("Excluded Project");
    expect(csv.content).not.toContain("Code Studio");

    const parsed = parseRfc4180Csv(csv.content);
    expect(parsed).toHaveLength(3); // 1 header + 2 filtered interval rows
    expect(parsed[0]).toEqual([...REPORT_CSV_COLUMNS]);

    const col = (name: (typeof REPORT_CSV_COLUMNS)[number]) => REPORT_CSV_COLUMNS.indexOf(name);
    const dataRows = parsed.slice(1);
    const sumMs = dataRows.reduce((acc, r) => acc + Number(r[col("duration_ms")]), 0);
    expect(sumMs).toBe(report.totals.filteredActiveMs);

    // Row 0: docs.example.test via Google Chrome, with metadata & Unicode project preserved!
    expect(dataRows[0]?.[col("basis")]).toBe("edited");
    expect(dataRows[0]?.[col("reporting_time_zone")]).toBe("America/New_York");
    expect(dataRows[0]?.[col("range_start")]).toBe(report.range.start);
    expect(dataRows[0]?.[col("range_end")]).toBe(report.range.end);
    expect(dataRows[0]?.[col("coverage_state")]).toBe("partial");
    expect(dataRows[0]?.[col("filter_project")]).toBe(`Café "Alpha", 東京 🚀`);
    expect(dataRows[0]?.[col("activity")]).toBe("docs.example.test");
    expect(dataRows[0]?.[col("via_app")]).toBe("Google Chrome");

    // Row 1: Formula + comma + quote + multiline + Unicode manual entry label safely prefixed with `'`!
    expect(dataRows[1]?.[col("activity")]).toBe(`'=SUM(A1:A2), "Call"\nLine 2 🚀`);
    expect(dataRows[1]?.[col("attribution_kind")]).toBe("unattributed");
    expect(dataRows[1]?.[col("interval_kind")]).toBe("manual-entry");
  });

  it("exports an explicit valid rectangular metadata row when the filtered report is empty", () => {
    const csv = serializeReportCsv({
      basis: "observed",
      reportingTimeZone: "Europe/Amsterdam",
      deviceId: "work-mac",
      range: {
        start: "2026-03-08T23:00:00.000Z", // 2026-03-09 00:00 Europe/Amsterdam (CET)
        end: "2026-03-15T23:00:00.000Z", // 2026-03-16 00:00 Europe/Amsterdam (CET)
      },
      filter: { projectId: UNASSIGNED_FILTER_VALUE, categoryId: null },
      projects: [],
      categories,
      intervals: [],
    });

    expect(csv.isEmpty).toBe(true);
    expect(csv.intervalRowCount).toBe(0);
    expect(csv.totalDurationMs).toBe(0);
    expect(csv.filename).toBe("daysplice-report-observed-2026-03-09-to-2026-03-15.csv");

    const parsed = parseRfc4180Csv(csv.content);
    expect(parsed).toHaveLength(2); // header + explicit empty metadata row
    expect(parsed[1]?.length).toBe(REPORT_CSV_COLUMNS.length);
    expect(parsed[1]?.[0]).toBe("empty");
    expect(parsed[1]?.[1]).toBe("observed");
    expect(parsed[1]?.[2]).toBe("Europe/Amsterdam");
    expect(parsed[1]?.[7]).toBe("Unassigned");
    expect(Number(parsed[1]?.[REPORT_CSV_COLUMNS.indexOf("duration_ms")])).toBe(0);

    // DST spring-forward week filename in America/New_York (2026-03-02 EST -> 2026-03-09 EDT)
    const dstCsv = serializeReportCsv({
      basis: "edited",
      reportingTimeZone: "America/New_York",
      deviceId: "work-mac",
      range: {
        start: "2026-03-02T05:00:00.000Z", // Mon 2026-03-02 00:00 EST
        end: "2026-03-09T04:00:00.000Z", // Mon 2026-03-09 00:00 EDT (167h week!)
      },
      filter: { projectId: null, categoryId: null },
      projects: [],
      categories,
      intervals: [],
    });
    expect(dstCsv.filename).toBe("daysplice-report-edited-2026-03-02-to-2026-03-08.csv");
  });
});
