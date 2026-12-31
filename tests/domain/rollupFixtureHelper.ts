import {
  assembleLongRangeRollup,
  createDefaultGlobalCategories,
  getLocalDayRange,
  type DailyRollupFacts,
  type Project,
  type ResolvedLongRangeBounds,
} from "../../src/domain/index.ts";

export interface RollupFixtureItem {
  readonly proj: string | null;
  readonly cat: string | null;
  readonly ms: number;
}

const FIXTURE_NOW_ISO = "2026-03-01T00:00:00.000Z";

export const ROLLUP_FIXTURE_PROJECTS: readonly Project[] = [
  {
    id: "proj-atlas",
    name: "Atlas",
    color: "teal",
    archivedAt: null,
    createdAt: FIXTURE_NOW_ISO,
    updatedAt: FIXTURE_NOW_ISO,
  },
  {
    id: "proj-orbit",
    name: "Orbit",
    color: "indigo",
    archivedAt: null,
    createdAt: FIXTURE_NOW_ISO,
    updatedAt: FIXTURE_NOW_ISO,
  },
];

export const ROLLUP_FIXTURE_CATEGORIES = createDefaultGlobalCategories(FIXTURE_NOW_ISO);

export function buildRollupTestFixture(
  bounds: ResolvedLongRangeBounds,
  reportingTimeZone: string,
  activeByDate: Readonly<Record<string, readonly RollupFixtureItem[]>>,
  unknownByDate: Readonly<Record<string, number>> = {},
  partialDates: ReadonlySet<string> = new Set(),
) {
  const dailyFacts: DailyRollupFacts[] = bounds.dates.map((localDate) => {
    const dayRange = getLocalDayRange(localDate, reportingTimeZone);
    const items = activeByDate[localDate] ?? [];
    const cells = items.map((item, idx) => ({
      entryKind: "active" as const,
      projectId: item.proj,
      categoryId: item.cat,
      attributionKind: "app" as const,
      attributionKey: `app:Tool-${String(idx + 1)}`,
      attributionLabel: `Tool-${String(idx + 1)}`,
      viaApps: [] as readonly string[],
      durationMs: item.ms,
    }));
    const isPartial = partialDates.has(localDate);
    const unknownMs = unknownByDate[localDate] ?? (isPartial ? 900_000 : 0);
    return {
      localDate,
      start: dayRange.start,
      end: dayRange.end,
      rangeDurationMs: dayRange.durationMs,
      watcherState: "ok",
      incompleteRanges: isPartial
        ? [
            {
              watcher: "window",
              bucketId: "b-win",
              start: dayRange.start,
              end: dayRange.end,
              reason: "request-budget-exceeded",
            },
          ]
        : [],
      webIncompleteRanges: [],
      observed: { idleMs: 0, unknownMs, hiddenMs: 0, cells },
      edited: { idleMs: 0, unknownMs, hiddenMs: 0, cells },
    };
  });

  return assembleLongRangeRollup({
    basis: "edited",
    reportingTimeZone,
    bounds,
    dailyFacts,
    deviceWindowWatcher: "present",
    projects: ROLLUP_FIXTURE_PROJECTS,
    categories: ROLLUP_FIXTURE_CATEGORIES,
    filter: { projectId: null, categoryId: null },
  });
}
