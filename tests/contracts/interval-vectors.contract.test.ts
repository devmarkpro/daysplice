import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  parseIntervalVectorSuiteV1,
  type IntervalSourceReferenceV1,
  type IntervalVectorCaseV1,
} from "../../src/contracts/index.ts";
import { getIntervalDurationMs, isValidHalfOpenInterval } from "../../src/domain/index.ts";

const FIXTURE_PATH = path.resolve(process.cwd(), "fixtures/contracts/interval-vectors.v1.json");

const FORBIDDEN_PERSONAL_DATA_PATTERNS: readonly RegExp[] = [
  /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
  /\/Users\/[^/\s]+/,
  /\/home\/[^/\s]+/,
  /[A-Z]:\\Users\\[^\\\s]+/i,
  /https?:\/\/(?!example\.invalid\b)/i,
];

function formatZonedParts(
  instantMs: number,
  timeZone: string,
): { readonly date: string; readonly time: string } {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });

  const parts = formatter.formatToParts(new Date(instantMs));
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  const year = byType.get("year") ?? "";
  const month = byType.get("month") ?? "";
  const day = byType.get("day") ?? "";
  const hour = byType.get("hour") ?? "";
  const minute = byType.get("minute") ?? "";
  const second = byType.get("second") ?? "";

  return {
    date: `${year}-${month}-${day}`,
    time: `${hour}:${minute}:${second}`,
  };
}

function addCalendarDays(isoDate: string, deltaDays: number): string {
  const [yearRaw, monthRaw, dayRaw] = isoDate.split("-");
  const utc = Date.UTC(Number(yearRaw), Number(monthRaw) - 1, Number(dayRaw) + deltaDays);
  return new Date(utc).toISOString().slice(0, 10);
}

function assertNoPersonalData(rawJson: string): void {
  for (const pattern of FORBIDDEN_PERSONAL_DATA_PATTERNS) {
    expect(rawJson).not.toMatch(pattern);
  }
}

function assertSourceIntegrity(
  source: IntervalSourceReferenceV1,
  vectorCase: IntervalVectorCaseV1,
  rangeStartMs: number,
  rangeEndMs: number,
): void {
  const matchingEvent = vectorCase.input.windowEvents.find(
    (event) =>
      event.eventId === source.eventId &&
      event.bucketId === source.bucketId &&
      event.deviceId === vectorCase.input.query.deviceId,
  );
  expect(matchingEvent).toBeDefined();
  if (matchingEvent === undefined) {
    return;
  }

  expect(source.app).toBe(matchingEvent.app);
  expect(source.title).toBe(matchingEvent.title);
  expect(source.originalStart).toBe(matchingEvent.start);
  expect(source.originalEnd).toBe(matchingEvent.end);

  const startMs = Date.parse(source.start);
  const endMs = Date.parse(source.end);
  const originalStartMs = Date.parse(source.originalStart);
  const originalEndMs = Date.parse(source.originalEnd);

  expect(isValidHalfOpenInterval({ startMs, endMs })).toBe(true);
  expect(getIntervalDurationMs({ startMs, endMs })).toBe(source.durationMs);
  expect(startMs).toBeGreaterThanOrEqual(rangeStartMs);
  expect(endMs).toBeLessThanOrEqual(rangeEndMs);
  expect(source.continuesBefore).toBe(startMs === rangeStartMs && originalStartMs < rangeStartMs);
  expect(source.continuesAfter).toBe(endMs === rangeEndMs && originalEndMs > rangeEndMs);
}

describe("interval vectors v1 JSON contract fixture", () => {
  const rawText = fs.readFileSync(FIXTURE_PATH, "utf8");
  const suite = parseIntervalVectorSuiteV1(JSON.parse(rawText));

  it("parses cleanly as v1.0 synthetic data without personal activity leaks", () => {
    expect(suite.contractVersion).toBe(CONTRACT_VERSION);
    expect(suite.synthetic).toBe(true);
    expect(suite.cases.length).toBeGreaterThanOrEqual(13);
    assertNoPersonalData(rawText);
  });

  it("covers all required time, overlap, coverage, midnight, DST, and rounding scenarios", () => {
    const allTags = new Set(suite.cases.flatMap((vectorCase) => vectorCase.tags));
    for (const requiredTag of [
      "adjacent",
      "device-isolation",
      "overlap",
      "duplicate-evidence",
      "incomplete-coverage",
      "idle-conflict",
      "missing-idle-watcher",
      "missing-window-data",
      "midnight",
      "dst-spring-forward",
      "dst-fall-back",
      "empty",
      "rounding",
      "arbitrary-range",
    ]) {
      expect(allTags.has(requiredTag), `missing required scenario tag "${requiredTag}"`).toBe(true);
    }

    const springForward = suite.cases.find((c) => c.id === "dst-spring-forward-23-hour-day");
    expect(springForward?.expected.rangeDurationMs).toBe(23 * 60 * 60 * 1000);

    const fallBack = suite.cases.find((c) => c.id === "dst-fall-back-25-hour-day");
    expect(fallBack?.expected.rangeDurationMs).toBe(25 * 60 * 60 * 1000);

    const incompleteCoverage = suite.cases.find(
      (c) => c.id === "incomplete-coverage-active-idle-unknown",
    );
    expect(incompleteCoverage?.expected.totals).toEqual({
      activeMs: 15 * 60 * 1000,
      idleMs: 10 * 60 * 1000,
      unknownMs: 5 * 60 * 1000,
    });
  });

  it.each(suite.cases.map((vectorCase) => [vectorCase.id, vectorCase] as const))(
    "satisfies half-open, timezone, source, continuation, and total invariants for %s",
    (_id, vectorCase) => {
      const { query, windowEvents, idleEvents } = vectorCase.input;
      const { expected } = vectorCase;

      const rangeStartMs = Date.parse(expected.rangeStart);
      const rangeEndMs = Date.parse(expected.rangeEnd);

      expect(isValidHalfOpenInterval({ startMs: rangeStartMs, endMs: rangeEndMs })).toBe(true);
      expect(getIntervalDurationMs({ startMs: rangeStartMs, endMs: rangeEndMs })).toBe(
        expected.rangeDurationMs,
      );

      if (query.kind === "local-day") {
        // Verify exact local midnight boundaries independent of the host machine's timezone
        const prevDate = addCalendarDays(query.localDate, -1);
        const nextDate = addCalendarDays(query.localDate, 1);

        expect(rangeStartMs % 1000).toBe(0);
        expect(rangeEndMs % 1000).toBe(0);
        expect(formatZonedParts(rangeStartMs, query.reportingTimeZone)).toEqual({
          date: query.localDate,
          time: "00:00:00",
        });
        expect(formatZonedParts(rangeStartMs - 1, query.reportingTimeZone).date).toBe(prevDate);
        expect(formatZonedParts(rangeEndMs, query.reportingTimeZone)).toEqual({
          date: nextDate,
          time: "00:00:00",
        });
        expect(formatZonedParts(rangeEndMs - 1, query.reportingTimeZone).date).toBe(
          query.localDate,
        );
      } else {
        expect(expected.rangeStart).toBe(query.start);
        expect(expected.rangeEnd).toBe(query.end);
      }

      for (const event of windowEvents) {
        expect(
          isValidHalfOpenInterval({
            startMs: Date.parse(event.start),
            endMs: Date.parse(event.end),
          }),
        ).toBe(true);
      }
      for (const event of idleEvents) {
        expect(
          isValidHalfOpenInterval({
            startMs: Date.parse(event.start),
            endMs: Date.parse(event.end),
          }),
        ).toBe(true);
      }

      let activeMs = 0;
      let idleMs = 0;
      let unknownMs = 0;
      let previousEndMs = rangeStartMs;

      for (let index = 0; index < expected.spans.length; index += 1) {
        const span = expected.spans[index];
        expect(span).toBeDefined();
        if (span === undefined) {
          continue;
        }

        const spanStartMs = Date.parse(span.start);
        const spanEndMs = Date.parse(span.end);

        expect(isValidHalfOpenInterval({ startMs: spanStartMs, endMs: spanEndMs })).toBe(true);
        expect(getIntervalDurationMs({ startMs: spanStartMs, endMs: spanEndMs })).toBe(
          span.durationMs,
        );
        expect(spanStartMs).toBeGreaterThanOrEqual(previousEndMs);
        expect(spanEndMs).toBeLessThanOrEqual(rangeEndMs);

        const prevSpan = index > 0 ? expected.spans[index - 1] : undefined;
        if (prevSpan !== undefined && Date.parse(prevSpan.end) === spanStartMs) {
          if (prevSpan.kind === "active" && span.kind === "active") {
            expect(span.app).not.toBe(prevSpan.app);
          } else if (prevSpan.kind === "idle" && span.kind === "idle") {
            expect.fail("Touching idle spans must be merged.");
          } else if (
            prevSpan.kind === "unknown" &&
            span.kind === "unknown" &&
            prevSpan.reason === span.reason
          ) {
            expect.fail(`Touching unknown spans with reason "${span.reason}" must be merged.`);
          }
        }

        if (span.kind === "active") {
          activeMs += span.durationMs;
          let cursorMs = spanStartMs;
          for (let sIdx = 0; sIdx < span.sources.length; sIdx += 1) {
            const source = span.sources[sIdx];
            expect(source).toBeDefined();
            if (source === undefined) {
              continue;
            }
            expect(source.app).toBe(span.app);
            assertSourceIntegrity(source, vectorCase, rangeStartMs, rangeEndMs);
            expect(Date.parse(source.start)).toBe(cursorMs);
            if (sIdx > 0) {
              expect(source.eventId).not.toBe(span.sources[sIdx - 1]?.eventId);
            }
            cursorMs = Date.parse(source.end);
          }
          expect(cursorMs).toBe(spanEndMs);
          expect(span.continuesBefore).toBe(span.sources[0]?.continuesBefore ?? false);
          expect(span.continuesAfter).toBe(
            span.sources[span.sources.length - 1]?.continuesAfter ?? false,
          );
        } else if (span.kind === "idle") {
          idleMs += span.durationMs;
          const matchingIdle = span.sourceEventIds.map((eventId) =>
            idleEvents.find(
              (event) =>
                event.eventId === eventId &&
                event.deviceId === query.deviceId &&
                event.status === "afk",
            ),
          );
          expect(matchingIdle.every((event) => event !== undefined)).toBe(true);
          const resolvedIdle = matchingIdle.filter((event) => event !== undefined);
          expect(span.continuesBefore).toBe(
            spanStartMs === rangeStartMs &&
              resolvedIdle.some((event) => Date.parse(event.start) < rangeStartMs),
          );
          expect(span.continuesAfter).toBe(
            spanEndMs === rangeEndMs &&
              resolvedIdle.some((event) => Date.parse(event.end) > rangeEndMs),
          );
        } else {
          unknownMs += span.durationMs;
          if (span.reason === "missing-idle-status") {
            let cursorMs = spanStartMs;
            for (let sIdx = 0; sIdx < span.sources.length; sIdx += 1) {
              const source = span.sources[sIdx];
              expect(source).toBeDefined();
              if (source === undefined) {
                continue;
              }
              assertSourceIntegrity(source, vectorCase, rangeStartMs, rangeEndMs);
              expect(Date.parse(source.start)).toBe(cursorMs);
              if (sIdx > 0) {
                expect(source.eventId).not.toBe(span.sources[sIdx - 1]?.eventId);
              }
              cursorMs = Date.parse(source.end);
            }
            expect(cursorMs).toBe(spanEndMs);
            expect(span.sourceEventIds).toEqual(
              [...new Set(span.sources.map((source) => source.eventId))].sort((left, right) =>
                left < right ? -1 : left > right ? 1 : 0,
              ),
            );
            expect(span.continuesBefore).toBe(span.sources[0]?.continuesBefore ?? false);
            expect(span.continuesAfter).toBe(
              span.sources[span.sources.length - 1]?.continuesAfter ?? false,
            );
          } else {
            expect(span.sources).toEqual([]);
            const matchingIdle = span.sourceEventIds.map((eventId) =>
              idleEvents.find(
                (event) =>
                  event.eventId === eventId &&
                  event.deviceId === query.deviceId &&
                  event.status === "not-afk",
              ),
            );
            expect(matchingIdle.every((event) => event !== undefined)).toBe(true);
            const resolvedIdle = matchingIdle.filter((event) => event !== undefined);
            expect(span.continuesBefore).toBe(
              spanStartMs === rangeStartMs &&
                resolvedIdle.some((event) => Date.parse(event.start) < rangeStartMs),
            );
            expect(span.continuesAfter).toBe(
              spanEndMs === rangeEndMs &&
                resolvedIdle.some((event) => Date.parse(event.end) > rangeEndMs),
            );
          }
        }

        previousEndMs = spanEndMs;
      }

      expect(expected.totals).toEqual({ activeMs, idleMs, unknownMs });
    },
  );

  it("rejects mismatched contract versions, reversed intervals, and inconsistent unknown spans", () => {
    const cloned = JSON.parse(rawText) as Record<string, unknown>;
    expect(() =>
      parseIntervalVectorSuiteV1({
        ...cloned,
        contractVersion: "2.0",
      }),
    ).toThrow();

    const firstCase = suite.cases[0];
    expect(firstCase).toBeDefined();
    if (firstCase === undefined) {
      return;
    }

    expect(() =>
      parseIntervalVectorSuiteV1({
        ...suite,
        cases: [
          {
            ...firstCase,
            expected: {
              ...firstCase.expected,
              spans: [
                {
                  kind: "unknown",
                  reason: "missing-idle-status",
                  start: "2026-03-10T08:00:00.000Z",
                  end: "2026-03-10T08:05:00.000Z",
                  durationMs: 300000,
                  continuesBefore: false,
                  continuesAfter: false,
                  sources: [],
                  sourceEventIds: ["win-adj-1"],
                },
              ],
            },
          },
        ],
      }),
    ).toThrow(/missing-idle-status/);

    expect(() =>
      parseIntervalVectorSuiteV1({
        ...suite,
        cases: [
          {
            ...firstCase,
            expected: {
              ...firstCase.expected,
              spans: [
                {
                  kind: "unknown",
                  reason: "missing-idle-status",
                  start: "2026-03-10T08:00:00.000Z",
                  end: "2026-03-10T08:05:00.000Z",
                  durationMs: 300000,
                  continuesBefore: false,
                  continuesAfter: false,
                  sources: [
                    {
                      eventId: "win-adj-1",
                      bucketId: "aw-watcher-window_workstation-alpha",
                      app: "Code Studio",
                      title: "Atlas - timeline.ts (synthetic)",
                      start: "2026-03-10T08:00:00.000Z",
                      end: "2026-03-10T08:05:00.000Z",
                      durationMs: 300000,
                      originalStart: "2026-03-10T08:00:00.000Z",
                      originalEnd: "2026-03-10T08:05:00.000Z",
                      continuesBefore: false,
                      continuesAfter: false,
                    },
                  ],
                  sourceEventIds: ["dangling-id"],
                },
              ],
            },
          },
        ],
      }),
    ).toThrow(/unique sorted eventIds/i);

    expect(() =>
      parseIntervalVectorSuiteV1({
        ...suite,
        cases: [
          {
            ...firstCase,
            input: {
              ...firstCase.input,
              windowEvents: [
                {
                  eventId: "bad-interval",
                  bucketId: "aw-watcher-window_workstation-alpha",
                  deviceId: "workstation-alpha",
                  app: "Code Studio",
                  title: "Broken",
                  start: "2026-03-10T08:05:00.000Z",
                  end: "2026-03-10T08:00:00.000Z",
                },
              ],
            },
          },
        ],
      }),
    ).toThrow(/half-open/i);
  });
});
