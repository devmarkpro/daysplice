import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";

const execFileAsync = promisify(execFile);
const BUILT_CLI_BIN = path.resolve(process.cwd(), "dist/cli/cli/main.js");

function buildCleanEnv(
  extraEnv?: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("DAYSPLICE_")) {
      clean[key] = value;
    }
  }
  if (extraEnv !== undefined) {
    for (const [key, value] of Object.entries(extraEnv)) {
      if (value !== undefined) {
        clean[key] = value;
      }
    }
  }
  return clean;
}

async function runBuiltBin(
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Readonly<Record<string, string | undefined>> },
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(BUILT_CLI_BIN, [...args], {
      cwd: options.cwd,
      env: buildCleanEnv(options.env),
      timeout: 15_000,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error: unknown) {
    const err = error as { readonly code?: number; readonly stdout?: string; readonly stderr?: string };
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

test("built executable daysplice CLI serves the web UI, reports status and redacted config, and exits cleanly (#54)", async ({
  page,
}) => {
  expect(fs.existsSync(BUILT_CLI_BIN)).toBe(true);
  const stat = fs.statSync(BUILT_CLI_BIN);
  expect((stat.mode & 0o111) !== 0).toBe(true);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-cli-"));
  const dataDir = path.join(tempDir, "data");
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

  const helpRes = await runBuiltBin([], { cwd: tempDir });
  expect(helpRes.exitCode).toBe(0);
  expect(helpRes.stdout).toContain("daysplice <command> [options]");
  expect(helpRes.stdout).toContain("serve");
  expect(helpRes.stdout).toContain("status");
  expect(helpRes.stdout).toContain("config");

  const fakeAw = await startFakeActivityWatch({
    buckets: makeStandardAwBuckets("work-laptop"),
  });

  const child = spawn(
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
    {
      cwd: tempDir,
      env: buildCleanEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  try {
    const baseUrl = await new Promise<string>((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for built daysplice serve. stdout=${stdout} stderr=${stderr}`));
      }, 15_000);

      child.stdout.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        const match = /listening on (http:\/\/[^\s]+)/.exec(stdout);
        if (match?.[1] !== undefined) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`Built daysplice serve exited early (${String(code)}): ${stderr}`));
      });
    });

    // Built web UI served from dist/client works in Chromium
    await page.goto(`${baseUrl}/demo`, { waitUntil: "networkidle" });
    await expect(page.getByText("Demo data")).toBeVisible();

    // `daysplice status --json` against the built CLI server reports healthy
    const statusRes = await runBuiltBin(
      [
        "status",
        "--url",
        baseUrl,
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
    const configRes = await runBuiltBin(["config", "show", "--data-dir", dataDir, "--json"], {
      cwd: tempDir,
      env: {
        DAYSPLICE_AW_API_KEY: sentinelAwKey,
        DAYSPLICE_UI_BOOTSTRAP_SECRET: sentinelBootstrap,
      },
    });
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
    const exitResult = await new Promise<{
      readonly code: number | null;
      readonly signal: NodeJS.Signals | null;
    }>((resolve) => {
      child.once("exit", (code, signal) => resolve({ code, signal }));
      child.kill("SIGTERM");
    });
    if (process.platform === "win32") {
      expect(exitResult.code !== null || exitResult.signal !== null).toBe(true);
    } else {
      expect(exitResult.code).toBe(0);
    }
  } finally {
    if (child.exitCode === null) {
      child.kill("SIGKILL");
    }
    await fakeAw.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
