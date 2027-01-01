import { expect, test } from "@playwright/test";
import {
  startFakeActivityWatch,
  type FakeAwRawBucket,
} from "../tests/helpers/fakeActivityWatch.ts";
import {
  startFakeIconUpstream,
  SYNTHETIC_PNG_V1,
  SYNTHETIC_PNG_V2,
} from "../tests/helpers/fakeIconUpstream.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

function makeBuckets(): Record<string, FakeAwRawBucket> {
  const entries: readonly (readonly [string, string, string])[] = [
    ["aw-watcher-window_dev-mac", "currentwindow", "aw-watcher-window"],
    ["aw-watcher-afk_dev-mac", "afkstatus", "aw-watcher-afk"],
    ["aw-watcher-web-chrome_dev-mac", "web.tab.current", "aw-watcher-web-chrome"],
  ];
  return Object.fromEntries(
    entries.map(([id, type, client]) => [id, { id, type, client, hostname: "dev-mac" }]),
  );
}

test("Live cached app/site icons enforce loopback-only imgs, privacy firewall, cache refresh busting, fetchOnline/enabled toggles, and light/dark responsive legibility (#116)", async ({
  page,
}) => {
  let currentPng = SYNTHETIC_PNG_V1;
  const fakeIcons = await startFakeIconUpstream(() => ({
    status: 200,
    contentType: "image/png",
    body: currentPng,
  }));

  const fakeAw = await startFakeActivityWatch({
    clipEventsToQueryRange: true,
    buckets: makeBuckets(),
    eventsByBucket: {
      "aw-watcher-window_dev-mac": [
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1800,
          data: { app: "Google Chrome", title: "GitHub & Internal (synthetic)" },
        },
        {
          id: 2,
          timestamp: "2026-03-09T09:30:00.000Z",
          duration: 1200,
          data: { app: "Slack", title: "Engineering channel (synthetic)" },
        },
        {
          id: 3,
          timestamp: "2026-03-09T09:50:00.000Z",
          duration: 600,
          data: { app: "InternalProprietaryTool", title: "Local build (synthetic)" },
        },
        // Short multi-tool session with quick switches (<1s) for ToolIconStack & QuickSwitches E2E coverage
        { id: 4, timestamp: "2026-03-09T10:15:00.000Z", duration: 120, data: { app: "Slack", title: "Triage (synthetic)" } },
        { id: 5, timestamp: "2026-03-09T10:17:00.000Z", duration: 90, data: { app: "Figma", title: "Icons (synthetic)" } },
        { id: 6, timestamp: "2026-03-09T10:18:30.000Z", duration: 60, data: { app: "Obsidian", title: "Notes (synthetic)" } },
        { id: 7, timestamp: "2026-03-09T10:19:30.000Z", duration: 0.4, data: { app: "Slack", title: "Ping (synthetic)" } },
        { id: 8, timestamp: "2026-03-09T10:19:30.400Z", duration: 0.3, data: { app: "Figma", title: "Check (synthetic)" } },
        { id: 9, timestamp: "2026-03-09T10:19:30.700Z", duration: 0.3, data: { app: "Obsidian", title: "Back (synthetic)" } },
      ],
      "aw-watcher-afk_dev-mac": [
        {
          id: 10,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 5400,
          data: { status: "not-afk" },
        },
      ],
      "aw-watcher-web-chrome_dev-mac": [
        {
          id: 20,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 900,
          data: {
            url: "https://github.com/devmarkpro/daysplice?tab=code",
            title: "GitHub Repo (synthetic)",
            incognito: false,
          },
        },
        {
          id: 21,
          timestamp: "2026-03-09T09:15:00.000Z",
          duration: 600,
          data: {
            url: "https://wiki.internal/secret-runbook?token=123",
            title: "Internal Wiki (synthetic)",
            incognito: false,
          },
        },
        {
          id: 22,
          timestamp: "2026-03-09T09:25:00.000Z",
          duration: 300,
          data: {
            url: "https://linear.app/private-incognito",
            title: "Private Tab (synthetic)",
            incognito: true,
          },
        },
      ],
    },
  });

  const externalUrls: string[] = [];
  let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>> | null = null;

  try {
    server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      iconUpstreamUrl: fakeIcons.url,
      reportingTimeZone: "UTC",
    });

    const loopbackOrigin = new URL(server.baseUrl).origin;
    page.on("request", (req) => {
      const origin = new URL(req.url()).origin;
      if (origin !== loopbackOrigin) {
        externalUrls.push(req.url());
      }
    });

    // A known miss must not print a failed-resource error in the console (#143).
    const iconConsoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && message.location().url.includes("/api/v1/icons/")) {
        iconConsoleErrors.push(message.location().url);
      }
    });
    const unknownAppResponse = page.waitForResponse((response) => /\/api\/v1\/icons\/app\/internal/.test(response.url()));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/day/2026-03-09?device=dev-mac`);
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();
    expect((await unknownAppResponse).status()).toBe(204);

    // Wait for loopback raster icon images (github.com and Slack) to load cleanly
    const githubImg = page.locator('img[src^="/api/v1/icons/site/github.com?v=0"]').first();
    await expect(githubImg).toBeVisible();
    await expect
      .poll(() =>
        githubImg.evaluate((el) => {
          const img = el as HTMLImageElement;
          return img.complete && img.naturalWidth > 0;
        }),
      )
      .toBe(true);

    const slackImg = page.locator('img[src^="/api/v1/icons/app/slack?v=0"]').first();
    await expect(slackImg).toBeVisible();
    await expect
      .poll(() =>
        slackImg.evaluate((el) => {
          const img = el as HTMLImageElement;
          return img.complete && img.naturalWidth > 0;
        }),
      )
      .toBe(true);

    // Every rendered tool icon <img> must point strictly to loopback /api/v1/icons/* with alt=""
    const auditIconImages = () =>
      page.locator('[data-testid="tool-icon"] img').evaluateAll((els) =>
        els.map((el) => {
          const img = el as HTMLImageElement;
          return {
            src: img.getAttribute("src"),
            alt: img.getAttribute("alt"),
            loaded: img.complete && img.naturalWidth > 0,
          };
        }),
      );
    // Icons load in parallel, so wait until the slowest one has loaded before auditing them all.
    await expect
      .poll(async () => {
        const audit = await auditIconImages();
        return audit.length > 0 && audit.every((info) => info.loaded);
      })
      .toBe(true);
    for (const info of await auditIconImages()) {
      expect(info.src).toMatch(/^\/api\/v1\/icons\/(?:site|app)\/[^?]+\?v=0$/);
      expect(info.alt).toBe("");
    }
    // The miss falls back to its glyph without a console error.
    await expect(page.locator('img[src^="/api/v1/icons/app/internal"]')).toHaveCount(0);
    expect(iconConsoleErrors).toEqual([]);

    // Privacy firewall: internal host, incognito linear.app, and unknown app NEVER contacted fake upstream
    const upstreamDomains = fakeIcons.requests.map((r) => r.domain);
    expect(upstreamDomains).toContain("github.com");
    expect(upstreamDomains).toContain("slack.com");
    expect(upstreamDomains).not.toContain("wiki.internal");
    expect(upstreamDomains).not.toContain("linear.app");
    expect(upstreamDomains.some((d) => d.includes("proprietary"))).toBe(false);

    // Check dark-mode plate and Reports / Week icons + responsive zero overflow
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(page.getByRole("button", { name: /github\.com/ }).first()).toBeVisible();
    await page.getByRole("button", { name: /github\.com/ }).first().click();
    await expect(
      page
        .getByTestId("week-selection-inspector")
        .locator('img[src^="/api/v1/icons/site/github.com?v=0"]'),
    ).toBeVisible();

    await page.getByRole("button", { name: "Reports", exact: true }).click();
    await page.getByRole("link", { name: "Breakdown", exact: true }).click();
    await page.getByRole("tab", { name: "Apps & sites", exact: true }).click();
    await expect(
      page.locator('img[src^="/api/v1/icons/site/github.com?v=0"]').first(),
    ).toBeVisible();

    // Open Settings -> check dark mode + custom accent + responsive widths, then refresh cache
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByTestId("settings-icon-cache")).toBeVisible();
    await expect(page.getByTestId("settings-icon-cache")).toContainText("cached icons");

    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await page.getByLabel("Custom accent").evaluate((el) => {
      const input = el as HTMLInputElement;
      input.value = "#2b7a78";
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Switch upstream bytes to V2 and click Refresh icon cache -> cacheVersion bumps to v1!
    currentPng = SYNTHETIC_PNG_V2;
    await page.getByRole("button", { name: "Refresh icon cache", exact: true }).click();
    await expect(page.getByTestId("settings-cache-status")).toContainText("cache v1");

    // Return to Reports Breakdown and Day without hard reload -> imgs now request ?v=1,
    // dark-mode backing plate is visibly lighter than dark card surface, and all views stay overflow-free!
    await page.getByRole("button", { name: "← Back to reports", exact: true }).click();
    await page.getByRole("link", { name: "Breakdown", exact: true }).click();
    await page.getByRole("tab", { name: "Apps & sites", exact: true }).click();
    await expect(
      page.locator('img[src^="/api/v1/icons/site/github.com?v=1"]').first(),
    ).toBeVisible();
    const loadedPlate = page
      .locator('[data-testid="tool-icon"][data-icon-kind="site"][data-raster="loaded"]')
      .first();
    await expect(loadedPlate).toBeVisible();
    const plateBg = await loadedPlate.evaluate((el) => getComputedStyle(el).backgroundColor);
    const bodyBg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(plateBg).not.toBe("rgba(0, 0, 0, 0)");
    expect(plateBg).not.toBe(bodyBg);
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByRole("button", { name: "Day", exact: true }).click();
    await expect(
      page.locator('img[src^="/api/v1/icons/site/github.com?v=1"]').first(),
    ).toBeVisible();

    // Verify tile icons actually fill their container box in BOTH Day Intervals (34px) and Day Sessions (40px)
    // and that the outer tile drops its redundant tinted background once raster image loads
    for (const dayTab of ["Intervals", "Sessions"] as const) {
      await page.getByRole("button", { name: dayTab, exact: true }).click();
      for (const [label, selector, expectPlate] of [
        [`${dayTab} app tile`, '[data-testid="tool-icon"][data-size="tile"][data-icon-kind="app"][data-raster="loaded"]', false],
        [`${dayTab} site tile`, '[data-testid="tool-icon"][data-size="tile"][data-icon-kind="site"][data-raster="loaded"]', true],
      ] as const) {
        const tile = page.locator(selector).first();
        await expect(tile, `Expected loaded ${label}`).toBeVisible();
        const metrics = await tile.evaluate((el) => {
          const parent = el.parentElement;
          const img = el.querySelector("img");
          const parentRect = parent?.getBoundingClientRect();
          const tileRect = el.getBoundingClientRect();
          const imgRect = img?.getBoundingClientRect();
          return {
            parentW: parentRect?.width ?? 0,
            parentH: parentRect?.height ?? 0,
            parentBg: parent ? getComputedStyle(parent).backgroundColor : "",
            tileW: tileRect.width,
            tileH: tileRect.height,
            tileBg: getComputedStyle(el).backgroundColor,
            imgW: imgRect?.width ?? 0,
            imgH: imgRect?.height ?? 0,
          };
        });
        expect(metrics.parentW, `${label} parent width`).toBeGreaterThanOrEqual(dayTab === "Sessions" ? 38 : 32);
        expect(Math.abs(metrics.tileW - metrics.parentW), `${label} tile fills parent width`).toBeLessThanOrEqual(1);
        expect(Math.abs(metrics.tileH - metrics.parentH), `${label} tile fills parent height`).toBeLessThanOrEqual(1);
        expect(metrics.parentBg, `${label} outer container drops redundant background`).toBe("rgba(0, 0, 0, 0)");
        if (expectPlate) {
          expect(metrics.tileBg, `${label} has dark-mode backing plate`).not.toBe("rgba(0, 0, 0, 0)");
          expect(metrics.imgW, `${label} site icon fills tile minus padding`).toBeGreaterThanOrEqual(metrics.parentW - 16);
        } else {
          expect(metrics.tileBg, `${label} app icon has no white sticker plate`).toBe("rgba(0, 0, 0, 0)");
          expect(Math.abs(metrics.imgW - metrics.parentW), `${label} app img fills tile edge-to-edge`).toBeLessThanOrEqual(1);
        }
      }
      if (dayTab === "Sessions") {
        // Multi-tool session renders overlapping secondary icon card stack + expanded subitems + quick-switches stack
        const sessionStack = page.getByTestId("tool-icon-stack").first();
        await expect(sessionStack).toBeVisible();
        await sessionStack.locator("xpath=ancestor::button[1]").click();
        await expect(
          page.locator('[role="group"] [data-testid="tool-icon"][data-size="compact"]').first(),
        ).toBeVisible();
        const flickerGroup = page.getByTestId("session-flicker-group").first();
        await expect(flickerGroup).toBeVisible();
        await expect(flickerGroup.getByTestId("tool-icon-stack")).toBeVisible();
      }
    }

    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);
    await page.setViewportSize({ width: 1440, height: 900 });

    // Test fetchOnline=false INDEPENDENTLY while icons.enabled stays true:
    // Disable fetchOnline, clear cache, request uncached eligible site + click Refresh -> ZERO new upstream calls!
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page
      .getByRole("group", { name: "Fetch icons online" })
      .getByRole("button", { name: "Off", exact: true })
      .click();
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(page.getByTestId("settings-save-status")).toContainText("Saved icon preferences");

    await page.getByRole("button", { name: "Clear icon cache", exact: true }).click();
    await expect(page.getByTestId("settings-cache-status")).toContainText("Cleared");
    await expect(page.getByTestId("settings-icon-cache")).toContainText("0 cached icons");

    fakeIcons.resetRequests();
    const offlineSiteProbe = await page.request.get(`${server.baseUrl}/api/v1/icons/site/figma.com`);
    expect(offlineSiteProbe.status()).toBe(204);
    await page.getByRole("button", { name: "Refresh icon cache", exact: true }).click();
    await expect(page.getByTestId("settings-cache-status")).toContainText("Refreshed 0");
    expect(fakeIcons.requests).toHaveLength(0);

    // Now toggle Show app & site icons OFF in Settings -> reverts cleanly to glyphs (zero icon <img>)
    await page
      .getByRole("group", { name: "Show app & site icons" })
      .getByRole("button", { name: "Off", exact: true })
      .click();
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(page.getByTestId("settings-save-status")).toContainText("Saved icon preferences");

    await page.getByRole("button", { name: "← Back to review", exact: true }).click();
    await expect(page.getByRole("region", { name: /Day (?:timeline|sessions)/ })).toBeVisible();
    await expect(page.locator('[data-testid="tool-icon"] img')).toHaveCount(0);
    await expect(page.getByTestId("tool-icon-stack")).toHaveCount(0);

    // Browser NEVER sent a single request outside loopback origin
    expect(externalUrls).toEqual([]);
  } finally {
    if (server !== null) {
      expect(await server.stop()).toBe(0);
    }
    await fakeAw.close();
    await fakeIcons.close();
  }
});

test("Demo mode displays bundled local app icons across Day, Week, Reports, and Settings with zero /api/* or external requests (#116)", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const loopbackOrigin = new URL(server.baseUrl).origin;
  const unexpectedRequests: string[] = [];

  page.on("request", (req) => {
    const parsed = new URL(req.url());
    if (parsed.origin !== loopbackOrigin || parsed.pathname.startsWith("/api/")) {
      unexpectedRequests.push(req.url());
    }
  });

  try {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server.baseUrl}/demo/day/2026-03-09`);
    await expect(page.getByRole("region", { name: "Day timeline" })).toBeVisible();

    // Bundled local SVGs render across Day view with zero <img> network loads
    await expect(page.locator('[data-testid="tool-icon"] svg[data-bundled-icon]').first()).toBeVisible();
    await expect(page.locator('[data-testid="tool-icon"] img')).toHaveCount(0);
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);

    // Demo Day Sessions renders expanded subitem compact icons cleanly with zero overflow or network calls
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Sessions", exact: true }).click();
    await page.locator('[aria-label="Day sessions"] [data-story-end] > button[aria-expanded="false"]').first().click();
    await expect(
      page.locator('[role="group"] [data-testid="tool-icon"][data-size="compact"]').first(),
    ).toBeVisible();
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);

    // Navigate Demo Week and Reports Breakdown -> bundled icons and grouped Other ToolIconStack render with zero network traffic
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(page.locator('[data-testid="tool-icon"] img')).toHaveCount(0);

    await page.getByRole("button", { name: "Reports", exact: true }).click();
    await page.getByRole("link", { name: "Breakdown", exact: true }).click();
    await page.getByRole("tab", { name: "Apps & sites", exact: true }).click();
    await expect(page.locator('[data-testid="tool-icon"] svg[data-bundled-icon]').first()).toBeVisible();
    await expect(page.getByTestId("tool-icon-stack").first()).toBeVisible();
    await expect(page.locator('[data-testid="tool-icon"] img')).toHaveCount(0);

    // Demo Settings Refresh and Clear work purely in memory
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await expect(page.getByTestId("settings-icon-cache")).toBeVisible();
    await page.getByRole("button", { name: "Refresh icon cache", exact: true }).click();
    await expect(page.getByTestId("settings-cache-status")).toContainText("demo icons in memory");
    await page.getByRole("button", { name: "Clear icon cache", exact: true }).click();
    await expect(page.getByTestId("settings-cache-status")).toContainText("Cleared");

    expect(unexpectedRequests).toEqual([]);
  } finally {
    await server.stop();
  }
});
