import { expect, it } from "vitest";
import { attentionQueue } from "../../src/domain/index.ts";

const captured = {
  label: "Studio", kind: "active", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:01:00.000Z",
  durationMs: 60_000, selection: { continuationGroupId: "first" },
} as const;

it("keeps overlapping reasons independent and never adds hidden spans to gaps", () => {
  const groups = attentionQueue([
    captured, { ...captured, kind: "hidden" }, { ...captured, kind: "unknown" },
    { ...captured, kind: "unknown", start: "2026-03-09T09:02:00.000Z", end: "2026-03-09T09:02:00.001Z", durationMs: 1 },
    { ...captured, kind: "idle" },
  ]);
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
  expect(attentionQueue([before, after, missing, isolated], [{ start: missing.start, end: isolated.start }])).toEqual([
    { reason: "unknown", items: [before, after, missing], durationMs: 30_002 },
    { reason: "seams", items: [isolated], durationMs: 1 },
  ]);
});

it("keeps a clipped gap under unknown coverage when its other half is outside the loaded range", () => {
  const clipped = {
    kind: "unknown", label: "Unknown", start: "2026-03-09T00:00:00.000Z", end: "2026-03-09T00:00:00.001Z",
    durationMs: 1, isContinuation: true,
  } as const;
  expect(attentionQueue([clipped])).toEqual([{ reason: "unknown", items: [clipped], durationMs: 1 }]);
});

it("requires distinct captures with the same explicit field and tool, not automatic assignments", () => {
  const first = { ...captured, manualProject: true, projectId: "p", categoryId: "c", manualCategory: true };
  const second = { ...first, selection: { continuationGroupId: "second" } };
  const automatic = { ...second, manualCategory: false, manualProject: false };
  expect(attentionQueue([first, { ...first }, automatic, { ...second, site: true }])).toEqual([]);
  expect(attentionQueue([first, second, automatic])).toEqual([
    { reason: "repeated", items: [first, second], durationMs: 120_000 },
  ]);
  const changed = { ...second, projectId: "other" };
  expect(attentionQueue([first, changed])[0]?.items).toEqual([first, changed]);
});
