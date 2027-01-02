import { expect, it } from "vitest";
import { automaticViews, dismissView, keepView, recurringViews, viewDescription, type ViewPreferences } from "../../src/domain/savedViews.ts";
const project = { id: "p1", name: "Atlas", archivedAt: null };
const catalog = { projects: [project], categories: ["A", "B", "C", "D", "E"].map((name) => ({ id: name, name, archivedAt: null })) };
const prefs: ViewPreferences = { automatic: true, saved: [], dismissed: [] };
const pairs = catalog.categories.map((c) => ({ projectId: project.id, categoryId: c.id }));

it("offers only recurring combinations and ignores private and fragmented single-day work", () => {
  const active = (day: number, minute: number, categoryId: string) => {
    const ms = Date.UTC(2026, 2, day, 9, minute);
    return { kind: "active" as const, start: new Date(ms).toISOString(), end: new Date(ms + 60000).toISOString(),
      durationMs: 60000, projectId: "p1", categoryId, app: "Studio", sources: [], continuesBefore: false, continuesAfter: false };
  };
  const bursts = Array.from({ length: 30 }, (_, i) => active(9, i, "A"));
  const recurring = Array.from({ length: 12 }, (_, i) => active(i % 2 === 0 ? 10 : 11, i, "B"));
  expect(recurringViews([...bursts, ...recurring, { ...active(12, 1, "A"), privateBrowsing: true }], "UTC")).toEqual([pairs[1]]);
});

it("caps and deduplicates automatic views, preserves manual edits and keeps archived references distinct from missing ones", () => {
  expect(automaticViews({ ...prefs, automatic: false }, pairs, catalog)).toEqual([]);
  const automatic = automaticViews(prefs, [...pairs, ...pairs], catalog);
  expect(automatic).toHaveLength(3);
  const [first, second] = automatic;
  if (!first || !second) throw new Error("Expected two recurring pairs");
  const saved = keepView(prefs, { ...first, pinned: true, name: "Mine" });
  const dismissed = dismissView(saved, second);
  expect(automaticViews(dismissed, pairs, catalog).map((v) => v.categoryId)).toEqual(["C", "D", "E"]);
  expect(automaticViews(dismissed, [], catalog)).toEqual([]);
  expect(dismissed.saved).toMatchObject([{ name: "Mine", pinned: true }]);
  const archived = { ...catalog, projects: [{ ...project, archivedAt: "2026-03-13" }] };
  expect(viewDescription(first, archived)?.archived).toBe(true);
  expect(automaticViews(prefs, pairs, archived)).toEqual([]);
  expect(viewDescription(first, { ...catalog, projects: [] })).toBeNull();
});

it.each(["2026-03-28T23:00:00Z", "2026-10-24T22:00:00Z"])("uses half-open local dates for manual entries at %s", (midnight) => {
  const start = new Date(Date.parse(midnight) - 1800000).toISOString();
  const manual = { kind: "manual-entry" as const, entryId: "m1", entryKind: "manual" as const, start, end: midnight,
    originalStart: start, originalEnd: midnight, label: "Example", note: "", hiddenSpanId: null, sourceAnchors: [], sourceStatus: "none" as const,
    continuesBefore: false, continuesAfter: false, durationMs: 1800000, projectId: "p1", categoryId: "A" };
  expect(recurringViews([manual], "Europe/Amsterdam")).toEqual([]);
  const end = new Date(Date.parse(midnight) + 1800000).toISOString();
  expect(recurringViews([{ ...manual, end, originalEnd: end, durationMs: 3600000 }], "Europe/Amsterdam")).toEqual([pairs[0]]);
});
