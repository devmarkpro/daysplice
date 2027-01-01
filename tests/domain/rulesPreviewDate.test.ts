import { describe, expect, it } from "vitest";
import { chooseRulesPreviewDate } from "../../src/domain/index.ts";

describe("rules preview start date (#137)", () => {
  it("keeps the reviewed day when it has activity or nothing is known", () => {
    expect(chooseRulesPreviewDate("2026-03-10", ["2026-03-09", "2026-03-10"])).toBe("2026-03-10");
    expect(chooseRulesPreviewDate("2026-03-09", [])).toBe("2026-03-09");
  });

  it("moves an empty range anchor to the latest day with activity", () => {
    expect(chooseRulesPreviewDate("2026-12-28", ["2026-12-31", "2026-12-30", "2027-01-01"])).toBe("2027-01-01");
  });
});
