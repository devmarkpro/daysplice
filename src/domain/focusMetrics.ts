import { reviewContinuity, SUB_SECOND_FLICKER_MS } from "./reviewContinuity.ts";
import { formatDurationMs, formatShortLocalDateLabel } from "./format.ts";
import { compareLexicographically, parseIsoInstantMs } from "./isoInstant.ts";
import type { Category, Project } from "./organization.ts";
import {
  hasMissingCoverage,
  partitionReportRangeIntoTimeBins,
  type HeatmapBinMinutes,
  type HeatmapCellStatus,
  type HeatmapTimeSlot,
} from "./reportPatterns.ts";
import type {
  ReportCoverageSpan,
  ReportDailyRow,
  ReportSourceInterval,
} from "./reports.ts";
import {
  formatLocalDateInTimeZone,
  getLocalDayRange,
  getZonedDateTimeParts,
} from "./timeZone.ts";

export type FocusCategoryRole = "focus" | "neutral" | "distraction";
export type FocusContextBasis = "category" | "category-and-project" | "app-or-site";
export type FocusScoreBand = "low" | "mid" | "high";
export type FocusTransitionKind = "context-change" | "distraction";
export type FocusTransitionReason =
  | "sustained-change"
  | "brief-detour"
  | "brief-switch"
  | "distraction-category";
export type FocusDayObservationState = "complete" | "partial" | "empty" | "missing";

export interface FocusBandLabels {
  readonly low: string;
  readonly mid: string;
  readonly high: string;
}

export interface FocusMetricSettings {
  /** Visits shorter than this many seconds are window flicker inside the run they interrupt; 0 turns it off. */
  readonly passThroughMaxSeconds: number;
  readonly briefSwitchMaxMinutes: number;
  readonly idleBreakMinMinutes: number;
  readonly focusRunMinMinutes: number;
  readonly contextBasis: FocusContextBasis;
  readonly categoryRoles: Readonly<Record<string, FocusCategoryRole>>;
  readonly bandLabels: FocusBandLabels;
}

export interface FocusCountingExample {
  readonly id: string;
  readonly title: string;
  readonly sequence: string;
  readonly contextChanges: number;
  readonly distractions: number;
  readonly explanation: string;
}

export interface FocusContextRun {
  readonly id: string;
  readonly contextKey: string;
  readonly contextLabel: string;
  readonly categoryId: string | null;
  readonly projectId: string | null;
  readonly role: FocusCategoryRole;
  readonly localDate: string;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly intervalIds: readonly string[];
  readonly primaryIntervalId: string;
}

export interface FocusTransition {
  readonly id: string;
  readonly kind: FocusTransitionKind;
  readonly reason: FocusTransitionReason;
  readonly reasonLabel: string;
  readonly localDate: string;
  readonly cellKey: string;
  readonly at: string;
  readonly gapMs: number;
  readonly fromContextLabel: string;
  readonly fromCategoryId: string | null;
  readonly fromDurationMs: number;
  readonly fromIntervalId: string;
  readonly toContextLabel: string;
  readonly toCategoryId: string | null;
  readonly toDurationMs: number;
  readonly toIntervalId: string;
  readonly returnedToContextLabel: string | null;
}

export interface FocusHeatmapCell {
  readonly cellKey: string;
  readonly localDate: string;
  readonly dayIndex: number;
  readonly slotIndex: number;
  readonly rangeLabel: string;
  readonly binDurationMs: number;
  readonly dstSkipped: boolean;
  readonly dstRepeated: boolean;
  readonly activeMs: number;
  readonly scoredMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly seamUnknownMs: number;
  readonly status: HeatmapCellStatus;
  readonly focusScore: number | null;
  readonly band: FocusScoreBand | null;
  readonly bandLabel: string | null;
  readonly dominantContextLabel: string | null;
  readonly dominantContextSharePercent: number;
  readonly contextChanges: number;
  readonly distractions: number;
  readonly transitionIds: readonly string[];
  readonly intervalIds: readonly string[];
}

export interface FocusDailySummary {
  readonly localDate: string;
  readonly observationState: FocusDayObservationState;
  readonly activeMs: number;
  readonly scoredMs: number;
  readonly idleMs: number;
  readonly unknownMs: number;
  readonly focusScore: number | null;
  readonly band: FocusScoreBand | null;
  readonly bandLabel: string | null;
  readonly contextChanges: number;
  readonly distractions: number;
  readonly contextChangesPlot: number | null;
  readonly distractionsPlot: number | null;
  readonly deepFocusRunCount: number;
  readonly longestRunMs: number;
  readonly transitionIds: readonly string[];
}

export interface FocusTraceableSummary {
  readonly id: string;
  readonly label: string;
  readonly text: string;
  readonly localDate: string | null;
  readonly transitionIds: readonly string[];
  readonly intervalId: string | null;
}

export interface FocusIncompleteRangeInput {
  readonly start: string;
  readonly end: string;
}

export interface FocusAnalysisModel {
  readonly settings: FocusMetricSettings;
  readonly binMinutes: HeatmapBinMinutes;
  readonly reportingTimeZone: string;
  readonly days: readonly string[];
  readonly slots: readonly HeatmapTimeSlot[];
  readonly cells: readonly FocusHeatmapCell[];
  readonly populatedCells: readonly FocusHeatmapCell[];
  readonly daily: readonly FocusDailySummary[];
  readonly runs: readonly FocusContextRun[];
  readonly deepFocusRuns: readonly FocusContextRun[];
  readonly longestFocusRun: FocusContextRun | null;
  readonly transitions: readonly FocusTransition[];
  readonly totalActiveMs: number;
  readonly totalIdleMs: number;
  readonly totalUnknownMs: number;
  readonly totalFocusTaggedMs: number;
  readonly totalDistractionTaggedMs: number;
  readonly totalContextChanges: number;
  readonly totalDistractions: number;
  readonly sameContextSwitchCount: number;
  readonly hasUnassignedActiveTime: boolean;
  readonly scoredActiveMs: number;
  readonly overallFocusScore: number | null;
  readonly overallBand: FocusScoreBand | null;
  readonly overallBandLabel: string | null;
  readonly summaries: readonly FocusTraceableSummary[];
}

export const DEFAULT_FOCUS_BAND_LABELS: FocusBandLabels = {
  low: "Fragmented",
  mid: "Mixed",
  high: "Steady focus",
};

export const DEFAULT_FOCUS_METRIC_SETTINGS: FocusMetricSettings = {
  // Day sessions collapse the same sub-second captures into flicker groups.
  passThroughMaxSeconds: SUB_SECOND_FLICKER_MS / 1000,
  briefSwitchMaxMinutes: 3,
  idleBreakMinMinutes: 5,
  focusRunMinMinutes: 20,
  contextBasis: "category",
  categoryRoles: {},
  bandLabels: DEFAULT_FOCUS_BAND_LABELS,
};

export const FOCUS_COUNTING_EXAMPLES: readonly FocusCountingExample[] = [
  {
    id: "same-context",
    title: "Same-context or uncategorized tool switch",
    sequence: "Code Studio (Development, 20m) → Terminal (Development, 10m) — or uncategorized apps in Category mode",
    contextChanges: 0,
    distractions: 0,
    explanation:
      "Tools inside the same category (or uncategorized apps under default Category grouping) never count as distractions or context changes. Switch Context grouping to App / site if you explicitly want every tool switch counted.",
  },
  {
    id: "pass-through",
    title: "Window flicker",
    sequence: "Development (12m) → Meeting (under 1s) → Development (12m)",
    contextChanges: 0,
    distractions: 0,
    explanation:
      "A visit shorter than the pass-through threshold (default 1s) is window flicker, such as focus passing through an app on the way to another. It stays inside the run it interrupts, so Development is one 24m run with no distraction or context change.",
  },
  {
    id: "brief-detour",
    title: "Brief interruption detour",
    sequence: "Development (30m) → Meeting (2m) → Development (28m)",
    contextChanges: 0,
    distractions: 1,
    explanation:
      "A visit shorter than the brief-switch threshold (default 3m) counts as 1 distraction; returning to Development (whether briefly or for a long run) is never double-counted.",
  },
  {
    id: "sustained-change",
    title: "Sustained context change",
    sequence: "Development (30m) → Meeting (30m)",
    contextChanges: 1,
    distractions: 0,
    explanation:
      "Moving into a different non-distraction context for at least the brief-switch threshold counts as 1 sustained context change.",
  },
  {
    id: "labeled-distraction",
    title: "User-labeled distraction category",
    sequence: "Development (30m) → Distraction-tagged category (10m) → Development (20m)",
    contextChanges: 0,
    distractions: 1,
    explanation:
      "Entering a category you explicitly tagged as Distraction counts as 1 distraction regardless of duration; tagging categories as Focus narrows which runs count as Deep focus runs without penalizing Neutral categories.",
  },
  {
    id: "break-or-unknown",
    title: "Idle break or Unknown coverage gap",
    sequence: "Development (30m) → Idle 10m (or Unknown 15m) → Meeting (30m)",
    contextChanges: 0,
    distractions: 0,
    explanation:
      "Breaks meeting the idle-gap threshold (default 5m) and Unknown gaps longer than 1 ms start a fresh session; missing observations are never bridged.",
  },
];

const DISTRACTION_PENALTY_POINTS = 15;
const CONTEXT_CHANGE_PENALTY_POINTS = 8;

function clampInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.round(value)));
}

function cleanLabel(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? "";
  return trimmed.length > 0 ? trimmed.slice(0, 32) : fallback;
}

export function normalizeFocusMetricSettings(
  input?: Partial<FocusMetricSettings>,
): FocusMetricSettings {
  const roles: Record<string, FocusCategoryRole> = {};
  if (input?.categoryRoles !== undefined) {
    for (const [categoryId, role] of Object.entries(input.categoryRoles)) {
      if (
        Object.hasOwn(input.categoryRoles, categoryId) &&
        (role === "focus" || role === "neutral" || role === "distraction")
      ) {
        roles[categoryId] = role;
      }
    }
  }

  const contextBasis: FocusContextBasis =
    input?.contextBasis === "category-and-project"
      ? "category-and-project"
      : input?.contextBasis === "app-or-site"
        ? "app-or-site"
        : "category";

  return {
    passThroughMaxSeconds: clampInteger(
      input?.passThroughMaxSeconds ?? DEFAULT_FOCUS_METRIC_SETTINGS.passThroughMaxSeconds,
      0,
      10,
      DEFAULT_FOCUS_METRIC_SETTINGS.passThroughMaxSeconds,
    ),
    briefSwitchMaxMinutes: clampInteger(
      input?.briefSwitchMaxMinutes ?? DEFAULT_FOCUS_METRIC_SETTINGS.briefSwitchMaxMinutes,
      1,
      15,
      DEFAULT_FOCUS_METRIC_SETTINGS.briefSwitchMaxMinutes,
    ),
    idleBreakMinMinutes: clampInteger(
      input?.idleBreakMinMinutes ?? DEFAULT_FOCUS_METRIC_SETTINGS.idleBreakMinMinutes,
      1,
      60,
      DEFAULT_FOCUS_METRIC_SETTINGS.idleBreakMinMinutes,
    ),
    focusRunMinMinutes: clampInteger(
      input?.focusRunMinMinutes ?? DEFAULT_FOCUS_METRIC_SETTINGS.focusRunMinMinutes,
      5,
      120,
      DEFAULT_FOCUS_METRIC_SETTINGS.focusRunMinMinutes,
    ),
    contextBasis,
    categoryRoles: roles,
    bandLabels: {
      low: cleanLabel(input?.bandLabels?.low, DEFAULT_FOCUS_BAND_LABELS.low),
      mid: cleanLabel(input?.bandLabels?.mid, DEFAULT_FOCUS_BAND_LABELS.mid),
      high: cleanLabel(input?.bandLabels?.high, DEFAULT_FOCUS_BAND_LABELS.high),
    },
  };
}

export function classifyFocusScoreBand(score: number): FocusScoreBand {
  if (score >= 70) {
    return "high";
  }
  if (score >= 40) {
    return "mid";
  }
  return "low";
}

export function labelForFocusBand(band: FocusScoreBand, labels: FocusBandLabels): string {
  if (band === "high") {
    return labels.high;
  }
  if (band === "mid") {
    return labels.mid;
  }
  return labels.low;
}

interface ParsedFocusInterval {
  readonly id: string;
  readonly localDate: string;
  readonly interval: ReportSourceInterval;
  readonly startMs: number;
  readonly endMs: number;
  readonly contextKey: string;
  readonly contextLabel: string;
  readonly role: FocusCategoryRole;
}

interface ParsedSpan {
  readonly startMs: number;
  readonly endMs: number;
}

interface MutableRun {
  /** False for a stretch of captures that focus analysis doesn't score, such as unassigned apps. */
  readonly scored: boolean;
  readonly contextKey: string;
  readonly contextLabel: string;
  readonly categoryId: string | null;
  readonly projectId: string | null;
  readonly role: FocusCategoryRole;
  readonly localDate: string;
  readonly start: string;
  readonly startMs: number;
  end: string;
  endMs: number;
  activeMs: number;
  readonly firstLabel: string;
  lastLabel: string;
  readonly intervalIds: string[];
  readonly primaryIntervalId: string;
  /** First and last captures of any kind in the run, used to test links between runs. */
  readonly firstLinkId: string;
  lastLinkId: string;
}

/**
 * Folds window flicker into the run it interrupts. A group of linked visits that are each shorter
 * than `passThroughMs`, and together still shorter than it, joins the scored run right before it,
 * and a following run with the same context joins too, so A, flicker, A stays one run. A group at
 * the start of a linked stretch joins the run after it. Only direct links count, so flicker never
 * bridges an idle break or an Unknown gap. Unscored flicker only links the runs around it and adds
 * no scored time. Visits to a category tagged as Distraction still count whatever their length.
 */
function absorbPassThroughRuns(
  runs: readonly MutableRun[],
  passThroughMs: number,
  linked: (earlier: MutableRun, later: MutableRun) => boolean,
): { readonly runs: MutableRun[]; readonly extraSameContextSwitches: number } {
  if (passThroughMs <= 0) {
    return { runs: [...runs], extraSameContextSwitches: 0 };
  }
  const isFlicker = (run: MutableRun) =>
    run.activeMs < passThroughMs && !(run.scored && run.role === "distraction");
  const appendVisit = (target: MutableRun, visit: MutableRun) => {
    target.end = visit.end;
    target.endMs = visit.endMs;
    target.lastLinkId = visit.lastLinkId;
    if (visit.scored) {
      target.activeMs += visit.activeMs;
      target.intervalIds.push(...visit.intervalIds);
    }
  };

  const queue = [...runs];
  const result: MutableRun[] = [];
  let extraSameContextSwitches = 0;
  let index = 0;
  while (index < queue.length) {
    const first = queue[index];
    if (first === undefined) break;
    if (!isFlicker(first)) {
      result.push(first);
      index += 1;
      continue;
    }

    const group = [first];
    let groupMs = first.activeMs;
    for (let next = queue[index + 1]; next !== undefined && isFlicker(next) && linked(group.at(-1) ?? first, next); next = queue[index + group.length]) {
      group.push(next);
      groupMs += next.activeMs;
    }
    index += group.length;
    const last = group.at(-1) ?? first;
    const before = result.at(-1);
    const after = queue[index];
    const joinsBefore = before !== undefined && before.scored && linked(before, first);
    const joinsAfter = after !== undefined && after.scored && linked(last, after);
    if (groupMs >= passThroughMs || (!joinsBefore && !joinsAfter)) {
      result.push(...group);
      continue;
    }

    if (joinsBefore) {
      for (const visit of group) appendVisit(before, visit);
      if (joinsAfter && after.contextKey === before.contextKey) {
        if (after.firstLabel !== before.lastLabel) extraSameContextSwitches += 1;
        appendVisit(before, after);
        before.lastLabel = after.lastLabel;
        index += 1;
      }
      continue;
    }

    if (after === undefined) break;
    // The stretch opens with flicker, so the first real run takes it over from the start.
    const scoredVisits = group.filter((visit) => visit.scored);
    queue[index] = {
      ...after,
      localDate: first.localDate,
      start: first.start,
      startMs: first.startMs,
      firstLinkId: first.firstLinkId,
      activeMs: after.activeMs + scoredVisits.reduce((sum, visit) => sum + visit.activeMs, 0),
      intervalIds: [...scoredVisits.flatMap((visit) => visit.intervalIds), ...after.intervalIds],
    };
  }
  return { runs: result, extraSameContextSwitches };
}

function buildContextDescriptor(
  interval: ReportSourceInterval,
  basis: FocusContextBasis,
  categoryById: ReadonlyMap<string, Category>,
  projectById: ReadonlyMap<string, Project>,
  roleByCategoryId: ReadonlyMap<string, FocusCategoryRole>,
): { readonly key: string; readonly label: string; readonly role: FocusCategoryRole } {
  const role: FocusCategoryRole =
    interval.categoryId !== null ? (roleByCategoryId.get(interval.categoryId) ?? "neutral") : "neutral";

  if (basis === "app-or-site") {
    return {
      key: `tool:${interval.attributionKey}`,
      label: interval.label,
      role,
    };
  }

  const cat = interval.categoryId !== null ? categoryById.get(interval.categoryId) : undefined;
  const categoryName =
    cat !== undefined
      ? cat.archivedAt !== null
        ? `${cat.name} (Archived)`
        : cat.name
      : interval.categoryId !== null
        ? interval.categoryId
        : null;

  const proj = interval.projectId !== null ? projectById.get(interval.projectId) : undefined;
  const projectName =
    proj !== undefined
      ? proj.archivedAt !== null
        ? `${proj.name} (Archived)`
        : proj.name
      : interval.projectId !== null
        ? interval.projectId
        : null;

  if (categoryName === null) {
    // Under Category / Category + Project grouping, uncategorized intervals stay in Unassigned
    // rather than inferring transitions from every raw app switch.
    if (basis === "category-and-project" && interval.projectId !== null) {
      return {
        key: `cat:__unassigned__|proj:${interval.projectId}`,
        label: `Unassigned · ${projectName ?? interval.projectId}`,
        role,
      };
    }
    return {
      key: "cat:__unassigned__",
      label: "Unassigned",
      role,
    };
  }

  if (basis === "category-and-project") {
    return {
      key: `cat:${interval.categoryId ?? ""}|proj:${interval.projectId ?? ""}`,
      label: projectName !== null ? `${categoryName} · ${projectName}` : categoryName,
      role,
    };
  }

  return {
    key: `cat:${interval.categoryId ?? ""}`,
    label: categoryName,
    role,
  };
}

function hasPositiveOverlap(startMs: number, endMs: number, spans: readonly ParsedSpan[]): boolean {
  if (endMs <= startMs) {
    return false;
  }
  for (const span of spans) {
    if (Math.min(span.endMs, endMs) > Math.max(span.startMs, startMs)) {
      return true;
    }
  }
  return false;
}

function reasonLabelForTransition(
  reason: FocusTransitionReason,
  briefSwitchMaxMinutes: number,
  returnedTo: string | null,
): string {
  switch (reason) {
    case "distraction-category":
      return "User-labeled distraction category";
    case "brief-detour":
      return returnedTo !== null
        ? `Brief interruption (<${String(briefSwitchMaxMinutes)}m) returning to ${returnedTo}`
        : `Brief interruption (<${String(briefSwitchMaxMinutes)}m)`;
    case "brief-switch":
      return `Brief switch (<${String(briefSwitchMaxMinutes)}m)`;
    case "sustained-change":
      return `Sustained context change (≥${String(briefSwitchMaxMinutes)}m)`;
  }
}

function computeCellFocusScore(
  activeMs: number,
  contextMs: ReadonlyMap<string, { readonly label: string; readonly role: FocusCategoryRole; durationMs: number }>,
  contextChanges: number,
  distractions: number,
  labels: FocusBandLabels,
): {
  readonly focusScore: number | null;
  readonly band: FocusScoreBand | null;
  readonly bandLabel: string | null;
  readonly dominantContextLabel: string | null;
  readonly dominantContextSharePercent: number;
} {
  if (activeMs <= 0) {
    return {
      focusScore: null,
      band: null,
      bandLabel: null,
      dominantContextLabel: null,
      dominantContextSharePercent: 0,
    };
  }

  let dominantNonDistractionMs = 0;
  let dominantContext: { label: string; durationMs: number } | null = null;
  let overallDominant: { label: string; durationMs: number } | null = null;

  for (const entry of contextMs.values()) {
    if (
      overallDominant === null ||
      entry.durationMs > overallDominant.durationMs ||
      (entry.durationMs === overallDominant.durationMs &&
        compareLexicographically(entry.label, overallDominant.label) < 0)
    ) {
      overallDominant = { label: entry.label, durationMs: entry.durationMs };
    }
    if (
      entry.role !== "distraction" &&
      (dominantContext === null ||
        entry.durationMs > dominantContext.durationMs ||
        (entry.durationMs === dominantContext.durationMs &&
          compareLexicographically(entry.label, dominantContext.label) < 0))
    ) {
      dominantContext = { label: entry.label, durationMs: entry.durationMs };
      dominantNonDistractionMs = entry.durationMs;
    }
  }

  const baseScore = (dominantNonDistractionMs / activeMs) * 100;
  const penalty =
    distractions * DISTRACTION_PENALTY_POINTS + contextChanges * CONTEXT_CHANGE_PENALTY_POINTS;
  const focusScore = Math.max(0, Math.min(100, Math.round(baseScore - penalty)));
  const band = classifyFocusScoreBand(focusScore);
  const shownDominant = dominantContext ?? overallDominant;

  return {
    focusScore,
    band,
    bandLabel: labelForFocusBand(band, labels),
    dominantContextLabel: shownDominant?.label ?? null,
    dominantContextSharePercent:
      shownDominant !== null ? Math.round((shownDominant.durationMs / activeMs) * 100) : 0,
  };
}

/**
 * Computes transparent, traceable focus scores, context-change vs distraction counts,
 * aligned local-time focus heatmap cells (sharing `partitionReportRangeIntoTimeBins`),
 * non-bridging daily comparison series, and written summaries strictly derived from displayed values.
 */
export function computeFocusAnalysis(input: {
  readonly reportingTimeZone: string;
  readonly rangeStart: string;
  readonly rangeEnd: string;
  readonly byDay: readonly ReportDailyRow[];
  readonly intervals: readonly ReportSourceInterval[];
  readonly coverageSpans?: readonly ReportCoverageSpan[];
  readonly incompleteRanges?: readonly FocusIncompleteRangeInput[];
  readonly categories: readonly Category[];
  readonly projects?: readonly Project[];
  readonly binMinutes: HeatmapBinMinutes;
  readonly settings?: Partial<FocusMetricSettings>;
}): FocusAnalysisModel {
  const settings = normalizeFocusMetricSettings(input.settings);
  const briefSwitchMaxMs = settings.briefSwitchMaxMinutes * 60_000;
  const idleBreakMs = settings.idleBreakMinMinutes * 60_000;
  const focusRunMinMs = settings.focusRunMinMinutes * 60_000;
  const rangeStartMs = parseIsoInstantMs(input.rangeStart);
  const rangeEndMs = parseIsoInstantMs(input.rangeEnd);
  const days = input.byDay.map((row) => row.localDate);

  const categoryById = new Map(input.categories.map((cat) => [cat.id, cat]));
  const projectById = new Map((input.projects ?? []).map((proj) => [proj.id, proj]));
  const roleByCategoryId = new Map<string, FocusCategoryRole>(
    Object.entries(settings.categoryRoles),
  );
  const hasExplicitFocusCategories = [...roleByCategoryId.values()].includes("focus");

  const parsedIntervals: ParsedFocusInterval[] = input.intervals
    .map((interval) => {
      const desc = buildContextDescriptor(
        interval,
        settings.contextBasis,
        categoryById,
        projectById,
        roleByCategoryId,
      );
      return {
        id: interval.id,
        localDate: interval.localDate,
        interval,
        startMs: parseIsoInstantMs(interval.start),
        endMs: parseIsoInstantMs(interval.end),
        contextKey: desc.key,
        contextLabel: desc.label,
        role: desc.role,
      };
    })
    .filter((item) => item.endMs > item.startMs)
    .sort((left, right) => {
      if (left.startMs !== right.startMs) {
        return left.startMs - right.startMs;
      }
      if (left.endMs !== right.endMs) {
        return left.endMs - right.endMs;
      }
      return compareLexicographically(left.id, right.id);
    });

  const parsedIncompleteRanges: ParsedSpan[] = (input.incompleteRanges ?? [])
    .map((range) => ({
      startMs: parseIsoInstantMs(range.start),
      endMs: parseIsoInstantMs(range.end),
    }))
    .filter((item) => item.endMs > item.startMs);

  const {previous, fallback, seams} = reviewContinuity(input);
  const unknownSpans: ParsedSpan[] = [
    ...(input.coverageSpans ?? [])
      .filter((span) => span.kind === "unknown" && seams.get(span.start) !== span.end)
      .map((span) => ({
        startMs: parseIsoInstantMs(span.start),
        endMs: parseIsoInstantMs(span.end),
      }))
      .filter((item) => item.endMs > item.startMs),
    ...parsedIncompleteRanges,
  ];

  const scorable = (interval: ReportSourceInterval) => {
    if (fallback.has(interval.id)) return false;
    if (settings.contextBasis === "app-or-site") return interval.attributionKind !== "unattributed";
    return interval.categoryId !== null || (settings.contextBasis === "category-and-project" && interval.projectId !== null);
  };
  const barriers:ParsedSpan[] = [...unknownSpans];
  // 1) Merge contiguous intervals sharing the same context (including midnight-sliced spans)
  const linkedRuns: MutableRun[] = [];
  let sameContextSwitchCount = 0;
  let totalFocusTaggedMs = 0;
  let totalDistractionTaggedMs = 0;
  let hasUnassignedActiveTime = false;

  for (const item of parsedIntervals) {
    const durationMs = item.endMs - item.startMs;
    if (item.interval.categoryId === null) {
      hasUnassignedActiveTime = true;
    }
    if (item.role === "focus") {
      totalFocusTaggedMs += durationMs;
    } else if (item.role === "distraction") {
      totalDistractionTaggedMs += durationMs;
    }

    if (fallback.has(item.id)) continue;
    const isScored = scorable(item.interval);
    const prev = linkedRuns[linkedRuns.length - 1];
    const linksToPrev = prev !== undefined && previous.get(item.id)?.id === prev.lastLinkId;
    if (prev !== undefined && linksToPrev && !isScored && !prev.scored) {
      // Unscored captures only matter as a stretch that either links two runs or separates them.
      prev.activeMs += durationMs;
      prev.end = item.interval.end;
      prev.endMs = item.endMs;
      prev.lastLinkId = item.id;
      continue;
    }
    if (prev !== undefined && linksToPrev && isScored && prev.scored && prev.contextKey === item.contextKey) {
      prev.activeMs += durationMs;
      prev.end = item.interval.end;
      prev.endMs = item.endMs;
      prev.intervalIds.push(item.id);
      prev.lastLinkId = item.id;
      if (prev.lastLabel !== item.interval.label) {
        sameContextSwitchCount += 1;
        prev.lastLabel = item.interval.label;
      }
      continue;
    }

    linkedRuns.push({
      scored: isScored,
      contextKey: item.contextKey,
      contextLabel: item.contextLabel,
      categoryId: item.interval.categoryId,
      projectId: item.interval.projectId,
      role: item.role,
      localDate: item.localDate,
      start: item.interval.start,
      startMs: item.startMs,
      end: item.interval.end,
      endMs: item.endMs,
      activeMs:durationMs,
      firstLabel: item.interval.label,
      lastLabel: item.interval.label,
      intervalIds: isScored ? [item.id] : [],
      primaryIntervalId: item.id,
      firstLinkId: item.id,
      lastLinkId: item.id,
    });
  }

  const absorbed = absorbPassThroughRuns(
    linkedRuns,
    settings.passThroughMaxSeconds * 1000,
    (earlier, later) => previous.get(later.firstLinkId)?.id === earlier.lastLinkId,
  );
  sameContextSwitchCount += absorbed.extraSameContextSwitches;
  const mutableRuns = absorbed.runs.filter((run) => run.scored);
  for (const run of absorbed.runs) {
    if (!run.scored) barriers.push({ startMs: run.startMs, endMs: run.endMs });
  }

  const runs: FocusContextRun[] = mutableRuns.map((run, idx) => ({
    id: `run-${String(idx)}`,
    contextKey: run.contextKey,
    contextLabel: run.contextLabel,
    categoryId: run.categoryId,
    projectId: run.projectId,
    role: run.role,
    localDate: run.localDate,
    start: run.start,
    end: run.end,
    durationMs: run.activeMs,
    intervalIds: run.intervalIds,
    primaryIntervalId: run.primaryIntervalId,
  }));

  // Runs are chronological. Advance once past each earlier barrier instead of
  // rescanning every unclassified capture for every pair of runs.
  barriers.sort((a,b)=>a.startMs-b.startMs);
  let barrierIndex = 0;
  const isContinuousGap = (prevEndMs: number, currStartMs: number): boolean => {
    const gapMs = currStartMs - prevEndMs;
    if (gapMs < 0 || gapMs >= idleBreakMs) {
      return false;
    }
    while (barrierIndex < barriers.length && (barriers[barrierIndex]?.endMs ?? Infinity) <= prevEndMs) barrierIndex++;
    return (barriers[barrierIndex]?.startMs ?? Infinity) >= currStartMs;
  };

  const isSustainedNonDistraction = (run: FocusContextRun): boolean =>
    run.role !== "distraction" && run.durationMs >= briefSwitchMaxMs;

  // Precompute continuous edge flags & O(N) right-to-left return-target reachability before next sustained run
  const continuousFromPrev: boolean[] = runs.map((_r, idx) => {
    if (idx === 0) {
      return false;
    }
    const prevM = mutableRuns[idx - 1];
    const currM = mutableRuns[idx];
    if (!prevM || !currM) return false;
    return previous.get(currM.firstLinkId)?.id === prevM.lastLinkId || isContinuousGap(prevM.endMs, currM.startMs);
  });

  // Precompute per-context sorted run positions and the nearest forward barrier (either a session
  // break or the next sustained non-distraction run). Checking whether a brief run returns to
  // `returnTarget.contextKey` before the next sustained run takes O(log N) via binary search
  // with O(N) total memory — zero O(N^2) rescanning even on thousands of distinct brief runs.
  const positionsByContextKey = new Map<string, number[]>();
  for (let i = 0; i < runs.length; i += 1) {
    const run = runs[i];
    if (run === undefined) {
      continue;
    }
    const list = positionsByContextKey.get(run.contextKey);
    if (list !== undefined) {
      list.push(i);
    } else {
      positionsByContextKey.set(run.contextKey, [i]);
    }
  }

  // `barrierIndexAfter[i]` is the inclusive maximum run index `j > i` still in the same continuous
  // session up to and including the next sustained non-distraction run (or `i` if session ends at `i`).
  const barrierIndexAfter = new Array<number>(runs.length).fill(0);
  let currentBarrier = runs.length - 1;
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    const run = runs[i];
    barrierIndexAfter[i] = i < runs.length - 1 && continuousFromPrev[i + 1] ? currentBarrier : i;
    if (!continuousFromPrev[i]) {
      currentBarrier = i - 1;
    } else if (run !== undefined && isSustainedNonDistraction(run)) {
      currentBarrier = i;
    }
  }

  const returnsToContextBeforeBarrier = (afterIdx: number, targetContextKey: string): boolean => {
    const maxIdx = barrierIndexAfter[afterIdx] ?? afterIdx;
    if (maxIdx <= afterIdx) {
      return false;
    }
    const positions = positionsByContextKey.get(targetContextKey);
    if (positions === undefined || positions.length === 0) {
      return false;
    }
    let lo = 0;
    let hi = positions.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((positions[mid] ?? -1) <= afterIdx) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const nextPos = positions[lo];
    return nextPos !== undefined && nextPos <= maxIdx;
  };

  // 2) Walk chronological context runs to classify transitions cleanly
  const slotCount = (24 * 60) / input.binMinutes;
  const transitions: FocusTransition[] = [];
  const transitionsByCellKey = new Map<string, FocusTransition[]>();
  const transitionsByDay = new Map<string, FocusTransition[]>();

  let anchorRun: FocusContextRun | null =
    runs[0] !== undefined && runs[0].role !== "distraction" ? runs[0] : null;

  for (let idx = 1; idx < runs.length; idx += 1) {
    const prev = runs[idx - 1];
    const curr = runs[idx];
    const prevMutable = mutableRuns[idx - 1];
    const currMutable = mutableRuns[idx];
    if (
      prev === undefined ||
      curr === undefined ||
      prevMutable === undefined ||
      currMutable === undefined
    ) {
      continue;
    }

    if (!continuousFromPrev[idx]) {
      anchorRun = curr.role !== "distraction" ? curr : null;
      continue;
    }

    const gapMs = currMutable.startMs - prevMutable.endMs;
    if (curr.contextKey === prev.contextKey) {
      if (curr.role !== "distraction" && (anchorRun === null || isSustainedNonDistraction(curr))) {
        anchorRun = curr;
      }
      continue;
    }

    // Returning to the interrupted anchor context (whether brief or sustained!) is NEVER double-counted!
    if (curr.role !== "distraction" && anchorRun !== null && curr.contextKey === anchorRun.contextKey) {
      if (isSustainedNonDistraction(curr)) {
        anchorRun = curr;
      }
      continue;
    }

    const atLocalDate = formatLocalDateInTimeZone(currMutable.startMs, input.reportingTimeZone);
    const atParts = getZonedDateTimeParts(currMutable.startMs, input.reportingTimeZone);
    const atSlotIndex = Math.min(
      slotCount - 1,
      Math.floor((atParts.hour * 60 + atParts.minute) / input.binMinutes),
    );
    const cellKey = `${atLocalDate}:${String(atSlotIndex)}`;

    const recordTransition = (
      kind: FocusTransitionKind,
      reason: FocusTransitionReason,
      fromRun: FocusContextRun,
      returnedToContextLabel: string | null,
    ): void => {
      const transition: FocusTransition = {
        id: `tr-${String(transitions.length)}`,
        kind,
        reason,
        reasonLabel: reasonLabelForTransition(
          reason,
          settings.briefSwitchMaxMinutes,
          returnedToContextLabel,
        ),
        localDate: atLocalDate,
        cellKey,
        at: curr.start,
        gapMs,
        fromContextLabel: fromRun.contextLabel,
        fromCategoryId: fromRun.categoryId,
        fromDurationMs: fromRun.durationMs,
        fromIntervalId: fromRun.primaryIntervalId,
        toContextLabel: curr.contextLabel,
        toCategoryId: curr.categoryId,
        toDurationMs: curr.durationMs,
        toIntervalId: curr.primaryIntervalId,
        returnedToContextLabel,
      };
      transitions.push(transition);
      const cellBucket = transitionsByCellKey.get(cellKey);
      if (cellBucket !== undefined) {
        cellBucket.push(transition);
      } else {
        transitionsByCellKey.set(cellKey, [transition]);
      }
      const dayBucket = transitionsByDay.get(atLocalDate);
      if (dayBucket !== undefined) {
        dayBucket.push(transition);
      } else {
        transitionsByDay.set(atLocalDate, [transition]);
      }
    };

    if (curr.role === "distraction") {
      recordTransition("distraction", "distraction-category", prev, null);
      continue;
    }

    if (curr.durationMs < briefSwitchMaxMs) {
      // Do not misclassify a run cut off right at the queried rangeEnd boundary as a brief distraction.
      if (currMutable.endMs >= rangeEndMs) {
        continue;
      }
      const returnTarget = anchorRun ?? prev;
      const returnsToTarget = returnsToContextBeforeBarrier(idx, returnTarget.contextKey);
      recordTransition(
        "distraction",
        returnsToTarget ? "brief-detour" : "brief-switch",
        prev,
        returnsToTarget ? returnTarget.contextLabel : null,
      );
      continue;
    }

    // Sustained non-distraction switch to a new context
    recordTransition("context-change", "sustained-change", anchorRun ?? prev, null);
    anchorRun = curr;
  }

  // 3) Deep focus runs & longest uninterrupted run
  const deepFocusRuns = runs.filter((run) => {
    if (run.role === "distraction" || run.durationMs < focusRunMinMs) {
      return false;
    }
    return hasExplicitFocusCategories ? run.role === "focus" : true;
  });

  const nonDistractionRuns = runs.filter((run) =>
    hasExplicitFocusCategories ? run.role === "focus" : run.role !== "distraction",
  );
  const longestFocusRun =
    nonDistractionRuns.reduce<FocusContextRun | null>((best, run) => {
      if (best === null || run.durationMs > best.durationMs) {
        return run;
      }
      return best;
    }, null) ?? null;

  // 4) Partition intervals and coverage using the single shared DST-safe bin partitioner
  const partitioned = partitionReportRangeIntoTimeBins({
    reportingTimeZone: input.reportingTimeZone,
    rangeStartMs,
    rangeEndMs,
    days,
    intervals: parsedIntervals,
    ...(input.coverageSpans !== undefined ? { coverageSpans: input.coverageSpans } : {}),
    ...(input.incompleteRanges !== undefined ? { incompleteRanges: input.incompleteRanges } : {}),
    binMinutes: input.binMinutes,
  });

  const cells: FocusHeatmapCell[] = [];
  const populatedCells: FocusHeatmapCell[] = [];
  const dayScoreAccum = new Map<string, { weighted: number; denom: number }>();
  let weightedFocusSum = 0;
  let weightedFocusDenom = 0;

  for (const bin of partitioned.bins) {
    const contextMs = new Map<
      string,
      { readonly label: string; readonly role: FocusCategoryRole; durationMs: number }
    >();
    let scoredMs = 0;
    for (const { item, overlapMs } of bin.intervalOverlaps) {
      if (!scorable(item.interval)) continue;
      scoredMs += overlapMs;
      const prevCtx = contextMs.get(item.contextKey);
      if (prevCtx !== undefined) {
        prevCtx.durationMs += overlapMs;
      } else {
        contextMs.set(item.contextKey, {
          label: item.contextLabel,
          role: item.role,
          durationMs: overlapMs,
        });
      }
    }

    const cellTransitions = transitionsByCellKey.get(bin.cellKey) ?? [];
    let cellContextChanges = 0;
    let cellDistractions = 0;
    const transitionIds: string[] = [];
    for (const tr of cellTransitions) {
      transitionIds.push(tr.id);
      if (tr.kind === "context-change") {
        cellContextChanges += 1;
      } else {
        cellDistractions += 1;
      }
    }

    const scoreInfo = computeCellFocusScore(
      scoredMs,
      contextMs,
      cellContextChanges,
      cellDistractions,
      settings.bandLabels,
    );
    if (scoreInfo.focusScore !== null && scoredMs > 0) {
      const dayAcc = dayScoreAccum.get(bin.localDate) ?? { weighted: 0, denom: 0 };
      dayAcc.weighted += scoreInfo.focusScore * scoredMs;
      dayAcc.denom += scoredMs;
      dayScoreAccum.set(bin.localDate, dayAcc);
      weightedFocusSum += scoreInfo.focusScore * scoredMs;
      weightedFocusDenom += scoredMs;
    }

    const cell: FocusHeatmapCell = {
      cellKey: bin.cellKey,
      localDate: bin.localDate,
      dayIndex: bin.dayIndex,
      slotIndex: bin.slotIndex,
      rangeLabel: bin.rangeLabel,
      binDurationMs: bin.binDurationMs,
      dstSkipped: bin.dstSkipped,
      dstRepeated: bin.dstRepeated,
      activeMs: bin.activeMs,
      scoredMs,
      idleMs: bin.idleMs,
      unknownMs: bin.unknownMs,
      seamUnknownMs: bin.seamUnknownMs,
      status: bin.status,
      focusScore: scoreInfo.focusScore,
      band: scoreInfo.band,
      bandLabel: scoreInfo.bandLabel,
      dominantContextLabel: scoreInfo.dominantContextLabel,
      dominantContextSharePercent: scoreInfo.dominantContextSharePercent,
      contextChanges: cellContextChanges,
      distractions: cellDistractions,
      transitionIds,
      intervalIds: bin.intervalIds,
    };
    cells.push(cell);
    if (bin.status !== "empty") {
      populatedCells.push(cell);
    }
  }

  const missingUnknownMsByDay = new Map<string, number>();
  for (const span of input.coverageSpans ?? []) {
    if (span.kind !== "unknown" || seams.get(span.start) === span.end) continue;
    missingUnknownMsByDay.set(span.localDate, (missingUnknownMsByDay.get(span.localDate) ?? 0) + span.durationMs);
  }

  const daily: FocusDailySummary[] = input.byDay.map((dayRow) => {
    const localDate = dayRow.localDate;
    const dayRange = getLocalDayRange(localDate, input.reportingTimeZone);
    const dayTransitions = transitionsByDay.get(localDate) ?? [];
    const dayContextChanges = dayTransitions.filter((t) => t.kind === "context-change").length;
    const dayDistractions = dayTransitions.filter((t) => t.kind === "distraction").length;
    const dayHasIncomplete = hasPositiveOverlap(
      Math.max(dayRange.startMs, rangeStartMs),
      Math.min(dayRange.endMs, rangeEndMs),
      parsedIncompleteRanges,
    );
    // Watcher seams and sub-second timing gaps don't make a day partial, as in the heatmap.
    const dayMissingMs = input.coverageSpans === undefined ? dayRow.unknownMs : (missingUnknownMsByDay.get(localDate) ?? 0);
    const dayHasUnknown = hasMissingCoverage({ unknownMs: dayMissingMs, seamUnknownMs: 0 }) || dayHasIncomplete;

    const observationState: FocusDayObservationState =
      dayRow.filteredActiveMs === 0
        ? dayHasUnknown
          ? "missing"
          : "empty"
        : dayHasUnknown
          ? "partial"
          : "complete";

    const dayAcc = dayScoreAccum.get(localDate);
    const dayFocusScore =
      dayAcc !== undefined && dayAcc.denom > 0 ? Math.round(dayAcc.weighted / dayAcc.denom) : null;
    const omitLine = observationState === "missing" || (dayRow.filteredActiveMs > 0 && dayFocusScore === null);
    const dayBand = dayFocusScore !== null ? classifyFocusScoreBand(dayFocusScore) : null;

    const dayDeepRuns = deepFocusRuns.filter((run) => run.localDate === localDate);
    const dayLongestRunMs = nonDistractionRuns
      .filter((run) => run.localDate === localDate)
      .reduce((max, run) => Math.max(max, run.durationMs), 0);

    return {
      localDate,
      observationState,
      activeMs: dayRow.filteredActiveMs,
      scoredMs: dayAcc?.denom ?? 0,
      idleMs: dayRow.idleMs,
      unknownMs: dayRow.unknownMs,
      focusScore: dayFocusScore,
      band: dayBand,
      bandLabel: dayBand !== null ? labelForFocusBand(dayBand, settings.bandLabels) : null,
      contextChanges: dayContextChanges,
      distractions: dayDistractions,
      contextChangesPlot: omitLine ? null : dayContextChanges,
      distractionsPlot: omitLine ? null : dayDistractions,
      deepFocusRunCount: dayDeepRuns.length,
      longestRunMs: dayLongestRunMs,
      transitionIds: dayTransitions.map((t) => t.id),
    };
  });

  const totalContextChanges = transitions.filter((t) => t.kind === "context-change").length;
  const totalDistractions = transitions.filter((t) => t.kind === "distraction").length;
  const overallFocusScore =
    weightedFocusDenom > 0 ? Math.round(weightedFocusSum / weightedFocusDenom) : null;
  const overallBand = overallFocusScore !== null ? classifyFocusScoreBand(overallFocusScore) : null;
  const overallBandLabel =
    overallBand !== null ? labelForFocusBand(overallBand, settings.bandLabels) : null;

  // 5) Traceable summaries: every statement cites exact displayed metrics & links to evidence
  const summaries: FocusTraceableSummary[] = [];
  const activeDays = daily.filter((day) => day.focusScore !== null);

  if (activeDays.length === 0) {
    summaries.push({
      id: "no-active-data",
      label: "Focus coverage",
      text: partitioned.totalActiveMs > 0
        ? "No score for this grouping. Confirmed active time is still included in totals."
        : "No confirmed active intervals in this range; focus score is not computed.",
      localDate: null,
      transitionIds: [],
      intervalId: null,
    });
  } else {
    const peakDay = activeDays.reduce<FocusDailySummary | null>((best, day) => {
      if (best === null) {
        return day;
      }
      const bestScore = best.focusScore ?? -1;
      const currScore = day.focusScore ?? -1;
      if (currScore !== bestScore) {
        return currScore > bestScore ? day : best;
      }
      return day.activeMs > best.activeMs ? day : best;
    }, null);

    if (peakDay !== null && peakDay.focusScore !== null && peakDay.bandLabel !== null) {
      const peakLabel = formatShortLocalDateLabel(peakDay.localDate, input.reportingTimeZone);
      summaries.push({
        id: "peak-focus-day",
        label: "Highest focus day",
        text: `${peakLabel}: ${String(peakDay.focusScore)}/100 (${peakDay.bandLabel}) from ${formatDurationMs(peakDay.scoredMs)} scored (of ${formatDurationMs(peakDay.activeMs)} active), ${String(peakDay.contextChanges)} context ${peakDay.contextChanges === 1 ? "change" : "changes"}, ${String(peakDay.distractions)} ${peakDay.distractions === 1 ? "distraction" : "distractions"}.`,
        localDate: peakDay.localDate,
        transitionIds: peakDay.transitionIds,
        intervalId: null,
      });
    }

    if (longestFocusRun !== null) {
      const runDayLabel = formatShortLocalDateLabel(
        longestFocusRun.localDate,
        input.reportingTimeZone,
      );
      summaries.push({
        id: "longest-run",
        label: "Longest uninterrupted run",
        text: `${formatDurationMs(longestFocusRun.durationMs)} in ${longestFocusRun.contextLabel} starting ${runDayLabel} (${String(deepFocusRuns.length)} deep focus ${deepFocusRuns.length === 1 ? "run" : "runs"} ≥${String(settings.focusRunMinMinutes)}m).`,
        localDate: longestFocusRun.localDate,
        transitionIds: [],
        intervalId: longestFocusRun.primaryIntervalId,
      });
    }

    const briefCount = transitions.filter(
      (t) => t.reason === "brief-detour" || t.reason === "brief-switch",
    ).length;
    const labeledDistractionCount = transitions.filter(
      (t) => t.reason === "distraction-category",
    ).length;
    summaries.push({
      id: "transition-totals",
      label: "Counted transitions",
      text: `${String(totalContextChanges)} sustained context ${totalContextChanges === 1 ? "change" : "changes"} and ${String(totalDistractions)} ${totalDistractions === 1 ? "distraction" : "distractions"} (${String(briefCount)} brief <${String(settings.briefSwitchMaxMinutes)}m, ${String(labeledDistractionCount)} labeled distraction) across ${String(activeDays.length)} scored ${activeDays.length === 1 ? "day" : "days"}${sameContextSwitchCount > 0 ? `; ${String(sameContextSwitchCount)} same-context tool ${sameContextSwitchCount === 1 ? "switch" : "switches"} excluded` : ""}.`,
      localDate: null,
      transitionIds: transitions.map((t) => t.id),
      intervalId: null,
    });
  }

  const unknownDays = daily.filter(
    (day) => day.observationState === "missing" || day.observationState === "partial",
  );
  const byDayUnknownMs = input.byDay.reduce((acc, d) => acc + d.unknownMs, 0);
  if (unknownDays.length > 0 || byDayUnknownMs > 0) {
    summaries.push({
      id: "unknown-coverage",
      label: "Unknown coverage kept visible",
      text: `${formatDurationMs(byDayUnknownMs)} Unknown across ${String(unknownDays.length)} ${unknownDays.length === 1 ? "day" : "days"}. Missing time never counts as active.`,
      localDate: unknownDays[0]?.localDate ?? null,
      transitionIds: [],
      intervalId: null,
    });
  }

  return {
    settings,
    binMinutes: input.binMinutes,
    reportingTimeZone: input.reportingTimeZone,
    days: partitioned.days,
    slots: partitioned.slots,
    cells,
    populatedCells,
    daily,
    runs,
    deepFocusRuns,
    longestFocusRun,
    transitions,
    totalActiveMs: partitioned.totalActiveMs,
    totalIdleMs: partitioned.totalIdleMs,
    totalUnknownMs: partitioned.totalUnknownMs,
    totalFocusTaggedMs,
    totalDistractionTaggedMs,
    totalContextChanges,
    totalDistractions,
    sameContextSwitchCount,
    hasUnassignedActiveTime,
    scoredActiveMs:weightedFocusDenom,
    overallFocusScore,
    overallBand,
    overallBandLabel,
    summaries,
  };
}
