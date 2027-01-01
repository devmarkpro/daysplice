import { describe, expect, it } from "vitest";
import {
  EMPTY_ORGANIZATION_FILTER,
  foldSessionGaps,
  LONG_SESSION_GAP_MS,
  reviewSessions,
  type CapturedWorkBlock,
  type EditedTimelineSpan,
  type SessionGap,
} from "../../src/domain/index.ts";

const date = "2026-03-09";
const dayStart = Date.parse(`${date}T00:00:00Z`);
const MINUTE = 60_000;
const iso = (ms: number) => new Date(dayStart + ms).toISOString();
const at = (hours: number, minutes = 0, seconds = 0, ms = 0) =>
  ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;

function bounds(from: number, to: number) {
  return { start: iso(from), end: iso(to), durationMs: to - from, continuesBefore: false, continuesAfter: false };
}
const active = (from: number, to: number, app = "Code Studio"): EditedTimelineSpan => ({
  ...bounds(from, to),
  kind: "active",
  app,
  sources: [],
});
const idle = (from: number, to: number): EditedTimelineSpan => ({ ...bounds(from, to), kind: "idle", sourceEventIds: [] });
const unknown = (from: number, to: number): EditedTimelineSpan => ({
  ...bounds(from, to),
  kind: "unknown",
  reason: "missing-window-data",
  sources: [],
  sourceEventIds: [],
});
const savedEntry = (from: number, to: number): EditedTimelineSpan => ({
  ...bounds(from, to),
  kind: "manual-entry",
  entryId: "entry-1",
  entryKind: "manual",
  label: "Design review",
  note: "",
  originalStart: iso(from),
  originalEnd: iso(to),
  hiddenSpanId: null,
  sourceAnchors: [],
  sourceStatus: "none",
});
const hidden = (from: number, to: number): EditedTimelineSpan => ({
  ...bounds(from, to),
  kind: "hidden",
  hiddenSpanId: "hidden-1",
  reason: "deleted",
  linkedEntryId: null,
  originalStart: iso(from),
  originalEnd: iso(to),
  sourceAnchors: [],
  sourceStatus: "none",
});

function feed(spans: readonly EditedTimelineSpan[], workBlocks?: readonly CapturedWorkBlock[]) {
  return foldSessionGaps(
    reviewSessions(spans, date, EMPTY_ORGANIZATION_FILTER, workBlocks ? { workBlocks } : undefined),
  );
}
const gaps = (items: ReturnType<typeof feed>) => items.filter((item): item is SessionGap => item.kind === "gap");
const shape = (items: ReturnType<typeof feed>) => items.map((item) => item.kind).join(" ");

describe("fold gaps between Day sessions", () => {
  it("shows a short break as one separator between two sessions", () => {
    const items = feed([active(at(9), at(10)), idle(at(10), at(10, 13)), active(at(10, 13), at(11))]);
    expect(shape(items)).toBe("session gap session");
    const [gap] = gaps(items);
    expect(gap?.parts).toEqual([{ kind: "idle", durationMs: 13 * MINUTE }]);
    expect(gap?.start).toBe(iso(at(10)));
    expect(gap?.end).toBe(iso(at(10, 13)));
    expect(gap?.long).toBe(false);
  });

  it("joins adjacent Idle and Unknown gaps and names each kind that lasts a second", () => {
    const items = feed([
      active(at(9), at(10)),
      idle(at(10), at(10, 12)),
      unknown(at(10, 12), at(10, 12, 19)),
      idle(at(10, 12, 19), at(10, 15, 19)),
      active(at(10, 15, 19), at(11)),
    ]);
    expect(shape(items)).toBe("session gap session");
    const [gap] = gaps(items);
    expect(gap?.parts).toEqual([
      { kind: "idle", durationMs: 15 * MINUTE },
      { kind: "unknown", durationMs: 19_000 },
    ]);
    expect(gap?.chapterKeys).toHaveLength(3);
    expect(gap?.members).toHaveLength(3);
  });

  it("gives a sub-second Unknown gap between sessions no separator", () => {
    const spans = [active(at(9), at(10)), unknown(at(10), at(10, 0, 0, 400)), active(at(10, 0, 0, 400), at(11), "Mail Desk")];
    const items = feed(spans);
    expect(shape(items)).toBe("session session");
    expect(gaps(items)).toHaveLength(0);
  });

  it("keeps sub-second Unknown time inside an Idle separator without naming it", () => {
    const items = feed([
      active(at(5), at(5, 37)),
      idle(at(5, 37), at(5, 52)),
      unknown(at(5, 52), at(5, 52, 0, 300)),
      idle(at(5, 52, 0, 300), at(5, 56)),
      active(at(5, 56), at(6)),
    ]);
    const [gap] = gaps(items);
    expect(gaps(items)).toHaveLength(1);
    expect(gap?.unknownMs).toBe(300);
    expect(gap?.parts.map((part) => part.kind)).toEqual(["idle"]);
  });

  it("marks a break of an hour or more as long, including the night before the first session", () => {
    const items = feed([
      idle(at(0), at(4, 12)),
      active(at(4, 12), at(5)),
      idle(at(5), at(5, 59, 59, 999)),
      active(at(5, 59, 59, 999), at(7)),
      idle(at(7), at(8)),
    ]);
    expect(shape(items)).toBe("gap session gap session gap");
    expect(gaps(items).map((gap) => gap.long)).toEqual([true, false, true]);
    expect(gaps(items)[2]?.idleMs).toBe(LONG_SESSION_GAP_MS);
  });

  it("names a gap after its longer kind", () => {
    const [gap] = gaps(feed([active(at(9), at(10)), idle(at(10), at(10, 1)), unknown(at(10, 1), at(10, 20)), active(at(10, 20), at(11))]));
    expect(gap?.parts.map((part) => part.kind)).toEqual(["unknown", "idle"]);
  });

  it("keeps Hidden spans as their own rows and never merges gaps across them", () => {
    const items = feed([
      active(at(9), at(10)),
      idle(at(10), at(10, 5)),
      hidden(at(10, 5), at(10, 20)),
      idle(at(10, 20), at(10, 30)),
      active(at(10, 30), at(11)),
    ]);
    expect(shape(items)).toBe("session gap session gap session");
  });

  it("keeps a saved entry as its own row and never merges gaps across it", () => {
    const items = feed([
      active(at(9), at(10)),
      idle(at(10), at(10, 5)),
      savedEntry(at(10, 5), at(10, 20)),
      idle(at(10, 20), at(10, 30)),
      active(at(10, 30), at(11)),
    ]);
    expect(shape(items)).toBe("session gap session gap session");
  });

  it("gives a gap where no kind reaches a second no separator", () => {
    const items = feed([
      active(at(9), at(10)),
      idle(at(10), at(10, 0, 0, 600)),
      unknown(at(10, 0, 0, 600), at(10, 0, 1, 200)),
      active(at(10, 0, 1, 200), at(11), "Mail Desk"),
    ]);
    expect(shape(items)).toBe("session session");
  });

  it("keeps a Work Block with Idle time as a session", () => {
    const block: CapturedWorkBlock = {
      id: "block-1",
      deviceId: "workstation-alpha",
      label: "",
      note: "",
      start: iso(at(9)),
      end: iso(at(11)),
      projectMode: "inherit",
      projectId: null,
      categoryMode: "inherit",
      categoryId: null,
      hidden: false,
      evidenceFingerprint: null,
      createdAt: iso(at(12)),
      updatedAt: iso(at(12)),
    };
    const items = feed([active(at(9), at(10)), idle(at(10), at(10, 20)), active(at(10, 20), at(11)), idle(at(11), at(11, 30))], [block]);
    expect(shape(items)).toBe("session gap");
    expect(gaps(items)[0]?.start).toBe(iso(at(11)));
  });

  it("drops a watcher seam that starts the day and keeps every member once", () => {
    const spans = [
      unknown(at(0), at(0, 0, 0, 1)),
      active(at(0, 0, 0, 1), at(1)),
      idle(at(1), at(1, 10)),
      active(at(1, 10), at(2)),
    ];
    const groups = reviewSessions(spans, date, EMPTY_ORGANIZATION_FILTER);
    const items = foldSessionGaps(groups);
    expect(shape(items)).toBe("session gap session");
    const shown = items.flatMap((item) => (item.kind === "gap" ? item.members : item.group.members)).length;
    const dropped = groups.flatMap((group) => group.members).length - shown;
    expect(dropped).toBe(1);
  });

  it("points the landing index past the gap's last span", () => {
    const groups = reviewSessions(
      [active(at(9), at(10)), idle(at(10), at(10, 5)), unknown(at(10, 5), at(10, 6)), active(at(10, 6), at(11))],
      date,
      EMPTY_ORGANIZATION_FILTER,
    );
    const [gap] = gaps(foldSessionGaps(groups));
    expect(gap?.storyEnd).toBe(3);
    expect(gap?.key).toBe(iso(at(10)));
  });
});
