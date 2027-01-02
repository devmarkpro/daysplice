// @vitest-environment jsdom
import { useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DayMap } from "../../src/client/day-review/DayMap.tsx";
import { getTimelineRowKey, type DaySelection } from "../../src/client/day-review/daySelection.ts";
import styles from "../../src/client/day-review/DayReview.module.css";
import type { EditedTimelineSpanV1 } from "../../src/contracts/index.ts";
import { EMPTY_ORGANIZATION_FILTER } from "../../src/domain/index.ts";

const STRIP_WIDTH = 400;

function active(from: string, to: string, app: string): EditedTimelineSpanV1 {
  const start = `2026-03-09T${from}:00Z`;
  const end = `2026-03-09T${to}:00Z`;
  return { kind: "active", app, sources: [], start, end, durationMs: Date.parse(end) - Date.parse(start),
    continuesBefore: false, continuesAfter: false };
}
const spans = [
  active("09:00", "10:00", "Calendar"),
  active("10:00", "11:00", "Team Chat"),
  active("11:00", "12:00", "Code Studio"),
  active("12:00", "13:00", "Terminal"),
];
const keysOf = (...indexes: number[]) => indexes.map((index) => getTimelineRowKey(spans[index] as EditedTimelineSpanV1));

function panelWithRows(count: number) {
  const panel = { current: document.createElement("div") };
  for (let index = 0; index < count; index += 1) {
    const row = document.createElement("div");
    row.className = styles.timelineRow ?? "timelineRow";
    row.dataset["spanIndex"] = String(index);
    panel.current.append(row);
  }
  return panel;
}

let selected: DaySelection = new Set();
let onJump = vi.fn();

function Harness({ selectable = true }: { readonly selectable?: boolean }) {
  const [keys, setKeys] = useState<DaySelection>(new Set());
  selected = keys;
  return (
    <>
      <DayMap colorBy="tool" categories={[]} panel={panelWithRows(spans.length)} zone="UTC" filter={EMPTY_ORGANIZATION_FILTER}
        spans={spans} onJump={onJump} selection={selectable ? { keys, onChange: setKeys } : undefined} />
      {/* Stands in for the batch bar's Clear, which changes the selection from outside the strip. */}
      <button type="button" onClick={() => setKeys(new Set())}>Clear from the bar</button>
    </>
  );
}

/** Renders the strip with a known width, and returns the client x at the middle of each interval. */
function renderStrip(selectable = true) {
  render(<Harness selectable={selectable} />);
  const strip = screen.getByTestId("day-strip");
  const svg = strip.querySelector("svg");
  if (!svg) throw new Error("No strip drawing");
  svg.getBoundingClientRect = () => ({ left: 0, width: STRIP_WIDTH, top: 0, height: 24, right: STRIP_WIDTH, bottom: 24, x: 0, y: 0,
    toJSON: () => ({}) });
  const middles = [...strip.querySelectorAll('rect[data-kind="active"]')].map((mark) =>
    ((Number(mark.getAttribute("x")) + Number(mark.getAttribute("width")) / 2) / 1000) * STRIP_WIDTH);
  const surface = screen.getByTestId("strip-surface");
  // jsdom tracks no active pointers, so it can't capture one.
  surface.setPointerCapture = vi.fn();
  return { strip, surface, middles, slider: screen.getByRole("slider", { name: "Jump to time" }) };
}
const status = (strip: HTMLElement) => strip.querySelector('[role="status"]')?.textContent;

beforeEach(() => {
  Element.prototype.scrollIntoView = () => undefined;
  selected = new Set();
  onJump = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("selects the intervals a drag crosses without jumping, and says so (#156)", () => {
  const { strip, surface, middles } = renderStrip();
  const [from = 0, , to = 0] = middles;
  fireEvent.pointerDown(surface, { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: from, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: from + 10, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: to, clientY: 10 });
  expect(screen.getByTestId("strip-readout").textContent).toBe("09:00 – 12:003 intervals · 3h activeRelease to select");
  fireEvent.pointerUp(surface, { pointerId: 1, pointerType: "mouse", clientX: to, clientY: 10 });
  fireEvent.click(surface, { clientX: to });

  expect([...selected]).toEqual(keysOf(0, 1, 2));
  expect(onJump).not.toHaveBeenCalled();
  expect(strip.querySelectorAll('[data-testid="selected-range"]')).toHaveLength(1);
  expect(status(strip)).toBe("3 intervals selected, 09:00 to 12:00, 3h active");
});

it("jumps on a small press and cancels a drag on Escape (#156)", () => {
  const { surface, middles } = renderStrip();
  const [first = 0, second = 0] = middles;
  // A mouse that moves less than the drag threshold still clicks.
  fireEvent.pointerDown(surface, { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: first, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 1, pointerType: "mouse", buttons: 1, clientX: first + 2, clientY: 10 });
  fireEvent.pointerUp(surface, { pointerId: 1, pointerType: "mouse", clientX: first + 2, clientY: 10 });
  fireEvent.click(surface, { clientX: first + 2 });
  expect(onJump).toHaveBeenCalledTimes(1);

  fireEvent.pointerDown(surface, { pointerId: 2, pointerType: "mouse", button: 0, buttons: 1, clientX: first, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 2, pointerType: "mouse", buttons: 1, clientX: second, clientY: 10 });
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.pointerUp(surface, { pointerId: 2, pointerType: "mouse", clientX: second, clientY: 10 });
  fireEvent.click(surface, { clientX: second });
  expect(selected.size).toBe(0);
  expect(onJump).toHaveBeenCalledTimes(1);
});

it("leaves a vertical touch swipe to the page and selects on a sideways one (#156)", () => {
  const { surface, middles } = renderStrip();
  const [from = 0, to = 0] = middles;
  fireEvent.pointerDown(surface, { pointerId: 3, pointerType: "touch", button: 0, clientX: from, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 3, pointerType: "touch", clientX: from + 12, clientY: 40 });
  fireEvent.pointerCancel(surface, { pointerId: 3, pointerType: "touch" });
  expect(selected.size).toBe(0);

  fireEvent.pointerDown(surface, { pointerId: 4, pointerType: "touch", button: 0, clientX: from, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 4, pointerType: "touch", clientX: to, clientY: 14 });
  fireEvent.pointerUp(surface, { pointerId: 4, pointerType: "touch", clientX: to, clientY: 14 });
  fireEvent.click(surface, { clientX: to });
  expect([...selected]).toEqual(keysOf(0, 1));
  expect(onJump).not.toHaveBeenCalled();
});

it("extends from the landed interval with Shift-click (#156)", () => {
  const { surface, middles } = renderStrip();
  const [first = 0, , third = 0] = middles;
  fireEvent.click(surface, { clientX: first });
  expect(onJump).toHaveBeenCalledTimes(1);
  fireEvent.click(surface, { clientX: third, shiftKey: true });
  expect([...selected]).toEqual(keysOf(0, 1, 2));
  expect(onJump).toHaveBeenCalledTimes(1);
});

it("extends a Shift-click to the interval the readout names when the pointer sits between pixels (#161)", () => {
  const { strip, surface, middles } = renderStrip();
  const svg = strip.querySelector("svg");
  if (!svg) throw new Error("No strip drawing");
  // At 401 px wide, the boundary at 11:00 sits at x = 200.5.
  svg.getBoundingClientRect = () => ({ left: 0, width: 401, top: 0, height: 24, right: 401, bottom: 24, x: 0, y: 0,
    toJSON: () => ({}) });
  fireEvent.click(surface, { clientX: middles[0] ?? 0 });
  fireEvent.pointerMove(surface, { pointerId: 1, pointerType: "mouse", clientX: 200.7, clientY: 10 });
  expect(screen.getByTestId("strip-readout").textContent).toContain("Code Studio");
  fireEvent.pointerDown(surface, { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 200.7, clientY: 10, shiftKey: true });
  fireEvent.pointerUp(surface, { pointerId: 1, pointerType: "mouse", clientX: 200.7, clientY: 10, shiftKey: true });
  // Chromium reports the click itself at a whole pixel, on the Team Chat side of the boundary.
  fireEvent.click(surface, { clientX: 200, shiftKey: true });
  expect([...selected]).toEqual(keysOf(0, 1, 2));
});

it("extends with Shift and the arrow keys, announces after a pause and clears on the second Escape (#156)", () => {
  vi.useFakeTimers();
  const { strip, slider } = renderStrip();
  slider.focus();
  fireEvent.change(slider, { target: { value: "0" } });
  fireEvent.keyDown(slider, { key: "ArrowRight", shiftKey: true });
  fireEvent.keyDown(slider, { key: "ArrowRight", shiftKey: true });
  expect([...selected]).toEqual(keysOf(0, 1, 2));
  expect(slider.getAttribute("aria-valuetext")).toBe("Code Studio, 11:00 to 12:00, 1h, Unassigned, in the selection");
  expect(status(strip)).toBe("");
  act(() => { vi.advanceTimersByTime(1000); });
  expect(status(strip)).toBe("3 intervals selected, 09:00 to 12:00, 3h active");
  // Shift with Left shrinks from the same anchor.
  fireEvent.keyDown(slider, { key: "ArrowLeft", shiftKey: true });
  expect([...selected]).toEqual(keysOf(0, 1));

  fireEvent.keyDown(slider, { key: "Escape" });
  expect(screen.queryByTestId("strip-readout")).toBeNull();
  expect(selected.size).toBe(2);
  fireEvent.keyDown(slider, { key: "Escape" });
  expect(selected.size).toBe(0);
  expect(status(strip)).toBe("Selection cleared");
});

it("keeps plain jumps where the strip can't select (#156)", () => {
  const { surface, middles, slider } = renderStrip(false);
  const [from = 0, , to = 0] = middles;
  fireEvent.pointerDown(surface, { pointerId: 5, pointerType: "mouse", button: 0, buttons: 1, clientX: from, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 5, pointerType: "mouse", buttons: 1, clientX: to, clientY: 10 });
  expect(screen.getByTestId("strip-readout").textContent).toContain("Click to jump");
  expect(screen.getByTestId("strip-readout").textContent).not.toContain("drag");
  fireEvent.click(surface, { clientX: to, shiftKey: true });
  expect(onJump).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(slider, { key: "ArrowRight", shiftKey: true });
  expect(screen.getByTestId("day-strip").querySelectorAll('[data-testid="selected-range"]')).toHaveLength(0);
});

it("keeps one finger as the owner of a drag (#156)", () => {
  const { surface, middles } = renderStrip();
  const [first = 0, second = 0, third = 0] = middles;
  fireEvent.pointerDown(surface, { pointerId: 10, pointerType: "touch", button: 0, clientX: first, clientY: 10 });
  fireEvent.pointerMove(surface, { pointerId: 10, pointerType: "touch", clientX: second, clientY: 10 });
  // A second finger touches and lifts without moving.
  fireEvent.pointerDown(surface, { pointerId: 11, pointerType: "touch", button: 0, clientX: third, clientY: 10 });
  fireEvent.pointerUp(surface, { pointerId: 11, pointerType: "touch", clientX: third, clientY: 10 });
  fireEvent.click(surface, { clientX: third });
  expect(onJump).not.toHaveBeenCalled();
  expect(screen.getByTestId("strip-readout").textContent).toContain("Release to select");

  fireEvent.pointerMove(surface, { pointerId: 10, pointerType: "touch", clientX: third, clientY: 10 });
  fireEvent.pointerUp(surface, { pointerId: 10, pointerType: "touch", clientX: third, clientY: 10 });
  expect([...selected]).toEqual(keysOf(0, 1, 2));
  expect(screen.queryByText("Release to select")).toBeNull();
});

it("drops a pending announcement when the selection changes elsewhere (#156)", () => {
  vi.useFakeTimers();
  const { strip, slider } = renderStrip();
  slider.focus();
  fireEvent.keyDown(slider, { key: "ArrowRight", shiftKey: true });
  expect(selected.size).toBe(2);
  fireEvent.click(screen.getByRole("button", { name: "Clear from the bar" }));
  act(() => { vi.advanceTimersByTime(1000); });
  expect(selected.size).toBe(0);
  expect(status(strip)).toBe("");
});
