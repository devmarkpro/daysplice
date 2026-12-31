import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "@playwright/test";
import {
  DEFAULT_MCP_READ_SCOPES,
  MCP_TOKEN_PREFIX,
  parseMcpCapabilitiesResponseV1,
  parseMcpEditedTimelineResponseV1,
  parseMcpObservedActivityResponseV1,
  parseMcpReportSummaryResponseV1,
} from "../src/contracts/index.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";
import { startBuiltLoopbackServer } from "./server.ts";

test("built MCP stdio server matches rendered Daysplice UI totals, redacts private fields by default, rejects writes, and reports offline errors (#23)", async ({
  page,
}) => {
  const tokenCliEntry = path.resolve(process.cwd(), "dist/server/server/auth/mcpTokenCli.js");
  const builtMcpEntry = path.resolve(process.cwd(), "dist/mcp/mcp/main.js");
  expect(fs.existsSync(tokenCliEntry)).toBe(true);
  expect(fs.existsSync(builtMcpEntry)).toBe(true);

  // 1. Generate a scoped local token via the built CLI helper
  const cliOutput = execFileSync(process.execPath, [tokenCliEntry], { encoding: "utf8" });
  const tokenMatch = cliOutput.match(new RegExp(`(${MCP_TOKEN_PREFIX}[A-Za-z0-9_-]{32,})`));
  const hashMatch = cliOutput.match(/"tokenSha256":\s*"([0-9a-f]{64})"/);
  expect(tokenMatch?.[1]).toBeTruthy();
  expect(hashMatch?.[1]).toBeTruthy();
  const generatedToken = tokenMatch?.[1] ?? "";
  const generatedHash = hashMatch?.[1] ?? "";

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-mcp-"));
  let fakeAw: Awaited<ReturnType<typeof startFakeActivityWatch>> | null = null;
  let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>> | null = null;
  let mcpClient: Client | null = null;

  try {
    const dataDir = path.join(tempDir, "data");
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

    const configPath = path.join(dataDir, "config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        reportingTimeZone: "UTC",
        mcpTokens: [
          {
            id: "e2e-stdio-readonly",
            label: "E2E Stdio Readonly",
            tokenSha256: generatedHash,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
          },
        ],
      }),
      { mode: 0o600 },
    );

    const tokenFilePath = path.join(tempDir, "mcp.token");
    fs.writeFileSync(tokenFilePath, `${generatedToken}\n`, { mode: 0o600 });

    const privateTitle = "Private Q4 Roadmap — Confidential";
    const privateUrl = "https://docs.example.test/private/q4-plan";
    fakeAw = await startFakeActivityWatch({
      buckets: {
        ...makeStandardAwBuckets("work-laptop"),
        "aw-watcher-web-chrome_work-laptop": {
          id: "aw-watcher-web-chrome_work-laptop",
          type: "web.tab.current",
          client: "aw-watcher-web-chrome",
          hostname: "work-laptop",
        },
      },
      eventsByBucket: {
        "aw-watcher-window_work-laptop": [
          {
            id: 1,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 3600,
            data: { app: "Google Chrome", title: privateTitle },
          },
          {
            id: 2,
            timestamp: "2026-03-09T10:00:00.000Z",
            duration: 1800,
            data: { app: "Code Studio", title: "main.ts — Atlas" },
          },
        ],
        "aw-watcher-afk_work-laptop": [
          {
            id: 3,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 5400,
            data: { status: "not-afk" },
          },
        ],
        "aw-watcher-web-chrome_work-laptop": [
          {
            id: 4,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 3600,
            data: { url: privateUrl, title: privateTitle, incognito: false },
          },
        ],
      },
    });

    server = await startBuiltLoopbackServer({
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "UTC",
      dataDir,
    });

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [builtMcpEntry],
      env: {
        PATH: process.env["PATH"] ?? "",
        DAYSPLICE_URL: server.baseUrl,
        DAYSPLICE_MCP_TOKEN_FILE: tokenFilePath,
      },
      stderr: "pipe",
    });
    const stderrChunks: string[] = [];
    transport.stderr?.on("data", (chunk: Buffer) => {
      stderrChunks.push(chunk.toString("utf8"));
    });

    mcpClient = new Client({
      name: "daysplice-e2e-mcp-client",
      version: "1.0.0",
    });

    await mcpClient.connect(transport);

    // 2. Verify rendered Daysplice UI shows 1h 30m active total on 2026-03-09
    await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-laptop`);
    await expect(page.getByText("1h 30m").first()).toBeVisible();

    // 3. Verify built MCP stdio tools match UI totals (5,400,000 ms = 1h 30m) and redact private fields
    const caps = parseMcpCapabilitiesResponseV1(
      (await mcpClient.callTool({ name: "daysplice_get_capabilities", arguments: {} }))
        .structuredContent,
    );
    expect(caps.mode).toBe("read-only");
    expect(caps.writesEnabled).toBe(false);

    const observed = parseMcpObservedActivityResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_get_observed_activity",
          arguments: { deviceId: "work-laptop", date: "2026-03-09" },
        })
      ).structuredContent,
    );
    expect(observed.totals.activeMs).toBe(5_400_000);

    const edited = parseMcpEditedTimelineResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_get_edited_timeline",
          arguments: { deviceId: "work-laptop", date: "2026-03-09" },
        })
      ).structuredContent,
    );
    expect(edited.observed.totals.activeMs).toBe(5_400_000);
    expect(edited.edited.totals.activeMs).toBe(5_400_000);

    const report = parseMcpReportSummaryResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_get_report_summary",
          arguments: { deviceId: "work-laptop", date: "2026-03-09", basis: "edited" },
        })
      ).structuredContent,
    );
    expect(report.totals.filteredActiveMs).toBe(5_400_000);

    const serialized = JSON.stringify({ observed, edited, report });
    expect(serialized).not.toContain(privateTitle);
    expect(serialized).not.toContain(privateUrl);

    // 4. Read-only mode rejects write tools with documented JSON error envelope
    const rejectedWrite = await mcpClient.callTool({
      name: "daysplice_create_entry",
      arguments: { deviceId: "work-laptop", label: "Blocked" },
    });
    expect(rejectedWrite.isError).toBe(true);
    const writeErr = JSON.parse(
      (rejectedWrite.content as { type: string; text: string }[])[0]?.text ?? "{}",
    ) as { error?: { code?: string } };
    expect(writeErr.error?.code).toBe("read-only-mode");

    // 5. Stopping Fastify yields a clear service-offline error without touching SQLite
    await server.stop();
    const offlineCall = await mcpClient.callTool({
      name: "daysplice_list_devices",
      arguments: {},
    });
    expect(offlineCall.isError).toBe(true);
    const offlineText =
      (offlineCall.content as { type: string; text: string }[])[0]?.text ?? "";
    const offlineErr = JSON.parse(offlineText) as { error?: { code?: string; message?: string } };
    expect(offlineErr.error?.code).toBe("service-offline");
    expect(offlineErr.error?.message).toContain("never opens SQLite");

    const stderrText = stderrChunks.join("");
    expect(stderrText).toContain("hosted AI model");
    expect(stderrText).toContain("untrusted external data");
    expect(stderrText).not.toContain(generatedToken);
  } finally {
    if (mcpClient !== null) {
      await mcpClient.close();
    }
    if (server !== null) {
      await server.stop();
    }
    if (fakeAw !== null) {
      await fakeAw.close();
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
