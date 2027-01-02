import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { generateRequestDetails, generateVAPIDKeys, sendNotification, WebPushError } from "web-push";
import fixture from "../../fixtures/contracts/web-push.v1.json" with { type: "json" };
import receipt from "../../fixtures/contracts/autopilot-run.v1.json" with { type: "json" };
import { autopilotRunSchema } from "../../src/contracts/autopilot.ts";
import { pushCommand, pushResponse, pushSubscription } from "../../src/contracts/webPush.ts";
import { defaultNotifications } from "../../src/domain/notifications.ts";
import { createPushService } from "../../src/server/push/service.ts";
import { sendPush, type PushSender } from "../../src/server/push/sender.ts";
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-push-");
vi.mock(import("web-push"), async (original) => ({ ...await original(), sendNotification: vi.fn() }));
const run = autopilotRunSchema.parse(receipt);
const policy = { ...defaultNotifications, mode: "every" as const, quietStart: "08:00" };
const { id } = fixture.request;
const endpoint = "https://fcm.googleapis.com/fcm/send/synthetic:browser";
const subscription = { endpoint, keys: { p256dh: `B${"A".repeat(86)}`, auth: "A".repeat(22) } };
afterEach(() => harness.cleanup());

function setup() {
  const dataDir = harness.createTempDir();
  let time = Date.parse(run.startedAt);
  const send = vi.fn<PushSender>().mockResolvedValue(201);
  const options = { dataDir, now: () => new Date(time), zone: "UTC", runs: () => [run], send };
  const service = createPushService(options);
  const active = () => service.command(pushCommand.parse(fixture.request));
  async function enroll() {
    const { publicKey } = await service.command({ action: "key" });
    expect(await service.command(pushCommand.parse({ action: "enroll", id, subscription, publicKey, policy }))).toEqual({ ...fixture.response, active: true });
  }
  return { service, options, active, enroll, send, advance(minutes: number) { time += minutes * 60000; } };
}

it("accepts only the supported HTTPS service paths and no extra fields", () => {
  for (const url of [endpoint, "https://fcm.googleapis.com/wp/synthetic:browser",
    "https://updates.push.services.mozilla.com/wpush/v2/ABC-123_4", "https://web.push.apple.com/demo"]) {
    expect(pushSubscription.safeParse({ ...subscription, endpoint: url }).success).toBe(true);
  }
  for (const url of ["http://localhost", "https://example.org/demo", `${endpoint}?x=y`, `${endpoint}/extra`,
    "https://fcm.googleapis.com/wp/demo/extra", "https://fcm.googleapis.com/other/demo",
    "https://fake.web.push.apple.com/foo", "https://web.push.apple.com:444/foo", "https://user@web.push.apple.com/foo"]) {
    expect(pushSubscription.safeParse({ ...subscription, endpoint: url }).success).toBe(false);
  }
  expect(pushSubscription.safeParse({ ...subscription, title: "Example" }).success).toBe(false);
});

it("encrypts only the run ID with the delivery library and returns no provider diagnostics", async () => {
  const keys = generateVAPIDKeys();
  const browser = { endpoint, keys: { ...subscription.keys, p256dh: generateVAPIDKeys().publicKey } };
  const topic = "synthetic-topic";
  const send = vi.mocked(sendNotification);
  send.mockResolvedValueOnce({ statusCode: 201, body: "", headers: {} })
    .mockRejectedValueOnce(new WebPushError("Expired", 410, {}, "private diagnostic", endpoint))
    .mockRejectedValueOnce(new Error(endpoint));
  expect(await sendPush(browser, keys, run.id, topic)).toBe(201);
  const options = send.mock.calls[0]?.[2];
  expect(send).toHaveBeenCalledWith(browser, run.id, expect.objectContaining({
    TTL: 3600, timeout: 5000, topic, vapidDetails: { ...keys, subject: "https://github.com/devmarkpro/daysplice" },
  }));
  // Exercise the actual request builder without opening a socket.
  const request = generateRequestDetails(browser, run.id, options);
  expect(request.headers["Content-Encoding"]).toBe("aes128gcm");
  expect(request.body.includes(run.id)).toBe(false);
  expect(JSON.stringify(request.headers)).not.toContain(run.id);
  expect(await sendPush(browser, keys, run.id, topic)).toBe(410);
  expect(await sendPush(browser, keys, run.id, topic)).toBe(0);
});

it("stays off with no storage until opt-in, then delivers only one opaque reference across concurrent ticks and restarts", async () => {
  const { service, options, active, enroll, send } = setup();
  const file = join(options.dataDir, "web-push.json");
  expect(await active()).toEqual(pushResponse.parse(fixture.response));
  await service.tick();
  expect(existsSync(file)).toBe(false);
  expect(send).not.toHaveBeenCalled();
  await enroll();
  if (process.platform !== "win32") expect(statSync(file).mode & 0o777).toBe(0o600);
  const second = createPushService(options);
  await Promise.all([service.tick(), service.tick(), second.tick()]);
  await createPushService(options).tick();
  expect(send).toHaveBeenCalledTimes(1);
  expect(send).toHaveBeenCalledWith(subscription, expect.anything(), run.id, expect.stringMatching(/^[\w-]{24}$/));
  expect(await active()).toEqual({ ...fixture.response, active: true });
  expect(await service.command({ action: "status", id: crypto.randomUUID() })).toEqual(fixture.response);
});

it("retries offline work with the same topic after a restart, then stops on success", async () => {
  const { service, options, enroll, send, advance } = setup();
  await enroll();
  send.mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(503);
  await service.tick();
  await service.tick();
  expect(send).toHaveBeenCalledTimes(1);
  advance(1);
  const next = createPushService(options);
  await next.tick();
  advance(1);
  await next.tick();
  expect(send).toHaveBeenCalledTimes(2);
  advance(1);
  await next.tick();
  advance(20);
  await next.tick();
  expect(send).toHaveBeenCalledTimes(3);
  expect(new Set(send.mock.calls.map((call) => call[3])).size).toBe(1);
});

it("bounds retries after sustained failures and skips results from before enrollment", async () => {
  const { service, enroll, send, advance } = setup();
  send.mockResolvedValue(429);
  await enroll();
  for (let i = 0; i < 7; i++) {
    await service.tick();
    advance(10);
  }
  expect(send).toHaveBeenCalledTimes(4);
  await service.command({ action: "remove", id });
  await enroll();
  await service.tick();
  expect(send).toHaveBeenCalledTimes(4);
});

it("keeps an offline result ahead of newer runs without resetting its retry topic", async () => {
  const { options, enroll, send, advance } = setup();
  const runs = [run];
  const service = createPushService({ ...options, runs: () => runs });
  await enroll();
  send.mockResolvedValueOnce(503);
  await service.tick();
  advance(1);
  const newer = { ...run, id: crypto.randomUUID(), startedAt: options.now().toISOString() };
  runs.unshift(newer);
  await service.tick();
  advance(1);
  await service.tick();
  expect(send.mock.calls.map((call) => call[2])).toEqual([run.id, run.id, newer.id]);
  expect(send.mock.calls[0]?.[3]).toBe(send.mock.calls[1]?.[3]);
});

it.each([404, 410])("removes expired subscriptions on %i", async (code) => {
  const { service, enroll, active, send } = setup();
  send.mockResolvedValueOnce(code);
  await enroll();
  await service.tick();
  expect(await active()).toEqual(fixture.response);
  await service.tick();
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not restore a subscription removed during delivery", async () => {
  const { service, enroll, active, send } = setup();
  await enroll();
  send.mockImplementationOnce(async () => {
    await service.command({ action: "remove", id });
    return 201;
  });
  await service.tick();
  expect(send).toHaveBeenCalledTimes(1);
  expect(await active()).toEqual(fixture.response);
});

it("delivers without a tab after quiet hours and stops polling on shutdown", async () => {
  const { options, service, send, advance } = setup();
  const { publicKey } = await service.command({ action: "key" });
  await service.command(pushCommand.parse({ action: "enroll", id, subscription, publicKey,
    policy: { ...defaultNotifications, mode: "every" } }));
  const runs = vi.fn(options.runs);
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const stop = createPushService({ ...options, runs }).start();
  try {
    await vi.advanceTimersByTimeAsync(60000);
    expect(send).not.toHaveBeenCalled();
    advance(90);
    await vi.advanceTimersByTimeAsync(60000);
    await stop();
    expect(send).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(60000);
    expect(runs).toHaveBeenCalledTimes(2);
  } finally {
    await stop();
    vi.useRealTimers();
  }
});
