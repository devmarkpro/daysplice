import { describe, expect, it } from "vitest";
import {
  detectBrowserFamilyFromApp,
  detectBrowserFamilyFromBucket,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
  sanitizeWebUrl,
  sliceWeeklyEditedTimeline,
  summarizeObservedApps,
} from "../../src/domain/index.ts";

describe("browser process, multi-profile bucket mapping, and URL minimization", () => {
  it("maps foreground browser process names across macOS, Windows, and Linux and ignores non-browsers", () => {
    // macOS
    expect(detectBrowserFamilyFromApp("Google Chrome")).toBe("chrome");
    expect(detectBrowserFamilyFromApp("Google Chrome Canary")).toBe("chrome");
    expect(detectBrowserFamilyFromApp("Safari")).toBe("safari");
    expect(detectBrowserFamilyFromApp("Safari Technology Preview")).toBe("safari");
    expect(detectBrowserFamilyFromApp("Firefox Developer Edition")).toBe("firefox");
    expect(detectBrowserFamilyFromApp("Brave Browser")).toBe("brave");
    expect(detectBrowserFamilyFromApp("Microsoft Edge")).toBe("edge");
    expect(detectBrowserFamilyFromApp("Arc")).toBe("arc");
    expect(detectBrowserFamilyFromApp("Zen Browser")).toBe("zen");
    expect(detectBrowserFamilyFromApp("Orion")).toBe("orion");
    // Windows executables & paths
    expect(detectBrowserFamilyFromApp("chrome.exe")).toBe("chrome");
    expect(
      detectBrowserFamilyFromApp("C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"),
    ).toBe("edge");
    expect(detectBrowserFamilyFromApp("firefox.exe")).toBe("firefox");
    expect(detectBrowserFamilyFromApp("brave.exe")).toBe("brave");
    expect(detectBrowserFamilyFromApp("vivaldi.exe")).toBe("vivaldi");
    expect(detectBrowserFamilyFromApp("opera.exe")).toBe("opera");
    // Linux binaries, WM_CLASS, Flatpak/bundle IDs
    expect(detectBrowserFamilyFromApp("google-chrome-stable")).toBe("chrome");
    expect(detectBrowserFamilyFromApp("chromium-browser")).toBe("chromium");
    expect(detectBrowserFamilyFromApp("firefox-esr")).toBe("firefox");
    expect(detectBrowserFamilyFromApp("org.mozilla.firefox")).toBe("firefox");
    expect(detectBrowserFamilyFromApp("com.brave.Browser")).toBe("brave");
    expect(detectBrowserFamilyFromApp("microsoft-edge-stable")).toBe("edge");
    expect(detectBrowserFamilyFromApp("com.google.Chrome")).toBe("chrome");
    expect(detectBrowserFamilyFromApp("/usr/bin/google-chrome")).toBe("chrome");
    expect(detectBrowserFamilyFromApp("Web Browser")).toBe("generic");
    // Delimited browser channel/profile variants match, while unrelated apps sharing a prefix do not
    expect(detectBrowserFamilyFromApp("google-chrome-work")).toBe("chrome");
    expect(detectBrowserFamilyFromApp("firefox-nightly-dev")).toBe("firefox");
    expect(detectBrowserFamilyFromApp("brave-beta")).toBe("brave");
    expect(detectBrowserFamilyFromApp("opera-gx")).toBe("opera");
    // Non-browsers (including apps whose names begin with a browser prefix)
    expect(detectBrowserFamilyFromApp("Code Studio")).toBeNull();
    expect(detectBrowserFamilyFromApp("Terminal")).toBeNull();
    expect(detectBrowserFamilyFromApp("Calendar")).toBeNull();
    expect(detectBrowserFamilyFromApp("Operations Console")).toBeNull();
    expect(detectBrowserFamilyFromApp("operations-console")).toBeNull();
    expect(detectBrowserFamilyFromApp("Operator")).toBeNull();
    expect(detectBrowserFamilyFromApp("Bravely")).toBeNull();
    expect(detectBrowserFamilyFromApp("EdgeCase")).toBeNull();
    expect(detectBrowserFamilyFromApp("   ")).toBeNull();
  });

  it("maps standard and multi-profile web.tab.current buckets without hostname or profile false positives", () => {
    expect(
      detectBrowserFamilyFromBucket(
        "aw-watcher-web-chrome_workstation-alpha",
        "aw-watcher-web-chrome",
        "workstation-alpha",
      ),
    ).toBe("chrome");
    expect(
      detectBrowserFamilyFromBucket(
        "aw-watcher-web-chrome-work_workstation-alpha",
        "aw-watcher-web",
        "workstation-alpha",
      ),
    ).toBe("chrome");
    expect(
      detectBrowserFamilyFromBucket(
        "aw-watcher-web-firefox_profile2_arc-laptop",
        "aw-watcher-web",
        "arc-laptop",
      ),
    ).toBe("firefox");
    // Watcher prefix browser takes precedence over profile names containing another browser token
    expect(
      detectBrowserFamilyFromBucket(
        "aw-watcher-web-firefox_chrome-work_device-a",
        undefined,
        "device-a",
      ),
    ).toBe("firefox");
    expect(
      detectBrowserFamilyFromBucket(
        "aw-watcher-web-chrome_firefox-profile_device-a",
        undefined,
        "device-a",
      ),
    ).toBe("chrome");
    // Hostname containing a browser token must never misclassify a generic bucket
    expect(
      detectBrowserFamilyFromBucket("aw-watcher-web_arc-laptop", "aw-watcher-web", "arc-laptop"),
    ).toBe("generic");
    expect(
      detectBrowserFamilyFromBucket("custom-bucket_myhost", "aw-watcher-web-brave", "myhost"),
    ).toBe("brave");
    expect(detectBrowserFamilyFromBucket("aw-watcher-web_edge_workstation")).toBe("edge");
  });

  it("sanitizes http(s) URLs by stripping credentials, queries, and fragments and rejects private, non-web, or invalid IPv6 URLs", () => {
    expect(
      sanitizeWebUrl("https://alice:s3cr3t@Docs.Example.TEST:443/guide/intro?token=abc&tab=2#sec"),
    ).toEqual({
      site: "docs.example.test",
      url: "https://docs.example.test/guide/intro",
    });

    expect(sanitizeWebUrl("http://localhost:8080/app?session=xyz#top")).toEqual({
      site: "localhost:8080",
      url: "http://localhost:8080/app",
    });

    expect(sanitizeWebUrl("http://Example.Test:80?only=query")).toEqual({
      site: "example.test",
      url: "http://example.test/",
    });

    expect(sanitizeWebUrl("https://[::1]:3000/status?debug=1#hash")).toEqual({
      site: "[::1]:3000",
      url: "https://[::1]:3000/status",
    });
    expect(sanitizeWebUrl("https://[2001:db8::1]/ipv6?x=1")).toEqual({
      site: "[2001:db8::1]",
      url: "https://[2001:db8::1]/ipv6",
    });
    expect(sanitizeWebUrl("http://[::ffff:127.0.0.1]:8080/mapped")).toEqual({
      site: "[::ffff:127.0.0.1]:8080",
      url: "http://[::ffff:127.0.0.1]:8080/mapped",
    });

    // Private/incognito sessions always return null
    expect(
      sanitizeWebUrl("https://private.example.test/account?id=42", { incognito: true }),
    ).toBeNull();

    // Non-web, empty, malformed, control-char, and invalid RFC 4291 IPv6 URLs return null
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

    // Long paths truncate safely at <= 512 chars without splitting surrogate pairs
    const longPath = `/${"a".repeat(490)}${"😀".repeat(20)}`;
    const truncated = sanitizeWebUrl(`https://docs.example.test${longPath}?secret=1#frag`);
    expect(truncated).not.toBeNull();
    expect(truncated?.site).toBe("docs.example.test");
    expect(truncated?.url.length).toBeLessThanOrEqual(512);
    expect(truncated?.url).not.toContain("?");
    expect(truncated?.url).not.toContain("#");
    // Ensure trailing code unit is not an unpaired high surrogate
    const lastCode = truncated?.url.charCodeAt(truncated.url.length - 1) ?? 0;
    expect(lastCode < 0xd800 || lastCode > 0xdbff).toBe(true);
  });
});

describe("browser-to-website attribution in observed, edited, and weekly timelines", () => {
  it("intersects matching foreground browser and device only, resolves overlaps and duplicates without double counting, and ignores background/idle/unknown", () => {
    const baseWindowEvents = [
      // 09:00-09:10: non-browser app while Chrome web tab exists in background -> must NOT attribute
      {
        eventId: "w-code",
        bucketId: "aw-watcher-window_host-a",
        deviceId: "host-a",
        app: "Code Studio",
        title: "src/index.ts (synthetic)",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T09:10:00.000Z",
      },
      // 09:10-09:40: Google Chrome confirmed active (30m)
      {
        eventId: "w-chrome",
        bucketId: "aw-watcher-window_host-a",
        deviceId: "host-a",
        app: "Google Chrome",
        title: "Docs & Code Review (synthetic)",
        start: "2026-03-09T09:10:00.000Z",
        end: "2026-03-09T09:40:00.000Z",
      },
      // 09:40-09:50: Firefox confirmed active (10m) — only Chrome web watcher active -> fallback to Firefox
      {
        eventId: "w-firefox",
        bucketId: "aw-watcher-window_host-a",
        deviceId: "host-a",
        app: "Firefox",
        title: "https://never-infer.example.test/from-title (synthetic)",
        start: "2026-03-09T09:40:00.000Z",
        end: "2026-03-09T09:50:00.000Z",
      },
      // 09:50-10:00: Google Chrome during AFK -> must remain idle, never attributed
      {
        eventId: "w-chrome-idle",
        bucketId: "aw-watcher-window_host-a",
        deviceId: "host-a",
        app: "Google Chrome",
        title: "Idle tab (synthetic)",
        start: "2026-03-09T09:50:00.000Z",
        end: "2026-03-09T10:00:00.000Z",
      },
      // 10:00-10:10: Google Chrome with missing idle status -> must remain unknown without site/url
      {
        eventId: "w-chrome-unknown",
        bucketId: "aw-watcher-window_host-a",
        deviceId: "host-a",
        app: "Google Chrome",
        title: "Unconfirmed tab (synthetic)",
        start: "2026-03-09T10:00:00.000Z",
        end: "2026-03-09T10:10:00.000Z",
      },
    ];

    const idleEvents = [
      {
        eventId: "a-active",
        bucketId: "aw-watcher-afk_host-a",
        deviceId: "host-a",
        status: "not-afk" as const,
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T09:50:00.000Z",
      },
      {
        eventId: "a-idle",
        bucketId: "aw-watcher-afk_host-a",
        deviceId: "host-a",
        status: "afk" as const,
        start: "2026-03-09T09:50:00.000Z",
        end: "2026-03-09T10:00:00.000Z",
      },
    ];

    const withoutWeb = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "host-a",
        reportingTimeZone: "UTC",
        localDate: "2026-03-09",
      },
      windowEvents: baseWindowEvents,
      idleEvents,
    });

    const withWeb = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: "host-a",
        reportingTimeZone: "UTC",
        localDate: "2026-03-09",
      },
      windowEvents: baseWindowEvents,
      idleEvents,
      webEvents: [
        // Background Chrome tab spanning 09:00-09:20 (including Code Studio foreground 09:00-09:10)
        {
          eventId: "web-1",
          bucketId: "aw-watcher-web-chrome_host-a",
          deviceId: "host-a",
          url: "https://docs.example.test/page-a?token=secret#top",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:20:00.000Z",
        },
        // Duplicate event on second Chrome profile with identical interval -> zero double counting
        {
          eventId: "web-1-dup",
          bucketId: "aw-watcher-web-chrome-work_host-a",
          deviceId: "host-a",
          url: "https://docs.example.test/page-a?other=1#dup",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:20:00.000Z",
        },
        // Overlapping tab starting later (09:15-09:25) wins 09:15-09:25 over web-1 (09:00-09:20)
        {
          eventId: "web-2",
          bucketId: "aw-watcher-web-chrome-work_host-a",
          deviceId: "host-a",
          url: "https://code.example.test/pr/42?diff=1#files",
          start: "2026-03-09T09:15:00.000Z",
          end: "2026-03-09T09:25:00.000Z",
        },
        // Same-site navigation (09:25-09:30) coalesces with 09:15-09:25 into one 15m span with 2 source URLs
        {
          eventId: "web-3",
          bucketId: "aw-watcher-web-chrome-work_host-a",
          deviceId: "host-a",
          url: "https://code.example.test/pr/43#summary",
          start: "2026-03-09T09:25:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
        },
        // Active incognito tab (09:30-09:35) overlapping a stale normal tab (08:55-09:35) -> falls back to Google Chrome
        {
          eventId: "web-stale",
          bucketId: "aw-watcher-web-chrome_host-a",
          deviceId: "host-a",
          url: "https://stale.example.test/should-not-win",
          start: "2026-03-09T08:55:00.000Z",
          end: "2026-03-09T09:35:00.000Z",
        },
        {
          eventId: "web-incognito",
          bucketId: "aw-watcher-web-chrome_host-a",
          deviceId: "host-a",
          url: "https://private.example.test/secret?acct=99",
          incognito: true,
          start: "2026-03-09T09:30:00.000Z",
          end: "2026-03-09T09:35:00.000Z",
        },
        // Non-web internal URL (09:35-09:40) -> falls back to Google Chrome
        {
          eventId: "web-internal",
          bucketId: "aw-watcher-web-chrome_host-a",
          deviceId: "host-a",
          url: "chrome://settings/privacy",
          start: "2026-03-09T09:35:00.000Z",
          end: "2026-03-09T09:40:00.000Z",
        },
        // Chrome tab during Firefox foreground (09:40-09:50) -> wrong browser family, ignored
        {
          eventId: "web-chrome-bg",
          bucketId: "aw-watcher-web-chrome_host-a",
          deviceId: "host-a",
          url: "https://wrong-browser.example.test/",
          start: "2026-03-09T09:40:00.000Z",
          end: "2026-03-09T09:50:00.000Z",
        },
        // Another device's Firefox tab -> wrong device, ignored
        {
          eventId: "web-other-device",
          bucketId: "aw-watcher-web-firefox_host-b",
          deviceId: "host-b",
          url: "https://other-device.example.test/",
          start: "2026-03-09T09:40:00.000Z",
          end: "2026-03-09T09:50:00.000Z",
        },
        // Web tab during idle and unknown -> ignored
        {
          eventId: "web-idle-unknown",
          bucketId: "aw-watcher-web-chrome_host-a",
          deviceId: "host-a",
          url: "https://idle-or-unknown.example.test/",
          start: "2026-03-09T09:50:00.000Z",
          end: "2026-03-09T10:10:00.000Z",
        },
      ],
    });

    // Total active/idle/unknown ms MUST be strictly identical with or without web watchers
    expect(withWeb.totals).toEqual(withoutWeb.totals);
    expect(withWeb.totals).toEqual({
      activeMs: 50 * 60_000,
      idleMs: 10 * 60_000,
      unknownMs: 10 * 60_000,
    });

    const activeSpans = withWeb.spans.filter((span) => span.kind === "active");
    expect(
      activeSpans.map((span) => ({
        start: span.start.slice(11, 16),
        end: span.end.slice(11, 16),
        app: span.app,
        site: span.site,
        url: span.url,
        sourceUrls: span.sources.map((s) => s.url),
      })),
    ).toEqual([
      {
        start: "09:00",
        end: "09:10",
        app: "Code Studio",
        site: undefined,
        url: undefined,
        sourceUrls: [undefined],
      },
      {
        start: "09:10",
        end: "09:15",
        app: "Google Chrome",
        site: "docs.example.test",
        url: "https://docs.example.test/page-a",
        sourceUrls: ["https://docs.example.test/page-a"],
      },
      {
        start: "09:15",
        end: "09:30",
        app: "Google Chrome",
        site: "code.example.test",
        url: undefined, // two different pages on same site -> omitted on span, preserved per source
        sourceUrls: ["https://code.example.test/pr/42", "https://code.example.test/pr/43"],
      },
      {
        // 09:30-09:35 incognito + 09:35-09:40 chrome://settings both fall back to Google Chrome and coalesce into 10m
        start: "09:30",
        end: "09:40",
        app: "Google Chrome",
        site: undefined,
        url: undefined,
        sourceUrls: [undefined],
      },
      {
        // Firefox fallback (never infers from window title)
        start: "09:40",
        end: "09:50",
        app: "Firefox",
        site: undefined,
        url: undefined,
        sourceUrls: [undefined],
      },
    ]);

    // Unknown span carries zero web attribution
    const unknownSpan = withWeb.spans.find((span) => span.kind === "unknown");
    expect(unknownSpan?.kind).toBe("unknown");
    if (unknownSpan?.kind === "unknown") {
      expect(unknownSpan.sources.every((s) => s.site === undefined && s.url === undefined)).toBe(
        true,
      );
    }

    // Attribution summary replaces covered Chrome time with sites and sums to exact activeMs (50m)
    const summaries = summarizeObservedApps(withWeb.spans);
    expect(summaries).toEqual([
      { app: "code.example.test", kind: "site", durationMs: 15 * 60_000, percent: 30, spanCount: 1 },
      { app: "Code Studio", kind: "app", durationMs: 10 * 60_000, percent: 20, spanCount: 1 },
      { app: "Firefox", kind: "app", durationMs: 10 * 60_000, percent: 20, spanCount: 1 },
      { app: "Google Chrome", kind: "app", durationMs: 10 * 60_000, percent: 20, spanCount: 1 },
      { app: "docs.example.test", kind: "site", durationMs: 5 * 60_000, percent: 10, spanCount: 1 },
    ]);
    expect(summaries.reduce((acc, row) => acc + row.durationMs, 0)).toBe(withWeb.totals.activeMs);

    // Edited timeline preserves distinct sites without coalescing across site boundaries
    const edited = reconstructEditedTimeline({
      deviceId: "host-a",
      observed: withWeb,
      entries: [],
      hiddenSpans: [],
    });
    expect(edited.totals.activeMs).toBe(withWeb.totals.activeMs);
    expect(
      edited.spans
        .filter((s) => s.kind === "active")
        .map((s) => ({ app: s.app, site: s.site, durationMs: s.durationMs })),
    ).toEqual([
      { app: "Code Studio", site: undefined, durationMs: 10 * 60_000 },
      { app: "Google Chrome", site: "docs.example.test", durationMs: 5 * 60_000 },
      { app: "Google Chrome", site: "code.example.test", durationMs: 15 * 60_000 },
      { app: "Google Chrome", site: undefined, durationMs: 10 * 60_000 },
      { app: "Firefox", site: undefined, durationMs: 10 * 60_000 },
    ]);

    // Weekly slicing preserves site attribution and exact totals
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
        {
          eventId: "w-overnight",
          bucketId: "aw-watcher-window_host-a",
          deviceId: "host-a",
          app: "Google Chrome",
          title: "Late reading (synthetic)",
          start: "2026-03-09T23:40:00.000Z",
          end: "2026-03-10T00:20:00.000Z",
        },
      ],
      idleEvents: [
        {
          eventId: "a-overnight",
          bucketId: "aw-watcher-afk_host-a",
          deviceId: "host-a",
          status: "not-afk",
          start: "2026-03-09T23:40:00.000Z",
          end: "2026-03-10T00:20:00.000Z",
        },
      ],
      webEvents: [
        {
          eventId: "web-day1",
          bucketId: "aw-watcher-web-chrome_host-a",
          deviceId: "host-a",
          url: "https://docs.example.test/chapter-1?ref=a",
          start: "2026-03-09T23:40:00.000Z",
          end: "2026-03-10T00:00:00.000Z",
        },
        {
          eventId: "web-day2",
          bucketId: "aw-watcher-web-chrome_host-a",
          deviceId: "host-a",
          url: "https://docs.example.test/chapter-2?ref=b",
          start: "2026-03-10T00:00:00.000Z",
          end: "2026-03-10T00:20:00.000Z",
        },
      ],
    });

    // Full overnight observed span coalesces to one site span with two per-day source URLs (span.url omitted)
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

    // Manual entry splitting the middle (23:50-00:10) + Edited field override on the remaining slice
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

    // Edited slices recompute uniform single-page URLs cleanly and apply field overrides
    const editedActive = edited.spans.filter((s) => s.kind === "active");
    expect(editedActive).toHaveLength(2);
    expect(editedActive[0]?.site).toBe("docs.example.test");
    expect(editedActive[0]?.url).toBe("https://docs.example.test/chapter-1");
    expect(editedActive[0]?.projectId).toBe("proj-atlas");
    expect(editedActive[0]?.categoryId).toBe("cat-research");
    expect(editedActive[1]?.site).toBe("docs.example.test");
    expect(editedActive[1]?.url).toBe("https://docs.example.test/chapter-2");
    expect(edited.totals.activeMs).toBe(40 * 60_000);
    expect(edited.totals.observedActiveMs).toBe(20 * 60_000);
    expect(edited.totals.manualEntryMs).toBe(20 * 60_000);

    // Weekly slicing across midnight recomputes each day's uniform URL
    const week = sliceWeeklyEditedTimeline({
      anchorDate: "2026-03-09",
      reportingTimeZone: "UTC",
      observedSpans: observed.spans,
      editedSpans: edited.spans,
    });
    const monObs = week.days[0]?.observedSpans[0]?.span;
    const tueObs = week.days[1]?.observedSpans[0]?.span;
    expect(monObs?.kind === "active" ? monObs.url : null).toBe(
      "https://docs.example.test/chapter-1",
    );
    expect(tueObs?.kind === "active" ? tueObs.url : null).toBe(
      "https://docs.example.test/chapter-2",
    );
  });
});
