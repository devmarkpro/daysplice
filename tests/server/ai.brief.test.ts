import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes } from "node:crypto";
import { autopilotPaths as paths, autopilotResponseSchema } from "../../src/contracts/autopilot.ts";
import { standardPreferences } from "../../src/domain/autopilot.ts";
import { triggerAutopilot } from "../../src/cli/httpClient.ts";
import { createAutopilotRunner } from "../../src/server/ai/autopilot/runner.ts";
import { createActivityWatchAdapter } from "../../src/server/activitywatch/index.ts";
import { defaultAutopilot } from "../../src/domain/autopilot.ts";
import { NARRATIVE_PATH, NARRATIVE_GENERATE_PATH, narrativeResponseSchema } from "../../src/contracts/aiNarrative.ts";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { AI_BRIEF_PATH, AI_GENERATE_BRIEF_PATH, briefResponseV1Schema } from "../../src/contracts/aiBrief.ts";
import { AI_PACKETS_PREVIEW_ENDPOINT_PATH, SESSION_ENDPOINT_PATH, parseAiPacketPreviewResponseV1, parseUiSessionResponseV1 } from "../../src/contracts/index.ts";
import { createAiService } from "../../src/server/ai/index.ts";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository, createSqliteTimelineRepository, DEFAULT_SQLITE_MIGRATIONS } from "../../src/server/storage/index.ts";
import { createFakeAiCliExecutable, type FakeAiCliScenario } from "../helpers/fakeAiCli.ts";
import { createLogCollector, createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-brief-");
afterEach(() => harness.cleanup());
const scope = { deviceId: "test-studio", date: "2026-03-09" };
const key = { deviceId: scope.deviceId, rangeStart: "2026-03-09T00:00:00.000Z", rangeEnd: "2026-03-10T00:00:00.000Z" };

async function setup(scenario: FakeAiCliScenario, { sqlite = false, bounded = false, provider = "claude" }:
  { sqlite?: boolean; bounded?: boolean; provider?: "claude" | "codex" } = {}) {
  const dataDir = harness.createTempDir();
  const repo = sqlite ? await createSqliteTimelineRepository({ dataDir }) : createInMemoryTimelineRepository();
  const { deviceId } = scope;
  const event = { id: 1, timestamp: "2026-03-09T09:00:00Z", duration: 1800 };
  const aw = await harness.createFakeAw({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: [{ ...event, data: { app: "Slate Editor", title: "Synthetic private title" } }],
    [`aw-watcher-afk_${deviceId}`]: [{ ...event, data: { status: "not-afk" } }],
  } });
  const log = createLogCollector();
  const pidFilePath = join(dataDir, "running.json");
  const executablePath = createFakeAiCliExecutable(dataDir, `fake-${provider}`, { provider, scenario, pidFilePath });
  const token = `dsp_auto_${randomBytes(32).toString("base64url")}`;
  const config = resolveServerConfig({ dataDir, serveClient: false, activityWatchUrl: aw.url, logger: true,
    ...(scenario === "autopilot" ? { now: () => new Date("2026-03-10T12:00:00Z") } : {}),
    reportingTimeZone: "UTC", uiBootstrapSecret: "example-bootstrap", ai: { enabled: true, activeProvider: provider,
      autopilot: { triggerTokenSha256: createHash("sha256").update(token).digest("hex") },
      providers: { [provider]: { executablePath } } },
    ...(bounded ? { activityWatch: { maxRangeMs: 21600000, chunkDurationMs: 21600000 } } : {}) }, {});
  const aiService = createAiService(config, { env: { PATH: "" }, killGraceMs: 100 });
  const app = harness.trackApp(await createApp(config, { aiService, logStream: log.stream, timelineRepository: repo }));
  const origin = scenario === "hang" || scenario === "autopilot" ? await app.listen({ host: "127.0.0.1", port: 0 }) : "http://127.0.0.1:43110";
  const base = { host: new URL(origin).host, origin };
  const login = await app.inject({ method: "POST", url: SESSION_ENDPOINT_PATH,
    headers: { ...base, "x-daysplice-bootstrap": "example-bootstrap" } });
  const cookie = login.cookies[0];
  if (!cookie) throw new Error("Missing cookie");
  const headers = { ...base, cookie: `${cookie.name}=${cookie.value}`, "x-daysplice-csrf": parseUiSessionResponseV1(login.json()).csrfToken };
  const post = (url: string, payload: object, auth = {}) => app.inject({ method: "POST", url, headers: { ...headers, ...auth }, payload });
  async function request(feature = "daily-brief") {
    const res = await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH, { ...scope, expectedRevision: 1, feature });
    const { previewId, packetHash } = parseAiPacketPreviewResponseV1(res.json());
    return { ...scope, approval: { previewId, packetHash, remember: true },
      style: { language: "English", length: "short", instructions: "Synthetic style only" } };
  }
  return { aw, dataDir, repo, post, request, log, headers, pidFilePath, executablePath, app, origin, token, config, aiService };
}

it("keeps aggregate review available when the optional focus read exceeds the upstream limit", async () => {
  const { repo, post } = await setup("narrative", { bounded: true });
  const period = { startDate: scope.date, endDate: "2026-03-15", categoryId: null, projectId: null };
  try {
    const preview = await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH, { deviceId: scope.deviceId, basis: "edited", period, feature: "range-review", expectedRevision: 1 });
    expect(preview.statusCode, preview.body.slice(0, 120)).toBe(200);
    expect(parseAiPacketPreviewResponseV1(preview.json()).packet.facts[0]?.durationMs).toBe(1800000);
  } finally { repo.close(); }
});

it.each(["open", "periodic", "nightly"] as const)("runs %s on the injected local clock, then stops", async (trigger) => {
  const { repo, config, aiService, app, aw } = await setup("autopilot");
  aw.behavior.buckets = { ...aw.behavior.buckets, studio: { id: "studio", client: "Draft", type: "work", hostname: scope.deviceId } };
  aw.behavior.eventsByBucket = { ...aw.behavior.eventsByBucket, studio: [
    { id: 2, timestamp: "2026-03-09T09:10:00Z", duration: 20, data: { task: "Storyboard" } },
  ] };
  let clock = Date.parse(trigger === "periodic" ? "2026-03-09T12:00:00Z" : "2026-03-10T01:00:00Z");
  const preferences = standardPreferences(scope.deviceId, "claude");
  if (trigger === "periodic") delete preferences.watcherContext;
  preferences.onOpen = trigger === "open";
  preferences.periodicMinutes = trigger === "periodic" ? 30 : 0;
  preferences.nightly = trigger === "nightly";
  repo.putAutopilot({ ...defaultAutopilot(), state: "active", revision: 1, consentHash: "a".repeat(64), firstRun: false, preferences }, 0);
  const runner = createAutopilotRunner({ now: () => new Date(clock), activityWatchAdapter: createActivityWatchAdapter({
    activityWatchUrl: config.activityWatchUrl, reportingTimeZone: config.reportingTimeZone, adapterConfig: config.activityWatch }),
    aiService, getRepositoryForRead: () => repo, getRepositoryForWrite: async () => repo, aiHiddenStrings: [], reportingTimeZone: "UTC" });
  const call = vi.spyOn(aiService, "runStructured");
  try {
    runner.opened();
    clock += trigger === "open" ? 44999 : trigger === "periodic" ? 1799999 : 7199999;
    await runner.tick();
    expect(call).not.toHaveBeenCalled();
    clock += trigger === "nightly" ? 3600000 : 1;
    await runner.tick();
    expect(call.mock.calls[0]?.[0].priority).toBe("background");
    expect(call.mock.calls[0]?.[0].promptText.includes("Storyboard")).toBe(trigger !== "periodic");
    expect(repo.autopilotRuns()[0]).toMatchObject({ status: "applied", date: scope.date, trigger });
    runner.opened();
    clock += 1800001;
    await runner.tick();
    expect(call).toHaveBeenCalledTimes(1);
    await runner.stop();
    expect((await runner.run({ date: scope.date }, "manual")).outcome).toBe("paused");
    expect(call).toHaveBeenCalledTimes(1);
  } finally { await runner.stop(); await app.close(); repo.close(); }
});

it("retries a failed Brief without adding empty revisions and withdraws the resulting artifact", async () => {
  const { app, aiService, repo, post } = await setup("autopilot");
  try {
    const prefs = standardPreferences(scope.deviceId, "claude");
    prefs.actions = { titles: false, assignments: false, rules: false, brief: true, weekly: false };
    repo.putAutopilot({ ...defaultAutopilot(), revision: 1, state: "active", preferences: prefs, consentHash: "b".repeat(64), firstRun: false }, 0);
    const real = aiService.getAiConfig();
    const guard = vi.spyOn(aiService, "getAiConfig").mockReturnValue({ ...real, autopilot: { enabled: false } });
    await post(paths.runs, { date: scope.date });
    expect(repo.autopilotRuns()).toEqual([]);
    guard.mockRestore();
    vi.spyOn(aiService, "runStructured").mockRejectedValueOnce(new Error("Synthetic failure"));
    await post(paths.runs, { date: scope.date });
    expect(repo.autopilotRuns()[0]).toMatchObject({ status: "failed", postFingerprint: null });
    await post(paths.runs, { date: scope.date });
    const run = repo.autopilotRuns()[0];
    if (!run) throw new Error("Missing artifact run");
    expect(run.status).toBe("applied");
    expect(repo.listRevisions().revisions).toEqual([]);
    expect(repo.getBrief(key)).not.toBeNull();
    repo.rollbackAutopilot(run.id, undefined, 0, false);
    expect(repo.getBrief(key)).toBeNull();
  } finally { await app.close(); repo.close(); }
});

it("pauses anomalous output before writing and requires new consent after policy changes", async () => {
  const { app, headers, post, repo, token, origin, executablePath } = await setup("autopilot");
  try {
    const preferences = standardPreferences(scope.deviceId, "claude");
    const put = (payload: object) => app.inject({ method: "PUT", url: paths.settings, headers, payload });
    const config = { expectedRevision: 0, preferences };
    const consentHash = (await put(config)).json().pendingHash;
    expect((await put({ ...config, consentHash, preferences: { ...preferences, privateNotes: true } })).statusCode).toBe(409);
    expect((await put({ ...config, consentHash })).statusCode).toBe(200);
    writeFileSync(`${executablePath}.anomaly`, "synthetic");
    const response = await post(paths.runs, { date: scope.date });
    expect(response.json().runs[0]).toMatchObject({ status: "quarantined", rejected: 1, revision: null });
    expect(repo.getAutopilot().state).toBe("paused");
    expect(repo.listDeviceState(scope.deviceId)).toMatchObject({ workBlocks: [], fieldOverrides: [], entries: [], hiddenSpans: [], revision: 0 });
    const policy = repo.getAiPolicy();
    repo.putAiPolicy({ expectedRevision: 1, fields: { ...policy.fields, windowTitles: true }, privateBrowsingMode: "omit", exclusions: [] });
    expect((await post(paths.resume, {})).statusCode).toBe(409);
    expect((await triggerAutopilot(origin, token, "runs", 5000, { date: "yesterday" }))?.exitCode).toBe(4);
    expect(repo.listAiRuns().totalCount).toBe(1);
  } finally { await app.close(); repo.close(); }
});

it.each([false, true])("requires consent, previews once, deduplicates and preserves edits when disabled (sqlite=%s)", async (sqlite) => {
  const { app, headers, post, repo, token, origin, log, dataDir } = await setup("autopilot", { sqlite });
  const put = (payload: object) => app.inject({ method: "PUT", url: paths.settings, headers, payload });
  const preferences = standardPreferences(scope.deviceId, "claude");
  preferences.actions.brief = preferences.actions.weekly = true;
  const config = { expectedRevision: 0, preferences };
  const input = { date: scope.date, weekly: true };
  try {
    expect(repo.getAutopilot().state).toBe("off");
    expect((await post(paths.runs, input, { authorization: "Bearer dsp_mcp_test" })).statusCode).toBe(403);
    expect((await post(paths.runs, input, { "x-daysplice-csrf": "bad" })).statusCode).toBe(401);
    expect((await post(AI_BRIEF_PATH, scope, { authorization: `Bearer ${token}` })).statusCode).toBe(403);
    const consentHash = (await put(config)).json().pendingHash;
    expect(consentHash).toMatch(/^[0-9a-f]{64}$/);
    expect(repo.getAutopilot().state).toBe("off");
    expect((await put({ ...config, consentHash: "a".repeat(64) })).statusCode).toBe(409);
    expect((await put({ ...config, consentHash })).statusCode).toBe(200);
    expect((await triggerAutopilot(origin, token, "runs", 5000, input))?.exitCode).toBe(4);
    const preview = await post(paths.runs, input);
    expect(preview.json().preview?.labels, preview.body.slice(-650)).toBe(1);
    expect(repo.getState().currentRevision).toBe(0);
    const applied = await post(paths.runs, { ...input, confirm: preview.json().pendingHash });
    const run = autopilotResponseSchema.parse(applied.json()).runs[0];
    expect(run?.status, applied.body.slice(-650)).toBe("applied");
    expect(run?.artifacts, applied.body.slice(-650)).toHaveLength(2);
    expect(repo.listRevisions().revisions).toMatchObject([{ operation: "autopilot-apply", actorKind: "autopilot", autopilotRunId: run?.id }]);
    expect((await triggerAutopilot(origin, token, "runs", 5000, input))?.run?.status).toBe("unchanged");
    expect(repo.listAiRuns().totalCount).toBe(3);
    expect((await triggerAutopilot(origin, token, "pause", 5000))?.state).toBe("paused");
    expect((await put({ expectedRevision: 2, preferences: null })).statusCode).toBe(200);
    expect(repo.getBrief(key)).not.toBeNull();
    const block = repo.listDeviceState(scope.deviceId).workBlocks[0];
    if (!block || !run) throw new Error("Missing generated block");
    repo.updateWorkBlock(block.id, { label: "Handwritten" });
    const url = `${paths.runs}/${run.id}/rollback`;
    const review = (await post(url, {})).json();
    expect(review.retained).toBe(1);
    expect((await post(url, { confirm: review.pendingHash })).statusCode).toBe(200);
    expect(repo.getBrief(key)).toBeNull();
    expect(repo.listDeviceState(scope.deviceId).workBlocks[0]?.label).toBe("Handwritten");
    repo.undoLatest();
    expect(repo.getBrief(key)).not.toBeNull();
    expect(log.getText() + JSON.stringify([repo.autopilotRuns(), repo.listAiRuns()])).not.toMatch(/Synthetic private|Review design notes|dsp_auto_|Revised a draft/);
    if (sqlite) {
      repo.close();
      const restored = await createSqliteTimelineRepository({ dataDir });
      try {
        expect(restored.autopilotRuns()[0]?.status).toBe("applied");
        expect(restored.getAutopilot().state).toBe("off");
      } finally { restored.close(); }
    }
  } finally { await app.close(); repo.close(); }
});

it.each([false, true])("requires the approved period and checks saved reviews after edits (sqlite=%s)", async (sqlite) => {
  const { repo, post, log, executablePath } = await setup("narrative", { sqlite });
  const query = { deviceId: scope.deviceId, basis: "edited", period: { startDate: scope.date, endDate: "2026-03-15", categoryId: null, projectId: null } };
  const approve = async () => {
    const result = await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH, { ...query, feature: "range-review", expectedRevision: 1 });
    expect(result.statusCode, result.body.slice(0, 120)).toBe(200);
    const { previewId, packetHash, packet } = parseAiPacketPreviewResponseV1(result.json());
    expect(packet.sessions).toHaveLength(0);
    expect(packet.facts[0]?.durationMs).toBe(1_800_000);
    return { previewId, packetHash, remember: false };
  };
  try {
    expect((await post(NARRATIVE_PATH, query, { authorization: "Bearer dsp_mcp_example" })).statusCode).toBe(403);
    expect((await post(NARRATIVE_GENERATE_PATH, { ...query, basis: "observed", approval: await approve() })).statusCode).toBe(409);
    const result = await post(NARRATIVE_GENERATE_PATH, { ...query, approval: await approve() });
    expect(result.statusCode, result.body.slice(0, 160)).toBe(200);
    const { artifact } = narrativeResponseSchema.parse(result.json());
    expect(artifact?.output.highlights[0]?.citation).toBe("period");
    expect(JSON.stringify(repo.listAiRuns()) + log.getText()).not.toMatch(/Active time totaled|Synthetic private/);
    expect((await post(NARRATIVE_PATH, query)).json().stale).toBe(false);
    repo.createEntry({ deviceId: scope.deviceId, label: "Planning", start: "2026-03-10T13:00:00Z", end: "2026-03-10T13:05:00Z" });
    expect((await post(NARRATIVE_PATH, query)).json().stale).toBe(true);
    expect(repo.listAiRuns().totalCount).toBe(1);
    repo.undoLatest();
    repo.clearAiRuns();
    expect((await post(NARRATIVE_PATH, query)).json().artifact).toEqual(artifact);
    writeFileSync(`${executablePath}.invalid`, "invalid");
    const failed = await post(NARRATIVE_GENERATE_PATH, { ...query, approval: await approve() });
    expect(failed.json().error.code).toBe("invalid-output");
    expect(failed.json().error.message).toContain("verify a fact");
    expect(repo.listAiRuns().totalCount).toBe(2);
    expect(failed.json().artifact).toEqual(artifact);
    expect(failed.body).not.toContain("Invented");
  } finally { repo.close(); }
});

it.each([false, true])("repairs once, persists an evidence-linked result and detects edits (sqlite=%s)", async (sqlite) => {
  const { repo, request, post, log, dataDir } = await setup("brief-repair", { sqlite });
  try {
    for (const path of [AI_BRIEF_PATH, AI_GENERATE_BRIEF_PATH]) {
      expect((await post(path, scope, { authorization: "Bearer dsp_mcp_test" })).statusCode).toBe(403);
      expect((await post(path, scope, { "x-daysplice-csrf": "invalid" })).statusCode).toBe(401);
    }
    expect((await post(AI_GENERATE_BRIEF_PATH, await request("session-titles"))).statusCode).toBe(409);
    expect((await post(AI_GENERATE_BRIEF_PATH, { ...await request(), date: "2026-03-10" })).statusCode).toBe(409);
    expect(repo.listAiRuns().totalCount).toBe(0);
    const approved = await request();
    const res = await post(AI_GENERATE_BRIEF_PATH, approved);
    expect(res.statusCode, res.body.slice(0, 140)).toBe(200);
    const { artifact, stale } = briefResponseV1Schema.parse(res.json());
    expect(artifact?.brief.highlights[0]?.text).toBe("Revised a draft for {f1}.");
    expect(artifact?.facts[0]?.durationMs).toBe(1_800_000);
    expect(artifact?.citations).toEqual([{ handle: "s1", start: "2026-03-09T09:00:00.000Z" }]);
    expect(stale).toBe(false);
    expect((await post(AI_GENERATE_BRIEF_PATH, approved)).statusCode).toBe(409);
    const history = repo.listAiRuns();
    expect(history.totalCount).toBe(2);
    expect(history.runs.map((r) => r.status).sort()).toEqual(["error", "ok"]);
    expect(JSON.stringify(history) + log.getText()).not.toMatch(/Synthetic private|Synthetic style|Revised a draft|report 12h|Slate Editor/);
    expect(repo.getAiPolicy().rememberedApprovals).toHaveLength(1);
    expect((await post(AI_BRIEF_PATH, scope)).json().stale).toBe(false);
    if (sqlite) {
      const policy = repo.getAiPolicy();
      repo.putAiPolicy({ expectedRevision: 1, fields: policy.fields, privateBrowsingMode: "private", exclusions: [] });
    } else {
      repo.createEntry({ deviceId: scope.deviceId, label: "Lunch", start: "2026-03-09T09:00:00Z", end: "2026-03-09T09:10:00Z" });
    }
    expect((await post(AI_BRIEF_PATH, scope)).json().stale).toBe(true);
    expect(repo.listAiRuns().totalCount).toBe(2);
    expect(repo.getBrief({ ...key, deviceId: "other" })).toBeNull();
    expect(repo.getBrief(key)).toEqual(artifact);
    if (sqlite) {
      const reopened = await createSqliteTimelineRepository({ dataDir });
      try { expect(reopened.getBrief(key)).toEqual(artifact); } finally { reopened.close(); }
    }
  } finally { repo.close(); }
});

it("cancels a running brief on disconnect and keeps only cancelled run metadata", async () => {
  const { headers, request, repo, pidFilePath } = await setup("hang");
  const controller = new AbortController();
  const body = JSON.stringify(await request());
  const send = fetch(`${headers.origin}${AI_GENERATE_BRIEF_PATH}`, { method: "POST", body,
    headers: { ...headers, "content-type": "application/json" }, signal: controller.signal });
  try {
    await vi.waitFor(() => expect(existsSync(pidFilePath)).toBe(true), { timeout: 3000 });
  } finally {
    controller.abort();
    await send.catch(() => undefined);
  }
  await vi.waitFor(() => expect(repo.listAiRuns().runs[0]?.status).toBe("cancelled"), { timeout: 3000 });
  expect(repo.getBrief(key)).toBeNull();
  repo.close();
});

it.each(["codex", "claude"] as const)("repairs a domain in %s prose using only a safe hint and the same packet", async (provider) => {
  const { post, repo, request, aiService, log } = await setup("brief-domain", { provider });
  const calls = vi.spyOn(aiService, "runStructured");
  try {
    const result = await post(AI_GENERATE_BRIEF_PATH, await request());
    const { artifact, error } = briefResponseV1Schema.parse(result.json());
    expect(error).toBeNull();
    expect(artifact?.brief.highlights[0]?.text).toBe("Revised a draft for {f1}.");
    expect(calls).toHaveBeenCalledTimes(2);
    const prompts = calls.mock.calls.map(([run]) => run.promptText);
    expect(prompts[0]).not.toContain("Remove domain names");
    expect(prompts[1]).toContain("Remove domain names");
    expect(prompts[1]?.split("Activity: ")[1]).toEqual(prompts[0]?.split("Activity: ")[1]);
    expect(result.body + JSON.stringify(repo.listAiRuns()) + log.getText() + prompts.join("")).not.toContain("studio.example");
  } finally { repo.close(); }
});

it.each([
  ["garbage", "readable JSON"], ["schema-violation", "invalid fields"], ["brief-bounds", "item count"],
  ["brief-mixed", "invalid fields"],
] as const)("distinguishes %s from a grounding error without saving the response", async (scenario, message) => {
  const { post, repo, request, aiService } = await setup(scenario);
  const calls = vi.spyOn(aiService, "runStructured");
  try {
    const result = await post(AI_GENERATE_BRIEF_PATH, await request());
    const response = briefResponseV1Schema.parse(result.json());
    expect(response.artifact).toBeNull();
    expect(response.error?.code).toBe("invalid-output");
    expect(response.error?.message).toContain(message);
    expect(repo.listAiRuns().totalCount).toBe(2);
    const repair = calls.mock.calls[1]?.[0].promptText;
    expect(repair).toBeDefined();
    expect(result.body + repair).not.toMatch(/not-a-boolean|not valid json output|unexpected-private-field/);
  } finally { repo.close(); }
});

it("does not save or return a rejected response after a second grounding failure", async () => {
  const { post, repo, request } = await setup("brief-invalid");
  const result = await post(AI_GENERATE_BRIEF_PATH, await request());
  expect(result.json()).toMatchObject({ artifact: null, error: { code: "invalid-output" } });
  expect(result.json().error.message).toContain("measurement");
  expect(result.json().error.guidance).not.toContain("ai doctor");
  expect(result.body).not.toContain("report 12h");
  expect(repo.getBrief(key)).toBeNull();
  expect(repo.listAiRuns().totalCount).toBe(2);
  repo.close();
});

it("backs up the policy database before migration 007", async () => {
  const dataDir = harness.createTempDir();
  const old = await createSqliteTimelineRepository({ dataDir, migrations: DEFAULT_SQLITE_MIGRATIONS.filter((m) => m.version <= 6) });
  const policy = old.getAiPolicy();
  old.putAiPolicy({ expectedRevision: 1, fields: policy.fields, privateBrowsingMode: "private", exclusions: [] });
  old.close();
  const repo = await createSqliteTimelineRepository({ dataDir });
  try {
    if (!repo.lastPreMigrationBackupPath) throw new Error("Missing backup");
    const backup = new DatabaseSync(repo.lastPreMigrationBackupPath, { readOnly: true });
    try {
      expect(backup.prepare("PRAGMA integrity_check").get()?.["integrity_check"]).toBe("ok");
      expect(backup.prepare("SELECT MAX(version) AS v FROM schema_migrations").get()?.["v"]).toBe(6);
      expect(backup.prepare("SELECT policy_revision FROM ai_disclosure_policy").get()?.["policy_revision"]).toBe(2);
    } finally { backup.close(); }
    expect(repo.getBrief(key)).toBeNull();
    expect(repo.getAiPolicy().policyRevision).toBe(2);
  } finally { repo.close(); }
});

it.each(["codex", "claude"] as const)("passes only approved watcher hints to the fake %s CLI", async (provider) => {
  const { aw, post, request, aiService, repo, log } = await setup("brief-domain", { provider });
  const calls = vi.spyOn(aiService, "runStructured");
  aw.behavior.buckets = { ...aw.behavior.buckets, extra: { id: "extra", client: "Builder", type: "task.run", hostname: scope.deviceId } };
  aw.behavior.eventsByBucket = { ...aw.behavior.eventsByBucket, extra: [
    { id: 44, timestamp: "2026-03-09T09:11:00Z", duration: 80, data: { cwd: "/synthetic/Armature", secret: "not-permitted" } },
  ] };
  try {
    const approval = await request();
    const result = await post(AI_GENERATE_BRIEF_PATH, approval);
    expect(result.statusCode).toBe(200);
    const prompt = calls.mock.calls[0]?.[0].promptText.split("Activity: ")[1] ?? "";
    expect(prompt).toContain("Armature");
    expect(prompt).not.toMatch(/synthetic\/|not-permitted/);
    expect(createHash("sha256").update(prompt).digest("hex")).toBe(approval.approval.packetHash);
    expect(JSON.stringify(repo.listAiRuns()) + log.getText()).not.toContain("Armature");
  } finally { repo.close(); }
});

function useNamingWeek(aw: Awaited<ReturnType<typeof setup>>["aw"]) {
  const events = [7, 8, 9].flatMap((day) => [10, 13].map((hour) => ({ id: day * 24 + hour, duration: 1800,
    timestamp: `2026-03-0${day}T${hour}:00:00.000Z` })));
  const windows = events.map((e) => ({ ...e, data: { app: "Studio", title: "Synthetic private title" } }));
  aw.behavior.eventsByBucket = {
    [`aw-watcher-window_${scope.deviceId}`]: windows,
    [`aw-watcher-afk_${scope.deviceId}`]: events.map((e) => ({ ...e, data: { status: "not-afk" } })),
  };
  return windows;
}

it("binds first-run approval to the naming evidence and prevents suggest-only writes", async () => {
  const { repo, aw, post, app, headers } = await setup("autopilot");
  const put = (payload: object) => app.inject({ method: "PUT", url: paths.settings, headers, payload });
  const windows = useNamingWeek(aw);
  try {
    const preferences = { ...standardPreferences(scope.deviceId, "claude"), createProjects: true };
    const settings = { expectedRevision: 0, preferences };
    const consentHash = (await put(settings)).json().pendingHash;
    expect((await put({ ...settings, consentHash, preferences: { ...preferences, createCategories: true } })).statusCode).toBe(409);
    expect((await put({ ...settings, consentHash })).statusCode).toBe(200);
    const preview = autopilotResponseSchema.parse((await post(paths.runs, { date: scope.date })).json());
    expect(preview.preview?.createdProjects).toBe(1);
    expect(preview.preview?.calls).toBe(2);
    const old = windows[0];
    if (!old) throw new Error("Missing first event");
    windows[0] = { ...old, duration: 900 };
    expect((await post(paths.runs, { date: scope.date, confirm: preview.pendingHash })).statusCode).toBe(409);
    expect(repo.listOrganization().projects).toEqual([]);
    const suggestions = { expectedRevision: 1, preferences: { ...standardPreferences(scope.deviceId, "claude"), suggestOnly: true } };
    const approval = (await put(suggestions)).json().pendingHash;
    expect((await put({ ...suggestions, consentHash: approval })).statusCode).toBe(200);
    const readOnly = autopilotResponseSchema.parse((await post(paths.runs, { date: scope.date })).json());
    expect(readOnly.pendingHash).toBeTruthy();
    expect((await post(paths.runs, { date: scope.date, confirm: readOnly.pendingHash })).statusCode).toBe(409);
    expect(repo.getState().currentRevision).toBe(0);
  } finally { repo.close(); }
});

it("previews deferred names explicitly without repeating a rejected creation after rollback", async () => {
  const { repo, aw, post } = await setup("autopilot");
  useNamingWeek(aw);
  const preferences = { ...standardPreferences(scope.deviceId, "claude"), createProjects: true };
  repo.putAutopilot({ ...defaultAutopilot(), state: "active", revision: 1, consentHash: "a".repeat(64), firstRun: false, preferences }, 0);
  const input = { date: scope.date };
  try {
    const deferred = autopilotResponseSchema.parse((await post(paths.runs, input)).json());
    expect(deferred.runs[0]?.flags).toContain("high-share");
    expect(repo.listOrganization().projects).toEqual([]);
    const preview = autopilotResponseSchema.parse((await post(paths.runs, { ...input, dryRun: true })).json());
    expect(preview.preview?.createdProjects).toBe(1);
    const confirmed = autopilotResponseSchema.parse((await post(paths.runs, { ...input, confirm: preview.pendingHash })).json());
    expect(repo.listOrganization().projects).toHaveLength(1);
    const id = confirmed.runs.find((r) => r.createdProjects === 1)?.id;
    if (!id) throw new Error("Missing applied batch");
    repo.rollbackAutopilot(id, undefined, repo.getState().currentRevision, false);
    const after = autopilotResponseSchema.parse((await post(paths.runs, { ...input, dryRun: true })).json());
    expect(after.preview).toBeTruthy();
    expect(after.preview?.createdProjects ?? 0).toBe(0);
    expect(repo.listOrganization().projects).toEqual([]);
  } finally { repo.close(); }
});

it("flags unused and conflicting rules without changing an existing ruleset", async () => {
  const { repo, aw, post, executablePath } = await setup("autopilot");
  useNamingWeek(aw);
  writeFileSync(`${executablePath}.conflict`, "synthetic");
  const preferences = { ...standardPreferences(scope.deviceId, "claude"), createProjects: true };
  preferences.actions.rules = true;
  try {
    repo.replaceRules({ rules: [{ id: "rule-old", name: "Old app", enabled: true, priority: 0, matchMode: "all",
      categoryId: "cat-study", projectId: null, conditions: [{ field: "app", operator: "equals", value: "Unused editor" }] }] });
    repo.putAutopilot({ ...defaultAutopilot(), state: "active", revision: 1, consentHash: "a".repeat(64), preferences }, 0);
    const before = repo.listRules();
    const response = autopilotResponseSchema.parse((await post(paths.runs, { date: scope.date })).json());
    expect(response.preview?.flags).toEqual(expect.arrayContaining(["unused-rule", "rule-conflict"]));
    expect(repo.listRules()).toEqual(before);
  } finally { repo.close(); }
});
