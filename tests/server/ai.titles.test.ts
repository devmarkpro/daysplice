import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { reconstructEditedTimeline, reconstructObservedTimeline } from "../../src/domain/index.ts";
import { defaultAiPolicy } from "../../src/shared/aiPolicy.ts";
import { projectTimelinePacket } from "../../src/shared/aiTimeline.ts";
import { afterEach, expect, it } from "vitest";
import { AI_PACKETS_PREVIEW_ENDPOINT_PATH, SESSION_ENDPOINT_PATH, parseAiPacketPreviewResponseV1, parseUiSessionResponseV1 } from "../../src/contracts/index.ts";
import { AI_TITLES_PATH, AI_TITLES_GENERATE_PATH, AI_TITLES_REVIEW_PATH, titleOutputSchema, titleResultsSchema } from "../../src/contracts/aiTitles.ts";
import { titleIssue, validateTitleOutput } from "../../src/domain/aiTitles.ts";
import { createAiService } from "../../src/server/ai/index.ts";
import { titlesJsonSchema, titlesPrompt } from "../../src/server/ai/prompts/titles.v1.ts";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository, createSqliteTimelineRepository, DEFAULT_SQLITE_MIGRATIONS } from "../../src/server/storage/index.ts";
import { createFakeAiCliExecutable } from "../helpers/fakeAiCli.ts";
import { createLogCollector, createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-titles-");
afterEach(() => harness.cleanup());
const scope = { deviceId: "test-studio", date: "2026-03-09" };
const at = (minute: number) => new Date(Date.parse("2026-03-09T09:00:00Z") + minute * 60000).toISOString();

it.each([false, true])("accepts only fresh targets and undoes the batch in a single step (sqlite=%s)", async (sqlite) => {
  const dataDir = harness.createTempDir();
  const repo = sqlite ? await createSqliteTimelineRepository({ dataDir }) : createInMemoryTimelineRepository();
  const { deviceId } = scope;
  const events = ["Editor", "Notes", "studio2.example", "Review", "Studio", "Mail", "Chat", "1Password"].map((app, i) => ({
    id: i + 1, timestamp: at(i * 10), duration: 600, data: { app, title: "Private draft" },
  }));
  const aw = await harness.createFakeAw({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: events,
    [`aw-watcher-afk_${deviceId}`]: [{ id: 1, timestamp: at(0), duration: 4800, data: { status: "not-afk" } }],
  } });
  const log = createLogCollector();
  const executablePath = createFakeAiCliExecutable(dataDir, "fake-claude", { provider: "claude", scenario: "session-titles" });
  const config = resolveServerConfig({ dataDir, serveClient: false, activityWatchUrl: aw.url, logger: true,
    reportingTimeZone: "UTC", uiBootstrapSecret: "example-bootstrap", ai: { enabled: true, activeProvider: "claude",
      providers: { claude: { executablePath } } } }, {});
  const aiService = createAiService(config, { env: { PATH: "" } });
  const app = harness.trackApp(await createApp(config, { aiService, logStream: log.stream, timelineRepository: repo }));
  const base = { host: "127.0.0.1:43110", origin: "http://127.0.0.1:43110" };
  const login = await app.inject({ method: "POST", url: SESSION_ENDPOINT_PATH,
    headers: { ...base, "x-daysplice-bootstrap": "example-bootstrap" } });
  const cookie = login.cookies[0];
  if (!cookie) throw new Error("Missing cookie");
  const headers = { ...base, cookie: `${cookie.name}=${cookie.value}`, "x-daysplice-csrf": parseUiSessionResponseV1(login.json()).csrfToken };
  const post = (url: string, payload: object, auth = {}) => app.inject({ method: "POST", url, headers: { ...headers, ...auth }, payload });
  const preview = async () => parseAiPacketPreviewResponseV1((await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH,
    { ...scope, expectedRevision: 1, feature: "session-titles" })).json());
  try {
    for (const path of [AI_TITLES_PATH, AI_TITLES_GENERATE_PATH, AI_TITLES_REVIEW_PATH]) {
      expect((await post(path, scope, { authorization: "Bearer dsp_mcp_test" })).statusCode).toBe(403);
      expect((await post(path, scope, { "x-daysplice-csrf": "invalid" })).statusCode).toBe(401);
    }
    repo.createWorkBlock({ deviceId, start: at(0), end: at(10), label: "My own title" });
    repo.createEntry({ deviceId, start: at(10), end: at(20), label: "Manual work" });
    repo.createWorkBlock({ deviceId, start: at(20), end: at(30), note: "Personal observations", projectMode: "manual", projectId: null });
    const { previewId, packetHash, packet } = await preview();
    expect(packet.sessions).toHaveLength(5);
    expect(JSON.stringify(packet)).not.toMatch(/Personal observations|My own title|Manual work|1Password|Private draft/);
    const handle = packet.sessions[0]?.handle ?? "";
    const suggestion = { handle, title: "Revised the draft", summary: "Used {f3}." };
    expect(titleIssue({ suggestions: [suggestion] }, packet)).toBe("fact");
    expect(titleIssue({ suggestions: [{ ...suggestion, handle: "s999" }] }, packet)).toBe("citation");
    const tokens = titlesPrompt(packet).match(/\{f\d+\}/g);
    expect(tokens).toEqual([`{${packet.sessions[0]?.durationFactId}}`]);
    expect(JSON.parse(titlesJsonSchema).properties.suggestions.items.properties.title.description).toContain("at most 60 characters");
    for (const title of ["invented 12h", "[See](https://example.org)", "<div>draft", "*bold*"]) {
      expect(validateTitleOutput({ suggestions: [{ handle, title, summary: "Summary" }] }, packet)).toBe(false);
    }
    expect(validateTitleOutput({ suggestions: [{ handle: "b501", title: "Work notes", summary: "Summary" }] }, packet)).toBe(false);
    expect(titleOutputSchema.safeParse({ suggestions: [{ handle, title: "a".repeat(61), summary: "Notes" }] }).success).toBe(false);
    const generated = await post(AI_TITLES_GENERATE_PATH, { ...scope, approval: { previewId, packetHash, remember: false } });
    expect(generated.statusCode, generated.body.slice(0, 200)).toBe(200);
    const [block, stale, other, dismissed, last] = titleResultsSchema.parse(generated.json()).items;
    if (!block || !stale || !other || !dismissed || !last) throw new Error("Missing suggestions");
    expect(block.summary).toContain("10m");
    const run = repo.listAiRuns().runs[0];
    if (!run) throw new Error("Missing run record");
    const duplicate = repo.listTitles(scope)[0];
    if (!duplicate) throw new Error("Missing stored proposal");
    expect(() => repo.saveTitles([{ ...duplicate, id: randomUUID() }], run)).toThrow();
    expect(repo.listTitles(scope)).toHaveLength(5);
    expect((await post(AI_TITLES_REVIEW_PATH, { ...scope, action: "dismiss", selected: [{ id: dismissed.id }] })).statusCode).toBe(200);
    repo.createWorkBlock({ deviceId, start: stale.start, end: stale.end, label: "Already labeled" });
    const refreshed = titleResultsSchema.parse((await post(AI_TITLES_PATH, scope)).json());
    expect(refreshed.items.filter((i) => i.stale).map((i) => i.id)).toEqual([stale.id]);
    const accept = (selected: { id: string; title?: string }[]) => post(AI_TITLES_REVIEW_PATH, { ...scope, action: "approve", selected });
    const conflict = await accept([{ id: stale.id }]);
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().code).toBe("suggestion-stale");
    const original = repo.listDeviceState(deviceId);
    expect(block.title).toBe("Review studio2.example notes");
    for (const title of ["Review studio3.example", "Review https://studio2.example", "Review studio2.example/path", "*Review* studio2.example"]) {
      expect((await accept([{ id: block.id, title }])).statusCode, title).toBe(400);
    }
    const editedTitle = "Edited by hand for studio2.example.";
    const accepted = await accept([{ id: block.id, title: editedTitle }, { id: stale.id }, { id: other.id }]);
    expect(accepted.statusCode, accepted.body.slice(0, 160)).toBe(200);
    expect(accepted.json().changed).toBe(2);
    const state = repo.listDeviceState(deviceId);
    expect(state.revision).toBe(original.revision + 1);
    expect(state.workBlocks.find((w) => w.id === block.workBlockId)).toMatchObject({ label: editedTitle, note: "Personal observations", projectMode: "manual" });
    expect(state.workBlocks.find((w) => w.start === other.start)).toMatchObject({ label: other.title, note: "", projectMode: "inherit", categoryMode: "inherit", end: other.end });
    expect(state.workBlocks.find((w) => w.start === stale.start)?.label).toBe("Already labeled");
    expect(state.entries).toEqual(original.entries);
    expect(state.fieldOverrides).toEqual(original.fieldOverrides);
    expect(repo.listRevisions().revisions[0]).toMatchObject({ operation: "accept-ai-suggestions", sourceSuggestionId: block.id, sourceProvider: "claude" });
    expect(JSON.stringify(repo.listAiRuns()) + log.getText()).not.toMatch(/Review .* notes|Personal observations|Worked for/);
    repo.undoLatest();
    expect(repo.listDeviceState(deviceId).workBlocks).toEqual(original.workBlocks);
    const next = await preview();
    expect(next.packet.sessions).toHaveLength(2);
    expect(JSON.stringify(next.packet)).not.toContain("Mail");
    if (sqlite) {
      const reopened = await createSqliteTimelineRepository({ dataDir });
      try {
        expect(reopened.listTitles(scope).find((s) => s.id === dismissed.id)?.status).toBe("dismissed");
        const restarted = harness.trackApp(await createApp(config, { timelineRepository: reopened, aiService, logStream: log.stream }));
        const loginAgain = await restarted.inject({ method: "POST", url: SESSION_ENDPOINT_PATH, headers: { ...base, "x-daysplice-bootstrap": "example-bootstrap" } });
        const fresh = loginAgain.cookies[0];
        if (!fresh) throw new Error("Missing fresh session");
        const auth = { ...base, cookie: `${fresh.name}=${fresh.value}`, "x-daysplice-csrf": parseUiSessionResponseV1(loginAgain.json()).csrfToken };
        const freshPreview = parseAiPacketPreviewResponseV1((await restarted.inject({ method: "POST", url: AI_PACKETS_PREVIEW_ENDPOINT_PATH,
          headers: auth, payload: { ...scope, feature: "session-titles", expectedRevision: 1 } })).json());
        const again = await restarted.inject({ method: "POST", url: AI_TITLES_GENERATE_PATH, headers: auth,
          payload: { ...scope, approval: { previewId: freshPreview.previewId, packetHash: freshPreview.packetHash, remember: false } } });
        expect(again.statusCode).toBe(200);
        expect(titleResultsSchema.parse(again.json()).items.some((r) => r.start === dismissed.start)).toBe(false);
      }
      finally { reopened.close(); }
    }
  } finally { repo.close(); }
});

it("drops only titles with incomplete evidence from both preview and revalidation", async () => {
  const { deviceId, date } = scope;
  const observed = reconstructObservedTimeline({
    query: { kind: "half-open-range", start: at(0), end: at(20), reportingTimeZone: "UTC", deviceId },
    windowEvents: ["Editor", "Notes"].map((app, i) => ({ app, title: "Draft", deviceId, eventId: String(i),
      bucketId: "window", start: at(i * 10), end: at(i * 10 + 10) })),
    idleEvents: [{ deviceId, eventId: "3", bucketId: "afk", start: at(0), end: at(20), status: "not-afk" }],
  });
  const edited = reconstructEditedTimeline({ deviceId, observed, hiddenSpans: [], entries: [] });
  const result = await projectTimelinePacket({ edited, incomplete: [{ start: at(7), end: at(10) }], reportingTimeZone: "UTC",
    projects: [], categories: [], workBlocks: [], rules: [], hiddenStrings: [], providerId: "demo", model: "default", now: 0,
    policy: defaultAiPolicy(), query: { deviceId, date, expectedRevision: 1, feature: "session-titles" } });
  expect(result.targets.map((s) => s.start)).toEqual([at(10)]);
  expect(result.preview.packet.sessions.map((s) => s.tools[0]?.name)).toEqual(["Notes"]);
});

it("retains a verified version 7 backup before adding suggestions", async () => {
  const dataDir = harness.createTempDir();
  const old = await createSqliteTimelineRepository({ dataDir, migrations: DEFAULT_SQLITE_MIGRATIONS.filter((m) => m.version <= 7) });
  old.createWorkBlock({ deviceId: scope.deviceId, start: at(0), end: at(5), label: "Original" });
  old.close();
  const repo = await createSqliteTimelineRepository({ dataDir });
  try {
    if (!repo.lastPreMigrationBackupPath) throw new Error("Missing backup");
    const backup = new DatabaseSync(repo.lastPreMigrationBackupPath, { readOnly: true });
    try {
      expect(backup.prepare("PRAGMA integrity_check").get()?.["integrity_check"]).toBe("ok");
      expect(backup.prepare("SELECT MAX(version) AS v FROM schema_migrations").get()?.["v"]).toBe(7);
    } finally { backup.close(); }
    expect(repo.listTitles(scope)).toEqual([]);
    expect(repo.listDeviceState(scope.deviceId).workBlocks[0]?.label).toBe("Original");
  } finally { repo.close(); }
});
