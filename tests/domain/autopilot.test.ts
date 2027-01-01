import { expect, it } from "vitest";
import raw from "../../fixtures/contracts/autopilot-run.v1.json";
import settings from "../../fixtures/contracts/autopilot-settings.v1.json";
import output from "../../fixtures/contracts/autopilot-organize.v1.json";
import preview from "../../fixtures/contracts/ai-packet-preview.v1.json";
import { autopilotRunSchema, autopilotSettingsSchema, organizeSchema } from "../../src/contracts/autopilot.ts";
import { aiPacketV1Schema } from "../../src/contracts/aiPolicy.ts";
import { reconstructEditedTimeline, reconstructObservedTimeline } from "../../src/domain/index.ts";
import { projectTimelinePacket } from "../../src/shared/aiTimeline.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { budgetBlock, filterActions, mustPause, nextNightly, supportedRule } from "../../src/domain/autopilot.ts";

const run = autopilotRunSchema.parse(raw);
const prefs = autopilotSettingsSchema.parse(settings).preferences;
if (!prefs) throw new Error("Missing test preferences");
const sample = organizeSchema.parse(output);
const packet = aiPacketV1Schema.parse({ ...preview.packet, feature: "autopilot", catalog: [{ id: "p1", name: "Design" }],
  sessions: [{ ...preview.packet.sessions[0], project: null, unassigned: ["project"] }] });

it("allows classification on a completed labeled block without disclosing or replacing its label", async () => {
  const start = "2026-03-09T08:00:00.000Z";
  const end = "2026-03-09T08:30:00.000Z";
  const deviceId = "test";
  const reportingTimeZone = "UTC";
  const workBlocks = [{ deviceId, start, end, id: "blk-written", label: "Previous generated label", note: "Not shared", hidden: false,
    projectMode: "inherit" as const, projectId: null, categoryMode: "inherit" as const, categoryId: null, createdAt: start, updatedAt: start, evidenceFingerprint: null }];
  const observed = reconstructObservedTimeline({ query: { kind: "half-open-range", deviceId, start, end, reportingTimeZone },
    windowEvents: [{ deviceId, start, end, app: "Editor", title: "Document", eventId: "1", bucketId: "window" }],
    idleEvents: [{ deviceId, start, end, status: "not-afk", eventId: "2", bucketId: "afk" }] });
  const edited = reconstructEditedTimeline({ deviceId, observed, workBlocks, entries: [], hiddenSpans: [] });
  const project = (ms: number) => projectTimelinePacket({ edited, reportingTimeZone, workBlocks, projects: [], categories: [], rules: [],
    policy: defaultAiPolicy(), hiddenStrings: [], providerId: "claude", model: "default", now: Date.parse(end) + ms,
    query: { feature: "autopilot", deviceId, date: "2026-03-09", expectedRevision: 1 } });
  expect((await project(1199999)).preview.packet.sessions).toHaveLength(0);
  const source = await project(1200000);
  expect(source.targets).toEqual([]);
  expect(source.preview.packet.sessions[0]).toMatchObject({ canTitle: false, unassigned: ["project", "category"] });
  expect(JSON.stringify(source.preview.packet)).not.toMatch(/Previous generated label|Not shared/);
});

it("uses the next real wall minute in a gap and fires just once during a repeated hour", () => {
  const next = (now: string, at: string) => new Date(nextNightly(Date.parse(now), "America/New_York", at)).toISOString();
  expect(next("2026-03-08T05:00Z", "02:30")).toBe("2026-03-08T07:00:00.000Z");
  expect(next("2026-11-01T04:00Z", "01:30")).toBe("2026-11-01T05:30:00.000Z");
  expect(next("2026-11-01T05:31Z", "01:30")).toBe("2026-11-02T06:30:00.000Z");
});

it("limits background attempts separately from calls, bytes, manual caps and failure backoff", () => {
  const now = Date.parse(run.startedAt);
  const failed = { ...run, status: "failed" as const };
  const hit = { ...failed, reason: "rate-limited" as const };
  const check = (history: typeof run[], offset = 0, date = run.date) => budgetBlock(prefs, history, now + offset * 60000, "UTC", date, "open", 128);
  expect(check([run])).toBeNull();
  expect(check([run, run])).toBe("budget");
  expect(check([{ ...run, calls: 8 }])).toBe("budget");
  expect(check([{ ...run, bytes: prefs.bytesPerDay - 127 }])).toBe("budget");
  expect(check([failed], 14)).toBe("backoff");
  expect(check([failed], 15)).toBeNull();
  expect(check([failed, failed], 59, "2026-03-10")).toBe("backoff");
  expect(check([failed, failed], 60, "2026-03-10")).toBeNull();
  expect(mustPause([hit, hit])).toBe(true);
  expect(mustPause([failed, failed])).toBe(false);
  expect(mustPause([failed, failed, failed])).toBe(true);
  const attempts = Array.from({ length: 20 }, () => ({ ...run, trigger: "manual" as const }));
  expect(budgetBlock({ ...prefs, callsPerDay: 24 }, attempts, now, "UTC", run.date, "cli", 128)).toBe("budget");
});

it("restricts authority and quarantines unfamiliar assignment concentrations and rejected actions", () => {
  expect(organizeSchema.safeParse({ ...output, entries: [] }).success).toBe(false);
  for (const extra of [{ hidden: true }, { start: "2026-01-01" }, { delete: true }]) {
    expect(organizeSchema.safeParse({ ...output, titles: [{ ...output.titles[0], ...extra }] }).success).toBe(false);
  }
  for (const extra of [{ operator: "glob" }, { pattern: "Code*" }]) {
    expect(organizeSchema.safeParse({ ...output, rules: [{ ...output.rules[0], ...extra }] }).success).toBe(false);
  }
  const filter = (share: number, input = sample) => filterActions(input, packet, prefs, new Map([["p1", share]]), new Set([0]));
  expect(filter(0.09).quarantine).toBe(true);
  expect(filter(0.1).quarantine).toBe(false);
  expect(filterActions(sample, packet, prefs, new Map([["p1", 0.5]]), new Set())).toMatchObject({ rejected: 1, quarantine: false });
  expect(filter(1, { ...sample, titles: [{ handle: "s55", title: "Invented" }] }).quarantine).toBe(true);
  expect(filter(1, { ...sample, assignments: [{ handle: "s1", choice: "p404" }] }).quarantine).toBe(true);
  expect(autopilotRunSchema.safeParse({ ...raw, stdout: "Private" }).success).toBe(false);
});

it("requires multi-day literal support and gates all three historical metrics", () => {
  const rule = sample.rules[0];
  if (!rule) throw new Error("Missing test rule");
  const seen = [packet, { ...packet, range: { ...packet.range, localDates: ["2026-03-08"] }, sessions: [...packet.sessions, ...packet.sessions] }];
  const metrics = { matches: 10, conflicts: 1, totalMs: 10000000, affectedMs: 3500000, explicitMs: 3600000, correctMs: 2880000 };
  expect(supportedRule(rule, seen, metrics)).toBe(true);
  expect(supportedRule({ ...rule, pattern: "Studio" }, seen, metrics)).toBe(false);
  expect(supportedRule(rule, [packet, packet, packet], metrics)).toBe(false);
  for (const change of [{ correctMs: 2879999 }, { conflicts: 2 }, { affectedMs: 3500001 }]) {
    expect(supportedRule(rule, seen, { ...metrics, ...change })).toBe(false);
  }
});
