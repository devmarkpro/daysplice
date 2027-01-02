import type { EditedTimelineSpan } from "./editedTimeline.ts";
import { isFoldedGap } from "./foldedGaps.ts";
import { formatDurationMs, formatLocalDateTimePreview } from "./format.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import { getSpanOrganization, matchesOrganizationFilter, type TimelineOrganizationFilter } from "./organization.ts";
import type { dayOverview } from "./reviewOverview.ts";
import { isWatcherSeam, reviewLabel, type ReviewMember, type SessionFeedItem, type SessionGapPart } from "./reviewSessions.ts";
import { getLocalDayRange } from "./timeZone.ts";

export type DayOverview<T extends EditedTimelineSpan> = NonNullable<ReturnType<typeof dayOverview<T>>>;

/** A row of the **Sessions** or folded **Intervals** list on the strip, with the index of its first span. */
export interface DayStripRow {
  readonly kind: "session" | "gap" | "interval";
  readonly startMs: number;
  readonly endMs: number;
  readonly first: number;
  /** A kept watcher seam still gets no keyboard stop. */
  readonly seam?: boolean;
}

/**
 * The rows of the folded **Intervals** list, in the order the list shows them: one row per shown span.
 * Kept watcher seams keep `seam: true` so keyboard stops match the unfolded strip.
 */
export function intervalStripRows(
  spans: readonly EditedTimelineSpan[],
  foldBelowMs: number,
): DayStripRow[] {
  const rows: DayStripRow[] = [];
  spans.forEach((span, index) => {
    if (isFoldedGap(span, foldBelowMs)) return;
    rows.push({
      kind: "interval",
      startMs: parseIsoInstantMs(span.start),
      endMs: parseIsoInstantMs(span.end),
      first: index,
      seam: isWatcherSeam(span),
    });
  });
  return rows;
}

/**
 * The rows of the folded **Sessions** list, in the order the list shows them. A Work Block can slice a
 * capture, so a session's extent comes from its own members rather than from whole spans.
 */
export function sessionStripRows(
  feed: readonly SessionFeedItem<{ readonly first: number; readonly members: readonly ReviewMember[] }>[],
): DayStripRow[] {
  return feed.flatMap((item): DayStripRow[] => {
    if (item.kind === "gap") {
      return [{ kind: "gap", startMs: parseIsoInstantMs(item.start), endMs: parseIsoInstantMs(item.end),
        first: item.storyEnd - item.members.length }];
    }
    const { first, members } = item.group;
    if (members.length === 0) return [];
    return [{
      kind: "session",
      startMs: Math.min(...members.map((member) => parseIsoInstantMs(member.span.start))),
      endMs: Math.max(...members.map((member) => parseIsoInstantMs(member.span.end))),
      first,
    }];
  });
}

/** Something a person can point at on the Day strip. */
export interface DayStripTarget {
  readonly kind: "interval" | "session" | "gap" | "uncovered";
  /** Position on the strip, as fractions of its width. */
  readonly from: number;
  readonly to: number;
  readonly startMs: number;
  readonly endMs: number;
  /** The span a jump lands on: the interval itself, the row's first span or the activity a stretch leads to. */
  readonly spanIndex: number;
  /** The instant a jump lands on, always inside the span at `spanIndex`. */
  readonly landMs: number;
  /** The index of the interval, or of the row among `rows`, or -1 for an uncovered stretch. */
  readonly row: number;
  /** Where an uncovered stretch leads. */
  readonly leadsTo: "first" | "next" | "last" | null;
}

export interface DayStrip {
  readonly targets: readonly DayStripTarget[];
  /** Indexes into `targets` that the keyboard steps through: every interval or row except watcher seams. */
  readonly stops: readonly number[];
  /** The target under a point on the strip. */
  targetAt(fraction: number): number;
  /** The keyboard stop that holds an instant, or the first one after it. */
  stopAt(instantMs: number): number;
  /** The keyboard stop for a target. An uncovered stretch uses the activity it leads to. */
  stopFor(target: number): number;
  /** The first stop at or after the next label, or at or after the previous one that moves at least one stop. */
  stepByLabel(stop: number, direction: 1 | -1): number;
}

/**
 * Turns the overview into ordered targets: one per interval, or one per session and gap separator when
 * `rows` holds the **Sessions** list. Every stretch that no span covers becomes an uncovered target,
 * including before the first and after the last activity. A short gap that the list folds away without
 * a separator belongs to the row after it, as a jump into it lands there.
 * Positions come from instants, so a boundary never rounds into the neighbouring target.
 */
export function dayStripTargets<T extends EditedTimelineSpan>(
  overview: DayOverview<T>,
  rows?: readonly DayStripRow[],
): DayStrip {
  const { startMs: stripStartMs, endMs: stripEndMs, segments, ticks } = overview;
  const extent = stripEndMs - stripStartMs;
  const fraction = (instantMs: number) => (instantMs - stripStartMs) / extent;
  const spanBounds = segments.map(({ span }) => [parseIsoInstantMs(span.start), parseIsoInstantMs(span.end)] as const);
  // Folded time is recorded but has no row, like a sub-second gap the Sessions list leaves out. Chains of
  // touching spans find where it begins and ends, so the rest of a stretch still reads as nothing recorded.
  const endAfter = new Map<number, number>();
  const startBefore = new Map<number, number>();
  for (const [from, to] of spanBounds) {
    if (to <= from) continue;
    endAfter.set(from, Math.max(endAfter.get(from) ?? to, to));
    startBefore.set(to, Math.min(startBefore.get(to) ?? from, from));
  }
  /** The end of the recorded time that continues from `fromMs`, without passing `limitMs`. */
  function recordedUntil(fromMs: number, limitMs: number) {
    let at = fromMs;
    for (let next = endAfter.get(at); next !== undefined && next > at && next <= limitMs; next = endAfter.get(at)) at = next;
    return at;
  }
  /** The start of the recorded time that leads up to `toMs`, without passing `limitMs`. */
  function recordedSince(toMs: number, limitMs: number) {
    let at = toMs;
    for (let previous = startBefore.get(at); previous !== undefined && previous < at && previous >= limitMs; previous = startBefore.get(at)) at = previous;
    return at;
  }
  const items = rows
    ? rows.map((row, index) => ({ ...row, row: index, seam: row.seam ?? false }))
    : segments.map(({ span }, index) => ({
        kind: "interval" as const,
        startMs: spanBounds[index]?.[0] ?? 0,
        endMs: spanBounds[index]?.[1] ?? 0,
        first: index,
        row: index,
        seam: isWatcherSeam(span),
      }));

  const targets: DayStripTarget[] = [];
  const stops: number[] = [];
  let cursorMs = stripStartMs;
  for (const item of items) {
    let startMs = item.startMs;
    if (rows && startMs > cursorMs) {
      // Folded time that leads up to this row belongs to it, as a jump into it lands here. Folded time
      // before a real hole stays with the previous row, and the hole reads as nothing recorded.
      startMs = recordedSince(startMs, cursorMs);
      const previous = targets.at(-1);
      const extendedMs = previous && startMs > cursorMs ? recordedUntil(cursorMs, startMs) : cursorMs;
      if (previous && extendedMs > cursorMs) {
        targets[targets.length - 1] = { ...previous, endMs: extendedMs, to: fraction(extendedMs) };
        cursorMs = extendedMs;
      }
    }
    if (startMs > cursorMs) {
      targets.push({ kind: "uncovered", from: fraction(cursorMs), to: fraction(startMs), startMs: cursorMs,
        endMs: startMs, spanIndex: item.first, landMs: item.startMs, row: -1,
        leadsTo: targets.length === 0 ? "first" : "next" });
    }
    if (!item.seam) stops.push(targets.length);
    targets.push({ kind: item.kind, from: fraction(startMs), to: fraction(item.endMs), startMs, endMs: item.endMs,
      spanIndex: item.first, landMs: item.startMs, row: item.row, leadsTo: null });
    cursorMs = Math.max(cursorMs, item.endMs);
  }
  // The padding after the end leads to the last row. A Work Block can slice the last capture into several
  // sessions, so in Sessions it lands on the final slice rather than on the capture's own start.
  const lastRow = rows ? targets.findLast((target) => target.kind !== "uncovered") : undefined;
  const lastIndex = lastRow?.spanIndex ?? segments.length - 1;
  const lastLandMs = lastRow?.landMs ?? spanBounds[lastIndex]?.[0];
  if (cursorMs < stripEndMs && lastLandMs !== undefined) {
    targets.push({ kind: "uncovered", from: fraction(cursorMs), to: 1, startMs: cursorMs, endMs: stripEndMs,
      spanIndex: lastIndex, landMs: lastLandMs, row: -1, leadsTo: "last" });
  }

  function targetAt(at: number) {
    const instantMs = stripStartMs + extent * Math.min(1, Math.max(0, at));
    let low = 0;
    let high = targets.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if ((targets[middle]?.startMs ?? Infinity) <= instantMs) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  function stopAt(instantMs: number) {
    const holding = stops.findIndex((index) => (targets[index]?.endMs ?? -Infinity) > instantMs);
    return holding >= 0 ? holding : Math.max(0, stops.length - 1);
  }

  function stopFor(target: number) {
    const item = targets[target];
    if (!item) return 0;
    if (item.kind !== "uncovered") {
      const exact = stops.indexOf(target);
      if (exact >= 0) return exact;
    }
    return stopAt(item.kind === "uncovered" ? item.landMs : item.endMs);
  }

  const labelMs = [...ticks.map((tick) => stripStartMs + tick.from * extent), stripEndMs];
  const firstStopFrom = (instantMs: number) => {
    const found = stops.findIndex((index) => (targets[index]?.startMs ?? -Infinity) >= instantMs);
    return found >= 0 ? found : stops.length - 1;
  };
  function stepByLabel(stop: number, direction: 1 | -1) {
    const startMs = targets[stops[stop] ?? -1]?.startMs ?? stripStartMs;
    // Labels past the current start, nearest first. A label with no stop of its own, or one that lands on the
    // same stop, is skipped, so each press moves at least one stop when there is one to move to.
    const labels = direction === 1
      ? labelMs.filter((ms) => ms > startMs)
      : labelMs.filter((ms) => ms < startMs).reverse();
    for (const ms of labels) {
      const candidate = firstStopFrom(ms);
      if (direction === 1 ? candidate > stop : candidate < stop) return candidate;
    }
    return direction === 1 ? Math.max(0, stops.length - 1) : 0;
  }

  return { targets, stops, targetAt, stopAt, stopFor, stepByLabel };
}

/** What a session or gap row shows on the strip. */
export type DayStripRowSummary =
  | {
      readonly kind: "session";
      readonly label?: string | undefined;
      readonly tools: readonly { readonly span: EditedTimelineSpan }[];
      readonly categories: readonly { readonly span: EditedTimelineSpan }[];
      readonly totals: { readonly active: number; readonly matching: number };
      readonly firstSpan: EditedTimelineSpan;
    }
  | { readonly kind: "gap"; readonly parts: readonly SessionGapPart[] };

export interface DayStripReadout {
  readonly title: string;
  /** Project and category, or an entry's kind. Empty for gaps and uncovered stretches. */
  readonly detail: string;
  readonly time: string;
  readonly outsideFilter: boolean;
  /** What a click or Enter does, or an empty string after a tap. */
  readonly hint: string;
  /** The same description in one line for `aria-valuetext`. */
  readonly spoken: string;
}

export interface DescribeStripOptions {
  readonly zone: string;
  /** The strip's own local date, so a time on another day shows its date and a repeated hour its occurrence. */
  readonly localDate: string;
  readonly filter: TimelineOrganizationFilter;
  readonly names: { readonly categories: ReadonlyMap<string, string>; readonly projects: ReadonlyMap<string, string> };
  /** How the person reached the target, which decides the hint. */
  readonly input: "pointer" | "keyboard" | "touch";
  /** The strip can select a stretch, so the pointer hint mentions dragging. */
  readonly selectable?: boolean;
}

const GAP_NAMES = { idle: "Idle", unknown: "Unknown" } as const;
const UNCOVERED_TITLES = { first: "Before the first activity", next: "Nothing recorded", last: "After the last activity" } as const;
const UNCOVERED_HINTS = { first: "the first activity", next: "the next activity", last: "the last activity" } as const;

/** Project first, then category, as the Sessions headers and Find time read. */
function organizationText(span: EditedTimelineSpan, names: DescribeStripOptions["names"]) {
  const { categoryId, projectId } = getSpanOrganization(span);
  const parts = [projectId && names.projects.get(projectId), categoryId && names.categories.get(categoryId)]
    .filter((part): part is string => !!part);
  return parts.length ? parts.join(" · ") : "Unassigned";
}

const isActivity = (span: EditedTimelineSpan) => span.kind === "active" || span.kind === "manual-entry";

/**
 * A clock time on the strip, rounded down to the minute. A glance needs minutes: the duration carries the
 * precision, and the list keeps exact seconds. A repeated hour or another day says which one it is, and the
 * end of a stretch at midnight reads 24:00, as the list shows it.
 */
export function stripClock(instantMs: number, zone: string, localDate: string, edge: "start" | "end" = "start") {
  const iso = new Date(Math.floor(instantMs / 60_000) * 60_000).toISOString();
  return edge === "end"
    ? formatLocalDateTimePreview(iso, zone, localDate, { isRangeEnd: true, rangeEndIso: getLocalDayRange(localDate, zone).end })
    : formatLocalDateTimePreview(iso, zone, localDate);
}

/**
 * Builds the readout for a target. The visible card and the screen reader text come from the same
 * values, so they can't drift apart. It names apps, sites and entries only, never window titles or URLs.
 */
export function describeStripTarget(
  target: DayStripTarget,
  spans: readonly EditedTimelineSpan[],
  options: DescribeStripOptions,
  row?: DayStripRowSummary,
): DayStripReadout {
  const { zone, localDate, filter, names, input } = options;
  const intervalSpan = target.kind === "interval" && !row ? spans[target.spanIndex] : undefined;
  const displayStartMs = intervalSpan ? parseIsoInstantMs(intervalSpan.start) : target.startMs;
  const displayEndMs = intervalSpan ? parseIsoInstantMs(intervalSpan.end) : target.endMs;
  const range = `${stripClock(displayStartMs, zone, localDate)} – ${stripClock(displayEndMs, zone, localDate, "end")}`;
  let title = "";
  let detail = "";
  let length = formatDurationMs(intervalSpan ? intervalSpan.durationMs : target.endMs - target.startMs);
  let outsideFilter = false;
  if (target.kind === "uncovered") {
    title = UNCOVERED_TITLES[target.leadsTo ?? "next"];
  } else if (row?.kind === "gap") {
    title = row.parts.map((part) => `${GAP_NAMES[part.kind]} ${formatDurationMs(part.durationMs)}`).join(" · ");
  } else if (row?.kind === "session") {
    const lead = row.tools[0]?.span ?? row.firstSpan;
    const more = row.tools.length - 1;
    title = row.label || (more > 0 ? `${reviewLabel(lead)} + ${String(more)} more` : reviewLabel(lead));
    if (isActivity(lead)) {
      detail = organizationText(row.categories[0]?.span ?? lead, names);
      outsideFilter = row.totals.matching === 0;
    }
    if (row.totals.active > 0 && row.totals.active !== target.endMs - target.startMs) {
      length = `${formatDurationMs(row.totals.active)} active`;
    }
  } else if (intervalSpan) {
    title = reviewLabel(intervalSpan);
    if (intervalSpan.kind === "manual-entry") detail = `Manual entry · ${organizationText(intervalSpan, names)}`;
    else if (intervalSpan.kind === "active") detail = organizationText(intervalSpan, names);
    outsideFilter = isActivity(intervalSpan) && !matchesOrganizationFilter(intervalSpan, filter);
  }
  // The padded stretch after the last activity can be in the future, so it gives no duration.
  const time = target.leadsTo === "last" ? range : `${range} · ${length}`;
  const action = input === "keyboard" ? "Press Enter to jump" : "Click to jump";
  const jump = target.leadsTo ? `${action} to ${UNCOVERED_HINTS[target.leadsTo]}` : action;
  const hint = input === "touch" ? "" : input === "pointer" && options.selectable ? `${jump}, drag to select` : jump;
  const spoken = [title, time.replace(" – ", " to ").replaceAll(" · ", ", "), detail, outsideFilter ? "outside the filter" : ""]
    .filter(Boolean).join(", ");
  return { title, detail, time, outsideFilter, hint, spoken };
}
