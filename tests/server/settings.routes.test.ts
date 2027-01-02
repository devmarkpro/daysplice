import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_ICON_SETTINGS_V1,
  DEFAULT_MCP_READ_SCOPES,
  DEFAULT_REVIEW_SETTINGS_V1,
  parseApiErrorResponseV1,
  parseSettingsResponseV1,
  parseUiSessionResponseV1,
  SESSION_ENDPOINT_PATH,
  SETTINGS_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import {
  generateLocalMcpToken,
  UI_BOOTSTRAP_HEADER_NAME,
  UI_CSRF_HEADER_NAME,
  UI_SESSION_COOKIE_NAME,
} from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { updateLocalConfigFile } from "../../src/server/configStore.ts";
import { createDayspliceService } from "../../src/server/service.ts";
import {
  createLogCollector,
  createServerTestHarness,
} from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-settings-route-");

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

async function openUiSessionViaBootstrap(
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

describe("Settings API routes (/api/v1/settings) (#115)", () => {
  it("reads, updates, preserves secrets in 0600 config.json, redacts logs, and persists across server restart without contacting ActivityWatch", async () => {
    const dataDir = harness.createTempDir();
    const configPath = path.join(dataDir, "config.json");
    const awSecret = "settings-test-aw-secret-42";
    const bootstrapSecret = "settings-test-bootstrap-99";
    const mcp = generateLocalMcpToken();

    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          reportingTimeZone: "Europe/Amsterdam",
          activityWatchUrl: "http://127.0.0.1:5691",
          activityWatchApiKey: awSecret,
          mcpTokens: [
            {
              id: "settings-ro",
              label: "Settings Test Token",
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

    const logs = createLogCollector();
    const service = harness.trackService(
      createDayspliceService(
        resolveServerConfig(
          {
            port: 0,
            dataDir,
            serveClient: false,
            uiBootstrapSecret: bootstrapSecret,
            logger: true,
          },
          {},
        ),
        { logStream: logs.stream },
      ),
    );
    const { baseUrl } = await service.start();
    const { cookie, csrfToken } = await openUiSessionViaBootstrap(baseUrl, bootstrapSecret);

    // 1. Authenticated GET returns defaults + read-only service/path info without secrets
    const getRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      headers: { cookie },
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("cache-control")).toBe("no-store");
    const getText = await getRes.text();
    expect(getText).not.toContain(awSecret);
    expect(getText).not.toContain(bootstrapSecret);
    expect(getText).not.toContain(mcp.token);
    expect(getText).not.toContain(mcp.tokenSha256);

    const initial = parseSettingsResponseV1(JSON.parse(getText));
    expect(initial.settings.icons).toEqual(DEFAULT_ICON_SETTINGS_V1);
    expect(initial.service.port).toBeGreaterThan(0);
    expect(initial.service.reportingTimeZone).toBe("Europe/Amsterdam");
    expect(initial.service.activityWatchUrl).toBe("http://127.0.0.1:5691");
    expect(initial.service.hasActivityWatchApiKey).toBe(true);
    expect(initial.service.mcpTokenCount).toBe(1);
    expect(initial.paths.configPath).toBe(configPath);
    expect(initial.paths.configExists).toBe(true);
    expect(initial.paths.configPermissionsOk).toBe(true);

    // 2. PATCH updates icons preferences atomically while keeping secrets intact
    const patchRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      body: JSON.stringify({
        icons: {
          fetchOnline: false,
          source: "duckduckgo",
        },
      }),
    });
    expect(patchRes.status).toBe(200);
    expect(patchRes.headers.get("cache-control")).toBe("no-store");
    const patchText = await patchRes.text();
    expect(patchText).not.toContain(awSecret);
    expect(patchText).not.toContain(mcp.tokenSha256);

    const updated = parseSettingsResponseV1(JSON.parse(patchText));
    expect(updated.settings.icons).toEqual({
      enabled: true,
      fetchOnline: false,
      source: "duckduckgo",
    });

    // Verify 0600 permissions and untouched secret fields on disk
    if (process.platform !== "win32") {
      expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
    }
    const rawDisk = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
    expect(rawDisk["activityWatchApiKey"]).toBe(awSecret);
    expect(rawDisk["reportingTimeZone"]).toBe("Europe/Amsterdam");
    expect(rawDisk["activityWatchUrl"]).toBe("http://127.0.0.1:5691");
    expect(rawDisk["mcpTokens"]).toHaveLength(1);
    expect(rawDisk["icons"]).toEqual({
      fetchOnline: false,
      source: "duckduckgo",
    });

    // 3. External config.json update (e.g. CLI `daysplice config set`) syncs live on next GET
    updateLocalConfigFile(configPath, (existing) => ({
      ...existing,
      icons: {
        ...existing.icons,
        source: "google",
      },
    }));
    const syncedRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      headers: { cookie },
    });
    expect(syncedRes.status).toBe(200);
    const synced = parseSettingsResponseV1(await syncedRes.json());
    expect(synced.settings.icons).toEqual({
      enabled: true,
      fetchOnline: false,
      source: "google",
    });

    // 4. Same-instance service.restart() preserves persisted settings (and reports live bound port)
    const restartedSameInstance = await service.restart();
    const sameInstanceSession = await openUiSessionViaBootstrap(
      restartedSameInstance.baseUrl,
      bootstrapSecret,
    );
    const afterSameRestartRes = await fetch(
      `${restartedSameInstance.baseUrl}${SETTINGS_ENDPOINT_PATH}`,
      { headers: { cookie: sameInstanceSession.cookie } },
    );
    expect(afterSameRestartRes.status).toBe(200);
    const afterSameRestart = parseSettingsResponseV1(await afterSameRestartRes.json());
    expect(afterSameRestart.settings.icons).toEqual({
      enabled: true,
      fetchOnline: false,
      source: "google",
    });
    expect(afterSameRestart.service.port).toBe(restartedSameInstance.port);

    // 5. Restart new server instance on same dataDir and verify persisted settings survive restart
    await service.stop();
    const restarted = harness.trackService(
      createDayspliceService(
        resolveServerConfig(
          {
            port: 0,
            dataDir,
            serveClient: false,
            uiBootstrapSecret: bootstrapSecret,
          },
          {},
        ),
      ),
    );
    const restartedInfo = await restarted.start();
    const restartedSession = await openUiSessionViaBootstrap(
      restartedInfo.baseUrl,
      bootstrapSecret,
    );
    const afterRestartRes = await fetch(`${restartedInfo.baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      headers: { cookie: restartedSession.cookie },
    });
    expect(afterRestartRes.status).toBe(200);
    const afterRestart = parseSettingsResponseV1(await afterRestartRes.json());
    expect(afterRestart.settings.icons).toEqual({
      enabled: true,
      fetchOnline: false,
      source: "google",
    });

    // Verify server logs never contain secrets
    const allLogs = logs.getText();
    expect(allLogs).not.toContain(awSecret);
    expect(allLogs).not.toContain(bootstrapSecret);
    expect(allLogs).not.toContain(mcp.token);
    expect(allLogs).not.toContain(mcp.tokenSha256);
  });

  it("enforces UI session, CSRF, Origin, method allowlist, MCP 403 rejection, and strict 400 validation", async () => {
    const dataDir = harness.createTempDir();
    const bootstrapSecret = "settings-auth-bootstrap-11";
    const mcp = generateLocalMcpToken();

    const service = harness.trackService(
      createDayspliceService({
        port: 0,
        dataDir,
        serveClient: false,
        uiBootstrapSecret: bootstrapSecret,
        mcpTokens: [
          {
            id: "settings-mcp",
            label: "MCP Test",
            tokenSha256: mcp.tokenSha256,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
          },
        ],
      }),
    );
    const { baseUrl } = await service.start();
    const { cookie, csrfToken } = await openUiSessionViaBootstrap(baseUrl, bootstrapSecret);

    // Anonymous GET and PATCH -> 401
    expect((await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`)).status).toBe(401);
    const anonPatch = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(anonPatch.status).toBe(401);

    // MCP Bearer token -> 403 on GET and PATCH
    const mcpGet = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      headers: { authorization: `Bearer ${mcp.token}` },
    });
    expect(mcpGet.status).toBe(403);
    const mcpPatch = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        authorization: `Bearer ${mcp.token}`,
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(mcpPatch.status).toBe(403);

    // Missing Origin or cross-origin Origin on PATCH -> 403
    const noOrigin = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        cookie,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(noOrigin.status).toBe(403);

    const badOrigin = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: "https://evil.example.test",
        cookie,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(badOrigin.status).toBe(403);

    // Missing or invalid CSRF token -> 401 unauthorized
    const noCsrf = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie,
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(noCsrf.status).toBe(401);

    const wrongCsrf = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie,
        [UI_CSRF_HEADER_NAME]: "wrong-csrf-token",
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(wrongCsrf.status).toBe(401);

    // Disallowed HTTP methods -> 405 with Allow header
    for (const method of ["POST", "PUT", "DELETE"] as const) {
      const badMethod = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
        method,
        headers: {
          origin: baseUrl,
          cookie,
          [UI_CSRF_HEADER_NAME]: csrfToken,
        },
      });
      expect(badMethod.status).toBe(405);
      expect(badMethod.headers.get("allow")).toBe("GET, HEAD, PATCH");
    }

    // Forbidden sensitive / startup-only / unknown / empty payloads -> 400
    for (const badBody of [
      {},
      { icons: {} },
      { mcpTokens: [] },
      { activityWatchApiKey: "injected-secret" },
      { uiBootstrapSecret: "injected-bootstrap" },
      { reportingTimeZone: "UTC" },
      { activityWatchUrl: "http://127.0.0.1:5600" },
      { executablePath: "/usr/bin/env" },
      { icons: { source: "evil" } },
      { icons: { fetchOnline: "false" } },
    ]) {
      const res = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: baseUrl,
          cookie,
          [UI_CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify(badBody),
      });
      expect(res.status).toBe(400);
      const err = parseApiErrorResponseV1(await res.json());
      expect(err.code).toBe("invalid-request");
    }
  });

  it("refuses PATCH safely and surfaces permission warnings when config.json has broad permissions", async () => {
    if (process.platform === "win32") {
      return;
    }
    const dataDir = harness.createTempDir();
    const bootstrapSecret = "settings-perms-bootstrap-12";

    const service = harness.trackService(
      createDayspliceService({
        port: 0,
        dataDir,
        serveClient: false,
        uiBootstrapSecret: bootstrapSecret,
      }),
    );
    const { baseUrl } = await service.start();
    const { cookie, csrfToken } = await openUiSessionViaBootstrap(baseUrl, bootstrapSecret);

    // Create a world-readable config.json after startup (explicit chmod defeats strict process umask)
    const configPath = path.join(dataDir, "config.json");
    fs.writeFileSync(configPath, '{"icons":{"fetchOnline":true}}\n', { mode: 0o644 });
    fs.chmodSync(configPath, 0o644);

    const getRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      headers: { cookie },
    });
    expect(getRes.status).toBe(200);
    const inspected = parseSettingsResponseV1(await getRes.json());
    expect(inspected.paths.configPermissionsOk).toBe(false);
    expect(inspected.paths.configPermissionWarning).toMatch(/chmod 600/);

    const patchRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(patchRes.status).toBe(500);
    const err = parseApiErrorResponseV1(await patchRes.json());
    expect(err.code).toBe("internal-error");
    expect(err.message).toMatch(/safety checks/i);
    // File was not overwritten
    expect(fs.readFileSync(configPath, "utf8")).toContain('"fetchOnline":true');

    // Symlinked config.json is also refused safely without modifying target
    const symlinkTarget = path.join(harness.createTempDir(), "real-target.json");
    fs.writeFileSync(symlinkTarget, '{"icons":{"fetchOnline":true}}\n', { mode: 0o600 });
    fs.unlinkSync(configPath);
    fs.symlinkSync(symlinkTarget, configPath);

    const symlinkGet = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      headers: { cookie },
    });
    expect(symlinkGet.status).toBe(200);
    const symlinkInspected = parseSettingsResponseV1(await symlinkGet.json());
    expect(symlinkInspected.paths.configPermissionsOk).toBe(false);
    expect(symlinkInspected.paths.configPermissionWarning).toMatch(/symbolic link/i);

    const symlinkPatch = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(symlinkPatch.status).toBe(500);
    expect(fs.readFileSync(symlinkTarget, "utf8")).toContain('"fetchOnline":true');
  });

  it("preserves environment icon override precedence during live config.json sync and partial PATCH", async () => {
    const dataDir = harness.createTempDir();
    const configPath = path.join(dataDir, "config.json");
    const bootstrapSecret = "settings-env-precedence-13";
    const resolvedConfig = resolveServerConfig(
      {
        port: 0,
        dataDir,
        serveClient: false,
        uiBootstrapSecret: bootstrapSecret,
      },
      { DAYSPLICE_ICONS_FETCH_ONLINE: "false" },
    );

    const service = harness.trackService(createDayspliceService(resolvedConfig));
    const { baseUrl } = await service.start();
    const { cookie, csrfToken } = await openUiSessionViaBootstrap(baseUrl, bootstrapSecret);

    // External CLI sets only icons.source; env DAYSPLICE_ICONS_FETCH_ONLINE=false must remain effective
    updateLocalConfigFile(configPath, (existing) => ({
      ...existing,
      icons: { ...existing.icons, source: "duckduckgo" },
    }));

    const syncedRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      headers: { cookie },
    });
    expect(syncedRes.status).toBe(200);
    const synced = parseSettingsResponseV1(await syncedRes.json());
    expect(synced.settings.icons).toEqual({
      enabled: true,
      fetchOnline: false,
      source: "duckduckgo",
    });

    // Partial PATCH changing only source keeps env-pinned fetchOnline=false effective and does not clobber config.json
    const patchRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      body: JSON.stringify({ icons: { source: "google" } }),
    });
    expect(patchRes.status).toBe(200);
    const patched = parseSettingsResponseV1(await patchRes.json());
    expect(patched.settings.icons).toEqual({
      enabled: true,
      fetchOnline: false,
      source: "google",
    });
    const rawDisk = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
      icons?: Record<string, unknown>;
    };
    expect(rawDisk.icons).toEqual({ source: "google" });
  });

  it("persists review.foldGapsUnderSeconds, syncs live from config.json, and refuses 61 and 2.5 with a range message (#163)", async () => {
    const dataDir = harness.createTempDir();
    const configPath = path.join(dataDir, "config.json");
    const bootstrapSecret = "settings-review-bootstrap-163";

    const service = harness.trackService(
      createDayspliceService(
        resolveServerConfig(
          {
            port: 0,
            dataDir,
            serveClient: false,
            uiBootstrapSecret: bootstrapSecret,
          },
          {},
        ),
      ),
    );
    const { baseUrl } = await service.start();
    const { cookie, csrfToken } = await openUiSessionViaBootstrap(baseUrl, bootstrapSecret);

    // Default is 1 second
    const initialRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, { headers: { cookie } });
    expect(initialRes.status).toBe(200);
    expect(parseSettingsResponseV1(await initialRes.json()).settings.review).toEqual(
      DEFAULT_REVIEW_SETTINGS_V1,
    );

    // PATCH changes to 10 seconds and persists to 0600 config.json
    const patchRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      body: JSON.stringify({ review: { foldGapsUnderSeconds: 10 } }),
    });
    expect(patchRes.status).toBe(200);
    expect(parseSettingsResponseV1(await patchRes.json()).settings.review).toEqual({
      foldGapsUnderSeconds: 10,
    });
    expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).toEqual({
      review: { foldGapsUnderSeconds: 10 },
    });

    // Out-of-range and fractional values are refused with a clear range message and keep 10 saved
    for (const badValue of [61, 2.5, -1]) {
      const badRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
        method: "PATCH",
        headers: {
          "content-type": "application/json",
          origin: baseUrl,
          cookie,
          [UI_CSRF_HEADER_NAME]: csrfToken,
        },
        body: JSON.stringify({ review: { foldGapsUnderSeconds: badValue } }),
      });
      expect(badRes.status).toBe(400);
      const err = parseApiErrorResponseV1(await badRes.json());
      expect(err.code).toBe("invalid-request");
      expect(err.message).toMatch(/whole number of seconds from 0 to 60/i);
    }

    const afterBadRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, { headers: { cookie } });
    expect(parseSettingsResponseV1(await afterBadRes.json()).settings.review).toEqual({
      foldGapsUnderSeconds: 10,
    });

    // External CLI update to 0 syncs live on next GET without clobbering on unrelated icon PATCH
    updateLocalConfigFile(configPath, (existing) => ({
      ...existing,
      review: { foldGapsUnderSeconds: 0 },
    }));
    const syncedRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, { headers: { cookie } });
    expect(parseSettingsResponseV1(await syncedRes.json()).settings.review).toEqual({
      foldGapsUnderSeconds: 0,
    });

    const iconPatchRes = await fetch(`${baseUrl}${SETTINGS_ENDPOINT_PATH}`, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        origin: baseUrl,
        cookie,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      body: JSON.stringify({ icons: { fetchOnline: false } }),
    });
    expect(iconPatchRes.status).toBe(200);
    const afterIconPatch = parseSettingsResponseV1(await iconPatchRes.json());
    expect(afterIconPatch.settings.review).toEqual({ foldGapsUnderSeconds: 0 });
    expect(afterIconPatch.settings.icons.fetchOnline).toBe(false);
  });
});
