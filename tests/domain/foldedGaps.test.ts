import { describe, expect, it } from "vitest";
import { foldedGaps, isFoldedGap, type EditedTimelineSpan } from "../../src/domain/index.ts";

const dayStart = Date.parse("2026-03-09T00:00:00.000Z");
const iso = (ms: number) => new Date(dayStart + ms).toISOString();
const at = (hours: number, minutes = 0, seconds = 0, ms = 0) => ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
const SECOND = 1000;

function bounds(from: number, to: number, continues: { before?: boolean; after?: boolean } = {}) {
  return { start: iso(from), end: iso(to), durationMs: to - from,
    continuesBefore: continues.before ?? false, continuesAfter: continues.after ?? false };
}
const active = (from: number, to: number): EditedTimelineSpan => ({ ...bounds(from, to), kind: "active", app: "Notebook", sources: [] });
const idle = (from: number, to: number): EditedTimelineSpan => ({ ...bounds(from, to), kind: "idle", sourceEventIds: [] });
const unknown = (
  from: number, to: number, options: { before?: boolean; after?: boolean; reason?: "missing-window-data" | "missing-idle-status" } = {},
): EditedTimelineSpan => ({
  ...bounds(from, to, options), kind: "unknown", reason: options.reason ?? "missing-window-data", sources: [], sourceEventIds: [],
});

describe("folded gaps in Intervals (#163)", () => {
  it("folds a watcher seam between back-to-back captures", () => {
    const spans = [active(at(9), at(9, 0, 8)), unknown(at(9, 0, 8), at(9, 0, 8, 1)), active(at(9, 0, 8, 1), at(9, 0, 16))];
    expect(spans.map((span) => isFoldedGap(span, SECOND))).toEqual([false, true, false]);
    expect(foldedGaps(spans, SECOND)).toEqual({ count: 1, durationMs: 1 });
  });

  it("folds Unknown shorter than the limit and keeps it from the limit", () => {
    expect(isFoldedGap(unknown(at(10), at(10, 0, 0, 999)), SECOND)).toBe(true);
    expect(isFoldedGap(unknown(at(10), at(10, 0, 1)), SECOND)).toBe(false);
    expect(isFoldedGap(unknown(at(10), at(10, 0, 4)), 10 * SECOND)).toBe(true);
    expect(isFoldedGap(unknown(at(10), at(10, 0, 10)), 10 * SECOND)).toBe(false);
  });

  it("folds nothing at a limit of 0", () => {
    expect(isFoldedGap(unknown(at(9, 0, 8), at(9, 0, 8, 1)), 0)).toBe(false);
  });

  it("keeps Unknown time that has captures but no idle status", () => {
    expect(isFoldedGap(unknown(at(11), at(11, 0, 0, 500), { reason: "missing-idle-status" }), SECOND)).toBe(false);
  });

  it("keeps a short piece of a gap that continues across midnight", () => {
    expect(isFoldedGap(unknown(at(23, 59, 59, 500), at(24), { after: true }), SECOND)).toBe(false);
    expect(isFoldedGap(unknown(at(0), at(0, 0, 0, 300), { before: true }), SECOND)).toBe(false);
  });

  it("never folds short active captures or idle time", () => {
    expect(isFoldedGap(active(at(11), at(11, 0, 0, 250)), SECOND)).toBe(false);
    expect(isFoldedGap(idle(at(11), at(11, 0, 0, 250)), SECOND)).toBe(false);
  });

  it("adds up every folded gap on a day", () => {
    const spans = [
      active(at(9), at(9, 0, 8)), unknown(at(9, 0, 8), at(9, 0, 8, 1)),
      active(at(9, 0, 8, 1), at(9, 0, 16)), unknown(at(9, 0, 16), at(9, 0, 16, 7)),
      active(at(9, 0, 16, 7), at(9, 0, 30)), unknown(at(9, 0, 30), at(9, 0, 32)),
    ];
    expect(foldedGaps(spans, SECOND)).toEqual({ count: 2, durationMs: 8 });
    expect(foldedGaps(spans, 10 * SECOND)).toEqual({ count: 3, durationMs: 2008 });
    expect(foldedGaps(spans, SECOND, (span) => span.durationMs === 7)).toEqual({ count: 1, durationMs: 1 });
    expect(foldedGaps([], SECOND)).toEqual({ count: 0, durationMs: 0 });
  });
});
