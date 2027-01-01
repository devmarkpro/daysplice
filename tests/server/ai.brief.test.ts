import { DatabaseSync } from "node:sqlite";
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
import { createFakeAiCliExecutable } from "../helpers/fakeAiCli.ts";
import { createLogCollector, createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-brief-");
afterEach(() => harness.cleanup());
const scope = { deviceId: "test-studio", date: "2026-03-09" };
const key = { deviceId: scope.deviceId, rangeStart: "2026-03-09T00:00:00.000Z", rangeEnd: "2026-03-10T00:00:00.000Z" };

async function setup(scenario: "brief-repair" | "brief-invalid" | "hang" | "narrative", sqlite = false, bounded = false) {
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
  const executablePath = createFakeAiCliExecutable(dataDir, "fake-claude", { provider: "claude", scenario, pidFilePath });
  const config = resolveServerConfig({ dataDir, serveClient: false, activityWatchUrl: aw.url, logger: true,
    reportingTimeZone: "UTC", uiBootstrapSecret: "example-bootstrap", ai: { enabled: true, activeProvider: "claude",
      providers: { claude: { executablePath } } },
    ...(bounded ? { activityWatch: { maxRangeMs: 21600000, chunkDurationMs: 21600000 } } : {}) }, {});
  const aiService = createAiService(config, { env: { PATH: "" }, killGraceMs: 100 });
  const app = harness.trackApp(await createApp(config, { aiService, logStream: log.stream, timelineRepository: repo }));
  const origin = scenario === "hang" ? await app.listen({ host: "127.0.0.1", port: 0 }) : "http://127.0.0.1:43110";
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
  return { dataDir, repo, post, request, log, headers, pidFilePath, executablePath };
}

it("keeps aggregate review available when the optional focus read exceeds the upstream limit", async () => {
  const { repo, post } = await setup("narrative", false, true);
  const period = { startDate: scope.date, endDate: "2026-03-15", categoryId: null, projectId: null };
  try {
    const preview = await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH, { deviceId: scope.deviceId, basis: "edited", period, feature: "range-review", expectedRevision: 1 });
    expect(preview.statusCode, preview.body.slice(0, 120)).toBe(200);
    expect(parseAiPacketPreviewResponseV1(preview.json()).packet.facts[0]?.durationMs).toBe(1800000);
  } finally { repo.close(); }
});

it.each([false, true])("requires the approved period and checks saved reviews after edits (sqlite=%s)", async (sqlite) => {
  const { repo, post, log, executablePath } = await setup("narrative", sqlite);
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
    expect(failed.json().artifact).toEqual(artifact);
    expect(failed.body).not.toContain("Invented");
  } finally { repo.close(); }
});

it.each([false, true])("repairs once, persists an evidence-linked result and detects edits (sqlite=%s)", async (sqlite) => {
  const { repo, request, post, log, dataDir } = await setup("brief-repair", sqlite);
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

it("does not save or return a rejected response after a second grounding failure", async () => {
  const { post, repo, request } = await setup("brief-invalid");
  const result = await post(AI_GENERATE_BRIEF_PATH, await request());
  expect(result.json()).toMatchObject({ artifact: null, error: { code: "invalid-output" } });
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
