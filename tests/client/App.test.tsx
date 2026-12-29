// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient, type ClientTransport } from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";

afterEach(() => {
  cleanup();
});

describe("App shell", () => {
  it("renders local service readiness from the injected transport", async () => {
    const transport: ClientTransport = {
      async request() {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone: "UTC",
            activityWatchMode: "not-contacted",
            checkedAt: "2026-03-10T09:00:00.000Z",
          },
        };
      },
    };

    render(<App client={createDayspliceClient(transport)} />);

    expect(await screen.findByText("Ready")).toBeInTheDocument();
    expect(screen.getByText("v1.0")).toBeInTheDocument();
    expect(screen.getByText("UTC")).toBeInTheDocument();
    expect(screen.getByText("Not contacted")).toBeInTheDocument();
  });

  it("shows unavailable state on failure and recovers via retry", async () => {
    let calls = 0;
    const transport: ClientTransport = {
      async request() {
        calls += 1;
        if (calls === 1) {
          throw new Error("Local service offline.");
        }
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone: "America/New_York",
            activityWatchMode: "not-contacted",
            checkedAt: "2026-03-10T09:05:00.000Z",
          },
        };
      },
    };

    render(<App client={createDayspliceClient(transport)} />);

    expect(await screen.findByText("Unavailable")).toBeInTheDocument();
    expect(screen.getByText("Local service offline.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));

    await waitFor(() => {
      expect(screen.getByText("Ready")).toBeInTheDocument();
    });
    expect(screen.getByText("America/New_York")).toBeInTheDocument();
  });
});
