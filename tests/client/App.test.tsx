// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  createDayspliceClient,
  type ClientTransport,
  type TransportRequest,
} from "../../src/client/api/index.ts";
import { App } from "../../src/client/App.tsx";
import {
  DEVICES_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  HEALTH_ENDPOINT_PATH,
  TIMELINE_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { getLocalDayRange } from "../../src/domain/index.ts";

afterEach(() => {
  cleanup();
});

function createLiveTransport(options: {
  readonly reportingTimeZone?: string;
  readonly checkedAt?: string;
  readonly timelineByDate?: Readonly<Record<string, unknown>>;
  readonly devicesOverride?: { readonly status: number; readonly body: unknown };
  readonly onRequest?: (req: TransportRequest) => void;
}): ClientTransport {
  const reportingTimeZone = options.reportingTimeZone ?? "America/New_York";
  const checkedAt = options.checkedAt ?? "2026-03-10T16:00:00.000Z";

  return {
    async request(req) {
      options.onRequest?.(req);
      if (req.path === HEALTH_ENDPOINT_PATH) {
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            service: "daysplice",
            status: "ok",
            appVersion: "0.1.0",
            reportingTimeZone,
            activityWatchMode: "not-contacted",
            checkedAt,
          },
        };
      }

      if (req.path === DEVICES_ENDPOINT_PATH) {
        if (options.devicesOverride !== undefined) {
          return options.devicesOverride;
        }
        return {
          status: 200,
          body: {
            contractVersion: "1.0",
            reportingTimeZone,
            status: "ready",
            devices: [
              {
                deviceId: "studio-mini",
                hostname: "studio-mini",
                windowBucketId: "aw-watcher-window_studio-mini",
                afkBucketId: null,
                watchers: { window: "present", afk: "missing" },
              },
              {
                deviceId: "workstation-alpha",
                hostname: "workstation-alpha",
                windowBucketId: "aw-watcher-window_workstation-alpha",
                afkBucketId: "aw-watcher-afk_workstation-alpha",
                watchers: { window: "present", afk: "present" },
              },
            ],
          },
        };
      }

      if (
        req.path.startsWith(`${TIMELINE_ENDPOINT_PATH}?`) ||
        req.path.startsWith(`${EDITED_TIMELINE_ENDPOINT_PATH}?`)
      ) {
        const isEdited = req.path.startsWith(`${EDITED_TIMELINE_ENDPOINT_PATH}?`);
        const prefixLen = isEdited
          ? EDITED_TIMELINE_ENDPOINT_PATH.length
          : TIMELINE_ENDPOINT_PATH.length;
        const params = new URLSearchParams(req.path.slice(prefixLen + 1));
        const date = params.get("date") ?? "2026-03-10";
        const deviceId = params.get("deviceId") ?? "workstation-alpha";
        const custom = (options.timelineByDate?.[`${deviceId}:${date}`] ??
          options.timelineByDate?.[date]) as
          | {
              readonly contractVersion: "1.0";
              readonly reportingTimeZone: string;
              readonly device: unknown;
              readonly query: unknown;
              readonly range: unknown;
              readonly state: string;
              readonly truncated: boolean;
              readonly incompleteRanges: readonly unknown[];
              readonly spans: readonly unknown[];
              readonly totals: {
                readonly activeMs: number;
                readonly idleMs: number;
                readonly unknownMs: number;
              };
            }
          | undefined;
        const dayRange = getLocalDayRange(date, reportingTimeZone);
        const observedPayload = custom ?? {
          contractVersion: "1.0" as const,
          basis: "observed" as const,
          reportingTimeZone,
          device: {
            deviceId,
            hostname: deviceId,
            windowBucketId: `aw-watcher-window_${deviceId}`,
            afkBucketId: deviceId === "studio-mini" ? null : `aw-watcher-afk_${deviceId}`,
            watchers: {
              window: "present" as const,
              afk: deviceId === "studio-mini" ? ("missing" as const) : ("present" as const),
            },
          },
          query: { kind: "local-day" as const, localDate: date },
          range: {
            start: dayRange.start,
            end: dayRange.end,
            durationMs: dayRange.durationMs,
          },
          state: "empty" as const,
          truncated: false,
          incompleteRanges: [],
          spans: [],
          totals: { activeMs: 0, idleMs: 0, unknownMs: 0 },
        };
        if (!isEdited) {
          return { status: 200, body: observedPayload };
        }
        return {
          status: 200,
          body: {
            contractVersion: observedPayload.contractVersion,
            reportingTimeZone: observedPayload.reportingTimeZone,
            device: observedPayload.device,
            query: observedPayload.query,
            range: observedPayload.range,
            state: observedPayload.state,
            truncated: observedPayload.truncated,
            incompleteRanges: observedPayload.incompleteRanges,
            revision: 0,
            canUndo: false,
            observed: {
              basis: "observed",
              spans: observedPayload.spans,
              totals: observedPayload.totals,
            },
            edited: {
              basis: "edited",
              spans: observedPayload.spans,
              totals: {
                activeMs: observedPayload.totals.activeMs,
                observedActiveMs: observedPayload.totals.activeMs,
                manualEntryMs: 0,
                hiddenMs: 0,
                idleMs: observedPayload.totals.idleMs,
                unknownMs: observedPayload.totals.unknownMs,
              },
              entries: [],
              hiddenSpans: [],
            },
          },
        };
      }

      return { status: 404, body: { error: "Not found" } };
    },
  };
}

describe("DayReview App", () => {
  it("renders totals, idle/unknown gaps, and keeps private window titles hidden until expanded", async () => {
    const privateTitle = "Private Clinical Summary - Confidential (synthetic)";
    const transport = createLiveTransport({
      timelineByDate: {
        "studio-mini:2026-03-10": {
          contractVersion: "1.0",
          basis: "observed",
          reportingTimeZone: "America/New_York",
          device: {
            deviceId: "studio-mini",
            hostname: "studio-mini",
            windowBucketId: "aw-watcher-window_studio-mini",
            afkBucketId: null,
            watchers: { window: "present", afk: "missing" },
          },
          query: { kind: "local-day", localDate: "2026-03-10" },
          range: {
            start: "2026-03-10T04:00:00.000Z",
            end: "2026-03-11T04:00:00.000Z",
            durationMs: 86_400_000,
          },
          state: "ok",
          truncated: false,
          incompleteRanges: [],
          spans: [
            {
              kind: "active",
              start: "2026-03-10T13:00:00.000Z",
              end: "2026-03-10T13:15:00.000Z",
              durationMs: 900_000,
              app: "Code Studio",
              continuesBefore: false,
              continuesAfter: false,
              sources: [
                {
                  eventId: "win-1",
                  bucketId: "aw-watcher-window_studio-mini",
                  app: "Code Studio",
                  title: privateTitle,
                  start: "2026-03-10T13:00:00.000Z",
                  end: "2026-03-10T13:15:00.000Z",
                  durationMs: 900_000,
                  originalStart: "2026-03-10T13:00:00.000Z",
                  originalEnd: "2026-03-10T13:15:00.000Z",
                  continuesBefore: false,
                  continuesAfter: false,
                },
              ],
            },
            {
              kind: "idle",
              start: "2026-03-10T13:15:00.000Z",
              end: "2026-03-10T13:25:00.000Z",
              durationMs: 600_000,
              continuesBefore: false,
              continuesAfter: false,
              sourceEventIds: ["afk-1"],
            },
            {
              kind: "unknown",
              reason: "missing-idle-status",
              start: "2026-03-10T13:25:00.000Z",
              end: "2026-03-10T13:30:00.000Z",
              durationMs: 300_000,
              continuesBefore: false,
              continuesAfter: false,
              sources: [
                {
                  eventId: "win-2",
                  bucketId: "aw-watcher-window_studio-mini",
                  app: "Notebook",
                  title: "Private Unknown Note (synthetic)",
                  start: "2026-03-10T13:25:00.000Z",
                  end: "2026-03-10T13:30:00.000Z",
                  durationMs: 300_000,
                  originalStart: "2026-03-10T13:25:00.000Z",
                  originalEnd: "2026-03-10T13:30:00.000Z",
                  continuesBefore: false,
                  continuesAfter: false,
                },
              ],
              sourceEventIds: ["win-2"],
            },
          ],
          totals: { activeMs: 900_000, idleMs: 600_000, unknownMs: 300_000 },
        },
      },
    });

    render(
      <App
        client={createDayspliceClient(transport)}
        initialDate="2026-03-10"
        initialDeviceId="studio-mini"
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total")).toHaveTextContent("15m");
    });
    expect(screen.getByRole("group", { name: /Idle, 09:15 to 09:25, 10m/ })).toBeInTheDocument();

    // Private titles MUST NOT exist in DOM before cards are expanded
    expect(screen.queryByText(privateTitle)).not.toBeInTheDocument();
    expect(screen.queryByText("Private Unknown Note (synthetic)")).not.toBeInTheDocument();

    // Expand active card and verify plain-text title appears
    const codeCardButton = screen.getByRole("button", { name: /Code Studio/ });
    expect(codeCardButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(codeCardButton);
    expect(codeCardButton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(privateTitle)).toBeInTheDocument();

    // Expand unknown card and verify retained window title appears
    const unknownCardButton = screen.getByRole("button", { name: /Unknown.*No idle status/ });
    fireEvent.click(unknownCardButton);
    expect(screen.getByText("Private Unknown Note (synthetic)")).toBeInTheDocument();
  });

  it("distinguishes authentication required, connection failure with retry, unreachable local service, and empty day with date navigation", async () => {
    let phase: "service-down" | "auth" | "offline" | "empty" = "service-down";
    const sentinelKey = "synthetic-secret-never-shown";
    const transport = createLiveTransport({});
    const dynamicTransport: ClientTransport = {
      async request(req) {
        if (phase === "service-down" && req.path === HEALTH_ENDPOINT_PATH) {
          throw new TypeError("Failed to fetch");
        }
        if (req.path === DEVICES_ENDPOINT_PATH) {
          if (phase === "auth") {
            return {
              status: 502,
              body: {
                contractVersion: "1.0",
                code: "activitywatch-auth-required",
                message: `Upstream rejected token ${sentinelKey}`,
              },
            };
          }
          if (phase === "offline") {
            return {
              status: 503,
              body: {
                contractVersion: "1.0",
                code: "activitywatch-unavailable",
                message: "Unable to reach the local ActivityWatch server.",
              },
            };
          }
        }
        return transport.request(req);
      },
    };

    render(<App client={createDayspliceClient(dynamicTransport)} initialDate="2026-03-10" />);

    // 0. Unreachable local service uses friendly fallback copy instead of raw "Failed to fetch"
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Unable to reach the local Daysplice service.",
    );
    expect(document.body.textContent).not.toContain("Failed to fetch");

    // 1. Auth required state replaces raw message with fixed text (no credentials exposed, not empty day)
    phase = "auth";
    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));
    expect(
      await screen.findByRole("heading", { name: "ActivityWatch authentication required" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("No activity recorded")).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(sentinelKey);

    // 2. Retry into connection failure state
    phase = "offline";
    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));
    expect(
      await screen.findByRole("heading", { name: "ActivityWatch is unavailable" }),
    ).toBeInTheDocument();

    // 3. Retry into empty day with date navigation intact
    phase = "empty";
    fireEvent.click(screen.getByRole("button", { name: "Retry connection" }));
    expect(await screen.findByRole("heading", { name: "No activity recorded" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous day" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next day" })).toBeEnabled();
  });

  it("runs labeled Demo mode with zero live client requests and resets pending state when injected client swaps", async () => {
    const liveRequests: TransportRequest[] = [];
    const liveClient = createDayspliceClient(
      createLiveTransport({
        onRequest: (req) => liveRequests.push(req),
      }),
    );

    const { rerender } = render(<App client={liveClient} initialMode="demo" />);
    expect(await screen.findByTestId("demo-badge")).toHaveTextContent("Demo");
    await waitFor(() => {
      expect(screen.getByTestId("observed-active-total")).toHaveTextContent("6h 20m");
    });
    expect(liveRequests).toEqual([]);

    // Swap back to a pending live client in live mode -> previous timezone clears cleanly
    const clientA = createDayspliceClient(
      createLiveTransport({ reportingTimeZone: "Europe/Berlin" }),
    );
    let resolvePending: ((value: { status: number; body: unknown }) => void) | undefined;
    const clientB = createDayspliceClient({
      request() {
        return new Promise((resolve) => {
          resolvePending = resolve;
        });
      },
    });

    rerender(<App client={clientA} initialMode="live" />);
    fireEvent.click(screen.getByRole("button", { name: "Exit demo" }));
    expect(screen.queryByTestId("demo-badge")).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Data source mode" })).not.toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText("Reporting timezone: Europe/Berlin")).toBeInTheDocument();
    });

    rerender(<App client={clientB} initialMode="live" />);
    expect(screen.getByText("Checking")).toBeInTheDocument();
    expect(screen.queryByText(/Europe\/Berlin/)).not.toBeInTheDocument();

    resolvePending?.({
      status: 200,
      body: {
        contractVersion: "1.0",
        service: "daysplice",
        status: "ok",
        appVersion: "0.1.0",
        reportingTimeZone: "Asia/Tokyo",
        activityWatchMode: "not-contacted",
        checkedAt: "2026-03-10T09:10:00.000Z",
      },
    });

    await waitFor(() => {
      expect(screen.getByText("Reporting timezone: Asia/Tokyo")).toBeInTheDocument();
    });
  });
});
