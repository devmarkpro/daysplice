import { parseIsoInstantMs } from "./isoInstant.ts";
import { listLocalDateTimeInstants, type LocalDayRange } from "./timeZone.ts";

export interface InspectionInterval {
  readonly start: string;
  readonly end: string;
  readonly kind: "active" | "manual-entry" | "unknown" | "idle" | "hidden";
}

export interface InspectionWindow {
  readonly startMs: number;
  readonly endMs: number;
}

export function lookupClock(date: string, zone: string, time: string, occurrence: string) {
  const valid = /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(time);
  const candidates = valid ? listLocalDateTimeInstants(date, time, zone) : [];
  const repeated = candidates.length > 1;
  const instant = repeated ? candidates.find((value) => value === occurrence) : candidates[0];
  return { valid, candidates, repeated, instantMs: instant ? parseIsoInstantMs(instant) : null };
}

export function zoomAround(day: LocalDayRange, cursor: number, minutes: number): InspectionWindow {
  const width = Math.min(minutes * 60_000, day.durationMs);
  const startMs = Math.max(day.startMs, Math.min(cursor - width / 2, day.endMs - width));
  return { startMs, endMs: startMs + width };
}

// Keep original bounds and identity for the editor. Only the summary and ruler use intersections.
export function inspectTime<T extends InspectionInterval>(intervals: readonly T[], window: InspectionWindow) {
  const { startMs, endMs } = window;
  const duration = endMs - startMs;
  if (duration <= 0) throw new RangeError("The end must follow the start.");
  const totals = { active: 0, idle: 0, unknown: 0, hidden: 0 };
  const rows: { item: T; from: number; to: number; durationMs: number; left: number; width: number }[] = [];
  for (const item of intervals) {
    const from = Math.max(parseIsoInstantMs(item.start), startMs);
    const to = Math.min(parseIsoInstantMs(item.end), endMs);
    if (from >= to) continue;
    const previous = rows.at(-1);
    if (previous && previous.to > from) throw new RangeError("Expected resolved intervals in chronological order.");
    const kind = item.kind === "manual-entry" ? "active" : item.kind;
    totals[kind] += to - from;
    rows.push({ item, from, to, durationMs: to - from, left: (from - startMs) / duration, width: (to - from) / duration });
  }
  return {
    rows, totals, duration,
    at: (instant: number) => rows.findIndex(({ from, to }) => from <= instant && instant < to),
    fraction: (instant: number) => (instant - startMs) / duration,
    step: (instant: number, direction: number, seconds: boolean) =>
      Math.min(endMs - 1, Math.max(startMs, instant + direction * (seconds ? 1000 : 60_000))),
  };
}
