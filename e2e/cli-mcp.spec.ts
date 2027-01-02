import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "@playwright/test";
import {
  DEFAULT_MCP_READ_SCOPES,
  parseMcpCapabilitiesResponseV1,
  parseMcpEditedTimelineResponseV1,
} from "../src/contracts/index.ts";
import { buildCleanCliEnv, execCliCommand, spawnCliServe } from "../tests/helpers/cliTestUtils.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";

const BUILT_CLI_BIN = path.resolve(process.cwd(), "dist/cli/cli/main.js");

test("built daysplice mcp token create + daysplice mcp serve interoperate with a real MCP stdio client (#55)", async () => {
  expect(fs.existsSync(BUILT_CLI_BIN)).toBe(true);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-cli-mcp-"));
  const dataDir = path.join(tempDir, "data");
  const roTokenFile = path.join(tempDir, "tokens", "readonly.token");
  const rwTokenFile = path.join(tempDir, "tokens", "propose.token");

  const privateTitle = "Confidential CLI MCP Title";
  const fakeAw = await startFakeActivityWatch({
    buckets: makeStandardAwBuckets("work-laptop"),
    eventsByBucket: {
      "aw-watcher-window_work-laptop": [
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1800,
          data: { app: "VS Code", title: privateTitle },
        },
      ],
      "aw-watcher-afk_work-laptop": [
        {
          id: 1,
          timestamp: "2026-03-09T09:00:00.000Z",
          duration: 1800,
          data: { status: "not-afk" },
        },
      ],
    },
  });

  let started: Awaited<ReturnType<typeof spawnCliServe>> | null = null;
  let roClient: Client | null = null;
  let rwClient: Client | null = null;

  try {
    // 1. Provision read-only token via built CLI (--write-token-file + --register)
    const roCreate = await execCliCommand(
      BUILT_CLI_BIN,
      [
        "mcp",
        "token",
        "create",
        "--id",
        "e2e-cli-ro",
        "--label",
        "E2E CLI Readonly",
        "--write-token-file",
        roTokenFile,
        "--register",
        "--data-dir",
        dataDir,
        "--json",
      ],
      { cwd: tempDir },
    );
    expect(roCreate.exitCode).toBe(0);
    const roJson = JSON.parse(roCreate.stdout) as {
      token?: string;
      registered: boolean;
      tokenWrittenToFile: boolean;
    };
    expect(roJson.token).toBeUndefined();
    expect(roJson.registered).toBe(true);
    expect(roJson.tokenWrittenToFile).toBe(true);

    // 2. Provision write-proposal token into the same config.json
    const rwCreate = await execCliCommand(
      BUILT_CLI_BIN,
      [
        "mcp",
        "token",
        "create",
        "--id",
        "e2e-cli-propose",
        "--label",
        "E2E CLI Propose",
        "--scopes",
        `${DEFAULT_MCP_READ_SCOPES.join(",")},read:ai,read:watchers,write:entries`,
        "--write-token-file",
        rwTokenFile,
        "--register",
        "--data-dir",
        dataDir,
        "--json",
      ],
      { cwd: tempDir },
    );
    expect(rwCreate.exitCode).toBe(0);

    // 3. Start built `daysplice serve` reading registered tokens from dataDir/config.json
    started = await spawnCliServe(
      BUILT_CLI_BIN,
      [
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
      { cwd: tempDir },
    );

    // 4. Connect a real MCP stdio Client to built `daysplice mcp serve` (default read-only)
    const roStderrChunks: string[] = [];
    const roTransport = new StdioClientTransport({
      command: BUILT_CLI_BIN,
      args: ["mcp", "serve", "--url", started.baseUrl, "--token-file", roTokenFile],
      cwd: tempDir,
      env: buildCleanCliEnv(),
      stderr: "pipe",
    });
    roTransport.stderr?.on("data", (chunk: Buffer) => {
      roStderrChunks.push(chunk.toString("utf8"));
    });
    roClient = new Client({ name: "daysplice-cli-e2e-ro", version: "1.0.0" });
    await roClient.connect(roTransport);

    const roSecret = fs.readFileSync(roTokenFile, "utf8").trim();
    const roStderr = roStderrChunks.join("");
    expect(roStderr).toContain("(read-only) ready over stdio");
    expect(roStderr).not.toContain(roSecret);

    const roTools = await roClient.listTools();
    expect(roTools.tools).toHaveLength(14);
    expect(roTools.tools.some((t) => t.name.includes("propose"))).toBe(false);

    const capsCall = await roClient.callTool({ name: "daysplice_get_capabilities", arguments: {} });
    expect(capsCall.isError).toBeFalsy();
    const caps = parseMcpCapabilitiesResponseV1(capsCall.structuredContent);
    expect(caps.tokenId).toBe("e2e-cli-ro");
    expect(caps.mode).toBe("read-only");
    expect(caps.writesEnabled).toBe(false);

    const tlCall = await roClient.callTool({
      name: "daysplice_get_edited_timeline",
      arguments: { deviceId: "work-laptop", date: "2026-03-09" },
    });
    expect(tlCall.isError).toBeFalsy();
    const tl = parseMcpEditedTimelineResponseV1(tlCall.structuredContent);
    expect(tl.observed.totals.activeMs).toBe(1_800_000);
    expect(JSON.stringify(tl)).not.toContain(privateTitle);
    const day = { deviceId: "work-laptop", date: "2026-03-09" };
    for (const [name, args] of [
      ["daysplice_get_rollup_summary", { deviceId: day.deviceId, horizon: "month", month: "2026-03" }],
      ["daysplice_get_sessions", day], ["daysplice_get_focus_insights", { ...day, compare: true }],
    ] as const) {
      const result = await roClient.callTool({ name, arguments: args });
      expect(result.isError, JSON.stringify(result.content).slice(0, 300)).toBeFalsy();
      expect(result.structuredContent).toHaveProperty("privacyNotice");
      expect(JSON.stringify(result.structuredContent)).not.toContain(privateTitle);
    }
    expect((await roClient.callTool({ name: "daysplice_get_watcher_context", arguments: day })).isError).toBe(true);
    expect((await roClient.callTool({ name: "daysplice_list_ai_artifacts", arguments: day })).isError).toBe(true);

    await roClient.close();
    roClient = null;

    // 5. Connect with `--allow-write-proposals` and verify proposal tools appear (and still no approve tool)
    const rwTransport = new StdioClientTransport({
      command: BUILT_CLI_BIN,
      args: [
        "mcp",
        "serve",
        "--url",
        started.baseUrl,
        "--token-file",
        rwTokenFile,
        "--allow-write-proposals",
      ],
      cwd: tempDir,
      env: buildCleanCliEnv(),
      stderr: "pipe",
    });
    rwClient = new Client({ name: "daysplice-cli-e2e-rw", version: "1.0.0" });
    await rwClient.connect(rwTransport);

    const rwTools = await rwClient.listTools();
    expect(rwTools.tools).toHaveLength(21);
    expect(rwTools.tools.some((t) => t.name === "daysplice_propose_entry_edit")).toBe(true);
    expect(rwTools.tools.some((t) => t.name.includes("approve"))).toBe(false);
    const hints = await rwClient.callTool({ name: "daysplice_get_watcher_context", arguments: day });
    expect(hints.isError).toBeFalsy();
    expect(hints.structuredContent).toHaveProperty("items");
    expect(JSON.stringify(hints.structuredContent)).not.toContain(privateTitle);
    expect((await rwClient.callTool({ name: "daysplice_list_ai_artifacts", arguments: day })).structuredContent).toMatchObject({ artifacts: [] });
    expect((await rwClient.callTool({ name: "daysplice_list_autopilot_runs", arguments: {} })).structuredContent).toMatchObject({ runs: [] });
    const proposal = await rwClient.callTool({ name: "daysplice_propose_work_block_edit", arguments: {
      operation: "create-work-block", deviceId: day.deviceId, start: "2026-03-09T09:00:00Z", end: "2026-03-09T09:30:00Z", label: "Design" } });
    expect(proposal.structuredContent).toMatchObject({ proposal: { status: "pending", operation: "create-work-block", baseRevision: 0 } });

    await rwClient.close();
    rwClient = null;

    await started.stopAndWait();
  } finally {
    if (roClient !== null) {
      await roClient.close().catch(() => undefined);
    }
    if (rwClient !== null) {
      await rwClient.close().catch(() => undefined);
    }
    if (started !== null && started.child.exitCode === null) {
      started.child.kill("SIGKILL");
    }
    await fakeAw.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
