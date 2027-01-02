import { expect, it } from "vitest";
import { addCalendarDays, getLocalDayRange, reconstructEditedTimeline, reconstructObservedTimeline, type Project } from "../../src/domain/index.ts";
import { autopilotPreferences, type AutopilotRun } from "../../src/contracts/autopilot.ts";
import { approvedPolicy, createsCatalog, standardPreferences } from "../../src/domain/autopilot.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { projectTimelinePacket } from "../../src/shared/aiTimeline.ts";
import { appendCatalog, coveredByReviewedGroup, hasRecurringGroups, reviewedShares } from "../../src/shared/handsOff.ts";
import { newRun, planAutomaticChanges } from "../../src/shared/autopilot.ts";

const zone = "UTC";
const deviceId = "studio";
const date = "2026-03-09";
const empty = { workBlocks: [], fieldOverrides: [] };
const preferences = { ...standardPreferences(deviceId, "claude"), createProjects: true, createCategories: true };
const now = new Date("2026-04-01T12:00:00Z");
async function sample(day: string, projects: Project[], app = "Studio", days = 2, policy = defaultAiPolicy()) {
  const start = getLocalDayRange(addCalendarDays(day, 1 - days), zone).start;
  const end = getLocalDayRange(day, zone).end;
  const events = Array.from({ length: days * 2 }, (_, i) => {
    const ms = Date.parse(start) + Math.floor(i / 2) * 86400000 + (9 + i % 2 * 3) * 3600000;
    return { eventId: String(i), deviceId, start: new Date(ms).toISOString(), end: new Date(ms + 1800000).toISOString() };
  });
  const observed = reconstructObservedTimeline({ query: { kind: "half-open-range", deviceId, start, end, reportingTimeZone: zone },
    windowEvents: events.map((e) => ({ ...e, bucketId: "win", app, title: "Window" })),
    idleEvents: events.map((e) => ({ ...e, bucketId: "idle", status: "not-afk" as const })) });
  const edited = reconstructEditedTimeline({ deviceId, observed, entries: [], hiddenSpans: [] });
  return projectTimelinePacket({ edited, reportingTimeZone: zone, workBlocks: [], projects, categories: [], rules: [],
    policy, hiddenStrings: [], providerId: "claude", model: "default", now: now.getTime(),
    query: days === 1 ? { feature: "autopilot", deviceId, date: day, expectedRevision: 1 }
      : { feature: "name-catalog", deviceId, start, end, expectedRevision: 1 } });
}
const proposal = { suggestions: [{ group: "g1", field: "project" as const, name: "Studio Launch", rationale: "Studio work." }] };
async function simulate(day: string, projects: Project[], history: AutopilotRun[], handsOff: boolean, app = "Studio") {
  const source = await sample(day, projects, app, 1);
  const names = await sample(day, projects, app);
  const prefs = handsOff ? preferences : standardPreferences(deviceId, "claude", true);
  const choice = source.preview.packet.catalog?.[0];
  const assignments = choice ? source.preview.packet.sessions.map((s) => ({ handle: s.handle, choice: choice.id })) : [];
  const output = { assignments, titles: [], rules: [] };
  const shares = new Map<string, number>();
  if (createsCatalog(prefs)) await reviewedShares(names, source, output, history, shares);
  const run = newRun(prefs, "manual", day, source.preview.packetHash, now.toISOString());
  const plan = await planAutomaticChanges(source, prefs, output, run, history, empty, new Map(), shares, now.toISOString());
  if (!choice && createsCatalog(prefs)) await appendCatalog(plan, names, proposal, prefs, [], history, now, history.length === 0);
  return plan;
}

it("does not expand old approvals and only recognizes a dominant target for a reviewed pattern", async () => {
  expect(createsCatalog(autopilotPreferences.parse(standardPreferences(deviceId, "claude", true)))).toBe(false);
  const first = await simulate(date, [], [], true);
  expect(first.changes.projects).toHaveLength(1);
  expect(first.changes.overrides).toHaveLength(2);
  const history: AutopilotRun[] = [{ ...first.run, status: "applied" }];
  const unrelated = await simulate(addCalendarDays(date, 1), first.changes.projects, history, true, "A different app");
  expect(unrelated.run.status).toBe("quarantined");
  const reverted = await simulate(date, [], [{ ...first.run, status: "undone" }], true);
  expect(reverted.changes.projects).toEqual([]);
  expect(hasRecurringGroups(await sample(date, [], "Studio", 1), date)).toBe(false);
});

it("compares two synthetic weeks against Full with the same dated evidence and a deterministic provider", async () => {
  async function trial(handsOff: boolean) {
    const projects: Project[] = [];
    const history: AutopilotRun[] = [];
    const totals = { correctMinutes: 0, wrongMinutes: 0, missingMinutes: 0, manualDecisions: 0, duplicates: 0 };
    for (let i = 0; i < 14; i++) {
      const plan = await simulate(addCalendarDays(date, i), projects, history, handsOff);
      projects.push(...plan.changes.projects);
      history.unshift({ ...plan.run, status: "applied" });
      const missing = 2 - plan.changes.overrides.length;
      totals.missingMinutes += missing * 30;
      totals.manualDecisions += missing;
      for (const item of plan.changes.overrides) {
        const correct = projects.find((p) => p.id === item.projectId)?.name === "Studio Launch";
        if (correct) totals.correctMinutes += 30;
        else totals.wrongMinutes += 30;
      }
    }
    totals.duplicates = projects.length - new Set(projects.map((p) => p.name)).size;
    return totals;
  }
  expect(await trial(false)).toEqual({ correctMinutes: 0, wrongMinutes: 0, missingMinutes: 840, manualDecisions: 28, duplicates: 0 });
  expect(await trial(true)).toEqual({ correctMinutes: 840, wrongMinutes: 0, missingMinutes: 0, manualDecisions: 0, duplicates: 0 });
});

it("requires continuous reviewed coverage even across adjacent merged captures", () => {
  const start = "2026-03-09T09:00:00.000Z";
  const middle = "2026-03-09T09:15:00.000Z";
  const end = "2026-03-09T09:30:00.000Z";
  expect(coveredByReviewedGroup({ start, end }, [{ start, end: middle }, { start: middle, end }])).toBe(true);
  expect(coveredByReviewedGroup({ start, end }, [{ start, end: middle }, { start: "2026-03-09T09:15:00.001Z", end }])).toBe(false);
});

it("keeps narrower standing consent and skips archived or overly broad names", async () => {
  const interactive = defaultAiPolicy();
  interactive.featureOverrides["name-catalog"] = { windowTitles: true };
  const policy = approvedPolicy(interactive, preferences);
  const names = await sample(date, [], "Studio", 2, policy);
  expect(JSON.stringify(names.preview.packet)).not.toContain("Window");
  expect(names.preview.packet.sessions).toEqual([]);
  const run = newRun(preferences, "nightly", date, names.preview.packetHash, now.toISOString());
  const plan = await planAutomaticChanges(names, preferences, { titles: [], assignments: [], rules: [] }, run, [], empty,
    new Map(), new Map(), now.toISOString());
  await appendCatalog(plan, names, proposal, preferences, [], [], now, false);
  expect(plan.run.flags).toContain("high-share");
  expect(plan.changes.projects).toEqual([]);
  const archived = await sample(date, [{ id: "old", name: "Studio Launch", color: "teal", createdAt: now.toISOString(),
    updatedAt: now.toISOString(), archivedAt: now.toISOString() }]);
  await appendCatalog(plan, archived, proposal, preferences, [], [], now, true);
  expect(plan.run.flags).toContain("archived-name");
  expect(plan.changes.projects).toEqual([]);
});

it("limits creation to one per kind and keeps an active assignment ahead of a new name", async () => {
  const source = await sample(date, []);
  const first = source.catalogGroups.get("g1");
  const group = source.preview.packet.groups?.[0];
  if (!first || !group) throw new Error("Expected recurring group");
  source.catalogGroups.set("g2", { ...first, key: "other" });
  source.preview.packet.groups?.push({ ...group, handle: "g2", label: "Other" });
  const run = newRun(preferences, "manual", date, source.preview.packetHash, now.toISOString());
  const plan = await planAutomaticChanges(source, preferences, { assignments: [], titles: [], rules: [] }, run, [], empty,
    new Map(), new Map(), now.toISOString());
  const both = { suggestions: [...proposal.suggestions,
    { group: "g2", field: "project" as const, name: "Another", rationale: "Other work." },
    { group: "g1", field: "category" as const, name: "Design", rationale: "Studio work." }] };
  await appendCatalog(plan, source, both, preferences, [], [], now, true);
  expect(plan.changes.projects.map((p) => p.name)).toEqual(["Studio Launch"]);
  expect(plan.changes.categories.map((c) => c.name)).toEqual(["Design"]);
  expect(plan.changes.overrides).toHaveLength(2);
  const occupied = await planAutomaticChanges(source, preferences, { assignments: [], titles: [], rules: [] }, run, [], empty,
    new Map(), new Map(), now.toISOString());
  await appendCatalog(occupied, source, both, preferences, plan.changes.overrides, [], now, true);
  expect(occupied.changes.projects).toEqual([]);
  expect(occupied.changes.overrides).toEqual([]);
});
