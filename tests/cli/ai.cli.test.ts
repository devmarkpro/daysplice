import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import { runCli, type CliIo } from "../../src/cli/index.ts";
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

function createBufferedIo(overrides: {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly confirm?: (prompt: string) => Promise<boolean>;
}): { readonly io: CliIo; readonly getStdout: () => string; readonly getStderr: () => string } {
  let stdout = "";
  let stderr = "";
  const io: CliIo = {
    writeStdout: (text) => {
      stdout += text;
    },
    writeStderr: (text) => {
      stderr += text;
    },
    env: overrides.env ?? { PATH: "" },
    cwd: overrides.cwd,
    platform: process.platform,
    homedir: overrides.cwd,
    openBrowser: () => ({ launched: true }),
    ...(overrides.confirm !== undefined ? { confirm: overrides.confirm } : {}),
  };
  return {
    io,
    getStdout: () => stdout,
    getStderr: () => stderr,
  };
}

describe("daysplice ai doctor, ai setup, and shell completions (#105)", () => {
  it("runs `daysplice ai doctor` statically and with `--live`, verifying versions, flags, and synthetic ping", async () => {
    const dir = makeTempDir("daysplice-cli-ai-doctor-");
    const binDir = path.join(dir, "bin");
    const dataDir = path.join(dir, "data");
    createFakeAiCliExecutable(binDir, "claude", {
      provider: "claude",
      scenario: "ok",
      version: "2.1.358",
    });
    createFakeAiCliExecutable(binDir, "codex", {
      provider: "codex",
      scenario: "unsupported-flag",
      version: "0.175.0",
    });

    const staticRun = createBufferedIo({ cwd: dir, env: { PATH: binDir } });
    const staticCode = await runCli(
      ["ai", "doctor", "--data-dir", dataDir, "--json"],
      staticRun.io,
    );
    expect(staticCode).toBe(0);
    const staticJson = JSON.parse(staticRun.getStdout()) as {
      mode: string;
      providers: {
        id: string;
        status: string;
        version: string | null;
        flagsVerified: boolean;
        missingFlags: string[];
        liveTest?: unknown;
      }[];
    };
    expect(staticJson.mode).toBe("static");
    expect(staticJson.providers.find((p) => p.id === "claude")?.status).toBe("ready");
    expect(staticJson.providers.find((p) => p.id === "claude")?.liveTest).toBeUndefined();
    const codex = staticJson.providers.find((p) => p.id === "codex");
    expect(codex?.status).toBe("unsupported-version");
    expect(codex?.flagsVerified).toBe(false);
    expect((codex?.missingFlags.length ?? 0) > 0).toBe(true);
    expect(staticJson.providers.find((p) => p.id === "agy")?.status).toBe("not-installed");

    // Live ping on claude succeeds
    const liveOk = createBufferedIo({ cwd: dir, env: { PATH: binDir } });
    const liveOkCode = await runCli(
      ["ai", "doctor", "--provider", "claude", "--live", "--data-dir", dataDir, "--json"],
      liveOk.io,
    );
    expect(liveOkCode).toBe(0);
    const liveJson = JSON.parse(liveOk.getStdout()) as {
      ok: boolean;
      mode: string;
      providers: { id: string; liveTest: { ok: boolean; syntheticPingOnly: boolean } }[];
    };
    expect(liveJson.ok).toBe(true);
    expect(liveJson.mode).toBe("live");
    expect(liveJson.providers[0]?.liveTest.ok).toBe(true);
    expect(liveJson.providers[0]?.liveTest.syntheticPingOnly).toBe(true);

    // Selecting an unsupported provider exits 1
    const badProviderRun = createBufferedIo({ cwd: dir, env: { PATH: binDir } });
    expect(
      await runCli(
        ["ai", "doctor", "--provider", "codex", "--data-dir", dataDir, "--json"],
        badProviderRun.io,
      ),
    ).toBe(1);
  });

  it("runs `daysplice ai setup` with confirmation guard and atomic 0600 config.json persistence preserving secrets", async () => {
    const dir = makeTempDir("daysplice-cli-ai-setup-");
    const binDir = path.join(dir, "bin");
    const dataDir = path.join(dir, "data");
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const configPath = path.join(dataDir, "config.json");
    fs.writeFileSync(
      configPath,
      `${JSON.stringify({ activityWatchApiKey: "keep-secret-key", reportingTimeZone: "UTC" }, null, 2)}\n`,
      { encoding: "utf8", mode: 0o600 },
    );

    createFakeAiCliExecutable(binDir, "opencode", {
      provider: "opencode",
      scenario: "ok",
      version: "2.7.0",
    });

    // Declining confirmation leaves config untouched
    const declined = createBufferedIo({
      cwd: dir,
      env: { PATH: binDir },
      confirm: async () => false,
    });
    expect(await runCli(["ai", "setup", "--data-dir", dataDir], declined.io)).toBe(1);
    expect(JSON.parse(fs.readFileSync(configPath, "utf8"))).not.toHaveProperty("ai");

    // Accepting with --yes --enable persists 0600 config.json while preserving existing keys
    const accepted = createBufferedIo({ cwd: dir, env: { PATH: binDir } });
    const code = await runCli(
      ["ai", "setup", "--provider", "opencode", "--enable", "--yes", "--data-dir", dataDir, "--json"],
      accepted.io,
    );
    expect(code).toBe(0);
    const out = JSON.parse(accepted.getStdout()) as {
      ok: boolean;
      configured: boolean;
      activeProvider: string;
      enabled: boolean;
    };
    expect(out.ok).toBe(true);
    expect(out.configured).toBe(true);
    expect(out.activeProvider).toBe("opencode");
    expect(out.enabled).toBe(true);

    if (process.platform !== "win32") {
      expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
    }
    const disk = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
      activityWatchApiKey: string;
      ai: { enabled: boolean; activeProvider: string };
    };
    expect(disk.activityWatchApiKey).toBe("keep-secret-key");
    expect(disk.ai.enabled).toBe(true);
    expect(disk.ai.activeProvider).toBe("opencode");

    // `config show --json` includes secret-free AI summary
    const show = createBufferedIo({ cwd: dir, env: { PATH: binDir } });
    expect(await runCli(["config", "show", "--data-dir", dataDir, "--json"], show.io)).toBe(0);
    const showJson = JSON.parse(show.getStdout()) as {
      service: { ai: { enabled: boolean; activeProvider: string } };
    };
    expect(showJson.service.ai.enabled).toBe(true);
    expect(showJson.service.ai.activeProvider).toBe("opencode");
    expect(show.getStdout()).not.toContain("keep-secret-key");
  });

  it("includes `ai`, `doctor`, and `setup` in registry-generated zsh, bash, and fish completions", async () => {
    const dir = makeTempDir("daysplice-cli-ai-comp-");
    for (const shell of ["zsh", "bash", "fish"] as const) {
      const run = createBufferedIo({ cwd: dir });
      expect(await runCli(["completion", shell], run.io)).toBe(0);
      const script = run.getStdout();
      expect(script).toContain("ai");
      expect(script).toContain("doctor");
      expect(script).toContain("setup");
      expect(script).toContain("--live");
      expect(script).toContain("--provider");
    }
  });
});
