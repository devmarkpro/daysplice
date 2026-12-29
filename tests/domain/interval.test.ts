import { describe, expect, it } from "vitest";
import {
  assertValidHalfOpenInterval,
  getIntervalDurationMs,
  isValidHalfOpenInterval,
} from "../../src/domain/index.ts";

describe("domain half-open interval primitive", () => {
  it("accepts a positive half-open interval [startMs, endMs)", () => {
    const interval = { startMs: 1_700_000_000_000, endMs: 1_700_000_900_000 };
    expect(isValidHalfOpenInterval(interval)).toBe(true);
    expect(assertValidHalfOpenInterval(interval)).toEqual(interval);
    expect(getIntervalDurationMs(interval)).toBe(900_000);
  });

  it("rejects empty, reversed, and non-finite intervals", () => {
    expect(isValidHalfOpenInterval({ startMs: 1000, endMs: 1000 })).toBe(false);
    expect(isValidHalfOpenInterval({ startMs: 2000, endMs: 1000 })).toBe(false);
    expect(isValidHalfOpenInterval({ startMs: Number.NaN, endMs: 1000 })).toBe(false);
    expect(() => getIntervalDurationMs({ startMs: 1000, endMs: 1000 })).toThrow(RangeError);
  });
});
