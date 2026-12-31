// @vitest-environment jsdom
import { createRef } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { DayMap } from "../../src/client/day-review/DayMap.tsx";
import { EMPTY_ORGANIZATION_FILTER } from "../../src/domain/index.ts";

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
