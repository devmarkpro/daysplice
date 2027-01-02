import { describe, expect, it } from "vitest";
import {
  dayOverview,
  dayStripTargets,
  describeStripTarget,
  EMPTY_ORGANIZATION_FILTER,
  foldSessionGaps,
  intervalStripRows,
  reviewSessions,
  sessionStripRows,
  type ActiveObservedSpan,
  type DescribeStripOptions,
  type EditedTimelineSpan,
} from "../../src/domain/index.ts";

const MINUTE = 60_000;
const at = (time: string, date = "2026-03-09") => `${date}T${time}:00.000Z`;
function bounds(from: string, to: string) {
  return { start: at(from), end: at(to), durationMs: Date.parse(at(to)) - Date.parse(at(from)), continuesBefore: false, continuesAfter: false };
}
function active(from: string, to: string, app: string, organization: { projectId?: string; categoryId?: string } = {}): ActiveObservedSpan {
  return { ...bounds(from, to), kind: "active", app, sources: [], ...organization };
}
function idle(from: string, to: string): EditedTimelineSpan {
  return { ...bounds(from, to), kind: "idle", sourceEventIds: [] };
}
function unknown(from: string, to: string): EditedTimelineSpan {
  return { ...bounds(from, to), kind: "unknown", reason: "missing-window-data", sources: [], sourceEventIds: [] };
}

const names = {
  categories: new Map([["cat-development", "Development"]]),
  projects: new Map([["proj-atlas", "Atlas"]]),
};
const options = (input: DescribeStripOptions["input"] = "pointer"): DescribeStripOptions =>
  ({ zone: "UTC", localDate: "2026-03-09", filter: EMPTY_ORGANIZATION_FILTER, names, input });

// 08:40 to 12:10 with a break that nothing covers, on a strip widened to 08:30-12:30 with half-hour labels.
const day = [
  active("08:40", "09:00", "Calendar"),
  active("09:00", "09:55", "Code Studio", { projectId: "proj-atlas", categoryId: "cat-development" }),
  idle("09:55", "10:05"),
  unknown("10:05", "10:15"),
  active("11:00", "12:10", "Team Chat"),
];

function stripFor(spans: readonly EditedTimelineSpan[], zone = "UTC") {
  const overview = dayOverview(spans, zone);
  if (!overview) throw new Error("No overview");
  return { overview, strip: dayStripTargets(overview) };
}

describe("Day strip targets (#145)", () => {
  it("makes one target per interval and an uncovered target for each stretch with nothing recorded", () => {
    const { overview, strip } = stripFor(day);
    expect(overview.startMs).toBe(Date.parse(at("08:30")));
    expect(overview.endMs).toBe(Date.parse(at("12:30")));
    expect(strip.targets.map((target) => [target.kind, target.spanIndex])).toEqual([
      ["uncovered", 0], ["interval", 0], ["interval", 1], ["interval", 2], ["interval", 3], ["uncovered", 4],
      ["interval", 4], ["uncovered", 4],
    ]);
    const [leading] = strip.targets;
    expect(leading).toMatchObject({ leadsTo: "first", landMs: Date.parse(at("08:40")) });
    expect(strip.targets[5]).toMatchObject({ leadsTo: "next", landMs: Date.parse(at("11:00")) });
    expect(strip.targets.at(-1)).toMatchObject({ leadsTo: "last", landMs: Date.parse(at("11:00")) });
    expect(strip.stops).toEqual([1, 2, 3, 4, 6]);
  });

  it("hit tests by instant, so a boundary belongs to the interval that starts there", () => {
    const { overview, strip } = stripFor(day);
    const fractionOf = (time: string) => (Date.parse(at(time)) - overview.startMs) / (overview.endMs - overview.startMs);
    expect(strip.targets[strip.targetAt(fractionOf("09:00"))]?.spanIndex).toBe(1);
    expect(strip.targets[strip.targetAt(fractionOf("08:59"))]?.spanIndex).toBe(0);
    expect(strip.targets[strip.targetAt(fractionOf("10:30"))]).toMatchObject({ kind: "uncovered", spanIndex: 4 });
    expect(strip.targetAt(0)).toBe(0);
    expect(strip.targetAt(1)).toBe(strip.targets.length - 1);
  });

  it("steps the keyboard through intervals and by label, and maps a gap to the activity it leads to", () => {
    const { strip } = stripFor(day);
    // Labels sit every half hour from 08:30. Stops are Calendar, Code Studio, Idle, Unknown and Team Chat.
    expect(strip.stepByLabel(0, 1)).toBe(1);
    expect(strip.stepByLabel(1, 1)).toBe(2);
    expect(strip.stepByLabel(2, 1)).toBe(3);
    expect(strip.stepByLabel(3, 1)).toBe(4);
    // 10:30 would land on Team Chat again, so Page Up keeps going to the 10:00 label.
    expect(strip.stepByLabel(4, -1)).toBe(3);
    expect(strip.stepByLabel(1, -1)).toBe(0);
    expect(strip.stepByLabel(0, -1)).toBe(0);
    expect(strip.stepByLabel(4, 1)).toBe(4);
    expect(strip.stopFor(5)).toBe(4);
    expect(strip.stopAt(Date.parse(at("09:30")))).toBe(1);
    expect(strip.stopAt(Date.parse(at("10:30")))).toBe(4);
    expect(strip.stopAt(Date.parse(at("12:20")))).toBe(4);
    expect(strip.stopFor(0)).toBe(0);
    expect(strip.stopFor(7)).toBe(4);
  });

  it("skips watcher seams as keyboard stops", () => {
    const seam = { ...unknown("09:00", "09:00"), end: new Date(Date.parse(at("09:00")) + 1).toISOString(), durationMs: 1 };
    const spans = [active("08:00", "09:00", "Calendar"), seam, { ...active("09:00", "10:00", "Code Studio"), start: seam.end, durationMs: 60 * MINUTE - 1 }];
    const { strip } = stripFor(spans);
    expect(strip.targets.map((target) => target.kind)).toEqual(["interval", "interval", "interval"]);
    expect(strip.stops).toEqual([0, 2]);
    expect(strip.stopFor(1)).toBe(1);
  });

  it("uses the folded Sessions rows: sessions, one separator per gap and no separator for sub-second gaps", () => {
    const flicker = { ...unknown("11:00", "11:00"), end: new Date(Date.parse(at("11:00")) + 400).toISOString(), durationMs: 400 };
    const spans = [
      ...day.slice(0, 4),
      { ...active("10:15", "11:00", "Notebook") },
      flicker,
      { ...active("11:00", "12:10", "Team Chat"), start: flicker.end, durationMs: 70 * MINUTE - 400 },
    ];
    const rows = sessionStripRows(foldSessionGaps(reviewSessions(spans, "2026-03-09", EMPTY_ORGANIZATION_FILTER)));
    const { overview } = stripFor(spans);
    const strip = dayStripTargets(overview, rows);
    const kinds = strip.targets.map((target) => target.kind);
    // Idle 09:55-10:05 and Unknown 10:05-10:15 fold into one separator.
    expect(kinds.filter((kind) => kind === "gap")).toHaveLength(1);
    const gap = strip.targets.find((target) => target.kind === "gap");
    expect(gap).toMatchObject({ startMs: Date.parse(at("09:55")), endMs: Date.parse(at("10:15")), spanIndex: 2 });
    if (!gap) throw new Error("No gap target");
    expect(describeStripTarget(gap, spans, options(), { kind: "gap", parts: [
      { kind: "idle", durationMs: 10 * MINUTE }, { kind: "unknown", durationMs: 10 * MINUTE },
    ] }).title).toBe("Idle 10m · Unknown 10m");
    // The 400 ms flicker has no separator, so pointing at it finds the session that follows.
    const flickerTarget = strip.targets[strip.targetAt((Date.parse(at("11:00")) + 200 - overview.startMs) / (overview.endMs - overview.startMs))];
    expect(flickerTarget?.kind).toBe("session");
    expect(flickerTarget?.landMs).toBe(Date.parse(flicker.end));
    expect(kinds).not.toContain("interval");
  });

  it("keeps a real hole as nothing recorded when a folded flicker only touches one side of it", () => {
    const flicker = { ...unknown("10:00", "10:00"), end: new Date(Date.parse(at("10:00")) + 400).toISOString(), durationMs: 400 };
    const spans = [active("09:00", "10:00", "Calendar"), flicker, active("11:00", "12:00", "Team Chat")];
    const rows = sessionStripRows(foldSessionGaps(reviewSessions(spans, "2026-03-09", EMPTY_ORGANIZATION_FILTER)));
    const { strip } = stripFor(spans);
    const inner = dayStripTargets(stripFor(spans).overview, rows).targets;
    expect(inner.map((target) => target.kind)).toEqual(["session", "uncovered", "session"]);
    expect(inner[0]?.endMs).toBe(Date.parse(flicker.end));
    expect(inner[1]).toMatchObject({ startMs: Date.parse(flicker.end), endMs: Date.parse(at("11:00")), leadsTo: "next" });
    expect(strip.targets).toHaveLength(4);
  });

  it("lands the padding after the end on the final session slice when a Work Block splits the last capture", () => {
    const spans = [active("09:05", "10:55", "Code Studio")];
    const { overview } = stripFor(spans);
    // Both sessions point at the same capture, as a Work Block boundary at 10:00 splits it.
    const strip = dayStripTargets(overview, [
      { kind: "session", startMs: Date.parse(at("09:05")), endMs: Date.parse(at("10:00")), first: 0 },
      { kind: "session", startMs: Date.parse(at("10:00")), endMs: Date.parse(at("10:55")), first: 0 },
    ]);
    expect(strip.targets.at(-1)).toMatchObject({ kind: "uncovered", leadsTo: "last", spanIndex: 0, landMs: Date.parse(at("10:00")) });
  });

  it("builds targets for a dense day in linear time", () => {
    // 20,000 two-second captures, each followed by two seconds with nothing recorded, fill 22 hours.
    const base = Date.parse(at("00:00"));
    const spans = Array.from({ length: 20_000 }, (_, index) => {
      const startMs = base + index * 4000;
      return { ...active("00:00", "00:01", "Studio"), start: new Date(startMs).toISOString(),
        end: new Date(startMs + 2000).toISOString(), durationMs: 2000 };
    });
    const overview = dayOverview(spans, "UTC");
    if (!overview) throw new Error("No overview");
    const rows = spans.map((span, index) => ({ kind: "session" as const, startMs: Date.parse(span.start), endMs: Date.parse(span.end), first: index }));
    const started = performance.now();
    const strip = dayStripTargets(overview, rows);
    expect(performance.now() - started).toBeLessThan(500);
    expect(strip.targets.filter((target) => target.kind === "uncovered" && target.leadsTo === "next")).toHaveLength(19_999);
  });

  it("keeps true positions across a fall-back day, where the strip holds 25 hours", () => {
    const spans = [active("04:00", "06:00", "Calendar", {}), active("06:00", "07:30", "Code Studio")].map((span) => ({
      ...span, start: span.start.replace("2026-03-09", "2026-11-01"), end: span.end.replace("2026-03-09", "2026-11-01"),
    }));
    const { overview, strip } = stripFor(spans, "America/New_York");
    const [first, second] = strip.targets.filter((target) => target.kind === "interval");
    // 01:00 EDT to 01:00 EST is the repeated hour, and the second capture starts after it.
    expect(second?.from).toBeCloseTo((Date.parse("2026-11-01T06:00:00Z") - overview.startMs) / (overview.endMs - overview.startMs), 10);
    expect(first?.to).toBe(second?.from);
    expect(strip.targets[strip.targetAt(second?.from ?? 0)]).toBe(second);
    // 06:00 UTC is 01:00 EST, the second 01:00 of the day, and the readout says which one.
    if (!second) throw new Error("No second target");
    const readout = describeStripTarget(second, spans, { ...options(), zone: "America/New_York", localDate: "2026-11-01" });
    expect(readout.time).toBe("01:00 (later) – 02:30 · 1h 30m");
  });

  it("folds short Unknown gaps out of Intervals strip rows, lands jumps on the next shown row and skips stops (#163)", () => {
    const gap = {
      ...unknown("09:10", "09:10"),
      end: new Date(Date.parse(at("09:10")) + 400).toISOString(),
      durationMs: 400,
    };
    const midnightSeam = {
      ...unknown("09:20", "09:20"),
      start: "2026-03-09T23:59:59.999Z",
      end: "2026-03-10T00:00:00.000Z",
      durationMs: 1,
      continuesAfter: true,
    };
    const spans: EditedTimelineSpan[] = [
      active("09:00", "09:10", "Notebook"),
      gap,
      {
        ...active("09:10", "09:20", "Terminal"),
        start: gap.end,
        durationMs: 10 * MINUTE - 400,
      },
      midnightSeam,
    ];
    const overview = dayOverview(spans, "UTC");
    if (!overview) throw new Error("No overview");
    const rows = intervalStripRows(spans, 1000);
    // The 400 ms gap folds; the midnight continuation seam stays as a row with seam: true.
    expect(rows.map((row) => [row.kind, row.first, row.seam])).toEqual([
      ["interval", 0, false],
      ["interval", 2, false],
      ["interval", 3, true],
    ]);
    const strip = dayStripTargets(overview, rows);
    const intervalTargets = strip.targets.filter((target) => target.kind === "interval");
    expect(intervalTargets.map((target) => target.spanIndex)).toEqual([0, 2, 3]);
    // Pointing inside the 400 ms folded gap hits Terminal and lands at Terminal's start.
    const insideGap = (Date.parse(at("09:10")) + 200 - overview.startMs) / (overview.endMs - overview.startMs);
    const landed = strip.targets[strip.targetAt(insideGap)];
    expect(landed).toMatchObject({ kind: "interval", spanIndex: 2, landMs: Date.parse(gap.end) });
    // Keyboard stops skip both the folded gap and the kept midnight watcher seam.
    expect(strip.stops.map((stop) => strip.targets[stop]?.spanIndex)).toEqual([0, 2]);

    // At a 10 s fold limit, a 4 s folded gap before an 8 s capture must not inflate the readout's duration.
    const shortSpans: EditedTimelineSpan[] = [
      { ...active("09:00", "09:00", "Notebook"), end: "2026-03-09T09:00:08.000Z", durationMs: 8_000 },
      { ...unknown("09:00", "09:00"), start: "2026-03-09T09:00:08.000Z", end: "2026-03-09T09:00:12.000Z", durationMs: 4_000 },
      { ...active("09:00", "09:00", "Terminal"), start: "2026-03-09T09:00:12.000Z", end: "2026-03-09T09:00:20.000Z", durationMs: 8_000 },
    ];
    const shortOverview = dayOverview(shortSpans, "UTC");
    if (!shortOverview) throw new Error("No overview");
    const shortStrip = dayStripTargets(shortOverview, intervalStripRows(shortSpans, 10_000));
    const terminalTarget = shortStrip.targets.find((target) => target.kind === "interval" && target.spanIndex === 2);
    if (!terminalTarget) throw new Error("No terminal target");
    expect(describeStripTarget(terminalTarget, shortSpans, options())).toMatchObject({
      title: "Terminal",
      time: "09:00 – 09:00 · 8s",
    });
  });
});

describe("Day strip readout (#145)", () => {
  it("names an interval with its assignment, times and what a click does", () => {
    const { strip } = stripFor(day);
    const target = strip.targets[2];
    if (!target) throw new Error("No target");
    expect(describeStripTarget(target, day, options())).toEqual({
      title: "Code Studio",
      detail: "Atlas · Development",
      time: "09:00 – 09:55 · 55m",
      outsideFilter: false,
      hint: "Click to jump",
      spoken: "Code Studio, 09:00 to 09:55, 55m, Atlas · Development",
    });
    expect(describeStripTarget(target, day, options("keyboard")).hint).toBe("Press Enter to jump");
    expect(describeStripTarget(target, day, options("touch")).hint).toBe("");
    // Where the strip can select, the pointer hint says so (#156). The keyboard hint lives in its description.
    expect(describeStripTarget(target, day, { ...options(), selectable: true }).hint).toBe("Click to jump, drag to select");
    expect(describeStripTarget(target, day, { ...options("keyboard"), selectable: true }).hint).toBe("Press Enter to jump");
    const gap = strip.targets[5];
    if (!gap) throw new Error("No gap");
    expect(describeStripTarget(gap, day, { ...options(), selectable: true }).hint)
      .toBe("Click to jump to the next activity, drag to select");
  });

  it("reads clock times to the minute, as the rest of Day shows durations", () => {
    const spans = [{ ...active("09:00", "09:10", "Code Studio"), start: "2026-03-09T09:00:41.000Z", end: "2026-03-09T09:07:12.000Z", durationMs: 391_000 }];
    const { strip } = stripFor(spans);
    const target = strip.targets.find((item) => item.kind === "interval");
    if (!target) throw new Error("No interval");
    expect(describeStripTarget(target, spans, options()).time).toBe("09:00 – 09:07 · 7m");
  });

  it("says when the filter hides an interval and names gaps and uncovered stretches", () => {
    const { strip } = stripFor(day);
    const [leading, calendar, , idleTarget, unknownTarget, lunch] = strip.targets;
    if (!leading || !calendar || !idleTarget || !unknownTarget || !lunch) throw new Error("Missing targets");
    const filtered = { ...options(), filter: { projectId: "proj-atlas", categoryId: null } };
    expect(describeStripTarget(calendar, day, filtered)).toMatchObject({ detail: "Unassigned", outsideFilter: true });
    expect(describeStripTarget(calendar, day, filtered).spoken).toBe("Calendar, 08:40 to 09:00, 20m, Unassigned, outside the filter");
    expect(describeStripTarget(idleTarget, day, options())).toMatchObject({ title: "Idle", detail: "", time: "09:55 – 10:05 · 10m" });
    expect(describeStripTarget(unknownTarget, day, options()).title).toBe("Unknown");
    expect(describeStripTarget(lunch, day, options())).toMatchObject({
      title: "Nothing recorded", time: "10:15 – 11:00 · 45m", hint: "Click to jump to the next activity",
    });
    const trailing = strip.targets.at(-1);
    if (!trailing) throw new Error("No trailing target");
    expect(describeStripTarget(trailing, day, options())).toMatchObject({
      title: "After the last activity", time: "12:10 – 12:30", hint: "Click to jump to the last activity",
    });
    expect(describeStripTarget(leading, day, options("keyboard"))).toMatchObject({
      title: "Before the first activity", time: "08:30 – 08:40 · 10m", hint: "Press Enter to jump to the first activity",
    });
  });

  it("labels a manual entry and a session by its leading tool and active time", () => {
    const entry: EditedTimelineSpan = {
      ...bounds("13:00", "13:30"), kind: "manual-entry", entryId: "entry-1", entryKind: "manual", label: "Design review",
      note: "", originalStart: at("13:00"), originalEnd: at("13:30"), hiddenSpanId: null, sourceAnchors: [],
      sourceStatus: "none", categoryId: "cat-development",
    };
    const spans = [...day, entry];
    const { strip } = stripFor(spans);
    const entryTarget = strip.targets.find((target) => target.spanIndex === 5 && target.kind === "interval");
    if (!entryTarget) throw new Error("No entry target");
    expect(describeStripTarget(entryTarget, spans, options())).toMatchObject({ title: "Design review", detail: "Manual entry · Development" });

    const session = {
      kind: "session" as const,
      tools: [{ span: day[1] as EditedTimelineSpan }, { span: day[0] as EditedTimelineSpan }],
      categories: [{ span: day[1] as EditedTimelineSpan }],
      totals: { active: 75 * MINUTE, matching: 75 * MINUTE },
      firstSpan: day[0] as EditedTimelineSpan,
    };
    const sessionTarget = { ...entryTarget, kind: "session" as const, startMs: Date.parse(at("08:40")), endMs: Date.parse(at("10:05")) };
    expect(describeStripTarget(sessionTarget, spans, options(), session)).toMatchObject({
      title: "Code Studio + 1 more", detail: "Atlas · Development", time: "08:40 – 10:05 · 1h 15m active",
    });
    expect(describeStripTarget(sessionTarget, spans, options(), { ...session, label: "Atlas timeline" }).title).toBe("Atlas timeline");
  });
});
