import { z } from "zod";
import {
  activityReadStateV1Schema,
  discoveredDeviceV1Schema,
  incompleteRangeV1Schema,
  incompleteWebRangeV1Schema,
} from "./activityWatch.ts";
import {
  activeTimelineSpanV1Schema,
  idleTimelineSpanV1Schema,
  intervalTotalsV1Schema,
  timelineSpanV1Schema,
  unknownTimelineSpanV1Schema,
} from "./intervalVectors.ts";
import {
  categoryV1Schema,
  fieldOverrideActionV1Schema,
  projectV1Schema,
  spanFieldOverrideV1Schema,
} from "./organization.ts";
import { timelineRangeV1Schema, timelineResponseQueryV1Schema } from "./timeline.ts";
import {
  validateHalfOpenPair,
  validateObservedSpansAndTotals,
  validateObservedStateInvariants,
  validateOrderedRangeSpans,
} from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const SESSION_ENDPOINT_PATH = "/api/v1/session" as const;
export const EDITED_TIMELINE_ENDPOINT_PATH = "/api/v1/edits/timeline" as const;
export const EDIT_ENTRIES_ENDPOINT_PATH = "/api/v1/edits/entries" as const;
export const EDIT_ENTRIES_MERGE_ENDPOINT_PATH = "/api/v1/edits/entries/merge" as const;
export const EDIT_HIDE_ENDPOINT_PATH = "/api/v1/edits/hide" as const;
export const EDIT_CORRECT_ENDPOINT_PATH = "/api/v1/edits/correct" as const;
export const EDIT_RESTORE_ENDPOINT_PATH = "/api/v1/edits/restore" as const;
export const EDIT_BATCH_ASSIGN_ENDPOINT_PATH = "/api/v1/edits/batch-assign" as const;
export const EDIT_WORK_BLOCKS_ENDPOINT_PATH = "/api/v1/edits/work-blocks" as const;
export const EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH = "/api/v1/edits/work-blocks/merge" as const;
export const EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH =
  "/api/v1/edits/work-blocks/repair-corrections" as const;
export const EDIT_UNDO_ENDPOINT_PATH = "/api/v1/edits/undo" as const;
export const EDIT_REVISIONS_ENDPOINT_PATH = "/api/v1/edits/revisions" as const;

export const uiSessionResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  authenticated: z.literal(true),
  csrfToken: z.string().min(16).max(256),
  expiresAt: z.iso.datetime(),
});

export const sourceAnchorV1Schema = z
  .object({
    bucketId: z.string().min(1).max(256),
    eventId: z.string().min(1).max(512),
    originalStart: z.iso.datetime(),
    originalEnd: z.iso.datetime(),
  })
  .superRefine((anchor, ctx) => {
    validateHalfOpenPair(anchor.originalStart, anchor.originalEnd, ctx);
  });

export const sourceAnchorRequestV1Schema = z
  .object({
    bucketId: z.string().min(1).max(256),
    eventId: z.string().min(1).max(512),
    originalStart: z.iso.datetime({ offset: true }),
    originalEnd: z.iso.datetime({ offset: true }),
  })
  .superRefine((anchor, ctx) => {
    validateHalfOpenPair(anchor.originalStart, anchor.originalEnd, ctx);
  });

export const savedEntryKindV1Schema = z.enum(["manual", "correction"]);
export const hiddenSpanReasonV1Schema = z.enum(["deleted", "moved", "resized"]);
export const anchorSourceStatusV1Schema = z.enum([
  "none",
  "matched",
  "changed",
  "missing",
  "outside-range",
]);
export const conflictResolutionStrategyV1Schema = z.enum([
  "reject",
  "trim-existing",
  "replace-existing",
]);

export const savedTimelineEntryV1Schema = z
  .object({
    id: z.string().min(1).max(128),
    deviceId: z.string().min(1).max(256),
    kind: savedEntryKindV1Schema,
    label: z.string().min(1).max(200),
    note: z.string().max(4000),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    hiddenSpanId: z.string().min(1).max(128).nullable(),
    sourceAnchors: z.array(sourceAnchorV1Schema).max(64),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .superRefine((entry, ctx) => {
    validateHalfOpenPair(entry.start, entry.end, ctx);
  });

export const hiddenTimelineSpanV1Schema = z
  .object({
    id: z.string().min(1).max(128),
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    reason: hiddenSpanReasonV1Schema,
    linkedEntryId: z.string().min(1).max(128).nullable(),
    sourceAnchors: z.array(sourceAnchorV1Schema).max(64),
    createdAt: z.iso.datetime(),
  })
  .superRefine((span, ctx) => {
    validateHalfOpenPair(span.start, span.end, ctx);
  });

export const manualEntryEditedSpanV1Schema = z
  .object({
    kind: z.literal("manual-entry"),
    entryId: z.string().min(1).max(128),
    entryKind: savedEntryKindV1Schema,
    label: z.string().min(1).max(200),
    note: z.string().max(4000),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    originalStart: z.iso.datetime(),
    originalEnd: z.iso.datetime(),
    continuesBefore: z.boolean(),
    continuesAfter: z.boolean(),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    hiddenSpanId: z.string().min(1).max(128).nullable(),
    sourceAnchors: z.array(sourceAnchorV1Schema).max(64),
    sourceStatus: anchorSourceStatusV1Schema,
  })
  .superRefine((span, ctx) => {
    validateHalfOpenPair(span.start, span.end, ctx, span.durationMs);
    validateHalfOpenPair(span.originalStart, span.originalEnd, ctx);
  });

export const hiddenEditedSpanV1Schema = z
  .object({
    kind: z.literal("hidden"),
    hiddenSpanId: z.string().min(1).max(128),
    reason: hiddenSpanReasonV1Schema,
    linkedEntryId: z.string().min(1).max(128).nullable(),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    originalStart: z.iso.datetime(),
    originalEnd: z.iso.datetime(),
    continuesBefore: z.boolean(),
    continuesAfter: z.boolean(),
    sourceAnchors: z.array(sourceAnchorV1Schema).max(64),
    sourceStatus: anchorSourceStatusV1Schema,
  })
  .superRefine((span, ctx) => {
    validateHalfOpenPair(span.start, span.end, ctx, span.durationMs);
    validateHalfOpenPair(span.originalStart, span.originalEnd, ctx);
  });

export const editedTimelineSpanV1Schema = z.discriminatedUnion("kind", [
  manualEntryEditedSpanV1Schema,
  hiddenEditedSpanV1Schema,
  activeTimelineSpanV1Schema,
  idleTimelineSpanV1Schema,
  unknownTimelineSpanV1Schema,
]);

export const editedTimelineTotalsV1Schema = z
  .object({
    activeMs: z.number().int().nonnegative(),
    observedActiveMs: z.number().int().nonnegative(),
    manualEntryMs: z.number().int().nonnegative(),
    hiddenMs: z.number().int().nonnegative(),
    idleMs: z.number().int().nonnegative(),
    unknownMs: z.number().int().nonnegative(),
  })
  .superRefine((totals, ctx) => {
    if (totals.activeMs !== totals.observedActiveMs + totals.manualEntryMs) {
      ctx.addIssue({
        code: "custom",
        message: "edited totals.activeMs must equal observedActiveMs + manualEntryMs.",
        path: ["activeMs"],
      });
    }
  });

export const entryConflictSummaryV1Schema = z
  .object({
    entryId: z.string().min(1).max(128),
    label: z.string().min(1).max(200),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
  })
  .superRefine((conflict, ctx) => {
    validateHalfOpenPair(conflict.start, conflict.end, ctx);
  });

export const entryConflictResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  code: z.literal("entry-conflict"),
  message: z.string().min(1),
  conflicts: z.array(entryConflictSummaryV1Schema).min(1),
});

export const createManualEntryRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    label: z.string().trim().min(1).max(200),
    note: z.string().max(4000).optional(),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    conflictResolution: conflictResolutionStrategyV1Schema.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    validateHalfOpenPair(req.start, req.end, ctx);
  });

export const updateManualEntryRequestV1Schema = z
  .strictObject({
    label: z.string().trim().min(1).max(200).optional(),
    note: z.string().max(4000).optional(),
    start: z.iso.datetime({ offset: true }).optional(),
    end: z.iso.datetime({ offset: true }).optional(),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    conflictResolution: conflictResolutionStrategyV1Schema.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    const hasStart = req.start !== undefined;
    const hasEnd = req.end !== undefined;
    if (hasStart !== hasEnd) {
      ctx.addIssue({
        code: "custom",
        message: "start and end must be provided together when updating entry timing.",
        path: [hasStart ? "end" : "start"],
      });
      return;
    }
    if (req.start !== undefined && req.end !== undefined) {
      validateHalfOpenPair(req.start, req.end, ctx);
    }
    if (
      req.label === undefined &&
      req.note === undefined &&
      !hasStart &&
      req.projectId === undefined &&
      req.categoryId === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message:
          "At least one field (label, note, start/end, projectId, or categoryId) must be provided.",
        path: ["label"],
      });
    }
  });

export const deleteManualEntryRequestV1Schema = z.strictObject({
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const hideCapturedSpanRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    sourceAnchors: z.array(sourceAnchorRequestV1Schema).max(64).optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    validateHalfOpenPair(req.start, req.end, ctx);
  });

export const correctCapturedSpanRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    label: z.string().trim().min(1).max(200),
    note: z.string().max(4000).optional(),
    anchorStart: z.iso.datetime({ offset: true }),
    anchorEnd: z.iso.datetime({ offset: true }),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    reason: z.enum(["moved", "resized"]),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    sourceAnchors: z.array(sourceAnchorRequestV1Schema).max(64).optional(),
    conflictResolution: conflictResolutionStrategyV1Schema.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    validateHalfOpenPair(req.anchorStart, req.anchorEnd, ctx);
    validateHalfOpenPair(req.start, req.end, ctx);
  });

export const restoreCorrectionRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    hiddenSpanId: z.string().min(1).max(128).optional(),
    entryId: z.string().min(1).max(128).optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    if (req.hiddenSpanId === undefined && req.entryId === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Either hiddenSpanId or entryId is required to restore a correction.",
        path: ["hiddenSpanId"],
      });
    }
  });

export const splitEntryRequestV1Schema = z.strictObject({
  splitAt: z.iso.datetime({ offset: true }),
  secondLabel: z.string().trim().min(1).max(200).optional(),
  secondNote: z.string().max(4000).optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const mergeEntriesRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    firstEntryId: z.string().min(1).max(128),
    secondEntryId: z.string().min(1).max(128),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    if (req.firstEntryId === req.secondEntryId) {
      ctx.addIssue({
        code: "custom",
        message: "Choose two different entries to merge.",
        path: ["secondEntryId"],
      });
    }
  });

export const batchAssignRangeRequestV1Schema = z
  .strictObject({
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    project: fieldOverrideActionV1Schema.optional(),
    category: fieldOverrideActionV1Schema.optional(),
    sourceAnchors: z.array(sourceAnchorRequestV1Schema).max(64).optional(),
  })
  .superRefine((req, ctx) => {
    validateHalfOpenPair(req.start, req.end, ctx);
    if (req.project === undefined && req.category === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "At least one field action (project or category) must be specified per range.",
        path: ["project"],
      });
    }
  });

export const batchAssignEntryUpdateRequestV1Schema = z
  .strictObject({
    entryId: z.string().min(1).max(128),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
  })
  .superRefine((req, ctx) => {
    if (req.projectId === undefined && req.categoryId === undefined) {
      ctx.addIssue({
        code: "custom",
        message: "At least one field (projectId or categoryId) must be specified per entry update.",
        path: ["projectId"],
      });
    }
  });

export const workBlockFieldModeV1Schema = z.enum(["inherit", "manual"]);

export const evidenceFingerprintV1Schema = z.strictObject({
  captureCount: z.number().int().nonnegative(),
  activeMs: z.number().int().nonnegative(),
  firstStart: z.iso.datetime({ offset: true }).nullable(),
  lastEnd: z.iso.datetime({ offset: true }).nullable(),
  digest: z.string().regex(/^[0-9a-f]{16}$/),
});

function refineWorkBlockFieldModes(
  value: {
    readonly projectMode?: "inherit" | "manual" | undefined;
    readonly projectId?: string | null | undefined;
    readonly categoryMode?: "inherit" | "manual" | undefined;
    readonly categoryId?: string | null | undefined;
  },
  ctx: z.RefinementCtx,
  options?: { readonly defaultModeWhenOmitted?: "inherit" | undefined },
): void {
  const effectiveProjectMode = value.projectMode ?? options?.defaultModeWhenOmitted;
  if (
    effectiveProjectMode === "inherit" &&
    value.projectId !== undefined &&
    value.projectId !== null
  ) {
    ctx.addIssue({
      code: "custom",
      message: "projectId must be null when projectMode is inherit.",
      path: ["projectId"],
    });
  }
  const effectiveCategoryMode = value.categoryMode ?? options?.defaultModeWhenOmitted;
  if (
    effectiveCategoryMode === "inherit" &&
    value.categoryId !== undefined &&
    value.categoryId !== null
  ) {
    ctx.addIssue({
      code: "custom",
      message: "categoryId must be null when categoryMode is inherit.",
      path: ["categoryId"],
    });
  }
}

export const capturedWorkBlockV1Schema = z
  .strictObject({
    id: z.string().min(1).max(128),
    deviceId: z.string().min(1).max(256),
    label: z.string().max(200),
    note: z.string().max(4000),
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    projectMode: workBlockFieldModeV1Schema,
    projectId: z.string().min(1).max(128).nullable(),
    categoryMode: workBlockFieldModeV1Schema,
    categoryId: z.string().min(1).max(128).nullable(),
    hidden: z.boolean(),
    evidenceFingerprint: evidenceFingerprintV1Schema.nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
  })
  .superRefine((block, ctx) => {
    validateHalfOpenPair(block.start, block.end, ctx);
    refineWorkBlockFieldModes(block, ctx);
  });

export const clearIntervalOverridesV1Schema = z.strictObject({
  project: z.boolean().optional(),
  category: z.boolean().optional(),
});

export const batchAssignPinWorkBlockV1Schema = z
  .strictObject({
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    label: z.string().max(200).optional(),
    projectMode: workBlockFieldModeV1Schema.optional(),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryMode: workBlockFieldModeV1Schema.optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    evidenceFingerprint: evidenceFingerprintV1Schema.nullable().optional(),
    clearIntervalOverrides: clearIntervalOverridesV1Schema.optional(),
  })
  .superRefine((req, ctx) => {
    validateHalfOpenPair(req.start, req.end, ctx);
    refineWorkBlockFieldModes(req, ctx, { defaultModeWhenOmitted: "inherit" });
  });

export const batchAssignUpdateWorkBlockV1Schema = z
  .strictObject({
    blockId: z.string().min(1).max(128),
    projectMode: workBlockFieldModeV1Schema.optional(),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryMode: workBlockFieldModeV1Schema.optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    evidenceFingerprint: evidenceFingerprintV1Schema.nullable().optional(),
    clearIntervalOverrides: clearIntervalOverridesV1Schema.optional(),
  })
  .superRefine((req, ctx) => {
    refineWorkBlockFieldModes(req, ctx);
    if (
      req.projectMode === undefined &&
      req.projectId === undefined &&
      req.categoryMode === undefined &&
      req.categoryId === undefined &&
      req.evidenceFingerprint === undefined &&
      req.clearIntervalOverrides === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "At least one Work Block assignment field must be provided to update.",
        path: ["blockId"],
      });
    }
  });

export const createWorkBlockRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    start: z.iso.datetime({ offset: true }),
    end: z.iso.datetime({ offset: true }),
    label: z.string().max(200).default(""),
    note: z.string().max(4000).default(""),
    projectMode: workBlockFieldModeV1Schema.default("inherit"),
    projectId: z.string().min(1).max(128).nullable().default(null),
    categoryMode: workBlockFieldModeV1Schema.default("inherit"),
    categoryId: z.string().min(1).max(128).nullable().default(null),
    hidden: z.boolean().default(false),
    evidenceFingerprint: evidenceFingerprintV1Schema.nullable().optional(),
    clearIntervalOverrides: clearIntervalOverridesV1Schema.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    validateHalfOpenPair(req.start, req.end, ctx);
    refineWorkBlockFieldModes(req, ctx);
  });

export const updateWorkBlockRequestV1Schema = z
  .strictObject({
    label: z.string().max(200).optional(),
    note: z.string().max(4000).optional(),
    start: z.iso.datetime({ offset: true }).optional(),
    end: z.iso.datetime({ offset: true }).optional(),
    projectMode: workBlockFieldModeV1Schema.optional(),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryMode: workBlockFieldModeV1Schema.optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    hidden: z.boolean().optional(),
    evidenceFingerprint: evidenceFingerprintV1Schema.nullable().optional(),
    clearIntervalOverrides: clearIntervalOverridesV1Schema.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    if ((req.start !== undefined) !== (req.end !== undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "Both start and end must be provided when resizing a Work Block.",
        path: [req.start === undefined ? "start" : "end"],
      });
    } else if (req.start !== undefined && req.end !== undefined) {
      validateHalfOpenPair(req.start, req.end, ctx);
    }
    refineWorkBlockFieldModes(req, ctx);
    if (
      req.label === undefined &&
      req.note === undefined &&
      req.start === undefined &&
      req.projectMode === undefined &&
      req.projectId === undefined &&
      req.categoryMode === undefined &&
      req.categoryId === undefined &&
      req.hidden === undefined &&
      req.evidenceFingerprint === undefined &&
      req.clearIntervalOverrides === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "At least one Work Block field must be provided to update.",
        path: ["label"],
      });
    }
  });

export const deleteWorkBlockRequestV1Schema = z.strictObject({
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const splitWorkBlockRequestV1Schema = z.strictObject({
  splitAt: z.iso.datetime({ offset: true }),
  secondLabel: z.string().max(200).optional(),
  secondNote: z.string().max(4000).optional(),
  firstFingerprint: evidenceFingerprintV1Schema.nullable().optional(),
  secondFingerprint: evidenceFingerprintV1Schema.nullable().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const mergeWorkBlocksRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    firstBlockId: z.string().min(1).max(128),
    secondBlockId: z.string().min(1).max(128),
    label: z.string().max(200).optional(),
    note: z.string().max(4000).optional(),
    projectMode: workBlockFieldModeV1Schema.optional(),
    projectId: z.string().min(1).max(128).nullable().optional(),
    categoryMode: workBlockFieldModeV1Schema.optional(),
    categoryId: z.string().min(1).max(128).nullable().optional(),
    hidden: z.boolean().optional(),
    evidenceFingerprint: evidenceFingerprintV1Schema.nullable().optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    if (req.firstBlockId === req.secondBlockId) {
      ctx.addIssue({
        code: "custom",
        message: "Choose two different Work Blocks to merge.",
        path: ["secondBlockId"],
      });
    }
    refineWorkBlockFieldModes(req, ctx);
  });

export const convertWorkBlockToEntryRequestV1Schema = z.strictObject({
  label: z.string().trim().min(1).max(200),
  note: z.string().max(4000).optional(),
  projectId: z.string().min(1).max(128).nullable().optional(),
  categoryId: z.string().min(1).max(128).nullable().optional(),
  conflictResolution: conflictResolutionStrategyV1Schema.optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const repairCorrectionsToWorkBlocksRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    correctionIds: z.array(z.string().min(1).max(128)).min(1).max(200),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    const seen = new Set<string>();
    for (const [idx, id] of req.correctionIds.entries()) {
      if (seen.has(id)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate correctionId "${id}".`,
          path: ["correctionIds", idx],
        });
      }
      seen.add(id);
    }
  });

export const batchAssignRequestV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    ranges: z.array(batchAssignRangeRequestV1Schema).max(200).default([]),
    entryUpdates: z.array(batchAssignEntryUpdateRequestV1Schema).max(200).default([]),
    pinWorkBlock: batchAssignPinWorkBlockV1Schema.optional(),
    updateWorkBlock: batchAssignUpdateWorkBlockV1Schema.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
  })
  .superRefine((req, ctx) => {
    if (req.pinWorkBlock !== undefined && req.updateWorkBlock !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: "Cannot specify both pinWorkBlock and updateWorkBlock in one batch assignment.",
        path: ["updateWorkBlock"],
      });
    }
    if (
      req.ranges.length === 0 &&
      req.entryUpdates.length === 0 &&
      req.pinWorkBlock === undefined &&
      req.updateWorkBlock === undefined
    ) {
      ctx.addIssue({
        code: "custom",
        message: "Batch assignment requires at least one range, entry update, or pinned Work Block.",
        path: ["ranges"],
      });
    }
    const seenIds = new Set<string>();
    for (const [idx, item] of req.entryUpdates.entries()) {
      if (seenIds.has(item.entryId)) {
        ctx.addIssue({
          code: "custom",
          message: `Duplicate entryId "${item.entryId}" in batch assignment.`,
          path: ["entryUpdates", idx, "entryId"],
        });
      }
      seenIds.add(item.entryId);
    }
    const totalAnchors = req.ranges.reduce(
      (sum, item) => sum + (item.sourceAnchors?.length ?? 0),
      0,
    );
    if (totalAnchors > 1024) {
      ctx.addIssue({
        code: "custom",
        message: "Batch assignment supports at most 1024 total source anchors across all ranges.",
        path: ["ranges"],
      });
    }
  });

export const undoRevisionRequestV1Schema = z.strictObject({
  expectedRevision: z.number().int().nonnegative().optional(),
});

export const editOperationV1Schema = z.enum([
  "create-entry",
  "update-entry",
  "split-entry",
  "merge-entries",
  "delete-entry",
  "hide-span",
  "correct-span",
  "restore-span",
  "create-project",
  "update-project",
  "create-category",
  "update-category",
  "set-field-override",
  "delete-field-override",
  "batch-assign",
  "create-work-block",
  "update-work-block",
  "delete-work-block",
  "split-work-block",
  "merge-work-blocks",
  "convert-work-block-to-entry",
  "repair-corrections-to-work-blocks",
  "accept-ai-suggestions",
  "autopilot-apply",
  "autopilot-rollback",
  "replace-rules",
  "undo",
]);

export const editMutationResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  revision: z.number().int().positive(),
  operation: editOperationV1Schema,
  entry: savedTimelineEntryV1Schema.nullable(),
  hiddenSpan: hiddenTimelineSpanV1Schema.nullable(),
  project: projectV1Schema.nullable().optional(),
  category: categoryV1Schema.nullable().optional(),
  fieldOverride: spanFieldOverrideV1Schema.nullable().optional(),
  workBlock: capturedWorkBlockV1Schema.nullable().optional(),
  affectedEntryIds: z.array(z.string().min(1)),
  affectedHiddenSpanIds: z.array(z.string().min(1)),
  affectedWorkBlockIds: z.array(z.string().min(1)).optional(),
  canUndo: z.boolean(),
});

export const editActorKindV1Schema = z.enum(["ui", "mcp-approved", "autopilot"]);

export const revisionSummaryV1Schema = z.object({
  autopilotRunId: z.uuid().optional(),
  sourceSuggestionId: z.uuid().optional(),
  sourceProvider: z.string().max(60).optional(),
  revision: z.number().int().positive(),
  operation: editOperationV1Schema,
  deviceId: z.string().min(1).max(256).nullable(),
  createdAt: z.iso.datetime(),
  undoneByRevision: z.number().int().positive().nullable(),
  actorKind: editActorKindV1Schema.optional(),
  actorTokenId: z.string().min(1).max(64).nullable().optional(),
  actorTokenLabel: z.string().min(1).max(120).nullable().optional(),
  proposalId: z.string().min(1).max(128).nullable().optional(),
  approvedAt: z.iso.datetime().nullable().optional(),
});

export const revisionsResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  currentRevision: z.number().int().nonnegative(),
  canUndo: z.boolean(),
  revisions: z.array(revisionSummaryV1Schema),
});

function validateEditedSpansAndTotals(
  spans: readonly z.infer<typeof editedTimelineSpanV1Schema>[],
  rangeStartMs: number,
  rangeEndMs: number,
  expectedTotals: z.infer<typeof editedTimelineTotalsV1Schema>,
  ctx: z.RefinementCtx,
): void {
  validateOrderedRangeSpans(spans, rangeStartMs, rangeEndMs, ["edited", "spans"], ctx);

  let observedActiveMs = 0;
  let manualEntryMs = 0;
  let hiddenMs = 0;
  let idleMs = 0;
  let unknownMs = 0;

  for (const span of spans) {
    if (span.kind === "manual-entry") {
      manualEntryMs += span.durationMs;
    } else if (span.kind === "hidden") {
      hiddenMs += span.durationMs;
    } else if (span.kind === "active") {
      observedActiveMs += span.durationMs;
    } else if (span.kind === "idle") {
      idleMs += span.durationMs;
    } else {
      unknownMs += span.durationMs;
    }
  }

  if (
    expectedTotals.observedActiveMs !== observedActiveMs ||
    expectedTotals.manualEntryMs !== manualEntryMs ||
    expectedTotals.activeMs !== observedActiveMs + manualEntryMs ||
    expectedTotals.hiddenMs !== hiddenMs ||
    expectedTotals.idleMs !== idleMs ||
    expectedTotals.unknownMs !== unknownMs
  ) {
    ctx.addIssue({
      code: "custom",
      message: "edited.totals must equal the exact millisecond sums of edited.spans by kind.",
      path: ["edited", "totals"],
    });
  }
}

function validateDeviceScopedEntriesAndHidden(
  deviceId: string,
  entries: readonly z.infer<typeof savedTimelineEntryV1Schema>[],
  hiddenSpans: readonly z.infer<typeof hiddenTimelineSpanV1Schema>[],
  ctx: z.RefinementCtx,
): void {
  const timedEntries: { readonly index: number; readonly startMs: number; readonly endMs: number }[] =
    [];

  for (const [index, entry] of entries.entries()) {
    if (entry.deviceId !== deviceId) {
      ctx.addIssue({
        code: "custom",
        message: "edited.entries must belong to the response device.",
        path: ["edited", "entries", index, "deviceId"],
      });
    }
    timedEntries.push({
      index,
      startMs: Date.parse(entry.start),
      endMs: Date.parse(entry.end),
    });
  }

  timedEntries.sort((left, right) => left.startMs - right.startMs || left.endMs - right.endMs);
  for (let i = 1; i < timedEntries.length; i += 1) {
    const prev = timedEntries[i - 1];
    const curr = timedEntries[i];
    if (prev !== undefined && curr !== undefined && curr.startMs < prev.endMs) {
      ctx.addIssue({
        code: "custom",
        message: "edited.entries must not overlap on the same device.",
        path: ["edited", "entries", curr.index, "start"],
      });
    }
  }

  for (const [index, span] of hiddenSpans.entries()) {
    if (span.deviceId !== deviceId) {
      ctx.addIssue({
        code: "custom",
        message: "edited.hiddenSpans must belong to the response device.",
        path: ["edited", "hiddenSpans", index, "deviceId"],
      });
    }
  }
}

export const editedTimelineResponseV1Schema = z
  .object({
    contractVersion: z.literal(CONTRACT_VERSION),
    reportingTimeZone: z.string().min(1),
    device: discoveredDeviceV1Schema,
    query: timelineResponseQueryV1Schema,
    range: timelineRangeV1Schema,
    state: activityReadStateV1Schema,
    truncated: z.boolean(),
    incompleteRanges: z.array(incompleteRangeV1Schema),
    webIncompleteRanges: z.array(incompleteWebRangeV1Schema).optional(),
    revision: z.number().int().nonnegative(),
    canUndo: z.boolean(),
    projects: z.array(projectV1Schema).optional(),
    categories: z.array(categoryV1Schema).optional(),
    observed: z.object({
      basis: z.literal("observed"),
      spans: z.array(timelineSpanV1Schema),
      totals: intervalTotalsV1Schema,
    }),
    edited: z.object({
      basis: z.literal("edited"),
      spans: z.array(editedTimelineSpanV1Schema),
      totals: editedTimelineTotalsV1Schema,
      entries: z.array(savedTimelineEntryV1Schema),
      hiddenSpans: z.array(hiddenTimelineSpanV1Schema),
      fieldOverrides: z.array(spanFieldOverrideV1Schema).optional(),
      workBlocks: z.array(capturedWorkBlockV1Schema).optional(),
    }),
  })
  .superRefine((response, ctx) => {
    for (const [index, override] of (response.edited.fieldOverrides ?? []).entries()) {
      if (override.deviceId !== response.device.deviceId) {
        ctx.addIssue({
          code: "custom",
          message: "edited.fieldOverrides must belong to the response device.",
          path: ["edited", "fieldOverrides", index, "deviceId"],
        });
      }
    }
    for (const [index, block] of (response.edited.workBlocks ?? []).entries()) {
      if (block.deviceId !== response.device.deviceId) {
        ctx.addIssue({
          code: "custom",
          message: "edited.workBlocks must belong to the response device.",
          path: ["edited", "workBlocks", index, "deviceId"],
        });
      }
    }
    const expectedTruncated = response.incompleteRanges.length > 0;
    if (response.truncated !== expectedTruncated) {
      ctx.addIssue({
        code: "custom",
        message: "truncated must equal whether incompleteRanges is non-empty.",
        path: ["truncated"],
      });
    }

    const rangeStartMs = Date.parse(response.range.start);
    const rangeEndMs = Date.parse(response.range.end);
    if (Number.isFinite(rangeStartMs) && Number.isFinite(rangeEndMs) && rangeEndMs > rangeStartMs) {
      validateObservedSpansAndTotals(
        response.observed.spans,
        rangeStartMs,
        rangeEndMs,
        response.observed.totals,
        ["observed"],
        ctx,
      );
      validateEditedSpansAndTotals(
        response.edited.spans,
        rangeStartMs,
        rangeEndMs,
        response.edited.totals,
        ctx,
      );
    }

    if (
      (response.state === "empty" || response.state === "missing-watcher") &&
      response.webIncompleteRanges !== undefined &&
      response.webIncompleteRanges.length > 0
    ) {
      ctx.addIssue({
        code: "custom",
        message: `state "${response.state}" cannot include webIncompleteRanges.`,
        path: ["webIncompleteRanges"],
      });
    }

    validateObservedStateInvariants(
      {
        state: response.state,
        device: response.device,
        spans: response.observed.spans,
        incompleteRanges: response.incompleteRanges,
        spansPath: ["observed", "spans"],
      },
      ctx,
    );

    validateDeviceScopedEntriesAndHidden(
      response.device.deviceId,
      response.edited.entries,
      response.edited.hiddenSpans,
      ctx,
    );
  });

export type UiSessionResponseV1 = z.infer<typeof uiSessionResponseV1Schema>;
export type SourceAnchorV1 = z.infer<typeof sourceAnchorV1Schema>;
export type SavedEntryKindV1 = z.infer<typeof savedEntryKindV1Schema>;
export type HiddenSpanReasonV1 = z.infer<typeof hiddenSpanReasonV1Schema>;
export type AnchorSourceStatusV1 = z.infer<typeof anchorSourceStatusV1Schema>;
export type ConflictResolutionStrategyV1 = z.infer<typeof conflictResolutionStrategyV1Schema>;
export type SavedTimelineEntryV1 = z.infer<typeof savedTimelineEntryV1Schema>;
export type HiddenTimelineSpanV1 = z.infer<typeof hiddenTimelineSpanV1Schema>;
export type EditedTimelineSpanV1 = z.infer<typeof editedTimelineSpanV1Schema>;
export type EditedTimelineTotalsV1 = z.infer<typeof editedTimelineTotalsV1Schema>;
export type EntryConflictSummaryV1 = z.infer<typeof entryConflictSummaryV1Schema>;
export type EntryConflictResponseV1 = z.infer<typeof entryConflictResponseV1Schema>;
export type CreateManualEntryRequestV1 = z.infer<typeof createManualEntryRequestV1Schema>;
export type UpdateManualEntryRequestV1 = z.infer<typeof updateManualEntryRequestV1Schema>;
export type DeleteManualEntryRequestV1 = z.infer<typeof deleteManualEntryRequestV1Schema>;
export type HideCapturedSpanRequestV1 = z.infer<typeof hideCapturedSpanRequestV1Schema>;
export type CorrectCapturedSpanRequestV1 = z.infer<typeof correctCapturedSpanRequestV1Schema>;
export type RestoreCorrectionRequestV1 = z.infer<typeof restoreCorrectionRequestV1Schema>;
export type SplitEntryRequestV1 = z.infer<typeof splitEntryRequestV1Schema>;
export type MergeEntriesRequestV1 = z.infer<typeof mergeEntriesRequestV1Schema>;
export type BatchAssignRangeRequestV1 = z.infer<typeof batchAssignRangeRequestV1Schema>;
export type BatchAssignEntryUpdateRequestV1 = z.infer<typeof batchAssignEntryUpdateRequestV1Schema>;
export type BatchAssignPinWorkBlockV1 = z.infer<typeof batchAssignPinWorkBlockV1Schema>;
export type BatchAssignUpdateWorkBlockV1 = z.infer<typeof batchAssignUpdateWorkBlockV1Schema>;
export type BatchAssignRequestV1 = z.infer<typeof batchAssignRequestV1Schema>;
export type WorkBlockFieldModeV1 = z.infer<typeof workBlockFieldModeV1Schema>;
export type EvidenceFingerprintV1 = z.infer<typeof evidenceFingerprintV1Schema>;
export type CapturedWorkBlockV1 = z.infer<typeof capturedWorkBlockV1Schema>;
export type ClearIntervalOverridesV1 = z.infer<typeof clearIntervalOverridesV1Schema>;
export type CreateWorkBlockRequestV1 = z.infer<typeof createWorkBlockRequestV1Schema>;
export type UpdateWorkBlockRequestV1 = z.infer<typeof updateWorkBlockRequestV1Schema>;
export type DeleteWorkBlockRequestV1 = z.infer<typeof deleteWorkBlockRequestV1Schema>;
export type SplitWorkBlockRequestV1 = z.infer<typeof splitWorkBlockRequestV1Schema>;
export type MergeWorkBlocksRequestV1 = z.infer<typeof mergeWorkBlocksRequestV1Schema>;
export type ConvertWorkBlockToEntryRequestV1 = z.infer<
  typeof convertWorkBlockToEntryRequestV1Schema
>;
export type RepairCorrectionsToWorkBlocksRequestV1 = z.infer<
  typeof repairCorrectionsToWorkBlocksRequestV1Schema
>;
export type UndoRevisionRequestV1 = z.infer<typeof undoRevisionRequestV1Schema>;
export type EditOperationV1 = z.infer<typeof editOperationV1Schema>;
export type EditActorKindV1 = z.infer<typeof editActorKindV1Schema>;
export type EditMutationResponseV1 = z.infer<typeof editMutationResponseV1Schema>;
export type RevisionSummaryV1 = z.infer<typeof revisionSummaryV1Schema>;
export type RevisionsResponseV1 = z.infer<typeof revisionsResponseV1Schema>;
export type EditedTimelineResponseV1 = z.infer<typeof editedTimelineResponseV1Schema>;

export function parseUiSessionResponseV1(input: unknown): UiSessionResponseV1 {
  return uiSessionResponseV1Schema.parse(input);
}

export function parseEditMutationResponseV1(input: unknown): EditMutationResponseV1 {
  return editMutationResponseV1Schema.parse(input);
}

export function parseEditedTimelineResponseV1(input: unknown): EditedTimelineResponseV1 {
  return editedTimelineResponseV1Schema.parse(input);
}

export function parseRevisionsResponseV1(input: unknown): RevisionsResponseV1 {
  return revisionsResponseV1Schema.parse(input);
}

export function parseEntryConflictResponseV1(input: unknown): EntryConflictResponseV1 {
  return entryConflictResponseV1Schema.parse(input);
}
