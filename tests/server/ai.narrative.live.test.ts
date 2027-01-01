import { afterEach, expect, it, vi } from "vitest";
import { AI_PACKETS_PREVIEW_ENDPOINT_PATH, AI_PACKETS_VERIFY_ENDPOINT_PATH, SESSION_ENDPOINT_PATH,
  parseAiPacketPreviewResponseV1, parseUiSessionResponseV1 } from "../../src/contracts/index.ts";
import { NARRATIVE_GENERATE_PATH, NARRATIVE_PATH, narrativeResponseSchema } from "../../src/contracts/aiNarrative.ts";
import { createAiService } from "../../src/server/ai/index.ts";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createFakeAiCliExecutable } from "../helpers/fakeAiCli.ts";
import { createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-live-review-");
afterEach(() => harness.cleanup());
const deviceId = "synthetic-studio";
const scope = { deviceId, basis: "edited", period: { startDate: "2026-12-28", endDate: "2027-01-03", projectId: null, categoryId: null } };

async function setup(clock = "2027-01-01T10:00:00Z", reportingTimeZone = "Europe/Amsterdam") {
  const dataDir = harness.createTempDir();
  let now = Date.parse(clock);
  const event = { id: 1, timestamp: new Date(now - 3600000).toISOString() };
  const window = { ...event, duration: 3597, data: { app: "Studio", title: "Synthetic draft" } };
  const afk = { ...event, duration: 3599, data: { status: "not-afk" } };
  const aw = await harness.createFakeAw({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: [window], [`aw-watcher-afk_${deviceId}`]: [afk],
  } });
  const executablePath = createFakeAiCliExecutable(dataDir, "fake-claude", { provider: "claude", scenario: "narrative" });
  const config = resolveServerConfig({ dataDir, serveClient: false, now: () => new Date(now), activityWatchUrl: aw.url,
    reportingTimeZone, uiBootstrapSecret: "synthetic-bootstrap", ai: { enabled: true,
      activeProvider: "claude", providers: { claude: { executablePath } } } }, {});
  const aiService = createAiService(config, { env: { PATH: "" } });
  const send = vi.spyOn(aiService, "runStructured");
  const app = harness.trackApp(await createApp(config, { aiService }));
  const base = { host: "127.0.0.1:43110", origin: "http://127.0.0.1:43110" };
  const login = await app.inject({ method: "POST", url: SESSION_ENDPOINT_PATH,
    headers: { ...base, "x-daysplice-bootstrap": "synthetic-bootstrap" } });
  const cookie = login.cookies[0];
  if (!cookie) throw new Error("Missing cookie");
  const headers = { ...base, cookie: `${cookie.name}=${cookie.value}`, "x-daysplice-csrf": parseUiSessionResponseV1(login.json()).csrfToken };
  const post = (url: string, payload: object) => app.inject({ method: "POST", url, headers, payload });
  async function preview() {
    const response = await post(AI_PACKETS_PREVIEW_ENDPOINT_PATH, { ...scope, feature: "range-review", expectedRevision: 1 });
    expect(response.statusCode, response.body.slice(0, 120)).toBe(200);
    const { previewId, packetHash, packet } = parseAiPacketPreviewResponseV1(response.json());
    return { approval: { previewId, packetHash, remember: false }, packet };
  }
  return { post, send, preview, window, afk, advance(seconds: number) { now += seconds * 1000; } };
}

it("sends the exact inspected week even as the current window and AFK heartbeats advance", async () => {
  const { post, send, preview, window, afk, advance } = await setup();
  expect((await post(NARRATIVE_PATH, scope)).statusCode).toBe(200);
  const { approval, packet } = await preview();
  expect(packet.facts[0]?.durationMs).toBe(3597000);
  expect(send).not.toHaveBeenCalled();
  advance(30);
  window.duration += 30;
  afk.duration += 30;
  const generated = await post(NARRATIVE_GENERATE_PATH, { ...scope, approval });
  expect(generated.statusCode, generated.body.slice(0, 150)).toBe(200);
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0]?.[0].promptText.split("\n").at(-1) ?? "")).toEqual(packet);
  expect(narrativeResponseSchema.parse(generated.json()).artifact?.facts).toEqual(packet.facts);
  expect((await preview()).packet.facts[0]?.durationMs).toBe(3627000);
  expect((await post(NARRATIVE_PATH, scope)).json().stale).toBe(true);
  expect((await post(NARRATIVE_GENERATE_PATH, { ...scope, approval })).json().code).toBe("packet-expired");
});

it("does not send a changed historical contribution or reuse an expired preview", async () => {
  const { post, send, preview, window, advance } = await setup();
  const { approval } = await preview();
  window.duration -= 120;
  expect((await post(NARRATIVE_GENERATE_PATH, { ...scope, approval })).json().code).toBe("packet-changed");
  const earlier = await preview();
  window.duration += 30;
  expect((await post(AI_PACKETS_VERIFY_ENDPOINT_PATH, earlier.approval)).json().code).toBe("packet-changed");
  const next = await preview();
  advance(601);
  expect((await post(AI_PACKETS_VERIFY_ENDPOINT_PATH, next.approval)).json().code).toBe("packet-expired");
  expect(send).not.toHaveBeenCalled();
});

it("keeps separate live cutoffs for two previews and rechecks settings approval without sending", async () => {
  const { post, send, preview, window, afk, advance } = await setup();
  const first = await preview();
  advance(15);
  window.duration += 15;
  afk.duration += 15;
  const second = await preview();
  expect(first.approval.packetHash).not.toBe(second.approval.packetHash);
  advance(15);
  window.duration += 15;
  afk.duration += 15;
  for (const { approval } of [second, first]) {
    expect((await post(AI_PACKETS_VERIFY_ENDPOINT_PATH, approval)).statusCode).toBe(200);
  }
  expect(send).not.toHaveBeenCalled();
});

it("rechecks expired historical facts even when the live cutoff is pinned", async () => {
  const { post, preview, send, window, afk, advance } = await setup();
  window.timestamp = afk.timestamp = "2026-12-29T09:00:00Z";
  expect((await post(NARRATIVE_PATH, scope)).statusCode).toBe(200);
  advance(599);
  const { approval } = await preview();
  window.duration -= 120;
  advance(2); // The cached day expired, but the preview is only two seconds old.
  const result = await post(NARRATIVE_GENERATE_PATH, { ...scope, approval });
  expect(result.statusCode).toBe(409);
  expect(result.json().code).toBe("packet-changed");
  expect(send).not.toHaveBeenCalled();
});

it.each([
  ["UTC", "2027-01-01T00:00:03Z"],
  ["Europe/Amsterdam", "2026-12-31T23:00:03Z"],
  ["Europe/Amsterdam", "2026-12-31T22:59:58Z"],
])("verifies and generates across reporting midnight in %s at %s", async (zone, clock) => {
  const { post, preview, send, window, afk, advance } = await setup(clock, zone);
  window.duration = afk.duration = 3595;
  // Opening the panel reads the range before the person requests a preview.
  expect((await post(NARRATIVE_PATH, scope)).statusCode).toBe(200);
  const inspected = await preview();
  const verify = await preview();
  expect(inspected.packet.facts[0]?.durationMs).toBe(3595000);
  advance(30);
  window.duration += 30;
  afk.duration += 30;
  expect((await post(AI_PACKETS_VERIFY_ENDPOINT_PATH, verify.approval)).statusCode).toBe(200);
  const result = await post(NARRATIVE_GENERATE_PATH, { ...scope, approval: inspected.approval });
  expect(result.statusCode, result.body.slice(0, 150)).toBe(200);
  expect(send).toHaveBeenCalledTimes(1);
  expect(narrativeResponseSchema.parse(result.json()).artifact?.facts).toEqual(inspected.packet.facts);
  expect((await preview()).packet.facts[0]?.durationMs).toBe(3625000);
});
