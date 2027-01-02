// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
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

function renderList(spans: readonly EditedTimelineSpanV1[], options: {
  readonly selectedIndex?: number;
  /** A saved page scroll offset, as a phone leaves it. Without styles, jsdom lays the list out like a phone. */
  readonly savedTop?: number;
} = {}) {
  const selected = options.selectedIndex === undefined ? undefined : spans[options.selectedIndex];
  const view = render(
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
      {...(options.savedTop === undefined ? {} : { savedScrollTopRef: { current: { page: true, top: options.savedTop } } })}
    />,
  );
  const rows = () => view.container.querySelectorAll(`.${styles.timelineRow ?? "timelineRow"}`);
  const list = () => view.container.querySelector("ul");
  return { rows, list };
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
  const { rows } = renderList(spans, { savedTop: 40_000 });
  expect(rows()).toHaveLength(spans.length);
  // jsdom computes overflow-y as "visible", the phone layout, so the page position is the one restored.
  expect(scrollTo).toHaveBeenCalledWith(0, 40_000);
});
