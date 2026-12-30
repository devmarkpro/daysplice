import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  parseSyntheticActivityDatasetV1,
  type SyntheticAfkEventV1,
  type SyntheticWindowEventV1,
} from "../../src/contracts/index.ts";

const FIXTURE_PATH = path.resolve(process.cwd(), "fixtures/synthetic/dense-week.v1.json");

const FORBIDDEN_PERSONAL_DATA_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\/Users\/[^/\s]+/,
  /\/home\/[^/\s]+/,
  /[A-Z]:\\Users\\[^\\\s]+/i,
  /https?:\/\/(?!example\.invalid\b)/i,
];

function getLocalDate(instantMs: number, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instantMs));
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  return `${byType.get("year") ?? ""}-${byType.get("month") ?? ""}-${byType.get("day") ?? ""}`;
}

function listDatesInclusive(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const [startYear, startMonth, startDay] = startDate.split("-").map(Number);
  const [endYear, endMonth, endDay] = endDate.split("-").map(Number);
  let cursor = Date.UTC(startYear ?? 0, (startMonth ?? 1) - 1, startDay ?? 1);
  const end = Date.UTC(endYear ?? 0, (endMonth ?? 1) - 1, endDay ?? 1);

  while (cursor <= end) {
    dates.push(new Date(cursor).toISOString().slice(0, 10));
    cursor += 24 * 60 * 60 * 1000;
  }

  return dates;
}

function hasAnyOverlap(events: readonly (SyntheticWindowEventV1 | SyntheticAfkEventV1)[]): boolean {
  const sorted = [...events]
    .map((event) => ({
      startMs: Date.parse(event.timestamp),
      endMs: Date.parse(event.timestamp) + event.durationSeconds * 1000,
    }))
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);

  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (prev !== undefined && curr !== undefined && curr.startMs < prev.endMs) {
      return true;
    }
  }

  return false;
}

function hasAfkStatusConflict(events: readonly SyntheticAfkEventV1[]): boolean {
  const afkIntervals = events
    .filter((event) => event.data.status === "afk")
    .map((event) => ({
      startMs: Date.parse(event.timestamp),
      endMs: Date.parse(event.timestamp) + event.durationSeconds * 1000,
    }));
  const notAfkIntervals = events
    .filter((event) => event.data.status === "not-afk")
    .map((event) => ({
      startMs: Date.parse(event.timestamp),
      endMs: Date.parse(event.timestamp) + event.durationSeconds * 1000,
    }));

  return afkIntervals.some((afk) =>
    notAfkIntervals.some((active) => afk.startMs < active.endMs && afk.endMs > active.startMs),
  );
}

describe("synthetic dense week v1 JSON fixture", () => {
  const rawText = fs.readFileSync(FIXTURE_PATH, "utf8");
  const dataset = parseSyntheticActivityDatasetV1(JSON.parse(rawText));

  it("parses cleanly as a v1.0 synthetic 7-day multi-device dataset with zero personal data", () => {
    expect(dataset.contractVersion).toBe(CONTRACT_VERSION);
    expect(dataset.synthetic).toBe(true);

    for (const pattern of FORBIDDEN_PERSONAL_DATA_PATTERNS) {
      expect(rawText).not.toMatch(pattern);
    }

    const dates = listDatesInclusive(dataset.dateRange.startDate, dataset.dateRange.endDate);
    expect(dates).toHaveLength(7);
    expect(dataset.devices.length).toBeGreaterThanOrEqual(3);
    expect(dataset.devices.some((device) => device.afkBucketId === null)).toBe(true);
  });

  it("has unique event IDs within every bucket and positive durations", () => {
    for (const events of Object.values(dataset.windowEventsByBucket)) {
      const ids = new Set(events.map((event) => event.id));
      expect(ids.size).toBe(events.length);
      for (const event of events) {
        expect(event.durationSeconds).toBeGreaterThan(0);
      }
    }

    for (const events of Object.values(dataset.afkEventsByBucket)) {
      const ids = new Set(events.map((event) => event.id));
      expect(ids.size).toBe(events.length);
      for (const event of events) {
        expect(event.durationSeconds).toBeGreaterThan(0);
      }
    }
  });

  it("covers dense, sparse, empty, overlap, conflict, incomplete coverage, private title, long label, and midnight crossing cases", () => {
    const primaryWindowEvents =
      dataset.windowEventsByBucket["aw-watcher-window_workstation-alpha"] ?? [];
    const primaryAfkEvents = dataset.afkEventsByBucket["aw-watcher-afk_workstation-alpha"] ?? [];

    expect(primaryWindowEvents.length).toBeGreaterThanOrEqual(50);
    expect(primaryAfkEvents.length).toBeGreaterThanOrEqual(15);

    const weekDates = listDatesInclusive(dataset.dateRange.startDate, dataset.dateRange.endDate);
    const windowCountsByLocalDate = new Map<string, number>(weekDates.map((date) => [date, 0]));
    const anyEventCountsByLocalDate = new Map<string, number>(weekDates.map((date) => [date, 0]));

    let hasMidnightCrossing = false;
    let hasLongTitle = false;
    let hasPrivateTitle = false;
    let hasUncoveredWindow = false;

    for (const event of primaryWindowEvents) {
      const startMs = Date.parse(event.timestamp);
      const endMs = startMs + event.durationSeconds * 1000;
      const startDate = getLocalDate(startMs, dataset.reportingTimeZone);
      const endDate = getLocalDate(endMs - 1, dataset.reportingTimeZone);

      for (const coveredDate of listDatesInclusive(startDate, endDate)) {
        if (windowCountsByLocalDate.has(coveredDate)) {
          windowCountsByLocalDate.set(
            coveredDate,
            (windowCountsByLocalDate.get(coveredDate) ?? 0) + 1,
          );
        }
        if (anyEventCountsByLocalDate.has(coveredDate)) {
          anyEventCountsByLocalDate.set(
            coveredDate,
            (anyEventCountsByLocalDate.get(coveredDate) ?? 0) + 1,
          );
        }
      }
      if (startDate !== endDate) {
        hasMidnightCrossing = true;
      }
      if (event.data.title.length >= 80) {
        hasLongTitle = true;
      }
      if (/private/i.test(event.data.title)) {
        hasPrivateTitle = true;
      }

      const overlapsAnyAfk = primaryAfkEvents.some((afk) => {
        const afkStart = Date.parse(afk.timestamp);
        const afkEnd = afkStart + afk.durationSeconds * 1000;
        return afkStart < endMs && afkEnd > startMs;
      });
      if (!overlapsAnyAfk) {
        hasUncoveredWindow = true;
      }
    }

    for (const afk of primaryAfkEvents) {
      const startMs = Date.parse(afk.timestamp);
      const endMs = startMs + afk.durationSeconds * 1000;
      const startDate = getLocalDate(startMs, dataset.reportingTimeZone);
      const endDate = getLocalDate(endMs - 1, dataset.reportingTimeZone);

      for (const coveredDate of listDatesInclusive(startDate, endDate)) {
        if (anyEventCountsByLocalDate.has(coveredDate)) {
          anyEventCountsByLocalDate.set(
            coveredDate,
            (anyEventCountsByLocalDate.get(coveredDate) ?? 0) + 1,
          );
        }
      }
    }

    const dailyWindowCounts = [...windowCountsByLocalDate.values()];
    const dailyTotalCounts = [...anyEventCountsByLocalDate.values()];
    expect(Math.max(...dailyWindowCounts)).toBeGreaterThanOrEqual(15); // Dense day
    expect(dailyWindowCounts.some((count) => count > 0 && count <= 3)).toBe(true); // Sparse day
    expect(dailyTotalCounts.some((count) => count === 0)).toBe(true); // Empty day (no window or AFK overlap)

    expect(hasMidnightCrossing).toBe(true);
    expect(hasLongTitle).toBe(true);
    expect(hasPrivateTitle).toBe(true);
    expect(hasUncoveredWindow).toBe(true);
    expect(hasAnyOverlap(primaryWindowEvents)).toBe(true);
    expect(hasAfkStatusConflict(primaryAfkEvents)).toBe(true);
  });

  it("rejects non-synthetic flags, mismatched contract versions, and dangling bucket references", () => {
    expect(() =>
      parseSyntheticActivityDatasetV1({
        ...dataset,
        synthetic: false,
      }),
    ).toThrow();

    expect(() =>
      parseSyntheticActivityDatasetV1({
        ...dataset,
        contractVersion: "2.0",
      }),
    ).toThrow();

    expect(() =>
      parseSyntheticActivityDatasetV1({
        ...dataset,
        windowEventsByBucket: {
          ...dataset.windowEventsByBucket,
          "aw-watcher-window_undeclared": [],
        },
      }),
    ).toThrow(/undeclared/);
  });
});
