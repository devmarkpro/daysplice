import { afterEach, expect, it } from "vitest";
import {
  AI_DEFAULT_PACKET_PREVIEW_TTL_MS, AI_PACKETS_PREVIEW_ENDPOINT_PATH as previewPath,
  AI_PACKETS_VERIFY_ENDPOINT_PATH as verifyPath, AI_POLICY_ENDPOINT_PATH as policyPath,
  AI_RUNS_ENDPOINT_PATH as runsPath, SESSION_ENDPOINT_PATH, parseAiPacketPreviewResponseV1,
  parseAiPolicyResponseV1, parseAiRunsListResponseV1, parseUiSessionResponseV1,
} from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import { pushPath } from "../../src/contracts/webPush.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import runsFixture from "../../fixtures/contracts/ai-runs.v1.json";
import { createLogCollector, createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-preview-");
const syntheticToken = "synthetic!mcp!secret!a1b2!c3d4!e5f6!g7h8";
afterEach(() => harness.cleanup());

async function setup() {
  const deviceId = "dev-synthetic";
  const event = { id: 1, timestamp: "2026-03-09T09:00:00Z", duration: 1800 };
  const aw = await harness.createFakeAw({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: [{ ...event, data: { app: "Slate Editor", title: `Unpublished draft ${syntheticToken}` } }],
    [`aw-watcher-afk_${deviceId}`]: [{ ...event, data: { status: "not-afk" } }],
  } });
  const log = createLogCollector();
  const repo = createInMemoryTimelineRepository();
  let time = Date.parse("2026-03-09T12:00:00Z");
  const config = resolveServerConfig({ dataDir: harness.createTempDir(), serveClient: false,
    activityWatchUrl: aw.url, logger: true, reportingTimeZone: "UTC", now: () => new Date(time),
    mcpTokens: [{ id: "example", label: "Example", scopes: ["read:devices"], token: syntheticToken }],
    uiBootstrapSecret: "test-bootstrap-only", ai: { activeProvider: "claude" } }, {});
  const app = harness.trackApp(await createApp(config, { logStream: log.stream, timelineRepository: repo }));
  const base = { host: "127.0.0.1:43110", origin: "http://127.0.0.1:43110" };
  const login = async () => {
    const session = await app.inject({ method: "POST", url: SESSION_ENDPOINT_PATH,
      headers: { ...base, "x-daysplice-bootstrap": "test-bootstrap-only" } });
    const cookie = session.cookies[0];
    if (!cookie) throw new Error("No session cookie");
    return { ...base, cookie: `${cookie.name}=${cookie.value}`, "x-daysplice-csrf": parseUiSessionResponseV1(session.json()).csrfToken };
  };
  const headers = await login();
  const query = { expectedRevision: 1, feature: "daily-brief", date: "2026-03-09", deviceId };
  const preview = async (overrides = {}) => {
    const response = await app.inject({ method: "POST", url: previewPath, headers, payload: { ...query, ...overrides } });
    expect(response.statusCode, response.body.slice(0, 100)).toBe(200);
    return parseAiPacketPreviewResponseV1(response.json());
  };
  const verify = ({ previewId, packetHash }: { previewId: string; packetHash: string }, auth = headers) =>
    app.inject({ method: "POST", url: verifyPath, headers: auth, payload: { previewId, packetHash, remember: true } });
  return { app, base, headers, login, aw, log, repo, query, preview, verify,
    expire() { time += AI_DEFAULT_PACKET_PREVIEW_TTL_MS; } };
}

it("requires a UI session and authenticates mutations before reading evidence", async () => {
  const { app, base, headers, aw } = await setup();
  for (const [method, url] of [["GET", policyPath], ["PUT", policyPath], ["GET", runsPath], ["DELETE", runsPath],
    ["POST", previewPath], ["POST", verifyPath], ["POST", pushPath]] as const) {
    for (const [auth, status] of [[base, 401], [{ ...headers, authorization: "Bearer dsp_mcp_opaque" }, 403],
      [{ ...headers, origin: "http://localhost:8888" }, 403]] as const) {
      const result = await app.inject({ method, url, headers: auth });
      expect(result.statusCode).toBe(status);
      expect(result.headers["cache-control"]).toBe("no-store");
    }
    if (method !== "GET") {
      expect((await app.inject({ method, url, headers: { ...base, cookie: headers.cookie } })).statusCode).toBe(401);
    }
  }
  expect((await app.inject({ method: "POST", url: runsPath, headers })).statusCode).toBe(405);
  expect((await app.inject({ method: "POST", url: pushPath, headers: { ...headers, authorization: "Bearer dsp_auto_test" },
    payload: { action: "key" } })).statusCode).toBe(403);
  expect((await app.inject({ method: "GET", url: pushPath, headers })).statusCode).toBe(405);
  expect((await app.inject({ method: "POST", url: pushPath, headers, payload: { action: "key", title: "Private" } })).statusCode).toBe(400);
  expect((await app.inject({ method: "POST", url: previewPath, headers,
    payload: { expectedRevision: 1, feature: "daily-brief", deviceId: "demo", start: "2026-01-01T00:00:00Z", end: "2026-03-01T00:00:00Z" } })).statusCode).toBe(400);
  expect(aw.requests).toHaveLength(0);
});

it("rebuilds a single-use preview against the original session, evidence, provider and deadline", async () => {
  const { preview, verify, login, expire, repo, query, app, headers, log } = await setup();
  const first = await preview();
  expect(JSON.stringify(first.packet)).not.toMatch(/Unpublished draft|dev-synthetic/);
  expect(first.packet.facts[0]?.durationMs).toBe(1_800_000);
  expect(first.providerId).toBe("claude");
  expect((await verify(first, await login())).statusCode).toBe(409);
  expect((await verify(first)).statusCode).toBe(200);
  expect((await verify(first)).statusCode).toBe(409);
  expect((await preview()).rememberedApprovalActive).toBe(true);
  expect((await preview({ feature: "session-titles" })).rememberedApprovalActive).toBe(false);
  const modified = await verify({ ...await preview(), packetHash: "f".repeat(64) });
  expect(modified.statusCode).toBe(409);
  expect(modified.json().code).toBe("packet-changed");
  const prior = await preview();
  repo.createEntry({ deviceId: query.deviceId, start: "2026-03-09T09:00:00Z", end: "2026-03-09T09:15:00Z", label: `Planning meeting ${syntheticToken}`, note: `Private memo ${syntheticToken}` });
  const changed = await verify(prior);
  expect(changed.statusCode).toBe(409);
  expect(changed.json().code).toBe("packet-changed");
  expect(JSON.stringify((await preview()).packet)).toContain("Planning meeting");
  expect(JSON.stringify((await preview({ basis: "observed" })).packet)).not.toContain("Planning meeting");
  const expired = await preview();
  expire();
  const rejected = await verify(expired);
  expect(rejected.statusCode).toBe(409);
  expect(rejected.json().code).toBe("packet-expired");
  const stale = await preview();
  const { policy } = parseAiPolicyResponseV1((await app.inject({ method: "GET", url: policyPath, headers })).json());
  const payload = { expectedRevision: 1, fields: { ...policy.fields, windowTitles: true }, exclusions: policy.exclusions,
    privateBrowsingMode: "omit", featureOverrides: { "daily-brief": { privateNotes: true } } };
  const saved = await app.inject({ method: "PUT", url: policyPath, headers, payload });
  expect(saved.statusCode).toBe(200);
  expect(parseAiPolicyResponseV1(saved.json()).revokedApprovalsCount).toBe(1);
  expect((await app.inject({ method: "PUT", url: policyPath, headers, payload })).statusCode).toBe(409);
  expect((await verify(stale)).json().code).toBe("packet-changed");
  const optedIn = await preview({ expectedRevision: 2 });
  expect(JSON.stringify(optedIn.packet)).toContain("Private memo");
  expect(JSON.stringify(optedIn.packet)).toContain("Unpublished draft");
  expect(JSON.stringify(optedIn.packet)).not.toContain(syntheticToken);
  expect(log.getText()).not.toContain(syntheticToken);
  expect(log.getText()).not.toMatch(/Unpublished draft|Private memo|Planning meeting|Slate Editor/);
  expect(repo.listAiRuns().totalCount).toBe(0);
  for (const run of parseAiRunsListResponseV1(runsFixture).runs) repo.recordAiRun(run);
  expect((await app.inject({ method: "GET", url: runsPath, headers })).json()).toEqual(runsFixture);
  expect((await app.inject({ method: "DELETE", url: runsPath, headers })).json().removedCount).toBe(1);
  expect(repo.listAiRuns().totalCount).toBe(0);
});

it("binds unfamiliar watcher fields to approved packets and opt-outs", async () => {
  const { aw, preview, query, verify, repo, log } = await setup();
  const { deviceId } = query;
  const previous = await preview();
  expect((await verify(previous)).statusCode).toBe(200);
  const custom = { id: "plugin", client: "Notebook", type: "sketch.v5", hostname: deviceId };
  aw.behavior.buckets = { ...aw.behavior.buckets, plugin: custom };
  const item = { id: 24, timestamp: "2026-03-09T09:10:00Z", duration: 0,
    data: { file: "/private/Atlas/Sketch.ts", info: { language: "Graphite" }, auth_token: "never-send", title: "not-enabled", count: 0 } };
  aw.behavior.eventsByBucket = { ...aw.behavior.eventsByBucket, plugin: [item, { ...item, id: 25 },
    { ...item, id: 26, timestamp: "2026-03-09T09:30:00Z", data: { note: "miss", marker: "boundary" } }] };
  const next = await preview();
  expect(next.rememberedApprovalActive).toBe(false);
  const hints = next.packet.sessions.flatMap((s) => s.watcherContext ?? []).filter((h) => h.watcher === "Notebook");
  expect(hints).toEqual([{ watcher: "Notebook", type: "sketch.v5", relation: "overlapping",
    fields: { file: "Sketch.ts", "info.language": "Graphite", count: 0 } }]);
  const text = JSON.stringify(next.packet);
  expect(next.manifest.utf8Bytes).toBe(Buffer.byteLength(text));
  expect(text).not.toMatch(/never-send|boundary|not-enabled|private\/Atlas|dev-synthetic/);
  expect(next.packet.facts).toEqual(previous.packet.facts);
  item.data.info.language = "Pencil";
  expect((await verify(next)).statusCode).toBe(409);
  const { rememberedApprovals: _approvals, updatedAt: _at, policyRevision, ...policy } = repo.getAiPolicy();
  const saved = repo.putAiPolicy({ ...policy, expectedRevision: policyRevision, watcherContext: false });
  const disabled = await preview({ expectedRevision: saved.policy.policyRevision });
  expect(disabled.packet.sessions.every((s) => !s.watcherContext)).toBe(true);
  expect(log.getText()).not.toMatch(/Graphite|Sketch\.ts|Pencil/);
});
