import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { expect, test } from "@playwright/test";
import { execCliCommand, spawnCliServe } from "../tests/helpers/cliTestUtils.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";

const BUILT_CLI_BIN = path.resolve(process.cwd(), "dist/cli/cli/main.js");

test("built executable daysplice CLI serves the web UI, reports status and redacted config, and exits cleanly (#54)", async ({
  page,
}) => {
  expect(fs.existsSync(BUILT_CLI_BIN)).toBe(true);
  const stat = fs.statSync(BUILT_CLI_BIN);
  expect((stat.mode & 0o111) !== 0).toBe(true);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-cli-"));
  const dataDir = path.join(tempDir, "data");
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const helpRes = await execCliCommand(BUILT_CLI_BIN, [], { cwd: tempDir });
  expect(helpRes.exitCode).toBe(0);
  expect(helpRes.stdout).toContain("daysplice <command> [options]");
  expect(helpRes.stdout).toContain("serve");
  expect(helpRes.stdout).toContain("status");
  expect(helpRes.stdout).toContain("config");
  expect(helpRes.stdout).toContain("mcp");
  expect(helpRes.stdout).toContain("completion");

  for (const shell of ["zsh", "bash", "fish"] as const) {
    const compRes = await execCliCommand(BUILT_CLI_BIN, ["completion", shell], { cwd: tempDir });
    expect(compRes.exitCode).toBe(0);
    expect(compRes.stdout).toContain("daysplice");
    expect(compRes.stdout).toContain("serve");
    expect(compRes.stdout).toContain("completion");

    const scriptPath = path.join(tempDir, `built.${shell}`);
    fs.writeFileSync(scriptPath, compRes.stdout, "utf8");
    const which = await execCliCommand("which", [shell], { cwd: tempDir });
    if (which.exitCode === 0) {
      const shellBin = which.stdout.trim().split(/\r?\n/)[0]?.trim();
      if (shellBin !== undefined && shellBin.length > 0) {
        const syntax = await execCliCommand(shellBin, ["-n", scriptPath], { cwd: tempDir });
        expect(syntax.exitCode, `${shell} -n failed: ${syntax.stderr}`).toBe(0);
      }
    }
  }

  const fakeAw = await startFakeActivityWatch({
    buckets: makeStandardAwBuckets("work-laptop"),
  });

  const started = await spawnCliServe(
    BUILT_CLI_BIN,
    [
      "serve",
      "--port",
      "0",
      "--aw-url",
      fakeAw.url,
      "--data-dir",
      dataDir,
      "--timezone",
      "UTC",
    ],
    { cwd: tempDir },
  );

  try {
    // Built web UI served from dist/client works in Chromium
    await page.goto(`${started.baseUrl}/demo`, { waitUntil: "networkidle" });
    await expect(page.getByText("Demo data")).toBeVisible();

    // `daysplice status --json` against the built CLI server reports healthy
    const statusRes = await execCliCommand(
      BUILT_CLI_BIN,
      [
        "status",
        "--url",
        started.baseUrl,
        "--aw-url",
        fakeAw.url,
        "--data-dir",
        dataDir,
        "--json",
      ],
      { cwd: tempDir },
    );
    expect(statusRes.exitCode).toBe(0);
    const statusJson = JSON.parse(statusRes.stdout) as {
      healthy: boolean;
      service: { reachable: boolean; deviceCount: number };
      activityWatch: { reachable: boolean; deviceCount: number };
    };
    expect(statusJson.healthy).toBe(true);
    expect(statusJson.service.reachable).toBe(true);
    expect(statusJson.service.deviceCount).toBe(1);
    expect(statusJson.activityWatch.reachable).toBe(true);
    expect(statusJson.activityWatch.deviceCount).toBe(1);

    // `daysplice config show --json` reports resolved dataDir and redacts configured secrets
    const sentinelAwKey = "e2e-sentinel-aw-key-0001";
    const sentinelBootstrap = "e2e-sentinel-bootstrap-0002";
    const configRes = await execCliCommand(
      BUILT_CLI_BIN,
      ["config", "show", "--data-dir", dataDir, "--json"],
      {
        cwd: tempDir,
        env: {
          DAYSPLICE_AW_API_KEY: sentinelAwKey,
          DAYSPLICE_UI_BOOTSTRAP_SECRET: sentinelBootstrap,
        },
      },
    );
    expect(configRes.exitCode).toBe(0);
    expect(configRes.stdout).not.toContain(sentinelAwKey);
    expect(configRes.stdout).not.toContain(sentinelBootstrap);
    expect(configRes.stderr).not.toContain(sentinelAwKey);
    expect(configRes.stderr).not.toContain(sentinelBootstrap);
    const configJson = JSON.parse(configRes.stdout) as {
      ok: boolean;
      paths: { dataDir: string };
      service: { serveClient: boolean; hasActivityWatchApiKey: boolean };
    };
    expect(configJson.ok).toBe(true);
    expect(configJson.paths.dataDir).toBe(dataDir);
    expect(configJson.service.serveClient).toBe(true);
    expect(configJson.service.hasActivityWatchApiKey).toBe(true);

    // Graceful SIGTERM shutdown
    const exitResult = await started.stopAndWait();
    if (process.platform === "win32") {
      expect(exitResult.code !== null || exitResult.signal !== null).toBe(true);
    } else {
      expect(exitResult.code).toBe(0);
    }
  } finally {
    if (started.child.exitCode === null) {
      started.child.kill("SIGKILL");
    }
    await fakeAw.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
