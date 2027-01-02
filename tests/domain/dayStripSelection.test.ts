import { describe, expect, it } from "vitest";
import {
  dayOverview,
  dayStripTargets,
  describeStripSelection,
  EMPTY_ORGANIZATION_FILTER,
  foldSessionGaps,
  intervalStripRows,
  reviewSessions,
  selectionBands,
  sessionStripRows,
  stripSpanBounds,
  stripStretch,
  type ActiveObservedSpan,
  type EditedTimelineSpan,
} from "../../src/domain/index.ts";

const MINUTE = 60_000;
const at = (time: string, date = "2026-03-09") => `${date}T${time}:00.000Z`;
function bounds(from: string, to: string) {
  return { start: at(from), end: at(to), durationMs: Date.parse(at(to)) - Date.parse(at(from)), continuesBefore: false, continuesAfter: false };
}
function active(from: string, to: string, app: string): ActiveObservedSpan {
  return { ...bounds(from, to), kind: "active", app, sources: [] };
}
function idle(from: string, to: string): EditedTimelineSpan {
  return { ...bounds(from, to), kind: "idle", sourceEventIds: [] };
}
function unknown(from: string, to: string): EditedTimelineSpan {
  return { ...bounds(from, to), kind: "unknown", reason: "missing-window-data", sources: [], sourceEventIds: [] };
}
/** A watcher restart leaves a one millisecond unknown seam between two captures. */
function seam(time: string): EditedTimelineSpan {
  return { ...unknown(time, time), end: new Date(Date.parse(at(time)) + 1).toISOString(), durationMs: 1 };
}

// 08:40 to 12:10 with nothing recorded from 10:15 to 11:00.
const day = [
  active("08:40", "09:00", "Calendar"),
  active("09:00", "09:55", "Code Studio"),
  idle("09:55", "10:05"),
  unknown("10:05", "10:15"),
  active("11:00", "12:10", "Team Chat"),
];

function intervalsStrip(spans: readonly EditedTimelineSpan[], zone = "UTC") {
  const overview = dayOverview(spans, zone);
  if (!overview) throw new Error("No overview");
  return dayStripTargets(overview);
}
/** The target that holds a clock time. */
function targetAt(strip: ReturnType<typeof intervalsStrip>, time: string) {
  const instantMs = Date.parse(at(time));
  return strip.targets.findIndex((target) => target.startMs <= instantMs && instantMs < target.endMs);
}

describe("Day strip stretches (#156)", () => {
  it("selects the intervals between two targets in either order", () => {
    const strip = intervalsStrip(day);
    const spans = stripSpanBounds(day);
    const calendar = targetAt(strip, "08:45");
    const codeStudio = targetAt(strip, "09:30");
    const forward = stripStretch(strip.targets, spans, calendar, codeStudio);
    expect(forward).toEqual({ startMs: Date.parse(at("08:40")), endMs: Date.parse(at("09:55")), spanIndexes: [0, 1] });
    expect(stripStretch(strip.targets, spans, codeStudio, calendar)).toEqual(forward);
  });

  it("crosses a stretch with nothing recorded and paints one band over it", () => {
    const strip = intervalsStrip(day);
    const spans = stripSpanBounds(day);
    const stretch = stripStretch(strip.targets, spans, targetAt(strip, "09:30"), targetAt(strip, "11:30"));
    expect(stretch?.spanIndexes).toEqual([1, 2, 3, 4]);
    const selected = new Set(stretch?.spanIndexes);
    expect(selectionBands(spans, (index) => selected.has(index))).toEqual([
      { startMs: Date.parse(at("09:00")), endMs: Date.parse(at("12:10")) },
    ]);
  });

  it("selects no interval for a stretch with nothing recorded but keeps its times", () => {
    const strip = intervalsStrip(day);
    const gap = targetAt(strip, "10:30");
    expect(strip.targets[gap]?.kind).toBe("uncovered");
    expect(stripStretch(strip.targets, stripSpanBounds(day), gap, gap)).toEqual({
      startMs: Date.parse(at("10:15")), endMs: Date.parse(at("11:00")), spanIndexes: [],
    });
  });

  it("never selects a watcher seam, and a seam doesn't split a band", () => {
    const spans = [active("08:00", "09:00", "Calendar"), seam("09:00"),
      { ...active("09:00", "10:00", "Code Studio"), start: new Date(Date.parse(at("09:00")) + 1).toISOString(), durationMs: 60 * MINUTE - 1 }];
    const strip = intervalsStrip(spans);
    const bounds = stripSpanBounds(spans);
    const stretch = stripStretch(strip.targets, bounds, targetAt(strip, "08:30"), targetAt(strip, "09:30"));
    expect(stretch?.spanIndexes).toEqual([0, 2]);
    const selected = new Set(stretch?.spanIndexes);
    expect(selectionBands(bounds, (index) => selected.has(index))).toHaveLength(1);
  });

  it("treats a folded 400 ms gap like a seam so a stretch counts two intervals and makes one band (#163)", () => {
    const gap: EditedTimelineSpan = {
      ...unknown("09:10", "09:10"),
      end: new Date(Date.parse(at("09:10")) + 400).toISOString(),
      durationMs: 400,
    };
    const spans = [
      active("09:00", "09:10", "Notebook"),
      gap,
      { ...active("09:10", "09:20", "Terminal"), start: gap.end, durationMs: 10 * MINUTE - 400 },
    ];
    const overview = dayOverview(spans, "UTC");
    if (!overview) throw new Error("No overview");
    const strip = dayStripTargets(overview, intervalStripRows(spans, 1000));
    const bounds = stripSpanBounds(spans, 1000);
    const stretch = stripStretch(strip.targets, bounds, targetAt(strip, "09:05"), targetAt(strip, "09:15"));
    expect(stretch?.spanIndexes).toEqual([0, 2]);
    const selected = new Set(stretch?.spanIndexes);
    expect(selectionBands(bounds, (index) => selected.has(index))).toEqual([
      { startMs: Date.parse(at("09:00")), endMs: Date.parse(at("09:20")) },
    ]);
    // With foldBelowMs = 0 (Show gaps), the 400 ms gap is selected as a third interval.
    const unfoldedBounds = stripSpanBounds(spans, 0);
    expect(
      stripStretch(intervalsStrip(spans).targets, unfoldedBounds, targetAt(intervalsStrip(spans), "09:05"), targetAt(intervalsStrip(spans), "09:15"))?.spanIndexes,
    ).toEqual([0, 1, 2]);
  });

  it("ends a band at an unselected interval", () => {
    const spans = stripSpanBounds(day);
    const selected = new Set([0, 2, 3]);
    expect(selectionBands(spans, (index) => selected.has(index))).toEqual([
      { startMs: Date.parse(at("08:40")), endMs: Date.parse(at("09:00")) },
      { startMs: Date.parse(at("09:55")), endMs: Date.parse(at("10:15")) },
    ]);
  });

  it("takes whole sessions, with the flicker the Sessions list folds into the next one", () => {
    const flicker = { ...unknown("11:00", "11:00"), end: new Date(Date.parse(at("11:00")) + 400).toISOString(), durationMs: 400 };
    const spans = [
      ...day.slice(0, 4),
      active("10:30", "11:00", "Notebook"),
      flicker,
      { ...active("11:00", "12:10", "Team Chat"), start: flicker.end, durationMs: 70 * MINUTE - 400 },
    ];
    const overview = dayOverview(spans, "UTC");
    if (!overview) throw new Error("No overview");
    const strip = dayStripTargets(overview, sessionStripRows(foldSessionGaps(reviewSessions(spans, "2026-03-09", EMPTY_ORGANIZATION_FILTER))));
    const bounds = stripSpanBounds(spans);
    const first = targetAt(strip, "08:45");
    const last = targetAt(strip, "11:30");
    expect(strip.targets[first]?.kind).toBe("session");
    expect(strip.targets[last]?.kind).toBe("session");
    expect(stripStretch(strip.targets, bounds, first, last)?.spanIndexes).toEqual([0, 1, 2, 3, 4, 5, 6]);
    // The separator alone takes its idle and unknown time, and nothing from the sessions either side.
    const separator = strip.targets.findIndex((target) => target.kind === "gap");
    expect(stripStretch(strip.targets, bounds, separator, separator)?.spanIndexes).toEqual([2, 3]);
  });

  it("selects and paints a dense day quickly", () => {
    const start = Date.parse(at("00:00"));
    const spans: EditedTimelineSpan[] = Array.from({ length: 20_000 }, (_, index) => {
      const from = new Date(start + index * 4000).toISOString();
      const to = new Date(start + index * 4000 + 3000).toISOString();
      return { start: from, end: to, durationMs: 3000, continuesBefore: false, continuesAfter: false, kind: "active", app: `App ${String(index % 7)}`, sources: [] };
    });
    const strip = intervalsStrip(spans);
    const bounds = stripSpanBounds(spans);
    const began = performance.now();
    for (let move = 0; move < 20; move += 1) {
      const stretch = stripStretch(strip.targets, bounds, 0, strip.targets.length - 1 - move);
      const selected = new Set(stretch?.spanIndexes);
      selectionBands(bounds, (index) => selected.has(index));
    }
    expect(performance.now() - began).toBeLessThan(500);
  });
});

describe("Day strip selection text (#156)", () => {
  const spans = stripSpanBounds(day);
  const options = { zone: "UTC", localDate: "2026-03-09" };

  it("counts intervals and active time", () => {
    const summary = describeStripSelection({ startMs: Date.parse(at("08:40")), endMs: Date.parse(at("10:05")) }, [0, 1, 2], spans, options);
    expect(summary).toEqual({
      time: "08:40 – 10:05",
      intervals: 3,
      activityMs: 75 * MINUTE,
      detail: "3 intervals · 1h 15m active",
      status: "3 intervals selected, 08:40 to 10:05, 1h 15m active",
    });
  });

  it("says how many selected intervals the filter hides", () => {
    const summary = describeStripSelection({ startMs: Date.parse(at("08:40")), endMs: Date.parse(at("09:55")) }, [0, 1], spans,
      { ...options, outsideFilter: 1 });
    expect(summary.status).toBe("2 intervals selected, 08:40 to 09:55, 1h 15m active, 1 outside the filter");
  });

  it("reads one interval, time with no activity and a stretch with nothing recorded", () => {
    expect(describeStripSelection({ startMs: Date.parse(at("10:05")), endMs: Date.parse(at("10:15")) }, [3], spans, options))
      .toMatchObject({ detail: "1 interval", status: "1 interval selected, 10:05 to 10:15" });
    expect(describeStripSelection({ startMs: Date.parse(at("10:15")), endMs: Date.parse(at("11:00")) }, [], spans, options))
      .toMatchObject({ detail: "Nothing recorded", status: "Nothing recorded from 10:15 to 11:00" });
  });

  it("reads a stretch that ends at midnight as 24:00, as the list does", () => {
    const late = describeStripSelection({ startMs: Date.parse(at("22:00")), endMs: Date.parse(at("00:00", "2026-03-10")) }, [], [], options);
    expect(late.time).toBe("22:00 – 24:00");
  });

  it("says which occurrence of a repeated hour it means", () => {
    // Amsterdam repeats 02:00-03:00 on 2026-10-25. 00:30Z is 02:30 summer time and 01:30Z is 02:30 winter time.
    const repeated = describeStripSelection(
      { startMs: Date.parse("2026-10-25T00:30:00Z"), endMs: Date.parse("2026-10-25T01:30:00Z") }, [], [],
      { zone: "Europe/Amsterdam", localDate: "2026-10-25" },
    );
    expect(repeated.time).toBe("02:30 (earlier) – 02:30 (later)");
  });
});
