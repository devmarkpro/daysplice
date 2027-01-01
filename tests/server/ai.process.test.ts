import { Buffer } from "node:buffer";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it } from "vitest";
import {
  AiQueueError,
  StderrRingBuffer,
  buildSanitizedCliEnv,
  createAiRunQueue,
  isWindowsShellShimPath,
  resolveCliExecutable,
  runHardenedCliProcess,
} from "../../src/server/ai/index.ts";
import {
  createFakeAiCliExecutable,
  type FakeAiCliInvocationRecord,
} from "../helpers/fakeAiCli.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { readonly code: unknown }).code)
        : "";
    return code !== "ESRCH";
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("hardened AI CLI subprocess runner and prioritized queue (#105)", () => {
  it("strips DAYSPLICE_* and ActivityWatch keys while preserving base + provider auth env", () => {
    const sanitized = buildSanitizedCliEnv(
      {
        PATH: "/usr/bin:/bin",
        HOME: "/Users/example",
        LANG: "en_US.UTF-8",
        LC_ALL: "en_US.UTF-8",
        DAYSPLICE_MCP_TOKEN: "dsp_mcp_secret",
        DAYSPLICE_AW_API_KEY: "aw-secret",
        DAYSPLICE_UI_BOOTSTRAP_SECRET: "ui-secret",
        AW_API_KEY: "aw-raw-secret",
        ACTIVITYWATCH_TOKEN: "aw-token",
        ANTHROPIC_API_KEY: "anth-allowed",
        OPENAI_API_KEY: "openai-not-allowed-for-claude",
        UNRELATED_SECRET: "must-strip",
      },
      ["ANTHROPIC_API_KEY"],
    );

    expect(sanitized["PATH"]).toBe("/usr/bin:/bin");
    expect(sanitized["HOME"]).toBe("/Users/example");
    expect(sanitized["LC_ALL"]).toBe("en_US.UTF-8");
    expect(sanitized["ANTHROPIC_API_KEY"]).toBe("anth-allowed");
    expect(sanitized["NO_COLOR"]).toBe("1");
    expect(sanitized["DAYSPLICE_MCP_TOKEN"]).toBeUndefined();
    expect(sanitized["DAYSPLICE_AW_API_KEY"]).toBeUndefined();
    expect(sanitized["DAYSPLICE_UI_BOOTSTRAP_SECRET"]).toBeUndefined();
    expect(sanitized["AW_API_KEY"]).toBeUndefined();
    expect(sanitized["ACTIVITYWATCH_TOKEN"]).toBeUndefined();
    expect(sanitized["OPENAI_API_KEY"]).toBeUndefined();
    expect(sanitized["UNRELATED_SECRET"]).toBeUndefined();
  });

  it("caps stderr in a 64 KiB ring buffer keeping only the tail", () => {
    const ring = new StderrRingBuffer(32);
    ring.append(Buffer.from("0123456789abcdef", "utf8"));
    ring.append(Buffer.from("GHIJKLMNOPQRSTUV", "utf8"));
    ring.append(Buffer.from("WXYZ1234", "utf8"));
    expect(ring.byteLength).toBe(32);
    expect(ring.toUtf8()).toBe("89abcdefGHIJKLMNOPQRSTUVWXYZ1234");
  });

  it("refuses Windows .cmd/.bat/.ps1 shims on both config path and PATH lookup", () => {
    expect(isWindowsShellShimPath("C:\\tools\\claude.cmd")).toBe(true);
    expect(isWindowsShellShimPath("/tmp/codex.bat")).toBe(true);
    expect(isWindowsShellShimPath("/tmp/agy.PS1")).toBe(true);
    expect(isWindowsShellShimPath("/usr/local/bin/claude")).toBe(false);
    expect(isWindowsShellShimPath("C:\\tools\\claude.exe")).toBe(false);

    const binDir = makeTempDir("daysplice-shim-");
    const cmdPath = path.join(binDir, "claude.cmd");
    fs.writeFileSync(cmdPath, "@echo off\r\necho shim\r\n", "utf8");

    const fromConfig = resolveCliExecutable("claude", cmdPath);
    expect(fromConfig.ok).toBe(false);
    if (!fromConfig.ok) {
      expect(fromConfig.reason).toBe("windows-shim");
    }

    const fromPath = resolveCliExecutable("claude", null, {
      env: { PATH: binDir },
      platform: "win32",
    });
    expect(fromPath.ok).toBe(false);
    if (!fromPath.ok) {
      expect(fromPath.reason).toBe("windows-shim");
    }
  });

  it("runs inside an isolated empty 0700 temp cwd deleted on exit, with stdin-only prompt and stripped env", async () => {
    const dir = makeTempDir("daysplice-proc-ok-");
    const recordPath = path.join(dir, "record.json");
    const exe = createFakeAiCliExecutable(dir, "fake-claude", {
      provider: "claude",
      scenario: "ok",
      recordPath,
    });

    const promptSentinel = "SYNTHETIC_STDIN_ONLY_PROMPT_42";
    const result = await runHardenedCliProcess({
      executablePath: exe,
      prepare: () => ({
        args: ["-p", "--output-format", "json"],
        stdinText: promptSentinel,
      }),
      authEnvPatterns: ["ANTHROPIC_API_KEY"],
      timeoutMs: 10_000,
      env: {
        PATH: process.env["PATH"],
        HOME: process.env["HOME"],
        DAYSPLICE_MCP_TOKEN: "dsp_mcp_must_strip",
        DAYSPLICE_AW_API_KEY: "aw_must_strip",
        DAYSPLICE_UI_BOOTSTRAP_SECRET: "ui_must_strip",
        AW_API_KEY: "aw_env_must_strip",
        ANTHROPIC_API_KEY: "anth_ok",
      },
    });

    expect(result.terminationReason).toBe("completed");
    expect(result.exitCode).toBe(0);

    const record = JSON.parse(fs.readFileSync(recordPath, "utf8")) as FakeAiCliInvocationRecord;
    expect(record.cwdEntries).toEqual([]);
    if (process.platform !== "win32") {
      expect(record.cwdModeOctal).toBe("0700");
    }
    expect(fs.existsSync(record.cwd)).toBe(false);
    expect(record.stdin).toBe(promptSentinel);
    expect(record.argv.join(" ")).not.toContain(promptSentinel);
    expect(record.envSubset["DAYSPLICE_MCP_TOKEN"]).toBeUndefined();
    expect(record.envSubset["DAYSPLICE_AW_API_KEY"]).toBeUndefined();
    expect(record.envSubset["DAYSPLICE_UI_BOOTSTRAP_SECRET"]).toBeUndefined();
    expect(record.envSubset["AW_API_KEY"]).toBeUndefined();
    expect(record.envSubset["ANTHROPIC_API_KEY"]).toBe("anth_ok");
  });

  it("kills the entire process group (parent + descendant) on timeout within <= 3s and cleans temp cwd", async () => {
    const dir = makeTempDir("daysplice-proc-hang-");
    const pidFilePath = path.join(dir, "pids.json");
    const recordPath = path.join(dir, "record.json");
    const exe = createFakeAiCliExecutable(dir, "fake-hang", {
      provider: "claude",
      scenario: "hang",
      pidFilePath,
      recordPath,
    });

    const started = Date.now();
    const result = await runHardenedCliProcess({
      executablePath: exe,
      prepare: () => ({ args: ["-p"], stdinText: "ping\n" }),
      authEnvPatterns: [],
      timeoutMs: 700,
      killGraceMs: 200,
    });
    const elapsed = Date.now() - started;

    expect(result.terminationReason).toBe("timeout");
    expect(result.stdout).toBe("");
    expect(elapsed).toBeLessThan(3_000);

    const record = JSON.parse(fs.readFileSync(recordPath, "utf8")) as FakeAiCliInvocationRecord;
    expect(fs.existsSync(record.cwd)).toBe(false);

    expect(fs.existsSync(pidFilePath)).toBe(true);
    const pids = JSON.parse(fs.readFileSync(pidFilePath, "utf8")) as {
      parentPid: number;
      childPid: number;
    };
    expect(Number.isInteger(pids.parentPid) && pids.parentPid > 0).toBe(true);
    expect(Number.isInteger(pids.childPid) && pids.childPid > 0).toBe(true);
    // Process group must already be stopped before runHardenedCliProcess resolves
    expect(isPidAlive(pids.parentPid)).toBe(false);
    if (process.platform !== "win32") {
      expect(isPidAlive(pids.childPid)).toBe(false);
    }
  });

  it("aborts cleanly on AbortSignal cancellation and enforces the 1 MiB stdout cap", async () => {
    const dir = makeTempDir("daysplice-proc-caps-");
    const hangExe = createFakeAiCliExecutable(dir, "fake-cancel", {
      provider: "claude",
      scenario: "hang",
    });
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 120);

    const cancelled = await runHardenedCliProcess({
      executablePath: hangExe,
      prepare: () => ({ args: ["-p"], stdinText: "ping\n" }),
      authEnvPatterns: [],
      timeoutMs: 10_000,
      killGraceMs: 150,
      signal: controller.signal,
    });
    expect(cancelled.terminationReason).toBe("cancelled");
    expect(cancelled.stdout).toBe("");

    const oversizedExe = createFakeAiCliExecutable(dir, "fake-big", {
      provider: "claude",
      scenario: "oversized",
    });
    const oversized = await runHardenedCliProcess({
      executablePath: oversizedExe,
      prepare: () => ({ args: ["-p"], stdinText: "ping\n" }),
      authEnvPatterns: [],
      timeoutMs: 10_000,
      killGraceMs: 150,
    });
    expect(oversized.terminationReason).toBe("output-too-large");
    expect(oversized.stdout).toBe("");
  });

  it("serializes runs (1 active, max 3 queued), prioritizes interactive ahead of background, and cancels cleanly", async () => {
    const queue = createAiRunQueue({ maxActive: 1, maxQueued: 3 });
    const order: string[] = [];

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });

    const p1 = queue.enqueue("background", async () => {
      order.push("bg-1-start");
      await firstGate;
      order.push("bg-1-end");
      return "bg-1";
    });

    const p2 = queue.enqueue("background", async () => {
      order.push("bg-2");
      return "bg-2";
    });

    const cancelQueuedController = new AbortController();
    const p3 = queue.enqueue(
      "background",
      async () => {
        order.push("bg-3-should-not-run");
        return "bg-3";
      },
      cancelQueuedController.signal,
    );

    const p4 = queue.enqueue("interactive", async () => {
      order.push("interactive-1");
      return "interactive-1";
    });

    expect(queue.getStatus()).toEqual({ activeCount: 1, queuedCount: 3, maxQueued: 3 });

    // 4th queued task exceeds maxQueued=3
    await expect(
      queue.enqueue("background", async () => "overflow"),
    ).rejects.toBeInstanceOf(AiQueueError);

    // Cancel queued p3 before it ever starts
    cancelQueuedController.abort();
    await expect(p3).rejects.toMatchObject({ code: "cancelled" });
    expect(queue.getStatus()).toEqual({ activeCount: 1, queuedCount: 2, maxQueued: 3 });

    releaseFirst();
    const [r1, r2, r4] = await Promise.all([p1, p2, p4]);
    expect([r1, r2, r4]).toEqual(["bg-1", "bg-2", "interactive-1"]);
    // Interactive ran ahead of queued bg-2!
    expect(order).toEqual(["bg-1-start", "bg-1-end", "interactive-1", "bg-2"]);
    expect(queue.getStatus()).toEqual({ activeCount: 0, queuedCount: 0, maxQueued: 3 });
  });
});
