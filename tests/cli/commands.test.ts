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
