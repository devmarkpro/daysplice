// @vitest-environment jsdom
import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DayMap } from "../../src/client/day-review/DayMap.tsx";
import styles from "../../src/client/day-review/DayReview.module.css";
import { EMPTY_ORGANIZATION_FILTER, getTimelineSpanSelectionKey } from "../../src/domain/index.ts";

afterEach(cleanup);

it("visibly distinguishes both occurrences of a repeated hour on the strip", () => {
  render(<DayMap colorBy="tool" categories={[]} panel={createRef()} zone="America/New_York" filter={EMPTY_ORGANIZATION_FILTER} spans={[
    {
      kind: "idle", start: "2026-11-01T05:00:00Z", end: "2026-11-01T07:00:00Z",
      durationMs: 7_200_000, sourceEventIds: ["idle-example"], continuesBefore: false, continuesAfter: false,
    },
  ]} />);
  expect(screen.getByRole("button", { name: "Jump to 01:00 (earlier)" }).textContent).toContain("earlier");
  expect(screen.getByRole("button", { name: "Jump to 01:00 (later)" }).textContent).toContain("later");
});

it("sizes each strip column to its real length and jumps from its true position on a clock-change day (#137)", () => {
  Element.prototype.scrollIntoView = () => undefined;
  const onJump = vi.fn();
  const panel = { current: document.createElement("div") };
  for (let index = 0; index < 2; index += 1) {
    const row = document.createElement("div");
    row.className = styles.timelineRow ?? "timelineRow";
    panel.current.append(row);
  }
  const base = { sourceEventIds: ["example"], continuesBefore: false, continuesAfter: false };
  // Amsterdam repeats 02:00-03:00 on October 25, 2026, so the 00:00-03:00 column holds four real hours.
  const spans = [
    { ...base, kind: "idle", start: "2026-10-24T22:00:00Z", end: "2026-10-25T02:00:00Z", durationMs: 14_400_000 },
    { ...base, kind: "idle", start: "2026-10-25T02:00:00Z", end: "2026-10-25T22:00:00Z", durationMs: 72_000_000 },
  ] as const;
  render(<DayMap colorBy="tool" categories={[]} panel={panel} zone="Europe/Amsterdam" filter={EMPTY_ORGANIZATION_FILTER}
    spans={spans} onJump={onJump} />);

  const strip = screen.getByRole("group", { name: "Jump to time" });
  const columns = [...strip.style.gridTemplateColumns.matchAll(/([\d.]+)fr/g)].map((match) => Number(match[1]));
  expect(columns).toHaveLength(8);
  expect(columns[0]).toBeCloseTo((4 / 25) * 8, 10);
  expect(columns[1]).toBeCloseTo((3 / 25) * 8, 10);

  // A keyboard activation lands at the label's own time, 03:00, which starts the second span.
  fireEvent.click(screen.getByRole("button", { name: "Jump to 03:00" }), { detail: 0 });
  expect(onJump).toHaveBeenCalledWith(expect.objectContaining({ selectionKey: getTimelineSpanSelectionKey(spans[1]) }));
});
