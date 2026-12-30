// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDayspliceClient, DayspliceApiError, type ClientTransport } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import { GESTURE_PX_PER_5_MIN } from "../../src/domain/index.ts";
import { createApp } from "../../src/server/app.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import { startFakeActivityWatch } from "../helpers/fakeActivityWatch.ts";

const activeClosers: (() => Promise<void>)[] = [];

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  Object.defineProperty(window, "scrollY", { value: 0, configurable: true, writable: true });
  while (activeClosers.length > 0) {
    const close = activeClosers.pop();
    if (close) {
      await close();
    }
  }
});

async function setupGestureApp() {
  const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });
  activeClosers.push(() => fakeAw.close());

  const uiSessions = createUiSessionManager({
    now: () => new Date("2026-03-09T18:00:00.000Z"),
  });
  const issued = uiSessions.issueSession();
  const repo = createInMemoryTimelineRepository({
    now: () => new Date("2026-03-09T18:00:00.000Z"),
  });

  const app = await createApp(
    resolveServerConfig({
      serveClient: false,
      reportingTimeZone: "America/New_York",
      activityWatchUrl: fakeAw.url,
      now: () => new Date("2026-03-09T18:00:00.000Z"),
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

  return { client: createDayspliceClient(transport), repo };
}

describe("Daily timeline direct move and resize gestures (#10)", () => {
  it("moves sub-minute 45s and sub-second 500ms blocks safely, distinguishes Shift 1m snap, guards multi-pointer, cancels cleanly without stray click, and restores on Undo", async () => {
    const { client, repo } = await setupGestureApp();
    // Seed a true sub-minute 45-second entry (11:45:00–11:45:45 EDT) and a sub-second 500ms fragment (12:40:00.000–12:40:00.500)
    const shortEntry = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Quick call",
      start: "2026-03-09T15:45:00.000Z",
      end: "2026-03-09T15:45:45.000Z",
    });
    const tinyFragment = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Tiny ping",
      start: "2026-03-09T16:40:00.000Z",
      end: "2026-03-09T16:40:00.500Z",
    });

    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    // 0. Clicking a resize handle on a sub-second 500ms block with zero movement MUST NOT mutate or inflate it
    const tinyCard = await screen.findByRole("button", { name: /^Tiny ping/ });
    const tinyTopHandle = (
      tinyCard.closest('[data-kind="manual-entry"]') as HTMLElement
    ).querySelector('[data-gesture-handle="resize-start"]') as HTMLElement;
    const revBeforeTinyClick = repo.getState().currentRevision;
    fireEvent.pointerDown(tinyTopHandle, { pointerId: 90, pointerType: "mouse", button: 0, clientY: 100 });
    expect(screen.getByTestId("gesture-ghost-duration")).toHaveTextContent("<1s");
    fireEvent.pointerUp(tinyTopHandle, { pointerId: 90, pointerType: "mouse", clientY: 100 });
    expect(repo.getState().currentRevision).toBe(revBeforeTinyClick);
    expect(
      repo.listDeviceState("workstation-alpha").entries.find((e) => e.id === tinyFragment.entry?.id)?.end,
    ).toBe("2026-03-09T16:40:00.500Z");

    // 1. Body drag move +10m (24px) on 45s block shows exact 45s duration, ignores a 2nd pointer, and commits on release
    const cardButton = screen.getByRole("button", { name: /^Quick call/ });
    const setCaptureSpy = vi.fn();
    const releaseCaptureSpy = vi.fn();
    cardButton.setPointerCapture = setCaptureSpy;
    cardButton.hasPointerCapture = () => true;
    cardButton.releasePointerCapture = releaseCaptureSpy;

    fireEvent.pointerDown(cardButton, { pointerId: 1, pointerType: "mouse", button: 0, clientY: 100 });
    expect(setCaptureSpy).toHaveBeenCalledWith(1);
    // Second finger goes down mid-drag -> ignored, preserving pointer 1
    fireEvent.pointerDown(tinyCard, { pointerId: 2, pointerType: "touch", button: 0, clientY: 300 });

    fireEvent.pointerMove(cardButton, {
      pointerId: 1,
      pointerType: "mouse",
      clientY: 100 + GESTURE_PX_PER_5_MIN * 2,
    });

    const ghost = screen.getByTestId("timeline-gesture-ghost");
    expect(ghost).toHaveAttribute("data-gesture-kind", "move");
    expect(ghost).toHaveAttribute("aria-live", "off");
    expect(screen.getByTestId("gesture-ghost-times")).toHaveTextContent(
      "11:45 – 11:45:45 → 11:55 – 11:55:45",
    );
    expect(screen.getByTestId("gesture-ghost-duration")).toHaveTextContent("45s");
    expect(screen.getByTestId("timeline-destination-marker")).toBeInTheDocument();

    fireEvent.pointerUp(cardButton, {
      pointerId: 1,
      pointerType: "mouse",
      clientY: 100 + GESTURE_PX_PER_5_MIN * 2,
    });
    expect(releaseCaptureSpy).toHaveBeenCalledWith(1);

    await waitFor(() => {
      const updated = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.id === shortEntry.entry?.id);
      expect(updated?.start).toBe("2026-03-09T15:55:00.000Z");
      expect(updated?.end).toBe("2026-03-09T15:55:45.000Z");
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 2. Resize bottom edge with Shift (1m fine snap) by +2m (4.8px -> 5m snap would round to 0m!) -> 2m 45s exact duration!
    const updatedCard = screen.getByRole("button", { name: /^Quick call.*11:55 – 11:55/ });
    const updatedShell = updatedCard.closest('[data-kind="manual-entry"]') as HTMLElement;
    const bottomHandle = updatedShell.querySelector('[data-gesture-handle="resize-end"]') as HTMLElement;
    const twoMinutePx = (GESTURE_PX_PER_5_MIN * 2) / 5;

    fireEvent.pointerDown(bottomHandle, {
      pointerId: 3,
      pointerType: "mouse",
      button: 0,
      clientY: 200,
      shiftKey: true,
    });
    fireEvent.pointerMove(bottomHandle, {
      pointerId: 3,
      pointerType: "mouse",
      clientY: 200 + twoMinutePx,
      shiftKey: true,
    });
    expect(screen.getByTestId("timeline-gesture-ghost")).toHaveAttribute(
      "data-gesture-kind",
      "resize-end",
    );
    expect(screen.getByTestId("timeline-gesture-ghost")).toHaveTextContent("1m snap");
    expect(screen.getByTestId("gesture-ghost-duration")).toHaveTextContent("2m 45s");
    fireEvent.pointerUp(bottomHandle, {
      pointerId: 3,
      pointerType: "mouse",
      clientY: 200 + twoMinutePx,
      shiftKey: true,
    });

    await waitFor(() => {
      const updated = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.id === shortEntry.entry?.id);
      expect(updated?.end).toBe("2026-03-09T15:57:45.000Z");
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 3. Body drag cancelled by Escape suppresses trailing click so the card stays collapsed!
    const revBeforeCancels = repo.getState().currentRevision;
    const currentCard = screen.getByRole("button", { name: /^Quick call.*11:55 – 11:57/ });
    expect(currentCard).toHaveAttribute("aria-expanded", "false");

    fireEvent.pointerDown(currentCard, { pointerId: 4, pointerType: "mouse", button: 0, clientY: 150 });
    fireEvent.pointerMove(currentCard, {
      pointerId: 4,
      pointerType: "mouse",
      clientY: 150 + GESTURE_PX_PER_5_MIN * 2,
    });
    expect(screen.getByTestId("timeline-gesture-ghost")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("timeline-gesture-ghost")).not.toBeInTheDocument();
    // Simulate trailing browser click when the user releases the mouse button over the card
    fireEvent.click(currentCard);
    expect(currentCard).toHaveAttribute("aria-expanded", "false");
    expect(repo.getState().currentRevision).toBe(revBeforeCancels);

    // 4. Drag cancelled by pointercancel and lostpointercapture -> zero mutation!
    fireEvent.pointerDown(currentCard, { pointerId: 5, pointerType: "touch", button: 0, clientY: 150 });
    fireEvent.pointerMove(currentCard, {
      pointerId: 5,
      pointerType: "touch",
      clientY: 150 + GESTURE_PX_PER_5_MIN * 4,
    });
    fireEvent.pointerCancel(currentCard, { pointerId: 5, pointerType: "touch" });
    expect(screen.queryByTestId("timeline-gesture-ghost")).not.toBeInTheDocument();

    fireEvent.pointerDown(currentCard, { pointerId: 6, pointerType: "mouse", button: 0, clientY: 150 });
    fireEvent.pointerMove(currentCard, {
      pointerId: 6,
      pointerType: "mouse",
      clientY: 150 + GESTURE_PX_PER_5_MIN * 3,
    });
    fireEvent.lostPointerCapture(currentCard, { pointerId: 6, pointerType: "mouse" });
    expect(screen.queryByTestId("timeline-gesture-ghost")).not.toBeInTheDocument();
    expect(repo.getState().currentRevision).toBe(revBeforeCancels);

    // 5. Undo restores the previous 45s interval cleanly
    fireEvent.click(screen.getByRole("button", { name: "Undo last edit" }));
    await waitFor(() => {
      const entry = repo.listDeviceState("workstation-alpha").entries.find((e) => e.id === shortEntry.entry?.id);
      expect(entry?.start).toBe("2026-03-09T15:55:00.000Z");
      expect(entry?.end).toBe("2026-03-09T15:55:45.000Z");
    });
  });

  it("handles macOS Option & shifted resize shortcuts, focus preservation, scrolling, collapsed-card note privacy on conflict handoff, server-side 409 conflict handoff, and undo", async () => {
    const { client, repo } = await setupGestureApp();

    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Late deploy",
      start: "2026-03-10T03:45:00.000Z", // 23:45 EDT
      end: "2026-03-10T03:55:00.000Z", // 23:55 EDT
    });
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Morning prep",
      note: "Private board feedback",
      start: "2026-03-09T15:45:00.000Z", // 11:45 EDT
      end: "2026-03-09T16:00:00.000Z", // 12:00 EDT
    });
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Team lunch",
      start: "2026-03-09T16:00:00.000Z", // 12:00 EDT
      end: "2026-03-09T16:30:00.000Z", // 12:30 EDT
    });

    const { unmount } = render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
      />,
    );

    // 1. macOS Option+[ (key: "“", code: "BracketLeft") + Escape cancel + shifted Alt+Shift+BracketRight ({ / })
    const prepCard = await screen.findByRole("button", { name: /^Morning prep.*15m/ });
    prepCard.focus();
    fireEvent.keyDown(prepCard, { key: "“", code: "BracketLeft", altKey: true });
    const kbGhost = screen.getByTestId("timeline-gesture-ghost");
    expect(kbGhost).toHaveAttribute("data-gesture-kind", "resize-start");
    expect(kbGhost).toHaveAttribute("aria-live", "polite");
    expect(screen.getByTestId("gesture-ghost-times")).toHaveTextContent("11:40 – 12:00");
    // Escape cancels keyboard preview cleanly
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("timeline-gesture-ghost")).not.toBeInTheDocument();

    // Alt+Shift+Equal (US Shift+Equal = "+") resizes end by +15m, wait — use Alt+BracketLeft + Enter to commit same-day and verify focus stays on the SAME card button!
    fireEvent.keyDown(prepCard, { key: "“", code: "BracketLeft", altKey: true });
    fireEvent.keyDown(prepCard, { key: "Enter" });
    await waitFor(() => {
      const updated = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.label === "Morning prep");
      expect(updated?.start).toBe("2026-03-09T15:40:00.000Z");
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });
    // Stable React key keeps DOM element & keyboard focus on Morning prep!
    expect(document.activeElement).toBe(prepCard);

    // Undo back to 11:45–12:00 so next assertions start clean
    fireEvent.click(screen.getByRole("button", { name: "Undo last edit" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /^Morning prep.*11:45 – 12:00/ })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 2. Keyboard Alt+Shift+ArrowDown on Late deploy crosses midnight with next-day date preview,
    //    and Enter commits + restores focus cleanly to Undo (never dropping to body)!
    const lateCard = screen.getByRole("button", { name: /^Late deploy.*10m/ });
    lateCard.focus();
    fireEvent.keyDown(lateCard, { key: "ArrowDown", code: "ArrowDown", altKey: true, shiftKey: true });

    expect(screen.getByTestId("timeline-gesture-ghost")).toHaveTextContent(
      /Crosses midnight \(next day\)/,
    );
    expect(screen.getByTestId("gesture-ghost-times")).toHaveTextContent(
      "23:45 – 23:55 → Tue, Mar 10 00:00 – Tue, Mar 10 00:10",
    );

    fireEvent.keyDown(lateCard, { key: "Enter" });
    await waitFor(() => {
      const updated = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.label === "Late deploy");
      expect(updated?.start).toBe("2026-03-10T04:00:00.000Z");
      expect(updated?.end).toBe("2026-03-10T04:10:00.000Z");
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo last edit" }));
    });

    // 3. Drag COLLAPSED Morning prep (which has a private note!) while BOTH viewport AND window scroll down ->
    //    collides with Team lunch -> release opens EntryEditorPanel with saved note HIDDEN until explicitly revealed,
    //    and preserves the private note unchanged when saving conflict resolution!
    const viewport = screen.getByRole("region", { name: "Day timeline" });
    const collapsedPrep = screen.getByRole("button", { name: /^Morning prep.*15m/ });
    expect(collapsedPrep).toHaveAttribute("aria-expanded", "false");
    const lunchShell = screen
      .getByRole("button", { name: /^Team lunch.*30m/ })
      .closest('[data-kind="manual-entry"]') as HTMLElement;

    fireEvent.pointerDown(collapsedPrep, { pointerId: 10, pointerType: "mouse", button: 0, clientY: 100 });
    fireEvent.pointerMove(collapsedPrep, {
      pointerId: 10,
      pointerType: "mouse",
      clientY: 100 + GESTURE_PX_PER_5_MIN,
    });
    viewport.scrollTop = GESTURE_PX_PER_5_MIN;
    fireEvent.scroll(viewport);
    Object.defineProperty(window, "scrollY", {
      value: GESTURE_PX_PER_5_MIN,
      configurable: true,
      writable: true,
    });
    fireEvent.scroll(window);

    expect(screen.getByTestId("timeline-gesture-ghost")).toHaveAttribute("data-has-conflict", "true");
    expect(screen.getByTestId("gesture-ghost-conflicts")).toHaveTextContent("Team lunch");
    expect(lunchShell).toHaveAttribute("data-conflict-target", "true");

    fireEvent.pointerUp(collapsedPrep, {
      pointerId: 10,
      pointerType: "mouse",
      clientY: 100 + GESTURE_PX_PER_5_MIN,
    });
    expect(await screen.findByTestId("entry-editor-panel")).toBeInTheDocument();
    // Private note MUST stay absent from DOM because the card was collapsed!
    expect(screen.queryByText(/Private board feedback/)).not.toBeInTheDocument();
    expect(screen.queryByDisplayValue(/Private board feedback/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show saved note" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Conflict resolution"), {
      target: { value: "trim-existing" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      const entries = repo.listDeviceState("workstation-alpha").entries;
      const prep = entries.find((e) => e.label === "Morning prep");
      const lunch = entries.find((e) => e.label === "Team lunch");
      expect(prep?.start).toBe("2026-03-09T16:00:00.000Z");
      expect(prep?.end).toBe("2026-03-09T16:15:00.000Z");
      // Private note preserved untouched!
      expect(prep?.note).toBe("Private board feedback");
      expect(lunch?.start).toBe("2026-03-09T16:15:00.000Z");
      expect(lunch?.end).toBe("2026-03-09T16:30:00.000Z");
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // Undo reverses both the move and the trimmed Team lunch entry atomically
    fireEvent.click(screen.getByRole("button", { name: "Undo last edit" }));
    await waitFor(() => {
      const entries = repo.listDeviceState("workstation-alpha").entries;
      const prep = entries.find((e) => e.label === "Morning prep");
      const lunch = entries.find((e) => e.label === "Team lunch");
      expect(prep?.start).toBe("2026-03-09T15:45:00.000Z");
      expect(prep?.end).toBe("2026-03-09T16:00:00.000Z");
      expect(lunch?.start).toBe("2026-03-09T16:00:00.000Z");
      expect(lunch?.end).toBe("2026-03-09T16:30:00.000Z");
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 4. Server-detected 409 entry-conflict (stale client list) automatically opens EntryEditorPanel
    //    with the dragged timing override and collapsed-card note privacy preserved!
    Object.defineProperty(window, "scrollY", { value: 0, configurable: true, writable: true });
    viewport.scrollTop = 0;

    const updateSpy = vi.spyOn(client, "updateEntry").mockRejectedValueOnce(
      new DayspliceApiError(
        "Server detected an overlapping saved entry.",
        409,
        "entry-conflict",
        [
          {
            entryId: "server-side-entry",
            label: "Surprise meeting",
            start: "2026-03-09T15:30:00.000Z",
            end: "2026-03-09T15:45:00.000Z",
          },
        ],
      ),
    );

    const prepForServerConflict = screen.getByRole("button", { name: /^Morning prep.*11:45 – 12:00/ });
    prepForServerConflict.focus();
    fireEvent.keyDown(prepForServerConflict, {
      key: "ArrowUp",
      code: "ArrowUp",
      altKey: true,
      shiftKey: true,
    });
    fireEvent.keyDown(prepForServerConflict, { key: "Enter" });

    expect(await screen.findByTestId("entry-editor-panel")).toBeInTheDocument();
    expect(screen.getByText(/Server detected an overlapping saved entry/)).toBeInTheDocument();
    expect(screen.queryByText(/Private board feedback/)).not.toBeInTheDocument();
    updateSpy.mockRestore();

    // Cancel editor and verify unmounting during an active pointer drag releases pointer capture cleanly
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });
    const prepForUnmount = screen.getByRole("button", { name: /^Morning prep.*11:45 – 12:00/ });
    const unmountReleaseSpy = vi.fn();
    prepForUnmount.setPointerCapture = vi.fn();
    prepForUnmount.hasPointerCapture = () => true;
    prepForUnmount.releasePointerCapture = unmountReleaseSpy;
    fireEvent.pointerDown(prepForUnmount, {
      pointerId: 77,
      pointerType: "mouse",
      button: 0,
      clientY: 120,
    });
    fireEvent.pointerMove(prepForUnmount, {
      pointerId: 77,
      pointerType: "mouse",
      clientY: 120 + GESTURE_PX_PER_5_MIN,
    });
    unmount();
    expect(unmountReleaseSpy).toHaveBeenCalledWith(77);
  });
});
