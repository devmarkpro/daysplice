import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MCP_READ_SCOPES,
  MCP_MAX_REPORT_ROW_LIMIT,
  MCP_MAX_SPAN_LIMIT,
  MCP_SENSITIVE_READ_SCOPES,
  mcpGetCapabilitiesToolInputV1Schema,
  mcpGetEditedTimelineToolInputV1Schema,
  mcpGetObservedActivityToolInputV1Schema,
  mcpGetReportSummaryToolInputV1Schema,
  mcpListRulesToolInputV1Schema,
  parseMcpCapabilitiesResponseV1,
  parseMcpEditedTimelineResponseV1,
  parseMcpObservedActivityResponseV1,
  parseMcpReportSummaryResponseV1,
  parseMcpRulesResponseV1,
} from "../../src/contracts/index.ts";

function readContractFixture(fileName: string): Record<string, unknown> {
  const fullPath = path.resolve(process.cwd(), "fixtures/contracts", fileName);
  return JSON.parse(fs.readFileSync(fullPath, "utf8")) as Record<string, unknown>;
}

describe("MCP v1 contract fixtures and strict schemas (#23)", () => {
  it("parses all five versioned MCP v1 contract fixtures", () => {
    const capabilities = parseMcpCapabilitiesResponseV1(
      readContractFixture("mcp-capabilities.v1.json"),
    );
    expect(capabilities.mode).toBe("read-only");
    expect(capabilities.writesEnabled).toBe(false);
    expect(capabilities.tools).toHaveLength(8);
    expect(capabilities.privacyNotice.redaction).toEqual({
      titles: "redacted",
      urls: "redacted",
      notes: "redacted",
      rulePatterns: "redacted",
    });

    const activity = parseMcpObservedActivityResponseV1(
      readContractFixture("mcp-observed-activity.v1.json"),
    );
    expect(activity.basis).toBe("observed");
    expect(activity.totals.activeMs).toBe(3_600_000);
    expect(activity.spans[0]?.kind).toBe("active");

    const edited = parseMcpEditedTimelineResponseV1(
      readContractFixture("mcp-edited-timeline.v1.json"),
    );
    expect(edited.observed.totals.activeMs).toBe(3_600_000);
    expect(edited.edited.totals.manualEntryMs).toBe(900_000);

    const rules = parseMcpRulesResponseV1(readContractFixture("mcp-rules.v1.json"));
    expect(rules.rules[0]?.conditions[0]).toEqual({
      field: "site",
      operator: "domain-matches",
      value: null,
      valueRedacted: true,
    });

    const report = parseMcpReportSummaryResponseV1(
      readContractFixture("mcp-report-summary.v1.json"),
    );
    expect(report.totals.filteredActiveMs).toBe(3_600_000);
    expect(report.resultBounds.intervals.truncated).toBe(true);
    expect(report.intervals).toHaveLength(1);
  });

  it("keeps default MCP scopes read-only with zero sensitive scopes", () => {
    for (const sensitive of MCP_SENSITIVE_READ_SCOPES) {
      expect(DEFAULT_MCP_READ_SCOPES).not.toContain(sensitive);
    }
  });

  it("rejects forged extra arguments, oversized ranges, and out-of-bounds limits on tool inputs", () => {
    // Forged scope expansion arguments
    expect(
      mcpGetCapabilitiesToolInputV1Schema.safeParse({ scopes: ["read:titles"] }).success,
    ).toBe(false);
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        includeTitles: true,
      }).success,
    ).toBe(false);
    expect(
      mcpGetEditedTimelineToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        includeNotes: true,
      }).success,
    ).toBe(false);
    expect(
      mcpListRulesToolInputV1Schema.safeParse({
        includePatterns: true,
      }).success,
    ).toBe(false);
    expect(
      mcpGetReportSummaryToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        upstreamUrl: "http://127.0.0.1:5600/api/0/buckets/",
      }).success,
    ).toBe(false);

    // Date and start/end combined or missing
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-10T00:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
      }).success,
    ).toBe(false);

    // Range > 14 days (336 hours)
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        start: "2026-03-01T00:00:00.000Z",
        end: "2026-03-15T00:00:01.000Z",
      }).success,
    ).toBe(false);

    // Out-of-bounds limits
    expect(
      mcpGetObservedActivityToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        limit: MCP_MAX_SPAN_LIMIT + 1,
      }).success,
    ).toBe(false);
    expect(
      mcpGetReportSummaryToolInputV1Schema.safeParse({
        deviceId: "work-laptop",
        date: "2026-03-09",
        rowLimit: MCP_MAX_REPORT_ROW_LIMIT + 1,
      }).success,
    ).toBe(false);
  });

  it("rejects inconsistent redaction flags and broken resultBounds invariants", () => {
    const leakedTitle = readContractFixture("mcp-observed-activity.v1.json");
    const spans = leakedTitle["spans"] as Record<string, unknown>[];
    const sources = (spans[0] as Record<string, unknown>)["sources"] as Record<string, unknown>[];
    sources[0] = { ...sources[0], title: "Private Doc", titleRedacted: true };
    expect(() => parseMcpObservedActivityResponseV1(leakedTitle)).toThrow(/title must be null/);

    const leakedNote = readContractFixture("mcp-edited-timeline.v1.json");
    const edited = leakedNote["edited"] as Record<string, unknown>;
    const entries = edited["entries"] as Record<string, unknown>[];
    entries[0] = { ...entries[0], note: "Private note", noteRedacted: true };
    expect(() => parseMcpEditedTimelineResponseV1(leakedNote)).toThrow(/note must be null/);

    const leakedPattern = readContractFixture("mcp-rules.v1.json");
    const rules = leakedPattern["rules"] as Record<string, unknown>[];
    const conditions = (rules[0] as Record<string, unknown>)["conditions"] as Record<
      string,
      unknown
    >[];
    conditions[0] = { ...conditions[0], value: "secret-pattern", valueRedacted: true };
    expect(() => parseMcpRulesResponseV1(leakedPattern)).toThrow(/value must be null/);

    const brokenBounds = readContractFixture("mcp-report-summary.v1.json");
    const rb = brokenBounds["resultBounds"] as Record<string, unknown>;
    rb["intervals"] = {
      totalCount: 2,
      returnedCount: 1,
      offset: 0,
      limit: 1,
      truncated: false,
    };
    expect(() => parseMcpReportSummaryResponseV1(brokenBounds)).toThrow(/truncated/);
  });
});
