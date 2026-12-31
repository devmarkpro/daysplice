import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLI_COMMAND_TREE,
  GLOBAL_OPTIONS,
  parseCliArgv,
  prepareMcpTokenRegistration,
  runCli,
  writeOwnerOnlyTokenFile,
  type CliIo,
} from "../../src/cli/index.ts";
import { DEFAULT_MCP_READ_SCOPES, MCP_TOKEN_PREFIX } from "../../src/contracts/index.ts";
import { runMcpStdioServer } from "../../src/mcp/index.ts";
import { computeMcpTokenSha256Hex, generateLocalMcpToken } from "../../src/server/auth/index.ts";
import { execCliCommand } from "../helpers/cliTestUtils.ts";
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-cli-mcp-");
const CLI_SOURCE_ENTRY = path.resolve(process.cwd(), "src/cli/main.ts");

afterEach(async () => {
  vi.useRealTimers();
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
    env: {},
    openBrowser: () => Promise.resolve({ launched: true }),
    ...overrides,
  };
  return {
    io,
    cwd: isolatedCwd,
    getStdout: () => stdoutChunks.join(""),
    getStderr: () => stderrChunks.join(""),
  };
}

describe("CLI mcp subcommands: parsing, security validation, and scoped token provisioning (#55)", () => {
  it("parses mcp serve and mcp token create options cleanly, rejects forbidden secret flags/--json/non-loopback URLs, and allows -t values on other commands", async () => {
    expect(
      parseCliArgv(
        [
          "mcp",
          "serve",
          "--url",
          "http://127.0.0.1:43110",
          "--token-file",
          "/tmp/tok",
          "--timeout",
          "5000",
          "--allow-write-proposals",
        ],
        CLI_COMMAND_TREE,
        GLOBAL_OPTIONS,
      ),
    ).toEqual({
      kind: "command",
      handlerId: "mcp.serve",
      commandPath: ["mcp", "serve"],
      options: {
        url: "http://127.0.0.1:43110",
        "token-file": "/tmp/tok",
        timeout: 5000,
        "allow-write-proposals": true,
      },
      positionals: [],
    });

    // Forbidden CLI secret flags on `mcp serve` exit 2 with process-list warning
    for (const badArgs of [
      ["mcp", "serve", "--token", "dsp_mcp_secret"],
      ["mcp", "serve", "--token=dsp_mcp_secret"],
      ["mcp", "serve", "--mcp-token", "dsp_mcp_secret"],
      ["mcp", "serve", "-t", "dsp_mcp_secret"],
    ]) {
      const cap = createBufferedIo();
      const code = await runCli(badArgs, cap.io);
      expect(code).toBe(2);
      expect(cap.getStdout()).toBe("");
      expect(cap.getStderr()).toContain("command-line flags is forbidden");
    }

    // Valid `--label=-test` on `mcp token create` is NOT falsely rejected as `-t`
    const dashLabelCap = createBufferedIo();
    expect(
      await runCli(["mcp", "token", "create", "--label=-test-client", "--json"], dashLabelCap.io),
    ).toBe(0);
    expect((JSON.parse(dashLabelCap.getStdout()) as { label: string }).label).toBe("-test-client");

    // --json is forbidden on mcp serve (stdout is strictly MCP JSON-RPC frames)
    const jsonCap = createBufferedIo();
    expect(await runCli(["mcp", "serve", "--json"], jsonCap.io)).toBe(2);
    expect(jsonCap.getStdout()).toBe("");
    expect(jsonCap.getStderr()).toContain("MCP JSON-RPC");

    // Non-loopback or https:// URL (via flag or DAYSPLICE_URL env) rejected on mcp serve with exit 2
    const badUrlCap = createBufferedIo();
    expect(await runCli(["mcp", "serve", "--url", "https://127.0.0.1:43110"], badUrlCap.io)).toBe(2);
    expect(badUrlCap.getStderr()).toContain("http://");

    const remoteUrlCap = createBufferedIo();
    expect(await runCli(["mcp", "serve", "--url", "http://192.168.1.5:43110"], remoteUrlCap.io)).toBe(
      2,
    );
    expect(remoteUrlCap.getStderr()).toContain("loopback");

    const remoteEnvCap = createBufferedIo({ env: { DAYSPLICE_URL: "http://192.168.1.5:43110" } });
    expect(await runCli(["mcp", "serve"], remoteEnvCap.io)).toBe(2);
    expect(remoteEnvCap.getStderr()).toContain("loopback");
  });

  it("handles runMcpStdioServer stdin-EOF shutdown cleanly with stderr-only notices and zero stdout bytes", async () => {
    const tokenDir = harness.createTempDir();
    const tokenFile = path.join(tokenDir, "mcp.token");
    const generated = generateLocalMcpToken();
    fs.writeFileSync(tokenFile, `${generated.token}\n`, { mode: 0o600 });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stdoutChunks: string[] = [];
    const stderrChunks: string[] = [];
    stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk.toString("utf8")));

    // End stdin immediately to exercise already-ended/EOF graceful shutdown
    stdin.end();
    const exitCode = await runMcpStdioServer(
      { serverVersion: "0.1.0" },
      {
        env: {
          DAYSPLICE_URL: "http://127.0.0.1:43110",
          DAYSPLICE_MCP_TOKEN_FILE: tokenFile,
        },
        argv: [],
        cwd: tokenDir,
        stdin,
        stdout,
        writeStderr: (text) => stderrChunks.push(text),
      },
    );

    expect(exitCode).toBe(0);
    expect(stdoutChunks.join("")).toBe("");
    const stderrText = stderrChunks.join("");
    expect(stderrText).toContain("Daysplice MCP server v0.1.0 (read-only)");
    expect(stderrText).not.toContain(generated.token);
  });

  it("generates read-only default tokens and validates custom scopes, id, and deterministic frozen-clock expiry", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-06-01T12:00:00.000Z"));

    const cap = createBufferedIo();
    expect(await runCli(["mcp", "token", "create", "--json"], cap.io)).toBe(0);
    const created = JSON.parse(cap.getStdout()) as {
      id: string;
      label: string;
      token: string;
      tokenSha256: string;
      scopes: string[];
      hasSensitiveScopes: boolean;
      hasWriteScopes: boolean;
      tokenWrittenToFile: boolean;
      registered: boolean;
    };
    expect(created.id).toBe("local-agent-readonly");
    expect(created.token.startsWith(MCP_TOKEN_PREFIX)).toBe(true);
    expect(created.tokenSha256).toBe(computeMcpTokenSha256Hex(created.token));
    expect(created.scopes).toEqual([...DEFAULT_MCP_READ_SCOPES]);
    expect(created.hasSensitiveScopes).toBe(false);
    expect(created.hasWriteScopes).toBe(false);
    expect(created.tokenWrittenToFile).toBe(false);
    expect(created.registered).toBe(false);

    // Custom scopes (deduplicated) + deterministic future expiry relative to frozen clock
    const customCap = createBufferedIo();
    const futureExpiry = "2026-06-08T12:00:00.000Z";
    expect(
      await runCli(
        [
          "mcp",
          "token",
          "create",
          "--id",
          "claude_propose",
          "--label",
          "Claude Propose",
          "--scopes",
          "read:devices,read:timeline,read:timeline,read:titles,write:entries",
          "--expires",
          futureExpiry,
          "--json",
        ],
        customCap.io,
      ),
    ).toBe(0);
    const customJson = JSON.parse(customCap.getStdout()) as {
      id: string;
      label: string;
      scopes: string[];
      expiresAt: string;
      hasSensitiveScopes: boolean;
      hasWriteScopes: boolean;
    };
    expect(customJson.id).toBe("claude_propose");
    expect(customJson.label).toBe("Claude Propose");
    expect(customJson.scopes).toEqual([
      "read:devices",
      "read:timeline",
      "read:titles",
      "write:entries",
    ]);
    expect(customJson.expiresAt).toBe(futureExpiry);
    expect(customJson.hasSensitiveScopes).toBe(true);
    expect(customJson.hasWriteScopes).toBe(true);

    // Invalid id, invalid scope, empty comma scope, and past expiry (relative to frozen clock) exit 2
    for (const invalidArgs of [
      ["mcp", "token", "create", "--id", "bad id with spaces"],
      ["mcp", "token", "create", "--scopes", "read:devices,bogus:scope"],
      ["mcp", "token", "create", "--scopes", "read:devices,"],
      ["mcp", "token", "create", "--expires", "2026-06-01T11:59:59.000Z"],
      ["mcp", "token", "create", "--expires", "not-a-date"],
    ]) {
      const errCap = createBufferedIo();
      expect(await runCli(invalidArgs, errCap.io)).toBe(2);
      expect(errCap.getStderr()).toContain("Error:");
    }
  });

  it("writes 0600 token files without echoing plaintext secrets and rejects existing files, symlinks, and intermediate symlinked ancestors", async () => {
    const tempDir = harness.createTempDir();
    const tokenPath = path.join(tempDir, "nested", "mcp.token");

    const cap = createBufferedIo();
    expect(
      await runCli(
        ["mcp", "token", "create", "--id", "file-tok", "--write-token-file", tokenPath, "--json"],
        cap.io,
      ),
    ).toBe(0);

    const parsed = JSON.parse(cap.getStdout()) as {
      token?: string;
      tokenSha256: string;
      tokenWrittenToFile: boolean;
      tokenFilePath: string;
    };
    expect(parsed.token).toBeUndefined();
    expect(parsed.tokenWrittenToFile).toBe(true);
    expect(parsed.tokenFilePath).toBe(tokenPath);

    const rawFile = fs.readFileSync(tokenPath, "utf8").trim();
    expect(rawFile.startsWith(MCP_TOKEN_PREFIX)).toBe(true);
    expect(computeMcpTokenSha256Hex(rawFile)).toBe(parsed.tokenSha256);
    expect(cap.getStdout()).not.toContain(rawFile);

    if (process.platform !== "win32") {
      const fileMode = fs.statSync(tokenPath).mode & 0o777;
      const dirMode = fs.statSync(path.dirname(tokenPath)).mode & 0o777;
      expect(fileMode).toBe(0o600);
      expect(dirMode).toBe(0o700);
    }

    // Rejects overwriting an existing token file
    const existsCap = createBufferedIo();
    expect(
      await runCli(["mcp", "token", "create", "--write-token-file", tokenPath], existsCap.io),
    ).toBe(1);
    expect(existsCap.getStderr()).toContain("already exists");

    // Rejects symlinked target path
    const symlinkTarget = path.join(tempDir, "symlink.token");
    fs.symlinkSync(path.join(tempDir, "nonexistent-real.token"), symlinkTarget);
    const symCap = createBufferedIo();
    expect(
      await runCli(["mcp", "token", "create", "--write-token-file", symlinkTarget], symCap.io),
    ).toBe(1);
    expect(symCap.getStderr()).toContain("symbolic link");

    // Rejects symlinked parent directory AND intermediate symlinked ancestor with existing child dir
    const realDir = path.join(tempDir, "real-dir");
    const existingChild = path.join(realDir, "existing-child");
    fs.mkdirSync(existingChild, { recursive: true, mode: 0o700 });
    const symlinkDir = path.join(tempDir, "sym-dir");
    fs.symlinkSync(realDir, symlinkDir);
    expect(() =>
      writeOwnerOnlyTokenFile(path.join(symlinkDir, "sub", "tok"), "dsp_mcp_abc", {
        cwd: tempDir,
      }),
    ).toThrow(/symbolic link/);
    expect(() =>
      writeOwnerOnlyTokenFile(path.join(symlinkDir, "existing-child", "tok"), "dsp_mcp_abc", {
        cwd: tempDir,
      }),
    ).toThrow(/symbolic link/);
  });

  it("atomically registers only tokenSha256, rejects equal token/config paths, symlinks, duplicates, broad configs, and serializes concurrent registrations", { timeout: 30_000 }, async () => {
    const dataDir = harness.createTempDir();
    const configPath = path.join(dataDir, "config.json");
    const existingAwKey = "existing-aw-secret-key-123";
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        reportingTimeZone: "Europe/Amsterdam",
        activityWatchUrl: "http://127.0.0.1:5612",
        activityWatchApiKey: existingAwKey,
      }),
      { mode: 0o600 },
    );

    // Rejects equal --write-token-file and config.json paths (including case-variants on darwin/win32)
    const samePathCap = createBufferedIo({ platform: "darwin" });
    expect(
      await runCli(
        [
          "mcp",
          "token",
          "create",
          "--id",
          "same-path",
          "--write-token-file",
          path.join(dataDir, "CONFIG.JSON"),
          "--register",
          "--data-dir",
          dataDir,
        ],
        samePathCap.io,
      ),
    ).toBe(2);
    expect(samePathCap.getStderr()).toContain("must not be the same path");

    // Rejects symlinked --data-dir and symlinked config.json under --register
    const symlinkDataDir = path.join(harness.createTempDir(), "linked-data");
    fs.symlinkSync(dataDir, symlinkDataDir);
    const symDirCap = createBufferedIo();
    expect(
      await runCli(
        ["mcp", "token", "create", "--id", "sym-dir-tok", "--register", "--data-dir", symlinkDataDir],
        symDirCap.io,
      ),
    ).toBe(1);
    expect(symDirCap.getStderr()).toContain("symbolic link");

    const symCfgPath = path.join(harness.createTempDir(), "linked-config.json");
    fs.symlinkSync(configPath, symCfgPath);
    const symCfgCap = createBufferedIo();
    expect(
      await runCli(
        ["mcp", "token", "create", "--id", "sym-cfg-tok", "--register", "--config", symCfgPath],
        symCfgCap.io,
      ),
    ).toBe(1);
    expect(symCfgCap.getStderr()).toContain("symbolic link");

    // Standard --write-token-file + --register preserves existing settings & writes only hash
    const tokenFile = path.join(harness.createTempDir(), "claude.token");
    const regCap = createBufferedIo();
    expect(
      await runCli(
        [
          "mcp",
          "token",
          "create",
          "--id",
          "claude-readonly",
          "--label",
          "Claude Desktop",
          "--write-token-file",
          tokenFile,
          "--register",
          "--data-dir",
          dataDir,
          "--json",
        ],
        regCap.io,
      ),
    ).toBe(0);

    const rawSecret = fs.readFileSync(tokenFile, "utf8").trim();
    const rawConfigText = fs.readFileSync(configPath, "utf8");
    expect(rawConfigText).not.toContain(rawSecret);

    const savedConfig = JSON.parse(rawConfigText) as {
      reportingTimeZone: string;
      activityWatchUrl: string;
      activityWatchApiKey: string;
      mcpTokens: {
        id: string;
        label: string;
        token?: string;
        tokenSha256: string;
        scopes: string[];
      }[];
    };
    expect(savedConfig.reportingTimeZone).toBe("Europe/Amsterdam");
    expect(savedConfig.activityWatchUrl).toBe("http://127.0.0.1:5612");
    expect(savedConfig.activityWatchApiKey).toBe(existingAwKey);
    expect(savedConfig.mcpTokens).toHaveLength(1);
    expect(savedConfig.mcpTokens[0]?.id).toBe("claude-readonly");
    expect(savedConfig.mcpTokens[0]?.token).toBeUndefined();
    expect(savedConfig.mcpTokens[0]?.tokenSha256).toBe(computeMcpTokenSha256Hex(rawSecret));
    expect(savedConfig.mcpTokens[0]?.scopes).toEqual([...DEFAULT_MCP_READ_SCOPES]);

    if (process.platform !== "win32") {
      expect(fs.statSync(configPath).mode & 0o777).toBe(0o600);
    }

    // Duplicate ID rejected BEFORE creating the new token file (no orphan secret left behind)
    const orphanTokenFile = path.join(harness.createTempDir(), "should-not-exist.token");
    const dupCap = createBufferedIo();
    expect(
      await runCli(
        [
          "mcp",
          "token",
          "create",
          "--id",
          "claude-readonly",
          "--write-token-file",
          orphanTokenFile,
          "--register",
          "--data-dir",
          dataDir,
        ],
        dupCap.io,
      ),
    ).toBe(1);
    expect(dupCap.getStderr()).toContain("Duplicate MCP token id");
    expect(fs.existsSync(orphanTokenFile)).toBe(false);

    // Duplicate SHA-256 digest rejected cleanly
    expect(() =>
      prepareMcpTokenRegistration({
        configPath,
        entry: {
          id: "different-id",
          label: "Dup Digest",
          tokenSha256: computeMcpTokenSha256Hex(rawSecret),
          scopes: [...DEFAULT_MCP_READ_SCOPES],
        },
      }),
    ).toThrow(/Duplicate MCP token secret/);

    // Broad 0644 config.json rejected cleanly
    if (process.platform !== "win32") {
      fs.chmodSync(configPath, 0o644);
      const broadCap = createBufferedIo();
      expect(
        await runCli(
          ["mcp", "token", "create", "--id", "second-tok", "--register", "--data-dir", dataDir],
          broadCap.io,
        ),
      ).toBe(1);
      expect(broadCap.getStderr()).toContain("overly broad permissions");
      fs.chmodSync(configPath, 0o600);
    }

    // Two concurrent CLI `--register` processes must BOTH survive without lost update!
    const concurrentCwd = harness.createTempDir();
    const [concA, concB] = await Promise.all([
      execCliCommand(
        process.execPath,
        [CLI_SOURCE_ENTRY, "mcp", "token", "create", "--id", "concurrent-a", "--register", "--data-dir", dataDir, "--json"],
        { cwd: concurrentCwd },
      ),
      execCliCommand(
        process.execPath,
        [CLI_SOURCE_ENTRY, "mcp", "token", "create", "--id", "concurrent-b", "--register", "--data-dir", dataDir, "--json"],
        { cwd: concurrentCwd },
      ),
    ]);
    expect(concA.exitCode).toBe(0);
    expect(concB.exitCode).toBe(0);
    const afterConcurrent = JSON.parse(fs.readFileSync(configPath, "utf8")) as {
      mcpTokens: { id: string }[];
    };
    const registeredIds = afterConcurrent.mcpTokens.map((t) => t.id).sort();
    expect(registeredIds).toEqual(["claude-readonly", "concurrent-a", "concurrent-b"]);

    // Verify legacy plaintext token duplicate digest rejection
    const legacyDir = harness.createTempDir();
    const legacyCfg = path.join(legacyDir, "config.json");
    const legacyTok = generateLocalMcpToken();
    fs.writeFileSync(
      legacyCfg,
      JSON.stringify({
        mcpTokens: [
          {
            id: "legacy",
            label: "Legacy",
            token: legacyTok.token,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
          },
        ],
      }),
      { mode: 0o600 },
    );
    expect(() =>
      prepareMcpTokenRegistration({
        configPath: legacyCfg,
        entry: {
          id: "new-id",
          label: "New",
          tokenSha256: legacyTok.tokenSha256,
          scopes: [...DEFAULT_MCP_READ_SCOPES],
        },
      }),
    ).toThrow(/Duplicate MCP token secret/);

    // Rejects exceeding the 32-token maximum without mutating config.json or leaving orphan token files
    const fullDir = harness.createTempDir();
    const fullCfg = path.join(fullDir, "config.json");
    const maxTokens = Array.from({ length: 32 }, (_, idx) => {
      const t = generateLocalMcpToken();
      return {
        id: `tok-${String(idx)}`,
        label: `Token ${String(idx)}`,
        tokenSha256: t.tokenSha256,
        scopes: [...DEFAULT_MCP_READ_SCOPES],
      };
    });
    fs.writeFileSync(fullCfg, JSON.stringify({ mcpTokens: maxTokens }), { mode: 0o600 });
    const overflowTokenFile = path.join(harness.createTempDir(), "overflow.token");
    const overflowCap = createBufferedIo();
    expect(
      await runCli(
        [
          "mcp",
          "token",
          "create",
          "--id",
          "tok-32-overflow",
          "--write-token-file",
          overflowTokenFile,
          "--register",
          "--data-dir",
          fullDir,
        ],
        overflowCap.io,
      ),
    ).toBe(1);
    expect(overflowCap.getStderr()).toContain("32");
    expect(fs.existsSync(overflowTokenFile)).toBe(false);
  });
});
