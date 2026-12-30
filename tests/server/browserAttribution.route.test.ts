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
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-browser-attr-test-");
const { createTempDir, createFakeAw } = harness;

afterEach(async () => {
  await harness.cleanup();
});

describe("Optional browser evidence attribution via ActivityWatch adapter and timeline routes", () => {
  it("reads only matching active foreground browser buckets on the requested device, strips queries/fragments/incognito at the edge, and attributes without double counting", async () => {
    const secretQuery = "secret_session_token_99142";
    const secretFragment = "private_anchor_section_881";
    const secretCreds = "alice:super_secret_pw";
    const incognitoUrl = "https://private-bank.example.test/balance?acct=7741#stmt";
    const incognitoTitle = "Private Bank Balance 7741 (synthetic)";

    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_dev-mac": {
          id: "aw-watcher-window_dev-mac",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "dev-mac",
        },
        "aw-watcher-afk_dev-mac": {
          id: "aw-watcher-afk_dev-mac",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "dev-mac",
        },
        // Multi-profile Chrome buckets on dev-mac
        "aw-watcher-web-chrome_dev-mac": {
          id: "aw-watcher-web-chrome_dev-mac",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "dev-mac",
        },
        "aw-watcher-web-chrome-work_dev-mac": {
          id: "aw-watcher-web-chrome-work_dev-mac",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "dev-mac",
        },
        // Non-foreground Firefox bucket on dev-mac (Firefox only appeared during AFK -> must NOT be fetched!)
        "aw-watcher-web-firefox_dev-mac": {
          id: "aw-watcher-web-firefox_dev-mac",
          type: "web.tab.current",
          client: "aw-watcher-web-firefox",
          hostname: "dev-mac",
        },
        // Another device's Chrome bucket -> must NEVER be fetched for dev-mac!
        "aw-watcher-window_other-win": {
          id: "aw-watcher-window_other-win",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "other-win",
        },
        "aw-watcher-afk_other-win": {
          id: "aw-watcher-afk_other-win",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "other-win",
        },
        "aw-watcher-web-chrome_other-win": {
          id: "aw-watcher-web-chrome_other-win",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "other-win",
        },
        "aw-watcher-web-edge_other-win": {
          id: "aw-watcher-web-edge_other-win",
          type: "web.tab.current",
          client: "aw-watcher-web-edge",
          hostname: "other-win",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_dev-mac": [
          {
            id: 1,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 600, // 09:00-09:10 Code Studio
            data: { app: "Code Studio", title: "Atlas - editor.ts (synthetic)" },
          },
          {
            id: 2,
            timestamp: "2026-03-09T09:10:00.000Z",
            duration: 2400, // 09:10-09:50 Google Chrome (40m)
            data: {
              app: "Google Chrome",
              title: "https://do-not-infer.example.test/title - Google Chrome (synthetic)",
            },
          },
          {
            id: 3,
            timestamp: "2026-03-09T09:50:00.000Z",
            duration: 600, // 09:50-10:00 Firefox during AFK
            data: { app: "Firefox", title: "Idle Firefox Tab (synthetic)" },
          },
        ],
        "aw-watcher-afk_dev-mac": [
          {
            id: 10,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 3000, // 09:00-09:50 not-afk
            data: { status: "not-afk" },
          },
          {
            id: 11,
            timestamp: "2026-03-09T09:50:00.000Z",
            duration: 600, // 09:50-10:00 afk
            data: { status: "afk" },
          },
        ],
        "aw-watcher-web-chrome_dev-mac": [
          // Background tab spanning Code Studio (09:00-09:10) and Chrome (09:10-09:30)
          {
            id: 20,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 1800,
            data: {
              url: `https://${secretCreds}@Docs.Example.TEST/spec?token=${secretQuery}#${secretFragment}`,
              title: "Spec Doc (synthetic)",
              audible: true,
              tabCount: 14,
              incognito: false,
            },
          },
          // Duplicate event with same ID returned twice
          {
            id: 20,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 1800,
            data: {
              url: `https://${secretCreds}@Docs.Example.TEST/spec?token=${secretQuery}#${secretFragment}`,
              title: "Spec Doc (synthetic)",
              incognito: false,
            },
          },
          // Incognito tab 09:30-09:40 overlapping nothing else (must strip URL & title and fall back to Google Chrome)
          {
            id: 21,
            timestamp: "2026-03-09T09:30:00.000Z",
            duration: 600,
            data: {
              url: incognitoUrl,
              title: incognitoTitle,
              incognito: true,
            },
          },
          // Missing/internal URL 09:40-09:50 -> fall back to Google Chrome
          {
            id: 22,
            timestamp: "2026-03-09T09:40:00.000Z",
            duration: 600,
            data: {
              url: "chrome://extensions/",
              incognito: false,
            },
          },
        ],
        "aw-watcher-web-chrome-work_dev-mac": [
          // Overlapping work profile tab 09:20-09:30 wins over 09:00-09:30 docs tab
          {
            id: 30,
            timestamp: "2026-03-09T09:20:00.000Z",
            duration: 600,
            data: {
              url: "https://issues.example.test/board/14?filter=open#sprint",
              title: "Issue Board (synthetic)",
              incognito: false,
            },
          },
        ],
        "aw-watcher-web-firefox_dev-mac": [
          {
            id: 40,
            timestamp: "2026-03-09T09:50:00.000Z",
            duration: 600,
            data: { url: "https://should-never-be-fetched.example.test/" },
          },
        ],
        "aw-watcher-window_other-win": [
          {
            id: 50,
            timestamp: "2026-03-09T11:00:00.000Z",
            duration: 1200,
            data: { app: "msedge.exe", title: "Release Notes - Microsoft Edge (synthetic)" },
          },
        ],
        "aw-watcher-afk_other-win": [
          {
            id: 51,
            timestamp: "2026-03-09T11:00:00.000Z",
            duration: 1200,
            data: { status: "not-afk" },
          },
        ],
        "aw-watcher-web-edge_other-win": [
          {
            id: 52,
            timestamp: "2026-03-09T11:00:00.000Z",
            duration: 1200,
            data: { url: "https://releases.example.test/v1?utm=abc#notes" },
          },
        ],
        "aw-watcher-web-chrome_other-win": [
          {
            id: 53,
            timestamp: "2026-03-09T11:00:00.000Z",
            duration: 1200,
            data: { url: "https://chrome-other-device.example.test/" },
          },
        ],
      },
    });

    const dataDir = createTempDir();
    const service = createDayspliceService({
      port: 0,
      dataDir,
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
    expect(actText).not.toContain(secretQuery);
    expect(actText).not.toContain(secretFragment);
    expect(actText).not.toContain(secretCreds);
    expect(actText).not.toContain("private-bank.example.test");
    expect(actText).not.toContain(incognitoTitle);
    expect(actText).not.toContain("tabCount");
    expect(actText).not.toContain("audible");

    const activity = parseDeviceActivityResponseV1(JSON.parse(actText));
    expect(activity.device.watchers.web).toBe("present");
    expect(activity.webEvents).toHaveLength(4);
    expect(
      activity.webEvents?.map((event) => ({
        bucketId: event.bucketId,
        site: event.site,
        url: event.url,
        incognito: event.incognito,
      })),
    ).toEqual([
      {
        bucketId: "aw-watcher-web-chrome_dev-mac",
        site: "docs.example.test",
        url: "https://docs.example.test/spec",
        incognito: false,
      },
      {
        bucketId: "aw-watcher-web-chrome-work_dev-mac",
        site: "issues.example.test",
        url: "https://issues.example.test/board/14",
        incognito: false,
      },
      {
        bucketId: "aw-watcher-web-chrome_dev-mac",
        site: null,
        url: null,
        incognito: true,
      },
      {
        bucketId: "aw-watcher-web-chrome_dev-mac",
        site: null,
        url: null,
        incognito: false,
      },
    ]);

    // Verify selective upstream requests: ONLY dev-mac Chrome profiles fetched, NOT Firefox (AFK only) and NOT other-win!
    const fetchedPaths = fakeAw.requests.map((request) => decodeURIComponent(request.pathname));
    expect(fakeAw.requests.every((request) => request.method === "GET")).toBe(true);
    expect(fetchedPaths.some((p) => p.includes("aw-watcher-web-chrome_dev-mac"))).toBe(true);
    expect(fetchedPaths.some((p) => p.includes("aw-watcher-web-chrome-work_dev-mac"))).toBe(true);
    expect(fetchedPaths.some((p) => p.includes("aw-watcher-web-firefox_dev-mac"))).toBe(false);
    expect(fetchedPaths.some((p) => p.includes("other-win"))).toBe(false);

    // 2) /api/v1/timeline and /api/v1/edits/timeline produce identical attributed spans without double counting
    const tlRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=dev-mac&date=2026-03-09`,
    );
    expect(tlRes.status).toBe(200);
    const tlText = await tlRes.text();
    expect(tlText).not.toContain(secretQuery);
    expect(tlText).not.toContain(secretFragment);
    expect(tlText).not.toContain("private-bank.example.test");
    const timeline = parseTimelineResponseV1(JSON.parse(tlText));
    expect(timeline.totals).toEqual({
      activeMs: 50 * 60_000,
      idleMs: 10 * 60_000,
      unknownMs: 0,
    });
    expect(
      timeline.spans
        .filter((span) => span.kind === "active")
        .map((span) => ({
          app: span.app,
          site: span.site,
          url: span.url,
          durationMs: span.durationMs,
        })),
    ).toEqual([
      { app: "Code Studio", site: undefined, url: undefined, durationMs: 10 * 60_000 },
      {
        app: "Google Chrome",
        site: "docs.example.test",
        url: "https://docs.example.test/spec",
        durationMs: 10 * 60_000,
      },
      {
        app: "Google Chrome",
        site: "issues.example.test",
        url: "https://issues.example.test/board/14",
        durationMs: 10 * 60_000,
      },
      { app: "Google Chrome", site: undefined, url: undefined, durationMs: 20 * 60_000 },
    ]);

    const summary = summarizeObservedApps(timeline.spans);
    expect(summary.reduce((sum, item) => sum + item.durationMs, 0)).toBe(timeline.totals.activeMs);
    expect(summary.map((item) => [item.app, item.kind, item.durationMs])).toEqual([
      ["Google Chrome", "app", 20 * 60_000],
      ["Code Studio", "app", 10 * 60_000],
      ["docs.example.test", "site", 10 * 60_000],
      ["issues.example.test", "site", 10 * 60_000],
    ]);

    const editedRes = await fetch(
      `${addr.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=dev-mac&date=2026-03-09`,
    );
    expect(editedRes.status).toBe(200);
    const edited = parseEditedTimelineResponseV1(await editedRes.json());
    expect(edited.observed.spans).toEqual(timeline.spans);
    expect(edited.edited.totals.activeMs).toBe(timeline.totals.activeMs);

    // 3) Cross-OS Windows process mapping (msedge.exe -> aw-watcher-web-edge_other-win, skipping chrome bucket)
    const beforeWinCount = fakeAw.requests.length;
    const winRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=other-win&date=2026-03-09`,
    );
    expect(winRes.status).toBe(200);
    const winTimeline = parseTimelineResponseV1(await winRes.json());
    const winActive = winTimeline.spans.filter((span) => span.kind === "active");
    expect(winActive).toHaveLength(1);
    expect(winActive[0]?.app).toBe("msedge.exe");
    expect(winActive[0]?.site).toBe("releases.example.test");
    expect(winActive[0]?.url).toBe("https://releases.example.test/v1");
    const winPaths = fakeAw.requests
      .slice(beforeWinCount)
      .map((request) => decodeURIComponent(request.pathname));
    expect(winPaths.some((p) => p.includes("aw-watcher-web-edge_other-win"))).toBe(true);
    expect(winPaths.some((p) => p.includes("aw-watcher-web-chrome_other-win"))).toBe(false);
  });

  it("handles missing web watchers cleanly and preserves confirmed active time when a web bucket is truncated", async () => {
    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_host": {
          id: "aw-watcher-window_host",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "host",
        },
        "aw-watcher-afk_host": {
          id: "aw-watcher-afk_host",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "host",
        },
        "aw-watcher-web-chrome_host": {
          id: "aw-watcher-web-chrome_host",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "host",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_host": [
          {
            id: 1,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 1800,
            data: { app: "Google Chrome", title: "Dense tabs (synthetic)" },
          },
        ],
        "aw-watcher-afk_host": [
          {
            id: 2,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
        ],
        "aw-watcher-web-chrome_host": [
          {
            id: 10,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 300,
            data: { url: "https://a.example.test/1" },
          },
          {
            id: 11,
            timestamp: "2026-03-09T09:05:00.000Z",
            duration: 300,
            data: { url: "https://b.example.test/2" },
          },
        ],
      },
    });

    const dataDir = createTempDir();
    const service = createDayspliceService({
      port: 0,
      dataDir,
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

    // Saturated web bucket records webIncompleteRanges WITHOUT altering v1 incompleteRanges/truncated or active totals
    const truncatedRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-03-09`,
    );
    expect(truncatedRes.status).toBe(200);
    const truncatedTimeline = parseTimelineResponseV1(await truncatedRes.json());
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
    expect(truncatedTimeline.totals).toEqual({
      activeMs: 30 * 60_000,
      idleMs: 0,
      unknownMs: 0,
    });

    // Optional web bucket returning HTTP 500 or malformed schema preserves usable window + AFK timeline with fallback
    fakeAw.behavior.bucketStatusOverrides = { "aw-watcher-web-chrome_host": 500 };
    const failed500Res = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-03-09`,
    );
    expect(failed500Res.status).toBe(200);
    const failed500Timeline = parseTimelineResponseV1(await failed500Res.json());
    expect(failed500Timeline.truncated).toBe(false);
    expect(failed500Timeline.totals.activeMs).toBe(30 * 60_000);
    expect(failed500Timeline.webIncompleteRanges).toEqual([
      {
        bucketId: "aw-watcher-web-chrome_host",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-10T00:00:00.000Z",
        reason: "read-failed",
      },
    ]);
    expect(failed500Timeline.spans[0]?.kind === "active" ? failed500Timeline.spans[0].site : null).toBeUndefined();

    fakeAw.behavior.bucketStatusOverrides = undefined;
    fakeAw.behavior.invalidSchemaBuckets = { "aw-watcher-web-chrome_host": true };
    const badSchemaRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-03-09`,
    );
    expect(badSchemaRes.status).toBe(200);
    const badSchemaTimeline = parseTimelineResponseV1(await badSchemaRes.json());
    expect(badSchemaTimeline.totals.activeMs).toBe(30 * 60_000);
    expect(badSchemaTimeline.webIncompleteRanges?.[0]?.reason).toBe("read-failed");
    fakeAw.behavior.invalidSchemaBuckets = undefined;

    // Removing the optional web bucket falls back cleanly to Google Chrome with zero errors
    delete fakeAw.behavior.buckets?.["aw-watcher-web-chrome_host"];
    const fallbackRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-03-09`,
    );
    expect(fallbackRes.status).toBe(200);
    const fallbackTimeline = parseTimelineResponseV1(await fallbackRes.json());
    expect(fallbackTimeline.truncated).toBe(false);
    expect(fallbackTimeline.webIncompleteRanges).toBeUndefined();
    expect(fallbackTimeline.device.watchers.web).toBe("missing");
    expect(fallbackTimeline.spans).toHaveLength(1);
    expect(fallbackTimeline.spans[0]?.kind).toBe("active");
    if (fallbackTimeline.spans[0]?.kind === "active") {
      expect(fallbackTimeline.spans[0].app).toBe("Google Chrome");
      expect(fallbackTimeline.spans[0].site).toBeUndefined();
      expect(fallbackTimeline.spans[0].durationMs).toBe(30 * 60_000);
    }
  });

  it("expands midnight-spanning web tabs for exact overlap priority, stitches id-less web events across chunks, and skips web reads when AFK watcher is missing", async () => {
    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_midnight": {
          id: "aw-watcher-window_midnight",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "midnight",
        },
        "aw-watcher-afk_midnight": {
          id: "aw-watcher-afk_midnight",
          type: "afkstatus",
          client: "aw-watcher-afk",
          hostname: "midnight",
        },
        "aw-watcher-web-chrome_midnight": {
          id: "aw-watcher-web-chrome_midnight",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "midnight",
        },
        // Device with window + web watcher but NO afk watcher
        "aw-watcher-window_no-afk": {
          id: "aw-watcher-window_no-afk",
          type: "currentwindow",
          client: "aw-watcher-window",
          hostname: "no-afk",
        },
        "aw-watcher-web-chrome_no-afk": {
          id: "aw-watcher-web-chrome_no-afk",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "no-afk",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_midnight": [
          {
            id: 1,
            timestamp: "2026-03-09T23:50:00.000Z",
            duration: 1800, // 23:50..00:20
            data: { app: "Google Chrome", title: "Midnight reading (synthetic)" },
          },
          {
            id: 2,
            timestamp: "2026-03-10T05:50:00.000Z",
            duration: 1200, // 05:50..06:10 crossing 06:00 chunk boundary
            data: { app: "Google Chrome", title: "Chunk crossing (synthetic)" },
          },
        ],
        "aw-watcher-afk_midnight": [
          {
            id: 10,
            timestamp: "2026-03-09T23:50:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
          {
            id: 11,
            timestamp: "2026-03-10T05:50:00.000Z",
            duration: 1200,
            data: { status: "not-afk" },
          },
        ],
        "aw-watcher-web-chrome_midnight": [
          // Older tab opened at 23:45 -> ends 00:20 (higher lexicographical ID so only true originalStart lets newer win!)
          {
            id: 99,
            timestamp: "2026-03-09T23:45:00.000Z",
            duration: 2100,
            data: { url: "https://older-tab.example.test/page" },
          },
          // Newer tab opened at 23:55 -> ends 00:10 (must win 00:00..00:10 on Mar 10 after left-boundary expansion!)
          {
            id: 2,
            timestamp: "2026-03-09T23:55:00.000Z",
            duration: 900,
            data: { url: "https://newer-tab.example.test/focus" },
          },
          // ID-less web event spanning the internal 06:00 chunk boundary with different queries stripped before stitch
          {
            id: null,
            timestamp: "2026-03-10T05:50:00.000Z",
            duration: 1200,
            data: { url: "https://stitched.example.test/doc?chunk=1#top" },
          },
        ],
        "aw-watcher-window_no-afk": [
          {
            id: 1,
            timestamp: "2026-03-10T09:00:00.000Z",
            duration: 900,
            data: { app: "Google Chrome", title: "No AFK browser (synthetic)" },
          },
        ],
        "aw-watcher-web-chrome_no-afk": [
          {
            id: 1,
            timestamp: "2026-03-10T09:00:00.000Z",
            duration: 900,
            data: { url: "https://never-fetched.example.test/" },
          },
        ],
      },
    });

    const dataDir = createTempDir();
    const service = createDayspliceService({
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      activityWatch: {
        chunkDurationMs: 6 * 60 * 60 * 1000,
      },
    });
    harness.trackService(service);
    const addr = await service.start();

    const mar10Res = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=midnight&date=2026-03-10`,
    );
    expect(mar10Res.status).toBe(200);
    const mar10 = parseTimelineResponseV1(await mar10Res.json());
    const activeSpans = mar10.spans.filter((s) => s.kind === "active");
    expect(
      activeSpans.map((s) => ({
        start: s.start.slice(11, 16),
        end: s.end.slice(11, 16),
        site: s.site,
        url: s.url,
      })),
    ).toEqual([
      // Left-boundary expansion restored true originalStart (23:55 > 23:45) so newer-tab wins 00:00..00:10!
      {
        start: "00:00",
        end: "00:10",
        site: "newer-tab.example.test",
        url: "https://newer-tab.example.test/focus",
      },
      {
        start: "00:10",
        end: "00:20",
        site: "older-tab.example.test",
        url: "https://older-tab.example.test/page",
      },
      // ID-less web event stitched cleanly across 06:00 chunk boundary
      {
        start: "05:50",
        end: "06:10",
        site: "stitched.example.test",
        url: "https://stitched.example.test/doc",
      },
    ]);

    // Missing AFK watcher -> ZERO web bucket HTTP requests and ZERO web attribution on unknown spans
    const beforeNoAfk = fakeAw.requests.length;
    const noAfkRes = await fetch(
      `${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=no-afk&date=2026-03-10`,
    );
    expect(noAfkRes.status).toBe(200);
    const noAfk = parseTimelineResponseV1(await noAfkRes.json());
    expect(noAfk.totals.activeMs).toBe(0);
    expect(noAfk.totals.unknownMs).toBe(15 * 60_000);
    const noAfkPaths = fakeAw.requests
      .slice(beforeNoAfk)
      .map((req) => decodeURIComponent(req.pathname));
    expect(noAfkPaths.some((p) => p.includes("aw-watcher-web-chrome_no-afk"))).toBe(false);
  });
});
