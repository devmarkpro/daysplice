import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { expect, test } from "@playwright/test";
import {
  DEFAULT_MCP_READ_SCOPES,
  parseMcpProposalResponseV1,
  parseMcpProposalsListResponseV1,
} from "../src/contracts/index.ts";
import { generateLocalMcpToken } from "../src/server/auth/index.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

test("end-to-end MCP write proposals, UI approval, rejection, cancellation, audit history, undo, UI refresh, and responsive layout (#24)", async ({
  page,
}) => {
  const builtMcpEntry = path.resolve(process.cwd(), "dist/mcp/mcp/main.js");
  expect(fs.existsSync(builtMcpEntry)).toBe(true);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-mcp-proposals-"));
  let fakeAw: Awaited<ReturnType<typeof startFakeActivityWatch>> | null = null;
  let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>> | null = null;
  let mcpClient: Client | null = null;

  try {
    const token = generateLocalMcpToken();
    const dataDir = path.join(tempDir, "data");
    fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });

    fs.writeFileSync(
      path.join(dataDir, "config.json"),
      JSON.stringify({
        reportingTimeZone: "UTC",
        mcpTokens: [
          {
            id: "e2e-editor-agent",
            label: "E2E Editor Agent",
            tokenSha256: token.tokenSha256,
            scopes: [...DEFAULT_MCP_READ_SCOPES, "write:entries", "write:organization"],
          },
        ],
      }),
      { mode: 0o600 },
    );

    const tokenFile = path.join(tempDir, "mcp.token");
    fs.writeFileSync(tokenFile, `${token.token}\n`, { mode: 0o600 });

    fakeAw = await startFakeActivityWatch({
      buckets: makeStandardAwBuckets("work-laptop"),
      eventsByBucket: {
        "aw-watcher-window_work-laptop": [
          {
            id: 1,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 3600,
            data: { app: "Code Studio", title: "index.ts — Atlas" },
          },
        ],
        "aw-watcher-afk_work-laptop": [
          {
            id: 2,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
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
        DAYSPLICE_MCP_TOKEN_FILE: tokenFile,
        DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS: "true",
      },
      stderr: "pipe",
    });

    mcpClient = new Client({
      name: "daysplice-e2e-proposal-client",
      version: "1.0.0",
    });
    await mcpClient.connect(transport);

    const privateNote = "Confidential offline design review notes";

    // 1. Agent proposes entry, project (to reject), and category (to cancel via MCP)
    const entryProp = parseMcpProposalResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_propose_entry_edit",
          arguments: {
            operation: "create-entry",
            deviceId: "work-laptop",
            label: "Orbit Sprint Sync",
            note: privateNote,
            start: "2026-03-09T10:30:00.000Z",
            end: "2026-03-09T11:00:00.000Z",
            rationale: "Record offline sprint sync discussed with team.",
            idempotencyKey: "e2e-sprint-sync-1",
          },
        })
      ).structuredContent,
    );
    expect(entryProp.proposal.preview.noteRedacted).toBe(true);

    const projectProp = parseMcpProposalResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_propose_project_edit",
          arguments: {
            operation: "create-project",
            name: "Rejected Sandbox",
            color: "rose",
          },
        })
      ).structuredContent,
    );

    const staleProjectProp = parseMcpProposalResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_propose_project_edit",
          arguments: {
            operation: "create-project",
            name: "Stale Orbit",
            color: "teal",
          },
        })
      ).structuredContent,
    );

    const cancelProp = parseMcpProposalResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_propose_category_edit",
          arguments: {
            operation: "create-category",
            name: "Cancelled Cat",
            color: "mint",
          },
        })
      ).structuredContent,
    );
    await mcpClient.callTool({
      name: "daysplice_cancel_proposal",
      arguments: { proposalId: cancelProp.proposal.id },
    });

    // 2. Person opens Daysplice UI (receives HttpOnly UI session cookie on navigation)
    await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-laptop`);
    await expect(page.getByTestId("observed-active-total")).toHaveText("1h");
    await expect(page.getByTestId("edited-active-total")).toHaveText("1h");
    await expect(page.getByTestId("agent-approvals-badge")).toHaveText("3");

    // 3. Open Agent approvals panel by keyboard, check privacy & responsive widths
    const approvalsBtn = page.getByRole("button", { name: /Agent approvals/i });
    await approvalsBtn.focus();
    await page.keyboard.press("Enter");
    const panel = page.getByTestId("agent-approvals-panel");
    await expect(panel).toBeVisible();

    const entryCard = panel.getByTestId(`proposal-card-${entryProp.proposal.id}`);
    await expect(entryCard).toContainText("Orbit Sprint Sync");
    await expect(panel).not.toContainText(privateNote);

    const showNoteBtn = entryCard.getByRole("button", { name: "Show proposed note" });
    await showNoteBtn.focus();
    await page.keyboard.press("Enter");
    await expect(entryCard.getByTestId("proposal-note-content")).toContainText(privateNote);

    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);

    // 4. Reject the first project proposal
    const projectCard = panel.getByTestId(`proposal-card-${projectProp.proposal.id}`);
    await projectCard.getByRole("button", { name: "Reject" }).click();
    await expect(projectCard).toBeHidden();

    // 5. Approve the entry proposal by keyboard -> immediately refreshes timeline (1h 30m Edited, Observed stays 1h)
    const approveBtn = entryCard.getByRole("button", { name: "Approve change" });
    await approveBtn.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: /Orbit Sprint Sync/i })).toBeVisible();
    await expect(page.getByTestId("edited-active-total")).toHaveText("1h 30m");
    await expect(page.getByTestId("observed-active-total")).toHaveText("1h");
    await expect(panel.getByTestId("revisions-audit-table")).toContainText(
      "MCP approved (E2E Editor Agent)",
    );

    // 5b. Remaining r0 proposal is now flagged Stale with Approve disabled; reject it cleanly
    const staleCard = panel.getByTestId(`proposal-card-${staleProjectProp.proposal.id}`);
    await expect(staleCard).toHaveAttribute("data-stale", "true");
    await expect(staleCard.getByRole("button", { name: "Approve change" })).toBeDisabled();
    await staleCard.getByRole("button", { name: "Reject" }).click();
    await expect(panel.getByTestId("no-pending-proposals")).toBeVisible();
    await expect(page.getByTestId("agent-approvals-badge")).toBeHidden();

    // 5c. Queue an overlapping trim-existing proposal over MCP, refresh UI, inspect conflict preview, then reject
    const conflictProp = parseMcpProposalResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_propose_entry_edit",
          arguments: {
            operation: "create-entry",
            deviceId: "work-laptop",
            label: "Overlapping Debrief",
            start: "2026-03-09T10:45:00.000Z",
            end: "2026-03-09T11:15:00.000Z",
            conflictResolution: "trim-existing",
          },
        })
      ).structuredContent,
    );
    await panel.getByRole("button", { name: "Refresh proposals" }).click();
    const conflictCard = panel.getByTestId(`proposal-card-${conflictProp.proposal.id}`);
    await expect(conflictCard).toContainText("Overlaps 1 saved entry");
    await expect(conflictCard).toContainText("Orbit Sprint Sync");
    await conflictCard.getByRole("button", { name: "Reject" }).click();
    await expect(panel.getByTestId("no-pending-proposals")).toBeVisible();

    // 5d. Verify Week and Reports views immediately reflect the approved MCP edit (1h 30m Edited vs 1h Observed)
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(page.getByTestId("week-edited-active-total")).toHaveText("1h 30m");
    await expect(page.getByTestId("week-observed-active-total")).toHaveText("1h");

    await page.getByRole("button", { name: "Reports", exact: true }).click();
    await expect(page.getByTestId("report-filtered-active-total")).toContainText("1h 30m");

    await page.getByRole("button", { name: "Day", exact: true }).click();
    await expect(page.getByTestId("edited-active-total")).toHaveText("1h 30m");
    await expect(page.getByTestId("observed-active-total")).toHaveText("1h");

    // 6. MCP client confirms proposal statuses (approved, rejected, cancelled)
    const mcpList = parseMcpProposalsListResponseV1(
      (await mcpClient.callTool({ name: "daysplice_list_proposals", arguments: {} }))
        .structuredContent,
    );
    expect(mcpList.proposals.find((p) => p.id === entryProp.proposal.id)?.status).toBe("approved");
    expect(mcpList.proposals.find((p) => p.id === projectProp.proposal.id)?.status).toBe(
      "rejected",
    );
    expect(mcpList.proposals.find((p) => p.id === cancelProp.proposal.id)?.status).toBe(
      "cancelled",
    );

    // 7. Undo in UI atomically removes the MCP-approved entry, restores 1h totals, and marks audit log Undone
    await panel.getByRole("button", { name: "Undo latest edit" }).click();
    await expect(page.getByRole("button", { name: /Orbit Sprint Sync/i })).toBeHidden();
    await expect(page.getByTestId("edited-active-total")).toHaveText("1h");
    await expect(page.getByTestId("observed-active-total")).toHaveText("1h");
    await expect(panel.getByTestId("revisions-audit-table")).toContainText(/Undone by r2/);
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
