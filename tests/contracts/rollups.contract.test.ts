import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  isoMonthKeyV1Schema,
  parseRollupSummaryHttpQueryV1,
  parseRollupSummaryResponseV1,
  rollupSummaryHttpQueryV1Schema,
  rollupSummaryResponseV1Schema,
} from "../../src/contracts/index.ts";

const fixturePath = path.resolve(
  process.cwd(),
  "fixtures/contracts/rollup-summary.v1.json",
);

describe("long-range rollup v1 contract", () => {
  it("parses the versioned rollup-summary.v1.json fixture cleanly", () => {
    const raw: unknown = JSON.parse(readFileSync(fixturePath, "utf8"));
    const parsed = parseRollupSummaryResponseV1(raw);
    expect(parsed.contractVersion).toBe("1.0");
    expect(parsed.query).toEqual({
      horizon: "custom",
      startDate: "2026-02-28",
      endDate: "2026-03-02",
    });
    expect(parsed.byDay).toHaveLength(3);
    expect(parsed.byWeek).toHaveLength(2);
    expect(parsed.byMonth).toHaveLength(2);
    expect(parsed.truncated).toBe(true);
    expect(parsed.coverage.partialDays).toBe(1);
  });

  it("validates month, quarter, year, and bounded custom HTTP queries", () => {
    expect(
      parseRollupSummaryHttpQueryV1({
        horizon: "month",
        month: "2026-03",
        deviceId: "workstation-alpha",
        basis: "edited",
      }),
    ).toEqual({
      horizon: "month",
      month: "2026-03",
      deviceId: "workstation-alpha",
      basis: "edited",
    });

    expect(
      parseRollupSummaryHttpQueryV1({
        horizon: "quarter",
        quarter: "2026-Q1",
        deviceId: "workstation-alpha",
      }),
    ).toMatchObject({ horizon: "quarter", quarter: "2026-Q1" });

    expect(
      parseRollupSummaryHttpQueryV1({
        horizon: "year",
        year: "2024",
        deviceId: "workstation-alpha",
      }),
    ).toMatchObject({ horizon: "year", year: "2024" });

    // Exactly 366 days allowed
    expect(
      rollupSummaryHttpQueryV1Schema.safeParse({
        horizon: "custom",
        startDate: "2024-01-01",
        endDate: "2024-12-31",
        deviceId: "workstation-alpha",
      }).success,
    ).toBe(true);

    // 367 days rejected
    expect(
      rollupSummaryHttpQueryV1Schema.safeParse({
        horizon: "custom",
        startDate: "2024-01-01",
        endDate: "2025-01-01",
        deviceId: "workstation-alpha",
      }).success,
    ).toBe(false);

    // Inverted custom range rejected
    expect(
      rollupSummaryHttpQueryV1Schema.safeParse({
        horizon: "custom",
        startDate: "2026-03-10",
        endDate: "2026-03-09",
        deviceId: "workstation-alpha",
      }).success,
    ).toBe(false);

    // Invalid quarter rejected
    expect(
      rollupSummaryHttpQueryV1Schema.safeParse({
        horizon: "quarter",
        quarter: "2026-Q5",
        deviceId: "workstation-alpha",
      }).success,
    ).toBe(false);

    // Boundary years 0000, 0001, and 9999 rejected at query validation (matching ICU year-0,
    // exclusive-end, and ISO week limits), while 0002 and 9998 pass and bucket key schemas stay general.
    expect(isoMonthKeyV1Schema.safeParse("9999-12").success).toBe(true);
    for (const validBoundaryQuery of [
      { horizon: "year", year: "0002", deviceId: "workstation-alpha" },
      { horizon: "year", year: "9998", deviceId: "workstation-alpha" },
      { horizon: "custom", startDate: "0002-01-01", endDate: "0002-01-01", deviceId: "workstation-alpha" },
      { horizon: "custom", startDate: "9998-12-31", endDate: "9998-12-31", deviceId: "workstation-alpha" },
    ]) {
      expect(rollupSummaryHttpQueryV1Schema.safeParse(validBoundaryQuery).success).toBe(true);
    }
    for (const invalidQuery of [
      { horizon: "year", year: "9999", deviceId: "workstation-alpha" },
      { horizon: "year", year: "0001", deviceId: "workstation-alpha" },
      { horizon: "year", year: "0000", deviceId: "workstation-alpha" },
      { horizon: "month", month: "9999-12", deviceId: "workstation-alpha" },
      { horizon: "quarter", quarter: "9999-Q4", deviceId: "workstation-alpha" },
      { horizon: "custom", startDate: "9999-12-27", endDate: "9999-12-27", deviceId: "workstation-alpha" },
      { horizon: "custom", startDate: "0001-01-01", endDate: "0001-01-02", deviceId: "workstation-alpha" },
    ]) {
      expect(rollupSummaryHttpQueryV1Schema.safeParse(invalidQuery).success).toBe(false);
    }
  });

  it("rejects rollup responses that violate duration conservation, basis rules, or coverage invariants", () => {
    const valid = parseRollupSummaryResponseV1(
      JSON.parse(readFileSync(fixturePath, "utf8")) as unknown,
    );

    // 1. Observed basis with non-zero manualEntryMs
    expect(
      rollupSummaryResponseV1Schema.safeParse({
        ...valid,
        basis: "observed",
      }).success,
    ).toBe(false);

    // 2. Broken byAttribution + otherAttribution conservation
    expect(
      rollupSummaryResponseV1Schema.safeParse({
        ...valid,
        otherAttribution: { itemCount: 1, durationMs: 1000, shareRatio: 0.01, percent: 1 },
      }).success,
    ).toBe(false);

    // 3. Broken coverage day sum
    expect(
      rollupSummaryResponseV1Schema.safeParse({
        ...valid,
        coverage: { ...valid.coverage, emptyDays: 0 },
      }).success,
    ).toBe(false);

    // 4. Broken byMonth conservation
    expect(
      rollupSummaryResponseV1Schema.safeParse({
        ...valid,
        byMonth: valid.byMonth.map((m, idx) =>
          idx === 0 ? { ...m, filteredActiveMs: m.filteredActiveMs + 1 } : m,
        ),
      }).success,
    ).toBe(false);

    // 5. Truncated mismatch
    expect(
      rollupSummaryResponseV1Schema.safeParse({
        ...valid,
        truncated: false,
      }).success,
    ).toBe(false);
  });
});
