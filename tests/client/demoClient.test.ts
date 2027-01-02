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

  it("supports multi-month and full-year rollups with exact Day parity and Demo edit reflection without fetch", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("Demo client must never invoke fetch.");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const client = createDemoClient({ sampleRules: true });

    // Full year 2026 rollup (365 days, 12 months)
    const yearRollup = await client.getRollupSummary({
      horizon: "year",
      year: "2026",
      deviceId: "workstation-alpha",
      basis: "edited",
    });
    expect(yearRollup.range.dayCount).toBe(365);
    expect(yearRollup.byMonth).toHaveLength(12);
    expect(yearRollup.recommendedGranularity).toBe("month");
    expect(yearRollup.totals.filteredActiveMs).toBeGreaterThan(0);
    // Preserves empty comparison days (2026-03-02..2026-03-08, 2026-03-15..2026-03-16)
    expect(yearRollup.byDay.find((d) => d.localDate === "2026-03-08")?.coverageState).toBe("empty");
    expect(yearRollup.byDay.find((d) => d.localDate === "2026-03-15")?.coverageState).toBe("empty");
    expect(yearRollup.byDay.find((d) => d.localDate === "2026-03-16")?.coverageState).toBe("empty");
    // DST fall-back day (2026-11-01) has 25h rangeDurationMs and matches Day timeline exactly
    const nov1Bucket = yearRollup.byDay.find((d) => d.localDate === "2026-11-01");
    expect(nov1Bucket?.rangeDurationMs).toBe(25 * 60 * 60_000);
    const nov1Day = await client.getEditedTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-11-01",
    });
    expect(nov1Bucket?.filteredActiveMs).toBe(nov1Day.edited.totals.activeMs);
    expect(nov1Bucket?.idleMs).toBe(nov1Day.edited.totals.idleMs);

    // Demo manual entry updates Edited rollup while leaving Observed unchanged
    const session = await client.getSession();
    const beforeMonth = await client.getRollupSummary({
      horizon: "month",
      month: "2026-03",
      deviceId: "workstation-alpha",
      basis: "edited",
    });
    const beforeObservedMonth = await client.getRollupSummary({
      horizon: "month",
      month: "2026-03",
      deviceId: "workstation-alpha",
      basis: "observed",
    });
    await client.createEntry(
      {
        deviceId: "workstation-alpha",
        label: "Demo offline planning",
        start: "2026-03-15T14:00:00.000Z",
        end: "2026-03-15T15:00:00.000Z",
        projectId: "proj-atlas",
        categoryId: "cat-meeting",
      },
      session.csrfToken,
    );
    const afterEditedMonth = await client.getRollupSummary({
      horizon: "month",
      month: "2026-03",
      deviceId: "workstation-alpha",
      basis: "edited",
    });
    const afterObservedMonth = await client.getRollupSummary({
      horizon: "month",
      month: "2026-03",
      deviceId: "workstation-alpha",
      basis: "observed",
    });
    expect(afterEditedMonth.totals.filteredActiveMs).toBe(
      beforeMonth.totals.filteredActiveMs + 3600 * 1000,
    );
    expect(afterEditedMonth.totals.manualEntryMs).toBe(3600 * 1000);
    expect(afterObservedMonth.totals.filteredActiveMs).toBe(beforeObservedMonth.totals.filteredActiveMs);
    expect(afterObservedMonth.totals.manualEntryMs).toBe(0);

    // Week-sum parity: Demo rollup days for 2026-03-09..2026-03-15 match 7-day getEditedTimeline verbatim
    const demoWeek = await client.getEditedTimeline({
      kind: "half-open-range",
      deviceId: "workstation-alpha",
      start: "2026-03-09T04:00:00.000Z",
      end: "2026-03-16T04:00:00.000Z",
    });
    const denseWeekRollupDays = afterObservedMonth.byDay.filter(
      (d) => d.localDate >= "2026-03-09" && d.localDate <= "2026-03-15",
    );
    expect(denseWeekRollupDays.reduce((sum, d) => sum + d.filteredActiveMs, 0)).toBe(
      demoWeek.observed.totals.activeMs,
    );
    expect(denseWeekRollupDays.reduce((sum, d) => sum + d.idleMs, 0)).toBe(
      demoWeek.observed.totals.idleMs,
    );
    expect(denseWeekRollupDays.reduce((sum, d) => sum + d.unknownMs, 0)).toBe(
      demoWeek.observed.totals.unknownMs,
    );
    // Monday 2026-03-09 inside dense-week.v1.json stays exact 380m active
    expect(denseWeekRollupDays.find((d) => d.localDate === "2026-03-09")?.filteredActiveMs).toBe(
      380 * 60_000,
    );

    // studio-mini (no idle watcher): days with only unknownMs show "partial", never falsely "complete"
    const miniMonth = await client.getRollupSummary({
      horizon: "month",
      month: "2026-03",
      deviceId: "studio-mini",
      basis: "observed",
    });
    expect(miniMonth.totals.filteredActiveMs).toBe(0);
    expect(miniMonth.totals.unknownMs).toBeGreaterThan(0);
    expect(miniMonth.byDay.find((d) => d.localDate === "2026-03-10")?.coverageState).toBe("partial");
    expect(miniMonth.coverage.completeDays).toBe(0);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("supports in-memory getSettings and updateSettings with zero network requests (#115)", async () => {
    const fetchSpy = vi.fn(() => {
      throw new Error("Demo client must never call fetch");
    });
    vi.stubGlobal("fetch", fetchSpy);

    const client = createDemoClient();
    const initial = await client.getSettings();
    expect(initial.settings.icons).toEqual({
      enabled: true,
      fetchOnline: true,
      source: "auto",
    });
    expect(initial.settings.review).toEqual({ foldGapsUnderSeconds: 1 });

    const updated = await client.updateSettings(
      { icons: { fetchOnline: false, source: "duckduckgo" }, review: { foldGapsUnderSeconds: 10 } },
      "demo-csrf",
    );
    expect(updated.settings.icons).toEqual({
      enabled: true,
      fetchOnline: false,
      source: "duckduckgo",
    });
    expect(updated.settings.review).toEqual({ foldGapsUnderSeconds: 10 });

    const reread = await client.getSettings();
    expect(reread.settings.icons).toEqual(updated.settings.icons);
    expect(reread.settings.review).toEqual({ foldGapsUnderSeconds: 10 });
    await expect(
      client.updateSettings({ review: { foldGapsUnderSeconds: 61 } }, "demo-csrf"),
    ).rejects.toThrow(/whole number of seconds from 0 to 60/i);

    const cacheStatus = await client.getIconCacheStatus();
    expect(cacheStatus.entryCount).toBeGreaterThan(0);
    const refreshed = await client.refreshIconCache({ scope: "all" }, "demo-csrf");
    expect(refreshed.status.cacheVersion).toBe(1);
    const cleared = await client.clearIconCache("demo-csrf");
    expect(cleared.status.entryCount).toBe(0);
    expect(cleared.status.cacheVersion).toBe(2);

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
