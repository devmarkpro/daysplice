import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { execCliCommand, spawnCliServe } from "../helpers/cliTestUtils.ts";
import { createServerTestHarness, makeStandardAwBuckets } from "../helpers/serverTestUtils.ts";

const CLI_SOURCE_ENTRY = path.resolve(process.cwd(), "src/cli/main.ts");
const harness = createServerTestHarness("daysplice-cli-e2e-");

afterEach(async () => {
  await harness.cleanup();
});

function runCliSource(
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Readonly<Record<string, string | undefined>> },
) {
  return execCliCommand(process.execPath, [CLI_SOURCE_ENTRY, ...args], options);
}

describe("daysplice CLI process integration (#54)", () => {
  it(
    "prints help, version, and strict exit-2 usage errors without touching repo data",
    { timeout: 30_000 },
    async () => {
      expect(fs.existsSync(CLI_SOURCE_ENTRY)).toBe(true);
      const isolatedDir = harness.createTempDir();
      const isolatedEnv = { DAYSPLICE_DATA_DIR: path.join(isolatedDir, "data") };

      const bare = await runCliSource([], { cwd: isolatedDir, env: isolatedEnv });
      expect(bare.exitCode).toBe(0);
      expect(bare.stdout).toContain("daysplice <command> [options]");
      expect(bare.stdout).toContain("serve");

      const ver = await runCliSource(["--version"], { cwd: isolatedDir, env: isolatedEnv });
      expect(ver.exitCode).toBe(0);
      expect(ver.stdout).toMatch(/^daysplice v\d+\.\d+\.\d+ \(contract v1\.0\)\n$/);

      const subVer = await runCliSource(["serve", "--version"], {
        cwd: isolatedDir,
        env: isolatedEnv,
      });
      expect(subVer.exitCode).toBe(0);
      expect(subVer.stdout).toBe(ver.stdout);

      const bad = await runCliSource(["unknown-cmd"], { cwd: isolatedDir, env: isolatedEnv });
      expect(bad.exitCode).toBe(2);
      expect(bad.stderr).toContain('Unknown command "unknown-cmd"');

      const badHost = await runCliSource(["serve", "--host", "0.0.0.0"], {
        cwd: isolatedDir,
        env: isolatedEnv,
      });
      expect(badHost.exitCode).toBe(2);
      expect(badHost.stderr).toContain("loopback");

      const badStatusUrl = await runCliSource(["status", "--url", "https://example.com"], {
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

      const started = await spawnCliServe(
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
        { cwd: isolatedCwd },
      );

      try {
        const statusRes = await runCliSource(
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
      }
    },
  );
});
