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
import {
  reconstructObservedTimeline,
  type ObservedIdleEventInput,
  type ObservedTimelineQuery,
  type ObservedUncertainRangeInput,
  type ObservedWebEventInput,
  type ObservedWindowEventInput,
} from "./reconstruct.ts";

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
