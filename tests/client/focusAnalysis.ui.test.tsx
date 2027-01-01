// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  createDefaultGlobalCategories,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
} from "../../src/domain/index.ts";
import { createMockReportTransport } from "../helpers/mockReportTransport.ts";
import { afkEvt, STANDARD_TEST_CATEGORY_RULES, winEvt } from "../helpers/reportFixtures.ts";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

function createFocusTransport() {
  const device = {
    deviceId: "workstation-alpha",
    hostname: "workstation-alpha",
    windowBucketId: "aw-watcher-window_workstation-alpha",
    afkBucketId: "aw-watcher-afk_workstation-alpha",
    webBucketIds: [],
    watchers: { window: "present" as const, afk: "present" as const, web: "missing" as const },
  };
  const categories = createDefaultGlobalCategories();

  // Mon 9 Mar:
  //   09:00-09:20 Code Studio (Dev) -> 09:20-09:30 Terminal (Dev): same context -> 0 transitions
  //   09:30-09:32 Video Call (Meeting, 2m < 3m) -> 09:32-09:50 Code Studio (Dev): 1 brief detour distraction
  //   09:50-10:15 Docs Reader (Research, 25m >= 3m): 1 sustained context change
  //   10:15-10:25 Idle (10m) -> 10:25-10:45 Video Call (Meeting): 0 transitions
  // Tue 10 Mar: Empty day (0 active, 0 unknown) -> 0 counts
  // Wed 11 Mar: 30m Unknown only (11:00-11:30 window without AFK) -> Missing observation
  const wOpt = { deviceId: device.deviceId, bucketId: device.windowBucketId };
  const aOpt = { deviceId: device.deviceId, bucketId: device.afkBucketId };
  const observed = reconstructObservedTimeline({
    query: {
      kind: "half-open-range",
      deviceId: device.deviceId,
      start: "2026-03-09T00:00:00.000Z",
      end: "2026-03-12T00:00:00.000Z",
      reportingTimeZone: "UTC",
    },
    windowEvents: [
      winEvt("f1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:20:00.000Z", "Code Studio", { ...wOpt, title: "Secret repo" }),
      winEvt("f2", "2026-03-09T09:20:00.000Z", "2026-03-09T09:30:00.000Z", "Terminal", { ...wOpt, title: "Secret cli" }),
      winEvt("f3", "2026-03-09T09:30:00.000Z", "2026-03-09T09:32:00.000Z", "Video Call", { ...wOpt, title: "Quick ping" }),
      winEvt("f4", "2026-03-09T09:32:00.000Z", "2026-03-09T09:50:00.000Z", "Code Studio", { ...wOpt, title: "Secret repo" }),
      winEvt("f5", "2026-03-09T09:50:00.000Z", "2026-03-09T10:15:00.000Z", "Docs Reader", { ...wOpt, title: "Secret spec" }),
      winEvt("f6", "2026-03-09T10:25:00.000Z", "2026-03-09T10:45:00.000Z", "Video Call", { ...wOpt, title: "Standup" }),
      winEvt("f7", "2026-03-11T11:00:00.000Z", "2026-03-11T11:30:00.000Z", "Notebook", { ...wOpt, title: "Private notes" }),
    ],
    idleEvents: [
      afkEvt("a1", "2026-03-09T09:00:00.000Z", "2026-03-09T10:15:00.000Z", "not-afk", aOpt),
      afkEvt("a2", "2026-03-09T10:15:00.000Z", "2026-03-09T10:25:00.000Z", "afk", aOpt),
      afkEvt("a3", "2026-03-09T10:25:00.000Z", "2026-03-09T10:45:00.000Z", "not-afk", aOpt),
    ],
    rules: STANDARD_TEST_CATEGORY_RULES,
  });

  const edited = reconstructEditedTimeline({
    deviceId: device.deviceId,
    observed,
    entries: [],
    hiddenSpans: [],
    fieldOverrides: [],
  });

  return createMockReportTransport({
    device,
    observed,
    edited,
    projects: [],
    categories,
  }).transport;
}

describe("FocusAnalysisSection UI (#19)", () => {
  it("exposes user-defined labels, thresholds, category roles & counting examples, inspects counted transitions, separates empty vs missing days, and restores custom settings on Back to report", async () => {
    window.history.replaceState(null, "", "/?view=reports&date=2026-03-09&device=workstation-alpha#focus");
    render(<App client={createDayspliceClient(createFocusTransport())} />);

    const focusSection = await screen.findByTestId("focus-analysis-section");
    expect(within(focusSection).getByTestId("focus-context-changes-total").textContent).toBe("1");
    expect(within(focusSection).getByTestId("focus-distractions-total").textContent).toBe("1");

    // Traceable summaries cite exact counts and Unknown coverage without leaking window titles
    const summaries = within(focusSection).getByTestId("focus-traceable-summaries");
    expect(summaries.textContent).toContain("1 sustained context change and 1 distraction");
    expect(summaries.textContent).toContain("1 same-context tool switch excluded");
    expect(summaries.textContent).toContain("30m Unknown");
    expect(focusSection.textContent).not.toContain("Secret repo");
    expect(focusSection.textContent).not.toContain("Private notes");

    // Open Labels, thresholds & examples -> verify worked examples, edit high-band label & tag Research as Distraction!
    fireEvent.click(
      within(focusSection).getByRole("button", { name: "Labels, thresholds & examples" }),
    );
    const defsPanel = within(focusSection).getByTestId("focus-definitions-panel");
    expect(within(defsPanel).getByTestId("focus-counting-examples").textContent).toContain(
      "Same-context or uncategorized tool switch",
    );
    expect(within(defsPanel).getByTestId("focus-counting-examples").textContent).toContain(
      "Brief interruption detour",
    );

    // Typing spaces in band labels and multi-digit thresholds keeps raw draft intact mid-typing!
    const highInput = within(defsPanel).getByLabelText("High focus label (70–100)") as HTMLInputElement;
    fireEvent.change(highInput, { target: { value: "Deep " } });
    expect(highInput.value).toBe("Deep ");
    fireEvent.change(highInput, { target: { value: "Deep flow" } });
    fireEvent.blur(highInput);
    expect(within(focusSection).getByTestId("focus-scale-legend").textContent).toContain(
      "100 · Deep flow",
    );

    const deepRunInput = within(defsPanel).getByLabelText("Deep focus run (≥ min)") as HTMLInputElement;
    fireEvent.change(deepRunInput, { target: { value: "1" } });
    expect(deepRunInput.value).toBe("1");
    fireEvent.change(deepRunInput, { target: { value: "15" } });
    fireEvent.blur(deepRunInput);
    expect(within(focusSection).getByTestId("focus-settings-summary").textContent).toContain(
      "Deep focus ≥15m",
    );

    // Window flicker is listed with the other thresholds and can be turned off (#144).
    expect(within(focusSection).getByTestId("focus-settings-summary").textContent).toContain("Flicker <1s");
    expect(defsPanel.textContent).toContain("Window flicker");
    const flickerInput = within(defsPanel).getByLabelText("Window flicker (< sec, 0 = off)") as HTMLInputElement;
    fireEvent.change(flickerInput, { target: { value: "0" } });
    fireEvent.blur(flickerInput);
    expect(within(focusSection).getByTestId("focus-settings-summary").textContent).toContain("Flicker counted");
    fireEvent.change(flickerInput, { target: { value: "1" } });
    fireEvent.blur(flickerInput);

    // Tag Research as user-defined Distraction -> the 09:50 Research transition shifts from context-change to distraction!
    fireEvent.change(within(defsPanel).getByLabelText("Focus role for Research"), {
      target: { value: "distraction" },
    });
    expect(within(focusSection).getByTestId("focus-context-changes-total").textContent).toBe("0");
    expect(within(focusSection).getByTestId("focus-distractions-total").textContent).toBe("2");

    // Switch to Table only -> verify Empty day (Tue) vs Missing observation (Wed) in daily table
    fireEvent.click(screen.getByRole("button", { name: "Table only" }));
    const dailyTable = within(focusSection).getByTestId("focus-daily-table");
    expect(dailyTable.textContent).toContain("Empty day");
    expect(dailyTable.textContent).toContain("Missing observation");

    // Inspect Wed (Missing observation) -> explains zero counts because coverage is missing
    const dailyRows = within(dailyTable).getAllByRole("row");
    const wedRow = dailyRows.find((r) => r.textContent?.includes("Missing observation"));
    expect(wedRow).toBeDefined();
    if (wedRow !== undefined) {
      fireEvent.click(within(wedRow).getByRole("button", { name: "Inspect day" }));
    }
    expect(within(focusSection).getByTestId("focus-zero-transitions-note").textContent).toContain(
      "watcher coverage is missing",
    );

    // Inspect Mon -> see both counted distractions -> Open in Day view -> Back to report restores custom "Deep flow" label & role!
    const monRow = dailyRows.find((r) => r.textContent?.includes("Observed"));
    expect(monRow).toBeDefined();
    if (monRow !== undefined) {
      fireEvent.click(within(monRow).getByRole("button", { name: "Inspect day" }));
    }
    const transTable = within(focusSection).getByTestId("focus-transitions-table");
    expect(transTable.textContent).toContain("User-labeled distraction category");
    expect(transTable.textContent).toContain("Brief interruption (<3m)");

    const openButtons = within(transTable).getAllByRole("button", { name: "Open in Day view" });
    expect(openButtons.length).toBe(2);
    if (openButtons[0] !== undefined) {
      fireEvent.click(openButtons[0]);
    }
    const backBanner = await screen.findByTestId("back-to-report-banner");
    fireEvent.click(within(backBanner).getByRole("button", { name: "← Back to report" }));

    await waitFor(() => {
      const restored = screen.getByTestId("focus-analysis-section");
      expect(within(restored).getByTestId("focus-scale-legend").textContent).toContain(
        "100 · Deep flow",
      );
      expect(within(restored).getByTestId("focus-distractions-total").textContent).toBe("2");
      // Restores the selected day scope in Transitions Inspector too!
      expect(within(restored).getByTestId("focus-transitions-inspector").textContent).toContain(
        "Transitions behind the counts: Mon, Mar 9",
      );
    });
  });
});
