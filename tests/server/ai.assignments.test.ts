import { afterEach, expect, it } from "vitest";
import { AI_PACKETS_PREVIEW_ENDPOINT_PATH, SESSION_ENDPOINT_PATH, parseAiPacketPreviewResponseV1, parseUiSessionResponseV1 } from "../../src/contracts/index.ts";
import { AI_ASSIGNMENTS_GENERATE_PATH, AI_ASSIGNMENTS_APPLY_PATH, AI_ASSIGNMENTS_PATH, assignmentOutputSchema, assignmentReviewSchema, assignmentResultsSchema } from "../../src/contracts/aiAssignments.ts";
import fixture from "../../fixtures/contracts/ai-assignments.v1.json";
import { classificationIssue, planAssignments, validClassification } from "../../src/domain/aiSuggestions.ts";
import { sampleQuery } from "../../src/shared/assignments.ts";
import { projectTimelinePacket } from "../../src/shared/aiTimeline.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { getLocalDayRange, reconstructObservedTimeline, reconstructEditedTimeline } from "../../src/domain/index.ts";
import { createAiService } from "../../src/server/ai/index.ts";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository, createSqliteTimelineRepository } from "../../src/server/storage/index.ts";
import { createFakeAiCliExecutable } from "../helpers/fakeAiCli.ts";
import { createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-assign-");
afterEach(() => harness.cleanup());
const scope = { deviceId: "test-studio", date: "2026-03-09" };
it("keeps rule confirmation separate from selecting session assignments", () => {
  expect(assignmentOutputSchema.parse(fixture.output)).toEqual(fixture.output);
  expect(assignmentReviewSchema.parse(fixture.review).ids[0]).toBe(assignmentResultsSchema.parse(fixture.results).items[0]?.id);
  expect(assignmentReviewSchema.safeParse({ ...fixture.review, action: "apply-rule" }).success).toBe(false);
});
const at = (minute: number) => new Date(Date.parse("2026-03-09T09:00:00Z") + minute * 60000).toISOString();

it("combines both fields without filling an excluded gap and caps a DST sample at the configured limit", async () => {
  const reportingTimeZone = "America/New_York";
  const day = getLocalDayRange("2026-11-01", reportingTimeZone);
  const time = (minute: number) => new Date(Date.parse(day.start) + minute * 60000).toISOString();
  const { deviceId } = scope;
  const observed = reconstructObservedTimeline({ query: { kind: "half-open-range", start: day.start, end: day.end, reportingTimeZone, deviceId },
    windowEvents: ["Studio", "1Password", "Studio"].map((app, i) => ({ deviceId, bucketId: "window", eventId: `${i}`, app, title: "Draft",
      start: time(i), end: time(i + 1) })),
    idleEvents: [{ deviceId, bucketId: "afk", eventId: "1", start: time(0), end: time(3), status: "not-afk" }] });
  const edited = reconstructEditedTimeline({ observed, deviceId, entries: [], hiddenSpans: [] });
  const source = await projectTimelinePacket({ edited, reportingTimeZone, projects: [], categories: [], rules: [], workBlocks: [],
    hiddenStrings: [deviceId], providerId: "demo", model: "default", now: 0, policy: defaultAiPolicy(),
    query: { feature: "classify-rules", date: "2026-11-01", deviceId, expectedRevision: 1 } });
  const [example] = assignmentResultsSchema.parse(fixture.results).items;
  if (!example) throw new Error("No fixture");
  const row = { ...example, start: time(0), end: time(3) };
  const ranges = planAssignments([row, { ...row, field: "project", value: "atlas" }], source.spans);
  expect(ranges.map((r) => [r.start, r.end, r.project?.mode, r.category?.mode])).toEqual([
    [time(0), time(1), "manual", "manual"], [time(2), time(3), "manual", "manual"],
  ]);
  for (const hours of [336, 48]) {
    const sample = sampleQuery(source, hours * 3600000);
    expect(Date.parse(sample.end) - Date.parse(sample.start)).toBe(hours * 3600000);
  }
});

it.each([
  { provider: "claude", sqlite: false }, { provider: "claude", sqlite: true },
  { provider: "codex", sqlite: false }, { provider: "codex", sqlite: true },
  { provider: "agy", sqlite: false }, { provider: "opencode", sqlite: false },
] as const)("checks the $provider rule schema, dry run, manual work and Undo (sqlite=$sqlite)", async ({ provider, sqlite }) => {
  const dataDir = harness.createTempDir();
  const repo = sqlite ? await createSqliteTimelineRepository({ dataDir }) : createInMemoryTimelineRepository();
  const { deviceId } = scope;
  const events = ["Studio", "Notes", "Studio", "Review", "Studio", "Mail", "Studio"].map((app, i) => ({
    id: i + 1, timestamp: at(i * 10), duration: 600, data: { app, title: "Personal draft" },
  }));
  const aw = await harness.createFakeAw({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: events,
    [`aw-watcher-afk_${deviceId}`]: [{ id: 1, timestamp: at(0), duration: 4200, data: { status: "not-afk" } }],
  } });
  const executablePath = createFakeAiCliExecutable(dataDir, `fake-${provider}`, { provider, scenario: "classify-rules" });
  const config = resolveServerConfig({ dataDir, serveClient: false, activityWatchUrl: aw.url,
    reportingTimeZone: "UTC", uiBootstrapSecret: "example-bootstrap", ai: { enabled: true, activeProvider: provider,
      providers: { [provider]: { executablePath } } } }, {});
  const aiService = createAiService(config, { env: { PATH: "" } });
  const app = harness.trackApp(await createApp(config, { aiService, timelineRepository: repo }));
  const base = { host: "127.0.0.1:43110", origin: "http://127.0.0.1:43110" };
  const login = await app.inject({ method: "POST", url: SESSION_ENDPOINT_PATH, headers: { ...base, "x-daysplice-bootstrap": "example-bootstrap" } });
  const cookie = login.cookies[0];
  if (!cookie) throw new Error("Missing cookie");
  const headers = { ...base, cookie: `${cookie.name}=${cookie.value}`, "x-daysplice-csrf": parseUiSessionResponseV1(login.json()).csrfToken };
  const post = (url: string, payload: object, auth = {}) => app.inject({ method: "POST", url, headers: { ...headers, ...auth }, payload });
  try {
    for (const path of [AI_ASSIGNMENTS_PATH, AI_ASSIGNMENTS_APPLY_PATH, AI_ASSIGNMENTS_GENERATE_PATH]) {
      expect((await post(path, scope, { authorization: "Bearer dsp_mcp_test" })).statusCode).toBe(403);
      expect((await post(path, scope, { "x-daysplice-csrf": "invalid" })).statusCode).toBe(401);
    }
    const project = repo.createProject({ name: "Past work", color: "teal" }).project;
    if (!project) throw new Error("Missing test project");
    repo.updateProject(project.id, { archived: true });
    repo.createWorkBlock({ deviceId, start: at(0), end: at(10), label: "Kept", categoryMode: "manual", categoryId: "cat-meeting" });
    repo.setSpanFieldOverride({ deviceId, start: at(20), end: at(30), category: { mode: "manual", value: null } });
    const { previewId, packetHash, packet } = parseAiPacketPreviewResponseV1((await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH,
      { ...scope, expectedRevision: 1, feature: "classify-rules" })).json());
    expect(JSON.stringify(packet)).not.toMatch(/Past work|Personal draft|cat-research/);
    const session = packet.sessions.find((s) => s.unassigned?.includes("category"));
    const choice = packet.catalog?.find((c) => c.name === "Research");
    if (!session || !choice) throw new Error("Missing eligible choice");
    const item = { field: "category", choice: choice.id, match: "session", pattern: "", rationale: "Draft review.", handle: session.handle } as const;
    expect(validClassification({ proposals: [item] }, packet)).toBe(true);
    expect(classificationIssue({ proposals: [item, item] }, packet)).toBe("assignment");
    expect(classificationIssue({ proposals: [{ ...item, pattern: "Studio" }] }, packet)).toBe("rule");
    const disclosed = { ...packet, sessions: [{ ...session, sanitizedTitles: ["Draft"], minimizedUrls: ["https://example.org/docs"] }] };
    expect(validClassification({ proposals: [{ ...item, match: "title", pattern: "Draft" }] }, disclosed)).toBe(true);
    expect(validClassification({ proposals: [{ ...item, match: "url", pattern: "https://example.org/docs" }] }, disclosed)).toBe(true);
    for (const invalid of [{ choice: "invented" }, { handle: "s999" }, { rationale: "Worked for 4h" },
      { match: "title" as const, pattern: "Personal draft" }, { match: "url" as const, pattern: "https://example.org" }]) {
      expect(validClassification({ proposals: [{ ...item, ...invalid }] }, packet)).toBe(false);
    }
    const generated = await post(AI_ASSIGNMENTS_GENERATE_PATH, { ...scope, approval: { previewId, packetHash, remember: false } });
    expect(generated.statusCode, generated.body.slice(0, 300)).toBe(200);
    const data = assignmentResultsSchema.parse(generated.json());
    expect(data.error).toBeNull();
    const assignments = data.items.filter((s) => !s.rule);
    expect(assignments.map((r) => r.start)).toEqual([at(40), at(60)]);
    const rule = data.items.find((s) => s.rule);
    if (!rule?.sample) throw new Error("Missing dry run");
    expect(rule.sample.summary.changedSpanCount).toBe(2);
    expect(rule.sample.summary.manualOverrideConflictCount).toBe(2);
    const approve = { ...scope, ids: [rule.id], action: "apply-rule", previewHash: rule.sample.previewHash };
    expect((await post(AI_ASSIGNMENTS_APPLY_PATH, approve)).statusCode).toBe(400);
    repo.setSpanFieldOverride({ deviceId, start: at(40), end: at(50), category: { mode: "manual", value: "cat-study" } });
    const late = await post(AI_ASSIGNMENTS_APPLY_PATH, { ...scope, ids: assignments.map((s) => s.id), action: "assign" });
    expect(late.statusCode).toBe(409);
    expect(late.json().code).toBe("suggestion-stale");
    const changed = assignmentResultsSchema.parse((await post(AI_ASSIGNMENTS_PATH, scope)).json());
    expect(changed.items.some((r) => r.rule)).toBe(false);
    repo.undoLatest();
    expect((await post(AI_ASSIGNMENTS_APPLY_PATH, { ...approve, allHistory: true, previewHash: "0".repeat(64) })).statusCode).toBe(409);
    expect((await post(AI_ASSIGNMENTS_APPLY_PATH, { ...approve, allHistory: true })).statusCode).toBe(200);
    expect(repo.listRules().rules).toHaveLength(1);
    expect(repo.listRevisions().revisions[0]?.sourceSuggestionId).toBe(rule.id);
    repo.undoLatest();
    expect(repo.listRules().rules).toHaveLength(0);
    const before = repo.listDeviceState(deviceId);
    const direct = repo.recentCorrections(deviceId);
    expect(direct).toHaveLength(1);
    const accepted = await post(AI_ASSIGNMENTS_APPLY_PATH, { ...scope, ids: assignments.map((s) => s.id), action: "assign" });
    expect(accepted.statusCode, accepted.body.slice(0, 100)).toBe(200);
    const after = repo.listDeviceState(deviceId);
    expect(after.revision).toBe(before.revision + 1);
    expect(after.workBlocks).toEqual(before.workBlocks);
    expect(after.fieldOverrides).toHaveLength(3);
    expect(repo.recentCorrections(deviceId)).toEqual(direct);
    expect(after.fieldOverrides).toEqual(expect.arrayContaining([...before.fieldOverrides]));
    repo.undoLatest();
    expect(repo.listDeviceState(deviceId).fieldOverrides).toEqual(before.fieldOverrides);
  } finally { repo.close(); }
});
