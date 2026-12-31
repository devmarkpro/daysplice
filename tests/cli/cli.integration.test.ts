import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const execFileAsync = promisify(execFile);
const CLI_SOURCE_ENTRY = path.resolve(process.cwd(), "src/cli/main.ts");
const harness = createServerTestHarness("daysplice-cli-e2e-");

afterEach(async () => {
  await harness.cleanup();
});

function buildCleanCliEnv(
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

async function runCliProcess(
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Readonly<Record<string, string | undefined>> },
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [CLI_SOURCE_ENTRY, ...args], {
      cwd: options.cwd,
      env: buildCleanCliEnv(options.env),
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

describe("daysplice CLI process integration (#54)", () => {
  it(
    "prints help, version, and strict exit-2 usage errors without touching repo data",
    { timeout: 30_000 },
    async () => {
      expect(fs.existsSync(CLI_SOURCE_ENTRY)).toBe(true);
      const isolatedDir = harness.createTempDir();
      const isolatedEnv = { DAYSPLICE_DATA_DIR: path.join(isolatedDir, "data") };

      const bare = await runCliProcess([], { cwd: isolatedDir, env: isolatedEnv });
      expect(bare.exitCode).toBe(0);
      expect(bare.stdout).toContain("daysplice <command> [options]");
      expect(bare.stdout).toContain("serve");

      const ver = await runCliProcess(["--version"], { cwd: isolatedDir, env: isolatedEnv });
      expect(ver.exitCode).toBe(0);
      expect(ver.stdout).toMatch(/^daysplice v\d+\.\d+\.\d+ \(contract v1\.0\)\n$/);

      const subVer = await runCliProcess(["serve", "--version"], {
        cwd: isolatedDir,
        env: isolatedEnv,
      });
      expect(subVer.exitCode).toBe(0);
      expect(subVer.stdout).toBe(ver.stdout);

      const bad = await runCliProcess(["unknown-cmd"], { cwd: isolatedDir, env: isolatedEnv });
      expect(bad.exitCode).toBe(2);
      expect(bad.stderr).toContain('Unknown command "unknown-cmd"');

      const badHost = await runCliProcess(["serve", "--host", "0.0.0.0"], {
        cwd: isolatedDir,
        env: isolatedEnv,
      });
      expect(badHost.exitCode).toBe(2);
      expect(badHost.stderr).toContain("loopback");

      const badStatusUrl = await runCliProcess(["status", "--url", "https://example.com"], {
        cwd: isolatedDir,
        env: isolatedEnv,
      });
      expect(badStatusUrl.exitCode).toBe(2);
      expect(badStatusUrl.stderr).toContain("loopback");
    },
  );

  it(
    "runs serve, probes health with status --json, and shuts down cleanly against a fake upstream",
    { timeout: 30_000 },
    async () => {
      const fakeAw = await harness.createFakeAw({
        buckets: makeStandardAwBuckets("work-laptop"),
      });
      const isolatedCwd = harness.createTempDir();
      const dataDir = harness.createTempDir();

      const child = spawn(
        process.execPath,
        [
          CLI_SOURCE_ENTRY,
          "serve",
          "--port",
          "0",
          "--no-serve-client",
          "--aw-url",
          fakeAw.url,
          "--data-dir",
          dataDir,
          "--timezone",
          "UTC",
        ],
        {
          cwd: isolatedCwd,
          env: buildCleanCliEnv(),
          stdio: ["ignore", "pipe", "pipe"],
        },
      );

      try {
        const listeningUrl = await new Promise<string>((resolve, reject) => {
          let out = "";
          let err = "";
          const timer = setTimeout(() => {
            reject(
              new Error(`Timed out waiting for daysplice serve startup. stdout=${out} stderr=${err}`),
            );
          }, 10_000);

          child.stdout.on("data", (chunk: Buffer) => {
            out += chunk.toString("utf8");
            const match = /listening on (http:\/\/[^\s]+)/.exec(out);
            if (match?.[1] !== undefined) {
              clearTimeout(timer);
              resolve(match[1]);
            }
          });
          child.stderr.on("data", (chunk: Buffer) => {
            err += chunk.toString("utf8");
          });
          child.once("exit", (code) => {
            clearTimeout(timer);
            reject(new Error(`daysplice serve exited early with code ${String(code)}: ${err}`));
          });
        });

        const statusRes = await runCliProcess(
          [
            "status",
            "--url",
            listeningUrl,
            "--aw-url",
            fakeAw.url,
            "--data-dir",
            dataDir,
            "--json",
          ],
          { cwd: isolatedCwd },
        );
        expect(statusRes.exitCode).toBe(0);
        const statusJson = JSON.parse(statusRes.stdout) as {
          healthy: boolean;
          service: { reachable: boolean; deviceCount: number };
          activityWatch: { reachable: boolean; deviceCount: number };
        };
        expect(statusJson.healthy).toBe(true);
        expect(statusJson.service.reachable).toBe(true);
        expect(statusJson.activityWatch.deviceCount).toBe(1);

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
      }
    },
  );
});
