import { randomUUID } from "node:crypto";
import {
  checkWorkBlockMergeEligibility,
  findConflictingWorkBlocks,
  parseIsoInstantMs,
  planEntryConflictResolution,
  planSpanFieldOverrideMutation,
  validateSplitWorkBlock,
  type CapturedWorkBlock,
  type HiddenTimelineSpan,
  type SavedTimelineEntry,
  type SpanFieldOverride,
} from "../../domain/index.ts";
import {
  applyConflictPlan,
  assertValidCategoryRef,
  assertValidProjectRef,
  checkExpectedRevision,
  commitRevision,
  normalizeHalfOpenPair,
  normalizeRequiredLabel,
  type MutationBackend,
} from "./mutationEngine.ts";
import {
  StorageConflictError,
  StorageNotFoundError,
  type ConvertWorkBlockToEntryCommand,
  type CreateWorkBlockCommand,
  type DeleteWorkBlockCommand,
  type MergeWorkBlocksCommand,
  type RepairCorrectionsToWorkBlocksCommand,
  type RepositoryMutationResult,
  type SplitWorkBlockCommand,
  type UpdateWorkBlockCommand,
} from "./repository.ts";

function toBlockConflictError(blocks: readonly CapturedWorkBlock[]): StorageConflictError {
  return new StorageConflictError(
    "Work Block overlaps an existing Work Block on this device.",
    blocks.map((block) => ({
      entryId: block.id,
      label: block.label.trim().length > 0 ? block.label.trim() : "Work Block",
      start: block.start,
      end: block.end,
    })),
  );
}

function clearOverlappingIntervalOverrides(
  backend: MutationBackend,
  deviceId: string,
  startIso: string,
  endIso: string,
  clear: { readonly project?: boolean; readonly category?: boolean } | undefined,
  nowIso: string,
): {
  readonly beforeFieldOverrides: SpanFieldOverride[];
  readonly afterFieldOverrides: SpanFieldOverride[];
} {
  if (clear === undefined || (clear.project !== true && clear.category !== true)) {
    return { beforeFieldOverrides: [], afterFieldOverrides: [] };
  }
  const existing = backend.listFieldOverridesForDevice(deviceId);
  const plan = planSpanFieldOverrideMutation({
    deviceId,
    startIso,
    endIso,
    ...(clear.project === true ? { project: { mode: "automatic" as const } } : {}),
    ...(clear.category === true ? { category: { mode: "automatic" as const } } : {}),
    sourceAnchors: [],
    existingDeviceOverrides: existing,
    nowIso,
    createId: () => `ovr-${randomUUID()}`,
  });

  for (const removed of plan.removed) {
    backend.deleteFieldOverrideById(removed.id);
  }
  for (const upserted of plan.upserted) {
    backend.upsertFieldOverride(upserted);
  }
  return {
    beforeFieldOverrides: [...plan.removed],
    afterFieldOverrides: [...plan.upserted],
  };
}

export function executeCreateWorkBlock(
  backend: MutationBackend,
  command: CreateWorkBlockCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const { start: startIso, end: endIso } = normalizeHalfOpenPair(command.start, command.end);

  const overlapping = findConflictingWorkBlocks(
    backend.listWorkBlocksForDevice(command.deviceId),
    command.deviceId,
    startIso,
    endIso,
  );
  if (overlapping.length > 0) {
    throw toBlockConflictError(overlapping);
  }

  const projectMode = command.projectMode ?? "inherit";
  const categoryMode = command.categoryMode ?? "inherit";
  const projectId =
    projectMode === "manual" ? assertValidProjectRef(backend, command.projectId) : null;
  const categoryId =
    categoryMode === "manual" ? assertValidCategoryRef(backend, command.categoryId) : null;

  const block: CapturedWorkBlock = {
    id: `blk-${randomUUID()}`,
    deviceId: command.deviceId,
    label: (command.label ?? "").trim(),
    note: command.note ?? "",
    start: startIso,
    end: endIso,
    projectMode,
    projectId,
    categoryMode,
    categoryId,
    hidden: command.hidden ?? false,
    evidenceFingerprint: command.evidenceFingerprint ?? null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const { beforeFieldOverrides, afterFieldOverrides } = clearOverlappingIntervalOverrides(
    backend,
    command.deviceId,
    startIso,
    endIso,
    command.clearIntervalOverrides,
    nowIso,
  );
  backend.upsertWorkBlock(block);

  return commitRevision(backend, {
    currentRevision,
    operation: "create-work-block",
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    workBlock: block,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    ...(beforeFieldOverrides.length > 0 || afterFieldOverrides.length > 0
      ? { beforeFieldOverrides, afterFieldOverrides }
      : {}),
    beforeWorkBlocks: [],
    afterWorkBlocks: [block],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
    affectedWorkBlockIds: [block.id],
  });
}

export function executeUpdateWorkBlock(
  backend: MutationBackend,
  blockId: string,
  command: UpdateWorkBlockCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const existing = backend.getWorkBlockById(blockId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Work Block "${blockId}" was not found.`);
  }

  let nextStart = existing.start;
  let nextEnd = existing.end;
  if (command.start !== undefined || command.end !== undefined) {
    if (command.start === undefined || command.end === undefined) {
      throw new RangeError("Both start and end must be provided when resizing a Work Block.");
    }
    const pair = normalizeHalfOpenPair(command.start, command.end);
    nextStart = pair.start;
    nextEnd = pair.end;
    const overlapping = findConflictingWorkBlocks(
      backend.listWorkBlocksForDevice(existing.deviceId),
      existing.deviceId,
      nextStart,
      nextEnd,
      existing.id,
    );
    if (overlapping.length > 0) {
      throw toBlockConflictError(overlapping);
    }
  }

  const nextProjectMode = command.projectMode ?? existing.projectMode;
  const nextCategoryMode = command.categoryMode ?? existing.categoryMode;
  if (
    nextProjectMode === "inherit" &&
    command.projectId !== undefined &&
    command.projectId !== null
  ) {
    throw new RangeError("projectId must be null when projectMode is inherit.");
  }
  if (
    nextCategoryMode === "inherit" &&
    command.categoryId !== undefined &&
    command.categoryId !== null
  ) {
    throw new RangeError("categoryId must be null when categoryMode is inherit.");
  }
  const rawProjectId =
    command.projectId !== undefined ? command.projectId : existing.projectId;
  const rawCategoryId =
    command.categoryId !== undefined ? command.categoryId : existing.categoryId;

  const nextProjectId =
    nextProjectMode === "manual" ? assertValidProjectRef(backend, rawProjectId) : null;
  const nextCategoryId =
    nextCategoryMode === "manual" ? assertValidCategoryRef(backend, rawCategoryId) : null;

  const boundsChanged = nextStart !== existing.start || nextEnd !== existing.end;

  const updated: CapturedWorkBlock = {
    ...existing,
    label: command.label !== undefined ? command.label.trim() : existing.label,
    note: command.note !== undefined ? command.note : existing.note,
    start: nextStart,
    end: nextEnd,
    projectMode: nextProjectMode,
    projectId: nextProjectId,
    categoryMode: nextCategoryMode,
    categoryId: nextCategoryId,
    hidden: command.hidden !== undefined ? command.hidden : existing.hidden,
    evidenceFingerprint:
      command.evidenceFingerprint !== undefined
        ? command.evidenceFingerprint
        : boundsChanged
          ? null
          : existing.evidenceFingerprint,
    updatedAt: nowIso,
  };

  const { beforeFieldOverrides, afterFieldOverrides } = clearOverlappingIntervalOverrides(
    backend,
    existing.deviceId,
    nextStart,
    nextEnd,
    command.clearIntervalOverrides,
    nowIso,
  );
  backend.upsertWorkBlock(updated);

  return commitRevision(backend, {
    currentRevision,
    operation: "update-work-block",
    deviceId: existing.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    workBlock: updated,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    ...(beforeFieldOverrides.length > 0 || afterFieldOverrides.length > 0
      ? { beforeFieldOverrides, afterFieldOverrides }
      : {}),
    beforeWorkBlocks: [existing],
    afterWorkBlocks: [updated],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
    affectedWorkBlockIds: [updated.id],
  });
}

export function executeDeleteWorkBlock(
  backend: MutationBackend,
  blockId: string,
  command: DeleteWorkBlockCommand | undefined,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command?.expectedRevision);
  const existing = backend.getWorkBlockById(blockId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Work Block "${blockId}" was not found.`);
  }

  backend.deleteWorkBlockById(existing.id);

  return commitRevision(backend, {
    currentRevision,
    operation: "delete-work-block",
    deviceId: existing.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    workBlock: null,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeWorkBlocks: [existing],
    afterWorkBlocks: [],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
    affectedWorkBlockIds: [existing.id],
  });
}

export function executeSplitWorkBlock(
  backend: MutationBackend,
  blockId: string,
  command: SplitWorkBlockCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const existing = backend.getWorkBlockById(blockId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Work Block "${blockId}" was not found.`);
  }

  const validation = validateSplitWorkBlock(existing, command.splitAt);
  if (!validation.ok) {
    throw new RangeError(validation.message);
  }

  const first: CapturedWorkBlock = {
    ...existing,
    end: validation.splitAtIso,
    evidenceFingerprint:
      command.firstFingerprint !== undefined ? command.firstFingerprint : null,
    updatedAt: nowIso,
  };
  const second: CapturedWorkBlock = {
    id: `blk-${randomUUID()}`,
    deviceId: existing.deviceId,
    label: command.secondLabel !== undefined ? command.secondLabel.trim() : existing.label,
    note: command.secondNote !== undefined ? command.secondNote : existing.note,
    start: validation.splitAtIso,
    end: existing.end,
    projectMode: existing.projectMode,
    projectId: existing.projectId,
    categoryMode: existing.categoryMode,
    categoryId: existing.categoryId,
    hidden: existing.hidden,
    evidenceFingerprint:
      command.secondFingerprint !== undefined ? command.secondFingerprint : null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  backend.upsertWorkBlock(first);
  backend.upsertWorkBlock(second);

  return commitRevision(backend, {
    currentRevision,
    operation: "split-work-block",
    deviceId: existing.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    workBlock: first,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeWorkBlocks: [existing],
    afterWorkBlocks: [first, second],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
    affectedWorkBlockIds: [first.id, second.id],
  });
}

export function executeMergeWorkBlocks(
  backend: MutationBackend,
  command: MergeWorkBlocksCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const first = backend.getWorkBlockById(command.firstBlockId);
  if (first === undefined || first.deviceId !== command.deviceId) {
    throw new StorageNotFoundError(
      `Work Block "${command.firstBlockId}" was not found on device "${command.deviceId}".`,
    );
  }
  const second = backend.getWorkBlockById(command.secondBlockId);
  if (second === undefined || second.deviceId !== command.deviceId) {
    throw new StorageNotFoundError(
      `Work Block "${command.secondBlockId}" was not found on device "${command.deviceId}".`,
    );
  }

  const check = checkWorkBlockMergeEligibility(
    first,
    second,
    backend.listWorkBlocksForDevice(command.deviceId),
  );
  if (!check.ok) {
    throw new RangeError(check.reasons[0] ?? "Work Blocks cannot be merged.");
  }
  if (command.note === undefined && check.combinedNoteExceedsLimit) {
    throw new RangeError(
      `Combined private notes (${String(check.combinedNoteLength)} characters) exceed the 4000-character limit. Provide an explicit merged note.`,
    );
  }
  if (command.hidden === undefined && check.hiddenDiffers) {
    throw new RangeError(
      "Work Blocks have different visibility states (one hidden, one visible). Provide an explicit hidden value when merging.",
    );
  }

  const projectMode = command.projectMode ?? check.earlier.projectMode;
  const categoryMode = command.categoryMode ?? check.earlier.categoryMode;
  if (
    projectMode === "inherit" &&
    command.projectId !== undefined &&
    command.projectId !== null
  ) {
    throw new RangeError("projectId must be null when projectMode is inherit.");
  }
  if (
    categoryMode === "inherit" &&
    command.categoryId !== undefined &&
    command.categoryId !== null
  ) {
    throw new RangeError("categoryId must be null when categoryMode is inherit.");
  }
  const projectId =
    projectMode === "manual"
      ? assertValidProjectRef(
          backend,
          command.projectId !== undefined ? command.projectId : check.earlier.projectId,
        )
      : null;
  const categoryId =
    categoryMode === "manual"
      ? assertValidCategoryRef(
          backend,
          command.categoryId !== undefined ? command.categoryId : check.earlier.categoryId,
        )
      : null;

  const merged: CapturedWorkBlock = {
    ...check.earlier,
    label: command.label !== undefined ? command.label.trim() : check.suggestedLabel,
    note: command.note !== undefined ? command.note : check.suggestedNote,
    start: check.mergedStart,
    end: check.mergedEnd,
    projectMode,
    projectId,
    categoryMode,
    categoryId,
    hidden: command.hidden !== undefined ? command.hidden : check.earlier.hidden,
    evidenceFingerprint:
      command.evidenceFingerprint !== undefined ? command.evidenceFingerprint : null,
    updatedAt: nowIso,
  };

  backend.upsertWorkBlock(merged);
  backend.deleteWorkBlockById(check.later.id);

  return commitRevision(backend, {
    currentRevision,
    operation: "merge-work-blocks",
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    workBlock: merged,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeWorkBlocks: [check.earlier, check.later],
    afterWorkBlocks: [merged],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
    affectedWorkBlockIds: [check.earlier.id, check.later.id],
  });
}

export function executeConvertWorkBlockToEntry(
  backend: MutationBackend,
  blockId: string,
  command: ConvertWorkBlockToEntryCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const existing = backend.getWorkBlockById(blockId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Work Block "${blockId}" was not found.`);
  }

  const label = normalizeRequiredLabel(command.label);
  const projectId = assertValidProjectRef(
    backend,
    command.projectId !== undefined
      ? command.projectId
      : existing.projectMode === "manual"
        ? existing.projectId
        : null,
  );
  const categoryId = assertValidCategoryRef(
    backend,
    command.categoryId !== undefined
      ? command.categoryId
      : existing.categoryMode === "manual"
        ? existing.categoryId
        : null,
  );

  const conflictPlan = planEntryConflictResolution(
    backend.listEntriesForDevice(existing.deviceId),
    existing.deviceId,
    existing.start,
    existing.end,
    command.conflictResolution ?? "reject",
  );
  if (!conflictPlan.ok) {
    throw new StorageConflictError(
      "Converted entry overlaps one or more existing saved entries.",
      conflictPlan.conflicts,
    );
  }

  const beforeEntries = new Map<string, SavedTimelineEntry>();
  const afterEntries = new Map<string, SavedTimelineEntry>();
  const beforeHidden = new Map<string, HiddenTimelineSpan>();
  const afterHidden = new Map<string, HiddenTimelineSpan>();
  const affectedEntryIds = new Set<string>();
  const affectedHiddenIds = new Set<string>();

  applyConflictPlan(
    backend,
    conflictPlan,
    nowIso,
    beforeEntries,
    afterEntries,
    beforeHidden,
    afterHidden,
    affectedEntryIds,
    affectedHiddenIds,
  );

  const entry: SavedTimelineEntry = {
    id: `entry-${randomUUID()}`,
    deviceId: existing.deviceId,
    kind: "manual",
    label,
    note: command.note !== undefined ? command.note : existing.note,
    start: existing.start,
    end: existing.end,
    projectId,
    categoryId,
    hiddenSpanId: null,
    sourceAnchors: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  backend.upsertEntry(entry);
  afterEntries.set(entry.id, entry);
  affectedEntryIds.add(entry.id);
  backend.deleteWorkBlockById(existing.id);

  return commitRevision(backend, {
    currentRevision,
    operation: "convert-work-block-to-entry",
    deviceId: existing.deviceId,
    createdAt: nowIso,
    entry,
    hiddenSpan: null,
    workBlock: null,
    beforeEntries: [...beforeEntries.values()],
    afterEntries: [...afterEntries.values()],
    beforeHiddenSpans: [...beforeHidden.values()],
    afterHiddenSpans: [...afterHidden.values()],
    beforeWorkBlocks: [existing],
    afterWorkBlocks: [],
    affectedEntryIds: [...affectedEntryIds],
    affectedHiddenSpanIds: [...affectedHiddenIds],
    affectedWorkBlockIds: [existing.id],
  });
}

/**
 * Safely converts validated legacy label-only `correction` entries (with exact matching
 * linked hidden span bounds and no overlapping Work Block) into `CapturedWorkBlock`s in one
 * atomic undoable revision, restoring 100% app/site attribution.
 */
export function executeRepairCorrectionsToWorkBlocks(
  backend: MutationBackend,
  command: RepairCorrectionsToWorkBlocksCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  if (command.correctionIds.length === 0) {
    throw new RangeError("Provide at least one legacy correction ID to repair.");
  }

  const existingBlocks = [...backend.listWorkBlocksForDevice(command.deviceId)];
  const beforeEntries: SavedTimelineEntry[] = [];
  const beforeHiddenSpans: HiddenTimelineSpan[] = [];
  const afterWorkBlocks: CapturedWorkBlock[] = [];
  const seenIds = new Set<string>();

  for (const correctionId of command.correctionIds) {
    if (seenIds.has(correctionId)) {
      throw new RangeError(`Duplicate correctionId "${correctionId}".`);
    }
    seenIds.add(correctionId);

    const entry = backend.getEntryById(correctionId);
    if (entry === undefined || entry.deviceId !== command.deviceId) {
      throw new StorageNotFoundError(
        `Correction entry "${correctionId}" was not found on device "${command.deviceId}".`,
      );
    }
    if (entry.kind !== "correction" || entry.hiddenSpanId === null) {
      throw new RangeError(
        `Entry "${correctionId}" is not a linked captured-span correction and cannot be repaired.`,
      );
    }
    const hidden = backend.getHiddenSpanById(entry.hiddenSpanId);
    if (
      hidden === undefined ||
      hidden.deviceId !== command.deviceId ||
      parseIsoInstantMs(hidden.start) !== parseIsoInstantMs(entry.start) ||
      parseIsoInstantMs(hidden.end) !== parseIsoInstantMs(entry.end)
    ) {
      throw new RangeError(
        `Correction "${correctionId}" does not match its original captured bounds and cannot be converted safely.`,
      );
    }
    const conflicting = findConflictingWorkBlocks(
      [...existingBlocks, ...afterWorkBlocks],
      command.deviceId,
      entry.start,
      entry.end,
    );
    if (conflicting.length > 0) {
      throw toBlockConflictError(conflicting);
    }

    const hasProject = entry.projectId !== undefined && entry.projectId !== null;
    const hasCategory = entry.categoryId !== undefined && entry.categoryId !== null;
    const block: CapturedWorkBlock = {
      id: `blk-${randomUUID()}`,
      deviceId: command.deviceId,
      label: entry.label.trim(),
      note: entry.note,
      start: entry.start,
      end: entry.end,
      projectMode: hasProject ? "manual" : "inherit",
      projectId: hasProject ? (entry.projectId ?? null) : null,
      categoryMode: hasCategory ? "manual" : "inherit",
      categoryId: hasCategory ? (entry.categoryId ?? null) : null,
      hidden: false,
      evidenceFingerprint: command.fingerprintsByCorrectionId?.[entry.id] ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    beforeEntries.push(entry);
    beforeHiddenSpans.push(hidden);
    afterWorkBlocks.push(block);
  }

  for (const entry of beforeEntries) {
    backend.deleteEntryById(entry.id);
  }
  for (const hidden of beforeHiddenSpans) {
    backend.deleteHiddenSpanById(hidden.id);
  }
  for (const block of afterWorkBlocks) {
    backend.upsertWorkBlock(block);
  }

  return commitRevision(backend, {
    currentRevision,
    operation: "repair-corrections-to-work-blocks",
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    workBlock: afterWorkBlocks[0] ?? null,
    beforeEntries,
    afterEntries: [],
    beforeHiddenSpans,
    afterHiddenSpans: [],
    beforeWorkBlocks: [],
    afterWorkBlocks,
    affectedEntryIds: beforeEntries.map((item) => item.id),
    affectedHiddenSpanIds: beforeHiddenSpans.map((item) => item.id),
    affectedWorkBlockIds: afterWorkBlocks.map((item) => item.id),
  });
}
