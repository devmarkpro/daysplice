import type {
  AssignmentRule,
  AssignmentRuleCondition,
  FieldAssignmentExplanation,
  SpanAssignmentExplanation,
} from "./assignmentRules.ts";
import type {
  EditedTimelineSpan,
  HiddenEditedSpan,
  HiddenTimelineSpan,
  ManualEntryEditedSpan,
  SavedTimelineEntry,
} from "./editedTimeline.ts";
import type { SpanFieldOverride } from "./organization.ts";
import type {
  ActiveObservedSpan,
  ObservedSourceReference,
  ObservedTimelineSpan,
  UnknownObservedSpan,
} from "./reconstruct.ts";
import type {
  ActivityReport,
  ReportAttributionRow,
  ReportCategoryRow,
  ReportDailyRow,
  ReportProjectRow,
  ReportSourceInterval,
} from "./reports.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";
import type { CapturedWorkBlock, WorkBlockFieldMode } from "./workBlocks.ts";

export interface McpRedactionPolicy {
  readonly allowTitles: boolean;
  readonly allowUrls: boolean;
  readonly allowNotes: boolean;
  readonly allowRulePatterns: boolean;
}

export interface McpRedactionSummary {
  readonly titles: "redacted" | "granted";
  readonly urls: "redacted" | "granted";
  readonly notes: "redacted" | "granted";
  readonly rulePatterns: "redacted" | "granted";
}

export interface McpResultBounds {
  readonly totalCount: number;
  readonly returnedCount: number;
  readonly offset: number;
  readonly limit: number;
  readonly truncated: boolean;
}

export interface BoundedSliceResult<T> {
  readonly items: readonly T[];
  readonly bounds: McpResultBounds;
}

export interface RedactedMatchedConditionReason {
  readonly field: AssignmentRuleCondition["field"];
  readonly operator: AssignmentRuleCondition["operator"];
  readonly pattern: string | null;
  readonly patternRedacted: boolean;
  readonly summary: string;
}

export interface RedactedFieldAssignmentExplanation {
  readonly field: "project" | "category";
  readonly source: FieldAssignmentExplanation["source"];
  readonly valueId: string | null;
  readonly ruleId: string | null;
  readonly ruleName: string | null;
  readonly overriddenRuleId?: string | null;
  readonly overriddenRuleName?: string | null;
  readonly matchedConditions: readonly RedactedMatchedConditionReason[];
  readonly reason: string;
}

export interface RedactedSpanAssignmentExplanation {
  readonly project: RedactedFieldAssignmentExplanation;
  readonly category: RedactedFieldAssignmentExplanation;
}

export interface RedactedIntervalSourceReference {
  readonly eventId: string;
  readonly bucketId: string;
  readonly app: string;
  readonly title: string | null;
  readonly titleRedacted: boolean;
  readonly site?: string;
  readonly url: string | null;
  readonly urlRedacted: boolean;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly originalStart: string;
  readonly originalEnd: string;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
}

export interface ProjectedMcpActiveSpan {
  readonly kind: "active";
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly app: string;
  readonly site?: string;
  readonly url: string | null;
  readonly urlRedacted: boolean;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly sources: readonly RedactedIntervalSourceReference[];
  readonly sourcesTotalCount: number;
  readonly sourcesTruncated: boolean;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
  readonly projectSource?: ActiveObservedSpan["projectSource"];
  readonly categorySource?: ActiveObservedSpan["categorySource"];
  readonly projectRuleId?: string | null;
  readonly categoryRuleId?: string | null;
  readonly assignmentExplanation?: RedactedSpanAssignmentExplanation;
  readonly fieldOverrideIds?: readonly string[];
  readonly workBlockId?: string;
}

export interface ProjectedMcpIdleSpan {
  readonly kind: "idle";
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly sourceEventIds: readonly string[];
  readonly sourceEventIdsTotalCount: number;
  readonly sourceEventIdsTruncated: boolean;
}

export interface ProjectedMcpUnknownSpan {
  readonly kind: "unknown";
  readonly reason: UnknownObservedSpan["reason"];
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly sources: readonly RedactedIntervalSourceReference[];
  readonly sourcesTotalCount: number;
  readonly sourcesTruncated: boolean;
  readonly sourceEventIds: readonly string[];
  readonly sourceEventIdsTotalCount: number;
  readonly sourceEventIdsTruncated: boolean;
}

export type ProjectedMcpObservedSpan =
  | ProjectedMcpActiveSpan
  | ProjectedMcpIdleSpan
  | ProjectedMcpUnknownSpan;

export interface ProjectedMcpManualEntrySpan {
  readonly kind: "manual-entry";
  readonly entryId: string;
  readonly entryKind: ManualEntryEditedSpan["entryKind"];
  readonly label: string;
  readonly note: string | null;
  readonly noteRedacted: boolean;
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly originalStart: string;
  readonly originalEnd: string;
  readonly continuesBefore: boolean;
  readonly continuesAfter: boolean;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
  readonly hiddenSpanId: string | null;
  readonly sourceAnchors: ManualEntryEditedSpan["sourceAnchors"];
  readonly sourceStatus: ManualEntryEditedSpan["sourceStatus"];
}

export interface ProjectedMcpSavedEntry {
  readonly id: string;
  readonly deviceId: string;
  readonly kind: SavedTimelineEntry["kind"];
  readonly label: string;
  readonly note: string | null;
  readonly noteRedacted: boolean;
  readonly start: string;
  readonly end: string;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
  readonly hiddenSpanId: string | null;
  readonly sourceAnchors: SavedTimelineEntry["sourceAnchors"];
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ProjectedMcpEditedSpan =
  | ProjectedMcpManualEntrySpan
  | HiddenEditedSpan
  | ProjectedMcpObservedSpan;

export interface ProjectedMcpRuleCondition {
  readonly field: AssignmentRuleCondition["field"];
  readonly operator: AssignmentRuleCondition["operator"];
  readonly value: string | null;
  readonly valueRedacted: boolean;
  readonly caseSensitive?: boolean;
}

export interface ProjectedMcpRule {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly priority: number;
  readonly matchMode: AssignmentRule["matchMode"];
  readonly conditions: readonly ProjectedMcpRuleCondition[];
  readonly projectId: string | null;
  readonly categoryId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ProjectedMcpWorkBlock {
  readonly id: string;
  readonly deviceId: string;
  readonly basis: "captured-evidence";
  readonly label: string;
  readonly note: string | null;
  readonly noteRedacted: boolean;
  readonly start: string;
  readonly end: string;
  readonly activeMs: number;
  readonly projectMode: WorkBlockFieldMode;
  readonly projectId: string | null;
  readonly categoryMode: WorkBlockFieldMode;
  readonly categoryId: string | null;
  readonly hidden: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ProjectedMcpEditedTimeline {
  readonly spans: readonly ProjectedMcpEditedSpan[];
  readonly entries: readonly ProjectedMcpSavedEntry[];
  readonly hiddenSpans: readonly HiddenTimelineSpan[];
  readonly fieldOverrides: readonly SpanFieldOverride[];
  readonly blocks: readonly ProjectedMcpWorkBlock[];
  readonly resultBounds: {
    readonly spans: McpResultBounds;
    readonly entries: McpResultBounds;
    readonly hiddenSpans: McpResultBounds;
    readonly fieldOverrides: McpResultBounds;
    readonly blocks: McpResultBounds;
  };
}

export interface ProjectedMcpReportBreakdowns {
  readonly byCategory: readonly ReportCategoryRow[];
  readonly byProject: readonly ReportProjectRow[];
  readonly byAttribution: readonly ReportAttributionRow[];
  readonly byDay: readonly ReportDailyRow[];
  readonly intervals: readonly ReportSourceInterval[];
  readonly resultBounds: {
    readonly byCategory: McpResultBounds;
    readonly byProject: McpResultBounds;
    readonly byAttribution: McpResultBounds;
    readonly byDay: McpResultBounds;
    readonly intervals: McpResultBounds;
  };
}

export function buildMcpRedactionSummary(policy: McpRedactionPolicy): McpRedactionSummary {
  return {
    titles: policy.allowTitles ? "granted" : "redacted",
    urls: policy.allowUrls ? "granted" : "redacted",
    notes: policy.allowNotes ? "granted" : "redacted",
    rulePatterns: policy.allowRulePatterns ? "granted" : "redacted",
  };
}

export function sliceWithMcpBounds<T>(
  items: readonly T[],
  offset: number,
  limit: number,
): BoundedSliceResult<T> {
  const safeOffset = Math.max(0, Math.trunc(offset));
  const safeLimit = Math.max(0, Math.trunc(limit));
  const sliced = safeLimit === 0 ? [] : items.slice(safeOffset, safeOffset + safeLimit);
  return {
    items: sliced,
    bounds: {
      totalCount: items.length,
      returnedCount: sliced.length,
      offset: safeOffset,
      limit: safeLimit,
      truncated: safeOffset + sliced.length < items.length,
    },
  };
}

function redactFieldAssignmentExplanation(
  explanation: FieldAssignmentExplanation,
  allowRulePatterns: boolean,
): RedactedFieldAssignmentExplanation {
  const matchedConditions: RedactedMatchedConditionReason[] = explanation.matchedConditions.map(
    (cond) =>
      allowRulePatterns
        ? {
            field: cond.field,
            operator: cond.operator,
            pattern: cond.pattern,
            patternRedacted: false,
            summary: cond.summary,
          }
        : {
            field: cond.field,
            operator: cond.operator,
            pattern: null,
            patternRedacted: true,
            summary: `${cond.field} ${cond.operator} [redacted]`,
          },
  );

  let reason = explanation.reason;
  if (!allowRulePatterns && explanation.source === "rule") {
    const condCount = explanation.matchedConditions.length;
    const condLabel = condCount === 1 ? "1 condition" : `${String(condCount)} conditions`;
    reason =
      explanation.ruleName !== null
        ? `Matched rule "${explanation.ruleName}" (${condLabel}; patterns redacted)`
        : `Matched rule (${condLabel}; patterns redacted)`;
  }

  return {
    field: explanation.field,
    source: explanation.source,
    valueId: explanation.valueId,
    ruleId: explanation.ruleId,
    ruleName: explanation.ruleName,
    ...(explanation.overriddenRuleId !== undefined
      ? { overriddenRuleId: explanation.overriddenRuleId }
      : {}),
    ...(explanation.overriddenRuleName !== undefined
      ? { overriddenRuleName: explanation.overriddenRuleName }
      : {}),
    matchedConditions,
    reason,
  };
}

export function redactMcpSpanAssignmentExplanation(
  explanation: SpanAssignmentExplanation,
  allowRulePatterns: boolean,
): RedactedSpanAssignmentExplanation {
  return {
    project: redactFieldAssignmentExplanation(explanation.project, allowRulePatterns),
    category: redactFieldAssignmentExplanation(explanation.category, allowRulePatterns),
  };
}

function redactSourceReference(
  source: ObservedSourceReference,
  policy: McpRedactionPolicy,
): RedactedIntervalSourceReference {
  return {
    eventId: source.eventId,
    bucketId: source.bucketId,
    app: source.app,
    title: policy.allowTitles ? source.title : null,
    titleRedacted: !policy.allowTitles,
    ...(source.site !== undefined ? { site: source.site } : {}),
    url: policy.allowUrls ? (source.url ?? null) : null,
    urlRedacted: !policy.allowUrls,
    start: source.start,
    end: source.end,
    durationMs: source.durationMs,
    originalStart: source.originalStart,
    originalEnd: source.originalEnd,
    continuesBefore: source.continuesBefore,
    continuesAfter: source.continuesAfter,
  };
}

function projectObservedSpan(
  span: ObservedTimelineSpan,
  policy: McpRedactionPolicy,
  maxSourcesPerSpan: number,
): ProjectedMcpObservedSpan {
  if (span.kind === "active") {
    const slicedSources = span.sources
      .slice(0, maxSourcesPerSpan)
      .map((source) => redactSourceReference(source, policy));
    return {
      kind: "active",
      start: span.start,
      end: span.end,
      durationMs: span.durationMs,
      app: span.app,
      ...(span.site !== undefined ? { site: span.site } : {}),
      url: policy.allowUrls ? (span.url ?? null) : null,
      urlRedacted: !policy.allowUrls,
      continuesBefore: span.continuesBefore,
      continuesAfter: span.continuesAfter,
      sources: slicedSources,
      sourcesTotalCount: span.sources.length,
      sourcesTruncated: slicedSources.length < span.sources.length,
      ...(span.projectId !== undefined ? { projectId: span.projectId } : {}),
      ...(span.categoryId !== undefined ? { categoryId: span.categoryId } : {}),
      ...(span.projectSource !== undefined ? { projectSource: span.projectSource } : {}),
      ...(span.categorySource !== undefined ? { categorySource: span.categorySource } : {}),
      ...(span.projectRuleId !== undefined ? { projectRuleId: span.projectRuleId } : {}),
      ...(span.categoryRuleId !== undefined ? { categoryRuleId: span.categoryRuleId } : {}),
      ...(span.assignmentExplanation !== undefined
        ? {
            assignmentExplanation: redactMcpSpanAssignmentExplanation(
              span.assignmentExplanation,
              policy.allowRulePatterns,
            ),
          }
        : {}),
      ...(span.fieldOverrideIds !== undefined ? { fieldOverrideIds: span.fieldOverrideIds } : {}),
      ...(span.workBlockId !== undefined ? { workBlockId: span.workBlockId } : {}),
    };
  }

  if (span.kind === "idle") {
    const slicedIds = span.sourceEventIds.slice(0, maxSourcesPerSpan);
    return {
      kind: "idle",
      start: span.start,
      end: span.end,
      durationMs: span.durationMs,
      continuesBefore: span.continuesBefore,
      continuesAfter: span.continuesAfter,
      sourceEventIds: slicedIds,
      sourceEventIdsTotalCount: span.sourceEventIds.length,
      sourceEventIdsTruncated: slicedIds.length < span.sourceEventIds.length,
    };
  }

  const slicedSources = span.sources
    .slice(0, maxSourcesPerSpan)
    .map((source) => redactSourceReference(source, policy));
  const slicedIds = span.sourceEventIds.slice(0, maxSourcesPerSpan);
  return {
    kind: "unknown",
    reason: span.reason,
    start: span.start,
    end: span.end,
    durationMs: span.durationMs,
    continuesBefore: span.continuesBefore,
    continuesAfter: span.continuesAfter,
    sources: slicedSources,
    sourcesTotalCount: span.sources.length,
    sourcesTruncated: slicedSources.length < span.sources.length,
    sourceEventIds: slicedIds,
    sourceEventIdsTotalCount: span.sourceEventIds.length,
    sourceEventIdsTruncated: slicedIds.length < span.sourceEventIds.length,
  };
}

export function projectMcpObservedSpans(
  spans: readonly ObservedTimelineSpan[],
  options: {
    readonly policy: McpRedactionPolicy;
    readonly offset: number;
    readonly limit: number;
    readonly maxSourcesPerSpan: number;
  },
): BoundedSliceResult<ProjectedMcpObservedSpan> {
  const sliced = sliceWithMcpBounds(spans, options.offset, options.limit);
  return {
    items: sliced.items.map((span) =>
      projectObservedSpan(span, options.policy, options.maxSourcesPerSpan),
    ),
    bounds: sliced.bounds,
  };
}

function projectManualEntrySpan(
  span: ManualEntryEditedSpan,
  policy: McpRedactionPolicy,
): ProjectedMcpManualEntrySpan {
  return {
    kind: "manual-entry",
    entryId: span.entryId,
    entryKind: span.entryKind,
    label: span.label,
    note: policy.allowNotes ? span.note : null,
    noteRedacted: !policy.allowNotes,
    start: span.start,
    end: span.end,
    durationMs: span.durationMs,
    originalStart: span.originalStart,
    originalEnd: span.originalEnd,
    continuesBefore: span.continuesBefore,
    continuesAfter: span.continuesAfter,
    ...(span.projectId !== undefined ? { projectId: span.projectId } : {}),
    ...(span.categoryId !== undefined ? { categoryId: span.categoryId } : {}),
    hiddenSpanId: span.hiddenSpanId,
    sourceAnchors: span.sourceAnchors,
    sourceStatus: span.sourceStatus,
  };
}

function projectSavedEntry(
  entry: SavedTimelineEntry,
  policy: McpRedactionPolicy,
): ProjectedMcpSavedEntry {
  return {
    id: entry.id,
    deviceId: entry.deviceId,
    kind: entry.kind,
    label: entry.label,
    note: policy.allowNotes ? entry.note : null,
    noteRedacted: !policy.allowNotes,
    start: entry.start,
    end: entry.end,
    ...(entry.projectId !== undefined ? { projectId: entry.projectId } : {}),
    ...(entry.categoryId !== undefined ? { categoryId: entry.categoryId } : {}),
    hiddenSpanId: entry.hiddenSpanId,
    sourceAnchors: entry.sourceAnchors,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
  };
}

function projectWorkBlock(
  block: CapturedWorkBlock,
  spans: readonly EditedTimelineSpan[],
  policy: McpRedactionPolicy,
): ProjectedMcpWorkBlock {
  const startMs = parseIsoInstantMs(block.start);
  const endMs = parseIsoInstantMs(block.end);
  let activeMs = 0;
  for (const span of spans) {
    if (span.kind !== "active") {
      continue;
    }
    const overlap =
      Math.min(parseIsoInstantMs(span.end), endMs) -
      Math.max(parseIsoInstantMs(span.start), startMs);
    if (overlap > 0) {
      activeMs += overlap;
    }
  }
  return {
    id: block.id,
    deviceId: block.deviceId,
    basis: "captured-evidence",
    label: block.label,
    note: policy.allowNotes ? block.note : null,
    noteRedacted: !policy.allowNotes,
    start: block.start,
    end: block.end,
    activeMs,
    projectMode: block.projectMode,
    projectId: block.projectId,
    categoryMode: block.categoryMode,
    categoryId: block.categoryId,
    hidden: block.hidden,
    createdAt: block.createdAt,
    updatedAt: block.updatedAt,
  };
}

export function projectMcpEditedTimeline(
  input: {
    readonly spans: readonly EditedTimelineSpan[];
    readonly entries: readonly SavedTimelineEntry[];
    readonly hiddenSpans: readonly HiddenTimelineSpan[];
    readonly fieldOverrides: readonly SpanFieldOverride[];
    readonly workBlocks?: readonly CapturedWorkBlock[];
  },
  options: {
    readonly policy: McpRedactionPolicy;
    readonly offset: number;
    readonly limit: number;
    readonly maxSourcesPerSpan: number;
  },
): ProjectedMcpEditedTimeline {
  const slicedSpans = sliceWithMcpBounds(input.spans, options.offset, options.limit);
  const slicedEntries = sliceWithMcpBounds(input.entries, options.offset, options.limit);
  const slicedHidden = sliceWithMcpBounds(input.hiddenSpans, options.offset, options.limit);
  const slicedOverrides = sliceWithMcpBounds(input.fieldOverrides, options.offset, options.limit);
  const slicedBlocks = sliceWithMcpBounds(input.workBlocks ?? [], options.offset, options.limit);

  const spans: ProjectedMcpEditedSpan[] = slicedSpans.items.map((span) => {
    if (span.kind === "manual-entry") {
      return projectManualEntrySpan(span, options.policy);
    }
    if (span.kind === "hidden") {
      return span;
    }
    return projectObservedSpan(span, options.policy, options.maxSourcesPerSpan);
  });

  return {
    spans,
    entries: slicedEntries.items.map((entry) => projectSavedEntry(entry, options.policy)),
    hiddenSpans: slicedHidden.items,
    fieldOverrides: slicedOverrides.items,
    blocks: slicedBlocks.items.map((block) => projectWorkBlock(block, input.spans, options.policy)),
    resultBounds: {
      spans: slicedSpans.bounds,
      entries: slicedEntries.bounds,
      hiddenSpans: slicedHidden.bounds,
      fieldOverrides: slicedOverrides.bounds,
      blocks: slicedBlocks.bounds,
    },
  };
}

export function projectMcpRules(
  rules: readonly AssignmentRule[],
  options: {
    readonly includeDisabled: boolean;
    readonly allowRulePatterns: boolean;
    readonly offset: number;
    readonly limit: number;
  },
): BoundedSliceResult<ProjectedMcpRule> {
  const filtered = options.includeDisabled ? rules : rules.filter((rule) => rule.enabled);
  const sliced = sliceWithMcpBounds(filtered, options.offset, options.limit);
  return {
    items: sliced.items.map((rule) => ({
      id: rule.id,
      name: rule.name,
      enabled: rule.enabled,
      priority: rule.priority,
      matchMode: rule.matchMode,
      conditions: rule.conditions.map((cond) => ({
        field: cond.field,
        operator: cond.operator,
        value: options.allowRulePatterns ? cond.value : null,
        valueRedacted: !options.allowRulePatterns,
        ...(cond.caseSensitive !== undefined ? { caseSensitive: cond.caseSensitive } : {}),
      })),
      projectId: rule.projectId,
      categoryId: rule.categoryId,
      createdAt: rule.createdAt,
      updatedAt: rule.updatedAt,
    })),
    bounds: sliced.bounds,
  };
}

export function projectMcpReportBreakdowns(
  report: Pick<
    ActivityReport,
    "byCategory" | "byProject" | "byAttribution" | "byDay" | "intervals"
  >,
  options: {
    readonly rowLimit: number;
    readonly intervalLimit: number;
    readonly intervalOffset: number;
  },
): ProjectedMcpReportBreakdowns {
  const byCategory = sliceWithMcpBounds(report.byCategory, 0, options.rowLimit);
  const byProject = sliceWithMcpBounds(report.byProject, 0, options.rowLimit);
  const byAttribution = sliceWithMcpBounds(report.byAttribution, 0, options.rowLimit);
  const byDay = sliceWithMcpBounds(report.byDay, 0, options.rowLimit);
  const intervals = sliceWithMcpBounds(
    report.intervals,
    options.intervalOffset,
    options.intervalLimit,
  );

  return {
    byCategory: byCategory.items,
    byProject: byProject.items,
    byAttribution: byAttribution.items,
    byDay: byDay.items,
    intervals: intervals.items,
    resultBounds: {
      byCategory: byCategory.bounds,
      byProject: byProject.bounds,
      byAttribution: byAttribution.bounds,
      byDay: byDay.bounds,
      intervals: intervals.bounds,
    },
  };
}
