import {
  computeRulesetDryRunDiff,
  validateAssignmentRuleset,
  type AssignmentRuleDraftInput,
  type RulesetPreviewResult,
} from "./assignmentRules.ts";
import {
  reconstructEditedTimeline,
  type HiddenTimelineSpan,
  type SavedTimelineEntry,
} from "./editedTimeline.ts";
import type { Category, Project, SpanFieldOverride } from "./organization.ts";
import type { CapturedWorkBlock } from "./workBlocks.ts";
import {
  reconstructObservedTimeline,
  type ObservedIdleEventInput,
  type ObservedTimelineQuery,
  type ObservedUncertainRangeInput,
  type ObservedWebEventInput,
  type ObservedWindowEventInput,
} from "./reconstruct.ts";

import {
  addCalendarDays,
  formatLocalDateInTimeZone,
  getLocalDayRange,
  getLocalDayStartMs,
  isValidIsoDate,
} from "./timeZone.ts";
import { compareLexicographically } from "./isoInstant.ts";
import { getLocalWeekRange } from "./weeklyTimeline.ts";

export const MAX_RULES_PREVIEW_RANGE_DAYS = 14;
export const MAX_RULES_PREVIEW_RANGE_MS = MAX_RULES_PREVIEW_RANGE_DAYS * 24 * 60 * 60_000;

export type RulesPreviewScope = "day" | "week" | "custom";

export type RulesPreviewRangeQuery =
  | { readonly kind: "local-day"; readonly deviceId: string; readonly localDate: string }
  | {
      readonly kind: "half-open-range";
      readonly deviceId: string;
      readonly start: string;
      readonly end: string;
    };

export type BuildRulesPreviewRangeResult =
  | { readonly ok: true; readonly query: RulesPreviewRangeQuery }
  | { readonly ok: false; readonly message: string };

/**
 * Pure helper constructing a bounded read-only dry-run preview query for the chosen sample scope.
 * Enforces the server's default 14-day (336-hour) maximum range cap including DST transitions.
 */
export function buildRulesPreviewRangeQuery(input: {
  readonly scope: RulesPreviewScope;
  readonly deviceId: string;
  readonly selectedDate: string;
  readonly reportingTimeZone: string;
  readonly customStartDate?: string;
  readonly customEndDate?: string;
}): BuildRulesPreviewRangeResult {
  if (input.scope === "day") {
    if (!isValidIsoDate(input.selectedDate)) {
      return { ok: false, message: "Choose a valid date for the preview range." };
    }
    return {
      ok: true,
      query: {
        kind: "local-day",
        deviceId: input.deviceId,
        localDate: input.selectedDate,
      },
    };
  }

  if (input.scope === "week") {
    if (!isValidIsoDate(input.selectedDate)) {
      return { ok: false, message: "Choose a valid date for the preview week." };
    }
    const week = getLocalWeekRange(input.selectedDate, input.reportingTimeZone);
    return {
      ok: true,
      query: {
        kind: "half-open-range",
        deviceId: input.deviceId,
        start: week.start,
        end: week.end,
      },
    };
  }

  const startDate = input.customStartDate ?? "";
  const endDate = input.customEndDate ?? "";
  if (!isValidIsoDate(startDate) || !isValidIsoDate(endDate)) {
    return { ok: false, message: "Choose valid start and end dates for the preview range." };
  }
  if (endDate < startDate) {
    return { ok: false, message: "Preview end date must be on or after start date." };
  }

  const startRange = getLocalDayRange(startDate, input.reportingTimeZone);
  const endRange = getLocalDayRange(endDate, input.reportingTimeZone);
  const spanMs = endRange.endMs - startRange.startMs;
  if (spanMs > MAX_RULES_PREVIEW_RANGE_MS) {
    return {
      ok: false,
      message: `Preview sample range cannot exceed ${String(MAX_RULES_PREVIEW_RANGE_DAYS)} days (336 hours).`,
    };
  }

  return {
    ok: true,
    query: {
      kind: "half-open-range",
      deviceId: input.deviceId,
      start: startRange.start,
      end: endRange.end,
    },
  };
}

/**
 * Pure read-only dry-run preview comparing the current active ruleset against a candidate
 * ruleset over the supplied evidence and existing manual edits/overrides. Writes nothing.
 */
export function previewAssignmentRuleset(input: {
  readonly query: ObservedTimelineQuery;
  readonly windowEvents: readonly ObservedWindowEventInput[];
  readonly idleEvents: readonly ObservedIdleEventInput[];
  readonly webEvents?: readonly ObservedWebEventInput[];
  readonly uncertainIdleRanges?: readonly ObservedUncertainRangeInput[];
  readonly currentRules: readonly AssignmentRuleDraftInput[];
  readonly candidateRules: readonly AssignmentRuleDraftInput[];
  readonly entries: readonly SavedTimelineEntry[];
  readonly hiddenSpans: readonly HiddenTimelineSpan[];
  readonly fieldOverrides: readonly SpanFieldOverride[];
  readonly workBlocks?: readonly CapturedWorkBlock[];
  readonly projects?: readonly Project[];
  readonly categories?: readonly Category[];
  readonly maxExamples?: number;
}): RulesetPreviewResult {
  const validation = validateAssignmentRuleset(
    input.candidateRules,
    input.projects !== undefined || input.categories !== undefined
      ? {
          ...(input.projects !== undefined ? { projects: input.projects } : {}),
          ...(input.categories !== undefined ? { categories: input.categories } : {}),
        }
      : undefined,
  );

  const beforeObserved = reconstructObservedTimeline({
    query: input.query,
    windowEvents: input.windowEvents,
    idleEvents: input.idleEvents,
    ...(input.webEvents !== undefined ? { webEvents: input.webEvents } : {}),
    ...(input.uncertainIdleRanges !== undefined
      ? { uncertainIdleRanges: input.uncertainIdleRanges }
      : {}),
    rules: input.currentRules,
  });

  const beforeEdited = reconstructEditedTimeline({
    deviceId: input.query.deviceId,
    observed: beforeObserved,
    entries: input.entries,
    hiddenSpans: input.hiddenSpans,
    fieldOverrides: input.fieldOverrides,
    ...(input.workBlocks !== undefined ? { workBlocks: input.workBlocks } : {}),
  });

  const afterObserved = reconstructObservedTimeline({
    query: input.query,
    windowEvents: input.windowEvents,
    idleEvents: input.idleEvents,
    ...(input.webEvents !== undefined ? { webEvents: input.webEvents } : {}),
    ...(input.uncertainIdleRanges !== undefined
      ? { uncertainIdleRanges: input.uncertainIdleRanges }
      : {}),
    rules: input.candidateRules,
  });

  const afterEdited = reconstructEditedTimeline({
    deviceId: input.query.deviceId,
    observed: afterObserved,
    entries: input.entries,
    hiddenSpans: input.hiddenSpans,
    fieldOverrides: input.fieldOverrides,
    ...(input.workBlocks !== undefined ? { workBlocks: input.workBlocks } : {}),
  });

  return computeRulesetDryRunDiff({
    validation,
    candidateRules: input.candidateRules,
    beforeActiveSpans: beforeEdited.spans.filter((span) => span.kind === "active"),
    afterActiveSpans: afterEdited.spans.filter((span) => span.kind === "active"),
    afterObservedActiveSpans: afterObserved.spans.filter((span) => span.kind === "active"),
    ...(input.maxExamples !== undefined ? { maxExamples: input.maxExamples } : {}),
  });
}

/**
 * Chooses the day a rule preview starts on. A range view is usually anchored to its first day, which
 * may have no activity, so prefer the reviewed day when it has some and otherwise the latest day that does.
 */
export function chooseRulesPreviewDate(reviewDate: string, datesWithActivity: readonly string[]): string {
  if (datesWithActivity.length === 0 || datesWithActivity.includes(reviewDate)) {
    return reviewDate;
  }
  return datesWithActivity.reduce((latest, date) => (date > latest ? date : latest));
}

/** Local dates whose daily totals include active time, in the order given. */
export function listDatesWithActiveTotals(
  byDay: readonly { readonly localDate: string; readonly totalActiveMs: number }[],
): readonly string[] {
  return byDay.filter((day) => day.totalActiveMs > 0).map((day) => day.localDate);
}

/**
 * Local dates touched by active or manual time, in order. A span that runs past midnight counts for
 * every day it covers.
 */
export function listLocalDatesWithActivity(
  spans: readonly { readonly kind: string; readonly start: string; readonly end: string }[],
  zone: string,
): readonly string[] {
  const dates = new Set<string>();
  for (const span of spans) {
    if (span.kind !== "active" && span.kind !== "manual-entry") continue;
    const endMs = Date.parse(span.end);
    let date = formatLocalDateInTimeZone(Date.parse(span.start), zone);
    while (getLocalDayStartMs(date, zone) < endMs) {
      dates.add(date);
      date = addCalendarDays(date, 1);
    }
  }
  return [...dates].sort(compareLexicographically);
}
