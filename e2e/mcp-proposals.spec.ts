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
import { insightResponses } from "../src/contracts/mcpInsights.ts";
import { startFakeActivityWatch } from "../tests/helpers/fakeActivityWatch.ts";
import { makeStandardAwBuckets } from "../tests/helpers/serverTestUtils.ts";
import { assertZeroOverflowAtWidths, startBuiltLoopbackServer } from "./server.ts";

function prepareMcpProposalTempConfig(options: {
  readonly prefix: string;
  readonly tokenId: string;
  readonly tokenLabel: string;
  readonly scopes: readonly string[];
}): {
  readonly builtMcpEntry: string;
  readonly tempDir: string;
  readonly dataDir: string;
  readonly tokenFile: string;
} {
  const builtMcpEntry = path.resolve(process.cwd(), "dist/mcp/mcp/main.js");
  expect(fs.existsSync(builtMcpEntry)).toBe(true);
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), options.prefix));
  const dataDir = path.join(tempDir, "data");
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const token = generateLocalMcpToken();
  fs.writeFileSync(
    path.join(dataDir, "config.json"),
    JSON.stringify({
      reportingTimeZone: "UTC",
      mcpTokens: [
        {
          id: options.tokenId,
          label: options.tokenLabel,
          tokenSha256: token.tokenSha256,
          scopes: [...options.scopes],
        },
      ],
    }),
    { mode: 0o600 },
  );
  const tokenFile = path.join(tempDir, "mcp.token");
  fs.writeFileSync(tokenFile, `${token.token}\n`, { mode: 0o600 });
  return { builtMcpEntry, tempDir, dataDir, tokenFile };
}

test("review effective Work Block notes only in the UI and preserve hidden sessions (#114)", async ({ page }) => {
  const { builtMcpEntry, tempDir, dataDir, tokenFile } = prepareMcpProposalTempConfig({
    prefix: "daysplice-approval-block-", tokenId: "review", tokenLabel: "Local review", scopes: ["read:timeline", "write:entries"],
  });
  const deviceId = "work-laptop";
  const date = "2026-03-09";
  const first = Date.parse(`${date}T09:00:00Z`);
  const aw = await startFakeActivityWatch({ buckets: makeStandardAwBuckets(deviceId), eventsByBucket: {
    [`aw-watcher-window_${deviceId}`]: [
      ...Array.from({ length: 4 }, (_, i) => ({ id: i + 1, timestamp: new Date(first + i * 250).toISOString(), duration: 0.25,
        data: { app: i % 2 ? "Studio" : "Reader", title: "Private draft" } })),
      { id: 5, timestamp: `${date}T09:00:01Z`, duration: 3599, data: { app: "Notes", title: "Confidential" } },
    ],
    [`aw-watcher-afk_${deviceId}`]: [{ id: 1, timestamp: `${date}T09:00:00Z`, duration: 3600, data: { status: "not-afk" } }],
  } });
  const server = await startBuiltLoopbackServer({ activityWatchUrl: aw.url, dataDir });
  const client = new Client({ name: "work-block-test", version: "1.0.0" });
  try {
    await page.goto(`${server.baseUrl}/day/${date}?device=${deviceId}`);
    const ids = await page.evaluate(async ({ deviceId, date }) => {
      const { csrfToken } = await (await fetch("/api/v1/session")).json();
      const ids: string[] = [];
      for (const [start, end, note, hidden] of [["2026-03-08T23:00:00Z", `${date}T08:30:00Z`, "", true],
        [`${date}T09:00:00Z`, `${date}T09:30:00Z`, "First private note", false],
        [`${date}T09:30:00Z`, `${date}T10:00:00Z`, "Second private note", false]] as const) {
        const res = await fetch("/api/v1/edits/work-blocks", { method: "POST", headers: { "content-type": "application/json", "x-daysplice-csrf": csrfToken },
          body: JSON.stringify({ deviceId, start, end, hidden, label: "Sketch", note,
            evidenceFingerprint: { activeMs: 1, firstStart: start, lastEnd: end, captureCount: 1, digest: "0000000000000000" } }) });
        if (!res.ok) throw new Error(`Could not seed Work Block: ${res.status}`);
        ids.push((await res.json()).workBlock.id);
      }
      return ids;
    }, { deviceId, date });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [builtMcpEntry], stderr: "pipe",
      env: { PATH: process.env["PATH"] ?? "", DAYSPLICE_URL: server.baseUrl, DAYSPLICE_MCP_TOKEN_FILE: tokenFile,
        DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS: "true" } }));
    const sessions = async () => insightResponses.sessions.parse((await client.callTool({ name: "daysplice_get_sessions", arguments: { deviceId, date } })).structuredContent).sessions;
    const chapters = await sessions();
    expect(chapters.find((s) => s.blockId === ids[0])).toMatchObject({ continuesBefore: true, drift: "outside-range" });
    expect(chapters.find((s) => s.blockId === ids[1])).toMatchObject({ drift: "changed", collapsedFlickers: 4, note: null, titles: [] });
    const name = "daysplice_propose_work_block_edit";
    const blocked = await client.callTool({ name, arguments: { operation: "delete-work-block", blockId: ids[0] } });
    expect(blocked.isError).toBe(true);
    const reply = await client.callTool({ name, arguments: { operation: "merge-work-blocks", deviceId, firstBlockId: ids[1], secondBlockId: ids[2] } });
    expect(JSON.stringify(reply)).not.toContain("private note");
    const { proposal } = parseMcpProposalResponseV1(reply.structuredContent);
    expect(proposal.preview.noteRedacted).toBe(true);
    await page.reload();
    await page.getByRole("button", { name: /Agent approvals/i }).click();
    const card = page.getByTestId(`proposal-card-${proposal.id}`);
    await expect(card).not.toContainText("First private note");
    await card.getByRole("button", { name: "Show proposed note" }).press("Enter");
    await expect(card.getByTestId("proposal-note-content")).toContainText("First private note");
    await expect(card.getByTestId("proposal-note-content")).toContainText("Second private note");
    await card.getByRole("button", { name: "Approve change" }).click();
    await expect(card).toHaveCount(0);
    expect((await sessions()).filter((s) => s.blockId)).toHaveLength(2);
    await page.getByRole("button", { name: "Undo latest edit" }).click();
    await expect(page.getByTestId("revisions-audit-table")).toContainText("Undone by");
    expect(await sessions()).toEqual(chapters);
  } finally { await client.close(); await server.stop(); await aw.close(); fs.rmSync(tempDir, { recursive: true, force: true }); }
});

test("end-to-end MCP write proposals, UI approval, rejection, cancellation, audit history, undo, UI refresh, and responsive layout (#24)", async ({
  page,
}) => {
  const { builtMcpEntry, tempDir, dataDir, tokenFile } = prepareMcpProposalTempConfig({
    prefix: "daysplice-e2e-mcp-proposals-",
    tokenId: "e2e-editor-agent",
    tokenLabel: "E2E Editor Agent",
    scopes: [...DEFAULT_MCP_READ_SCOPES, "write:entries", "write:organization"],
  });
  let fakeAw: Awaited<ReturnType<typeof startFakeActivityWatch>> | null = null;
  let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>> | null = null;
  let mcpClient: Client | null = null;

  try {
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

    await page.getByRole("button", { name: "Find time" }).press("Enter");
    await page.getByRole("button", { name: "Review queue" }).press("Enter");
    const queue = page.getByRole("region", { name: "Review queue" });
    await expect(queue).not.toContainText(privateNote);
    await queue.getByRole("button", { name: /Pending proposals.*3/ }).press("Enter");
    const preview = page.getByTestId("agent-approvals-panel");
    await expect(preview.getByRole("heading", { name: "Agent approvals & audit" })).toBeFocused();
    await expect(preview.getByTestId("pending-proposals-list").getByRole("listitem").filter({
      has: page.getByRole("button", { name: "Approve change" }),
    })).toHaveCount(3);
    await expect(preview).not.toContainText(privateNote);
    await expect(page.getByTestId("edited-active-total")).toHaveText("1h");
    await preview.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page.getByRole("button", { name: "Find time" })).toBeFocused();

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

    // The rejected card can disappear before the timeline refresh enables the other proposals.
    const projectCard = panel.getByTestId(`proposal-card-${projectProp.proposal.id}`);
    const approveBtn = entryCard.getByRole("button", { name: "Approve change" });
    const refresh = Promise.withResolvers<undefined>();
    await page.route("**/api/v1/edits/timeline?*", async (route) => {
      await refresh.promise;
      await route.continue();
    }, { times: 1 });
    try {
      await projectCard.getByRole("button", { name: "Reject" }).click();
      await expect(projectCard).toBeHidden();
      await expect(approveBtn).toBeDisabled();
    } finally {
      refresh.resolve(undefined);
    }

    // 5. Approve the entry proposal by keyboard -> immediately refreshes timeline (1h 30m Edited, Observed stays 1h)
    await expect(approveBtn).toBeEnabled();
    await approveBtn.focus();
    await expect(approveBtn).toBeFocused();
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

test("end-to-end MCP rule revision preview parity, scope warning, manual override preservation, UI approval, audit, and rollback (#25)", async ({
  page,
}) => {
  const { builtMcpEntry, tempDir, dataDir, tokenFile } = prepareMcpProposalTempConfig({
    prefix: "daysplice-e2e-mcp-rules-",
    tokenId: "e2e-rules-agent",
    tokenLabel: "E2E Rules Agent",
    scopes: [...DEFAULT_MCP_READ_SCOPES, "write:organization", "write:entries", "write:rules"],
  });
  let fakeAw: Awaited<ReturnType<typeof startFakeActivityWatch>> | null = null;
  let server: Awaited<ReturnType<typeof startBuiltLoopbackServer>> | null = null;
  let mcpClient: Client | null = null;

  try {
    fakeAw = await startFakeActivityWatch({
      buckets: makeStandardAwBuckets("work-laptop"),
      eventsByBucket: {
        "aw-watcher-window_work-laptop": [
          {
            id: 1,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 3600,
            data: { app: "Code Studio", title: "atlas/index.ts" },
          },
          {
            id: 2,
            timestamp: "2026-03-09T10:00:00.000Z",
            duration: 3600,
            data: { app: "Code Studio", title: "orbit/app.ts" },
          },
        ],
        "aw-watcher-afk_work-laptop": [
          {
            id: 3,
            timestamp: "2026-03-09T09:00:00.000Z",
            duration: 7200,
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

    // Open UI first, create Atlas & Orbit projects and a manual project override on 10:00-11:00
    await page.goto(`${server.baseUrl}/?date=2026-03-09&device=work-laptop`);
    const session = await page.evaluate(async () => {
      const res = await fetch("/api/v1/session");
      return (await res.json()) as { csrfToken: string };
    });
    const seedIds = await page.evaluate(async (csrfToken: string) => {
      const post = async (url: string, body: unknown) => {
        const res = await fetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", "x-daysplice-csrf": csrfToken },
          body: JSON.stringify(body),
        });
        return (await res.json()) as Record<string, unknown>;
      };
      const atlasRes = await post("/api/v1/edits/projects", { name: "Atlas", color: "indigo" });
      const orbitRes = await post("/api/v1/edits/projects", { name: "Orbit", color: "teal" });
      const atlasId = ((atlasRes["project"] as Record<string, unknown>)["id"] as string) ?? "";
      const orbitId = ((orbitRes["project"] as Record<string, unknown>)["id"] as string) ?? "";
      await post("/api/v1/edits/overrides", {
        deviceId: "work-laptop",
        start: "2026-03-09T10:00:00.000Z",
        end: "2026-03-09T11:00:00.000Z",
        project: { mode: "manual", value: orbitId },
      });
      const org = (await (await fetch("/api/v1/edits/organization")).json()) as {
        categories: { id: string; name: string }[];
      };
      const devId = org.categories.find((c) => c.name === "Development")?.id ?? "";
      return { atlasId, orbitId, devId };
    }, session.csrfToken);

    const candidateRules = [
      {
        id: "rule-e2e-code",
        name: "Code Studio -> Atlas / Dev",
        enabled: true,
        priority: 10,
        matchMode: "all" as const,
        conditions: [{ field: "app" as const, operator: "equals" as const, value: "Code Studio" }],
        projectId: seedIds.atlasId,
        categoryId: seedIds.devId,
      },
    ];

    // Capture UI dry-run preview over the same sample for exact parity comparison
    const uiDryRun = await page.evaluate(
      async ({ csrfToken, rules }) => {
        const res = await fetch("/api/v1/edits/rules/preview", {
          method: "POST",
          headers: { "content-type": "application/json", "x-daysplice-csrf": csrfToken },
          body: JSON.stringify({
            query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
            rules,
          }),
        });
        return (await res.json()) as { summary: Record<string, unknown>; examples: unknown[] };
      },
      { csrfToken: session.csrfToken, rules: candidateRules },
    );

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
    mcpClient = new Client({ name: "daysplice-e2e-rules-client", version: "1.0.0" });
    await mcpClient.connect(transport);

    const ruleProp = parseMcpProposalResponseV1(
      (
        await mcpClient.callTool({
          name: "daysplice_propose_rule_revision",
          arguments: {
            deviceId: "work-laptop",
            date: "2026-03-09",
            rules: candidateRules,
            rationale: "Auto-classify Code Studio work.",
            idempotencyKey: "e2e-rule-1",
          },
        })
      ).structuredContent,
    );
    expect(ruleProp.proposal.preview.rulesPreview?.summary).toEqual(uiDryRun.summary);
    expect(ruleProp.proposal.preview.rulesPreview?.examples).toHaveLength(uiDryRun.examples.length);
    for (let i = 0; i < uiDryRun.examples.length; i += 1) {
      const uiEx = uiDryRun.examples[i] as Record<string, unknown>;
      const mcpEx = ruleProp.proposal.preview.rulesPreview?.examples[i];
      expect(mcpEx?.before).toEqual(uiEx["before"]);
      expect(mcpEx?.blockedByManualOverride).toEqual(uiEx["blockedByManualOverride"]);
      const uiAfter = uiEx["after"] as Record<string, unknown>;
      expect(mcpEx?.after.projectId).toEqual(uiAfter["projectId"]);
      expect(mcpEx?.after.categoryId).toEqual(uiAfter["categoryId"]);
    }
    expect(
      ruleProp.proposal.preview.rulesPreview?.proposedRules[0]?.conditions[0]?.valueRedacted,
    ).toBe(true);

    // Reload UI and review the rule proposal in Agent approvals
    await page.reload();
    await expect(page.getByTestId("agent-approvals-badge")).toHaveText("1");
    await page.getByRole("button", { name: /Agent approvals/i }).click();
    const panel = page.getByTestId("agent-approvals-panel");
    const card = panel.getByTestId(`proposal-card-${ruleProp.proposal.id}`);
    await expect(card.getByTestId("proposal-rules-scope-warning")).toContainText(
      "Preview dates limit the sample only",
    );
    await expect(card.getByTestId("proposal-rules-override-conflicts")).toHaveText("1");
    await expect(card.getByTestId("proposal-rules-examples-table")).toContainText(
      "Manual override preserved",
    );

    // Expand proposed rules disclosure and verify responsive widths
    await card.getByRole("button", { name: /Show proposed rules \(1\)/i }).click();
    await expect(card.getByTestId("proposal-rules-content")).toContainText("app equals Code Studio");
    await assertZeroOverflowAtWidths(page, [1440, 1024, 390]);

    // Approve rule proposal -> timeline splits/reclassifies 09:00-10:00 as Development Atlas while 10:00-11:00 stays Orbit Manual override!
    await card.getByRole("button", { name: "Approve change" }).click();
    await expect(panel.getByTestId("no-pending-proposals")).toBeVisible();
    await expect(panel.getByTestId("revisions-audit-table")).toContainText(
      "MCP approved (E2E Rules Agent)",
    );
    await expect(
      page.getByRole("button", { name: /Development.*Atlas/i }).first(),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: /Development.*Orbit.*Manual override/i }).first(),
    ).toBeVisible();

    // Verify Week and Reports views immediately reflect the MCP-approved ruleset
    await page.getByRole("button", { name: "Week", exact: true }).click();
    await expect(page.getByTestId("week-edited-active-total")).toHaveText("2h");
    await page.getByRole("button", { name: "Reports", exact: true }).click();
    await page.getByRole("link", { name: "Breakdown", exact: true }).click();
    await expect(page.getByTestId("report-filtered-active-total")).toContainText("2h");
    await expect(page.getByTestId("report-breakdown-table")).toContainText("Development");
    await page.getByRole("button", { name: "Day", exact: true }).click();

    // Undo rolls back rule revision while preserving Orbit manual override
    await panel.getByRole("button", { name: "Undo latest edit" }).click();
    await expect(page.getByRole("button", { name: /Development.*Atlas/i })).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: /Orbit.*Manual override/i }).first(),
    ).toBeVisible();
    await expect(panel.getByTestId("revisions-audit-table")).toContainText(/Undone by r5/);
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
