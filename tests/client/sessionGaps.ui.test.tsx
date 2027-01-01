// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CapturedWorkBlockV1, EditedTimelineSpanV1 } from "../../src/contracts/index.ts";
import { EMPTY_ORGANIZATION_FILTER } from "../../src/domain/index.ts";
import { DaySessions } from "../../src/client/day-review/SessionReview.tsx";

afterEach(cleanup);

const DAY_START = Date.parse("2026-03-09T00:00:00.000Z");
const at = (hours: number, minutes = 0, seconds = 0, ms = 0) =>
  DAY_START + ((hours * 60 + minutes) * 60 + seconds) * 1000 + ms;
const iso = (ms: number) => new Date(ms).toISOString();
const bounds = (from: number, to: number) => ({
  start: iso(from),
  end: iso(to),
  durationMs: to - from,
  continuesBefore: false,
  continuesAfter: false,
});

function active(from: number, to: number, app = "Code Studio"): EditedTimelineSpanV1 {
  return {
    ...bounds(from, to),
    kind: "active",
    app,
    sources: [],
    projectId: null,
    categoryId: null,
    projectSource: "unassigned",
    categorySource: "unassigned",
  };
}
const idle = (from: number, to: number): EditedTimelineSpanV1 => ({ ...bounds(from, to), kind: "idle", sourceEventIds: [] });
const unknown = (from: number, to: number): EditedTimelineSpanV1 => ({
  ...bounds(from, to),
  kind: "unknown",
  reason: "missing-window-data",
  sources: [],
  sourceEventIds: [],
});

function Harness({
  spans,
  onInspect = vi.fn(),
  workBlocks,
}: {
  spans: readonly EditedTimelineSpanV1[];
  onInspect?: () => void;
  workBlocks?: readonly CapturedWorkBlockV1[];
}) {
  const [anchor, setAnchor] = useState<string | null>(null);
  return (
    <DaySessions
      spans={spans}
      date="2026-03-09"
      zone="UTC"
      filter={EMPTY_ORGANIZATION_FILTER}
      projects={[]}
      categories={[]}
      basis={workBlocks ? "edited" : "observed"}
      colorBy="tool"
      handlers={undefined}
      {...(workBlocks ? { workBlocks } : {})}
      anchor={anchor}
      onAnchor={setAnchor}
      onInspect={onInspect}
      scrollRef={{ current: null }}
      onScrollPosition={vi.fn()}
    />
  );
}

const sessions = () => within(screen.getByRole("region", { name: "Day sessions" }));

describe("gap separators in Day sessions (#138)", () => {
  it("shows breaks as separators with their kind, duration and clock times", () => {
    render(
      <Harness
        spans={[
          idle(at(0), at(4, 12)),
          active(at(4, 12), at(4, 21)),
          idle(at(4, 21), at(4, 35)),
          active(at(4, 35), at(5)),
          idle(at(5), at(5, 12)),
          unknown(at(5, 12), at(5, 12, 19)),
          idle(at(5, 12, 19), at(5, 15, 19)),
          active(at(5, 15, 19), at(6)),
        ]}
      />,
    );
    const separators = sessions().getAllByTestId("session-gap");
    expect(separators).toHaveLength(3);
    expect(sessions().getByText("3 work sessions")).toBeInTheDocument();
    expect(sessions().getByRole("button", { name: "Idle 4h 12m, 00:00 to 04:12" })).toHaveAttribute("aria-expanded", "false");
    expect(sessions().getByRole("button", { name: "Idle 14m, 04:21 to 04:35" })).toBeInTheDocument();
    const mixed = sessions().getByRole("button", { name: "Idle 15m, Unknown 19s, 05:00 to 05:15" });
    expect(mixed).toHaveTextContent("Idle 15m · Unknown 19s");
    expect(separators.map((item) => item.dataset["long"])).toEqual(["true", "false", "false"]);
    expect(within(separators[0] as HTMLElement).getByText("04:12").tagName).toBe("SMALL");
    expect(separators[1]?.textContent).not.toContain("04:21");
  });

  it("opens a separator to its intervals with Inspect", () => {
    const onInspect = vi.fn();
    render(
      <Harness
        spans={[
          active(at(9), at(10)),
          idle(at(10), at(10, 13)),
          unknown(at(10, 13), at(10, 13, 0, 1)),
          active(at(10, 13, 0, 1), at(11)),
        ]}
        onInspect={onInspect}
      />,
    );
    const separator = sessions().getByRole("button", { name: "Idle 13m, 10:00 to 10:13" });
    fireEvent.click(separator);
    expect(separator).toHaveAttribute("aria-expanded", "true");
    const details = within(screen.getByRole("region", { name: "Interval details" }));
    // A break has no active time, so the seam note that sessions show would mean nothing here.
    expect(details.queryByText(/one-millisecond/)).toBeNull();
    fireEvent.click(details.getByRole("button", { name: "Inspect" }));
    expect(onInspect).toHaveBeenCalledWith(expect.objectContaining({ localDate: "2026-03-09" }));
    fireEvent.click(separator);
    expect(separator).toHaveAttribute("aria-expanded", "false");
  });

  it("gives sub-second Unknown time no separator and leaves it out of session summaries", () => {
    render(
      <Harness
        spans={[
          active(at(9), at(9, 20)),
          unknown(at(9, 20), at(9, 20, 0, 1)),
          active(at(9, 20, 0, 1), at(9, 40)),
          unknown(at(9, 40), at(9, 40, 0, 400)),
          active(at(9, 40, 0, 400), at(10), "Mail Desk"),
        ]}
      />,
    );
    expect(sessions().queryAllByTestId("session-gap")).toHaveLength(0);
    expect(sessions().queryByText(/unknown/i)).toBeNull();
    expect(sessions().getByText("2 work sessions")).toBeInTheDocument();
  });

  it("names a gap under a minute at one clock time", () => {
    render(
      <Harness
        spans={[
          active(at(9), at(10)),
          unknown(at(10), at(10, 0, 3)),
          active(at(10, 0, 3), at(10, 20)),
          unknown(at(10, 20), at(10, 20, 2)),
          active(at(10, 20, 2), at(10, 40)),
        ]}
      />,
    );
    expect(sessions().getByRole("button", { name: "Unknown 3s, at 10:00" })).toBeInTheDocument();
    expect(sessions().getAllByTestId("session-gap").map((item) => item.dataset["kind"])).toEqual(["unknown", "unknown"]);
  });

  it("mentions Unknown time in a session summary once it reaches a second", () => {
    const block: CapturedWorkBlockV1 = {
      id: "block-1",
      deviceId: "workstation-alpha",
      label: "Release prep",
      note: "",
      start: iso(at(9)),
      end: iso(at(10)),
      projectMode: "inherit",
      projectId: null,
      categoryMode: "inherit",
      categoryId: null,
      hidden: false,
      evidenceFingerprint: null,
      createdAt: iso(at(12)),
      updatedAt: iso(at(12)),
    };
    render(
      <Harness
        workBlocks={[block]}
        spans={[active(at(9), at(9, 30)), unknown(at(9, 30), at(9, 30, 2)), active(at(9, 30, 2), at(10))]}
      />,
    );
    expect(sessions().getByRole("button", { name: /Release prep/ })).toHaveTextContent("2s unknown");
  });

  it("lands on a separator by its clock range", () => {
    render(<Harness spans={[active(at(9), at(10)), idle(at(10), at(10, 13)), active(at(10, 13), at(11))]} />);
    const [separator] = sessions().getAllByTestId("session-gap");
    expect(separator?.dataset["storyStartMs"]).toBe(String(at(10)));
    expect(separator?.dataset["storyEndMs"]).toBe(String(at(10, 13)));
    expect(separator?.dataset["storyEnd"]).toBe("2");
  });
});
