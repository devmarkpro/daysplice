import { expect, it } from "vitest";
import type { WatcherBucketV1 } from "../../src/contracts/watcherEvidence.ts";
import { watcherReport } from "../../src/domain/watcherReport.ts";

const iso = (ms: number) => new Date(ms).toISOString();
function event(start: number, end: number, language: string) {
  return { id: String(start), start: iso(start), end: iso(end), role: "overlapping" as const, data: { meta: { language } } };
}
const bucket: WatcherBucketV1 = { bucketId: "notes", client: "Notes", type: "edit", status: "ok", withheld: false, events: [
  event(5, 25, "Ink"), event(15, 50, "Ink"), event(8, 20, "Paint"), event(22, 22, "Ink"), event(80, 90, "Pen"),
] };
const captures = [{ startMs: 0, endMs: 30 }, { startMs: 40, endMs: 80 }];
it("counts the active union, not the sum of overlapping fields, and never invents point duration", () => {
  const result = watcherReport(bucket, { field: "meta.language", operation: "contains", text: "" }, captures);
  expect(result.durationMs).toBe(35);
  expect(result.instants).toEqual([22]);
  expect(result.ranges).toEqual([{ startMs: 5, endMs: 30 }, { startMs: 40, endMs: 50 }]);
  expect(result.groups).toEqual([{ value: "Ink", count: 3, durationMs: 35 }, { value: "Paint", count: 1, durationMs: 12 },
    { value: "Pen", count: 1, durationMs: 0 }]);
});
it.each([["equals", "paint"], ["starts-with", "PAI"], ["ends-with", "int"], ["contains", "AI"]] as const)(
  "matches %s on the selected field only", (operation, text) => {
    expect(watcherReport(bucket, { field: "meta.language", operation, text }, captures)).toMatchObject({ count: 1, durationMs: 12 });
    expect(watcherReport(bucket, { field: "missing", operation, text }, captures).count).toBe(0);
  },
);

it.each([
  ["2026-03-08T00:00:00-05:00", "2026-03-09T00:00:00-04:00", 23],
  ["2026-11-01T00:00:00-04:00", "2026-11-02T00:00:00-05:00", 25],
] as const)("keeps adjacent captures and exact elapsed time on %s", (from, through, hours) => {
  const startMs = Date.parse(from);
  const endMs = Date.parse(through);
  const split = startMs + 3600000;
  const active = [{ startMs, endMs: split }, { startMs: split, endMs }];
  const result = watcherReport({ ...bucket, events: [event(startMs, endMs, "Ink"), event(split, split, "Ink")] },
    { field: "meta.language", operation: "equals", text: "Ink" }, active);
  expect(result.durationMs).toBe(hours * 3600000);
  expect(result.ranges).toEqual(active);
  expect(result.instants).toEqual([split]);
});
