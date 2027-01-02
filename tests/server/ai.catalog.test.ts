import { CORRECTIONS_PATH, correctionResult } from "../../src/contracts/corrections.ts";
import { afterEach, expect, it } from "vitest";
import { AI_PACKETS_PREVIEW_ENDPOINT_PATH, SESSION_ENDPOINT_PATH, parseAiPacketPreviewResponseV1, parseUiSessionResponseV1 } from "../../src/contracts/index.ts";
import {
  AI_STARTER_PATH, starterResultSchema, AI_CATALOG_GENERATE_PATH, AI_CATALOG_PATH, AI_CATALOG_REVIEW_PATH, catalogResultsSchema,
} from "../../src/contracts/aiCatalog.ts";
import { createAiService } from "../../src/server/ai/index.ts";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository, createSqliteTimelineRepository } from "../../src/server/storage/index.ts";
import { createFakeAiCliExecutable } from "../helpers/fakeAiCli.ts";
import { createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-catalog-");
afterEach(() => harness.cleanup());
const deviceId = "test-studio";
const scope = { deviceId, start: "2026-03-09T00:00:00.000Z", end: "2026-03-10T00:00:00.000Z" };
const noFilter = { projectId: null, categoryId: null };
const at = (minute: number) => new Date(Date.parse("2026-03-09T09:00:00Z") + minute * 60000).toISOString();

it.each([{ sqlite: false }, { sqlite: true }])("names groups, drops local names, keeps dismissals and accepts with provenance (sqlite=$sqlite)", async ({ sqlite }) => {
  const dataDir = harness.createTempDir();
  const repo = sqlite ? await createSqliteTimelineRepository({ dataDir }) : createInMemoryTimelineRepository();
  const events = ["Studio", "Notes", "Studio", "Notes", "Studio"].map((app, i) => ({
    id: i + 1, timestamp: at(i * 10), duration: 600, data: { app, title: "Personal draft" },
  }));
  const aw = await harness.createFakeAw({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: events,
    [`aw-watcher-afk_${deviceId}`]: [{ id: 1, timestamp: at(0), duration: 3000, data: { status: "not-afk" } }],
  } });
  const executablePath = createFakeAiCliExecutable(dataDir, "fake-codex", { provider: "codex", scenario: "name-catalog" });
  const config = resolveServerConfig({ dataDir, serveClient: false, activityWatchUrl: aw.url, now: () => new Date("2026-03-14T12:00:00Z"),
    reportingTimeZone: "UTC", uiBootstrapSecret: "example-bootstrap", ai: { enabled: true, activeProvider: "codex",
      providers: { codex: { executablePath } } } }, {});
  const aiService = createAiService(config, { env: { PATH: "" } });
  const app = harness.trackApp(await createApp(config, { aiService, timelineRepository: repo }));
  const base = { host: "127.0.0.1:43110", origin: "http://127.0.0.1:43110" };
  const login = await app.inject({ method: "POST", url: SESSION_ENDPOINT_PATH, headers: { ...base, "x-daysplice-bootstrap": "example-bootstrap" } });
  const cookie = login.cookies[0];
  if (!cookie) throw new Error("Missing cookie");
  const headers = { ...base, cookie: `${cookie.name}=${cookie.value}`, "x-daysplice-csrf": parseUiSessionResponseV1(login.json()).csrfToken };
  const post = (url: string, payload: object, auth = {}) => app.inject({ method: "POST", url, headers: { ...headers, ...auth }, payload });
  const preview = async (filter = noFilter) => parseAiPacketPreviewResponseV1((await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH,
    { ...scope, filter, expectedRevision: 1, feature: "name-catalog" })).json());
  const read = async () => catalogResultsSchema.parse((await post(AI_CATALOG_PATH, scope)).json());
  try {
    for (const path of [CORRECTIONS_PATH, AI_STARTER_PATH, AI_CATALOG_PATH, AI_CATALOG_GENERATE_PATH, AI_CATALOG_REVIEW_PATH]) {
      expect((await post(path, scope, { authorization: "Bearer dsp_mcp_test" })).statusCode).toBe(403);
      expect((await post(path, scope, { "x-daysplice-csrf": "invalid" })).statusCode).toBe(401);
    }
    // Only name-catalog previews take a report filter.
    expect((await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH, { ...scope, filter: noFilter, expectedRevision: 1, feature: "classify-rules" })).statusCode).toBe(400);

    // An archived project the packet never shows still blocks its name.
    const archived = repo.createProject({ name: "Studio Launch", color: "teal" }).project;
    if (!archived) throw new Error("Missing test project");
    repo.updateProject(archived.id, { archived: true });

    const first = await preview();
    expect(first.packet.groups?.map((group) => [group.kind, group.label])).toEqual([["app", "Studio"], ["app", "Notes"]]);
    expect(JSON.stringify(first.packet)).not.toMatch(/Personal draft|Studio Launch/);

    // The approved preview must match the requested filter.
    const mismatch = await post(AI_CATALOG_GENERATE_PATH, { ...scope, filter: { projectId: "proj-x", categoryId: null },
      approval: { previewId: first.previewId, packetHash: first.packetHash, remember: false } });
    expect(mismatch.statusCode).toBe(409);

    const again = await preview();
    const generated = await post(AI_CATALOG_GENERATE_PATH, { ...scope, filter: noFilter,
      approval: { previewId: again.previewId, packetHash: again.packetHash, remember: false } });
    expect(generated.statusCode, generated.body.slice(0, 300)).toBe(200);
    const data = catalogResultsSchema.parse(generated.json());
    expect(data.error).toBeNull();
    // The first answer cited an unsent group and was retried; "Studio Launch" was dropped as a local name.
    expect(data.items.map((row) => [row.group.key, row.field, row.name]).sort()).toEqual([
      ["app:notes", "category", "Notes Work"],
      ["app:notes", "project", "Notes Launch"],
      ["app:studio", "category", "Studio Work"],
    ]);
    expect(data.items.find((row) => row.name === "Studio Work")?.group.condition).toEqual({ field: "app", operator: "equals", value: "Studio" });

    const notes = data.items.find((row) => row.name === "Notes Launch");
    const studio = data.items.find((row) => row.name === "Studio Work");
    if (!notes || !studio) throw new Error("Missing suggestions");
    expect((await post(AI_CATALOG_REVIEW_PATH, { ...scope, action: "dismiss", ids: [notes.id] })).statusCode).toBe(200);
    expect((await read()).items.map((row) => row.name)).not.toContain("Notes Launch");

    // Asking again doesn't bring a dismissed name back for this range.
    const third = await preview();
    const rerun = catalogResultsSchema.parse((await post(AI_CATALOG_GENERATE_PATH, { ...scope, filter: noFilter,
      approval: { previewId: third.previewId, packetHash: third.packetHash, remember: false } })).json());
    expect(rerun.items.map((row) => row.name).sort()).toEqual(["Notes Work", "Studio Work"]);

    const current = rerun.items.find((row) => row.name === "Studio Work") ?? studio;
    const before = repo.getState().currentRevision;
    const rulesBefore = repo.listRules().rules;
    const colorsBefore = repo.listOrganization().categories.filter((item) => !item.archivedAt).map((item) => item.color);
    const accepted = await post(AI_CATALOG_REVIEW_PATH, { ...scope, action: "accept", ids: [current.id] });
    expect(accepted.statusCode, accepted.body.slice(0, 200)).toBe(200);
    const result = catalogResultsSchema.parse(accepted.json());
    expect(result.created).toMatchObject({ field: "category", name: "Studio Work", condition: { field: "app", value: "Studio" } });
    expect(repo.getState().currentRevision).toBe(before + 1);
    expect(repo.listOrganization().categories.map((item) => item.name)).toContain("Studio Work");
    expect(repo.listRevisions().revisions[0]?.sourceSuggestionId).toBe(current.id);
    // A distinct color, and accepting a name assigns nothing: the rule builder does that after a dry run.
    expect(colorsBefore).not.toContain(result.created?.color);
    expect(repo.listRules().rules).toEqual(rulesBefore);
    expect(result.items.map((row) => row.name)).toEqual(["Notes Work"]);
    expect((await post(AI_CATALOG_REVIEW_PATH, { ...scope, action: "accept", ids: [current.id] })).statusCode).toBe(409);
    expect((await post(AI_CATALOG_REVIEW_PATH, { ...scope, action: "accept", ids: [current.id, notes.id] })).statusCode).toBe(400);

    repo.undoLatest();
    expect(repo.listOrganization().categories.map((item) => item.name)).not.toContain("Studio Work");

    const starter = await preview();
    expect(JSON.stringify(starter.packet)).not.toContain("intervals");
    const input = { ...scope, packetHash: starter.packetHash, expectedRevision: 1,
      choices: [{ group: "g1", field: "project", name: "Solar" }, { group: "g1", field: "category", name: "Study" }] };
    const plan = async () => starterResultSchema.parse((await post(AI_STARTER_PATH, input)).json());
    const old = await plan();
    const original = events[0];
    if (!original) throw new Error("Missing fixture capture");
    events[0] = { ...original, timestamp: at(1), duration: 540 };
    expect((await preview()).packetHash).toBe(starter.packetHash);
    const drift = await post(AI_STARTER_PATH, { ...input, confirm: old.hash });
    expect(drift.statusCode).toBe(409);
    expect(drift.json()).toMatchObject({ code: "packet-changed" });
    events[0] = original;
    expect(old).toMatchObject({ applied: false, projectMs: 1800000, categoryMs: 1800000, counts: 3 });
    expect(old.changes).toEqual(expect.arrayContaining([expect.objectContaining({ name: "Study", create: false })]));
    expect((await post(AI_STARTER_PATH, { ...input, choices: [{ group: "g1", field: "project", name: "Studio Launch" }] })).statusCode).toBe(400);
    repo.setSpanFieldOverride({ deviceId, start: at(10), end: at(20), project: { mode: "manual", value: null } });
    expect((await post(AI_STARTER_PATH, { ...input, confirm: old.hash })).statusCode).toBe(409);
    const fresh = await preview();
    input.packetHash = fresh.packetHash;
    const reviewed = await plan();
    const confirmed = { ...input, confirm: reviewed.hash };
    const priorRevision = repo.getState().currentRevision;
    expect((await post(AI_STARTER_PATH, confirmed)).statusCode).toBe(200);
    expect(repo.getState().currentRevision).toBe(priorRevision + 1);
    const solar = repo.listOrganization().projects.filter((p) => p.name === "Solar");
    expect(solar).toHaveLength(1);
    expect(reviewed.changes.find((item) => item.create)?.color).toBe(solar[0]?.color);
    expect((await post(AI_STARTER_PATH, confirmed)).statusCode).toBe(409);
    repo.undoLatest();
    expect(repo.listOrganization().projects.some((p) => p.name === "Solar")).toBe(false);
    expect(repo.listDeviceState(deviceId).fieldOverrides).toHaveLength(1);

    aw.behavior.eventsByBucket = {
      [`aw-watcher-window_${deviceId}`]: Array.from({ length: 61 }, (_, i) => ({ ...original, id: i + 10, timestamp: at(60 + i * 2), duration: 60 })),
      [`aw-watcher-afk_${deviceId}`]: [{ id: 2, timestamp: at(60), duration: 7320, data: { status: "not-afk" } }],
    };
    input.packetHash = (await preview()).packetHash;
    const capped = await plan();
    expect(capped).toMatchObject({ counts: 60, projectMs: 3600000, categoryMs: 3600000 });
    expect((await post(AI_STARTER_PATH, { ...input, confirm: capped.hash })).statusCode).toBe(200);
    expect(repo.listDeviceState(deviceId).fieldOverrides).toHaveLength(61);

    const corrected = [1, 2, 3].map((day) => ({ start: at(day * 1440), end: at(day * 1440 + 10) }));
    aw.behavior.eventsByBucket = {
      [`aw-watcher-window_${deviceId}`]: corrected.map(({ start }, i) => ({ ...original, id: 100 + i, timestamp: start })),
      [`aw-watcher-afk_${deviceId}`]: corrected.map(({ start }, i) => ({ id: i + 5, timestamp: start, duration: 600, data: { status: "not-afk" } })),
    };
    const scan = { deviceId, expectedRevision: 1 };
    const readMatches = async () => correctionResult.parse((await post(CORRECTIONS_PATH, scan)).json());
    expect((await readMatches()).suggestions).toEqual([]);
    const [one, two] = corrected;
    if (!one || !two) throw new Error("Missing manual ranges");
    repo.setSpanFieldOverride({ deviceId, ...one, category: { mode: "manual", value: "cat-study" } });
    expect((await readMatches()).suggestions).toEqual([]);
    repo.batchAssign({ deviceId, ranges: [{ ...two, category: { mode: "manual", value: "cat-study" } }] });
    const selection = (await readMatches()).suggestions[0];
    expect(selection).toMatchObject({ app: "Studio", targetId: "cat-study", startsOn: "2026-03-15" });
    expect(selection?.evidenceDays).toBe(2);
    const invalidTarget = { ...selection, targetId: solar[0]?.id };
    expect((await post(CORRECTIONS_PATH, { ...scan, selection: invalidTarget })).statusCode).toBe(409);
    const batch = { ...scan, selection };
    const resultBefore = correctionResult.parse((await post(CORRECTIONS_PATH, batch)).json());
    expect(resultBefore).toMatchObject({ applied: false, count: 1, durationMs: 600000 });
    const apply = { ...batch, confirm: resultBefore.hash };
    const revision = repo.getState().currentRevision;
    expect((await post(CORRECTIONS_PATH, apply)).statusCode).toBe(200);
    expect((await post(CORRECTIONS_PATH, apply)).statusCode).toBe(409);
    const applied = repo.autopilotRuns()[0];
    if (!applied) throw new Error("Expected a reviewed batch");
    repo.rollbackAutopilot(applied.id, undefined, revision + 1, false);
    expect((await readMatches()).suggestions).toEqual([selection]);
    const last = corrected.at(-1);
    if (!last) throw new Error("Expected the third day");
    repo.setSpanFieldOverride({ deviceId, ...last, category: { mode: "manual", value: null } });
    expect((await readMatches()).suggestions).toEqual([]);
    repo.undoLatest();
    expect((await readMatches()).suggestions).toEqual([selection]);
  } finally { repo.close(); }
});
