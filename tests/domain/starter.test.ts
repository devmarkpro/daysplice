import { expect, it } from "vitest";
import { checkStarterRange, matchStarterGroups, starterWeek } from "../../src/domain/starter.ts";
import type { CatalogGroupTarget } from "../../src/domain/aiPacket.ts";

const now = Date.parse("2026-03-10T06:00:00Z");
const field = "project";
const atlas = { field, group: "g1", name: "Atlas" } as const;
const stamps = [0, 1, 2, 3].map((i) => `2026-03-09T0${i}:00:00.000Z`);
const intervals = stamps.slice(1).map((end, i) => ({ start: stamps[i] ?? "", end, missingProject: true, missingCategory: true }));
const group: CatalogGroupTarget = { key: "studio", kind: "app", condition: { field: "app", operator: "equals", value: "Studio" }, intervals };
const groups = new Map([["g1", group], ["g2", { ...group, intervals: intervals.slice(1) }]]);

it("keeps a dominant project, skips thin evidence, protects manual choices and rejects conflicting matches", () => {
  expect(matchStarterGroups(groups, [atlas], [], () => false, now)).toHaveLength(3);
  const blocked = intervals.slice(1);
  expect(matchStarterGroups(groups, [atlas], blocked, () => false, now)).toEqual([]);
  expect(matchStarterGroups(groups, [atlas], blocked, () => true, now)).toHaveLength(1);
  const choices = [atlas, { ...atlas, group: "g2", name: "Orbit" }, { ...atlas, field: "category" as const, name: "Study" }];
  const matches = matchStarterGroups(groups, choices, [], () => true, now);
  expect(matches.map((m) => m.project?.name)).toEqual(["Atlas", undefined, undefined]);
  expect(matches.every((m) => m.category?.name === "Study")).toBe(true);
  const clear = { ...group, intervals: intervals.map((item) => ({ ...item, missingProject: false })) };
  expect(matchStarterGroups(new Map([["g1", clear]]), [atlas], [], () => true, now)).toEqual([]);
});

it("counts completed local days through DST, never today's unfinished activity", () => {
  const zone = "Europe/Amsterdam";
  const week = starterWeek("2026-03-30", zone);
  expect(Date.parse(week.end) - Date.parse(week.start)).toBe(167 * 3600000);
  expect(checkStarterRange(week, Date.parse(week.end), zone)).toBe("2026-03-23");
  expect(() => checkStarterRange(week, Date.parse(week.end) - 1, zone)).toThrow();
  expect(() => checkStarterRange({ ...week, start: "2026-03-21T23:00:00.000Z" }, Date.parse(week.end), zone)).toThrow();
});

it("counts support across groups and skips yesterday's last minutes until storage accepts them", () => {
  const distinct = new Map([["g1", { ...group, intervals: intervals.slice(0, 1) }],
    ["g2", { ...group, intervals: intervals.slice(1, 2) }]]);
  const shared = [atlas, { ...atlas, group: "g2", name: "atlas" }];
  expect(matchStarterGroups(distinct, shared, [], () => false, now)).toHaveLength(2);
  const midnight = "2026-03-10T00:00:00.000Z";
  const late = new Map([["g1", { ...group, intervals: [{ start: "2026-03-09T23:55:00.000Z", end: midnight,
    missingProject: true, missingCategory: false }] }]]);
  expect(matchStarterGroups(late, [atlas], [], () => true, Date.parse(midnight) + 600000)).toEqual([]);
  expect(matchStarterGroups(late, [atlas], [], () => true, Date.parse(midnight) + 1200000)).toHaveLength(1);
  const fall = starterWeek("2026-10-26", "Europe/Amsterdam");
  expect(Date.parse(fall.end) - Date.parse(fall.start)).toBe(169 * 3600000);
});
