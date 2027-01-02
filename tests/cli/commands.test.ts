import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli, type CliIo } from "../../src/cli/index.ts";
import { DEFAULT_MCP_READ_SCOPES } from "../../src/contracts/index.ts";
import { generateLocalMcpToken } from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createDayspliceService } from "../../src/server/service.ts";
import { createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-cli-commands-");

afterEach(async () => {
  await harness.cleanup();
});

function createBufferedIo(overrides?: Partial<CliIo>) {
  const stdoutChunks: string[] = [];
  const stderrChunks: string[] = [];
  const isolatedCwd = harness.createTempDir();
  const io: Partial<CliIo> = {
    writeStdout: (text) => stdoutChunks.push(text),
    writeStderr: (text) => stderrChunks.push(text),
    cwd: isolatedCwd,
    env: { DAYSPLICE_TIMEZONE: "UTC" },
    openBrowser: () => Promise.resolve({ launched: true }),
    ...overrides,
  };
  return {
    io,
    getStdout: () => stdoutChunks.join(""),
    getStderr: () => stderrChunks.join(""),
  };
}

describe("CLI commands: config show, status, and serve validation (#54)", () => {
  it("prints resolved paths and effective config in config show without leaking any secrets, and respects --config and IPv6 formatting", async () => {
    const dataDir = harness.createTempDir();
    const token = generateLocalMcpToken();
    const awKey = "super-secret-aw-api-key-999";
    const bootstrapSecret = "super-secret-bootstrap-888";

    const altConfigPath = path.join(harness.createTempDir(), "alt-config.json");
    fs.writeFileSync(
      altConfigPath,
      JSON.stringify({
        reportingTimeZone: "Europe/Amsterdam",
        activityWatchUrl: "http://127.0.0.1:5699",
        activityWatchApiKey: awKey,
        mcpTokens: [
          {
            id: "cli-test-tok",
            label: "CLI Test Token",
            tokenSha256: token.tokenSha256,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
          },
        ],
      }),
      { mode: 0o600 },
    );

    // Put a different config in <dataDir>/config.json to verify --config takes precedence
    fs.writeFileSync(
      path.join(dataDir, "config.json"),
      JSON.stringify({ reportingTimeZone: "America/New_York" }),
      { mode: 0o600 },
    );

    const jsonCapture = createBufferedIo({
      env: {
        DAYSPLICE_UI_BOOTSTRAP_SECRET: bootstrapSecret,
        DAYSPLICE_CONFIG_PATH: path.join(dataDir, "config.json"),
        DAYSPLICE_HOST: "::1",
      },
    });
    const code = await runCli(
      ["config", "show", "--data-dir", dataDir, "--config", altConfigPath, "--json"],
      jsonCapture.io,
    );
    expect(code).toBe(0);

    const stdout = jsonCapture.getStdout();
    expect(stdout).not.toContain(awKey);
    expect(stdout).not.toContain(bootstrapSecret);
    expect(stdout).not.toContain(token.token);
    expect(stdout).not.toContain(token.tokenSha256);

    const parsed = JSON.parse(stdout) as {
      ok: boolean;
      configError: string | null;
      paths: { dataDir: string; configPath: string; configExists: boolean; configPermissionsOk: boolean };
      service: {
        host: string;
        reportingTimeZone: string;
        activityWatchUrl: string;
        hasActivityWatchApiKey: boolean;
        mcpTokenCount: number;
      };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.configError).toBeNull();
    expect(parsed.paths.dataDir).toBe(dataDir);
    expect(parsed.paths.configPath).toBe(altConfigPath);
    expect(parsed.paths.configExists).toBe(true);
    expect(parsed.paths.configPermissionsOk).toBe(true);
    expect(parsed.service.host).toBe("::1");
    expect(parsed.service.reportingTimeZone).toBe("Europe/Amsterdam");
    expect(parsed.service.activityWatchUrl).toBe("http://127.0.0.1:5699");
    expect(parsed.service.hasActivityWatchApiKey).toBe(true);
    expect(parsed.service.mcpTokenCount).toBe(1);

    // Human-readable output formats IPv6 [::1] and omits all secrets
    const textCapture = createBufferedIo({
      env: { DAYSPLICE_UI_BOOTSTRAP_SECRET: bootstrapSecret, DAYSPLICE_HOST: "::1" },
    });
    expect(
      await runCli(["config", "show", "--data-dir", dataDir, "--config", altConfigPath], textCapture.io),
    ).toBe(0);
    expect(textCapture.getStdout()).toContain("http://[::1]:43110");
    expect(textCapture.getStdout()).toContain("Europe/Amsterdam");
    expect(textCapture.getStdout()).not.toContain(awKey);
    expect(textCapture.getStdout()).not.toContain(bootstrapSecret);
  });

  it("still outputs paths and permission diagnostics in config show (exit 1) when config.json has broad permissions", async () => {
    const dataDir = harness.createTempDir();
    const badCfg = path.join(dataDir, "config.json");
    fs.writeFileSync(badCfg, '{"reportingTimeZone":"UTC"}\n', { mode: 0o644 });

    const jsonCapture = createBufferedIo({ platform: "darwin" });
    const code = await runCli(["config", "show", "--data-dir", dataDir, "--json"], jsonCapture.io);
    expect(code).toBe(1);
    const parsed = JSON.parse(jsonCapture.getStdout()) as {
      ok: boolean;
      configError: string | null;
      paths: { dataDir: string; configPermissionsOk: boolean; configPermissionWarning: string | null };
      service: null;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.configError).toBeTruthy();
    expect(parsed.paths.dataDir).toBe(dataDir);
    expect(parsed.paths.configPermissionsOk).toBe(false);
    expect(parsed.paths.configPermissionWarning).toMatch(/chmod 600/);
    expect(parsed.service).toBeNull();
  });

  it("does not re-read <dataDir>/config.json when createDayspliceService receives a resolved ServerConfig with --config", async () => {
    const dataDir = harness.createTempDir();
    // Place an intentionally broad/unreadable config in <dataDir>/config.json
    fs.writeFileSync(
      path.join(dataDir, "config.json"),
      JSON.stringify({ activityWatchApiKey: "wrong-file-key" }),
      { mode: 0o644 },
    );

    const explicitConfigPath = path.join(harness.createTempDir(), "explicit-config.json");
    fs.writeFileSync(
      explicitConfigPath,
      JSON.stringify({ reportingTimeZone: "Europe/Berlin" }),
      { mode: 0o600 },
    );

    const resolved = resolveServerConfig(
      {
        port: 0,
        dataDir,
        localConfigPath: explicitConfigPath,
        serveClient: false,
      },
      {},
      dataDir,
    );
    const service = createDayspliceService(resolved);
    expect(service.getConfig().reportingTimeZone).toBe("Europe/Berlin");
    expect(service.getConfig().hasActivityWatchApiKey).toBe(false);
  });

  it("reports healthy status when Daysplice and ActivityWatch are ready, degraded (exit 1) when missing watchers, broad permissions, or offline", async () => {
    const fakeAw = await harness.createFakeAw({
      buckets: makeStandardAwBuckets("work-laptop"),
    });
    const dataDir = harness.createTempDir();
    const service = createDayspliceService(
      resolveServerConfig({
        port: 0,
        dataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: fakeAw.url,
      }),
    );
    const addr = await service.start();
    try {
      const okCapture = createBufferedIo();
      const okCode = await runCli(
        [
          "status",
          "--url",
          addr.baseUrl,
          "--aw-url",
          fakeAw.url,
          "--data-dir",
          dataDir,
          "--json",
        ],
        okCapture.io,
      );
      expect(okCode).toBe(0);
      const okJson = JSON.parse(okCapture.getStdout()) as {
        healthy: boolean;
        service: { reachable: boolean; deviceCount: number };
        activityWatch: { reachable: boolean; status: string; deviceCount: number };
      };
      expect(okJson.healthy).toBe(true);
      expect(okJson.service.reachable).toBe(true);
      expect(okJson.service.deviceCount).toBe(1);
      expect(okJson.activityWatch.reachable).toBe(true);
      expect(okJson.activityWatch.status).toBe("ready");
      expect(okJson.activityWatch.deviceCount).toBe(1);

      // Text output works cleanly too
      const textCapture = createBufferedIo();
      expect(
        await runCli(
          ["status", "--url", addr.baseUrl, "--aw-url", fakeAw.url, "--data-dir", dataDir],
          textCapture.io,
        ),
      ).toBe(0);
      expect(textCapture.getStdout()).toContain("Daysplice status: ready");

      // ActivityWatch online but missing watchers -> degraded (exit 1)
      const emptyAw = await harness.createFakeAw({ buckets: {} });
      const missingCapture = createBufferedIo();
      const missingCode = await runCli(
        [
          "status",
          "--url",
          addr.baseUrl,
          "--aw-url",
          emptyAw.url,
          "--data-dir",
          dataDir,
          "--json",
        ],
        missingCapture.io,
      );
      expect(missingCode).toBe(1);
      const missingJson = JSON.parse(missingCapture.getStdout()) as {
        healthy: boolean;
        activityWatch: { reachable: boolean; status: string };
      };
      expect(missingJson.healthy).toBe(false);
      expect(missingJson.activityWatch.reachable).toBe(true);
      expect(missingJson.activityWatch.status).toBe("missing-watchers");

      // Broad 0644 config.json degrades status cleanly without crashing
      const badCfg = path.join(dataDir, "config.json");
      fs.writeFileSync(badCfg, '{"reportingTimeZone":"UTC"}\n', { mode: 0o644 });
      const badPermCapture = createBufferedIo({ platform: "darwin" });
      const badPermCode = await runCli(
        [
          "status",
          "--url",
          addr.baseUrl,
          "--aw-url",
          fakeAw.url,
          "--data-dir",
          dataDir,
          "--json",
        ],
        badPermCapture.io,
      );
      expect(badPermCode).toBe(1);
      const badPermJson = JSON.parse(badPermCapture.getStdout()) as {
        healthy: boolean;
        config: { permissionsOk: boolean; permissionWarning: string | null };
      };
      expect(badPermJson.healthy).toBe(false);
      expect(badPermJson.config.permissionsOk).toBe(false);
      expect(badPermJson.config.permissionWarning).toMatch(/chmod 600/);
      fs.chmodSync(badCfg, 0o600);
    } finally {
      await service.stop();
    }

    // Service offline -> exit 1, still detects live ActivityWatch
    const offlineCapture = createBufferedIo();
    const offlineCode = await runCli(
      [
        "status",
        "--url",
        addr.baseUrl,
        "--aw-url",
        fakeAw.url,
        "--data-dir",
        dataDir,
        "--timeout",
        "1000",
        "--json",
      ],
      offlineCapture.io,
    );
    expect(offlineCode).toBe(1);
    const offlineJson = JSON.parse(offlineCapture.getStdout()) as {
      healthy: boolean;
      service: { reachable: boolean };
      activityWatch: { reachable: boolean; deviceCount: number };
    };
    expect(offlineJson.healthy).toBe(false);
    expect(offlineJson.service.reachable).toBe(false);
    expect(offlineJson.activityWatch.reachable).toBe(true);
    expect(offlineJson.activityWatch.deviceCount).toBe(1);
  });

  it("rejects incompatible serve --demo --no-serve-client and reports async browser-launch failures cleanly", async () => {
    const capture = createBufferedIo();
    const code = await runCli(["serve", "--demo", "--no-serve-client"], capture.io);
    expect(code).toBe(2);
    expect(capture.getStderr()).toContain("--demo");

    // Verify serve --open invokes openBrowser with baseUrl (and reports async error to stderr)
    const openedUrls: string[] = [];
    const dataDir = harness.createTempDir();
    const serveCapture = createBufferedIo({
      openBrowser: (url) => {
        openedUrls.push(url);
        return Promise.resolve({ launched: false, error: "spawn xdg-open ENOENT" });
      },
    });
    const servePromise = runCli(
      [
        "serve",
        "--port",
        "0",
        "--no-serve-client",
        "--open",
        "--data-dir",
        dataDir,
        "--timezone",
        "UTC",
      ],
      serveCapture.io,
    );

    // Wait briefly for server startup & openBrowser invocation, then send SIGINT to current process listener
    await new Promise((resolve) => setTimeout(resolve, 250));
    process.emit("SIGINT");
    const exitCode = await servePromise;
    expect(exitCode).toBe(0);
    expect(openedUrls).toHaveLength(1);
    expect(openedUrls[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(serveCapture.getStdout()).toContain(`listening on ${openedUrls[0]}`);
    expect(serveCapture.getStderr()).toContain("Could not open browser automatically: spawn xdg-open ENOENT");
  });
});

describe("CLI commands: config get / set / unset (#115)", () => {
  it("reads defaults, sets typed values atomically at 0600, preserves secrets, shows env precedence, and unsets cleanly", async () => {
    const dataDir = harness.createTempDir();
    const configPath = path.join(dataDir, "config.json");
    const awKey = "cli-config-aw-secret-777";
    const mcp = generateLocalMcpToken();

    // Seed config.json with existing secret & MCP token hash
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          activityWatchApiKey: awKey,
          mcpTokens: [
            {
              id: "existing-tok",
              label: "Existing Token",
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

    // 1. Default get (plain + JSON)
    const defaultPlain = createBufferedIo({ env: {} });
    expect(
      await runCli(["config", "get", "icons.fetchOnline", "--data-dir", dataDir], defaultPlain.io),
    ).toBe(0);
    expect(defaultPlain.getStdout()).toBe("true\n");

    const defaultJson = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "get", "icons.fetchOnline", "--data-dir", dataDir, "--json"],
        defaultJson.io,
      ),
    ).toBe(0);
    expect(JSON.parse(defaultJson.getStdout())).toMatchObject({
      key: "icons.fetchOnline",
      value: true,
      configuredValue: null,
      source: "default",
      configPath,
    });

    // 2. Set icons.fetchOnline, icons.source, reportingTimeZone, activityWatchUrl
    const setOnline = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "set", "icons.fetchOnline", "false", "--data-dir", dataDir, "--json"],
        setOnline.io,
      ),
    ).toBe(0);
    expect(setOnline.getStdout()).not.toContain(awKey);
    expect(setOnline.getStdout()).not.toContain(mcp.tokenSha256);
    expect(JSON.parse(setOnline.getStdout())).toMatchObject({
      key: "icons.fetchOnline",
      value: false,
      configuredValue: false,
      source: "config",
      updated: true,
      restartRequired: false,
    });

    const setSource = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "set", "icons.source", "duckduckgo", "--data-dir", dataDir],
        setSource.io,
      ),
    ).toBe(0);
    expect(setSource.getStdout()).toContain("icons.source = duckduckgo");

    const setZone = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "set", "reportingTimeZone", "Europe/Amsterdam", "--data-dir", dataDir],
        setZone.io,
      ),
    ).toBe(0);
    expect(setZone.getStdout()).toContain("restart any running `daysplice serve`");

    const setAw = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "set", "activityWatchUrl", "http://127.0.0.1:5678/", "--data-dir", dataDir, "--json"],
        setAw.io,
      ),
    ).toBe(0);
    expect(JSON.parse(setAw.getStdout())).toMatchObject({
      key: "activityWatchUrl",
      value: "http://127.0.0.1:5678",
      configuredValue: "http://127.0.0.1:5678",
      restartRequired: true,
    });

    // Verify 0600 permissions and untouched secrets on disk
    if (process.platform !== "win32") {
      expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
    }
    const rawDisk = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
    expect(rawDisk["activityWatchApiKey"]).toBe(awKey);
    expect(rawDisk["mcpTokens"]).toHaveLength(1);
    expect(rawDisk["icons"]).toEqual({ fetchOnline: false, source: "duckduckgo" });

    // 3. Env override precedence reflected in `config get --json`
    const envGet = createBufferedIo({ env: { DAYSPLICE_ICONS_FETCH_ONLINE: "true" } });
    expect(
      await runCli(
        ["config", "get", "icons.fetchOnline", "--data-dir", dataDir, "--json"],
        envGet.io,
      ),
    ).toBe(0);
    expect(JSON.parse(envGet.getStdout())).toMatchObject({
      key: "icons.fetchOnline",
      value: true,
      configuredValue: false,
      source: "env",
    });

    // 4. `config show --json` includes effective icons settings and omits secrets
    const showCap = createBufferedIo({ env: {} });
    expect(await runCli(["config", "show", "--data-dir", dataDir, "--json"], showCap.io)).toBe(0);
    expect(showCap.getStdout()).not.toContain(awKey);
    expect(showCap.getStdout()).not.toContain(mcp.tokenSha256);
    const showJson = JSON.parse(showCap.getStdout()) as {
      service: { icons: { enabled: boolean; fetchOnline: boolean; source: string } };
    };
    expect(showJson.service.icons).toEqual({
      enabled: true,
      fetchOnline: false,
      source: "duckduckgo",
    });

    // 5. Unset restores defaults and cleans empty icons block while preserving secrets
    const unsetOnline = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "unset", "icons.fetchOnline", "--data-dir", dataDir, "--json"],
        unsetOnline.io,
      ),
    ).toBe(0);
    expect(JSON.parse(unsetOnline.getStdout())).toMatchObject({
      key: "icons.fetchOnline",
      value: true,
      configuredValue: null,
      source: "default",
      removed: true,
    });

    const unsetSource = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "unset", "icons.source", "--data-dir", dataDir, "--json"],
        unsetSource.io,
      ),
    ).toBe(0);
    const afterUnset = JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>;
    expect(afterUnset["icons"]).toBeUndefined();
    expect(afterUnset["activityWatchApiKey"]).toBe(awKey);
    expect(afterUnset["mcpTokens"]).toHaveLength(1);
  });

  it("rejects secret/unknown keys and invalid values with exit 2, and refuses broad or symlinked config.json with exit 1", async () => {
    const dataDir = harness.createTempDir();

    // Secret and unknown keys -> exit 2
    for (const argv of [
      ["config", "get", "activityWatchApiKey", "--data-dir", dataDir],
      ["config", "get", "mcpTokens", "--data-dir", dataDir],
      ["config", "set", "mcpTokens", "[]", "--data-dir", dataDir],
      ["config", "set", "activityWatchApiKey", "leak", "--data-dir", dataDir],
      ["config", "unset", "mcpTokens", "--data-dir", dataDir],
      ["config", "set", "icons.fetchOnline", "maybe", "--data-dir", dataDir],
      ["config", "set", "icons.enabled", "1", "--data-dir", dataDir],
      ["config", "set", "icons.source", "unknown-source", "--data-dir", dataDir],
      ["config", "set", "reportingTimeZone", "Mars/Olympus_Mons", "--data-dir", dataDir],
      ["config", "set", "activityWatchUrl", "https://example.com", "--data-dir", dataDir],
    ]) {
      const cap = createBufferedIo({ env: {} });
      expect(await runCli(argv, cap.io)).toBe(2);
      expect(cap.getStderr()).toContain("Error:");
    }
    expect(fs.existsSync(path.join(dataDir, "config.json"))).toBe(false);

    // Broad 0644 permissions -> exit 1 without overwriting (explicit chmod defeats strict umask)
    if (process.platform !== "win32") {
      const cfgPath = path.join(dataDir, "config.json");
      fs.writeFileSync(cfgPath, '{"icons":{"fetchOnline":true}}\n', { mode: 0o644 });
      fs.chmodSync(cfgPath, 0o644);
      const badPerm = createBufferedIo({ env: {}, platform: "darwin" });
      expect(
        await runCli(["config", "set", "icons.fetchOnline", "false", "--data-dir", dataDir], badPerm.io),
      ).toBe(1);
      expect(badPerm.getStderr()).toMatch(/chmod 600/);
      expect(fs.readFileSync(cfgPath, "utf8")).toContain('"fetchOnline":true');

      // Symlinked config.json -> exit 1
      const target = path.join(harness.createTempDir(), "real.json");
      fs.writeFileSync(target, "{}\n", { mode: 0o600 });
      fs.unlinkSync(cfgPath);
      fs.symlinkSync(target, cfgPath);
      const symlinkCap = createBufferedIo({ env: {} });
      expect(
        await runCli(["config", "set", "icons.fetchOnline", "false", "--data-dir", dataDir], symlinkCap.io),
      ).toBe(1);
      expect(symlinkCap.getStderr()).toMatch(/symbolic link/i);
    }
  });

  it("reads, sets, unsets, and validates review.foldGapsUnderSeconds from the CLI (#163)", async () => {
    const dataDir = harness.createTempDir();
    const configPath = path.join(dataDir, "config.json");

    // Default reads 1
    const defaultGet = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "get", "review.foldGapsUnderSeconds", "--data-dir", dataDir, "--json"],
        defaultGet.io,
      ),
    ).toBe(0);
    expect(JSON.parse(defaultGet.getStdout())).toMatchObject({
      key: "review.foldGapsUnderSeconds",
      value: 1,
      configuredValue: null,
      source: "default",
    });

    // Set to 0 and read back with --json
    const setZero = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "set", "review.foldGapsUnderSeconds", "0", "--data-dir", dataDir],
        setZero.io,
      ),
    ).toBe(0);
    expect(setZero.getStdout()).toContain("review.foldGapsUnderSeconds = 0");

    const getZero = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "get", "review.foldGapsUnderSeconds", "--data-dir", dataDir, "--json"],
        getZero.io,
      ),
    ).toBe(0);
    expect(JSON.parse(getZero.getStdout())).toMatchObject({
      key: "review.foldGapsUnderSeconds",
      value: 0,
      configuredValue: 0,
      source: "config",
    });

    // Refuse 61, 2.5, -1 and non-numbers with a message naming whole seconds from 0 to 60, keeping 0 saved
    for (const argv of [
      ["config", "set", "review.foldGapsUnderSeconds", "61", "--data-dir", dataDir],
      ["config", "set", "review.foldGapsUnderSeconds", "2.5", "--data-dir", dataDir],
      ["config", "set", "--data-dir", dataDir, "--", "review.foldGapsUnderSeconds", "-1"],
      ["config", "set", "review.foldGapsUnderSeconds", "abc", "--data-dir", dataDir],
    ]) {
      const bad = createBufferedIo({ env: {} });
      expect(await runCli(argv, bad.io)).toBe(2);
      expect(bad.getStderr()).toMatch(/whole number of seconds from 0 to 60/i);
    }
    const stillZero = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "get", "review.foldGapsUnderSeconds", "--data-dir", dataDir],
        stillZero.io,
      ),
    ).toBe(0);
    expect(stillZero.getStdout()).toBe("0\n");

    // config show includes review.foldGapsUnderSeconds
    const showCap = createBufferedIo({ env: {} });
    expect(await runCli(["config", "show", "--data-dir", dataDir, "--json"], showCap.io)).toBe(0);
    expect(
      (JSON.parse(showCap.getStdout()) as { service: { review: { foldGapsUnderSeconds: number } } })
        .service.review,
    ).toEqual({ foldGapsUnderSeconds: 0 });

    // Unset restores default 1 and removes empty review block
    const unsetCap = createBufferedIo({ env: {} });
    expect(
      await runCli(
        ["config", "unset", "review.foldGapsUnderSeconds", "--data-dir", dataDir, "--json"],
        unsetCap.io,
      ),
    ).toBe(0);
    expect(JSON.parse(unsetCap.getStdout())).toMatchObject({
      key: "review.foldGapsUnderSeconds",
      value: 1,
      configuredValue: null,
      source: "default",
      removed: true,
    });
    expect(
      (JSON.parse(fs.readFileSync(configPath, "utf8")) as Record<string, unknown>)["review"],
    ).toBeUndefined();
  });
});
