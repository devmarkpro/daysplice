import { PassThrough } from "node:stream";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import {
  AI_PROVIDERS_ENDPOINT_PATH,
  buildAiProviderTestEndpointPath,
  parseAiProvidersResponseV1,
  parseAiProviderTestResponseV1,
  SESSION_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { createAiService } from "../../src/server/ai/index.ts";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createDayspliceService } from "../../src/server/service.ts";
import type { ActivityWatchAdapter } from "../../src/server/activitywatch/index.ts";
import { createFakeAiCliExecutable } from "../helpers/fakeAiCli.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createFailOnUseAwAdapter(): ActivityWatchAdapter {
  return {
    async discoverDevices() {
      throw new Error("ActivityWatch must never be contacted by AI provider routes in #105.");
    },
    async readDeviceActivity() {
      throw new Error("ActivityWatch must never be contacted by AI provider routes in #105.");
    },
    async readDeviceEvidence() {
      throw new Error("ActivityWatch must never be contacted by AI provider routes in #105.");
    },
  };
}

function extractSessionCookie(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (raw === undefined) {
    throw new Error("Missing Set-Cookie header");
  }
  return raw.split(";")[0] ?? "";
}

describe("authenticated UI-only /api/v1/ai/* routes (#105)", () => {
  it("enforces UI-session/CSRF/Origin/MCP isolation, blocks browser executablePath, persists 0600 config across restart, and never touches ActivityWatch or logs raw stderr", async () => {
    const dir = makeTempDir("daysplice-ai-routes-");
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const configPath = path.join(dataDir, "config.json");

    const okExe = createFakeAiCliExecutable(dir, "fake-claude", {
      provider: "claude",
      scenario: "ok",
      version: "2.1.358",
    });
    const secretStderr = "SECRET_STDERR_MUST_NEVER_BE_LOGGED_999";
    const errExe = createFakeAiCliExecutable(dir, "fake-codex", {
      provider: "codex",
      scenario: "auth-error",
      version: "0.180.0",
      secretStderrSentinel: secretStderr,
    });

    const initialConfig = {
      reportingTimeZone: "UTC",
      activityWatchApiKey: "aw-keep-me",
      mcpTokens: [
        {
          id: "local-ro",
          label: "Read-only test",
          tokenSha256: "a".repeat(64),
          scopes: ["read:devices"],
        },
      ],
      ai: {
        providers: {
          claude: { executablePath: okExe, allowedModels: ["custom-claude-model"] },
          codex: { executablePath: errExe },
        },
      },
    };
    fs.writeFileSync(configPath, `${JSON.stringify(initialConfig, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });

    const logStream = new PassThrough();
    const logChunks: string[] = [];
    logStream.on("data", (chunk: Buffer) => logChunks.push(chunk.toString("utf8")));

    const bootstrapSecret = "ai-routes-test-bootstrap-secret-42";
    const config = resolveServerConfig({
      dataDir,
      serveClient: false,
      logger: true,
      uiBootstrapSecret: bootstrapSecret,
      mcpTokens: [
        {
          id: "mcp-test",
          label: "MCP Test",
          token: "dsp_mcp_test_token_value_1234567890",
          scopes: ["read:devices"],
        },
      ],
    });
    const aiService = createAiService(config, {
      env: { PATH: "" },
      killGraceMs: 150,
    });
    const app = await createApp(config, {
      activityWatchAdapter: createFailOnUseAwAdapter(),
      aiService,
      logStream,
    });

    try {
      const origin = "http://127.0.0.1:43110";
      const host = "127.0.0.1:43110";

      // 1. Anonymous GET fails with 401
      const anonGet = await app.inject({
        method: "GET",
        url: AI_PROVIDERS_ENDPOINT_PATH,
        headers: { host },
      });
      expect(anonGet.statusCode).toBe(401);
      expect(anonGet.headers["cache-control"]).toBe("no-store");

      // 2. MCP Bearer token rejected with 403 on GET, PATCH, and POST test even with matching Origin
      const mcpHeaders = {
        host,
        origin,
        authorization: "Bearer dsp_mcp_test_token_value_1234567890",
      };
      expect(
        (await app.inject({ method: "GET", url: AI_PROVIDERS_ENDPOINT_PATH, headers: mcpHeaders }))
          .statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "PATCH",
            url: AI_PROVIDERS_ENDPOINT_PATH,
            headers: { ...mcpHeaders, "content-type": "application/json" },
            payload: { enabled: true },
          })
        ).statusCode,
      ).toBe(403);
      expect(
        (
          await app.inject({
            method: "POST",
            url: buildAiProviderTestEndpointPath("claude"),
            headers: { ...mcpHeaders, "content-type": "application/json" },
            payload: {},
          })
        ).statusCode,
      ).toBe(403);

      // 3. Wrong method returns 405
      const badMethod = await app.inject({
        method: "DELETE",
        url: AI_PROVIDERS_ENDPOINT_PATH,
        headers: { host, origin },
      });
      expect(badMethod.statusCode).toBe(405);

      // 4. Establish authenticated UI session
      const sessionRes = await app.inject({
        method: "POST",
        url: SESSION_ENDPOINT_PATH,
        headers: { host, origin, "x-daysplice-bootstrap": bootstrapSecret },
      });
      expect(sessionRes.statusCode).toBe(200);
      const cookie = extractSessionCookie(sessionRes.headers["set-cookie"]);
      const csrf = (JSON.parse(sessionRes.body) as { csrfToken: string }).csrfToken;
      const authHeaders = { host, origin, cookie, "x-daysplice-csrf": csrf };

      // 5. GET /api/v1/ai/providers succeeds, hides raw executable paths, and defaults enabled=false
      const getRes = await app.inject({
        method: "GET",
        url: AI_PROVIDERS_ENDPOINT_PATH,
        headers: { host, cookie },
      });
      expect(getRes.statusCode).toBe(200);
      expect(getRes.body).not.toContain(okExe);
      const providersPayload = parseAiProvidersResponseV1(JSON.parse(getRes.body));
      expect(providersPayload.settings.enabled).toBe(false);
      const claudeStatus = providersPayload.providers.find((p) => p.id === "claude");
      expect(claudeStatus?.status).toBe("ready");
      expect(claudeStatus?.hasCustomExecutablePath).toBe(true);
      expect(claudeStatus?.allowedModels).toContain("custom-claude-model");

      // 6. Browser attempts to supply executablePath or non-allowlisted model fail strictly with 400
      for (const badPatch of [
        { executablePath: "/bin/sh" },
        { providers: { claude: { executablePath: "/bin/sh" } } },
        { providers: { claude: { model: "not-in-allowlist" } } },
        { providers: { opencode: { effort: "max" } } },
      ]) {
        const res = await app.inject({
          method: "PATCH",
          url: AI_PROVIDERS_ENDPOINT_PATH,
          headers: { ...authHeaders, "content-type": "application/json" },
          payload: badPatch,
        });
        expect(res.statusCode).toBe(400);
      }

      // Missing CSRF fails with 401; missing Origin fails with 403
      const noCsrf = await app.inject({
        method: "PATCH",
        url: AI_PROVIDERS_ENDPOINT_PATH,
        headers: { host, origin, cookie, "content-type": "application/json" },
        payload: { enabled: true },
      });
      expect(noCsrf.statusCode).toBe(401);

      const noOrigin = await app.inject({
        method: "PATCH",
        url: AI_PROVIDERS_ENDPOINT_PATH,
        headers: { host, cookie, "x-daysplice-csrf": csrf, "content-type": "application/json" },
        payload: { enabled: true },
      });
      expect(noOrigin.statusCode).toBe(403);

      // 7. Valid PATCH persists atomically at mode 0600 and preserves executablePath + secrets
      const patchRes = await app.inject({
        method: "PATCH",
        url: AI_PROVIDERS_ENDPOINT_PATH,
        headers: { ...authHeaders, "content-type": "application/json" },
        payload: {
          enabled: true,
          activeProvider: "claude",
          providers: { claude: { model: "custom-claude-model", effort: "high" } },
        },
      });
      expect(patchRes.statusCode).toBe(200);
      const patched = parseAiProvidersResponseV1(JSON.parse(patchRes.body));
      expect(patched.settings.enabled).toBe(true);
      expect(patched.settings.activeProvider).toBe("claude");
      expect(patched.settings.providers.claude).toEqual({
        model: "custom-claude-model",
        effort: "high",
      });

      if (process.platform !== "win32") {
        expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
      }
      const diskConfig = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
        activityWatchApiKey: string;
        mcpTokens: readonly unknown[];
        ai: { providers: { claude: { executablePath: string; allowedModels: string[] } } };
      };
      expect(diskConfig.activityWatchApiKey).toBe("aw-keep-me");
      expect(diskConfig.mcpTokens).toHaveLength(1);
      expect(diskConfig.ai.providers.claude.executablePath).toBe(okExe);
      expect(diskConfig.ai.providers.claude.allowedModels).toEqual(["custom-claude-model"]);

      // 8. POST /api/v1/ai/providers/:id/test rejects executablePath (400) and unknown provider (400)
      expect(
        (
          await app.inject({
            method: "POST",
            url: buildAiProviderTestEndpointPath("claude"),
            headers: { ...authHeaders, "content-type": "application/json" },
            payload: { executablePath: "/bin/sh" },
          })
        ).statusCode,
      ).toBe(400);
      expect(
        (
          await app.inject({
            method: "POST",
            url: `${AI_PROVIDERS_ENDPOINT_PATH}/ollama/test`,
            headers: { ...authHeaders, "content-type": "application/json" },
            payload: {},
          })
        ).statusCode,
      ).toBe(400);

      // 9. Valid synthetic ping succeeds on claude and maps auth-error on codex without leaking stderr
      const okPingRes = await app.inject({
        method: "POST",
        url: buildAiProviderTestEndpointPath("claude"),
        headers: { ...authHeaders, "content-type": "application/json" },
        payload: { model: "sonnet", effort: "low" },
      });
      expect(okPingRes.statusCode).toBe(200);
      const okPing = parseAiProviderTestResponseV1(JSON.parse(okPingRes.body));
      expect(okPing.ok).toBe(true);
      expect(okPing.syntheticPingOnly).toBe(true);
      expect(okPing.model).toBe("sonnet");

      const errPingRes = await app.inject({
        method: "POST",
        url: buildAiProviderTestEndpointPath("codex"),
        headers: { ...authHeaders, "content-type": "application/json" },
        payload: {},
      });
      expect(errPingRes.statusCode).toBe(200);
      const errPing = parseAiProviderTestResponseV1(JSON.parse(errPingRes.body));
      expect(errPing.ok).toBe(false);
      expect(errPing.error?.code).toBe("not-authenticated");
      expect(errPingRes.body).not.toContain(secretStderr);
      expect(logChunks.join("")).not.toContain(secretStderr);
    } finally {
      await app.close();
    }

    // 10. Restart against same dataDir loads persisted settings cleanly
    const restartedConfig = resolveServerConfig({ dataDir, serveClient: false });
    expect(restartedConfig.ai.settings.enabled).toBe(true);
    expect(restartedConfig.ai.settings.activeProvider).toBe("claude");
    expect(restartedConfig.ai.settings.providers.claude).toEqual({
      model: "custom-claude-model",
      effort: "high",
    });
    expect(restartedConfig.ai.executablePaths.claude).toBe(okExe);
  });

  it("cancels an in-flight hanging provider test promptly during app.close() via preClose", async () => {
    const dir = makeTempDir("daysplice-ai-shutdown-");
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const hangExe = createFakeAiCliExecutable(dir, "fake-hang", {
      provider: "claude",
      scenario: "hang",
      version: "2.1.358",
    });

    const bootstrapSecret = "ai-shutdown-bootstrap-secret";
    const config = resolveServerConfig({
      dataDir,
      port: 0,
      serveClient: false,
      uiBootstrapSecret: bootstrapSecret,
      ai: {
        timeoutMs: 60_000,
        providers: { claude: { executablePath: hangExe } },
      },
    });
    const aiService = createAiService(config, { env: { PATH: "" }, killGraceMs: 150 });
    const app = await createApp(config, {
      activityWatchAdapter: createFailOnUseAwAdapter(),
      aiService,
    });

    const address = await app.listen({ host: "127.0.0.1", port: 0 });
    const sessionRes = await fetch(`${address}${SESSION_ENDPOINT_PATH}`, {
      method: "POST",
      headers: { origin: address, "x-daysplice-bootstrap": bootstrapSecret },
    });
    expect(sessionRes.status).toBe(200);
    const cookie = extractSessionCookie(sessionRes.headers.get("set-cookie") ?? undefined);
    const csrf = ((await sessionRes.json()) as { csrfToken: string }).csrfToken;

    const testPromise = fetch(`${address}${buildAiProviderTestEndpointPath("claude")}`, {
      method: "POST",
      headers: {
        origin: address,
        cookie,
        "x-daysplice-csrf": csrf,
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });

    // Wait briefly so the hanging Fake CLI is actively running, then close Fastify
    await new Promise((r) => setTimeout(r, 350));
    const closeStarted = Date.now();
    await app.close();
    const closeElapsed = Date.now() - closeStarted;
    const response = await testPromise;
    const body = parseAiProviderTestResponseV1(await response.json());

    expect(closeElapsed).toBeLessThan(4_000);
    expect(body.ok).toBe(false);
    expect(body.error?.code).toBe("cancelled");
  });

  it("rehydrates saved AI preferences cleanly across createDayspliceService.restart()", async () => {
    const dir = makeTempDir("daysplice-ai-restart-");
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const okExe = createFakeAiCliExecutable(dir, "fake-claude", {
      provider: "claude",
      scenario: "ok",
      version: "2.1.358",
    });
    fs.writeFileSync(
      path.join(dataDir, "config.json"),
      `${JSON.stringify({ reportingTimeZone: "UTC", ai: { providers: { claude: { executablePath: okExe } } } }, null, 2)}\n`,
      { encoding: "utf8", mode: 0o600 },
    );

    const bootstrapSecret = "ai-restart-bootstrap-secret";
    const service = createDayspliceService(
      {
        dataDir,
        port: 0,
        serveClient: false,
        uiBootstrapSecret: bootstrapSecret,
      },
      { activityWatchAdapter: createFailOnUseAwAdapter() },
    );

    try {
      const addr1 = await service.start();
      const s1 = await fetch(`${addr1.baseUrl}${SESSION_ENDPOINT_PATH}`, {
        method: "POST",
        headers: { origin: addr1.baseUrl, "x-daysplice-bootstrap": bootstrapSecret },
      });
      const c1 = extractSessionCookie(s1.headers.get("set-cookie") ?? undefined);
      const csrf1 = ((await s1.json()) as { csrfToken: string }).csrfToken;

      const patch = await fetch(`${addr1.baseUrl}${AI_PROVIDERS_ENDPOINT_PATH}`, {
        method: "PATCH",
        headers: {
          origin: addr1.baseUrl,
          cookie: c1,
          "x-daysplice-csrf": csrf1,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          enabled: true,
          activeProvider: "claude",
          providers: { claude: { model: "opus", effort: "high" } },
        }),
      });
      expect(patch.status).toBe(200);

      // Restart the exact same DayspliceService instance (which reuses the initial ServerConfig)
      const addr2 = await service.restart();
      const s2 = await fetch(`${addr2.baseUrl}${SESSION_ENDPOINT_PATH}`, {
        method: "POST",
        headers: { origin: addr2.baseUrl, "x-daysplice-bootstrap": bootstrapSecret },
      });
      const c2 = extractSessionCookie(s2.headers.get("set-cookie") ?? undefined);
      const afterRestart = await fetch(`${addr2.baseUrl}${AI_PROVIDERS_ENDPOINT_PATH}`, {
        headers: { cookie: c2 },
      });
      expect(afterRestart.status).toBe(200);
      const parsed = parseAiProvidersResponseV1(await afterRestart.json());
      expect(parsed.settings.enabled).toBe(true);
      expect(parsed.settings.activeProvider).toBe("claude");
      expect(parsed.settings.providers.claude).toEqual({ model: "opus", effort: "high" });
    } finally {
      await service.stop();
    }
  });
});
