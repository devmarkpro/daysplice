// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../src/client/App.tsx";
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
    const harness = await createLiveClientTestHarness({
      nowIso: "2026-03-09T18:00:00.000Z",
      reportingTimeZone: "America/New_York",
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
    fireEvent.click(within(panel).getByRole("button", { name: "Undo latest edit" }));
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
});
