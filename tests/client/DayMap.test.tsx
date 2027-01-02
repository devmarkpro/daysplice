// @vitest-environment jsdom
import { createRef, useRef, useState } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DayMap } from "../../src/client/day-review/DayMap.tsx";
import type { EditedTimelineSpanV1 } from "../../src/contracts/index.ts";
import styles from "../../src/client/day-review/DayReview.module.css";
import { EMPTY_ORGANIZATION_FILTER, getTimelineSpanSelectionKey } from "../../src/domain/index.ts";

afterEach(cleanup);

const base = { sourceEventIds: ["example"], continuesBefore: false, continuesAfter: false };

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

it("visibly distinguishes both occurrences of a repeated hour on the strip", () => {
  render(<DayMap colorBy="tool" categories={[]} panel={createRef()} zone="America/New_York" filter={EMPTY_ORGANIZATION_FILTER} spans={[
    { ...base, kind: "idle", start: "2026-11-01T05:00:00Z", end: "2026-11-01T07:00:00Z", durationMs: 7_200_000 },
  ]} />);
  const ticks = [...screen.getByTestId("day-strip").querySelectorAll("[data-tick]")].map((tick) => tick.textContent);
  expect(ticks).toContain("01:00(earlier)");
  expect(ticks).toContain("01:00(later)");
});

it("sizes each strip column to its real length and steps by label on a clock-change day (#137, #145)", () => {
  Element.prototype.scrollIntoView = () => undefined;
  const onJump = vi.fn();
  // Amsterdam repeats 02:00-03:00 on October 25, 2026, so the 00:00-03:00 column holds four real hours.
  const spans = [
    { ...base, kind: "idle", start: "2026-10-24T22:00:00Z", end: "2026-10-25T02:00:00Z", durationMs: 14_400_000 },
    { ...base, kind: "idle", start: "2026-10-25T02:00:00Z", end: "2026-10-25T22:00:00Z", durationMs: 72_000_000 },
  ] as const;
  render(<DayMap colorBy="tool" categories={[]} panel={panelWithRows(2)} zone="Europe/Amsterdam" filter={EMPTY_ORGANIZATION_FILTER}
    spans={spans} onJump={onJump} />);

  const strip = screen.getByTestId("day-strip");
  const columns = [...strip.style.gridTemplateColumns.matchAll(/([\d.]+)fr/g)].map((match) => Number(match[1]));
  expect(columns).toHaveLength(8);
  expect(columns[0]).toBeCloseTo((4 / 25) * 8, 10);
  expect(columns[1]).toBeCloseTo((3 / 25) * 8, 10);

  // Page Down moves to the first interval after the 03:00 label, which is the second span, and Enter jumps there.
  const slider = screen.getByRole("slider", { name: "Jump to time" });
  expect(slider.getAttribute("aria-valuetext")).toBe("Idle, 00:00 to 03:00, 4h");
  fireEvent.keyDown(slider, { key: "PageDown" });
  expect(slider.getAttribute("aria-valuetext")).toBe("Idle, 03:00 to 23:00, 20h");
  fireEvent.keyDown(slider, { key: "Enter" });
  expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ selectionKey: getTimelineSpanSelectionKey(spans[1]) }));
});

it("reads out the target under the pointer, jumps on click and hides the readout when the pointer leaves (#145)", () => {
  Element.prototype.scrollIntoView = () => undefined;
  const onJump = vi.fn();
  const spans: EditedTimelineSpanV1[] = [
    { kind: "active", app: "Code Studio", sources: [], start: "2026-03-09T09:00:00Z", end: "2026-03-09T10:00:00Z",
      durationMs: 3_600_000, continuesBefore: false, continuesAfter: false, categoryId: "cat-development" },
    { ...base, sourceEventIds: [...base.sourceEventIds], kind: "unknown", reason: "missing-window-data", sources: [],
      start: "2026-03-09T10:00:00Z", end: "2026-03-09T11:00:00Z", durationMs: 3_600_000 },
  ];
  render(<DayMap colorBy="tool" panel={panelWithRows(2)} zone="UTC" filter={EMPTY_ORGANIZATION_FILTER} spans={spans}
    onJump={onJump} categories={[{ id: "cat-development", name: "Development", color: "teal", scope: "global",
      projectId: null, archivedAt: null, createdAt: "2026-03-09T00:00:00Z", updatedAt: "2026-03-09T00:00:00Z" }]} />);
  const strip = screen.getByTestId("day-strip");
  const svg = strip.querySelector("svg");
  if (!svg) throw new Error("No strip drawing");
  svg.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 24, right: 200, bottom: 24, x: 0, y: 0, toJSON: () => ({}) });
  const surface = screen.getByTestId("strip-surface");

  // Unknown time keeps its hatch instead of a solid mark.
  expect(strip.querySelector('rect[data-kind="unknown"]')?.getAttribute("fill")).toMatch(/^url\(#strip-hatch-/);

  fireEvent.pointerMove(surface, { clientX: 50, pointerType: "mouse" });
  const readout = screen.getByTestId("strip-readout");
  expect(readout.textContent).toBe("Code StudioDevelopment09:00 – 10:00 · 1hClick to jump");
  expect(readout.getAttribute("aria-hidden")).toBe("true");
  // The pointer surface has the input as its accessible equivalent, so screen readers skip it.
  expect(surface.getAttribute("aria-hidden")).toBe("true");
  expect(screen.getByTestId("pointed-time-mark")).toBeTruthy();

  fireEvent.click(surface, { clientX: 50 });
  expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ selectionKey: getTimelineSpanSelectionKey(spans[0] as EditedTimelineSpanV1) }));

  fireEvent.pointerMove(surface, { clientX: 150, pointerType: "mouse" });
  expect(screen.getByTestId("strip-readout").textContent).toContain("Unknown");
  fireEvent.keyDown(window, { key: "Escape" });
  expect(screen.queryByTestId("strip-readout")).toBeNull();
  fireEvent.pointerLeave(surface, { pointerType: "mouse" });
  expect(screen.queryByTestId("pointed-time-mark")).toBeNull();
});

it("gives touch screen readers a jump button that follows the slider (#145)", () => {
  Element.prototype.scrollIntoView = () => undefined;
  const onJump = vi.fn();
  const spans = [
    { ...base, kind: "idle", start: "2026-03-09T09:00:00Z", end: "2026-03-09T10:00:00Z", durationMs: 3_600_000 },
    { ...base, kind: "idle", start: "2026-03-09T10:00:00Z", end: "2026-03-09T11:00:00Z", durationMs: 3_600_000 },
  ] as const;
  render(<DayMap colorBy="tool" categories={[]} panel={panelWithRows(2)} zone="UTC" filter={EMPTY_ORGANIZATION_FILTER}
    spans={spans} onJump={onJump} />);
  const slider = screen.getByRole("slider", { name: "Jump to time" });
  fireEvent.change(slider, { target: { value: "1" } });
  const button = screen.getByRole("button", { name: "Jump to the chosen time" });
  expect(button.tabIndex).toBe(-1);
  fireEvent.click(button);
  expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ selectionKey: getTimelineSpanSelectionKey(spans[1]) }));
});

it("keeps solid idle and hatched unknown marks inside one Sessions separator (#145)", () => {
  const spans: EditedTimelineSpanV1[] = [
    { kind: "active", app: "Code Studio", sources: [], start: "2026-03-09T09:00:00Z", end: "2026-03-09T10:00:00Z",
      durationMs: 3_600_000, continuesBefore: false, continuesAfter: false },
    { ...base, sourceEventIds: [...base.sourceEventIds], kind: "idle", start: "2026-03-09T10:00:00Z", end: "2026-03-09T10:10:00Z", durationMs: 600_000 },
    { ...base, sourceEventIds: [...base.sourceEventIds], kind: "unknown", reason: "missing-window-data", sources: [],
      start: "2026-03-09T10:10:00Z", end: "2026-03-09T10:20:00Z", durationMs: 600_000 },
    { kind: "active", app: "Notebook", sources: [], start: "2026-03-09T10:20:00Z", end: "2026-03-09T11:00:00Z",
      durationMs: 2_400_000, continuesBefore: false, continuesAfter: false },
  ];
  render(<DayMap grouped colorBy="tool" categories={[]} panel={panelWithRows(4)} zone="UTC" filter={EMPTY_ORGANIZATION_FILTER} spans={spans} />);
  const strip = screen.getByTestId("day-strip");
  expect(strip.querySelector('rect[data-kind="idle"]')?.getAttribute("fill")).toBe("var(--ds-edge-strong)");
  expect(strip.querySelector('rect[data-kind="unknown"]')?.getAttribute("fill")).toMatch(/^url\(#strip-hatch-/);
  // One keyboard stop for the separator, between the two sessions.
  const slider = screen.getByRole("slider", { name: "Jump to time" });
  expect(slider.getAttribute("max")).toBe("2");
  fireEvent.change(slider, { target: { value: "1" } });
  expect(slider.getAttribute("aria-valuetext")).toBe("Idle 10m · Unknown 10m, 10:00 to 10:20, 20m");
});

it("lets a mouse take over from a tap's confirmation without the tap's timer clearing it (#145)", () => {
  vi.useFakeTimers();
  try {
    Element.prototype.scrollIntoView = () => undefined;
    const spans = [
      { ...base, kind: "idle", start: "2026-03-09T09:00:00Z", end: "2026-03-09T10:00:00Z", durationMs: 3_600_000 },
      { ...base, kind: "idle", start: "2026-03-09T10:00:00Z", end: "2026-03-09T11:00:00Z", durationMs: 3_600_000 },
    ] as const;
    render(<DayMap colorBy="tool" categories={[]} panel={panelWithRows(2)} zone="UTC" filter={EMPTY_ORGANIZATION_FILTER} spans={spans} />);
    const strip = screen.getByTestId("day-strip");
    const svg = strip.querySelector("svg");
    if (!svg) throw new Error("No strip drawing");
    svg.getBoundingClientRect = () => ({ left: 0, width: 200, top: 0, height: 24, right: 200, bottom: 24, x: 0, y: 0, toJSON: () => ({}) });
    const surface = screen.getByTestId("strip-surface");

    fireEvent.pointerDown(surface, { clientX: 50, pointerType: "touch" });
    fireEvent.click(surface, { clientX: 50 });
    expect(screen.getByTestId("strip-readout").dataset["input"]).toBe("touch");
    fireEvent.pointerMove(surface, { clientX: 150, pointerType: "mouse" });
    act(() => { vi.advanceTimersByTime(3000); });
    expect(screen.getByTestId("strip-readout").dataset["input"]).toBe("pointer");
    expect(screen.getByTestId("strip-readout").textContent).toContain("10:00 – 11:00");
  } finally {
    vi.useRealTimers();
  }
});

it("selects before it looks up the row, so a row that mounts on selection is found (#159)", () => {
  Element.prototype.scrollIntoView = () => undefined;
  const spans: EditedTimelineSpanV1[] = ["09:00", "10:00", "11:00", "12:00"].map((hour, index) => ({
    kind: "active", app: `App ${String(index)}`, sources: [], start: `2026-03-09T${hour}:00Z`,
    end: `2026-03-09T${String(Number(hour.slice(0, 2)) + 1).padStart(2, "0")}:00:00Z`, durationMs: 3_600_000,
    continuesBefore: false, continuesAfter: false,
  }));
  // Like a busy Intervals list, only the first row is in the page until a selection mounts the rest.
  function StepsInOnSelection() {
    const panel = useRef<HTMLDivElement>(null);
    const [selected, setSelected] = useState(false);
    return (
      <>
        <DayMap colorBy="tool" categories={[]} panel={panel} zone="UTC" filter={EMPTY_ORGANIZATION_FILTER} spans={spans}
          onJump={() => setSelected(true)} />
        <div ref={panel} data-testid="rows">
          {spans.slice(0, selected ? spans.length : 1).map((span, index) => (
            <div key={span.start} className={styles.timelineRow ?? "timelineRow"} data-span-index={index} />
          ))}
        </div>
      </>
    );
  }
  render(<StepsInOnSelection />);
  const slider = screen.getByRole("slider", { name: "Jump to time" });
  fireEvent.change(slider, { target: { value: "3" } });
  fireEvent.keyDown(slider, { key: "Enter" });
  expect((screen.getByTestId("rows").children[3] as HTMLElement).dataset["landed"]).toBe("true");
});

it("jumps to the interval the readout names when the pointer sits between pixels (#161)", () => {
  Element.prototype.scrollIntoView = () => undefined;
  const onJump = vi.fn();
  const spans: EditedTimelineSpanV1[] = [
    { kind: "active", app: "Calendar", sources: [], start: "2026-03-09T09:00:00Z", end: "2026-03-09T10:00:00Z",
      durationMs: 3_600_000, continuesBefore: false, continuesAfter: false },
    { kind: "active", app: "Terminal", sources: [], start: "2026-03-09T10:00:00Z", end: "2026-03-09T11:00:00Z",
      durationMs: 3_600_000, continuesBefore: false, continuesAfter: false },
  ];
  render(<DayMap colorBy="tool" categories={[]} panel={panelWithRows(2)} zone="UTC" filter={EMPTY_ORGANIZATION_FILTER}
    spans={spans} onJump={onJump} />);
  const svg = screen.getByTestId("day-strip").querySelector("svg");
  if (!svg) throw new Error("No strip drawing");
  // At 201 px wide, the boundary at 10:00 sits at x = 100.5.
  svg.getBoundingClientRect = () => ({ left: 0, width: 201, top: 0, height: 24, right: 201, bottom: 24, x: 0, y: 0, toJSON: () => ({}) });
  const surface = screen.getByTestId("strip-surface");
  fireEvent.pointerMove(surface, { clientX: 100.7, pointerType: "mouse" });
  expect(screen.getByTestId("strip-readout").textContent).toContain("Terminal");
  fireEvent.pointerDown(surface, { pointerId: 1, pointerType: "mouse", button: 0, buttons: 1, clientX: 100.7 });
  fireEvent.pointerUp(surface, { pointerId: 1, pointerType: "mouse", clientX: 100.7 });
  // Chromium reports the click itself at a whole pixel, on the Calendar side of the boundary.
  fireEvent.click(surface, { clientX: 100 });
  expect(onJump).toHaveBeenLastCalledWith(expect.objectContaining({ selectionKey: getTimelineSpanSelectionKey(spans[1] as EditedTimelineSpanV1) }));

  // A release that made no click, from another button or before the click's task ended, doesn't move a later click.
  const calendar = expect.objectContaining({ selectionKey: getTimelineSpanSelectionKey(spans[0] as EditedTimelineSpanV1) });
  vi.useFakeTimers();
  onJump.mockClear();
  fireEvent.pointerUp(surface, { pointerId: 2, pointerType: "mouse", button: 1, clientX: 100.7 });
  fireEvent.click(surface, { clientX: 100.2 });
  expect(onJump).toHaveBeenCalledTimes(1);
  expect(onJump).toHaveBeenCalledWith(calendar);
  onJump.mockClear();
  fireEvent.pointerUp(surface, { pointerId: 3, pointerType: "mouse", button: 0, clientX: 100.7 });
  act(() => { vi.advanceTimersByTime(0); });
  fireEvent.click(surface, { clientX: 100.2 });
  expect(onJump).toHaveBeenCalledTimes(1);
  expect(onJump).toHaveBeenCalledWith(calendar);
  vi.useRealTimers();
});
