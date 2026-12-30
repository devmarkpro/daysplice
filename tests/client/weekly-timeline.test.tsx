// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDayspliceClient,
  DayspliceApiError,
  type ClientTransport,
} from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import { createApp } from "../../src/server/app.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import { startFakeActivityWatch } from "../helpers/fakeActivityWatch.ts";

const activeClosers: (() => Promise<void>)[] = [];

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  while (activeClosers.length > 0) {
    const close = activeClosers.pop();
    if (close) {
      await close();
    }
  }
});

async function setupWeekLiveApp(nowIso = "2026-03-09T18:00:00.000Z") {
  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  activeClosers.push(() => fakeAw.close());

  const uiSessions = createUiSessionManager({ now: () => new Date(nowIso) });
  const issued = uiSessions.issueSession();
  const repo = createInMemoryTimelineRepository({ now: () => new Date(nowIso) });

  const app = await createApp(
    resolveServerConfig({
      serveClient: false,
      reportingTimeZone: "America/New_York",
      activityWatchUrl: fakeAw.url,
      now: () => new Date(nowIso),
    }),
    { timelineRepository: repo, uiSessionManager: uiSessions },
  );
  activeClosers.push(() => app.close());

  const transport: ClientTransport = {
    async request(req) {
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
      return {
        status: injected.statusCode,
        body: injected.body.length > 0 ? JSON.parse(injected.body) : null,
      };
    },
  };

  return { client: createDayspliceClient(transport), repo, fakeAw };
}

describe("Weekly timeline view and Day-Week continuity (#11)", () => {
  it("renders a dense 7-day synthetic demo week with exact daily and weekly totals, privacy-safe inspector, and preserved Day-Week selection, basis, and scroll", async () => {
    const unusedTransport: ClientTransport = {
      request: vi.fn(async () => ({ status: 500, body: null })),
    };

    render(
      <App
        client={createDayspliceClient(unusedTransport)}
        initialMode="demo"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    // Confirm Day view totals on Mon, Mar 9
    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total")).toHaveTextContent("6h 20m");
    });
    const dayMondayObserved = screen.getByTestId("observed-active-total").textContent;
    const dayMondayEdited = screen.getByTestId("edited-active-total").textContent;

    // Switch to Observed basis and then switch to Week view -> basis MUST be preserved!
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    fireEvent.click(screen.getByRole("button", { name: "Week" }));

    expect(await screen.findByTestId("week-timeline-grid")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Observed" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Mar 9 – Mar 15, 2026");

    // All 7 date headers and sticky time ruler are present
    for (const isoDate of [
      "2026-03-09",
      "2026-03-10",
      "2026-03-11",
      "2026-03-12",
      "2026-03-13",
      "2026-03-14",
      "2026-03-15",
    ]) {
      expect(screen.getByTestId(`week-col-header-${isoDate}`)).toBeInTheDocument();
    }
    expect(screen.getByTestId("week-time-ruler")).toBeInTheDocument();

    // Monday selected-day totals match Day view identically, and exact Week totals reconcile across all 7 days
    expect(screen.getByTestId("observed-active-total")).toHaveTextContent(dayMondayObserved ?? "");
    expect(screen.getByTestId("edited-active-total")).toHaveTextContent(dayMondayEdited ?? "");
    expect(screen.getByTestId("week-col-total-2026-03-09")).toHaveTextContent("6h 20m");
    expect(screen.getByTestId("week-observed-active-total")).toHaveTextContent("24h 20m");
    expect(screen.getByTestId("week-edited-active-total")).toHaveTextContent("24h 20m");

    // Verify empty-column "Add entry" on an UNSELECTED day (Sunday 2026-03-15 while Monday is selected)
    // opens EntryEditorPanel cleanly with local 09:00-09:30 defaults on 2026-03-15!
    fireEvent.click(screen.getByRole("button", { name: "Edited" }));
    fireEvent.click(screen.getByRole("button", { name: "Add entry on 2026-03-15" }));
    expect(await screen.findByTestId("entry-editor-panel")).toBeInTheDocument();
    expect(screen.getByLabelText("Start date")).toHaveValue("2026-03-15");
    expect(screen.getByLabelText("Start time")).toHaveValue("09:00");
    expect(screen.getByLabelText("End time")).toHaveValue("09:30");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    // Return to Observed + Monday for scroll/selection continuity assertions below
    fireEvent.click(screen.getByTestId("week-col-header-2026-03-09"));
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));

    // Scroll Week viewport, switch back to Day, then back to Week -> Week scroll position is preserved!
    const weekViewport = screen.getByTestId("week-timeline-viewport");
    weekViewport.scrollTop = 180;
    weekViewport.scrollLeft = 90;
    fireEvent.scroll(weekViewport);

    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    expect(await screen.findByRole("region", { name: "Day timeline" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    const restoredViewport = await screen.findByTestId("week-timeline-viewport");
    expect(restoredViewport.scrollTop).toBe(180);
    expect(restoredViewport.scrollLeft).toBe(90);

    // Select a block on Tuesday (2026-03-10): inspector opens with private window titles hidden until expanded
    const tuesdayBlocks = screen.getAllByRole("button", { name: /^Tue, Mar 10 / });
    expect(tuesdayBlocks.length).toBeGreaterThan(0);
    const chosenTuesdayBlock = tuesdayBlocks.find((btn) =>
      btn.getAttribute("data-kind") === "active",
    );
    expect(chosenTuesdayBlock).toBeDefined();
    if (chosenTuesdayBlock !== undefined) {
      fireEvent.click(chosenTuesdayBlock);
    }

    const inspector = await screen.findByTestId("week-selection-inspector");
    expect(inspector).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Captured window details" })).not.toBeInTheDocument();

    // Clicking "Open in Day view" switches to Tuesday with that interval highlighted and titles still collapsed!
    fireEvent.click(screen.getByRole("button", { name: "Open in Day view" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "Tuesday, March 10, 2026",
      );
    });
    expect(screen.getByRole("button", { name: "Observed" })).toHaveAttribute("aria-pressed", "true");
    expect(document.querySelector('[data-selected="true"]')).not.toBeNull();
    expect(screen.queryByRole("list", { name: "Captured window details" })).not.toBeInTheDocument();

    // Selecting an overnight captured block in Day (Wed 00:00-00:10 Code Studio) and switching to Week
    // links and highlights BOTH Tue 23:55-24:00 and Wed 00:00-00:10 halves together!
    fireEvent.change(screen.getByLabelText("Select date"), { target: { value: "2026-03-11" } });
    const wedMidnightCard = await screen.findByRole("button", {
      name: /^Code Studio.*Continues from previous day.*00:00 – 00:10/,
    });
    fireEvent.click(wedMidnightCard);
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    const tueCapturedHalf = await screen.findByRole("button", {
      name: /Tue, Mar 10 23:55 – 24:00, Code Studio.*continues into next day/,
    });
    const wedCapturedHalf = screen.getByRole("button", {
      name: /Wed, Mar 11 00:00 – 00:10, Code Studio.*continues from previous day/,
    });
    expect(tueCapturedHalf).toHaveAttribute("data-continuation-selected", "true");
    expect(wedCapturedHalf).toHaveAttribute("data-continuation-selected", "true");

    // Selecting an Idle gap block in Week and opening Day preserves data-selected="true" on the gap card!
    const idleWeekBlock = screen.getAllByRole("button", { name: /Idle/ }).find((el) =>
      el.getAttribute("data-kind") === "idle",
    );
    expect(idleWeekBlock).toBeDefined();
    if (idleWeekBlock !== undefined) {
      fireEvent.click(idleWeekBlock);
      fireEvent.click(screen.getByRole("button", { name: "Open in Day view" }));
      await waitFor(() => {
        expect(document.querySelector('[data-kind="idle"][data-selected="true"]')).not.toBeNull();
      });
    }

    // Demo mode NEVER touched the live transport
    expect(unusedTransport.request).not.toHaveBeenCalled();
  });

  it("distinguishes overnight continuations from separate midnight-touching entries and keeps private notes hidden until expanded", async () => {
    const { client, repo } = await setupWeekLiveApp();

    // Continuous overnight entry: Mon 23:30 -> Tue 00:30 EDT
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Overnight rollout",
      note: "Secret migration checklist",
      start: "2026-03-10T03:30:00.000Z",
      end: "2026-03-10T04:30:00.000Z",
    });
    // Two separate entries touching Wed/Thu midnight
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Late note",
      start: "2026-03-12T03:30:00.000Z",
      end: "2026-03-12T04:00:00.000Z",
    });
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Early check",
      start: "2026-03-12T04:00:00.000Z",
      end: "2026-03-12T04:30:00.000Z",
    });

    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
        initialRangeView="week"
      />,
    );

    const monSlice = await screen.findByRole("button", {
      name: /Mon, Mar 9 23:30 – 24:00, Overnight rollout.*continues into next day/,
    });
    const tueSlice = screen.getByRole("button", {
      name: /Tue, Mar 10 00:00 – 00:30, Overnight rollout.*continues from previous day/,
    });
    expect(monSlice).toHaveAttribute("data-continues-after", "true");
    expect(monSlice).toHaveAttribute("data-continues-before", "false");
    expect(tueSlice).toHaveAttribute("data-continues-before", "true");
    expect(tueSlice).toHaveAttribute("data-continues-after", "false");

    // Selecting Monday's half highlights BOTH halves together!
    fireEvent.click(monSlice);
    expect(monSlice).toHaveAttribute("data-continuation-selected", "true");
    expect(tueSlice).toHaveAttribute("data-continuation-selected", "true");
    expect(screen.getByTestId("week-inspector-continuation")).toHaveTextContent(
      /Continuous overnight interval/,
    );
    // Private note MUST stay out of the DOM until explicitly revealed!
    expect(screen.queryByText(/Secret migration checklist/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Show saved note" }));
    expect(screen.getByText("Secret migration checklist")).toBeInTheDocument();

    // Selecting separate Wednesday entry does NOT link or highlight Thursday's entry!
    const wedSeparate = screen.getByRole("button", {
      name: /Wed, Mar 11 23:30 – 24:00, Late note/,
    });
    const thuSeparate = screen.getByRole("button", {
      name: /Thu, Mar 12 00:00 – 00:30, Early check/,
    });
    fireEvent.click(wedSeparate);
    expect(wedSeparate).toHaveAttribute("data-continues-after", "false");
    expect(thuSeparate).toHaveAttribute("data-continues-before", "false");
    expect(thuSeparate).toHaveAttribute("data-continuation-selected", "false");
    expect(screen.queryByTestId("week-inspector-continuation")).not.toBeInTheDocument();
  });

  it("handles spring-forward (23h) and fall-back (25h) DST weeks and missing-watcher / empty days honestly", async () => {
    const { client, repo } = await setupWeekLiveApp("2026-11-01T15:00:00.000Z");

    // Fall-back Sunday (2026-11-01): two 30m entries during the repeated 01:00 hour (earlier + later)
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "First hour pass",
      start: "2026-11-01T05:00:00.000Z", // 01:00 EDT (earlier)
      end: "2026-11-01T05:30:00.000Z",
    });
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Second hour pass",
      start: "2026-11-01T06:00:00.000Z", // 01:00 EST (later)
      end: "2026-11-01T06:30:00.000Z",
    });

    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-11-01"
        initialDeviceId="workstation-alpha"
        initialRangeView="week"
      />,
    );

    expect(await screen.findByTestId("week-dst-notice")).toBeInTheDocument();
    expect(screen.getByTestId("week-col-header-2026-11-01")).toHaveTextContent("25h DST");
    expect(screen.getByTestId("week-col-total-2026-11-01")).toHaveTextContent("1h");
    expect(screen.getByTestId("week-edited-active-total")).toHaveTextContent("1h");
    // Empty weekdays in this week render honest empty column indicators
    expect(screen.getByTestId("week-empty-col-2026-10-26")).toHaveTextContent("No activity");

    // Switch to spring-forward week (2026-03-08, 23h DST Sunday) and verify 23h DST badge & local 09:00 defaults!
    fireEvent.change(screen.getByLabelText("Select date"), { target: { value: "2026-03-08" } });
    await waitFor(() => {
      expect(screen.getByTestId("week-col-header-2026-03-08")).toHaveTextContent("23h DST");
    });

    // Switch to studio-mini (missing idle watcher) on the dense demo week -> honest 0m confirmed active + notice!
    fireEvent.change(screen.getByLabelText("Device"), { target: { value: "studio-mini" } });
    fireEvent.change(screen.getByLabelText("Select date"), { target: { value: "2026-03-09" } });
    await waitFor(() => {
      expect(screen.getByText(/Idle watcher missing for this device/)).toBeInTheDocument();
      expect(screen.getByTestId("week-observed-active-total")).toHaveTextContent("0m");
    });
  });

  it("preserves a failed-save pending draft and Retry banner when switching from Day to an uncached Week", async () => {
    const { client, repo } = await setupWeekLiveApp();
    const createSpy = vi
      .spyOn(client, "createEntry")
      .mockRejectedValueOnce(new DayspliceApiError("Temporary storage unavailable.", 503, "internal-error"));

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
    fireEvent.change(screen.getByLabelText("Label"), { target: { value: "Client strategy" } });
    fireEvent.change(screen.getByLabelText("Start time"), { target: { value: "11:45" } });
    fireEvent.change(screen.getByLabelText("End time"), { target: { value: "12:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Save entry" }));

    expect(await screen.findByText(/Temporary storage unavailable/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry save" })).toBeInTheDocument();

    // Switch to uncached Week view while failed-save draft is open -> draft MUST stay mounted intact!
    fireEvent.click(screen.getByRole("button", { name: "Week" }));
    expect(await screen.findByTestId("week-timeline-grid")).toBeInTheDocument();
    expect(screen.getByLabelText("Label")).toHaveValue("Client strategy");
    expect(screen.getByRole("button", { name: "Retry save" })).toBeInTheDocument();

    // Retry succeeds cleanly in Week view and persists!
    createSpy.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
      expect(
        repo.listDeviceState("workstation-alpha").entries.some((e) => e.label === "Client strategy"),
      ).toBe(true);
    });
  });
});
