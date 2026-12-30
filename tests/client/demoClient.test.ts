import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createDemoClient,
  DEMO_DEFAULT_DATE,
  DEMO_REPORTING_TIME_ZONE,
} from "../../src/client/day-review/demoClient.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("synthetic demo client", () => {
  it("reconstructs synthetic days across all devices without calling fetch", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("Demo client must never invoke fetch.");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const client = createDemoClient();
    const health = await client.getHealth();
    expect(health.reportingTimeZone).toBe(DEMO_REPORTING_TIME_ZONE);
    expect(health.activityWatchMode).toBe("not-contacted");

    const devices = await client.getDevices();
    expect(devices.status).toBe("ready");
    expect(devices.devices.map((d) => d.deviceId)).toEqual([
      "laptop-bravo",
      "studio-mini",
      "workstation-alpha",
    ]);

    // Dense Monday on workstation-alpha -> 6h 20m active (380m), 25m idle, 15m unknown
    const monday = await client.getTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: DEMO_DEFAULT_DATE,
    });
    expect(monday.state).toBe("ok");
    expect(monday.totals).toEqual({
      activeMs: 380 * 60_000,
      idleMs: 25 * 60_000,
      unknownMs: 15 * 60_000,
    });

    // Midnight continuation on 2026-03-11
    const wednesday = await client.getTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-11",
    });
    expect(wednesday.spans[0]?.kind).toBe("active");
    if (wednesday.spans[0]?.kind === "active") {
      expect(wednesday.spans[0].durationMs).toBe(10 * 60_000);
      expect(wednesday.spans[0].continuesBefore).toBe(true);
    }

    // Studio mini has no idle watcher -> 0m active, 45m unknown on 2026-03-10
    const mini = await client.getTimeline({
      kind: "local-day",
      deviceId: "studio-mini",
      localDate: "2026-03-10",
    });
    expect(mini.device.watchers.afk).toBe("missing");
    expect(mini.totals).toEqual({ activeMs: 0, idleMs: 0, unknownMs: 45 * 60_000 });

    // Empty Sunday on workstation-alpha
    const sunday = await client.getTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-15",
    });
    expect(sunday.state).toBe("empty");
    expect(sunday.spans).toEqual([]);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
