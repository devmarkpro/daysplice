import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MCP_READ_SCOPES,
  DEVICE_ACTIVITY_ENDPOINT_PATH,
  DEVICES_ENDPOINT_PATH,
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_RULES_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  MCP_ACTIVITY_ENDPOINT_PATH,
  MCP_CAPABILITIES_ENDPOINT_PATH,
  MCP_CATEGORIES_ENDPOINT_PATH,
  MCP_DEVICES_ENDPOINT_PATH,
  MCP_PROJECTS_ENDPOINT_PATH,
  MCP_REPORT_SUMMARY_ENDPOINT_PATH,
  MCP_RULES_ENDPOINT_PATH,
  MCP_TIMELINE_ENDPOINT_PATH,
  parseApiErrorResponseV1,
  parseMcpCapabilitiesResponseV1,
  REPORTS_SUMMARY_ENDPOINT_PATH,
  SESSION_ENDPOINT_PATH,
  TIMELINE_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import {
  computeMcpTokenSha256Hex,
  generateLocalMcpToken,
  UI_BOOTSTRAP_HEADER_NAME,
  UI_CSRF_HEADER_NAME,
} from "../../src/server/auth/index.ts";
import { resolveServerConfig, toPublicServerConfig } from "../../src/server/config.ts";
import { createDayspliceService } from "../../src/server/service.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import {
  createLogCollector,
  createServerTestHarness,
  makeStandardAwBuckets,
  sendRawHttpRequest,
} from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-mcp-routes-");

afterEach(async () => {
  await harness.cleanup();
});

describe("Fastify /api/v1/mcp/* token authentication, scope enforcement, and forgery resistance (#23)", () => {
  it("enforces owner-only config.json permissions for mcpTokens and strips secrets/hashes from public config", () => {
    const dir = harness.createTempDir();
    const { token, tokenSha256 } = generateLocalMcpToken();
    const configPath = path.join(dir, "config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        reportingTimeZone: "UTC",
        mcpTokens: [
          {
            id: "local-hash-token",
            label: "Local Hashed Token",
            tokenSha256,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
          },
        ],
      }),
      { mode: 0o600 },
    );

    if (process.platform !== "win32") {
      fs.chmodSync(configPath, 0o644);
      expect(() =>
        resolveServerConfig({ dataDir: dir, localConfigPath: configPath }, {}, dir),
      ).toThrow(/chmod 600/);
      fs.chmodSync(configPath, 0o600);
    }

    const resolved = resolveServerConfig({ dataDir: dir, localConfigPath: configPath }, {}, dir);
    expect(resolved.mcpTokens).toHaveLength(1);
    expect(resolved.mcpTokens[0]?.tokenSha256).toBe(tokenSha256);

    const publicConfig = toPublicServerConfig(resolved);
    expect(publicConfig.mcpTokenCount).toBe(1);
    expect(JSON.stringify(publicConfig)).not.toContain(token);
    expect(JSON.stringify(publicConfig)).not.toContain(tokenSha256);

    // Isolate env-token checks in a fresh empty directory (no config.json present)
    const emptyDir = harness.createTempDir();
    const envToken = generateLocalMcpToken();
    const envResolved = resolveServerConfig(
      { dataDir: emptyDir },
      { DAYSPLICE_MCP_TOKEN: envToken.token },
      emptyDir,
    );
    expect(envResolved.mcpTokens).toHaveLength(1);
    expect(envResolved.mcpTokens[0]?.id).toBe("env-local");
    expect(envResolved.mcpTokens[0]?.tokenSha256).toBe(envToken.tokenSha256);
    expect(envResolved.mcpTokens[0]?.scopes).toEqual(
      [...DEFAULT_MCP_READ_SCOPES].sort((a, b) => a.localeCompare(b)),
    );

    // Duplicate token digest across config.json and DAYSPLICE_MCP_TOKEN fails fast
    expect(() =>
      resolveServerConfig({ dataDir: dir }, { DAYSPLICE_MCP_TOKEN: token }, dir),
    ).toThrow(/Duplicate MCP token secret digest/);

    // Non-ASCII configured secret is rejected (matches Bearer parser printable-ASCII rule)
    expect(() =>
      resolveServerConfig(
        {
          dataDir: emptyDir,
          mcpTokens: [
            {
              id: "non-ascii",
              label: "Non ASCII",
              token: "dsp_mcp_é0123456789abcdefghijklmnopqrstuvwxyz",
              scopes: ["read:devices"],
            },
          ],
        },
        {},
        emptyDir,
      ),
    ).toThrow(/printable ASCII/);

    // Unknown scope in DAYSPLICE_MCP_SCOPES fails fast
    expect(() =>
      resolveServerConfig(
        { dataDir: emptyDir },
        { DAYSPLICE_MCP_TOKEN: envToken.token, DAYSPLICE_MCP_SCOPES: "read:devices,write:entries" },
        emptyDir,
      ),
    ).toThrow(/Invalid MCP scope/);

    // Symlinked config.json is rejected (O_NOFOLLOW)
    if (process.platform !== "win32") {
      const symlinkPath = path.join(emptyDir, "symlink-config.json");
      fs.symlinkSync(configPath, symlinkPath);
      expect(() =>
        resolveServerConfig({ dataDir: emptyDir, localConfigPath: symlinkPath }, {}, emptyDir),
      ).toThrow(/symbolic link/);
    }
  });

  it("rejects missing, malformed, tampered, expired, revoked, and zero-configured tokens with 401", async () => {
    const fakeAw = await harness.createFakeAw({
      buckets: makeStandardAwBuckets("work-laptop"),
    });
    const fixedNow = new Date("2026-03-10T12:00:00.000Z");

    // 1. Zero tokens configured
    const noTokenApp = harness.trackApp(
      await createApp(
        resolveServerConfig({
          dataDir: harness.createTempDir(),
          serveClient: false,
          reportingTimeZone: "UTC",
          activityWatchUrl: fakeAw.url,
          mcpTokens: [],
          now: () => fixedNow,
        }),
      ),
    );
    const noTokenRes = await noTokenApp.inject({
      method: "GET",
      url: MCP_CAPABILITIES_ENDPOINT_PATH,
      headers: {
        host: "127.0.0.1:43110",
        authorization: `Bearer ${generateLocalMcpToken().token}`,
      },
    });
    expect(noTokenRes.statusCode).toBe(401);
    expect(parseApiErrorResponseV1(noTokenRes.json()).code).toBe("unauthorized");

    // 2. Active, expired, and revoked tokens
    const active = generateLocalMcpToken();
    const expired = generateLocalMcpToken();
    const revoked = generateLocalMcpToken();

    const app = harness.trackApp(
      await createApp(
        resolveServerConfig({
          dataDir: harness.createTempDir(),
          serveClient: false,
          reportingTimeZone: "UTC",
          activityWatchUrl: fakeAw.url,
          now: () => fixedNow,
          mcpTokens: [
            {
              id: "active",
              label: "Active",
              tokenSha256: active.tokenSha256,
              scopes: ["read:devices"],
            },
            {
              id: "expired",
              label: "Expired",
              tokenSha256: expired.tokenSha256,
              scopes: ["read:devices"],
              expiresAt: "2026-03-10T11:59:59.000Z",
            },
            {
              id: "revoked",
              label: "Revoked",
              tokenSha256: revoked.tokenSha256,
              scopes: ["read:devices"],
              revoked: true,
            },
          ],
        }),
      ),
    );

    const flippedLastChar =
      active.token.slice(0, -1) + (active.token.endsWith("A") ? "B" : "A");

    for (const badAuth of [
      undefined,
      "",
      "Basic dXNlcjpwYXNz",
      active.token,
      `Bearer ${active.token.slice(0, 12)}`,
      `Bearer ${flippedLastChar}`,
      `Bearer ${expired.token}`,
      `Bearer ${revoked.token}`,
    ]) {
      const res = await app.inject({
        method: "GET",
        url: MCP_DEVICES_ENDPOINT_PATH,
        headers: {
          host: "127.0.0.1:43110",
          ...(badAuth !== undefined ? { authorization: badAuth } : {}),
        },
      });
      expect(res.statusCode).toBe(401);
      expect(res.headers["cache-control"]).toBe("no-store");
      expect(parseApiErrorResponseV1(res.json()).code).toBe("unauthorized");
    }

    // Unauthenticated probe of unknown /api/v1/mcp/* path returns 401 rather than 404
    const unknownProbe = await app.inject({
      method: "GET",
      url: "/api/v1/mcp/does-not-exist",
      headers: { host: "127.0.0.1:43110" },
    });
    expect(unknownProbe.statusCode).toBe(401);

    // Rejected requests never touched ActivityWatch
    expect(fakeAw.requests).toHaveLength(0);
  });

  it("enforces narrow user-granted scopes, blocks forged scope headers/params, blocks route confusion on non-MCP and UI routes, and redacts logs", async () => {
    const privateTitle = "Top Secret Merger Spreadsheet";
    const privateUrl = "https://docs.example.test/private/merger-42";
    const privateNote = "Confidential board feedback";
    const privatePattern = "Secret Merger";

    const fakeAw = await harness.createFakeAw({
      buckets: {
        ...makeStandardAwBuckets("work-laptop"),
        "aw-watcher-web-chrome_work-laptop": {
          id: "aw-watcher-web-chrome_work-laptop",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "work-laptop",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_work-laptop": [
          {
            id: 1,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 1800,
            data: { app: "Google Chrome", title: privateTitle },
          },
        ],
        "aw-watcher-afk_work-laptop": [
          {
            id: 2,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
        ],
        "aw-watcher-web-chrome_work-laptop": [
          {
            id: 3,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 1800,
            data: { url: privateUrl, title: privateTitle, incognito: false },
          },
        ],
      },
    });

    const repo = createInMemoryTimelineRepository({
      now: () => new Date("2026-03-09T12:00:00.000Z"),
    });
    const proj = repo.createProject({ name: "Atlas", color: "indigo" });
    repo.createEntry({
      deviceId: "work-laptop",
      label: "Board prep",
      note: privateNote,
      start: "2026-03-09T10:00:00.000Z",
      end: "2026-03-09T10:30:00.000Z",
      projectId: proj.project?.id ?? null,
    });
    repo.replaceRules({
      expectedRevision: repo.listRules().revision,
      rules: [
        {
          id: "rule-atlas-docs",
          name: "Atlas Docs Rule",
          enabled: true,
          priority: 1,
          matchMode: "all",
          conditions: [{ field: "title", operator: "contains", value: privatePattern }],
          projectId: proj.project?.id ?? null,
          categoryId: null,
        },
      ],
    });

    const narrowToken = generateLocalMcpToken();
    const customNonPrefixedToken = "custom-non-prefixed-local-mcp-token-0123456789abcdef";
    const fullReadToken = generateLocalMcpToken();
    const bootstrapSecret = "ui-bootstrap-secret-for-mcp-route-test-123456";
    const logs = createLogCollector();

    const service = harness.trackService(
      createDayspliceService(
        {
          port: 0,
          dataDir: harness.createTempDir(),
          serveClient: false,
          reportingTimeZone: "UTC",
          activityWatchUrl: fakeAw.url,
          uiBootstrapSecret: bootstrapSecret,
          logger: true,
          mcpTokens: [
            {
              id: "narrow-devices-only",
              label: "Devices Only",
              tokenSha256: narrowToken.tokenSha256,
              scopes: ["read:devices"],
            },
            {
              id: "custom-no-prefix",
              label: "Custom Token",
              tokenSha256: computeMcpTokenSha256Hex(customNonPrefixedToken),
              scopes: [...DEFAULT_MCP_READ_SCOPES],
            },
            {
              id: "full-readonly",
              label: "Default Readonly",
              tokenSha256: fullReadToken.tokenSha256,
              scopes: [...DEFAULT_MCP_READ_SCOPES],
            },
          ],
        },
        {
          logStream: logs.stream,
          timelineRepository: repo,
        },
      ),
    );

    const { port, baseUrl } = await service.start();
    const host = `127.0.0.1:${String(port)}`;

    // 1. Narrow token accesses capabilities & devices, blocked with 403 on all other MCP routes
    const capRes = await sendRawHttpRequest({
      port,
      path: MCP_CAPABILITIES_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${narrowToken.token}` },
    });
    expect(capRes.statusCode).toBe(200);
    expect(parseMcpCapabilitiesResponseV1(JSON.parse(capRes.body)).grantedScopes).toEqual([
      "read:devices",
    ]);

    const devRes = await sendRawHttpRequest({
      port,
      path: MCP_DEVICES_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${narrowToken.token}` },
    });
    expect(devRes.statusCode).toBe(200);

    for (const restrictedPath of [
      `${MCP_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
      `${MCP_TIMELINE_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
      MCP_PROJECTS_ENDPOINT_PATH,
      MCP_CATEGORIES_ENDPOINT_PATH,
      MCP_RULES_ENDPOINT_PATH,
      `${MCP_REPORT_SUMMARY_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
    ]) {
      const res = await sendRawHttpRequest({
        port,
        path: restrictedPath,
        headers: { host, authorization: `Bearer ${narrowToken.token}` },
      });
      expect(res.statusCode).toBe(403);
      expect(parseApiErrorResponseV1(JSON.parse(res.body)).code).toBe("forbidden");
    }

    // 2. Forged scope-override headers rejected with 403
    for (const forgedHeader of [
      "x-daysplice-scopes",
      "x-mcp-scopes",
      "x-daysplice-include-sensitive",
      "x-daysplice-redact",
    ]) {
      const res = await sendRawHttpRequest({
        port,
        path: `${MCP_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
        headers: {
          host,
          authorization: `Bearer ${fullReadToken.token}`,
          [forgedHeader]: "read:titles,read:urls,read:notes,read:rule-patterns",
        },
      });
      expect(res.statusCode).toBe(403);
      expect(parseApiErrorResponseV1(JSON.parse(res.body)).code).toBe("forbidden");
    }

    // 3. Forged query parameters and oversized ranges rejected with 400
    for (const badPath of [
      `${MCP_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09&includeTitles=true`,
      `${MCP_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09&scopes=read:titles`,
      `${MCP_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09&limit=500`,
      `${MCP_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&start=2026-03-01T00:00:00.000Z&end=2026-03-16T00:00:00.000Z`,
      `${MCP_RULES_ENDPOINT_PATH}?includePatterns=true`,
      `${MCP_CAPABILITIES_ENDPOINT_PATH}?expand=all`,
    ]) {
      const res = await sendRawHttpRequest({
        port,
        path: badPath,
        headers: { host, authorization: `Bearer ${fullReadToken.token}` },
      });
      expect(res.statusCode).toBe(400);
      expect(parseApiErrorResponseV1(JSON.parse(res.body)).code).toBe("invalid-request");
    }

    // 4. Route confusion: MCP tokens (both dsp_mcp_ prefixed AND custom non-prefixed) are blocked on ALL non-MCP API routes,
    // even with a valid loopback Origin and an active UI session cookie + CSRF token
    const uiSessionRes = await sendRawHttpRequest({
      port,
      path: SESSION_ENDPOINT_PATH,
      method: "POST",
      headers: {
        host,
        origin: baseUrl,
        [UI_BOOTSTRAP_HEADER_NAME]: bootstrapSecret,
      },
    });
    expect(uiSessionRes.statusCode).toBe(200);
    const cookieHeader = String(uiSessionRes.headers["set-cookie"]?.[0] ?? "").split(";")[0] ?? "";
    const csrfToken = (JSON.parse(uiSessionRes.body) as { csrfToken: string }).csrfToken;

    for (const tokenCandidate of [fullReadToken.token, customNonPrefixedToken]) {
      for (const nonMcpPath of [
        DEVICES_ENDPOINT_PATH,
        `${DEVICE_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&start=2026-03-09T00:00:00.000Z&end=2026-03-10T00:00:00.000Z`,
        `${TIMELINE_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
        `${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
        EDIT_RULES_ENDPOINT_PATH,
        `${REPORTS_SUMMARY_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
        SESSION_ENDPOINT_PATH,
      ]) {
        const res = await sendRawHttpRequest({
          port,
          path: nonMcpPath,
          headers: {
            host,
            origin: baseUrl,
            cookie: cookieHeader,
            authorization: `Bearer ${tokenCandidate}`,
          },
        });
        expect(res.statusCode).toBe(403);
        expect(parseApiErrorResponseV1(JSON.parse(res.body)).code).toBe("forbidden");
      }

      // UI mutation route with valid Origin + cookie + CSRF + MCP token -> 403
      const mutRes = await sendRawHttpRequest({
        port,
        path: EDIT_ENTRIES_ENDPOINT_PATH,
        method: "POST",
        headers: {
          host,
          origin: baseUrl,
          cookie: cookieHeader,
          [UI_CSRF_HEADER_NAME]: csrfToken,
          authorization: `Bearer ${tokenCandidate}`,
          "content-type": "application/json",
        },
      });
      expect(mutRes.statusCode).toBe(403);
    }

    // 5. Non-GET/HEAD methods on /api/v1/mcp/* (including percent-encoded paths) -> 405
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await sendRawHttpRequest({
        port,
        path: MCP_TIMELINE_ENDPOINT_PATH,
        method,
        headers: {
          host,
          origin: baseUrl,
          authorization: `Bearer ${fullReadToken.token}`,
        },
      });
      expect(res.statusCode).toBe(405);
      expect(res.headers["allow"]).toBe("GET, HEAD");
    }

    const encodedPost = await sendRawHttpRequest({
      port,
      path: "/%61pi/v1/mcp/rules",
      method: "PUT",
      headers: { host, authorization: `Bearer ${fullReadToken.token}` },
    });
    expect(encodedPost.statusCode).toBe(405);

    // 6. Cross-origin, hostile Host, malformed percent-encoding, dot-segment traversal, and duplicate/whitespace Authorization bypass checks
    const crossOrigin = await sendRawHttpRequest({
      port,
      path: MCP_CAPABILITIES_ENDPOINT_PATH,
      headers: {
        host,
        origin: "https://evil.example",
        authorization: `Bearer ${fullReadToken.token}`,
      },
    });
    expect(crossOrigin.statusCode).toBe(403);

    const badPctPath = await sendRawHttpRequest({
      port,
      path: "/api/v1/mcp/%ZZ",
      headers: { host, authorization: `Bearer ${fullReadToken.token}` },
    });
    expect(badPctPath.statusCode).toBe(400);
    expect(badPctPath.headers["cache-control"]).toBe("no-store");
    expect(parseApiErrorResponseV1(JSON.parse(badPctPath.body)).code).toBe("invalid-request");

    // Encoded non-MCP API path with malformed query still enforces MCP route isolation (403)
    const encodedNonMcpWithBadQuery = await sendRawHttpRequest({
      port,
      path: "/%61pi/v1/timeline?foo=%ZZ",
      headers: { host, authorization: `Bearer ${fullReadToken.token}` },
    });
    expect(encodedNonMcpWithBadQuery.statusCode).toBe(403);
    expect(encodedNonMcpWithBadQuery.headers["cache-control"]).toBe("no-store");
    expect(parseApiErrorResponseV1(JSON.parse(encodedNonMcpWithBadQuery.body)).code).toBe(
      "forbidden",
    );

    const dotSegmentRouteConfusion = await sendRawHttpRequest({
      port,
      path: "/api/v1/mcp/..%2ftimeline?deviceId=work-laptop&date=2026-03-09",
      headers: { host, authorization: `Bearer ${fullReadToken.token}` },
    });
    expect(dotSegmentRouteConfusion.statusCode).toBe(403);

    for (const trickyAuth of [
      `Bearer  ${customNonPrefixedToken}`,
      `Bearer ${customNonPrefixedToken}, Bearer decoy`,
    ]) {
      const trickyRes = await sendRawHttpRequest({
        port,
        path: `${TIMELINE_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
        headers: { host, authorization: trickyAuth },
      });
      expect(trickyRes.statusCode).toBe(403);
      expect(parseApiErrorResponseV1(JSON.parse(trickyRes.body)).code).toBe("forbidden");
    }

    // 7. Execute a valid MCP read and verify Fastify logs never contain tokens, hashes, or private data
    const validActivity = await sendRawHttpRequest({
      port,
      path: `${MCP_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09`,
      headers: { host, authorization: `Bearer ${fullReadToken.token}` },
    });
    expect(validActivity.statusCode).toBe(200);
    expect(validActivity.body).not.toContain(privateTitle);
    expect(validActivity.body).not.toContain(privateUrl);
    expect(validActivity.body).not.toContain(privatePattern);

    const logText = logs.getText();
    expect(logText.length).toBeGreaterThan(0);
    expect(logText).not.toContain(fullReadToken.token);
    expect(logText).not.toContain(fullReadToken.tokenSha256);
    expect(logText).not.toContain(narrowToken.token);
    expect(logText).not.toContain(customNonPrefixedToken);
    expect(logText).not.toContain(privateTitle);
    expect(logText).not.toContain(privateUrl);
    expect(logText).not.toContain(privateNote);
    expect(logText).not.toContain(privatePattern);
  });

  it("enforces the 336-hour MCP range cap even with a 30-day ActivityWatch adapter limit and enforces the 256 KiB response byte limit server-side (413)", async () => {
    const fakeAw = await harness.createFakeAw({
      buckets: makeStandardAwBuckets("work-laptop"),
      eventsByBucket: {
        "aw-watcher-window_work-laptop": [
          {
            id: 1,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 600,
            data: { app: "Code Studio", title: "file.ts" },
          },
        ],
        "aw-watcher-afk_work-laptop": [
          {
            id: 2,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 600,
            data: { status: "not-afk" },
          },
        ],
      },
    });

    const repo = createInMemoryTimelineRepository({
      now: () => new Date("2026-03-09T12:00:00.000Z"),
    });
    // Create 90 non-overlapping 5-minute entries with 3,500-char notes (~315 KiB serialized when read:notes is granted)
    const bigNote = "N".repeat(3500);
    for (let i = 0; i < 90; i += 1) {
      const startMs = Date.parse("2026-03-09T00:00:00.000Z") + i * 5 * 60 * 1000;
      repo.createEntry({
        deviceId: "work-laptop",
        label: `Dense block ${String(i)}`,
        note: bigNote,
        start: new Date(startMs).toISOString(),
        end: new Date(startMs + 4 * 60 * 1000).toISOString(),
      });
    }

    const token = generateLocalMcpToken();
    const app = harness.trackApp(
      await createApp(
        resolveServerConfig({
          dataDir: harness.createTempDir(),
          serveClient: false,
          reportingTimeZone: "UTC",
          activityWatchUrl: fakeAw.url,
          activityWatch: {
            maxRangeMs: 30 * 24 * 60 * 60 * 1000,
          },
          mcpTokens: [
            {
              id: "wide-test",
              label: "Wide Range & Size Test",
              tokenSha256: token.tokenSha256,
              scopes: [...DEFAULT_MCP_READ_SCOPES, "read:notes"],
            },
          ],
        }),
        { timelineRepository: repo },
      ),
    );

    // 20-day query rejected with 400 even when ActivityWatch maxRangeMs is 30 days
    for (const pathWith20Days of [
      `${MCP_ACTIVITY_ENDPOINT_PATH}?deviceId=work-laptop&start=2026-03-01T00:00:00.000Z&end=2026-03-21T00:00:00.000Z`,
      `${MCP_TIMELINE_ENDPOINT_PATH}?deviceId=work-laptop&start=2026-03-01T00:00:00.000Z&end=2026-03-21T00:00:00.000Z`,
      `${MCP_REPORT_SUMMARY_ENDPOINT_PATH}?deviceId=work-laptop&start=2026-03-01T00:00:00.000Z&end=2026-03-21T00:00:00.000Z`,
    ]) {
      const res = await app.inject({
        method: "GET",
        url: pathWith20Days,
        headers: { host: "127.0.0.1:43110", authorization: `Bearer ${token.token}` },
      });
      expect(res.statusCode).toBe(400);
      expect(parseApiErrorResponseV1(res.json()).code).toBe("invalid-request");
    }

    // Oversized >256 KiB payload is rejected server-side with 413 response-too-large
    const oversized = await app.inject({
      method: "GET",
      url: `${MCP_TIMELINE_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09&limit=100`,
      headers: { host: "127.0.0.1:43110", authorization: `Bearer ${token.token}` },
    });
    expect(oversized.statusCode).toBe(413);
    expect(parseApiErrorResponseV1(oversized.json()).code).toBe("response-too-large");

    // Narrowing limit returns 200 within the 256 KiB budget
    const narrowed = await app.inject({
      method: "GET",
      url: `${MCP_TIMELINE_ENDPOINT_PATH}?deviceId=work-laptop&date=2026-03-09&limit=5`,
      headers: { host: "127.0.0.1:43110", authorization: `Bearer ${token.token}` },
    });
    expect(narrowed.statusCode).toBe(200);
  });
});
