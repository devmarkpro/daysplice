import type { WatcherBucketV1 } from "../contracts/watcherEvidence.ts";
import { watcherSamples } from "./watcherFields.ts";
import type { HalfOpenInterval } from "./interval.ts";

export interface WatcherCondition {
  field: string;
  operation: "equals" | "contains" | "starts-with" | "ends-with";
  text: string;
}

function matches(value: string, condition: WatcherCondition) {
  const key = value.normalize("NFKC").toLowerCase();
  const text = condition.text.trim().normalize("NFKC").toLowerCase();
  if (!text) return true;
  switch (condition.operation) {
    case "equals": return key === text;
    case "contains": return key.includes(text);
    case "starts-with": return key.startsWith(text);
    case "ends-with": return key.endsWith(text);
  }
}

// Multiple plugins (or overlapping heartbeats) can describe the same instant of work.
function union(ranges: readonly HalfOpenInterval[], joinTouching = true) {
  const merged: { startMs: number; endMs: number }[] = [];
  for (const row of [...ranges].sort((a, b) => a.startMs - b.startMs)) {
    const last = merged.at(-1);
    if (last && (row.startMs < last.endMs || (joinTouching && row.startMs === last.endMs))) last.endMs = Math.max(last.endMs, row.endMs);
    else merged.push({ ...row });
  }
  return merged;
}

function coverage(active: readonly HalfOpenInterval[], events: readonly HalfOpenInterval[]) {
  const spans = union(events);
  const ranges: HalfOpenInterval[] = [];
  let durationMs = 0;
  let i = 0;
  for (const capture of active) {
    while (i < spans.length && (spans[i]?.endMs ?? 0) <= capture.startMs) i++;
    for (let j = i; j < spans.length; j++) {
      const span = spans[j];
      if (!span || span.startMs >= capture.endMs) break;
      const startMs = Math.max(capture.startMs, span.startMs);
      const endMs = Math.min(capture.endMs, span.endMs);
      if (endMs > startMs) {
        ranges.push({ startMs, endMs });
        durationMs += endMs - startMs;
      }
    }
  }
  return { ranges, durationMs };
}

export function watcherReport(bucket: WatcherBucketV1, condition: WatcherCondition, captures: readonly HalfOpenInterval[]) {
  const active = union(captures, false);
  const byValue = new Map<string, HalfOpenInterval[]>();
  const matchesByTime: HalfOpenInterval[] = [];
  const instants: number[] = [];
  for (const event of bucket.events) {
    const values = new Set(watcherSamples(event.data).filter((sample) => sample.path === condition.field)
      .map((sample) => String(sample.value)).filter((value) => matches(value, condition)));
    if (!values.size) continue;
    const range = { startMs: Date.parse(event.start), endMs: Date.parse(event.end) };
    if (range.startMs === range.endMs) instants.push(range.startMs);
    matchesByTime.push(range);
    for (const value of values) {
      const list = byValue.get(value) ?? [];
      list.push(range);
      byValue.set(value, list);
    }
  }
  const groups = Array.from(byValue, ([value, events]) => ({
    value, count: events.length, durationMs: coverage(active, events).durationMs,
  })).sort((a, b) => b.durationMs - a.durationMs || a.value.localeCompare(b.value));
  return { groups, instants, count: matchesByTime.length, ...coverage(active, matchesByTime) };
}
