// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import type { RefObject } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { STEPPED_ROWS_FROM, TimelineCardList } from "../../src/client/day-review/TimelineCardList.tsx";
import styles from "../../src/client/day-review/DayReview.module.css";
import type { EditedTimelineSpanV1 } from "../../src/contracts/index.ts";
import { getTimelineSpanContinuationGroupId, getTimelineSpanSelectionKey } from "../../src/domain/index.ts";

const DAY_START = Date.parse("2026-03-09T00:00:00.000Z");
const CAPTURE_MS = 10_000;

/** A busy synthetic day: back-to-back ten-second captures alternating between two apps. */
function busyDay(count: number): EditedTimelineSpanV1[] {
  return Array.from({ length: count }, (_, index) => {
    const start = new Date(DAY_START + index * CAPTURE_MS).toISOString();
    const end = new Date(DAY_START + (index + 1) * CAPTURE_MS).toISOString();
    return { kind: "active", app: index % 2 ? "Studio" : "Notebook", sources: [], start, end, durationMs: CAPTURE_MS,
      continuesBefore: false, continuesAfter: false };
  });
}

interface ListOptions {
  readonly selectedIndex?: number;
  readonly savedScrollTopRef?: RefObject<{ page: boolean; top: number } | null>;
}

function listElement(spans: readonly EditedTimelineSpanV1[], options: ListOptions) {
  const selected = options.selectedIndex === undefined ? undefined : spans[options.selectedIndex];
  return (
    <TimelineCardList
      deviceId="dev-1"
      spans={spans}
      reportingTimeZone="UTC"
      rangeStartIso="2026-03-09T00:00:00.000Z"
      rangeEndIso="2026-03-10T00:00:00.000Z"
      {...(selected ? { selectedInterval: {
        localDate: "2026-03-09",
        selectionKey: getTimelineSpanSelectionKey(selected),
        continuationGroupId: getTimelineSpanContinuationGroupId(selected),
      } } : {})}
      {...(options.savedScrollTopRef ? { savedScrollTopRef: options.savedScrollTopRef } : {})}
    />
  );
}

function renderList(spans: readonly EditedTimelineSpanV1[], options: ListOptions = {}) {
  const view = render(listElement(spans, options));
  const rows = () => view.container.querySelectorAll(`.${styles.timelineRow ?? "timelineRow"}`);
  const list = () => view.container.querySelector("ul");
  const rerender = (next: ListOptions) => view.rerender(listElement(spans, next));
  return { rows, list, rerender };
}

/** Without styles, jsdom computes the list's overflow-y as "visible", the phone layout where the page scrolls. */
function layOutLikeDesktop() {
  const computed = globalThis.getComputedStyle.bind(globalThis);
  vi.spyOn(globalThis, "getComputedStyle").mockImplementation((element, pseudo) =>
    element.classList.contains(styles.timelineViewport ?? "timelineViewport")
      ? ({ overflowY: "auto" } as CSSStyleDeclaration)
      : computed(element, pseudo));
}

/** Each step schedules the next one only after it commits, so the steps run one at a time. */
function finishSteps(rows: () => NodeListOf<Element>, total: number) {
  for (let step = 0; step < total && rows().length < total; step += 1) {
    act(() => { vi.advanceTimersByTime(0); });
  }
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("mounts a busy day's first rows at once and the rest in steps (#159)", () => {
  vi.useFakeTimers();
  const spans = busyDay(1000);
  const { rows, list } = renderList(spans);
  const first = rows().length;
  expect(first).toBeGreaterThan(0);
  expect(first).toBeLessThan(spans.length);
  expect(list()?.getAttribute("aria-busy")).toBe("true");
  act(() => { vi.advanceTimersByTime(0); });
  expect(rows().length).toBeGreaterThan(first);
  finishSteps(rows, spans.length);
  expect(rows()).toHaveLength(spans.length);
  expect(list()?.getAttribute("aria-busy")).toBe("false");
});

it("mounts a smaller day at once, as before (#159)", () => {
  const spans = busyDay(STEPPED_ROWS_FROM - 1);
  const { rows, list } = renderList(spans);
  expect(rows()).toHaveLength(spans.length);
  expect(list()?.getAttribute("aria-busy")).toBe("false");
});

it("mounts the selected row far down a busy day straight away (#159)", () => {
  vi.useFakeTimers();
  const spans = busyDay(1000);
  const { rows } = renderList(spans, { selectedIndex: 900 });
  expect(rows().length).toBeLessThan(spans.length);
  const selectedRow = rows()[900];
  expect(selectedRow).toBeDefined();
  expect(selectedRow?.querySelector('[data-selected="true"]')).toBeInstanceOf(HTMLElement);
});

it("mounts every row before it restores a saved scroll position (#159)", () => {
  vi.useFakeTimers();
  const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  const spans = busyDay(1000);
  const { rows } = renderList(spans, { savedScrollTopRef: { current: { page: true, top: 40_000 } } });
  expect(rows()).toHaveLength(spans.length);
  expect(scrollTo).toHaveBeenCalledWith(0, 40_000);
});

it("keeps rows mounted when the selection moves up or clears (#159)", () => {
  vi.useFakeTimers();
  const spans = busyDay(1000);
  const { rows, rerender } = renderList(spans, { selectedIndex: 900 });
  const mounted = rows().length;
  expect(mounted).toBeLessThan(spans.length);
  rerender({ selectedIndex: 10 });
  expect(rows()).toHaveLength(mounted);
  rerender({});
  expect(rows()).toHaveLength(mounted);
});

it("keeps stepping when a row is picked while a scrolled list fills in (#159)", () => {
  vi.useFakeTimers();
  layOutLikeDesktop();
  const spans = busyDay(1000);
  const savedScrollTopRef: RefObject<{ page: boolean; top: number } | null> = { current: null };
  const { rows, rerender } = renderList(spans, { savedScrollTopRef });
  const mounted = rows().length;
  // The desktop list saves its position on every scroll, so a saved position is normal while rows step in.
  savedScrollTopRef.current = { page: false, top: 200 };
  rerender({ savedScrollTopRef, selectedIndex: 10 });
  expect(rows()).toHaveLength(mounted);
});
