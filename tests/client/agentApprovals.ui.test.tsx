// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.tsx";
import {
  DEFAULT_MCP_READ_SCOPES,
  MCP_PROPOSALS_ENDPOINT_PATH,
  parseMcpProposalResponseV1,
} from "../../src/contracts/index.ts";
import { generateLocalMcpToken } from "../../src/server/auth/index.ts";
import { createLiveClientTestHarness } from "../helpers/liveClientHarness.ts";

let activeClose: (() => Promise<void>) | null = null;

afterEach(async () => {
  if (activeClose !== null) {
    await activeClose();
    activeClose = null;
  }
});

describe("Agent approvals & audit UI workflow (#24)", () => {
  it("shows live pending badge, keeps notes/rationales collapsed until expanded, approves with immediate UI refresh, rejects, and supports atomic undo with audit provenance", async () => {
    const localToken = generateLocalMcpToken();
    const harness = await createLiveClientTestHarness({
      nowIso: "2026-03-09T18:00:00.000Z",
      reportingTimeZone: "America/New_York",
      mcpTokens: [
        {
          id: "claude-local",
          label: "Claude Desktop",
          tokenSha256: localToken.tokenSha256,
          scopes: [...DEFAULT_MCP_READ_SCOPES, "write:entries", "write:organization"],
        },
      ],
    });
    activeClose = harness.close;

    const secretNote = "Private architecture debrief note — keep collapsed";
    const secretRationale = "Captured from calendar offline slot.";

    // Queue two MCP proposals (one to approve, one to reject)
    const entryProp = harness.repo.createAgentProposal({
      tokenId: "claude-local",
      tokenLabel: "Claude Desktop",
      request: {
        operation: "create-entry",
        payload: {
          deviceId: "workstation-alpha",
          label: "MCP Approved Standup",
          note: secretNote,
          start: "2026-03-09T15:00:00.000Z",
          end: "2026-03-09T15:30:00.000Z",
        },
        rationale: secretRationale,
      },
    });
    const rejectProp = harness.repo.createAgentProposal({
      tokenId: "claude-local",
      tokenLabel: "Claude Desktop",
      request: {
        operation: "create-project",
        payload: { name: "Unwanted Project", color: "rose" },
      },
    });

    render(
      <App
        client={harness.client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    // 1. Live toolbar badge reflects 2 pending proposals
    const badge = await screen.findByTestId("agent-approvals-badge");
    expect(badge).toHaveTextContent("2");

    // 2. Open Agent approvals panel
    fireEvent.click(screen.getByRole("button", { name: /Agent approvals/i }));
    const panel = await screen.findByTestId("agent-approvals-panel");
    const entryCard = await within(panel).findByTestId(`proposal-card-${entryProp.id}`);
    expect(entryCard).toHaveTextContent("MCP Approved Standup");
    expect(entryCard).toHaveTextContent("Claude Desktop (claude-local)");

    // 3. Privacy: proposed note and agent rationale stay absent from the DOM until expanded
    expect(panel.textContent).not.toContain(secretNote);
    expect(panel.textContent).not.toContain(secretRationale);

    fireEvent.click(within(entryCard).getByRole("button", { name: "Show proposed note" }));
    expect(within(entryCard).getByTestId("proposal-note-content")).toHaveTextContent(secretNote);

    fireEvent.click(within(entryCard).getByRole("button", { name: "Show agent rationale" }));
    expect(within(entryCard).getByTestId("proposal-rationale-content")).toHaveTextContent(
      secretRationale,
    );

    // 4. Reject the second proposal
    const rejectCard = within(panel).getByTestId(`proposal-card-${rejectProp.id}`);
    fireEvent.click(within(rejectCard).getByRole("button", { name: "Reject" }));
    await waitFor(() => {
      expect(within(panel).queryByTestId(`proposal-card-${rejectProp.id}`)).not.toBeInTheDocument();
    });
    expect(within(panel).getByTestId("resolved-proposals-table")).toHaveTextContent("rejected");

    // 5. Approve the entry proposal -> commits, updates badge to 0, refreshes Day timeline immediately
    fireEvent.click(within(entryCard).getByRole("button", { name: "Approve change" }));
    await waitFor(() => {
      expect(within(panel).getByTestId("no-pending-proposals")).toBeInTheDocument();
    });
    expect(screen.queryByTestId("agent-approvals-badge")).not.toBeInTheDocument();
    expect(within(panel).getByTestId("revisions-audit-table")).toHaveTextContent(
      "MCP approved (Claude Desktop)",
    );

    // Day timeline shows the newly approved entry right away!
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /MCP Approved Standup/i })).toBeInTheDocument();
    });

    // 6. Undo latest edit reverts the MCP-approved entry and marks audit row Undone
    const undoButton = within(panel).getByRole("button", { name: "Undo latest edit" });
    await waitFor(() => {
      expect(undoButton).toBeEnabled();
    });
    fireEvent.click(undoButton);
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /MCP Approved Standup/i }),
      ).not.toBeInTheDocument();
    });
    await waitFor(() => {
      expect(within(panel).getByTestId("revisions-audit-table")).toHaveTextContent(/Undone by r2/);
    });
  });

  it("flags stale proposals after external edits and disables Approve until fresh preview", async () => {
    const harness = await createLiveClientTestHarness({
      nowIso: "2026-03-09T18:00:00.000Z",
      reportingTimeZone: "America/New_York",
    });
    activeClose = harness.close;

    const prop = harness.repo.createAgentProposal({
      tokenId: "agent-stale",
      tokenLabel: "Stale Agent",
      request: {
        operation: "create-category",
        payload: { name: "Operations", color: "sky" },
      },
    });
    // Advance revision externally
    harness.repo.createProject({ name: "Direct UI Project", color: "teal" });

    render(
      <App
        client={harness.client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Agent approvals/i }));
    const panel = await screen.findByTestId("agent-approvals-panel");
    const card = await within(panel).findByTestId(`proposal-card-${prop.id}`);
    expect(card).toHaveAttribute("data-stale", "true");
    expect(card).toHaveTextContent(/Stale \(previewed at r0, current r1\)/);
    expect(within(card).getByRole("button", { name: "Approve change" })).toBeDisabled();
  });

  it("renders rule proposal scope warning, dry-run metrics, manual override badges, collapsed proposed rules, approval, and rollback (#25)", async () => {
    const rulesToken = generateLocalMcpToken();
    const harness = await createLiveClientTestHarness({
      nowIso: "2026-03-09T18:00:00.000Z",
      reportingTimeZone: "America/New_York",
      mcpTokens: [
        {
          id: "rules-agent",
          label: "Claude Rules",
          tokenSha256: rulesToken.tokenSha256,
          scopes: [...DEFAULT_MCP_READ_SCOPES, "write:rules", "read:titles"],
        },
      ],
    });
    activeClose = harness.close;

    const atlas = harness.repo.createProject({ name: "Atlas", color: "indigo" }).project;
    const orbit = harness.repo.createProject({ name: "Orbit", color: "teal" }).project;
    const devCat = harness.repo.listOrganization().categories.find((c) => c.name === "Development");
    // Real window title from dense-week fixture for workstation-alpha on 2026-03-09
    const titlePattern = "timeline";
    // Add a manual override over the morning active block so manualOverrideConflictCount >= 1
    harness.repo.setSpanFieldOverride({
      deviceId: "workstation-alpha",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T15:00:00.000Z",
      project: { mode: "manual", value: orbit?.id ?? null },
    });

    // Queue a REAL rule proposal through Fastify so explanation.reason contains real embedded condition patterns
    const createRes = await harness.app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: {
        host: "127.0.0.1:43110",
        authorization: `Bearer ${rulesToken.token}`,
      },
      payload: {
        operation: "replace-rules",
        payload: {
          query: { kind: "local-day", deviceId: "workstation-alpha", localDate: "2026-03-09" },
          rules: [
            {
              id: "rule-ui-test",
              name: "Atlas Dev Rule",
              enabled: true,
              priority: 10,
              matchMode: "all",
              conditions: [
                {
                  field: "title",
                  operator: "contains",
                  value: titlePattern,
                  caseSensitive: true,
                },
              ],
              projectId: atlas?.id ?? null,
              categoryId: devCat?.id ?? null,
            },
          ],
        },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const ruleProp = parseMcpProposalResponseV1(createRes.json()).proposal;

    render(
      <App
        client={harness.client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: /Agent approvals/i }));
    const panel = await screen.findByTestId("agent-approvals-panel");
    const card = await within(panel).findByTestId(`proposal-card-${ruleProp.id}`);

    expect(within(card).getByTestId("proposal-rules-scope-warning")).toHaveTextContent(
      "Preview dates limit the sample only",
    );
    expect(within(card).getByTestId("proposal-rules-size-diff")).toHaveTextContent(
      "0 rules → 1 rule",
    );
    expect(
      Number(within(card).getByTestId("proposal-rules-total-spans").textContent),
    ).toBeGreaterThan(0);

    // Real matched condition pattern stays completely hidden in BOTH disclosure AND examples Why column until expanded!
    expect(panel.textContent).not.toContain(`"${titlePattern}"`);
    expect(panel.textContent).not.toContain("case-sensitive");

    fireEvent.click(within(card).getByRole("button", { name: /Show proposed rules \(1\)/i }));
    expect(within(card).getByTestId("proposal-rules-content")).toHaveTextContent(titlePattern);
    expect(within(card).getByTestId("proposal-rules-content")).toHaveTextContent("(case-sensitive)");

    // Approve in UI -> commits ruleset and records mcp-approved revision
    fireEvent.click(within(card).getByRole("button", { name: "Approve change" }));
    await waitFor(() => {
      expect(within(panel).getByTestId("no-pending-proposals")).toBeInTheDocument();
    });
    expect(harness.repo.listRules().rules).toHaveLength(1);
    expect(within(panel).getByTestId("revisions-audit-table")).toHaveTextContent(
      "MCP approved (Claude Rules)",
    );

    // Undo rollback restores 0 rules while keeping the manual Orbit override intact
    const undoButton = within(panel).getByRole("button", { name: "Undo latest edit" });
    await waitFor(() => {
      expect(undoButton).toBeEnabled();
    });
    fireEvent.click(undoButton);
    // The audit refresh finishes after both the undo and the timeline reload.
    await within(panel).findByText(/^Undone by r\d+$/, {}, { timeout: 3_000 });
    expect(harness.repo.listRules().rules).toHaveLength(0);
    expect(harness.repo.listDeviceState("workstation-alpha").fieldOverrides).toHaveLength(1);
  });
});
