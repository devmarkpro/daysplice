import { describe, expect, it } from "vitest";
import { buildRulesPreviewRangeQuery } from "../../src/domain/index.ts";

describe("buildRulesPreviewRangeQuery", () => {
  it("builds local-day and selected-week queries in explicit time zones", () => {
    const day = buildRulesPreviewRangeQuery({
      scope: "day",
      deviceId: "workstation-alpha",
      selectedDate: "2026-03-09",
      reportingTimeZone: "America/New_York",
    });
    expect(day).toEqual({
      ok: true,
      query: {
        kind: "local-day",
        deviceId: "workstation-alpha",
        localDate: "2026-03-09",
      },
    });

    const week = buildRulesPreviewRangeQuery({
      scope: "week",
      deviceId: "workstation-alpha",
      selectedDate: "2026-03-11",
      reportingTimeZone: "UTC",
    });
    expect(week).toEqual({
      ok: true,
      query: {
        kind: "half-open-range",
        deviceId: "workstation-alpha",
        start: "2026-03-09T00:00:00.000Z",
        end: "2026-03-16T00:00:00.000Z",
      },
    });
  });

  it("validates custom ranges including inverted dates, exact 14-day bounds, and DST transitions", () => {
    expect(
      buildRulesPreviewRangeQuery({
        scope: "custom",
        deviceId: "workstation-alpha",
        selectedDate: "2026-03-09",
        reportingTimeZone: "UTC",
        customStartDate: "2026-03-10",
        customEndDate: "2026-03-08",
      }),
    ).toEqual({
      ok: false,
      message: "Preview end date must be on or after start date.",
    });

    // Exact 14 calendar days in UTC (336 hours) succeeds
    const utc14 = buildRulesPreviewRangeQuery({
      scope: "custom",
      deviceId: "workstation-alpha",
      selectedDate: "2026-03-09",
      reportingTimeZone: "UTC",
      customStartDate: "2026-03-01",
      customEndDate: "2026-03-14",
    });
    expect(utc14.ok).toBe(true);

    // 14 calendar days spanning US spring-forward DST (2026-03-08, 23h day -> 335h) succeeds
    const spring14 = buildRulesPreviewRangeQuery({
      scope: "custom",
      deviceId: "workstation-alpha",
      selectedDate: "2026-03-09",
      reportingTimeZone: "America/New_York",
      customStartDate: "2026-03-01",
      customEndDate: "2026-03-14",
    });
    expect(spring14.ok).toBe(true);

    // 14 calendar days spanning US fall-back DST (2026-11-01, 25h day -> 337h > 336h server cap) rejected cleanly
    const fallBack14 = buildRulesPreviewRangeQuery({
      scope: "custom",
      deviceId: "workstation-alpha",
      selectedDate: "2026-11-01",
      reportingTimeZone: "America/New_York",
      customStartDate: "2026-10-25",
      customEndDate: "2026-11-07",
    });
    expect(fallBack14).toEqual({
      ok: false,
      message: "Preview sample range cannot exceed 14 days (336 hours).",
    });

    // 13 calendar days spanning fall-back DST (313h <= 336h) succeeds
    const fallBack13 = buildRulesPreviewRangeQuery({
      scope: "custom",
      deviceId: "workstation-alpha",
      selectedDate: "2026-11-01",
      reportingTimeZone: "America/New_York",
      customStartDate: "2026-10-25",
      customEndDate: "2026-11-06",
    });
    expect(fallBack13.ok).toBe(true);
  });
});
