import { describe, expect, it } from "vitest";
import {
  chooseRulesPreviewDate,
  listDatesWithActiveTotals,
  listLocalDatesWithActivity,
} from "../../src/domain/index.ts";

describe("rules preview start date (#137)", () => {
  it("keeps the reviewed day when it has activity or nothing is known", () => {
    expect(chooseRulesPreviewDate("2026-03-10", ["2026-03-09", "2026-03-10"])).toBe("2026-03-10");
    expect(chooseRulesPreviewDate("2026-03-09", [])).toBe("2026-03-09");
  });

  it("moves an empty range anchor to the latest day with activity", () => {
    expect(chooseRulesPreviewDate("2026-12-28", ["2026-12-31", "2026-12-30", "2027-01-01"])).toBe("2027-01-01");
  });

  it("reads days with active time from report and rollup totals", () => {
    expect(listDatesWithActiveTotals([
      { localDate: "2026-03-07", totalActiveMs: 0 },
      { localDate: "2026-03-09", totalActiveMs: 60_000 },
      { localDate: "2026-03-10", totalActiveMs: 1 },
    ])).toEqual(["2026-03-09", "2026-03-10"]);
  });

  it("counts Week activity for every local day it covers, including past midnight", () => {
    expect(listLocalDatesWithActivity([
      { kind: "idle", start: "2026-03-09T12:00:00Z", end: "2026-03-09T13:00:00Z" },
      { kind: "unknown", start: "2026-03-11T12:00:00Z", end: "2026-03-11T13:00:00Z" },
      // 23:30 on March 10 to 00:30 on March 11 in Amsterdam.
      { kind: "active", start: "2026-03-10T22:30:00Z", end: "2026-03-10T23:30:00Z" },
      { kind: "manual-entry", start: "2026-03-08T09:00:00Z", end: "2026-03-08T10:00:00Z" },
      // Ends exactly at midnight, so March 13 has no activity.
      { kind: "active", start: "2026-03-12T22:00:00Z", end: "2026-03-12T23:00:00Z" },
    ], "Europe/Amsterdam")).toEqual(["2026-03-08", "2026-03-10", "2026-03-11", "2026-03-12"]);
  });
});
