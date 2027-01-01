import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseReportSummaryResponseV1 } from "../../src/contracts/index.ts";

function loadFixture(): Record<string, unknown> {
  const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/report-summary.v1.json");
  return JSON.parse(fs.readFileSync(fixturePath, "utf8")) as Record<string, unknown>;
}

describe("report-summary.v1 contract fixture and conservation invariants (#17)", () => {
  it("accepts legacy responses but requires private-free hidden bounds to reconcile by date", () => {
    const example = loadFixture();
    const parsed = parseReportSummaryResponseV1(example);
    const slice = parsed.hiddenCoverage?.[0];
    expect(slice?.durationMs).toBe(300_000);
    expect(() => parseReportSummaryResponseV1({ ...example, hiddenCoverage: [] })).toThrow(/Hidden slices/);
    expect(() => parseReportSummaryResponseV1({ ...example, hiddenCoverage: [{ ...slice, note: "Private" }] })).toThrow();
    delete example["hiddenCoverage"];
    expect(parseReportSummaryResponseV1(example).hiddenCoverage).toBeUndefined();
  });

  it("parses fixtures/contracts/report-summary.v1.json and accepts long app names and 260-char site hosts", () => {
    const parsed = parseReportSummaryResponseV1(loadFixture());
    expect(parsed.basis).toBe("edited");
    expect(parsed.totals.filteredActiveMs).toBe(5_400_000);
    expect(parsed.totals.unassignedAnyMs).toBe(1_800_000);
    expect(parsed.byAttribution).toHaveLength(3);
    expect(parsed.coverageSpans).toHaveLength(2);
    expect(parsed.intervals[0]?.workBlockLabel).toBe("Morning sprint");

    // Verify workBlockLabel enforces min (1) and max (200) length bounds
    const emptyBlockLabel = loadFixture();
    const emptyIntervals = emptyBlockLabel["intervals"] as Record<string, unknown>[];
    emptyIntervals[0] = { ...emptyIntervals[0], workBlockLabel: "" };
    expect(() => parseReportSummaryResponseV1(emptyBlockLabel)).toThrow();

    const longBlockLabel = loadFixture();
    const longIntervals = longBlockLabel["intervals"] as Record<string, unknown>[];
    longIntervals[0] = { ...longIntervals[0], workBlockLabel: "w".repeat(201) };
    expect(() => parseReportSummaryResponseV1(longBlockLabel)).toThrow();

    // Omitting optional coverageSpans stays valid for backward-compatible v1 consumers
    const withoutCoverage = loadFixture();
    delete withoutCoverage["coverageSpans"];
    expect(parseReportSummaryResponseV1(withoutCoverage).coverageSpans).toBeUndefined();

    // Verify 260-char hostname and 320-char app name (matching activeTimelineSpanV1Schema) never 500
    const longHost = `${"a".repeat(247)}.example.test`;
    const longApp = `App-${"x".repeat(320)}`;
    const withLongStrings = loadFixture();
    const attrs = withLongStrings["byAttribution"] as Record<string, unknown>[];
    attrs[0] = { ...attrs[0], key: `app:${longApp}`, label: longApp };
    attrs[1] = { ...attrs[1], key: `site:${longHost}`, label: longHost, viaApps: [longApp] };
    const intervals = withLongStrings["intervals"] as Record<string, unknown>[];
    intervals[0] = {
      ...intervals[0],
      id: `2026-03-09:active:2026-03-09T09:00:00.000Z:2026-03-09T09:45:00.000Z:${longApp}`,
      selectionKey: `active:2026-03-09T09:00:00.000Z:2026-03-09T09:45:00.000Z:${longApp}`,
      label: longApp,
      attributionKey: `app:${longApp}`,
    };
    intervals[2] = {
      ...intervals[2],
      id: `2026-03-09:active:2026-03-09T10:00:00.000Z:2026-03-09T10:30:00.000Z:${longApp}:${longHost}`,
      selectionKey: `active:2026-03-09T10:00:00.000Z:2026-03-09T10:30:00.000Z:${longApp}:${longHost}`,
      label: longHost,
      attributionKey: `site:${longHost}`,
      viaApp: longApp,
    };
    expect(parseReportSummaryResponseV1(withLongStrings).byAttribution[1]?.label).toBe(longHost);
  });

  it("rejects double-counted attribution, broken daily/unassigned/truncated cross-field invariants, and Observed manual entries", () => {
    const doubled = loadFixture();
    const attrs = doubled["byAttribution"] as Record<string, unknown>[];
    attrs[0] = { ...attrs[0], durationMs: 3_600_000 };
    expect(() => parseReportSummaryResponseV1(doubled)).toThrow(/byAttribution/);

    const badObserved = loadFixture();
    badObserved["basis"] = "observed";
    expect(() => parseReportSummaryResponseV1(badObserved)).toThrow(/Observed reports/);

    const badTruncated = loadFixture();
    badTruncated["truncated"] = true;
    expect(() => parseReportSummaryResponseV1(badTruncated)).toThrow(/truncated/);

    const badUnassignedAny = loadFixture();
    badUnassignedAny["totals"] = {
      ...(badUnassignedAny["totals"] as Record<string, unknown>),
      unassignedAnyMs: 0,
    };
    expect(() => parseReportSummaryResponseV1(badUnassignedAny)).toThrow(/unassignedAnyMs/);

    const badDayUnknown = loadFixture();
    const days = badDayUnknown["byDay"] as Record<string, unknown>[];
    days[0] = { ...days[0], unknownMs: 0 };
    expect(() => parseReportSummaryResponseV1(badDayUnknown)).toThrow(/byDay\.unknownMs/);

    const badCovIdle = loadFixture();
    const covIdle = badCovIdle["coverageSpans"] as Record<string, unknown>[];
    covIdle[0] = { ...covIdle[0], end: "2026-03-09T10:45:00.000Z", durationMs: 900_000 };
    expect(() => parseReportSummaryResponseV1(badCovIdle)).toThrow(/coverageSpans idle/);

    const badCovUnknown = loadFixture();
    const covUnk = badCovUnknown["coverageSpans"] as Record<string, unknown>[];
    covUnk[1] = { ...covUnk[1], end: "2026-03-09T11:10:00.000Z", durationMs: 600_000 };
    expect(() => parseReportSummaryResponseV1(badCovUnknown)).toThrow(/coverageSpans unknown/);

    const badCovHalfOpen = loadFixture();
    const covBad = badCovHalfOpen["coverageSpans"] as Record<string, unknown>[];
    covBad[0] = { ...covBad[0], start: "2026-03-09T11:00:00.000Z", end: "2026-03-09T10:30:00.000Z" };
    expect(() => parseReportSummaryResponseV1(badCovHalfOpen)).toThrow(/Invalid half-open/);
  });
});
