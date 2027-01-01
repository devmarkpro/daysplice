import { expect, it } from "vitest";
import { attentionQueue } from "../../src/domain/index.ts";

const captured = {
  label: "Studio", kind: "active", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:01:00.000Z",
  durationMs: 60_000,
} as const;

it("keeps overlapping reasons independent and never adds hidden spans to gaps", () => {
  const groups = attentionQueue([
    captured, { ...captured, kind: "hidden" }, { ...captured, kind: "unknown" },
    { ...captured, kind: "unknown", start: "2026-03-09T09:02:00.000Z", end: "2026-03-09T09:02:00.001Z", durationMs: 1 },
    { ...captured, kind: "idle" },
  ], [captured]);
  expect(groups.map(({ reason, durationMs }) => [reason, durationMs])).toEqual([
    ["project", 60_000], ["category", 60_000], ["unknown", 60_000], ["idle", 60_000], ["seams", 1],
  ]);
  expect(groups[0]?.items[0]).toBe(groups[1]?.items[0]);
});

it("keeps contiguous midnight slices and incomplete reads in unknown coverage", () => {
  const gap = (start: string, end: string) => ({
    kind: "unknown" as const, label: "Unknown", start, end, durationMs: Date.parse(end) - Date.parse(start),
  });
  const before = gap("2026-03-09T23:59:59.999Z", "2026-03-10T00:00:00.000Z");
  const after = gap(before.end, "2026-03-10T00:00:30.000Z");
  const missing = gap("2026-03-10T00:01:00.000Z", "2026-03-10T00:01:00.001Z");
  const isolated = gap("2026-03-10T00:02:00.000Z", "2026-03-10T00:02:00.001Z");
  const spans = [before, after, missing, isolated];
  expect(attentionQueue(spans, spans, [{ start: missing.start, end: isolated.start }])).toEqual([
    { reason: "unknown", items: [before, after, missing], durationMs: 30_002 },
    { reason: "seams", items: [isolated], durationMs: 1 },
  ]);
});

it("keeps a clipped gap under unknown coverage when its other half is outside the loaded range", () => {
  const clipped = {
    kind: "unknown", label: "Unknown", start: "2026-03-09T00:00:00.000Z", end: "2026-03-09T00:00:00.001Z",
    durationMs: 1, isContinuation: true,
  } as const;
  expect(attentionQueue([clipped], [clipped])).toEqual([{ reason: "unknown", items: [clipped], durationMs: 1 }]);
});

it("requires distinct captures with the same explicit field and tool, not automatic assignments", () => {
  const first = { ...captured, manualProject: true, projectId: "p", categoryId: "c", manualCategory: true };
  const second = { ...first, start: first.end, end: "2026-03-09T09:02:00.000Z" };
  const observed = [first, second];
  const automatic = { ...second, manualCategory: false, manualProject: false };
  expect(attentionQueue([first, automatic], observed)).toEqual([]);
  expect(attentionQueue([first, { ...second, site: true }], observed)).toEqual([]);
  expect(attentionQueue([first, second], observed)).toEqual([
    { reason: "repeated", items: [first, second], durationMs: 120_000 },
  ]);
  const changed = { ...second, projectId: "other" };
  expect(attentionQueue([first, changed], observed)[0]?.items).toEqual([first, changed]);
});

it("keeps overnight fragments together even when the second watcher event resumes after idle", () => {
  const start = "2026-03-09T23:59:00.000Z";
  const midnight = "2026-03-10T00:00:00.000Z";
  const end = "2026-03-10T00:01:00.000Z";
  const resume = "2026-03-10T00:02:00.000Z";
  const first = { bucketId: "window", eventId: "one" };
  const second = { bucketId: "window", eventId: "two" };
  const assigned = { ...captured, manualCategory: true, categoryId: "c", projectId: "p" };
  const before = { ...assigned, start, end: midnight, sources: [first] };
  const after = { ...assigned, start: midnight, end, sources: [second] };
  const resumed = { ...assigned, start: resume, end: "2026-03-10T00:03:00.000Z", sources: [second] };
  const observed = [
    { ...captured, start, end, durationMs: 120_000, sources: [first, second] },
    { kind: "idle", start: end, end: resume },
    resumed,
  ] as const;
  expect(attentionQueue([before, after], observed)).toEqual([]);
  expect(attentionQueue([before, after, resumed], observed)).toEqual([
    { reason: "repeated", items: [before, after, resumed], durationMs: 180_000 },
  ]);
});
