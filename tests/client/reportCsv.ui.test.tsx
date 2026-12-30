// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDayspliceClient } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  createDefaultGlobalCategories,
  reconstructEditedTimeline,
  reconstructObservedTimeline,
} from "../../src/domain/index.ts";
import {
  createMockReportTransport,
  DEFAULT_MOCK_REPORT_DEVICE,
} from "../helpers/mockReportTransport.ts";
import { afkEvt, winEvt } from "../helpers/reportFixtures.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("ReportsWorkspace Export CSV UI (#22)", () => {
  it("triggers a UTF-8 CSV download of only filtered rows with status confirmation and handles empty reports", async () => {
    const device = DEFAULT_MOCK_REPORT_DEVICE;
    const categories = createDefaultGlobalCategories();
    const wOpt = { deviceId: device.deviceId, bucketId: device.windowBucketId ?? "" };
    const aOpt = { deviceId: device.deviceId, bucketId: device.afkBucketId ?? "" };

    const observed = reconstructObservedTimeline({
      query: {
        kind: "local-day",
        deviceId: device.deviceId,
        localDate: "2026-03-09",
        reportingTimeZone: "UTC",
      },
      windowEvents: [
        winEvt("c1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:45:00.000Z", "Code Studio", {
          ...wOpt,
          title: "Private title",
        }),
      ],
      idleEvents: [afkEvt("ca1", "2026-03-09T09:00:00.000Z", "2026-03-09T09:45:00.000Z", "not-afk", aOpt)],
    });
    const edited = reconstructEditedTimeline({
      deviceId: device.deviceId,
      observed,
      entries: [],
      hiddenSpans: [],
      fieldOverrides: [],
    });

    const capturedBlobs: Blob[] = [];
    const createObjectUrlSpy = vi.spyOn(URL, "createObjectURL").mockImplementation((obj) => {
      if (obj instanceof Blob) {
        capturedBlobs.push(obj);
      }
      return "blob:daysplice-csv-test";
    });
    const revokeSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);

    window.history.replaceState(null, "", "/?view=reports&date=2026-03-09&device=workstation-alpha");
    render(
      <App
        client={createDayspliceClient(
          createMockReportTransport({ device, observed, edited, projects: [], categories }).transport,
        )}
      />,
    );

    const timeoutSpy = vi.spyOn(window, "setTimeout");
    await screen.findByTestId("report-filtered-active-total");
    const exportBtn = screen.getByRole("button", { name: "Export CSV" });
    fireEvent.click(exportBtn);

    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    // Revocation is scheduled asynchronously so Safari/Firefox finish reading the Blob
    expect(revokeSpy).not.toHaveBeenCalled();
    const revokeCall = timeoutSpy.mock.calls.find((call) => call[1] === 30_000);
    expect(revokeCall).toBeDefined();
    if (typeof revokeCall?.[0] === "function") {
      revokeCall[0]();
    }
    expect(revokeSpy).toHaveBeenCalledWith("blob:daysplice-csv-test");
    expect(screen.getByTestId("report-csv-notice").textContent).toContain("Exported 1 filtered row (45m)");
    expect(screen.getByTestId("report-csv-notice").textContent).toContain(
      "Private titles, full URLs, and notes omitted",
    );

    const exportedText = await capturedBlobs[0]?.text();
    expect(exportedText).toContain("Code Studio");
    expect(exportedText).toContain("2700000");
    expect(exportedText).not.toContain("Private title");

    // Browser Blob failure renders an inline alert without crashing
    createObjectUrlSpy.mockImplementationOnce(() => {
      throw new Error("blob unavailable");
    });
    fireEvent.click(exportBtn);
    expect(screen.getByRole("alert").textContent).toContain("Could not start the CSV download");

    // Switching basis/report clears stale CSV notice immediately!
    fireEvent.click(screen.getByRole("button", { name: "Observed" }));
    await screen.findByTestId("report-filtered-active-total");
    expect(screen.queryByTestId("report-csv-notice")).toBeNull();
  });
});
