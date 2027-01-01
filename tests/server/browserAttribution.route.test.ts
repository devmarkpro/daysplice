import { afterEach, describe, expect, it } from "vitest";
import {
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  parseDeviceActivityResponseV1,
  parseEditedTimelineResponseV1,
  parseTimelineResponseV1,
  TIMELINE_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { summarizeObservedApps } from "../../src/domain/index.ts";
import { createDayspliceService } from "../../src/server/service.ts";
import type { FakeAwRawBucket, FakeAwRawEvent } from "../helpers/fakeActivityWatch.ts";
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-browser-attr-test-");
const { createTempDir, createFakeAw } = harness;

afterEach(async () => {
  await harness.cleanup();
});

function buildBuckets(
  specs: readonly (readonly [string, string, string, string])[],
): Record<string, FakeAwRawBucket> {
  const result: Record<string, FakeAwRawBucket> = {};
  for (const [id, type, client, hostname] of specs) {
    result[id] = { id, type, client, hostname };
  }
  return result;
}

function rawEv(
  id: number | null,
  timestamp: string,
  duration: number,
  data: Record<string, unknown>,
): FakeAwRawEvent {
  return { id, timestamp, duration, data };
}

describe("Optional browser evidence attribution via ActivityWatch adapter and timeline routes", () => {
  it("reads only matching active foreground browser buckets on the requested device, strips queries/fragments/incognito at the edge, and attributes without double counting", async () => {
    const secretQuery = "secret_session_token_99142";
    const secretFragment = "private_anchor_section_881";
    const secretCreds = "alice:super_secret_pw";
    const incognitoUrl = "https://private-bank.example.test/balance?acct=7741#stmt";
    const incognitoTitle = "Private Bank Balance 7741 (synthetic)";

    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: buildBuckets([
        ["aw-watcher-window_dev-mac", "currentwindow", "aw-watcher-window", "dev-mac"],
        ["aw-watcher-afk_dev-mac", "afkstatus", "aw-watcher-afk", "dev-mac"],
        ["aw-watcher-web-chrome_dev-mac", "web.tab.current", "aw-watcher-web-chrome", "dev-mac"],
        ["aw-watcher-web-chrome-work_dev-mac", "web.tab.current", "aw-watcher-web-chrome", "dev-mac"],
        ["aw-watcher-web-firefox_dev-mac", "web.tab.current", "aw-watcher-web-firefox", "dev-mac"],
        ["aw-watcher-window_other-win", "currentwindow", "aw-watcher-window", "other-win"],
        ["aw-watcher-afk_other-win", "afkstatus", "aw-watcher-afk", "other-win"],
        ["aw-watcher-web-chrome_other-win", "web.tab.current", "aw-watcher-web-chrome", "other-win"],
        ["aw-watcher-web-edge_other-win", "web.tab.current", "aw-watcher-web-edge", "other-win"],
      ]),
      eventsByBucket: {
        "aw-watcher-window_dev-mac": [
          rawEv(1, "2026-03-09T09:00:00.000Z", 600, { app: "Code Studio", title: "Atlas - editor.ts (synthetic)" }),
          rawEv(2, "2026-03-09T09:10:00.000Z", 2400, { app: "Google Chrome", title: "https://do-not-infer.example.test/title - Google Chrome (synthetic)" }),
          rawEv(3, "2026-03-09T09:50:00.000Z", 600, { app: "Firefox", title: "Idle Firefox Tab (synthetic)" }),
        ],
        "aw-watcher-afk_dev-mac": [
          rawEv(10, "2026-03-09T09:00:00.000Z", 3000, { status: "not-afk" }),
          rawEv(11, "2026-03-09T09:50:00.000Z", 600, { status: "afk" }),
        ],
        "aw-watcher-web-chrome_dev-mac": [
          rawEv(20, "2026-03-09T09:00:00.000Z", 1800, {
            url: `https://${secretCreds}@Docs.Example.TEST/spec?token=${secretQuery}#${secretFragment}`,
            title: "Spec Doc (synthetic)",
            audible: true,
            tabCount: 14,
            incognito: false,
          }),
          rawEv(20, "2026-03-09T09:00:00.000Z", 1800, {
            url: `https://${secretCreds}@Docs.Example.TEST/spec?token=${secretQuery}#${secretFragment}`,
            title: "Spec Doc (synthetic)",
            incognito: false,
          }),
          rawEv(21, "2026-03-09T09:30:00.000Z", 600, { url: incognitoUrl, title: incognitoTitle, incognito: true }),
          rawEv(22, "2026-03-09T09:40:00.000Z", 600, { url: "chrome://extensions/", incognito: false }),
        ],
        "aw-watcher-web-chrome-work_dev-mac": [
          rawEv(30, "2026-03-09T09:20:00.000Z", 600, {
            url: "https://issues.example.test/board/14?filter=open#sprint",
            title: "Issue Board (synthetic)",
            incognito: false,
          }),
        ],
        "aw-watcher-web-firefox_dev-mac": [
          rawEv(40, "2026-03-09T09:50:00.000Z", 600, { url: "https://should-never-be-fetched.example.test/" }),
        ],
        "aw-watcher-window_other-win": [
          rawEv(50, "2026-03-09T11:00:00.000Z", 1200, { app: "msedge.exe", title: "Release Notes - Microsoft Edge (synthetic)" }),
        ],
        "aw-watcher-afk_other-win": [rawEv(51, "2026-03-09T11:00:00.000Z", 1200, { status: "not-afk" })],
        "aw-watcher-web-edge_other-win": [
          rawEv(52, "2026-03-09T11:00:00.000Z", 1200, { url: "https://releases.example.test/v1?utm=abc#notes" }),
        ],
        "aw-watcher-web-chrome_other-win": [
          rawEv(53, "2026-03-09T11:00:00.000Z", 1200, { url: "https://chrome-other-device.example.test/" }),
        ],
      },
    });

    const service = createDayspliceService({
      port: 0,
      dataDir: createTempDir(),
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
    });
    harness.trackService(service);
    const addr = await service.start();

    // 1) /api/v1/activity verifies edge minimization and selective reads
    const actRes = await fetch(
      `${addr.baseUrl}${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=dev-mac&start=2026-03-09T00:00:00.000Z&end=2026-03-10T00:00:00.000Z`,
    );
    expect(actRes.status).toBe(200);
    const actText = await actRes.text();
    for (const leaked of [secretQuery, secretFragment, secretCreds, "private-bank.example.test", incognitoTitle, "tabCount", "audible"]) {
      expect(actText).not.toContain(leaked);
    }

    const activity = parseDeviceActivityResponseV1(JSON.parse(actText));
    expect(activity.device.watchers.web).toBe("present");
    expect(activity.webEvents?.map((e) => [e.bucketId, e.site, e.url, e.incognito])).toEqual([
      ["aw-watcher-web-chrome_dev-mac", "docs.example.test", "https://docs.example.test/spec", false],
      ["aw-watcher-web-chrome-work_dev-mac", "issues.example.test", "https://issues.example.test/board/14", false],
      ["aw-watcher-web-chrome_dev-mac", null, null, true],
      ["aw-watcher-web-chrome_dev-mac", null, null, false],
    ]);

    const fetchedPaths = fakeAw.requests.map((request) => decodeURIComponent(request.pathname));
    expect(fakeAw.requests.every((request) => request.method === "GET")).toBe(true);
    expect(fetchedPaths.some((p) => p.includes("aw-watcher-web-chrome_dev-mac"))).toBe(true);
    expect(fetchedPaths.some((p) => p.includes("aw-watcher-web-chrome-work_dev-mac"))).toBe(true);
    expect(fetchedPaths.some((p) => p.includes("aw-watcher-web-firefox_dev-mac"))).toBe(false);
    expect(fetchedPaths.some((p) => p.includes("other-win"))).toBe(false);

    // 2) /api/v1/timeline & /api/v1/edits/timeline produce identical attributed spans without double counting
    const tlRes = await fetch(`${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=dev-mac&date=2026-03-09`);
    expect(tlRes.status).toBe(200);
    const tlText = await tlRes.text();
    expect(tlText).not.toContain(secretQuery);
    expect(tlText).not.toContain(secretFragment);
    expect(tlText).not.toContain("private-bank.example.test");
    const timeline = parseTimelineResponseV1(JSON.parse(tlText));
    expect(timeline.totals).toEqual({ activeMs: 50 * 60_000, idleMs: 10 * 60_000, unknownMs: 0 });
    expect(
      timeline.spans
        .filter((s) => s.kind === "active")
        .map((s) => [s.app, s.site, s.url, s.durationMs]),
    ).toEqual([
      ["Code Studio", undefined, undefined, 10 * 60_000],
      ["Google Chrome", "docs.example.test", "https://docs.example.test/spec", 10 * 60_000],
      ["Google Chrome", "issues.example.test", "https://issues.example.test/board/14", 10 * 60_000],
      ["Google Chrome", undefined, undefined, 10 * 60_000],
      ["Google Chrome", undefined, undefined, 10 * 60_000],
    ]);
    expect(timeline.spans.filter((s) => s.kind === "active" && s.privateBrowsing)
      .map((s) => s.start)).toEqual(["2026-03-09T09:30:00.000Z"]);

    const summary = summarizeObservedApps(timeline.spans);
    expect(summary.reduce((sum, item) => sum + item.durationMs, 0)).toBe(timeline.totals.activeMs);
    expect(summary.map((item) => [item.app, item.kind, item.durationMs])).toEqual([
      ["Google Chrome", "app", 20 * 60_000],
      ["Code Studio", "app", 10 * 60_000],
      ["docs.example.test", "site", 10 * 60_000],
      ["issues.example.test", "site", 10 * 60_000],
    ]);

    const editedRes = await fetch(`${addr.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=dev-mac&date=2026-03-09`);
    expect(editedRes.status).toBe(200);
    const edited = parseEditedTimelineResponseV1(await editedRes.json());
    expect(edited.observed.spans).toEqual(timeline.spans);
    expect(edited.edited.totals.activeMs).toBe(timeline.totals.activeMs);

    // 3) Cross-OS Windows process mapping (msedge.exe -> aw-watcher-web-edge_other-win, skipping chrome bucket)
    const beforeWinCount = fakeAw.requests.length;
    const winRes = await fetch(`${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=other-win&date=2026-03-09`);
    expect(winRes.status).toBe(200);
    const winTimeline = parseTimelineResponseV1(await winRes.json());
    const winActive = winTimeline.spans.filter((span) => span.kind === "active");
    expect(winActive.map((s) => [s.app, s.site, s.url])).toEqual([
      ["msedge.exe", "releases.example.test", "https://releases.example.test/v1"],
    ]);
    const winPaths = fakeAw.requests.slice(beforeWinCount).map((r) => decodeURIComponent(r.pathname));
    expect(winPaths.some((p) => p.includes("aw-watcher-web-edge_other-win"))).toBe(true);
    expect(winPaths.some((p) => p.includes("aw-watcher-web-chrome_other-win"))).toBe(false);
  });

  it("handles missing, truncated, HTTP-500, and malformed optional web buckets without discarding window/AFK evidence", async () => {
    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: buildBuckets([
        ["aw-watcher-window_host", "currentwindow", "aw-watcher-window", "host"],
        ["aw-watcher-afk_host", "afkstatus", "aw-watcher-afk", "host"],
        ["aw-watcher-web-chrome_host", "web.tab.current", "aw-watcher-web-chrome", "host"],
      ]),
      eventsByBucket: {
        "aw-watcher-window_host": [rawEv(1, "2026-03-09T09:00:00.000Z", 1800, { app: "Google Chrome", title: "Dense tabs (synthetic)" })],
        "aw-watcher-afk_host": [rawEv(2, "2026-03-09T09:00:00.000Z", 1800, { status: "not-afk" })],
        "aw-watcher-web-chrome_host": [
          rawEv(10, "2026-03-09T09:00:00.000Z", 300, { url: "https://a.example.test/1" }),
          rawEv(11, "2026-03-09T09:05:00.000Z", 300, { url: "https://b.example.test/2" }),
        ],
      },
    });

    const service = createDayspliceService({
      port: 0,
      dataDir: createTempDir(),
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatch: {
        chunkDurationMs: 24 * 60 * 60 * 1000,
        minChunkDurationMs: 24 * 60 * 60 * 1000,
        maxEventsPerRequest: 2,
      },
    });
    harness.trackService(service);
    const addr = await service.start();
    const timelineUrl = `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-03-09`;

    // Saturated web bucket records webIncompleteRanges WITHOUT altering v1 incompleteRanges/truncated or active totals
    const truncatedTimeline = parseTimelineResponseV1(await (await fetch(timelineUrl)).json());
    expect(truncatedTimeline.truncated).toBe(false);
    expect(truncatedTimeline.incompleteRanges).toEqual([]);
    expect(truncatedTimeline.webIncompleteRanges).toEqual([
      {
        bucketId: "aw-watcher-web-chrome_host",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-10T00:00:00.000Z",
        reason: "limit-saturated",
      },
    ]);
    expect(truncatedTimeline.totals).toEqual({ activeMs: 30 * 60_000, idleMs: 0, unknownMs: 0 });

    // Optional web bucket HTTP 500 preserves usable window + AFK timeline with fallback
    fakeAw.behavior.bucketStatusOverrides = { "aw-watcher-web-chrome_host": 500 };
    const failed500Timeline = parseTimelineResponseV1(await (await fetch(timelineUrl)).json());
    expect(failed500Timeline.truncated).toBe(false);
    expect(failed500Timeline.totals.activeMs).toBe(30 * 60_000);
    expect(failed500Timeline.webIncompleteRanges?.[0]?.reason).toBe("read-failed");
    expect(failed500Timeline.spans[0]?.kind === "active" ? failed500Timeline.spans[0].site : null).toBeUndefined();

    // Optional web bucket malformed event schema also falls back cleanly
    fakeAw.behavior.bucketStatusOverrides = undefined;
    fakeAw.behavior.invalidSchemaBuckets = { "aw-watcher-web-chrome_host": true };
    const badSchemaTimeline = parseTimelineResponseV1(await (await fetch(timelineUrl)).json());
    expect(badSchemaTimeline.totals.activeMs).toBe(30 * 60_000);
    expect(badSchemaTimeline.webIncompleteRanges?.[0]?.reason).toBe("read-failed");
    fakeAw.behavior.invalidSchemaBuckets = undefined;

    // Missing optional web bucket falls back silently to browser app time
    delete fakeAw.behavior.buckets?.["aw-watcher-web-chrome_host"];
    const fallbackTimeline = parseTimelineResponseV1(await (await fetch(timelineUrl)).json());
    expect(fallbackTimeline.webIncompleteRanges).toBeUndefined();
    expect(fallbackTimeline.device.watchers.web).toBe("missing");
    expect(fallbackTimeline.spans).toHaveLength(1);
    expect(fallbackTimeline.spans[0]?.kind === "active" ? [fallbackTimeline.spans[0].app, fallbackTimeline.spans[0].site] : null).toEqual([
      "Google Chrome",
      undefined,
    ]);
  });

  it("expands midnight-spanning web tabs for exact overlap priority, stitches id-less web events across chunks, and skips web reads when AFK watcher is missing", async () => {
    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: buildBuckets([
        ["aw-watcher-window_midnight", "currentwindow", "aw-watcher-window", "midnight"],
        ["aw-watcher-afk_midnight", "afkstatus", "aw-watcher-afk", "midnight"],
        ["aw-watcher-web-chrome_midnight", "web.tab.current", "aw-watcher-web-chrome", "midnight"],
        ["aw-watcher-window_no-afk", "currentwindow", "aw-watcher-window", "no-afk"],
        ["aw-watcher-web-chrome_no-afk", "web.tab.current", "aw-watcher-web-chrome", "no-afk"],
      ]),
      eventsByBucket: {
        "aw-watcher-window_midnight": [
          rawEv(1, "2026-03-09T23:50:00.000Z", 1800, { app: "Google Chrome", title: "Midnight reading (synthetic)" }),
          rawEv(2, "2026-03-10T05:50:00.000Z", 1200, { app: "Google Chrome", title: "Chunk crossing (synthetic)" }),
        ],
        "aw-watcher-afk_midnight": [
          rawEv(10, "2026-03-09T23:50:00.000Z", 1800, { status: "not-afk" }),
          rawEv(11, "2026-03-10T05:50:00.000Z", 1200, { status: "not-afk" }),
        ],
        "aw-watcher-web-chrome_midnight": [
          rawEv(99, "2026-03-09T23:45:00.000Z", 2100, { url: "https://older-tab.example.test/page" }),
          rawEv(2, "2026-03-09T23:55:00.000Z", 900, { url: "https://newer-tab.example.test/focus" }),
          rawEv(null, "2026-03-10T05:50:00.000Z", 1200, { url: "https://stitched.example.test/doc?chunk=1#top" }),
        ],
        "aw-watcher-window_no-afk": [
          rawEv(1, "2026-03-10T09:00:00.000Z", 900, { app: "Google Chrome", title: "No AFK browser (synthetic)" }),
        ],
        "aw-watcher-web-chrome_no-afk": [
          rawEv(1, "2026-03-10T09:00:00.000Z", 900, { url: "https://never-fetched.example.test/" }),
        ],
      },
    });

    const service = createDayspliceService({
      port: 0,
      dataDir: createTempDir(),
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatch: { chunkDurationMs: 6 * 60 * 60 * 1000 },
    });
    harness.trackService(service);
    const addr = await service.start();

    const mar10 = parseTimelineResponseV1(
      await (await fetch(`${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=midnight&date=2026-03-10`)).json(),
    );
    expect(
      mar10.spans
        .filter((s) => s.kind === "active")
        .map((s) => [s.start.slice(11, 16), s.end.slice(11, 16), s.site, s.url]),
    ).toEqual([
      ["00:00", "00:10", "newer-tab.example.test", "https://newer-tab.example.test/focus"],
      ["00:10", "00:20", "older-tab.example.test", "https://older-tab.example.test/page"],
      ["05:50", "06:10", "stitched.example.test", "https://stitched.example.test/doc"],
    ]);

    const beforeNoAfk = fakeAw.requests.length;
    const noAfk = parseTimelineResponseV1(
      await (await fetch(`${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=no-afk&date=2026-03-10`)).json(),
    );
    expect(noAfk.totals.activeMs).toBe(0);
    expect(noAfk.totals.unknownMs).toBe(15 * 60_000);
    const noAfkPaths = fakeAw.requests.slice(beforeNoAfk).map((r) => decodeURIComponent(r.pathname));
    expect(noAfkPaths.some((p) => p.includes("aw-watcher-web-chrome_no-afk"))).toBe(false);
  });
});
