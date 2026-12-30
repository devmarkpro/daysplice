// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../src/client/App.tsx";
import { GESTURE_PX_PER_5_MIN } from "../../src/domain/index.ts";
import { createLiveClientTestHarness } from "../helpers/liveClientHarness.ts";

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

async function setupWeekGestureApp(nowIso = "2026-03-09T18:00:00.000Z") {
  const harness = await createLiveClientTestHarness({ nowIso });
  activeClosers.push(() => harness.close());
  return harness;
}

describe("Weekly cross-date move and midnight resize gestures (#12)", () => {
  it("moves an entry between columns via pointer drag and keyboard, resizes across midnight previewing both affected dates, refreshes both views, and supports undo", async () => {
    const { client, repo } = await setupWeekGestureApp();

    // Seed Roadmap meeting example entry on Monday 09:15–09:30 EDT (15m) + late entry Mon 23:30–23:55 EDT
    const meeting = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Roadmap meeting",
      note: "Private roadmap note",
      start: "2026-03-09T13:15:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
    });
    const lateEntry = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Late batch",
      start: "2026-03-10T03:30:00.000Z", // Mon 23:30 EDT
      end: "2026-03-10T03:55:00.000Z", // Mon 23:55 EDT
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

    const meetingBlock = await screen.findByRole("button", {
      name: /Mon, Mar 9 09:15 – 09:30, Roadmap meeting/,
    });

    // 1. Pointer drag Mon -> Tue (+120px X fallback) previews both affected dates and preserves exact 15m duration!
    const setCaptureSpy = vi.fn();
    const releaseCaptureSpy = vi.fn();
    meetingBlock.setPointerCapture = setCaptureSpy;
    meetingBlock.hasPointerCapture = () => true;
    meetingBlock.releasePointerCapture = releaseCaptureSpy;

    fireEvent.pointerDown(meetingBlock, {
      pointerId: 1,
      pointerType: "mouse",
      button: 0,
      clientX: 100,
      clientY: 200,
    });
    fireEvent.pointerMove(meetingBlock, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 220, // +1 column -> Tuesday!
      clientY: 200,
    });

    const ghost = screen.getByTestId("week-gesture-ghost");
    expect(ghost).toHaveAttribute("data-gesture-kind", "move");
    expect(screen.getByTestId("week-gesture-duration")).toHaveTextContent("15m");
    expect(screen.getByTestId("week-gesture-affected-dates")).toHaveTextContent(/Mon, Mar 9: cleared/);
    expect(screen.getByTestId("week-gesture-affected-dates")).toHaveTextContent(
      /Tue, Mar 10: 09:15 – 09:30 \(15m\)/,
    );
    expect(screen.getByTestId("week-col-header-2026-03-10")).toHaveAttribute(
      "data-drop-target",
      "true",
    );

    fireEvent.pointerUp(meetingBlock, {
      pointerId: 1,
      pointerType: "mouse",
      clientX: 220,
      clientY: 200,
    });
    expect(releaseCaptureSpy).toHaveBeenCalledWith(1);

    // Exactly ONE entry exists in repo (zero duplicates!), now on Tuesday 09:15–09:30!
    await waitFor(() => {
      const entries = repo.listDeviceState("workstation-alpha").entries;
      const moved = entries.filter((e) => e.label === "Roadmap meeting");
      expect(moved).toHaveLength(1);
      expect(moved[0]?.id).toBe(meeting.entry?.id);
      expect(moved[0]?.start).toBe("2026-03-10T13:15:00.000Z");
      expect(moved[0]?.end).toBe("2026-03-10T13:30:00.000Z");
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 2. Resize Late batch bottom edge across midnight (+35m -> +84px) -> previews BOTH Mon & Tue slices!
    const lateBlock = screen.getByRole("button", { name: /Mon, Mar 9 23:30 – 23:55, Late batch/ });
    const bottomHandle = (lateBlock.parentElement as HTMLElement).querySelector(
      '[data-gesture-handle="resize-end"]',
    ) as HTMLElement;
    expect(bottomHandle).not.toBeNull();

    fireEvent.pointerDown(bottomHandle, {
      pointerId: 2,
      pointerType: "mouse",
      button: 0,
      clientX: 100,
      clientY: 300,
    });
    fireEvent.pointerMove(bottomHandle, {
      pointerId: 2,
      pointerType: "mouse",
      clientX: 100,
      clientY: 300 + GESTURE_PX_PER_5_MIN * 7, // +35m => 00:30 Tue!
    });

    expect(screen.getByTestId("week-gesture-duration")).toHaveTextContent("1h");
    expect(screen.getByTestId("week-gesture-affected-dates")).toHaveTextContent(
      /Mon, Mar 9: 23:30 – 24:00 \(30m\)/,
    );
    expect(screen.getByTestId("week-gesture-affected-dates")).toHaveTextContent(
      /Tue, Mar 10: 00:00 – 00:30 \(30m\)/,
    );

    fireEvent.pointerUp(bottomHandle, {
      pointerId: 2,
      pointerType: "mouse",
      clientX: 100,
      clientY: 300 + GESTURE_PX_PER_5_MIN * 7,
    });

    await waitFor(() => {
      const updated = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.id === lateEntry.entry?.id);
      expect(updated?.end).toBe("2026-03-10T04:30:00.000Z");
      expect(
        screen.getByRole("button", { name: /Tue, Mar 10 00:00 – 00:30, Late batch.*continues from previous day/ }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 3. Switch to Day view on Tuesday -> sees BOTH moved Roadmap meeting AND continued Late batch (exact refresh!)
    fireEvent.click(screen.getByTestId("week-col-header-2026-03-10"));
    fireEvent.click(screen.getByRole("button", { name: "Day" }));
    expect(await screen.findByRole("button", { name: /^Roadmap meeting.*09:15 – 09:30/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Late batch.*Continues from previous day.*00:00 – 00:30/ })).toBeInTheDocument();

    // 4. Undo reverses the midnight resize atomically!
    fireEvent.click(screen.getByRole("button", { name: "Undo last edit" }));
    await waitFor(() => {
      const restored = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.id === lateEntry.entry?.id);
      expect(restored?.end).toBe("2026-03-10T03:55:00.000Z");
    });
  });

  it("explains nonexistent spring-forward and ambiguous fall-back DST times on keyboard cross-date moves and hands off to exact editor fields", async () => {
    const { client, repo } = await setupWeekGestureApp("2026-03-07T15:00:00.000Z");

    // Seed Sat 2026-03-07 02:15-02:45 EST (nonexistent on Sun 2026-03-08!)
    // and Sat 2026-10-31 01:15-01:45 EDT (ambiguous on Sun 2026-11-01!)
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Spring night job",
      note: "Hidden spring note",
      start: "2026-03-07T07:15:00.000Z",
      end: "2026-03-07T07:45:00.000Z",
    });
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Autumn night job",
      start: "2026-10-31T05:15:00.000Z",
      end: "2026-10-31T05:45:00.000Z",
    });

    render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-07"
        initialDeviceId="workstation-alpha"
        initialRangeView="week"
      />,
    );

    // 1. Move Sat 02:15 -> Sun 2026-03-08 via Alt+ArrowRight -> explains nonexistent spring-forward DST time!
    const springBlock = await screen.findByRole("button", {
      name: /Sat, Mar 7 02:15 – 02:45, Spring night job/,
    });
    springBlock.focus();
    fireEvent.keyDown(springBlock, { key: "ArrowRight", code: "ArrowRight", altKey: true });

    expect(screen.getByTestId("week-gesture-ghost")).toHaveAttribute(
      "data-dst-status",
      "nonexistent",
    );
    expect(screen.getByTestId("week-gesture-dst-warning")).toHaveTextContent(/does not exist/i);

    // Pressing Enter hands off into EntryEditorPanel showing the inline spring-forward gap error and keeping private note hidden!
    fireEvent.keyDown(springBlock, { key: "Enter" });
    expect(await screen.findByTestId("entry-editor-panel")).toBeInTheDocument();
    expect(screen.getByLabelText("Start date")).toHaveValue("2026-03-08");
    expect(screen.getByLabelText("Start time")).toHaveValue("02:15");
    expect(screen.getByTestId("editor-validation-error")).toHaveTextContent(/does not exist|spring-forward|daylight-saving/i);
    expect(screen.queryByText(/Hidden spring note/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

    // 2. Navigate to fall-back week (2026-10-31) -> move Sat 01:15 -> Sun 2026-11-01 via inspector "Next day (+1d)" button
    fireEvent.change(screen.getByLabelText("Select date"), { target: { value: "2026-10-31" } });
    const autumnBlock = await screen.findByRole("button", {
      name: /Sat, Oct 31 01:15 – 01:45, Autumn night job/,
    });
    fireEvent.click(autumnBlock);
    fireEvent.click(screen.getByRole("button", { name: "Move Autumn night job one day later" }));

    expect(screen.getByTestId("week-gesture-ghost")).toHaveAttribute(
      "data-dst-status",
      "ambiguous",
    );
    expect(screen.getByTestId("week-gesture-dst-warning")).toHaveTextContent(/occurs twice/i);

    // Clicking "Choose DST occurrence" opens EntryEditorPanel with DST notice where user selects "later" and saves!
    fireEvent.click(screen.getByRole("button", { name: "Choose DST occurrence" }));
    expect(await screen.findByTestId("entry-editor-panel")).toBeInTheDocument();
    expect(screen.getByTestId("editor-dst-notice")).toHaveTextContent(/repeated daylight-saving/i);
    fireEvent.change(screen.getByLabelText(/Start DST occurrence/), { target: { value: "later" } });
    fireEvent.change(screen.getByLabelText(/End DST occurrence/), { target: { value: "later" } });
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));

    await waitFor(() => {
      const updated = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.label === "Autumn night job");
      // 01:15 EST (later) = 06:15Z, exact 30m elapsed -> 06:45Z!
      expect(updated?.start).toBe("2026-11-01T06:15:00.000Z");
      expect(updated?.end).toBe("2026-11-01T06:45:00.000Z");
    });
  });

  it("handles inter-column gap hit-testing, overnight moves from second half & captured continuations, cross-week 409 conflict handoff, focus restoration, and scoped click suppression", async () => {
    const { client, repo } = await setupWeekGestureApp();

    // Seed an entry on previous Sunday (2026-03-08 09:15-09:30 EDT) to trigger a cross-week server 409!
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Sunday blocker",
      start: "2026-03-08T13:15:00.000Z",
      end: "2026-03-08T13:30:00.000Z",
    });
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Monday slot",
      start: "2026-03-09T13:15:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
    });
    // Overnight manual entry Thu 23:30 -> Fri 00:30 EDT (leaves Tue 23:55-Wed 00:10 captured span untouched!)
    repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Overnight sync",
      start: "2026-03-13T03:30:00.000Z",
      end: "2026-03-13T04:30:00.000Z",
    });

    const { unmount } = render(
      <App
        client={client}
        initialMode="live"
        initialDate="2026-03-09"
        initialDeviceId="workstation-alpha"
        initialRangeView="week"
      />,
    );

    const mondaySlot = await screen.findByRole("button", {
      name: /Mon, Mar 9 09:15 – 09:30, Monday slot/,
    });

    // 1. Mock real 160px-wide column headers with 8px gaps: dragging into the 8px gap between Mon (0..160) & Tue (168..328)
    //    MUST snap cleanly to Mon or Tue, NEVER jumping to Wednesday via the 120px fallback!
    const headers = Array.from(document.querySelectorAll<HTMLElement>("[data-week-col-date]"));
    headers.forEach((header, idx) => {
      const left = idx * 168;
      header.getBoundingClientRect = () =>
        ({
          left,
          right: left + 160,
          top: 0,
          bottom: 52,
          width: 160,
          height: 52,
          x: left,
          y: 0,
          toJSON: () => ({}),
        }) as DOMRect;
    });

    fireEvent.pointerDown(mondaySlot, { pointerId: 20, pointerType: "mouse", button: 0, clientX: 80, clientY: 150 });
    // Second pointer ignored mid-drag
    fireEvent.pointerDown(mondaySlot, { pointerId: 21, pointerType: "touch", button: 0, clientX: 200, clientY: 150 });
    // Move to clientX = 166 (inside the 8px gap 160..168, past midpoint 164 -> Tuesday, NOT Wednesday!)
    fireEvent.pointerMove(mondaySlot, { pointerId: 20, pointerType: "mouse", clientX: 166, clientY: 150 });
    expect(screen.getByTestId("week-gesture-affected-dates")).toHaveTextContent(/Tue, Mar 10:/);
    expect(screen.getByTestId("week-gesture-affected-dates")).not.toHaveTextContent(/Wed, Mar 11:/);

    // Escape cancels cleanly, and after the macrotask tick a normal click STILL selects Monday slot (no stale suppression!)
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("week-gesture-ghost")).not.toBeInTheDocument();
    await new Promise((resolve) => window.setTimeout(resolve, 10));
    fireEvent.click(mondaySlot);
    expect(screen.getByTestId("week-selection-inspector")).toHaveTextContent("Monday slot");

    // 2. Cross-week server 409 conflict: move Monday slot -1d onto Sun 2026-03-08 (collides with Sunday blocker not in this week's client list!)
    //    -> EntryEditorPanel MUST stay open and visible in current scope with conflict details!
    mondaySlot.focus();
    fireEvent.keyDown(mondaySlot, { key: "ArrowLeft", code: "ArrowLeft", altKey: true });
    fireEvent.keyDown(mondaySlot, { key: "Enter" });
    expect(await screen.findByTestId("entry-editor-panel")).toBeInTheDocument();
    expect(screen.getByTestId("edit-error-banner")).toHaveTextContent(/Sunday blocker/);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Cancel" })).toBeEnabled();
    });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => {
      expect(screen.queryByTestId("entry-editor-panel")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 3. Overnight entry dragged from its SECOND day half (Fri 00:00-00:30):
    //    - Top seam handle on Friday is suppressed; bottom handle on Thursday is suppressed!
    //    - Ghost preview formats cleanly as "Thu, Mar 12 23:30 – Fri, Mar 13 00:30 → Fri, Mar 13 23:30 – Sat, Mar 14 00:30" (no double prefix!)
    const thuOvernight = screen.getByRole("button", { name: /Thu, Mar 12 23:30 – 24:00, Overnight sync/ });
    const friOvernight = screen.getByRole("button", { name: /Fri, Mar 13 00:00 – 00:30, Overnight sync/ });
    expect(thuOvernight.parentElement?.querySelector('[data-gesture-handle="resize-end"]')).toBeNull();
    expect(friOvernight.parentElement?.querySelector('[data-gesture-handle="resize-start"]')).toBeNull();

    friOvernight.focus();
    fireEvent.keyDown(friOvernight, { key: "ArrowRight", code: "ArrowRight", altKey: true });
    expect(screen.getByTestId("week-gesture-times")).toHaveTextContent(
      "Thu, Mar 12 23:30 – Fri, Mar 13 00:30 → Fri, Mar 13 23:30 – Sat, Mar 14 00:30",
    );
    // Committing cross-date keyboard move restores keyboard focus to Undo!
    fireEvent.keyDown(friOvernight, { key: "Enter" });
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Undo last edit" }));
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 4. Overnight captured-active continuation (Tue 23:55 – Wed 00:10 Code Studio, 15m):
    //    Moving +1d moves ALL 15m intact as one linked correction (not just a clipped 5m/10m half)!
    const tueCaptured = screen.getByRole("button", {
      name: /Tue, Mar 10 23:55 – 24:00, Code Studio.*continues into next day/,
    });
    tueCaptured.focus();
    fireEvent.keyDown(tueCaptured, { key: "ArrowRight", code: "ArrowRight", altKey: true });
    expect(screen.getByTestId("week-gesture-duration")).toHaveTextContent("15m");
    fireEvent.keyDown(tueCaptured, { key: "Enter" });
    await waitFor(() => {
      const correction = repo
        .listDeviceState("workstation-alpha")
        .entries.find((e) => e.kind === "correction" && e.label === "Code Studio");
      expect(correction?.start).toBe("2026-03-12T03:55:00.000Z"); // Wed 23:55 EDT
      expect(correction?.end).toBe("2026-03-12T04:10:00.000Z"); // Thu 00:10 EDT (full 15m!)
      expect(screen.getByRole("button", { name: "New entry" })).toBeEnabled();
    });

    // 5. Unmount during active pointer drag releases pointer capture cleanly
    const monAgain = screen.getByRole("button", { name: /Mon, Mar 9 09:15 – 09:30, Monday slot/ });
    const releaseOnUnmount = vi.fn();
    monAgain.setPointerCapture = vi.fn();
    monAgain.hasPointerCapture = () => true;
    monAgain.releasePointerCapture = releaseOnUnmount;
    fireEvent.pointerDown(monAgain, { pointerId: 88, pointerType: "mouse", button: 0, clientX: 80, clientY: 150 });
    fireEvent.pointerMove(monAgain, { pointerId: 88, pointerType: "mouse", clientX: 250, clientY: 150 });
    unmount();
    expect(releaseOnUnmount).toHaveBeenCalledWith(88);
  });
});
