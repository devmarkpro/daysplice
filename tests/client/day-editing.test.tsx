// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDayspliceClient,
  type ClientTransport,
  type TransportRequest,
  type TransportResponse,
} from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";
import { EDIT_ENTRIES_ENDPOINT_PATH } from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import { startFakeActivityWatch } from "../helpers/fakeActivityWatch.ts";

const activeClosers: (() => Promise<void>)[] = [];

afterEach(async () => {
  cleanup();
  while (activeClosers.length > 0) {
    const close = activeClosers.pop();
    if (close) {
      await close();
    }
  }
});

async function createInProcessLiveApp(options?: {
  readonly failNextPostCount?: number;
  readonly failNextPostWith401Once?: boolean;
}): Promise<{
  readonly client: ReturnType<typeof createDayspliceClient>;
  readonly repo: ReturnType<typeof createInMemoryTimelineRepository>;
  readonly getAwMethods: () => string[];
  readonly seenPatchBodies: unknown[];
}> {
  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  activeClosers.push(() => fakeAw.close());

  const uiSessions = createUiSessionManager({
    now: () => new Date("2026-03-09T18:00:00.000Z"),
  });
  const issued = uiSessions.issueSession();
  const repo = createInMemoryTimelineRepository({
    now: () => new Date("2026-03-09T18:00:00.000Z"),
  });

  const config = resolveServerConfig({
    serveClient: false,
    reportingTimeZone: "America/New_York",
    activityWatchUrl: fakeAw.url,
    now: () => new Date("2026-03-09T18:00:00.000Z"),
  });

  const app = await createApp(config, {
    timelineRepository: repo,
    uiSessionManager: uiSessions,
  });
  activeClosers.push(() => app.close());

  let remainingFailures = options?.failNextPostCount ?? 0;
  let forceOne401 = options?.failNextPostWith401Once ?? false;
  const seenPatchBodies: unknown[] = [];

  const transport: ClientTransport = {
    async request(req: TransportRequest): Promise<TransportResponse> {
      if (req.method === "PATCH") {
        seenPatchBodies.push(req.body);
      }

      if (
        forceOne401 &&
        req.method === "POST" &&
        req.path === EDIT_ENTRIES_ENDPOINT_PATH
      ) {
        forceOne401 = false;
        return {
          status: 401,
          body: {
            contractVersion: "1.0",
            code: "unauthorized",
            message: "CSRF token expired (simulated).",
          },
        };
      }

      if (
        remainingFailures > 0 &&
        req.method === "POST" &&
        req.path === EDIT_ENTRIES_ENDPOINT_PATH
      ) {
        remainingFailures -= 1;
        return {
          status: 503,
          body: {
            contractVersion: "1.0",
            code: "internal-error",
            message: "Simulated temporary save failure.",
          },
        };
      }

      const injected = await app.inject({
        method: req.method,
        url: req.path,
        headers: {
          host: "127.0.0.1:43110",
          origin: "http://127.0.0.1:43110",
          cookie: `daysplice_ui_session=${issued.session.sessionId}`,
          ...(req.headers ?? {}),
          ...(req.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(req.body !== undefined ? { payload: JSON.stringify(req.body) } : {}),
      });
      const body: unknown = injected.body.length > 0 ? JSON.parse(injected.body) : null;
      return { status: injected.statusCode, body };
    },
  };

  return {
    client: createDayspliceClient(transport),
    repo,
    getAwMethods: () => fakeAw.requests.map((r) => r.method),
    seenPatchBodies,
  };
}

describe("Day View CRUD editing (#9)", () => {
  it("creates from an idle gap and a captured interval with exact times and hidden notes, updates totals in both views, and supports edit, delete, and undo", async () => {
    const { client, getAwMethods } = await createInProcessLiveApp();
    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total")).toHaveTextContent("6h 20m");
      expect(screen.getByTestId("edited-active-total")).toHaveTextContent("6h 20m");
    });

    // 1. Create a manual entry directly from an idle gap (11:45 – 12:00, 15m)
    const privateNote = "Confidential offline partner sync (synthetic-note-9)";
    const gapAddButton = screen.getByRole("button", {
      name: /Add entry for idle gap 11:45 to 12:00/,
    });
    fireEvent.click(gapAddButton);

    expect(screen.getByTestId("entry-editor-panel")).toBeInTheDocument();
    expect(screen.getByLabelText("Start time")).toHaveValue("11:45");
    expect(screen.getByLabelText("End time")).toHaveValue("12:00");
    expect(screen.getByTestId("editor-duration-preview")).toHaveTextContent("15m");

    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Offline partner call" } });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: privateNote } });
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));

    // Observed stays 6h 20m; Edited grows to 6h 35m (15m manual)
    await waitFor(() => {
      expect(screen.getByTestId("edited-active-total")).toHaveTextContent("6h 35m");
      expect(screen.getByTestId("edited-manual-total")).toHaveTextContent("15m");
    });
    expect(screen.getByTestId("observed-active-total")).toHaveTextContent("6h 20m");

    // Private note stays absent from DOM until the saved entry card is expanded
    expect(screen.queryByText(privateNote)).not.toBeInTheDocument();
    const savedCard = screen.getByRole("button", { name: /Offline partner call.*15m/ });
    fireEvent.click(savedCard);
    expect(screen.getByText(privateNote)).toBeInTheDocument();

    // 2. Edit the saved entry label and time, then verify Escape cancels cleanly
    fireEvent.click(screen.getByRole("button", { name: "Edit Offline partner call" }));
    fireEvent.keyDown(screen.getByTestId("entry-editor-panel"), { key: "Escape" });
    expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Edit Offline partner call" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Partner strategy call" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: /Partner strategy call.*15m/ }),
      ).toBeInTheDocument();
    });

    // 3. Create from a captured active interval (Calendar 08:30 – 08:45) -> replaces Observed active time in Edited
    const calendarCard = screen.getByRole("button", { name: /Calendar.*08:30 – 08:45.*15m/ });
    fireEvent.click(calendarCard);
    fireEvent.click(screen.getByRole("button", { name: "Create entry from interval" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Morning standup" } });
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));

    await waitFor(() => {
      expect(screen.getByTestId("edited-observed-kept")).toHaveTextContent("6h 5m");
      expect(screen.getByTestId("edited-manual-total")).toHaveTextContent("30m");
      expect(screen.getByTestId("edited-active-total")).toHaveTextContent("6h 35m");
    });
    expect(screen.getByTestId("observed-active-total")).toHaveTextContent("6h 20m");

    // Switching to Observed view shows pure immutable Observed timeline (no Manual cards)
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    expect(screen.queryByRole("button", { name: /Morning standup/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Calendar.*08:30 – 08:45/ })).toBeInTheDocument();

    // Switch back to Edited, delete Morning standup, then Undo to bring it back
    fireEvent.click(screen.getByRole("button", { name: "Edited" }));
    fireEvent.click(screen.getByRole("button", { name: /Morning standup/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete Morning standup" }));

    await waitFor(() => {
      expect(screen.getByTestId("edited-manual-total")).toHaveTextContent("15m");
      expect(screen.getByTestId("edited-observed-kept")).toHaveTextContent("6h 20m");
    });

    fireEvent.click(screen.getByRole("button", { name: "Undo last edit" }));
    await waitFor(() => {
      expect(screen.getByTestId("edited-manual-total")).toHaveTextContent("30m");
    });

    // ActivityWatch stayed strictly read-only GET
    expect(getAwMethods().every((m) => m === "GET")).toBe(true);
  });

  it("explains invalid intervals, DST gaps, conflicts, and incompatible merge metadata before saving, and splits/merges compatible entries", async () => {
    const demoClient = createDemoClient();
    render(
      <App
        client={demoClient}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total")).toHaveTextContent("6h 20m");
    });

    // 1. Open New entry and verify inline invalid interval + DST nonexistent time explanation BEFORE saving
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Architecture workshop" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "10:00" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "09:30" } });
    expect(screen.getByTestId("editor-validation-error")).toHaveTextContent(
      /End date and time must be strictly after start/i,
    );
    expect(screen.getByRole("button", { name: "Save entry" })).toBeDisabled();

    // Spring-forward nonexistent wall time (2026-03-08 02:30 in America/New_York)
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-03-08" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "02:30" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-03-08" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "03:30" } });
    expect(screen.getByTestId("editor-validation-error")).toHaveTextContent(/spring-forward/i);
    expect(screen.getByRole("button", { name: "Save entry" })).toBeDisabled();

    // Save a valid 1-hour entry 09:00 – 10:00 on 2026-03-09
    fireEvent.change(screen.getByLabelText("Start date"), { target: { value: "2026-03-09" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "09:00" } });
    fireEvent.change(screen.getByLabelText("End date"), { target: { value: "2026-03-09" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "10:00" } });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: "Workshop notes" } });
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));

    await waitFor(() => {
      expect(screen.getByTestId("edited-manual-total")).toHaveTextContent("1h");
    });

    // 2. Conflict preview before saving when attempting an overlapping entry
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Quick check-in" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "09:15" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "09:30" } });
    expect(screen.getByTestId("editor-conflict-preview")).toHaveTextContent(
      /overlaps an existing saved entry/i,
    );
    expect(screen.getByRole("button", { name: "Save entry" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    fireEvent.click(screen.getByRole("button", { name: "Discard changes" }));

    // 3. Split the 09:00 – 10:00 entry with invalid split time check, then split into two different labels
    fireEvent.click(screen.getByRole("button", { name: /Architecture workshop.*1h/ }));
    fireEvent.click(screen.getByRole("button", { name: "Split Architecture workshop" }));

    fireEvent.change(screen.getByLabelText("Split time"), { target: { value: "10:00" } });
    expect(screen.getByTestId("editor-validation-error")).toHaveTextContent(
      /strictly between the entry's start and end/i,
    );
    expect(screen.getByRole("button", { name: "Confirm split" })).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Split time"), { target: { value: "09:25" } });
    expect(screen.getByTestId("split-preview-badge")).toHaveTextContent("Part 1: 25m · Part 2: 35m");
    fireEvent.change(screen.getByLabelText("Second interval label"), {
      target: { value: "Follow-up review" },
    });
    fireEvent.change(screen.getByLabelText("Second interval notes"), {
      target: { value: "Different follow-up notes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm split" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Architecture workshop.*25m/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Follow-up review.*35m/ })).toBeInTheDocument();
    });

    // 4. Open Merge on the first entry (stays expanded via stable entryId key) -> incompatible label & note reasons explained BEFORE saving
    expect(screen.getByRole("button", { name: /Architecture workshop.*25m/ })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    fireEvent.click(screen.getByRole("button", { name: "Merge Architecture workshop" }));
    expect(screen.getByTestId("merge-incompatible-alert")).toHaveTextContent(/Labels do not match/i);
    expect(screen.getByTestId("merge-incompatible-alert")).toHaveTextContent(/different notes/i);
    expect(screen.getByRole("button", { name: "Confirm merge" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // 5. Align second entry's label & clear note, then merge cleanly back into 1h
    fireEvent.click(screen.getByRole("button", { name: /Follow-up review.*35m/ }));
    fireEvent.click(screen.getByRole("button", { name: "Edit Follow-up review" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Architecture workshop" } });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Architecture workshop.*35m/ })).toBeInTheDocument();
    });

    const mergeButtons = screen.getAllByRole("button", { name: "Merge Architecture workshop" });
    fireEvent.click(mergeButtons[0] as HTMLElement);
    expect(screen.getByTestId("merge-preview-badge")).toHaveTextContent("Merged: 1h");
    fireEvent.click(screen.getByRole("button", { name: "Confirm merge" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Architecture workshop.*1h/ })).toBeInTheDocument();
    });
  });

  it("preserves pending edits on failed save and recovers cleanly on Retry", async () => {
    const { client } = await createInProcessLiveApp({ failNextPostCount: 1 });
    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total")).toHaveTextContent("6h 20m");
    });

    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Resilient meeting" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "11:45" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "12:00" } });
    fireEvent.change(screen.getByLabelText(/Notes/), { target: { value: "Keep this draft!" } });
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));

    // Failed save keeps the editor open with every field preserved and shows clear retry banner
    const errorBanner = await screen.findByTestId("edit-error-banner");
    expect(errorBanner).toHaveTextContent(/Simulated temporary save failure/);
    expect(screen.getByLabelText("Label")).toHaveValue("Resilient meeting");
    expect(screen.getByLabelText(/Notes/)).toHaveValue("Keep this draft!");
    expect(screen.getByLabelText("Start time")).toHaveValue("11:45");

    // Retry succeeds cleanly and updates Edited totals
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
      expect(screen.getByTestId("edited-active-total")).toHaveTextContent("6h 35m");
    });
  });

  it("recovers from 409 revision-conflict and 401 CSRF refresh without losing drafts, preserves seconds/fall-back DST on rename, keeps drafts across Refresh, and restores keyboard focus", async () => {
    const { client, repo, seenPatchBodies } = await createInProcessLiveApp({
      failNextPostWith401Once: true,
    });

    // Pre-seed a fall-back DST second-occurrence entry with seconds (01:30:15 EST = 06:30:15Z on 2026-11-01)
    const dstEntry = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Late-night maintenance",
      note: "Exact seconds check",
      start: "2026-11-01T06:30:15.000Z",
      end: "2026-11-01T07:15:45.000Z",
    });

    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-11-01"
        initialDeviceId="workstation-alpha"
      />,
    );

    const maintenanceCard = await screen.findByRole("button", {
      name: /Late-night maintenance/,
    });
    fireEvent.click(maintenanceCard);
    fireEvent.click(screen.getByRole("button", { name: "Edit Late-night maintenance" }));

    // Renaming only preserves exact seconds AND fall-back second occurrence (omits start/end in PATCH)
    expect(screen.getByLabelText("Start time")).toHaveValue("01:30:15");
    expect(screen.getByLabelText(/Start DST occurrence/)).toHaveValue("later");
    fireEvent.change(screen.getByLabelText("Label"), {
      target: { value: "Fall-back deploy" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Fall-back deploy/ })).toBeInTheDocument();
    });
    expect(seenPatchBodies[0]).toEqual({
      label: "Fall-back deploy",
      expectedRevision: 1,
    });
    const updatedStored = repo
      .listDeviceState("workstation-alpha")
      .entries.find((e) => e.id === dstEntry.entry?.id);
    expect(updatedStored?.note).toBe("Exact seconds check");
    expect(updatedStored?.start).toBe("2026-11-01T06:30:15.000Z");
    expect(updatedStored?.end).toBe("2026-11-01T07:15:45.000Z");

    // Open New entry, type a draft, click sidebar Refresh -> draft stays open and intact!
    const newEntryBtn = screen.getByRole("button", { name: "New entry" });
    newEntryBtn.focus();
    fireEvent.click(newEntryBtn);
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Draft across refresh" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "09:00" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "09:30" } });

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(screen.getByLabelText("Label")).toHaveValue("Draft across refresh");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Save entry" })).toBeEnabled();
    });
    expect(screen.getByLabelText("Label")).toHaveValue("Draft across refresh");

    // Advance revision externally (simulating another tab) -> 409 revision-conflict auto-refreshes revision
    // while keeping the draft open, then Retry save succeeds (and also transparently recovers from 401 CSRF!)
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "External tab edit",
      start: "2026-11-01T15:00:00.000Z",
      end: "2026-11-01T15:15:00.000Z",
    });

    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));
    const staleBanner = await screen.findByTestId("edit-error-banner");
    expect(staleBanner).toHaveTextContent(/Revision conflict/i);
    expect(screen.getByLabelText("Label")).toHaveValue("Draft across refresh");

    // Wait for background revision refresh to land and Retry save to become enabled
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /External tab edit/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Retry save" })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));

    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Draft across refresh/ })).toBeInTheDocument();
    });

    // Focus returns to the New entry trigger after closing editor (never lost to document.body)
    await waitFor(() => {
      expect(document.activeElement).toBe(newEntryBtn);
    });
  });
});
