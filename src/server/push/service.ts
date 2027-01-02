import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { z } from "zod";
import type { AutopilotRun } from "../../contracts/autopilot.ts";
import { notificationCursor, notificationPolicy } from "../../contracts/notifications.ts";
import { pushSubscription, type PushCommand, type PushResponse } from "../../contracts/webPush.ts";
import { CONTRACT_VERSION } from "../../contracts/version.ts";
import { nextNotification, startDelivery } from "../../domain/notifications.ts";
import { MAX_LOCAL_CONFIG_FILE_BYTES, readOwnerOnlyFileUtf8 } from "../config.ts";
import { commitOwnerOnlyConfigFile, ensureSafeParentDirectory, withConfigFileLockAsync } from "../configStore.ts";
import { generateVAPIDKeys, sendPush, type PushSender } from "./sender.ts";

const enrollment = z.strictObject({
  id: z.uuid(), subscription: pushSubscription, policy: notificationPolicy, cursor: notificationCursor,
  pending: z.strictObject({ runId: z.uuid(), topic: z.string().regex(/^[\w-]{24}$/),
    attempts: z.int().min(1).max(4), retryAt: z.int() }).nullable(),
});
const store = z.strictObject({
  keys: z.strictObject({ publicKey: pushSubscription.shape.keys.shape.p256dh, privateKey: z.string().regex(/^[\w-]{43}$/) }),
  browsers: z.array(enrollment).max(16),
});
type Store = z.infer<typeof store>;
const minute = 60_000;
const inactive = { contractVersion: CONTRACT_VERSION, active: false } as const;

export function createPushService(options: {
  dataDir: string; now: () => Date; zone: string; runs: () => AutopilotRun[]; send?: PushSender | undefined;
}) {
  const file = join(options.dataDir, "web-push.json");
  const send = options.send ?? sendPush;
  function read() {
    ensureSafeParentDirectory(file, "Web Push", { create: false });
    const text = readOwnerOnlyFileUtf8(file, "Web Push", MAX_LOCAL_CONFIG_FILE_BYTES, false);
    return text === null ? null : store.parse(JSON.parse(text));
  }
  function save(data: Store) {
    commitOwnerOnlyConfigFile(file, JSON.stringify(store.parse(data)));
  }
  async function command(input: PushCommand): Promise<PushResponse> {
    if (input.action === "status") return { ...inactive, active: !!read()?.browsers.some((b) => b.id === input.id) };
    return withConfigFileLockAsync(file, () => {
      const data = read();
      if (input.action === "key") {
        const keys = data?.keys ?? generateVAPIDKeys();
        if (!data) save({ keys, browsers: [] });
        return { ...inactive, publicKey: keys.publicKey };
      }
      if (input.action === "remove") {
        if (data) save({ ...data, browsers: data.browsers.filter((b) => b.id !== input.id) });
        return inactive;
      }
      if (!data || data.keys.publicKey !== input.publicKey) return inactive;
      const browsers = data.browsers.filter((b) => b.id !== input.id && b.subscription.endpoint !== input.subscription.endpoint);
      if (browsers.length >= 16) return inactive;
      browsers.push({ id: input.id, subscription: input.subscription, policy: input.policy,
        cursor: startDelivery(options.now().getTime()), pending: null });
      save({ ...data, browsers });
      return { ...inactive, active: true };
    });
  }

  function claim(id: string, runs: AutopilotRun[]) {
    return withConfigFileLockAsync(file, () => {
      const data = read();
      const browser = data?.browsers.find((b) => b.id === id);
      const now = options.now().getTime();
      if (!data || !browser || (browser.pending && browser.pending.retryAt > now)) return null;
      const { pending, policy, cursor } = browser;
      // A newly completed run must not reset an older result's retry budget or topic.
      const retry = pending && runs.find((run) => run.id === pending.runId);
      const ordered = retry ? [retry, ...runs.filter((run) => run !== retry)] : runs;
      const next = nextNotification(policy, cursor, ordered, now, options.zone);
      if (!next) return null;
      const previous = pending?.runId === next.runId ? pending : null;
      if (previous?.attempts === 4) {
        browser.cursor = next.cursor;
        browser.pending = null;
        save(data);
        return null;
      }
      const attempts = (previous?.attempts ?? 0) + 1;
      // Reserve under the file lock before sending, including across service restarts.
      const ticket = { runId: next.runId, topic: previous?.topic ?? randomBytes(18).toString("base64url"),
        attempts, retryAt: now + minute * 2 ** (attempts - 1) };
      browser.pending = ticket;
      save(data);
      return { ticket, subscription: browser.subscription, keys: data.keys, cursor: next.cursor };
    });
  }

  async function deliver(id: string, runs: AutopilotRun[]) {
    const job = await claim(id, runs);
    if (!job) return;
    const { ticket, keys, subscription, cursor } = job;
    const status = await send(subscription, keys, ticket.runId, ticket.topic).catch(() => 0);
    const transient = !status || status === 408 || status === 429 || status >= 500;
    if (transient && ticket.attempts < 4) return;
    await withConfigFileLockAsync(file, () => {
      const data = read();
      const browser = data?.browsers.find((b) => b.id === id);
      // Never restore a subscription removed or replaced during the network call.
      if (!data || !browser || browser.pending?.topic !== ticket.topic || browser.pending.attempts !== ticket.attempts) return;
      if (!transient && (status < 200 || status >= 300)) data.browsers = data.browsers.filter((b) => b !== browser);
      else {
        browser.cursor = cursor;
        browser.pending = null;
      }
      save(data);
    });
  }
  let stopped = false;
  let running: Promise<void> | undefined;
  async function poll() {
    const browsers = read()?.browsers;
    if (!browsers?.length) return;
    const runs = options.runs().slice(0, 30);
    for (const browser of browsers) {
      if (stopped) break;
      if (nextNotification(browser.policy, browser.cursor, runs, options.now().getTime(), options.zone)) await deliver(browser.id, runs);
    }
  }
  function tick() {
    running ??= poll().finally(() => { running = undefined; });
    return running;
  }
  function start() {
    // Push storage errors must not take down local review or expose provider errors in logs.
    const timer = setInterval(() => void tick().catch(() => undefined), minute);
    timer.unref();
    return async () => {
      stopped = true;
      clearInterval(timer);
      await running?.catch(() => undefined);
    };
  }
  return { command, tick, start };
}
