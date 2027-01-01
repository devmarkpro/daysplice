import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli, type CliIo } from "../../src/cli/index.ts";
import {
  parseIconCacheClearResponseV1,
  parseIconCacheRefreshResponseV1,
  parseIconCacheStatusResponseV1,
} from "../../src/contracts/index.ts";
import {
  startFakeIconUpstream,
  SYNTHETIC_PNG_V1,
  SYNTHETIC_PNG_V2,
} from "../helpers/fakeIconUpstream.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-cli-icons-"));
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

function createBufferedIo(env: Readonly<Record<string, string | undefined>> = {}): {
  readonly io: Partial<CliIo>;
  readonly getStdout: () => string;
  readonly getStderr: () => string;
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  return {
    io: {
      writeStdout: (text) => stdout.push(text),
      writeStderr: (text) => stderr.push(text),
      env,
    },
    getStdout: () => stdout.join(""),
    getStderr: () => stderr.join(""),
  };
}

describe("CLI daysplice icons status|refresh|clear (#116)", () => {
  it("reports status, refreshes public domains and curated apps, honors config set icons.fetchOnline false, and clears disk cache", async () => {
    const dataDir = createTempDir();
    let currentPng = SYNTHETIC_PNG_V1;
    const upstream = await startFakeIconUpstream(() => ({
      status: 200,
      contentType: "image/png",
      body: currentPng,
    }));

    const env = {
      DAYSPLICE_ICON_TEST_UPSTREAM_URL: upstream.url,
      DAYSPLICE_ICON_DISABLE_LOCAL_APPS: "1",
    };

    try {
      // 1. Empty initial status (human + JSON)
      const statusHuman = createBufferedIo(env);
      expect(await runCli(["icons", "status", "--data-dir", dataDir], statusHuman.io)).toBe(0);
      expect(statusHuman.getStdout()).toContain("Daysplice icon cache status");
      expect(statusHuman.getStdout()).toContain("Fetch online:   yes");

      const statusJson = createBufferedIo(env);
      expect(
        await runCli(["icons", "status", "--data-dir", dataDir, "--json"], statusJson.io),
      ).toBe(0);
      const initial = parseIconCacheStatusResponseV1(JSON.parse(statusJson.getStdout()));
      expect(initial.entryCount).toBe(0);
      expect(initial.cacheVersion).toBe(0);

      // 2. Refresh single public domain -> populates cache and increments cacheVersion
      const refreshOne = createBufferedIo(env);
      expect(
        await runCli(
          ["icons", "refresh", "--domain", "github.com", "--data-dir", dataDir, "--json"],
          refreshOne.io,
        ),
      ).toBe(0);
      const refreshedOne = parseIconCacheRefreshResponseV1(JSON.parse(refreshOne.getStdout()));
      expect(refreshedOne.scope).toBe("site");
      expect(refreshedOne.refreshedCount).toBe(1);
      expect(refreshedOne.status.entryCount).toBe(1);
      expect(refreshedOne.status.cacheVersion).toBe(1);
      expect(upstream.requests).toHaveLength(1);

      // 3. Refresh curated app icon -> fetches curated domain
      const refreshApp = createBufferedIo(env);
      expect(
        await runCli(
          ["icons", "refresh", "--app", "Slack", "--data-dir", dataDir, "--json"],
          refreshApp.io,
        ),
      ).toBe(0);
      const refreshedApp = parseIconCacheRefreshResponseV1(JSON.parse(refreshApp.getStdout()));
      expect(refreshedApp.scope).toBe("app");
      expect(refreshedApp.refreshedCount).toBe(1);
      expect(refreshedApp.status.entryCount).toBe(2);
      expect(refreshedApp.status.cacheVersion).toBe(2);

      // 4. Refresh --all updates both entries with V2 PNG bytes
      currentPng = SYNTHETIC_PNG_V2;
      upstream.resetRequests();
      const refreshAll = createBufferedIo(env);
      expect(
        await runCli(["icons", "refresh", "--all", "--data-dir", dataDir, "--json"], refreshAll.io),
      ).toBe(0);
      const refreshedAll = parseIconCacheRefreshResponseV1(JSON.parse(refreshAll.getStdout()));
      expect(refreshedAll.scope).toBe("all");
      expect(refreshedAll.refreshedCount).toBe(2);
      expect(refreshedAll.status.cacheVersion).toBe(3);
      expect(upstream.requests).toHaveLength(2);

      // 5. Turn fetchOnline OFF via `daysplice config set icons.fetchOnline false` -> refresh skips without outbound calls
      const setOff = createBufferedIo(env);
      expect(
        await runCli(
          ["config", "set", "icons.fetchOnline", "false", "--data-dir", dataDir],
          setOff.io,
        ),
      ).toBe(0);

      upstream.resetRequests();
      const offlineRefresh = createBufferedIo(env);
      expect(
        await runCli(
          ["icons", "refresh", "--domain", "linear.app", "--data-dir", dataDir, "--json"],
          offlineRefresh.io,
        ),
      ).toBe(0);
      const offlineRes = parseIconCacheRefreshResponseV1(JSON.parse(offlineRefresh.getStdout()));
      expect(offlineRes.refreshedCount).toBe(0);
      expect(offlineRes.skippedCount).toBe(1);
      expect(upstream.requests).toHaveLength(0);

      // 6. Clear cache removes cached files cleanly
      const clearCap = createBufferedIo(env);
      expect(await runCli(["icons", "clear", "--data-dir", dataDir, "--json"], clearCap.io)).toBe(
        0,
      );
      const cleared = parseIconCacheClearResponseV1(JSON.parse(clearCap.getStdout()));
      expect(cleared.removedCount).toBe(2);
      expect(cleared.status.entryCount).toBe(0);
      expect(cleared.status.totalBytes).toBe(0);
    } finally {
      await upstream.close();
    }
  });

  it("exits 2 on private/ineligible --domain or contradictory refresh flags with zero network requests", async () => {
    const dataDir = createTempDir();
    const upstream = await startFakeIconUpstream(() => ({
      status: 200,
      contentType: "image/png",
      body: SYNTHETIC_PNG_V1,
    }));
    const env = {
      DAYSPLICE_ICON_TEST_UPSTREAM_URL: upstream.url,
      DAYSPLICE_ICON_DISABLE_LOCAL_APPS: "1",
    };

    try {
      for (const badArgs of [
        ["icons", "refresh", "--domain", "localhost", "--data-dir", dataDir],
        ["icons", "refresh", "--domain", "wiki.internal", "--data-dir", dataDir],
        ["icons", "refresh", "--domain", "hidden.onion", "--data-dir", dataDir],
        ["icons", "refresh", "--domain", "192.168.1.1", "--data-dir", dataDir],
        ["icons", "refresh", "--domain", "https://github.com/org/repo", "--data-dir", dataDir],
        ["icons", "refresh", "--all", "--domain", "github.com", "--data-dir", dataDir],
        ["icons", "refresh", "--domain", "github.com", "--app", "Slack", "--data-dir", dataDir],
      ]) {
        const cap = createBufferedIo(env);
        expect(await runCli(badArgs, cap.io), `expected exit 2 for ${badArgs.join(" ")}`).toBe(2);
        expect(cap.getStderr()).toContain("Error:");
      }
      expect(upstream.requests).toHaveLength(0);
    } finally {
      await upstream.close();
    }
  });

  it("resolves relative --config paths using io.cwd consistently across status, refresh, and clear", async () => {
    const workDir = createTempDir();
    const dataDir = path.join(workDir, "data");
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(
      path.join(workDir, "custom-config.json"),
      JSON.stringify({ icons: { fetchOnline: false, source: "google" } }, null, 2),
      { mode: 0o600 },
    );

    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runCli(
      ["icons", "status", "--data-dir", dataDir, "--config", "custom-config.json", "--json"],
      {
        cwd: workDir,
        writeStdout: (text) => stdout.push(text),
        writeStderr: (text) => stderr.push(text),
        env: {},
      },
    );
    expect(code, stderr.join("")).toBe(0);
    const status = parseIconCacheStatusResponseV1(JSON.parse(stdout.join("")));
    expect(status.fetchOnline).toBe(false);
    expect(status.source).toBe("google");
  });
});

describe("CLI daysplice icons status failure reasons (#135)", () => {
  it("shows failed lookups with their reasons in text and JSON", async () => {
    const dataDir = createTempDir();
    const upstream = await startFakeIconUpstream((_provider, domain) =>
      domain === "no-icon.org"
        ? { status: 404 }
        : { status: 200, contentType: "image/png", body: SYNTHETIC_PNG_V1 },
    );
    const env = {
      DAYSPLICE_ICON_TEST_UPSTREAM_URL: upstream.url,
      DAYSPLICE_ICON_DISABLE_LOCAL_APPS: "1",
    };

    try {
      const empty = createBufferedIo(env);
      expect(await runCli(["icons", "status", "--data-dir", dataDir], empty.io)).toBe(0);
      expect(empty.getStdout()).toContain("  Failed lookups: 0\n");

      const refresh = createBufferedIo(env);
      expect(
        await runCli(["icons", "refresh", "--domain", "no-icon.org", "--data-dir", dataDir, "--json"], refresh.io),
      ).toBe(0);
      expect(parseIconCacheRefreshResponseV1(JSON.parse(refresh.getStdout())).failedCount).toBe(1);

      const human = createBufferedIo(env);
      expect(await runCli(["icons", "status", "--data-dir", dataDir], human.io)).toBe(0);
      expect(human.getStdout()).toContain("  Failed lookups: 1 (1 no icon available)\n");
      expect(human.getStdout()).not.toContain("no-icon.org");

      const json = createBufferedIo(env);
      expect(await runCli(["icons", "status", "--data-dir", dataDir, "--json"], json.io)).toBe(0);
      expect(parseIconCacheStatusResponseV1(JSON.parse(json.getStdout())).failedLookups).toEqual([
        { reason: "not-found", count: 1 },
      ]);
    } finally {
      await upstream.close();
    }
  });
});
