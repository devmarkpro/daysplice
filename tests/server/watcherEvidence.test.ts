import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WATCHER_EVIDENCE_PATH, watcherEvidenceSchema } from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import { createStandardWebBuckets, startFakeActivityWatch, type FakeAwRawEvent } from "../helpers/fakeActivityWatch.ts";

const query = { deviceId: "studio", start: "2026-03-09T09:00:00.000Z", end: "2026-03-09T09:05:00.000Z" };
const windowId = "aw-watcher-window_studio";
const webId = "aw-watcher-web-chrome_studio";
const bucket = (id: string, type: string) => ({ id, type, client: "plugin", hostname: "studio" });
function event(id: number, data: Record<string, unknown>, offset = 10, duration = 60): FakeAwRawEvent {
  return { id, data, timestamp: new Date(Date.parse(query.start) + offset * 1000).toISOString(), duration };
}

describe("local watcher inspection", () => {
  let aw: Awaited<ReturnType<typeof startFakeActivityWatch>>;
  let app: Awaited<ReturnType<typeof createApp>>;
  let headers: { host: string; cookie: string };
  let rows: Record<string, FakeAwRawEvent[]>;
  beforeEach(async () => {
    rows = {
      [windowId]: [event(1, { app: "Google Chrome", title: "Foreground", custom: "window extras" })],
      "aw-watcher-afk_studio": [event(2, { status: "not-afk" })],
      [webId]: [event(3, { url: "https://example.org/", title: "Other tab" }, 5, 65),
        event(4, { url: "https://example.org/", title: "Active tab", h1: "Page", ai_summary: "Tab extras" })],
      second: [event(5, { app: "Notebook", workspace: "Ink" })],
      other: [event(6, { title: "Not this device" })],
    };
    aw = await startFakeActivityWatch({ buckets: { ...createStandardWebBuckets("studio"),
      second: bucket("second", "currentwindow"), other: { ...bucket("other", "notes"), hostname: "phone" },
    }, eventsByBucket: rows });
    const ui = createUiSessionManager({ now: () => new Date(query.start) });
    headers = { host: "127.0.0.1:43110", cookie: `daysplice_ui_session=${ui.issueSession().session.sessionId}` };
    app = await createApp(resolveServerConfig({ activityWatchUrl: aw.url, serveClient: false, reportingTimeZone: "UTC" }),
      { uiSessionManager: ui, timelineRepository: createInMemoryTimelineRepository({ now: () => new Date(query.start) }) });
  });
  afterEach(async () => { await app.close(); await aw.close(); });

  async function inspect() {
    const response = await app.inject({ method: "GET", url: WATCHER_EVIDENCE_PATH, query, headers });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toContain("no-store");
    return watcherEvidenceSchema.parse(response.json());
  }

  it("discovers new sources, keeps structured data and distinguishes the actual winning tab", async () => {
    const timeline = () => app.inject({ method: "GET", url: "/api/v1/timeline", query, headers });
    const before = await timeline();
    expect(before.statusCode).toBe(200);
    expect((await inspect()).buckets).toHaveLength(4);
    aw.behavior.buckets = { ...aw.behavior.buckets, plugin: bucket("plugin", "studio.v2") };
    const data = { tasks: [null, false, 2, { name: "Local task" }], cwd: "/synthetic" };
    rows.plugin = [event(7, data), event(8, {}, -60, 60), event(9, {}, 300), event(10, {}, 40, 0)];
    const result = await inspect();
    expect(result.incomplete).toBe(false);
    const events = result.buckets.flatMap((b) => b.events);
    expect(events.map((e) => e.id).sort()).toEqual(["1", "10", "2", "3", "4", "5", "7"]);
    expect(events.filter((e) => e.role === "contributing").map((e) => e.id).sort()).toEqual(["1", "2", "4"]);
    expect(events.find((e) => e.id === "7")).toMatchObject({ role: "overlapping", data });
    expect(events.find((e) => e.id === "4")?.data).toMatchObject({ h1: "Page", ai_summary: "Tab extras" });
    expect(aw.requests.every((request) => request.method === "GET" && !request.pathname.includes("/other/"))).toBe(true);
    expect((await timeline()).body).toEqual(before.body);
    expect(before.body).not.toContain("extras");
  });

  it("rejects anonymous, bearer, unbounded and arbitrary bucket requests before discovery", async () => {
    for (const [requestHeaders, params, status] of [
      [{ host: headers.host }, query, 401], [{ ...headers, authorization: "Bearer synthetic" }, query, 403],
      [headers, { ...query, bucketId: "other" }, 400], [headers, { ...query, end: "2026-03-11T12:00:00Z" }, 400],
      [headers, { ...query, end: query.start }, 400],
    ] as const) {
      const res = await app.inject({ method: "GET", url: WATCHER_EVIDENCE_PATH, headers: requestHeaders, query: params });
      expect(res.statusCode).toBe(status);
    }
    expect(aw.requests).toHaveLength(0);
  });

  it("withholds private events and minimizes nested URLs and credential fields", async () => {
    rows[webId] = [event(12, { incognito: 1, title: "hidden-tab", content: "hidden-page" }, 120),
      event(13, { url: "https://user:hidden-pass@example.org/article?hidden-key#hidden-hash",
        note: "See https://example.org/a'b?hidden-query#hidden-hash", details: { link: "https://example.org/?hidden-query", token: "hidden-value" } })];
    rows[windowId]?.push(event(15, { app: "Google Chrome", title: "hidden-shadow", url: "https://hidden-site.invalid/" }, 130, 12));
    rows.second = [event(14, { app: "Safari", title: "hidden-title - Private Browsing" }, 120)];
    const result = await inspect();
    expect(result.buckets.find((b) => b.bucketId === webId)?.withheld).toBe(true);
    expect(JSON.stringify(result)).not.toContain("hidden-");
    expect(result.buckets.flatMap((b) => b.events).find((e) => e.id === "13")?.data.url).toBe("https://example.org/article");
  });

  it("protects foreground details when a generic web stream is private or clipped", async () => {
    aw.behavior.buckets = { ...aw.behavior.buckets, tabs: bucket("tabs", "web.tab.current") };
    rows.tabs = [event(21, { incognito: true })];
    const visible = async () => (await inspect()).buckets.find((b) => b.bucketId === windowId);
    expect(await visible()).toMatchObject({ withheld: true, events: [] });
    rows.tabs = [...Array.from({ length: 110 }, (_, id) => event(id, { title: "Public" })), ...rows.tabs];
    expect(await visible()).toMatchObject({ withheld: true, events: [] });
    aw.behavior.buckets = { ...aw.behavior.buckets, ...Object.fromEntries(
      Array.from({ length: 32 }, (_, i) => [`extra${i}`, bucket(`extra${i}`, "custom")]),
    ) };
    rows.tabs = [event(21, { incognito: true })];
    expect(await visible()).toMatchObject({ withheld: true, events: [] });
  });

  it("uses a single scoped inventory and handles absent devices and idle conflicts", async () => {
    aw.behavior.buckets = { ...aw.behavior.buckets, other: { ...bucket("other", "currentwindow"), hostname: "phone", client: "" } };
    rows["aw-watcher-afk_studio"] = [event(11, { status: "afk" })];
    rows.second = [{ ...event(4, { app: "Notebook" }), id: null }];
    const result = await inspect();
    expect(result.incomplete).toBe(false);
    expect(aw.requests.filter((r) => r.pathname.endsWith("/buckets/"))).toHaveLength(1);
    expect(result.buckets.find((b) => b.bucketId === windowId)?.events[0]?.role).toBe("overlapping");
    expect(result.buckets.find((b) => b.bucketId === "second")?.events[0]?.role).toBe("unverified");
    const res = await app.inject({ method: "GET", url: WATCHER_EVIDENCE_PATH, headers, query: { ...query, deviceId: "missing" } });
    expect(res.statusCode).toBe(404);
  });

  it("withholds private title suffixes without app and custom browser mirrors", async () => {
    aw.behavior.buckets = { ...aw.behavior.buckets, mirror: bucket("mirror", "browser.context") };
    rows.mirror = [event(40, { app: "Google Chrome", title: "private-mirror" })];
    rows[webId] = [event(12, { title: "private-heading - Private Browsing", incognito: false })];
    expect(JSON.stringify(await inspect())).not.toContain("private-");
    rows[webId] = [event(13, { incognito: true, tags: Array.from({ length: 1100 }, () => "value") })];
    const result = await inspect();
    expect(result.buckets.find((b) => b.bucketId === windowId)).toMatchObject({ withheld: true, events: [] });
  });

  it("skips an oversized row without losing smaller events or revealing credentials", async () => {
    aw.behavior.buckets = { ...aw.behavior.buckets, plugin: bucket("plugin", "studio.v2") };
    const large = { one: "a".repeat(12000), two: "b".repeat(12000) };
    rows.plugin = [event(1, large), event(2, large), event(3, large), event(4, {
      auth_token: "omit-this", db_password: "omit-this", note: "See wss://host.invalid/ws?omit-this",
    }), event(5, { ...large, three: "c".repeat(12000) })];
    const result = (await inspect()).buckets.find((b) => b.bucketId === "plugin");
    expect(result?.status).toBe("partial");
    expect(result?.events.map((e) => e.id)).toEqual(["1", "2", "4"]);
    expect(JSON.stringify(result)).not.toContain("omit-this");
  });

  it("bounds dense or malformed streams and isolates a failed watcher", async () => {
    aw.behavior.buckets = { ...aw.behavior.buckets, dense: bucket("dense", "custom"),
      broken: bucket("broken", "test"), unsafe: bucket("../invalid", "test") };
    rows.dense = Array.from({ length: 120 }, (_, id) => event(id, { size: id }));
    rows.broken = [event(1, { ok: true }), { ...event(2, {}), id: 1.5 }];
    aw.behavior.buckets.unavailable = bucket("unavailable", "custom");
    aw.behavior.bucketStatusOverrides = { unavailable: 500 };
    const result = await inspect();
    expect(result.incomplete).toBe(true);
    expect(result.buckets.find((b) => b.bucketId === "dense")?.events).toHaveLength(100);
    expect(result.buckets.find((b) => b.bucketId === "broken")).toMatchObject({ status: "partial", events: [{ id: "1" }] });
    expect(result.buckets.find((b) => b.bucketId === "unavailable")?.status).toBe("unavailable");
    expect(result.buckets.find((b) => b.bucketId === windowId)?.events).toHaveLength(1);
  });
});
