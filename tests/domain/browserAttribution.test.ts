import { describe, expect, it } from "vitest";
import {
  detectBrowserFamilyFromApp,
  detectBrowserFamilyFromBucket,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  sanitizeWebUrl,
  sliceWeeklyEditedTimeline,
  summarizeObservedApps,
  type ObservedIdleEventInput,
  type ObservedWebEventInput,
  type ObservedWindowEventInput,
} from "../../src/domain/index.ts";

function makeWin(
  eventId: string,
  app: string,
  title: string,
  start: string,
  end: string,
  deviceId = "host-a",
): ObservedWindowEventInput {
  return { eventId, bucketId: `aw-watcher-window_${deviceId}`, deviceId, app, title, start, end };
}

function makeIdle(
  eventId: string,
  status: "afk" | "not-afk",
  start: string,
  end: string,
  deviceId = "host-a",
): ObservedIdleEventInput {
  return { eventId, bucketId: `aw-watcher-afk_${deviceId}`, deviceId, status, start, end };
}

function makeWeb(
  eventId: string,
  bucketId: string,
  url: string,
  start: string,
  end: string,
  options?: { readonly deviceId?: string; readonly incognito?: boolean },
): ObservedWebEventInput {
  return {
    eventId,
    bucketId,
    deviceId: options?.deviceId ?? "host-a",
    url,
    start,
    end,
    ...(options?.incognito !== undefined ? { incognito: options.incognito } : {}),
  };
}

describe("browser process, multi-profile bucket mapping, and URL minimization", () => {
  it("maps foreground browser process names across macOS, Windows, and Linux and ignores non-browsers", () => {
    const expectedMatches: readonly (readonly [string, string | null])[] = [
      // macOS
      ["Google Chrome", "chrome"],
      ["Google Chrome Canary", "chrome"],
      ["Safari", "safari"],
      ["Safari Technology Preview", "safari"],
      ["Firefox Developer Edition", "firefox"],
      ["Brave Browser", "brave"],
      ["Microsoft Edge", "edge"],
      ["Arc", "arc"],
      ["Zen Browser", "zen"],
      ["Orion", "orion"],
      // Windows executables & paths
      ["chrome.exe", "chrome"],
      ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "edge"],
      ["firefox.exe", "firefox"],
      ["brave.exe", "brave"],
      ["vivaldi.exe", "vivaldi"],
      ["opera.exe", "opera"],
      // Linux binaries, WM_CLASS, Flatpak/bundle IDs
      ["google-chrome-stable", "chrome"],
      ["chromium-browser", "chromium"],
      ["firefox-esr", "firefox"],
      ["org.mozilla.firefox", "firefox"],
      ["com.brave.Browser", "brave"],
      ["microsoft-edge-stable", "edge"],
      ["com.google.Chrome", "chrome"],
      ["/usr/bin/google-chrome", "chrome"],
      ["Web Browser", "generic"],
      // Delimited variants
      ["google-chrome-work", "chrome"],
      ["firefox-nightly-dev", "firefox"],
      ["brave-beta", "brave"],
      ["opera-gx", "opera"],
      // Non-browsers (including apps whose names begin with a browser prefix)
      ["Code Studio", null],
      ["Terminal", null],
      ["Calendar", null],
      ["Operations Console", null],
      ["operations-console", null],
      ["Operator", null],
      ["Bravely", null],
      ["EdgeCase", null],
      ["   ", null],
    ];
    for (const [appName, expected] of expectedMatches) {
      expect(detectBrowserFamilyFromApp(appName)).toBe(expected);
    }
  });

  it("maps standard and multi-profile web.tab.current buckets without hostname or profile false positives", () => {
    const cases: readonly (readonly [string, string | undefined, string | undefined, string])[] = [
      ["aw-watcher-web-chrome_workstation-alpha", "aw-watcher-web-chrome", "workstation-alpha", "chrome"],
      ["aw-watcher-web-chrome-work_workstation-alpha", "aw-watcher-web", "workstation-alpha", "chrome"],
      ["aw-watcher-web-firefox_profile2_arc-laptop", "aw-watcher-web", "arc-laptop", "firefox"],
      ["aw-watcher-web-firefox_chrome-work_device-a", undefined, "device-a", "firefox"],
      ["aw-watcher-web-chrome_firefox-profile_device-a", undefined, "device-a", "chrome"],
      ["aw-watcher-web_arc-laptop", "aw-watcher-web", "arc-laptop", "generic"],
      ["custom-bucket_myhost", "aw-watcher-web-brave", "myhost", "brave"],
      ["aw-watcher-web_edge_workstation", undefined, undefined, "edge"],
    ];
    for (const [bucketId, client, hostname, expected] of cases) {
      expect(detectBrowserFamilyFromBucket(bucketId, client, hostname)).toBe(expected);
    }
  });

  it("sanitizes http(s) URLs by stripping credentials, queries, and fragments and rejects private, non-web, or invalid IPv6 URLs", () => {
    const validCases: readonly (readonly [string, string, string])[] = [
      [
        "https://alice:s3cr3t@Docs.Example.TEST:443/guide/intro?token=abc&tab=2#sec",
        "docs.example.test",
        "https://docs.example.test/guide/intro",
      ],
      [
        "http://localhost:8080/app?session=xyz#top",
        "localhost:8080",
        "http://localhost:8080/app",
      ],
      ["http://Example.Test:80?only=query", "example.test", "http://example.test/"],
      [
        "https://[::1]:3000/status?debug=1#hash",
        "[::1]:3000",
        "https://[::1]:3000/status",
      ],
      [
        "https://[2001:db8::1]/ipv6?x=1",
        "[2001:db8::1]",
        "https://[2001:db8::1]/ipv6",
      ],
      [
        "http://[::ffff:127.0.0.1]:8080/mapped",
        "[::ffff:127.0.0.1]:8080",
        "http://[::ffff:127.0.0.1]:8080/mapped",
      ],
    ];
    for (const [rawUrl, site, url] of validCases) {
      expect(sanitizeWebUrl(rawUrl)).toEqual({ site, url });
    }

    expect(
      sanitizeWebUrl("https://private.example.test/account?id=42", { incognito: true }),
    ).toBeNull();

    for (const rejected of [
      null,
      undefined,
      "",
      "   ",
      "about:blank",
      "chrome://settings/passwords",
      "edge://newtab",
      "brave://rewards",
      "file:///Users/demo/private-notes.pdf",
      "chrome-extension://abcdef123456/popup.html",
      "moz-extension://1234-5678/sidebar.html",
      "javascript:alert(1)",
      "data:text/html,<h1>x</h1>",
      "view-source:https://example.test/",
      "https://example.test/has space",
      "https://example.test/has\nnewline",
      "https://[:::]",
      "https://[1::2::3]/",
      "https://[1:2:3:4:5:6:7]/",
      "https://[1:2:3:4:5:6:7:8:9]/",
      "https://[12345::1]/",
      "https://[::ffff:999.0.0.1]/",
      "https://[2001:db8:1:2:3:4:5::6]/",
      "https:///missing-host",
      "not-a-url",
    ]) {
      expect(sanitizeWebUrl(rejected)).toBeNull();
    }

    const longPath = `/${"a".repeat(490)}${"😀".repeat(20)}`;
    const truncated = sanitizeWebUrl(`https://docs.example.test${longPath}?secret=1#frag`);
    expect(truncated?.site).toBe("docs.example.test");
    expect(truncated?.url.length).toBeLessThanOrEqual(512);
    expect(truncated?.url).not.toContain("?");
    expect(truncated?.url).not.toContain("#");
    const lastCode = truncated?.url.charCodeAt(truncated.url.length - 1) ?? 0;
    expect(lastCode < 0xd800 || lastCode > 0xdbff).toBe(true);
  });
});

describe("browser-to-website attribution in observed, edited, and weekly timelines", () => {
  it("intersects matching foreground browser and device only, resolves overlaps and duplicates without double counting, and ignores background/idle/unknown", () => {
    const dayQuery = {
      kind: "local-day" as const,
      deviceId: "host-a",
      reportingTimeZone: "UTC",
      localDate: "2026-03-09",
    };
    const windowEvents = [
      makeWin("w-code", "Code Studio", "src/index.ts (synthetic)", "2026-03-09T09:00:00.000Z", "2026-03-09T09:10:00.000Z"),
      makeWin("w-chrome", "Google Chrome", "Docs & Code Review (synthetic)", "2026-03-09T09:10:00.000Z", "2026-03-09T09:40:00.000Z"),
      makeWin("w-firefox", "Firefox", "https://never-infer.example.test/from-title (synthetic)", "2026-03-09T09:40:00.000Z", "2026-03-09T09:50:00.000Z"),
      makeWin("w-chrome-idle", "Google Chrome", "Idle tab (synthetic)", "2026-03-09T09:50:00.000Z", "2026-03-09T10:00:00.000Z"),
      makeWin("w-chrome-unknown", "Google Chrome", "Unconfirmed tab (synthetic)", "2026-03-09T10:00:00.000Z", "2026-03-09T10:10:00.000Z"),
    ];
    const idleEvents = [
      makeIdle("a-active", "not-afk", "2026-03-09T09:00:00.000Z", "2026-03-09T09:50:00.000Z"),
      makeIdle("a-idle", "afk", "2026-03-09T09:50:00.000Z", "2026-03-09T10:00:00.000Z"),
    ];

    const chromeBucket = "aw-watcher-web-chrome_host-a";
    const workBucket = "aw-watcher-web-chrome-work_host-a";

    const withoutWeb = reconstructObservedTimeline({ query: dayQuery, windowEvents, idleEvents });
    const withWeb = reconstructObservedTimeline({
      query: dayQuery,
      windowEvents,
      idleEvents,
      webEvents: [
        makeWeb("web-1", chromeBucket, "https://docs.example.test/page-a?token=secret#top", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z"),
        makeWeb("web-1-dup", workBucket, "https://docs.example.test/page-a?other=1#dup", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z"),
        makeWeb("web-2", workBucket, "https://code.example.test/pr/42?diff=1#files", "2026-03-09T09:15:00.000Z", "2026-03-09T09:25:00.000Z"),
        makeWeb("web-3", workBucket, "https://code.example.test/pr/43#summary", "2026-03-09T09:25:00.000Z", "2026-03-09T09:30:00.000Z"),
        makeWeb("web-stale", chromeBucket, "https://stale.example.test/should-not-win", "2026-03-09T08:55:00.000Z", "2026-03-09T09:35:00.000Z"),
        makeWeb("web-incognito", chromeBucket, "https://private.example.test/secret?acct=99", "2026-03-09T09:30:00.000Z", "2026-03-09T09:35:00.000Z", { incognito: true }),
        makeWeb("web-internal", chromeBucket, "chrome://settings/privacy", "2026-03-09T09:35:00.000Z", "2026-03-09T09:40:00.000Z"),
        makeWeb("web-chrome-bg", chromeBucket, "https://wrong-browser.example.test/", "2026-03-09T09:40:00.000Z", "2026-03-09T09:50:00.000Z"),
        makeWeb("web-other-device", "aw-watcher-web-firefox_host-b", "https://other-device.example.test/", "2026-03-09T09:40:00.000Z", "2026-03-09T09:50:00.000Z", { deviceId: "host-b" }),
        makeWeb("web-idle-unknown", chromeBucket, "https://idle-or-unknown.example.test/", "2026-03-09T09:50:00.000Z", "2026-03-09T10:10:00.000Z"),
      ],
    });

    expect(withWeb.totals).toEqual(withoutWeb.totals);
    expect(withWeb.totals).toEqual({ activeMs: 50 * 60_000, idleMs: 10 * 60_000, unknownMs: 10 * 60_000 });

    const activeSpans = withWeb.spans.filter((span) => span.kind === "active");
    expect(
      activeSpans.map((span) => [
        span.start.slice(11, 16),
        span.end.slice(11, 16),
        span.app,
        span.site,
        span.url,
        span.sources.map((s) => s.url),
      ]),
    ).toEqual([
      ["09:00", "09:10", "Code Studio", undefined, undefined, [undefined]],
      ["09:10", "09:15", "Google Chrome", "docs.example.test", "https://docs.example.test/page-a", ["https://docs.example.test/page-a"]],
      ["09:15", "09:30", "Google Chrome", "code.example.test", undefined, ["https://code.example.test/pr/42", "https://code.example.test/pr/43"]],
      ["09:30", "09:35", "Google Chrome", undefined, undefined, [undefined]],
      ["09:35", "09:40", "Google Chrome", undefined, undefined, [undefined]],
      ["09:40", "09:50", "Firefox", undefined, undefined, [undefined]],
    ]);

    const unknownSpan = withWeb.spans.find((span) => span.kind === "unknown");
    expect(unknownSpan?.kind).toBe("unknown");
    if (unknownSpan?.kind === "unknown") {
      expect(unknownSpan.sources.every((s) => s.site === undefined && s.url === undefined)).toBe(true);
    }

    const summaries = summarizeObservedApps(withWeb.spans);
    expect(summaries).toEqual([
      { app: "code.example.test", kind: "site", durationMs: 15 * 60_000, percent: 30, spanCount: 1 },
      { app: "Code Studio", kind: "app", durationMs: 10 * 60_000, percent: 20, spanCount: 1 },
      { app: "Firefox", kind: "app", durationMs: 10 * 60_000, percent: 20, spanCount: 1 },
      { app: "Google Chrome", kind: "app", durationMs: 10 * 60_000, percent: 20, spanCount: 2 },
      { app: "docs.example.test", kind: "site", durationMs: 5 * 60_000, percent: 10, spanCount: 1 },
    ]);
    expect(summaries.reduce((acc, row) => acc + row.durationMs, 0)).toBe(withWeb.totals.activeMs);

    const edited = reconstructEditedTimeline({
      deviceId: "host-a",
      observed: withWeb,
      entries: [],
      hiddenSpans: [],
    });
    expect(edited.totals.activeMs).toBe(withWeb.totals.activeMs);
    for (const timeline of [withWeb, edited]) {
      expect(timeline.spans.filter((s) => s.kind === "active" && s.privateBrowsing)
        .map((s) => [s.start, s.end])).toEqual([["2026-03-09T09:30:00.000Z", "2026-03-09T09:35:00.000Z"]]);
    }
    expect(
      edited.spans
        .filter((s) => s.kind === "active")
        .map((s) => [s.app, s.site, s.durationMs]),
    ).toEqual([
      ["Code Studio", undefined, 10 * 60_000],
      ["Google Chrome", "docs.example.test", 5 * 60_000],
      ["Google Chrome", "code.example.test", 15 * 60_000],
      ["Google Chrome", undefined, 5 * 60_000],
      ["Google Chrome", undefined, 5 * 60_000],
      ["Firefox", undefined, 10 * 60_000],
    ]);

    const week = sliceWeeklyEditedTimeline({
      anchorDate: "2026-03-09",
      reportingTimeZone: "UTC",
      observedSpans: withWeb.spans,
      editedSpans: edited.spans,
    });
    expect(week.weeklyObservedTotals.activeMs).toBe(50 * 60_000);
    const monActive = week.days[0]?.observedSpans.filter((s) => s.span.kind === "active") ?? [];
    expect(monActive.map((s) => (s.span.kind === "active" ? s.span.site : null))).toEqual([
      undefined,
      "docs.example.test",
      "code.example.test",
      undefined,
      undefined,
      undefined,
    ]);
  });

  it("handles edited manual splits, field overrides, and overnight multi-URL site slicing cleanly", () => {
    const observed = reconstructObservedTimeline({
      query: {
        kind: "half-open-range",
        deviceId: "host-a",
        reportingTimeZone: "UTC",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-11T00:00:00.000Z",
      },
      windowEvents: [
        makeWin("w-overnight", "Google Chrome", "Late reading (synthetic)", "2026-03-09T23:40:00.000Z", "2026-03-10T00:20:00.000Z"),
      ],
      idleEvents: [
        makeIdle("a-overnight", "not-afk", "2026-03-09T23:40:00.000Z", "2026-03-10T00:20:00.000Z"),
      ],
      webEvents: [
        makeWeb("web-day1", "aw-watcher-web-chrome_host-a", "https://docs.example.test/chapter-1?ref=a", "2026-03-09T23:40:00.000Z", "2026-03-10T00:00:00.000Z"),
        makeWeb("web-day2", "aw-watcher-web-chrome_host-a", "https://docs.example.test/chapter-2?ref=b", "2026-03-10T00:00:00.000Z", "2026-03-10T00:20:00.000Z"),
      ],
    });

    expect(observed.spans).toHaveLength(1);
    const fullSpan = observed.spans[0];
    expect(fullSpan?.kind).toBe("active");
    if (fullSpan?.kind === "active") {
      expect(fullSpan.site).toBe("docs.example.test");
      expect(fullSpan.url).toBeUndefined();
      expect(fullSpan.sources.map((s) => s.url)).toEqual([
        "https://docs.example.test/chapter-1",
        "https://docs.example.test/chapter-2",
      ]);
    }

    const edited = reconstructEditedTimeline({
      deviceId: "host-a",
      observed,
      entries: [
        {
          id: "entry-split",
          deviceId: "host-a",
          kind: "manual",
          label: "Standup Prep",
          note: "",
          start: "2026-03-09T23:50:00.000Z",
          end: "2026-03-10T00:10:00.000Z",
          hiddenSpanId: null,
          projectId: null,
          categoryId: null,
          sourceAnchors: [],
          createdAt: "2026-03-10T01:00:00.000Z",
          updatedAt: "2026-03-10T01:00:00.000Z",
        },
      ],
      hiddenSpans: [],
      fieldOverrides: [
        {
          id: "ovr-1",
          deviceId: "host-a",
          start: "2026-03-09T23:40:00.000Z",
          end: "2026-03-09T23:50:00.000Z",
          projectOverridden: true,
          projectId: "proj-atlas",
          categoryOverridden: true,
          categoryId: "cat-research",
          sourceAnchors: [],
          createdAt: "2026-03-10T01:05:00.000Z",
          updatedAt: "2026-03-10T01:05:00.000Z",
        },
      ],
    });

    const editedActive = edited.spans.filter((s) => s.kind === "active");
    expect(editedActive).toHaveLength(2);
    expect(editedActive[0]?.url).toBe("https://docs.example.test/chapter-1");
    expect(editedActive[0]?.projectId).toBe("proj-atlas");
    expect(editedActive[0]?.categoryId).toBe("cat-research");
    expect(editedActive[1]?.url).toBe("https://docs.example.test/chapter-2");
    expect(edited.totals.activeMs).toBe(40 * 60_000);
    expect(edited.totals.observedActiveMs).toBe(20 * 60_000);
    expect(edited.totals.manualEntryMs).toBe(20 * 60_000);

    const week = sliceWeeklyEditedTimeline({
      anchorDate: "2026-03-09",
      reportingTimeZone: "UTC",
      observedSpans: observed.spans,
      editedSpans: edited.spans,
    });
    const monObs = week.days[0]?.observedSpans[0]?.span;
    const tueObs = week.days[1]?.observedSpans[0]?.span;
    expect(monObs?.kind === "active" ? monObs.url : null).toBe("https://docs.example.test/chapter-1");
    expect(tueObs?.kind === "active" ? tueObs.url : null).toBe("https://docs.example.test/chapter-2");
  });
});
