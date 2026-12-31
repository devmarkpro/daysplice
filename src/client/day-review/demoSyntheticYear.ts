import type { DiscoveredDeviceV1 } from "../../contracts/index.ts";
import {
  enumerateCalendarDates,
  parseIsoDateParts,
  resolveLocalDateTimeToInstantIso,
  type ObservedIdleEventInput,
  type ObservedWindowEventInput,
} from "../../domain/index.ts";

/**
 * Deterministic multi-month / full-year (2026) invented activity generator for Demo mode.
 * Preserves `2026-03-09..2026-03-15` exclusively for `fixtures/synthetic/dense-week.v1.json`
 * and keeps `2026-03-02..2026-03-08`, `2026-03-16`, and `2026-08-10..2026-08-16` empty so
 * comparison tests and multi-horizon empty-day coverage remain realistic and deterministic.
 */
const SYNTHETIC_YEAR = 2026;

interface BlockTemplate {
  readonly startTime: string;
  readonly endTime: string;
  readonly app: string;
  readonly title: string;
}

function getUtcDayOfWeek(year: number, month: number, day: number): number {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(0, 0, 0, 0);
  return date.getUTCDay(); // 0 = Sun .. 6 = Sat
}

function isExcludedSyntheticDate(localDate: string): boolean {
  if (localDate >= "2026-03-02" && localDate <= "2026-03-16") {
    return true;
  }
  if (localDate >= "2026-08-10" && localDate <= "2026-08-16") {
    return true;
  }
  if (localDate === "2026-01-01" || localDate === "2026-12-25" || localDate === "2026-12-31") {
    return true;
  }
  return false;
}

function buildWorkstationBlocks(month: number, day: number, weekday: number): {
  readonly activeBlocks: readonly BlockTemplate[];
  readonly idleSpan: readonly [string, string] | null;
  readonly unknownBlock: BlockTemplate | null;
} {
  // Sundays are mostly empty, except DST fall-back 2026-11-01 and every 3rd Sunday for light study
  if (weekday === 0) {
    if (month === 11 && day === 1) {
      return {
        activeBlocks: [
          {
            startTime: "10:00",
            endTime: "11:15",
            app: "Notebook",
            title: "Orbit - Autumn reading notes (synthetic)",
          },
          {
            startTime: "11:15",
            endTime: "12:00",
            app: "Docs Reader",
            title: "Orbit - Reference specification (synthetic)",
          },
        ],
        idleSpan: ["12:00", "12:20"],
        unknownBlock: null,
      };
    }
    if (day % 3 === 0) {
      return {
        activeBlocks: [
          {
            startTime: "14:00",
            endTime: "15:15",
            app: "Notebook",
            title: "Orbit - Weekend study log (synthetic)",
          },
        ],
        idleSpan: null,
        unknownBlock: null,
      };
    }
    return { activeBlocks: [], idleSpan: null, unknownBlock: null };
  }

  // Saturdays: light synthetic sessions on alternate weeks
  if (weekday === 6) {
    if ((month + day) % 2 === 0) {
      return {
        activeBlocks: [
          {
            startTime: "10:00",
            endTime: "11:30",
            app: "Code Studio",
            title: "Atlas - Weekend prototype (synthetic)",
          },
          {
            startTime: "11:30",
            endTime: "12:15",
            app: "Docs Reader",
            title: "Orbit - Architecture notes (synthetic)",
          },
        ],
        idleSpan: ["12:15", "12:30"],
        unknownBlock: null,
      };
    }
    return { activeBlocks: [], idleSpan: null, unknownBlock: null };
  }

  // Weekdays vary naturally by quarter (Q1 Atlas build, Q2 Orbit research, Q3 balanced, Q4 shipping)
  const quarter = Math.floor((month - 1) / 3) + 1;
  const seed = (month * 31 + day * 7 + weekday) % 4;

  const morningEnd =
    quarter === 4 ? "12:30" : quarter === 1 ? "12:15" : quarter === 2 ? "12:00" : "11:45";
  const afternoonEnd =
    weekday === 5
      ? "15:45"
      : quarter === 4
        ? "17:15"
        : quarter === 1
          ? "16:45"
          : quarter === 2
            ? "16:30"
            : "16:15";

  const activeBlocks: BlockTemplate[] = [];

  if (quarter === 1) {
    // Q1: Atlas-heavy engineering with planning meetings
    activeBlocks.push(
      {
        startTime: "09:00",
        endTime: "09:30",
        app: weekday === 1 ? "Calendar" : "Video Call",
        title: "Atlas - Morning standup (synthetic)",
      },
      {
        startTime: "09:30",
        endTime: "11:15",
        app: "Code Studio",
        title: "Atlas - Core rollup engine (synthetic)",
      },
      {
        startTime: "11:15",
        endTime: morningEnd,
        app: "Terminal",
        title: "Atlas - Test runner (synthetic)",
      },
      {
        startTime: "13:15",
        endTime: "15:00",
        app: seed === 0 ? "Docs Reader" : "Code Studio",
        title: seed === 0 ? "Orbit - Quarterly spec (synthetic)" : "Atlas - Feature work (synthetic)",
      },
      {
        startTime: "15:00",
        endTime: afternoonEnd,
        app: seed === 3 ? "Design Canvas" : "Notebook",
        title:
          seed === 3
            ? "Wireframe sketch - unassigned (synthetic)"
            : "Orbit - Engineering notes (synthetic)",
      },
    );
  } else if (quarter === 2) {
    // Q2: Orbit research & study shift alongside Atlas maintenance
    activeBlocks.push(
      {
        startTime: "09:00",
        endTime: "09:45",
        app: "Video Call",
        title: "Orbit - Research sync (synthetic)",
      },
      {
        startTime: "09:45",
        endTime: morningEnd,
        app: "Docs Reader",
        title: "Orbit - Field study review (synthetic)",
      },
      {
        startTime: "13:00",
        endTime: "14:45",
        app: seed % 2 === 0 ? "Notebook" : "Code Studio",
        title:
          seed % 2 === 0
            ? "Orbit - Synthesis draft (synthetic)"
            : "Atlas - Maintenance patch (synthetic)",
      },
      {
        startTime: "14:45",
        endTime: afternoonEnd,
        app: seed === 1 ? "Design Canvas" : "Terminal",
        title:
          seed === 1
            ? "Layout exploration - unassigned (synthetic)"
            : "Atlas - Build verification (synthetic)",
      },
    );
  } else if (quarter === 3) {
    // Q3: Balanced Atlas + Orbit cadence
    activeBlocks.push(
      {
        startTime: "09:15",
        endTime: "11:00",
        app: "Code Studio",
        title: "Atlas - Stability improvements (synthetic)",
      },
      {
        startTime: "11:00",
        endTime: morningEnd,
        app: "Docs Reader",
        title: "Orbit - Design comparison (synthetic)",
      },
      {
        startTime: "13:00",
        endTime: "14:15",
        app: weekday === 3 ? "Video Call" : "Terminal",
        title:
          weekday === 3
            ? "Cross-team demo call (synthetic)"
            : "Atlas - Benchmark suite (synthetic)",
      },
      {
        startTime: "14:15",
        endTime: afternoonEnd,
        app: seed === 2 ? "Design Canvas" : "Notebook",
        title:
          seed === 2
            ? "Concept board - unassigned (synthetic)"
            : "Orbit - Research journal (synthetic)",
      },
    );
  } else {
    // Q4: High-focus shipping sprint
    activeBlocks.push(
      {
        startTime: "08:45",
        endTime: "09:15",
        app: "Calendar",
        title: "Release checklist review (synthetic)",
      },
      {
        startTime: "09:15",
        endTime: "11:30",
        app: "Code Studio",
        title: "Atlas - Release milestone (synthetic)",
      },
      {
        startTime: "11:30",
        endTime: morningEnd,
        app: "Terminal",
        title: "Atlas - Integration checks (synthetic)",
      },
      {
        startTime: "13:15",
        endTime: "15:15",
        app: seed === 1 ? "Video Call" : "Code Studio",
        title:
          seed === 1
            ? "Release readiness review (synthetic)"
            : "Atlas - Polish pass (synthetic)",
      },
      {
        startTime: "15:15",
        endTime: afternoonEnd,
        app: seed === 0 ? "Docs Reader" : "Terminal",
        title:
          seed === 0
            ? "Orbit - Launch documentation (synthetic)"
            : "Atlas - Verification suite (synthetic)",
      },
    );
  }

  const idleSpan: readonly [string, string] = [morningEnd, "13:00"];
  const unknownBlock: BlockTemplate | null =
    day % 5 === 0
      ? {
          startTime: afternoonEnd,
          endTime: "17:30",
          app: "Code Studio",
          title: "Unconfirmed evening check (synthetic)",
        }
      : null;

  return { activeBlocks, idleSpan, unknownBlock };
}

function buildLaptopBlocks(month: number, day: number, weekday: number): {
  readonly activeBlocks: readonly BlockTemplate[];
  readonly idleSpan: readonly [string, string] | null;
} {
  // Travel laptop used primarily on Tuesdays and Fridays
  if (weekday !== 2 && weekday !== 5) {
    return { activeBlocks: [], idleSpan: null };
  }
  const quarter = Math.floor((month - 1) / 3) + 1;
  return {
    activeBlocks: [
      {
        startTime: "10:00",
        endTime: "11:30",
        app: quarter % 2 === 1 ? "Docs Reader" : "Code Studio",
        title: "Travel session - notes (synthetic)",
      },
      {
        startTime: "13:30",
        endTime: day % 2 === 0 ? "15:00" : "14:30",
        app: "Notebook",
        title: "Travel session - outline (synthetic)",
      },
    ],
    idleSpan: ["11:30", "12:00"],
  };
}

export function generateDemoSyntheticYearEventsForDates(
  device: DiscoveredDeviceV1,
  dates: readonly string[],
  reportingTimeZone: string,
): {
  readonly windowEvents: ObservedWindowEventInput[];
  readonly idleEvents: ObservedIdleEventInput[];
} {
  const windowEvents: ObservedWindowEventInput[] = [];
  const idleEvents: ObservedIdleEventInput[] = [];

  if (device.windowBucketId === null) {
    return { windowEvents, idleEvents };
  }

  for (const localDate of dates) {
    if (isExcludedSyntheticDate(localDate)) {
      continue;
    }
    const { year, month, day } = parseIsoDateParts(localDate);
    if (year !== SYNTHETIC_YEAR) {
      continue;
    }
    const weekday = getUtcDayOfWeek(year, month, day);

    if (device.deviceId === "studio-mini") {
      // Missing idle watcher: produces Unknown spans on Tuesdays & Thursdays
      if (weekday === 2 || weekday === 4) {
        const start = resolveLocalDateTimeToInstantIso(localDate, "10:00", reportingTimeZone);
        const end = resolveLocalDateTimeToInstantIso(localDate, "10:45", reportingTimeZone);
        windowEvents.push({
          eventId: `${device.windowBucketId}:syn:${localDate}:0`,
          bucketId: device.windowBucketId,
          deviceId: device.deviceId,
          app: "Terminal",
          title: "Lab Mini - Build check (synthetic)",
          start,
          end,
        });
      }
      continue;
    }

    if (device.deviceId === "laptop-bravo") {
      const { activeBlocks, idleSpan } = buildLaptopBlocks(month, day, weekday);
      activeBlocks.forEach((block, idx) => {
        const start = resolveLocalDateTimeToInstantIso(localDate, block.startTime, reportingTimeZone);
        const end = resolveLocalDateTimeToInstantIso(localDate, block.endTime, reportingTimeZone);
        windowEvents.push({
          eventId: `${device.windowBucketId}:syn:${localDate}:${String(idx)}`,
          bucketId: device.windowBucketId ?? "",
          deviceId: device.deviceId,
          app: block.app,
          title: block.title,
          start,
          end,
        });
        if (device.afkBucketId !== null) {
          idleEvents.push({
            eventId: `${device.afkBucketId}:syn:${localDate}:active:${String(idx)}`,
            bucketId: device.afkBucketId,
            deviceId: device.deviceId,
            status: "not-afk",
            start,
            end,
          });
        }
      });
      if (idleSpan !== null && device.afkBucketId !== null) {
        idleEvents.push({
          eventId: `${device.afkBucketId}:syn:${localDate}:idle`,
          bucketId: device.afkBucketId,
          deviceId: device.deviceId,
          status: "afk",
          start: resolveLocalDateTimeToInstantIso(localDate, idleSpan[0], reportingTimeZone),
          end: resolveLocalDateTimeToInstantIso(localDate, idleSpan[1], reportingTimeZone),
        });
      }
      continue;
    }

    // workstation-alpha (default primary demo workstation)
    const { activeBlocks, idleSpan, unknownBlock } = buildWorkstationBlocks(month, day, weekday);
    activeBlocks.forEach((block, idx) => {
      const start = resolveLocalDateTimeToInstantIso(localDate, block.startTime, reportingTimeZone);
      const end = resolveLocalDateTimeToInstantIso(localDate, block.endTime, reportingTimeZone);
      windowEvents.push({
        eventId: `${device.windowBucketId}:syn:${localDate}:${String(idx)}`,
        bucketId: device.windowBucketId ?? "",
        deviceId: device.deviceId,
        app: block.app,
        title: block.title,
        start,
        end,
      });
      if (device.afkBucketId !== null) {
        idleEvents.push({
          eventId: `${device.afkBucketId}:syn:${localDate}:active:${String(idx)}`,
          bucketId: device.afkBucketId,
          deviceId: device.deviceId,
          status: "not-afk",
          start,
          end,
        });
      }
    });
    if (idleSpan !== null && device.afkBucketId !== null) {
      idleEvents.push({
        eventId: `${device.afkBucketId}:syn:${localDate}:idle`,
        bucketId: device.afkBucketId,
        deviceId: device.deviceId,
        status: "afk",
        start: resolveLocalDateTimeToInstantIso(localDate, idleSpan[0], reportingTimeZone),
        end: resolveLocalDateTimeToInstantIso(localDate, idleSpan[1], reportingTimeZone),
      });
    }
    if (unknownBlock !== null) {
      const start = resolveLocalDateTimeToInstantIso(
        localDate,
        unknownBlock.startTime,
        reportingTimeZone,
      );
      const end = resolveLocalDateTimeToInstantIso(
        localDate,
        unknownBlock.endTime,
        reportingTimeZone,
      );
      if (Date.parse(end) > Date.parse(start)) {
        windowEvents.push({
          eventId: `${device.windowBucketId}:syn:${localDate}:unknown`,
          bucketId: device.windowBucketId,
          deviceId: device.deviceId,
          app: unknownBlock.app,
          title: unknownBlock.title,
          start,
          end,
        });
      }
    }
  }

  return { windowEvents, idleEvents };
}

export function enumerateDatesInRange(startDate: string, endDate: string): string[] {
  return enumerateCalendarDates(startDate, endDate);
}
