import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCli } from "../../src/cli/index.ts";
import {
  DEFAULT_MCP_READ_SCOPES,
  ICON_APP_ENDPOINT_PREFIX,
  ICON_CACHE_ENDPOINT_PATH,
  ICON_CACHE_REFRESH_ENDPOINT_PATH,
  ICON_SITE_ENDPOINT_PREFIX,
  parseIconCacheClearResponseV1,
  parseIconCacheRefreshResponseV1,
  parseIconCacheStatusResponseV1,
  parseUiSessionResponseV1,
  SESSION_ENDPOINT_PATH,
  SETTINGS_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { MAX_ICON_PAYLOAD_BYTES } from "../../src/domain/index.ts";
import {
  generateLocalMcpToken,
  UI_BOOTSTRAP_HEADER_NAME,
  UI_CSRF_HEADER_NAME,
  UI_SESSION_COOKIE_NAME,
} from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import {
  createIconDiskCache,
  createIconService,
  createOnlineIconFetcher,
} from "../../src/server/icons/index.ts";
import { createDayspliceService } from "../../src/server/service.ts";
import { createFileSettingsStore } from "../../src/server/settingsStore.ts";
import {
  startFakeIconUpstream,
  SYNTHETIC_ICO_BYTES,
  SYNTHETIC_PNG_V1,
  SYNTHETIC_PNG_V2,
  SYNTHETIC_WEBP_BYTES,
} from "../helpers/fakeIconUpstream.ts";
import { createLogCollector, createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-icons-route-");

afterEach(async () => {
  await harness.cleanup();
});

function extractCookiePair(setCookieHeader: string | null): string {
  if (setCookieHeader === null) {
    throw new Error("Expected Set-Cookie header.");
  }
  const firstPart = setCookieHeader.split(";")[0]?.trim() ?? "";
  if (!firstPart.startsWith(`${UI_SESSION_COOKIE_NAME}=`)) {
    throw new Error(`Unexpected Set-Cookie value: ${setCookieHeader}`);
  }
  return firstPart;
}

async function openUiSession(
  baseUrl: string,
  bootstrapSecret: string,
): Promise<{ readonly cookie: string; readonly csrfToken: string }> {
  const response = await fetch(`${baseUrl}${SESSION_ENDPOINT_PATH}`, {
    method: "POST",
    headers: {
      origin: baseUrl,
      [UI_BOOTSTRAP_HEADER_NAME]: bootstrapSecret,
    },
  });
  expect(response.status).toBe(200);
  const session = parseUiSessionResponseV1(await response.json());
  return {
    cookie: extractCookiePair(response.headers.get("set-cookie")),
    csrfToken: session.csrfToken,
  };
}

describe("Icon privacy/SSRF fetcher, disk cache, and loopback routes (#116)", () => {
  it("blocks private DNS targets, SSRF redirects, raw SVG, spoofed MIME, and >64 KiB payloads while serving PNG/ICO/WebP", async () => {
    const upstream = await startFakeIconUpstream((provider, domain) => {
      if (domain === "svg-spoof.org") {
        return {
          status: 200,
          contentType: "image/png",
          body: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        };
      }
      if (domain === "svg-mime.org") {
        return {
          status: 200,
          contentType: "image/svg+xml",
          body: SYNTHETIC_PNG_V1,
        };
      }
      if (domain === "oversized.org") {
        const big = Buffer.alloc(MAX_ICON_PAYLOAD_BYTES + 16, 0x41);
        SYNTHETIC_PNG_V1.copy(big, 0);
        return { status: 200, contentType: "image/png", body: big };
      }
      if (domain === "redirect-metadata.org") {
        return {
          status: 302,
          location: "http://169.254.169.254/latest/meta-data/",
        };
      }
      if (domain === "redirect-loop.org") {
        return {
          status: 302,
          location: `${upstream.url}/${provider}/redirect-loop.org`,
        };
      }
      if (domain === "stream-abort.org" && provider === "ddg") {
        return {
          status: 200,
          contentType: "image/png",
          abortBodyMidStream: true,
        };
      }
      if (domain === "ico-host.org") {
        return { status: 200, contentType: "image/x-icon", body: SYNTHETIC_ICO_BYTES };
      }
      if (domain === "webp-host.org") {
        return { status: 200, contentType: "image/webp", body: SYNTHETIC_WEBP_BYTES };
      }
      return { status: 200, contentType: "image/png", body: SYNTHETIC_PNG_V1 };
    });

    try {
      const fetcher = createOnlineIconFetcher({
        allowInsecureLoopbackForTest: true,
        providerUrlBuilders: {
          duckduckgo: (d) => `${upstream.url}/ddg/${encodeURIComponent(d)}`,
          google: (d) => `${upstream.url}/google/${encodeURIComponent(d)}`,
        },
      });

      // Ineligible domains never reach the network at all
      for (const blocked of [
        "localhost",
        "wiki.internal",
        "printer.lan",
        "nas.local",
        "portal.corp",
        "wiki.acme",
        "git.mycorp",
        "co.uk",
        "docs.example.test",
        "hiddenservice.onion",
        "mesh.alt",
        "127.0.0.1",
        "10.0.0.5",
        "::1",
        "https://github.com/secret?token=1",
        "github.com/org/repo",
      ]) {
        expect(await fetcher.fetchSiteIcon(blocked, "auto")).toEqual({ status: "ineligible" });
      }
      expect(upstream.requests).toHaveLength(0);

      // Malicious/invalid payloads from upstream are rejected
      const rejected = (reason: string) => ({ status: "failed", reason });
      expect(await fetcher.fetchSiteIcon("svg-spoof.org", "duckduckgo")).toEqual(rejected("invalid-response"));
      expect(await fetcher.fetchSiteIcon("svg-mime.org", "duckduckgo")).toEqual(rejected("invalid-response"));
      expect(await fetcher.fetchSiteIcon("oversized.org", "duckduckgo")).toEqual(rejected("invalid-response"));
      expect(await fetcher.fetchSiteIcon("redirect-metadata.org", "duckduckgo")).toEqual(rejected("blocked-address"));
      expect(await fetcher.fetchSiteIcon("redirect-loop.org", "duckduckgo")).toEqual(rejected("invalid-response"));

      // Valid PNG, ICO, and WebP pass magic-byte verification
      expect(await fetcher.fetchSiteIcon("github.com", "duckduckgo")).toMatchObject({
        status: "fetched",
        mimeType: "image/png",
      });
      expect(await fetcher.fetchSiteIcon("ico-host.org", "duckduckgo")).toMatchObject({
        status: "fetched",
        mimeType: "image/x-icon",
      });
      expect(await fetcher.fetchSiteIcon("webp-host.org", "duckduckgo")).toMatchObject({
        status: "fetched",
        mimeType: "image/webp",
      });

      // Mid-stream body failure on primary provider falls back cleanly to Google
      expect(await fetcher.fetchSiteIcon("stream-abort.org", "auto")).toMatchObject({
        status: "fetched",
        mimeType: "image/png",
      });

      // DNS SSRF defense: private IP returned by DNS lookup is invoked and aborts before connecting
      upstream.resetRequests();
      const lookupSpy = vi.fn(async () => ["10.20.30.40"]);
      const ssrfFetcher = createOnlineIconFetcher({
        allowInsecureLoopbackForTest: true,
        lookupAddresses: lookupSpy,
        providerUrlBuilders: {
          duckduckgo: (d) => `${upstream.url}/ddg/${encodeURIComponent(d)}`,
        },
      });
      expect(await ssrfFetcher.fetchSiteIcon("github.com", "duckduckgo")).toEqual(rejected("blocked-address"));
      expect(lookupSpy).toHaveBeenCalledTimes(1);
      expect(upstream.requests).toHaveLength(0);

      // DNS lookup stall is bounded by the shared request timeout
      const slowDnsFetcher = createOnlineIconFetcher({
        allowInsecureLoopbackForTest: true,
        timeoutMs: 80,
        lookupAddresses: () => new Promise<readonly string[]>(() => undefined),
        providerUrlBuilders: {
          duckduckgo: (d) => `${upstream.url}/ddg/${encodeURIComponent(d)}`,
        },
      });
      const t0 = Date.now();
      expect(await slowDnsFetcher.fetchSiteIcon("github.com", "duckduckgo")).toEqual(rejected("timeout"));
      expect(Date.now() - t0).toBeLessThan(1_000);
    } finally {
      await upstream.close();
    }
  });

  it("persists bounded LRU cache across restarts, honors fetchOnline/enabled toggles, refreshes with cacheVersion bump, and enforces headers + UI auth", async () => {
    const dataDir = harness.createTempDir();
    const bootstrapSecret = "icons-bootstrap-secret-77";
    const mcp = generateLocalMcpToken();
    fs.writeFileSync(
      path.join(dataDir, "config.json"),
      JSON.stringify(
        {
          mcpTokens: [
            {
              id: "icons-ro",
              label: "Icons Test MCP",
              tokenSha256: mcp.tokenSha256,
              scopes: [...DEFAULT_MCP_READ_SCOPES],
            },
          ],
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );

    let currentPng = SYNTHETIC_PNG_V1;
    const upstream = await startFakeIconUpstream((provider, domain) => {
      if (domain === "missing-site.org") {
        return { status: 404 };
      }
      if (provider === "ddg" && domain === "fallback-google.org") {
        return { status: 502 };
      }
      return { status: 200, contentType: "image/png", body: currentPng };
    });

    const logs = createLogCollector();

    const makeIconServiceForConfig = (config: ReturnType<typeof resolveServerConfig>) => {
      const settingsStore = createFileSettingsStore(config);
      const iconService = createIconService({
        dataDir: config.dataDir,
        settingsStore,
        localAppExtractor: async (appKey) =>
          appKey === "local-notes" ? { bytes: SYNTHETIC_ICO_BYTES, mimeType: "image/x-icon" } : null,
        fetcher: createOnlineIconFetcher({
          allowInsecureLoopbackForTest: true,
          providerUrlBuilders: {
            duckduckgo: (d) => `${upstream.url}/ddg/${encodeURIComponent(d)}`,
            google: (d) => `${upstream.url}/google/${encodeURIComponent(d)}`,
          },
        }),
      });
      return { settingsStore, iconService };
    };

    try {
      const config1 = resolveServerConfig(
        {
          port: 0,
          dataDir,
          serveClient: false,
          logger: true,
          uiBootstrapSecret: bootstrapSecret,
        },
        {},
      );
      const deps1 = makeIconServiceForConfig(config1);
      const service1 = harness.trackService(
        createDayspliceService(config1, {
          logStream: logs.stream,
          settingsStore: deps1.settingsStore,
          iconService: deps1.iconService,
        }),
      );
      const addr1 = await service1.start();

      // 1. Fetch valid site icon -> hits upstream once, returns sandbox CSP + nosniff + no-store
      const siteRes1 = await fetch(`${addr1.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/github.com`);
      expect(siteRes1.status).toBe(200);
      expect(siteRes1.headers.get("content-type")).toBe("image/png");
      expect(siteRes1.headers.get("x-content-type-options")).toBe("nosniff");
      expect(siteRes1.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
      expect(siteRes1.headers.get("cache-control")).toBe("no-store");
      expect(Buffer.from(await siteRes1.arrayBuffer())).toEqual(SYNTHETIC_PNG_V1);
      expect(upstream.requests).toHaveLength(1);

      // Second fetch hits local disk cache with zero upstream calls
      const siteRes2 = await fetch(`${addr1.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/github.com`);
      expect(siteRes2.status).toBe(200);
      expect(upstream.requests).toHaveLength(1);

      // Auto source falls back from DuckDuckGo to Google seamlessly
      const fallbackRes = await fetch(
        `${addr1.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/fallback-google.org`,
      );
      expect(fallbackRes.status).toBe(200);
      expect(upstream.requests.some((r) => r.provider === "ddg" && r.domain === "fallback-google.org")).toBe(true);
      expect(upstream.requests.some((r) => r.provider === "google" && r.domain === "fallback-google.org")).toBe(true);

      // Negative cache prevents repeated calls for dead/missing domains
      upstream.resetRequests();
      // A miss answers 204 so the browser logs no failed resource, with the same headers as a hit (#143).
      const firstMiss = await fetch(`${addr1.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/missing-site.org`);
      expect(firstMiss.status).toBe(204);
      expect(firstMiss.headers.get("x-content-type-options")).toBe("nosniff");
      expect(firstMiss.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
      expect(firstMiss.headers.get("cache-control")).toBe("no-store");
      expect(await firstMiss.text()).toBe("");
      const missesCount = upstream.requests.length;
      expect(missesCount).toBeGreaterThan(0);
      expect((await fetch(`${addr1.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/missing-site.org`)).status).toBe(204);
      expect(upstream.requests).toHaveLength(missesCount);

      // Local OS app icon extraction works with zero network requests
      upstream.resetRequests();
      const localAppRes = await fetch(`${addr1.baseUrl}${ICON_APP_ENDPOINT_PREFIX}/local-notes`);
      expect(localAppRes.status).toBe(200);
      expect(localAppRes.headers.get("content-type")).toBe("image/x-icon");
      expect(upstream.requests).toHaveLength(0);

      // Unknown app never guesses `<app>.com`
      const unknownAppRes = await fetch(
        `${addr1.baseUrl}${ICON_APP_ENDPOINT_PREFIX}/internal-proprietary-tool`,
      );
      expect(unknownAppRes.status).toBe(204);
      expect(upstream.requests).toHaveLength(0);

      // Cross-site request is rejected with 403
      const crossSiteRes = await fetch(`${addr1.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/github.com`, {
        headers: { "sec-fetch-site": "cross-site" },
      });
      expect(crossSiteRes.status).toBe(403);

      // MCP token is strictly blocked (403) on all icon and cache routes
      for (const [method, endpoint] of [
        ["GET", `${ICON_SITE_ENDPOINT_PREFIX}/github.com`],
        ["GET", ICON_CACHE_ENDPOINT_PATH],
        ["POST", ICON_CACHE_REFRESH_ENDPOINT_PATH],
        ["DELETE", ICON_CACHE_ENDPOINT_PATH],
      ] as const) {
        const res = await fetch(`${addr1.baseUrl}${endpoint}`, {
          method,
          headers: {
            authorization: `Bearer ${mcp.token}`,
            origin: addr1.baseUrl,
          },
        });
        expect(res.status, `${method} ${endpoint} should reject MCP`).toBe(403);
      }

      // Anonymous access to cache status and mutations is rejected
      expect((await fetch(`${addr1.baseUrl}${ICON_CACHE_ENDPOINT_PATH}`)).status).toBe(401);

      const session = await openUiSession(addr1.baseUrl, bootstrapSecret);

      // Cache status reflects cached files on disk with 0600 permissions
      const statusRes = await fetch(`${addr1.baseUrl}${ICON_CACHE_ENDPOINT_PATH}`, {
        headers: { cookie: session.cookie },
      });
      expect(statusRes.status).toBe(200);
      const status = parseIconCacheStatusResponseV1(await statusRes.json());
      expect(status.entryCount).toBe(3); // github.com, fallback-google.org, local-notes
      expect(status.negativeEntryCount).toBe(2); // missing-site.org, internal-proprietary-tool
      expect(status.cacheVersion).toBe(0);
      if (process.platform !== "win32") {
        expect(fs.statSync(path.join(dataDir, "icon-cache", "index.json")).mode & 0o777).toBe(0o600);
      }

      // Refresh rejects private/ineligible explicit domain with 400
      const badRefreshRes = await fetch(`${addr1.baseUrl}${ICON_CACHE_REFRESH_ENDPOINT_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: addr1.baseUrl,
          cookie: session.cookie,
          [UI_CSRF_HEADER_NAME]: session.csrfToken,
        },
        body: JSON.stringify({ scope: "site", domain: "wiki.internal" }),
      });
      expect(badRefreshRes.status).toBe(400);

      // Refresh fetches updated PNG bytes and bumps cacheVersion
      currentPng = SYNTHETIC_PNG_V2;
      const refreshRes = await fetch(`${addr1.baseUrl}${ICON_CACHE_REFRESH_ENDPOINT_PATH}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: addr1.baseUrl,
          cookie: session.cookie,
          [UI_CSRF_HEADER_NAME]: session.csrfToken,
        },
        body: JSON.stringify({ scope: "site", domain: "github.com" }),
      });
      expect(refreshRes.status).toBe(200);
      const refreshed = parseIconCacheRefreshResponseV1(await refreshRes.json());
      expect(refreshed.refreshedCount).toBe(1);
      expect(refreshed.status.cacheVersion).toBe(1);
      expect(refreshed.status.lastRefreshedAt).not.toBeNull();

      const updatedIcon = await fetch(`${addr1.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/github.com`);
      expect(Buffer.from(await updatedIcon.arrayBuffer())).toEqual(SYNTHETIC_PNG_V2);

      // Toggle icons.fetchOnline=false -> immediately halts all outbound requests
      const patchOffRes = await fetch(`${addr1.baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: addr1.baseUrl,
          cookie: session.cookie,
          [UI_CSRF_HEADER_NAME]: session.csrfToken,
        },
        body: JSON.stringify({ icons: { fetchOnline: false } }),
      });
      expect(patchOffRes.status).toBe(200);

      upstream.resetRequests();
      const offlineNewSite = await fetch(`${addr1.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/linear.app`);
      expect(offlineNewSite.status).toBe(204);
      expect(upstream.requests).toHaveLength(0);

      // Restart server -> cached github.com icon still serves from disk with zero upstream calls!
      await service1.stop();
      const config2 = resolveServerConfig(
        {
          port: 0,
          dataDir,
          serveClient: false,
          uiBootstrapSecret: bootstrapSecret,
        },
        {},
      );
      const deps2 = makeIconServiceForConfig(config2);
      const service2 = harness.trackService(
        createDayspliceService(config2, {
          settingsStore: deps2.settingsStore,
          iconService: deps2.iconService,
        }),
      );
      const addr2 = await service2.start();

      const afterRestart = await fetch(`${addr2.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/github.com`);
      expect(afterRestart.status).toBe(200);
      expect(Buffer.from(await afterRestart.arrayBuffer())).toEqual(SYNTHETIC_PNG_V2);
      expect(upstream.requests).toHaveLength(0);

      // Clear icon cache removes all cached blobs and bumps cacheVersion
      const session2 = await openUiSession(addr2.baseUrl, bootstrapSecret);
      const clearRes = await fetch(`${addr2.baseUrl}${ICON_CACHE_ENDPOINT_PATH}`, {
        method: "DELETE",
        headers: {
          origin: addr2.baseUrl,
          cookie: session2.cookie,
          [UI_CSRF_HEADER_NAME]: session2.csrfToken,
        },
      });
      expect(clearRes.status).toBe(200);
      const cleared = parseIconCacheClearResponseV1(await clearRes.json());
      expect(cleared.removedCount).toBe(3);
      expect(cleared.status.entryCount).toBe(0);
      expect(cleared.status.totalBytes).toBe(0);
      expect(cleared.status.cacheVersion).toBe(2);

      // Server logs must redact requested hostnames/app names from icon paths
      const combinedLogs = logs.getText();
      expect(combinedLogs).not.toContain("github.com");
      expect(combinedLogs).not.toContain("internal-proprietary-tool");
    } finally {
      await upstream.close();
    }
  });

  it("enforces strict LRU eviction for maxEntries and maxBytes, expires TTLs, preserves valid icons on failed refresh, invalidates in-flight fetches on clear, and applies CLI fetchOnline=false without restart", async () => {
    // 1. maxEntries LRU
    const dataDir1 = harness.createTempDir();
    let tick = 1_700_000_000_000;
    const entryCache = createIconDiskCache({
      dataDir: dataDir1,
      maxEntries: 2,
      positiveTtlMs: 10_000,
      negativeTtlMs: 5_000,
      now: () => new Date(tick),
    });

    await entryCache.putPositive({
      kind: "site",
      key: "alpha.org",
      bytes: SYNTHETIC_PNG_V1,
      mimeType: "image/png",
      origin: "online",
    });
    tick += 1_000;
    await entryCache.putPositive({
      kind: "site",
      key: "beta.org",
      bytes: SYNTHETIC_PNG_V2,
      mimeType: "image/png",
      origin: "online",
    });
    tick += 1_000;
    expect((await entryCache.get("site", "alpha.org")).status).toBe("hit");

    tick += 1_000;
    await entryCache.putPositive({
      kind: "site",
      key: "gamma.org",
      bytes: SYNTHETIC_ICO_BYTES,
      mimeType: "image/x-icon",
      origin: "online",
    });
    expect((await entryCache.get("site", "alpha.org")).status).toBe("hit");
    expect((await entryCache.get("site", "gamma.org")).status).toBe("hit");
    expect((await entryCache.get("site", "beta.org")).status).toBe("miss");

    // TTL expiry (negative & positive)
    await entryCache.putNegative("site", "dead.org", { reason: "not-found" });
    expect((await entryCache.get("site", "dead.org")).status).toBe("negative");
    tick += 6_000;
    expect((await entryCache.get("site", "dead.org")).status).toBe("miss");
    tick += 10_000;
    expect((await entryCache.get("site", "gamma.org")).status).toBe("miss");

    // 2. Strict LRU maxBytes eviction: newest-to-oldest [64B, 40B, 16B] with 80B budget must keep ONLY newest (64B), never oldest (16B)
    const dataDir2 = harness.createTempDir();
    let byteTick = 1_700_000_000_000;
    const makePngSized = (len: number): Uint8Array => {
      const buf = new Uint8Array(len);
      buf.set(SYNTHETIC_PNG_V1.subarray(0, Math.min(8, len)));
      return buf;
    };
    const byteCache = createIconDiskCache({
      dataDir: dataDir2,
      maxEntries: 50,
      maxBytes: 80,
      now: () => new Date(byteTick),
    });
    await byteCache.putPositive({ kind: "site", key: "oldest16.org", bytes: makePngSized(16), mimeType: "image/png", origin: "online" });
    byteTick += 1_000;
    await byteCache.putPositive({ kind: "site", key: "mid40.org", bytes: makePngSized(40), mimeType: "image/png", origin: "online" });
    byteTick += 1_000;
    await byteCache.putPositive({ kind: "site", key: "newest64.org", bytes: makePngSized(64), mimeType: "image/png", origin: "online" });

    expect((await byteCache.get("site", "newest64.org")).status).toBe("hit");
    expect((await byteCache.get("site", "mid40.org")).status).toBe("miss");
    expect((await byteCache.get("site", "oldest16.org")).status).toBe("miss");
    expect(byteCache.getStats().totalBytes).toBe(64);

    // 3. Failed refresh retains valid cached icon & concurrent clear invalidates in-flight resolution
    const dataDir3 = harness.createTempDir();
    const cfg3 = resolveServerConfig({ dataDir: dataDir3, serveClient: false }, {});
    const store3 = createFileSettingsStore(cfg3);
    let failUpstream = false;
    let releaseDelayed: (() => void) | null = null;
    const delayedService = createIconService({
      dataDir: dataDir3,
      settingsStore: store3,
      localAppExtractor: async () => null,
      fetcher: {
        async fetchSiteIcon(domain) {
          if (domain === "delayed.org") {
            await new Promise<void>((resolve) => {
              releaseDelayed = resolve;
            });
            return { status: "fetched", bytes: SYNTHETIC_PNG_V1, mimeType: "image/png" };
          }
          if (failUpstream) {
            return { status: "failed", reason: "network" };
          }
          return { status: "fetched", bytes: SYNTHETIC_PNG_V1, mimeType: "image/png" };
        },
      },
    });

    // Populate github.com then fail refresh -> working cached icon MUST survive!
    expect((await delayedService.resolveSiteIcon("github.com")).status).toBe("hit");
    failUpstream = true;
    const failedRefresh = await delayedService.refresh({ scope: "site", domain: "github.com" });
    expect(failedRefresh.failedCount).toBe(1);
    const stillWorking = await delayedService.resolveSiteIcon("github.com");
    expect(stillWorking.status).toBe("hit");

    // Start delayed fetch, run an INDEPENDENT CLI `daysplice icons clear` while in-flight,
    // release delayed fetch -> cross-process persisted clearGeneration keeps cache EMPTY!
    const inflightPromise = delayedService.resolveSiteIcon("delayed.org");
    await new Promise((r) => setTimeout(r, 10));
    const cliClearCode = await runCli(["icons", "clear", "--data-dir", dataDir3], {
      writeStdout: () => undefined,
      writeStderr: () => undefined,
      env: {},
    });
    expect(cliClearCode).toBe(0);
    expect(delayedService.getStatus().entryCount).toBe(0);
    (releaseDelayed as (() => void) | null)?.();
    await inflightPromise;
    expect(delayedService.getStatus().entryCount).toBe(0);

    // 3b. Concurrent normal lookup miss must NOT overwrite a bypass refresh that succeeded in between
    const dataDirRace = harness.createTempDir();
    const cfgRace = resolveServerConfig({ dataDir: dataDirRace, serveClient: false }, {});
    const storeRace = createFileSettingsStore(cfgRace);
    let releaseSlowMiss: (() => void) | null = null;
    let callNum = 0;
    const raceService = createIconService({
      dataDir: dataDirRace,
      settingsStore: storeRace,
      localAppExtractor: async () => null,
      fetcher: {
        async fetchSiteIcon() {
          callNum += 1;
          if (callNum === 1) {
            await new Promise<void>((resolve) => {
              releaseSlowMiss = resolve;
            });
            return { status: "failed", reason: "network" }; // Older normal lookup fails
          }
          return { status: "fetched", bytes: SYNTHETIC_PNG_V2, mimeType: "image/png" }; // Bypass refresh succeeds
        },
      },
    });
    const slowNormal = raceService.resolveSiteIcon("race-example.org");
    await new Promise((r) => setTimeout(r, 10));
    const fastRefresh = await raceService.refresh({ scope: "site", domain: "race-example.org" });
    expect(fastRefresh.refreshedCount).toBe(1);
    (releaseSlowMiss as (() => void) | null)?.();
    await slowNormal;
    const afterRace = await raceService.resolveSiteIcon("race-example.org");
    expect(afterRace.status).toBe("hit");

    // 3c. Disabling icons.fetchOnline while first provider is pending halts fallback to second provider
    const dataDirMid = harness.createTempDir();
    let releaseFirstProvider: (() => void) | null = null;
    const firstProviderPending = new Promise<void>((resolve) => {
      releaseFirstProvider = resolve;
    });
    const midUpstream = await startFakeIconUpstream((provider) => {
      if (provider === "ddg") {
        return { status: 502, waitUntil: firstProviderPending };
      }
      return { status: 200, contentType: "image/png", body: SYNTHETIC_PNG_V1 };
    });
    try {
      const cfgMid = resolveServerConfig({ dataDir: dataDirMid, serveClient: false }, {});
      const storeMid = createFileSettingsStore(cfgMid);
      const midService = createIconService({
        dataDir: dataDirMid,
        settingsStore: storeMid,
        localAppExtractor: async () => null,
        fetcher: createOnlineIconFetcher({
          allowInsecureLoopbackForTest: true,
          providerUrlBuilders: {
            duckduckgo: (d) => `${midUpstream.url}/ddg/${encodeURIComponent(d)}`,
            google: (d) => `${midUpstream.url}/google/${encodeURIComponent(d)}`,
          },
        }),
      });
      const pendingLookup = midService.resolveSiteIcon("midflight.org");
      await new Promise((r) => setTimeout(r, 25));
      await storeMid.updateSettings({ icons: { fetchOnline: false } });
      (releaseFirstProvider as (() => void) | null)?.();
      expect((await pendingLookup).status).toBe("miss");
      expect(midUpstream.requests.map((r) => r.provider)).toEqual(["ddg"]);
    } finally {
      await midUpstream.close();
    }

    // 4. Running `daysplice serve` immediately stops outbound fetches after CLI `daysplice config set icons.fetchOnline false` without restart
    const dataDir4 = harness.createTempDir();
    const liveUpstream = await startFakeIconUpstream(() => ({
      status: 200,
      contentType: "image/png",
      body: SYNTHETIC_PNG_V1,
    }));
    try {
      const cfg4 = resolveServerConfig({ port: 0, dataDir: dataDir4, serveClient: false }, {});
      const store4 = createFileSettingsStore(cfg4);
      const svc4 = harness.trackService(
        createDayspliceService(cfg4, {
          settingsStore: store4,
          iconService: createIconService({
            dataDir: dataDir4,
            settingsStore: store4,
            localAppExtractor: async () => null,
            fetcher: createOnlineIconFetcher({
              allowInsecureLoopbackForTest: true,
              providerUrlBuilders: {
                duckduckgo: (d) => `${liveUpstream.url}/ddg/${encodeURIComponent(d)}`,
                google: (d) => `${liveUpstream.url}/google/${encodeURIComponent(d)}`,
              },
            }),
          }),
        }),
      );
      const addr4 = await svc4.start();
      expect((await fetch(`${addr4.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/github.com`)).status).toBe(200);
      expect(liveUpstream.requests).toHaveLength(1);

      // Run CLI `daysplice config set icons.fetchOnline false` while service is STILL RUNNING
      const cliCode = await runCli(
        ["config", "set", "icons.fetchOnline", "false", "--data-dir", dataDir4],
        { writeStdout: () => undefined, writeStderr: () => undefined, env: {} },
      );
      expect(cliCode).toBe(0);

      liveUpstream.resetRequests();
      const uncachedRes = await fetch(`${addr4.baseUrl}${ICON_SITE_ENDPOINT_PREFIX}/figma.com`);
      expect(uncachedRes.status).toBe(204);
      expect(liveUpstream.requests).toHaveLength(0);
    } finally {
      await liveUpstream.close();
    }
  });
});
