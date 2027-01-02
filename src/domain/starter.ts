import { COMPLETED_WORK_DELAY_MS } from "./autopilot.ts";
import type { StarterRequest } from "../contracts/aiCatalog.ts";
import { catalogNameKey } from "./aiCatalog.ts";
import type { CatalogGroupTarget } from "./aiPacket.ts";
import { addCalendarDays, formatLocalDateInTimeZone, getLocalDayRange } from "./timeZone.ts";

type Choice = StarterRequest["choices"][number];
interface Range { start: string; end: string }
type Match = Range & Record<Choice["field"], Choice | null | undefined>;

export function starterWeek(today: string, zone: string) {
  return { start: getLocalDayRange(addCalendarDays(today, -7), zone).start, end: getLocalDayRange(today, zone).start };
}

export function checkStarterRange(scope: Range, now: number, zone: string) {
  const first = formatLocalDateInTimeZone(Date.parse(scope.start), zone);
  const last = formatLocalDateInTimeZone(Date.parse(scope.end), zone);
  if (first >= last || last > formatLocalDateInTimeZone(now, zone) || first < addCalendarDays(last, -7) ||
    getLocalDayRange(first, zone).start !== scope.start || getLocalDayRange(last, zone).start !== scope.end) {
    throw new RangeError("Choose up to seven completed local days.");
  }
  return first;
}

/** A disagreement blocks just the disputed field. A third vote cannot revive it. */
export function matchStarterGroups(groups: ReadonlyMap<string, CatalogGroupTarget>, choices: Choice[],
  protectedRanges: readonly Range[], existing: (choice: Choice) => boolean, now: number) {
  const byRange = new Map<string, Match>();
  for (const choice of choices) {
    const intervals = groups.get(choice.group)?.intervals ?? [];
    for (const { start, end, missingProject, missingCategory } of intervals) {
      if (Date.parse(end) > now - COMPLETED_WORK_DELAY_MS) continue;
      if (!(choice.field === "project" ? missingProject : missingCategory)) continue;
      const key = `${start}/${end}`;
      const match: Match = byRange.get(key) ?? { start, end, project: undefined, category: undefined };
      const prior = match[choice.field];
      if (prior === undefined) match[choice.field] = choice;
      else if (prior && catalogNameKey(prior.name) !== catalogNameKey(choice.name)) match[choice.field] = null;
      byRange.set(key, match);
    }
  }
  const candidates = [...byRange.values()].sort((a, b) => a.start.localeCompare(b.start));
  let furthestEnd = "";
  const safe = candidates.filter(({ start, end }, i) => {
    const overlap = furthestEnd > start || (candidates[i + 1]?.start ?? end) < end;
    if (end > furthestEnd) furthestEnd = end;
    return !overlap && !protectedRanges.some((other) => other.start < end && other.end > start);
  });
  const supported = new Set(choices.filter((choice) => {
    const name = catalogNameKey(choice.name);
    return existing(choice) || safe.filter((m) => catalogNameKey(m[choice.field]?.name ?? "") === name).length >= 2;
  }));
  for (const match of safe) {
    if (match.category && !supported.has(match.category)) match.category = null;
    if (match.project && !supported.has(match.project)) match.project = null;
  }
  return safe.filter((match) => match.project || match.category).slice(0, 60);
}
