import { z } from "zod";
import { sanitizedWebUrlV1Schema } from "./activityWatch.ts";
import {
  fieldAssignmentSourceV1Schema,
  spanAssignmentExplanationV1Schema,
} from "./organization.ts";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

function parseUtcInstantMs(isoTimestamp: string): number {
  return Date.parse(isoTimestamp);
}

export const intervalVectorInputWindowEventV1Schema = z
  .object({
    eventId: z.string().min(1),
    bucketId: z.string().min(1),
    deviceId: z.string().min(1),
    app: z.string().min(1),
    title: z.string(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
  })
  .superRefine((event, ctx) => {
    validateHalfOpenPair(event.start, event.end, ctx);
  });

export const intervalVectorInputIdleEventV1Schema = z
  .object({
    eventId: z.string().min(1),
    bucketId: z.string().min(1),
    deviceId: z.string().min(1),
    status: z.enum(["afk", "not-afk"]),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
  })
  .superRefine((event, ctx) => {
    validateHalfOpenPair(event.start, event.end, ctx);
  });

export const intervalVectorLocalDayQueryV1Schema = z.object({
  kind: z.literal("local-day"),
  deviceId: z.string().min(1),
  reportingTimeZone: z.string().min(1),
  localDate: z.iso.date(),
});

export const intervalVectorHalfOpenRangeQueryV1Schema = z
  .object({
    kind: z.literal("half-open-range"),
    deviceId: z.string().min(1),
    reportingTimeZone: z.string().min(1),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
  })
  .superRefine((query, ctx) => {
    validateHalfOpenPair(query.start, query.end, ctx);
  });

export const intervalVectorQueryV1Schema = z.discriminatedUnion("kind", [
  intervalVectorLocalDayQueryV1Schema,
  intervalVectorHalfOpenRangeQueryV1Schema,
]);

export const intervalSourceReferenceV1Schema = z
  .object({
    eventId: z.string().min(1),
    bucketId: z.string().min(1),
    app: z.string().min(1),
    title: z.string(),
    site: z.string().min(1).max(260).optional(),
    url: sanitizedWebUrlV1Schema.optional(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    originalStart: z.iso.datetime(),
    originalEnd: z.iso.datetime(),
    continuesBefore: z.boolean(),
    continuesAfter: z.boolean(),
  })
  .superRefine((source, ctx) => {
    validateHalfOpenPair(source.start, source.end, ctx, source.durationMs);
    const originalStartMs = parseUtcInstantMs(source.originalStart);
    const originalEndMs = parseUtcInstantMs(source.originalEnd);
    const startMs = parseUtcInstantMs(source.start);
    const endMs = parseUtcInstantMs(source.end);

    if (
      !Number.isFinite(originalStartMs) ||
      !Number.isFinite(originalEndMs) ||
      originalEndMs <= originalStartMs
    ) {
      ctx.addIssue({
        code: "custom",
        message: "originalEnd must be strictly after originalStart.",
        path: ["originalEnd"],
      });
      return;
    }

    if (startMs < originalStartMs || endMs > originalEndMs) {
      ctx.addIssue({
        code: "custom",
        message: "Source segment [start, end) must lie within [originalStart, originalEnd).",
        path: ["start"],
      });
    }

    if (source.url !== undefined && source.site === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Source segment cannot include url without site.",
        path: ["url"],
      });
    }
  });

function compareLexicographically(left: string, right: string): number {
  if (left < right) {
    return -1;
  }
  return left > right ? 1 : 0;
}

function validateSortedUniqueIds(ids: readonly string[], ctx: z.RefinementCtx): void {
  for (let index = 1; index < ids.length; index += 1) {
    const prev = ids[index - 1];
    const curr = ids[index];
    if (prev !== undefined && curr !== undefined && prev >= curr) {
      ctx.addIssue({
        code: "custom",
        message: "sourceEventIds must be unique and sorted lexicographically ascending.",
        path: ["sourceEventIds", index],
      });
      return;
    }
  }
}

function validateCoalescedSources(
  sources: readonly {
    readonly eventId: string;
    readonly site?: string | undefined;
    readonly url?: string | undefined;
  }[],
  ctx: z.RefinementCtx,
): void {
  for (let index = 1; index < sources.length; index += 1) {
    const prev = sources[index - 1];
    const curr = sources[index];
    if (
      prev !== undefined &&
      curr !== undefined &&
      prev.eventId === curr.eventId &&
      (prev.site ?? null) === (curr.site ?? null) &&
      (prev.url ?? null) === (curr.url ?? null)
    ) {
      ctx.addIssue({
        code: "custom",
        message: `Adjacent source segments for the same event "${curr.eventId}" must be coalesced.`,
        path: ["sources", index, "eventId"],
      });
      return;
    }
  }
}

export const activeTimelineSpanV1Schema = z
  .object({
    kind: z.literal("active"),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    app: z.string().min(1),
    site: z.string().min(1).max(260).optional(),
    url: sanitizedWebUrlV1Schema.optional(),
    privateBrowsing: z.boolean().optional(),
    continuesBefore: z.boolean(),
    continuesAfter: z.boolean(),
    sources: z.array(intervalSourceReferenceV1Schema).min(1),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    projectSource: fieldAssignmentSourceV1Schema.optional(),
    categorySource: fieldAssignmentSourceV1Schema.optional(),
    projectRuleId: z.string().min(1).max(128).nullable().optional(),
    categoryRuleId: z.string().min(1).max(128).nullable().optional(),
    assignmentExplanation: spanAssignmentExplanationV1Schema.optional(),
    fieldOverrideIds: z.array(z.string().min(1).max(128)).optional(),
    workBlockId: z.string().min(1).max(128).optional(),
  })
  .superRefine((span, ctx) => {
    validateHalfOpenPair(span.start, span.end, ctx, span.durationMs);
    validateCoalescedSources(span.sources, ctx);
    if (span.url !== undefined && span.site === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Active span cannot include url without site.",
        path: ["url"],
      });
    }
    if (span.projectSource === "rule" && (span.projectId === undefined || span.projectId === null)) {
      ctx.addIssue({
        code: "custom",
        message: 'Active span with projectSource "rule" must include a non-null projectId.',
        path: ["projectId"],
      });
    }
    if (
      span.categorySource === "rule" &&
      (span.categoryId === undefined || span.categoryId === null)
    ) {
      ctx.addIssue({
        code: "custom",
        message: 'Active span with categorySource "rule" must include a non-null categoryId.',
        path: ["categoryId"],
      });
    }
    if (span.assignmentExplanation !== undefined) {
      const spanProjectId = span.projectId ?? null;
      const spanCategoryId = span.categoryId ?? null;
      if (span.assignmentExplanation.project.valueId !== spanProjectId) {
        ctx.addIssue({
          code: "custom",
          message: "assignmentExplanation.project.valueId must match span.projectId.",
          path: ["assignmentExplanation", "project", "valueId"],
        });
      }
      if (span.assignmentExplanation.category.valueId !== spanCategoryId) {
        ctx.addIssue({
          code: "custom",
          message: "assignmentExplanation.category.valueId must match span.categoryId.",
          path: ["assignmentExplanation", "category", "valueId"],
        });
      }
    }
  });

export const idleTimelineSpanV1Schema = z
  .object({
    kind: z.literal("idle"),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    continuesBefore: z.boolean(),
    continuesAfter: z.boolean(),
    sourceEventIds: z.array(z.string().min(1)).min(1),
  })
  .superRefine((span, ctx) => {
    validateHalfOpenPair(span.start, span.end, ctx, span.durationMs);
    validateSortedUniqueIds(span.sourceEventIds, ctx);
  });

export const unknownTimelineSpanV1Schema = z
  .object({
    kind: z.literal("unknown"),
    reason: z.enum(["missing-idle-status", "missing-window-data"]),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    continuesBefore: z.boolean(),
    continuesAfter: z.boolean(),
    sources: z.array(intervalSourceReferenceV1Schema),
    sourceEventIds: z.array(z.string().min(1)).min(1),
  })
  .superRefine((span, ctx) => {
    validateHalfOpenPair(span.start, span.end, ctx, span.durationMs);
    validateSortedUniqueIds(span.sourceEventIds, ctx);
    validateCoalescedSources(span.sources, ctx);

    if (span.reason === "missing-idle-status") {
      if (span.sources.length === 0) {
        ctx.addIssue({
          code: "custom",
          message: "Unknown spans with reason 'missing-idle-status' must retain window sources.",
          path: ["sources"],
        });
        return;
      }

      const expectedIds = [...new Set(span.sources.map((source) => source.eventId))].sort(
        compareLexicographically,
      );
      const matchesSources =
        expectedIds.length === span.sourceEventIds.length &&
        expectedIds.every((id, index) => id === span.sourceEventIds[index]);

      if (!matchesSources) {
        ctx.addIssue({
          code: "custom",
          message:
            "Unknown spans with reason 'missing-idle-status' must list the unique sorted eventIds of their sources.",
          path: ["sourceEventIds"],
        });
      }
    }

    if (span.reason === "missing-window-data" && span.sources.length > 0) {
      ctx.addIssue({
        code: "custom",
        message: "Unknown spans with reason 'missing-window-data' cannot include window sources.",
        path: ["sources"],
      });
    }

    for (const [index, source] of span.sources.entries()) {
      if (source.site !== undefined || source.url !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: "Unknown spans cannot carry website attribution.",
          path: ["sources", index],
        });
      }
    }
  });

export const timelineSpanV1Schema = z.discriminatedUnion("kind", [
  activeTimelineSpanV1Schema,
  idleTimelineSpanV1Schema,
  unknownTimelineSpanV1Schema,
]);

export const intervalTotalsV1Schema = z.object({
  activeMs: z.number().int().nonnegative(),
  idleMs: z.number().int().nonnegative(),
  unknownMs: z.number().int().nonnegative(),
});

export const intervalVectorExpectedV1Schema = z
  .object({
    rangeStart: z.iso.datetime(),
    rangeEnd: z.iso.datetime(),
    rangeDurationMs: z.number().int().positive(),
    spans: z.array(timelineSpanV1Schema),
    totals: intervalTotalsV1Schema,
  })
  .superRefine((expected, ctx) => {
    const startMs = parseUtcInstantMs(expected.rangeStart);
    const endMs = parseUtcInstantMs(expected.rangeEnd);

    if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      ctx.addIssue({
        code: "custom",
        message: "rangeEnd must be strictly after rangeStart.",
        path: ["rangeEnd"],
      });
      return;
    }

    if (endMs - startMs !== expected.rangeDurationMs) {
      ctx.addIssue({
        code: "custom",
        message: `rangeDurationMs (${String(expected.rangeDurationMs)}) must equal rangeEnd - rangeStart (${String(endMs - startMs)}).`,
        path: ["rangeDurationMs"],
      });
    }
  });

export const intervalVectorCaseV1Schema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().min(1),
  tags: z.array(z.string().min(1)).min(1),
  input: z.object({
    query: intervalVectorQueryV1Schema,
    windowEvents: z.array(intervalVectorInputWindowEventV1Schema),
    idleEvents: z.array(intervalVectorInputIdleEventV1Schema),
  }),
  expected: intervalVectorExpectedV1Schema,
});

export const intervalVectorRulesV1Schema = z.object({
  intervalSemantics: z.literal("half-open [start, end)"),
  idleConflictRule: z.literal("afk-wins"),
  missingIdleRule: z.literal("unknown-retains-window-sources"),
  windowOverlapRule: z.literal("most-recently-started-wins"),
  windowOverlapTieBreaker: z.literal(
    "later-original-end-then-lexicographically-greater-eventId",
  ),
  activeMergeRule: z.literal("contiguous-same-app"),
  idleMergeRule: z.literal("contiguous-idle"),
  unknownMergeRule: z.literal("contiguous-same-reason"),
  sourceCoalesceRule: z.literal("contiguous-same-event-coalesced"),
  sourceEventIdOrdering: z.literal("unique-lexicographical-ascending"),
  continuationRule: z.literal("clipped-by-query-range-boundary"),
  roundingRule: z.literal("sum-elapsed-ms-before-display-rounding"),
});

export const intervalVectorSuiteV1Schema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    suiteId: z.string().min(1),
    description: z.string().min(1),
    synthetic: z.literal(true),
    rules: intervalVectorRulesV1Schema,
    cases: z.array(intervalVectorCaseV1Schema).min(1),
  })
  .superRefine((suite, ctx) => {
    const seenIds = new Set<string>();
    for (const [index, vectorCase] of suite.cases.entries()) {
      if (seenIds.has(vectorCase.id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate interval vector case id "${vectorCase.id}".`,
          path: ["cases", index, "id"],
        });
      }
      seenIds.add(vectorCase.id);
    }
  });

export type IntervalVectorInputWindowEventV1 = z.infer<
  typeof intervalVectorInputWindowEventV1Schema
>;
export type IntervalVectorInputIdleEventV1 = z.infer<typeof intervalVectorInputIdleEventV1Schema>;
export type IntervalVectorQueryV1 = z.infer<typeof intervalVectorQueryV1Schema>;
export type IntervalSourceReferenceV1 = z.infer<typeof intervalSourceReferenceV1Schema>;
export type ActiveTimelineSpanV1 = z.infer<typeof activeTimelineSpanV1Schema>;
export type IdleTimelineSpanV1 = z.infer<typeof idleTimelineSpanV1Schema>;
export type UnknownTimelineSpanV1 = z.infer<typeof unknownTimelineSpanV1Schema>;
export type TimelineSpanV1 = z.infer<typeof timelineSpanV1Schema>;
export type IntervalTotalsV1 = z.infer<typeof intervalTotalsV1Schema>;
export type IntervalVectorExpectedV1 = z.infer<typeof intervalVectorExpectedV1Schema>;
export type IntervalVectorCaseV1 = z.infer<typeof intervalVectorCaseV1Schema>;
export type IntervalVectorRulesV1 = z.infer<typeof intervalVectorRulesV1Schema>;
export type IntervalVectorSuiteV1 = z.infer<typeof intervalVectorSuiteV1Schema>;

export function parseIntervalVectorSuiteV1(input: unknown): IntervalVectorSuiteV1 {
  return intervalVectorSuiteV1Schema.parse(input);
}
