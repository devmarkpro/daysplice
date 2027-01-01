import { describe, expect, it } from "vitest";
import {
  formatIconFailedLookupReasons,
  formatIconFailedLookups,
  isTransientIconLookupFailure,
  mostActionableIconLookupFailure,
} from "../../src/domain/index.ts";

describe("icon lookup failure policy (#135)", () => {
  it("picks the most actionable reason and treats certificate, network and timeout failures as temporary", () => {
    expect(mostActionableIconLookupFailure(["not-found", "untrusted-certificate"])).toBe("untrusted-certificate");
    expect(mostActionableIconLookupFailure(["invalid-response", "timeout"])).toBe("timeout");
    expect(mostActionableIconLookupFailure([])).toBeNull();

    expect(isTransientIconLookupFailure("untrusted-certificate")).toBe(true);
    expect(isTransientIconLookupFailure("network")).toBe(true);
    expect(isTransientIconLookupFailure("timeout")).toBe(true);
    expect(isTransientIconLookupFailure("not-found")).toBe(false);
    expect(isTransientIconLookupFailure("blocked-address")).toBe(false);
    expect(isTransientIconLookupFailure("invalid-response")).toBe(false);
  });

  it("describes failed lookups in plain words", () => {
    expect(formatIconFailedLookups(0, [])).toBe("0 failed lookups");
    expect(formatIconFailedLookups(1, [{ reason: "not-found", count: 1 }])).toBe("1 failed lookup: 1 no icon available");
    expect(
      formatIconFailedLookups(5, [
        { reason: "blocked-address", count: 1 },
        { reason: "invalid-response", count: 1 },
      ]),
    ).toBe("5 failed lookups: 1 blocked address, 1 invalid response");
    expect(formatIconFailedLookupReasons([])).toBe("");
  });
});
