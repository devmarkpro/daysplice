import { afterEach, expect, it } from "vitest";
import { AI_PACKETS_PREVIEW_ENDPOINT_PATH, SESSION_ENDPOINT_PATH, parseAiPacketPreviewResponseV1, parseUiSessionResponseV1 } from "../../src/contracts/index.ts";
import {
  AI_CATALOG_GENERATE_PATH, AI_CATALOG_PATH, AI_CATALOG_REVIEW_PATH, catalogResultsSchema,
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
  const config = resolveServerConfig({ dataDir, serveClient: false, activityWatchUrl: aw.url,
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
    for (const path of [AI_CATALOG_PATH, AI_CATALOG_GENERATE_PATH, AI_CATALOG_REVIEW_PATH]) {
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
  } finally { repo.close(); }
});
