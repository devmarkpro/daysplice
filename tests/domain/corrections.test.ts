import { expect, it } from "vitest";
import { directChoices, learnedTargets, learnCorrections } from "../../src/domain/corrections.ts";
import type { SpanFieldOverride, EditedTimelineSpan } from "../../src/domain/index.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { consent, newRun, planAutomaticChanges } from "../../src/shared/autopilot.ts";
import { defaultAutopilot, standardPreferences } from "../../src/domain/autopilot.ts";
import { projectTimelinePacket } from "../../src/shared/aiTimeline.ts";
import { reconstructEditedTimeline, reconstructObservedTimeline } from "../../src/domain/index.ts";

const now = Date.parse("2026-03-12T20:00:00Z");
const date = "2026-03-12";
const deviceId = "studio";
const ids = new Set(["project-a", "project-b"]);
const match = { evidenceDays: 2, app: "Paint", site: null, field: "project" as const, targetId: "project-a", startsOn: date };
function span(day: string, i: number) {
  const ms = Date.parse(`${day}T11:00:00Z`) + i * 2000;
  return { kind: "active" as const, start: new Date(ms).toISOString(), end: new Date(ms + 1000).toISOString(),
    durationMs: 1000, app: "Paint", sources: [], continuesBefore: false, continuesAfter: false };
}
function edit(s: EditedTimelineSpan, value: string | null): SpanFieldOverride {
  return { id: `e-${s.start}`, deviceId, start: s.start, end: s.end, projectId: value, projectOverridden: true,
    categoryId: null, categoryOverridden: false, createdAt: s.end, updatedAt: s.end, sourceAnchors: [] };
}

it("counts decisions on separate days, not fragments, other fields or machine guesses", () => {
  const pieces = Array.from({ length: 120 }, (_, i) => span("2026-03-10", i));
  const next = span("2026-03-11", 0);
  const spans = [...pieces, next];
  const edits = pieces.map((item) => edit(item, match.targetId));
  const other = edit(next, match.targetId);
  const learn = (rows: SpanFieldOverride[], direct = rows.flatMap((row) => directChoices(row, true, false))) =>
    learnCorrections(spans, rows, direct, "UTC", now, ids);
  expect(learn(edits)).toEqual([]);
  expect(learn([...edits, other], [...edits.flatMap((item) => directChoices(item, true, false)), ...directChoices(other, false, true)])).toEqual([]);
  expect(learn([...edits, other])).toEqual([{ ...match, startsOn: "2026-03-13" }]);
  expect(learn([...edits, other, edit(pieces.at(-1) ?? next, null)])).toEqual([]);
  expect(learn([...edits, edit(next, "project-b")])).toEqual([]);
});

it("applies only on the approved date, site and field and keeps manual clears and existing assignments", () => {
  const item = span(date, 0);
  const spans = [span("2026-03-11", 0), item, { ...span(date, 1), projectSource: "manual" as const, projectId: null },
    { ...span(date, 2), privateBrowsing: true }, { ...span(date, 3), site: "other.example" }, { ...span(date, 4), projectId: "project-b" }];
  expect(learnedTargets(spans, [match], [], ids, "UTC", now)).toEqual([{ start: item.start, end: item.end, field: "project", value: "project-a" }]);
  expect(learnedTargets(spans, [match], [edit(item, null)], ids, "UTC", now)).toEqual([]);
  expect(learnedTargets(spans, [match], [], new Set(), "UTC", now)).toEqual([]);
  expect(learnedTargets(spans, [match, { ...match, targetId: "project-b" }], [], ids, "UTC", now)).toEqual([]);
});

it("the shared organizer uses an approved local match once, without adding the preference to the prompt", async () => {
  const { start, end } = span(date, 0);
  const reportingTimeZone = "UTC";
  const observed = reconstructObservedTimeline({ query: { kind: "half-open-range", deviceId, start, end, reportingTimeZone },
    windowEvents: [{ deviceId, start, end, app: "Paint", title: "Document", eventId: "1", bucketId: "window" }],
    idleEvents: [{ deviceId, start, end, status: "not-afk", eventId: "2", bucketId: "afk" }] });
  const edited = reconstructEditedTimeline({ deviceId, observed, entries: [], hiddenSpans: [] });
  const project = (policy = defaultAiPolicy()) => projectTimelinePacket({ edited, reportingTimeZone, workBlocks: [], projects: [{ id: "project-a", name: "Atlas", color: "teal",
    archivedAt: null, createdAt: start, updatedAt: start }], categories: [{ id: "category-z", scope: "global", projectId: null, name: "Review", color: "mint", archivedAt: null, createdAt: start, updatedAt: start }], rules: [], policy, hiddenStrings: [],
    providerId: "claude", model: "default", now, query: { feature: "autopilot", deviceId, date, expectedRevision: 1 } });
  const source = await project();
  const prefs = standardPreferences(deviceId, "claude");
  const stamp = new Date(now).toISOString();
  const run = newRun(prefs, "manual", date, source.preview.packetHash, stamp);
  const plan = (old: typeof run[] = []) => planAutomaticChanges(source, prefs, { assignments: [], titles: [], rules: [] }, run,
    old, { workBlocks: [], fieldOverrides: [] }, new Map(), new Map(), stamp);
  expect((await plan()).changes.overrides).toEqual([]);
  prefs.learned = [match];
  const applied = await plan();
  expect(applied.changes.overrides).toMatchObject([{ projectId: "project-a" }]);
  expect(JSON.stringify(source.preview.packet)).not.toContain("startsOn");
  const declined = { ...applied.run, items: applied.run.items.map((i) => ({ ...i, reverted: true })) };
  expect((await plan([declined])).changes.overrides).toEqual([]);
  const filtered = await project({ ...defaultAiPolicy(), exclusions: [{ id: "omit", targetKind: "app", mode: "omit", pattern: "Paint" }] });
  expect((await planAutomaticChanges(filtered, prefs, { assignments: [], titles: [], rules: [] }, run, [],
    { workBlocks: [], fieldOverrides: [] }, new Map(), new Map(), stamp)).changes.overrides).toEqual([]);
  const input = { expectedRevision: 0, preferences: prefs };
  const agreement = () => consent(defaultAutopilot(), defaultAiPolicy(), input, stamp, reportingTimeZone, source);
  await expect(agreement()).rejects.toThrow();
  prefs.learned = [{ ...match, startsOn: "2026-03-13", targetId: "category-z" }];
  await expect(agreement()).rejects.toThrow();
  prefs.learned = [{ ...match, startsOn: "2026-03-13" }];
  expect((await agreement()).pendingHash).toBeTruthy();
  prefs.learned = [match];
  const handle = source.preview.packet.sessions[0]?.handle;
  const choice = [...source.choices].find(([, id]) => id === "category-z")?.[0];
  if (!handle || !choice) throw new Error("Expected an eligible category");
  const combined = await planAutomaticChanges(source, prefs, { assignments: [{ handle, choice }], titles: [], rules: [] }, run, [],
    { workBlocks: [], fieldOverrides: [] }, new Map(), new Map([[choice, 0.5]]), stamp);
  expect(combined.changes.overrides).toMatchObject([{ projectId: "project-a", categoryId: "category-z", start, end }]);
});
