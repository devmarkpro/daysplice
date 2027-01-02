import { directChoices, type DirectChoice } from "../../domain/corrections.ts";
import { randomUUID } from "node:crypto";
import type { EditOperationV1, RevisionSummaryV1 } from "../../contracts/index.ts";
import {
  assertValidHalfOpenInterval,
  BATCH_ASSIGN_MAX_ENTRY_UPDATES,
  BATCH_ASSIGN_MAX_RANGES,
  BATCH_ASSIGN_MAX_TOTAL_ANCHORS,
  checkMergeCompatibility,
  findConflictingWorkBlocks,
  materializeAssignmentRules,
  parseIsoInstantMs,
  planEntryConflictResolution,
  planSpanFieldOverrideMutation,
  resolveUniformOverrideFieldForRange,
  validateAssignmentRuleset,
  validateSplitEntry,
  type AssignmentRule,
  type CapturedWorkBlock,
  type Category,
  type ConflictResolutionPlan,
  type HiddenTimelineSpan,
  type Project,
  type SavedTimelineEntry,
  type SourceAnchor,
  type SpanFieldOverride,
} from "../../domain/index.ts";
import {
  StorageConflictError,
  StorageNotFoundError,
  StorageNothingToUndoError,
  StorageRevisionConflictError,
  type BatchAssignCommand,
  type CorrectCapturedSpanCommand,
  type CreateCategoryCommand,
  type CreateEntryCommand,
  type CreateProjectCommand,
  type DeleteEntryCommand,
  type DeleteSpanFieldOverrideCommand,
  type HideSpanCommand,
  type MergeEntriesCommand,
  type ReplaceRulesCommand,
  type RepositoryMutationResult,
  type RestoreCorrectionCommand,
  type SetSpanFieldOverrideCommand,
  type SplitEntryCommand,
  type UndoRevisionCommand,
  type UpdateCategoryCommand,
  type UpdateEntryCommand,
  type UpdateProjectCommand,
} from "./repository.ts";

export interface RevisionSnapshot {
  readonly corrections?: readonly DirectChoice[];
  readonly beforeOwners?: readonly { kind: "label" | "rule" | "assignment"; id: string; runId: string }[];
  readonly beforeEntries: readonly SavedTimelineEntry[];
  readonly afterEntries: readonly SavedTimelineEntry[];
  readonly beforeHiddenSpans: readonly HiddenTimelineSpan[];
  readonly afterHiddenSpans: readonly HiddenTimelineSpan[];
  readonly beforeProjects?: readonly Project[];
  readonly afterProjects?: readonly Project[];
  readonly beforeCategories?: readonly Category[];
  readonly afterCategories?: readonly Category[];
  readonly beforeFieldOverrides?: readonly SpanFieldOverride[];
  readonly afterFieldOverrides?: readonly SpanFieldOverride[];
  readonly beforeWorkBlocks?: readonly CapturedWorkBlock[];
  readonly afterWorkBlocks?: readonly CapturedWorkBlock[];
  readonly beforeRules?: readonly AssignmentRule[];
  readonly afterRules?: readonly AssignmentRule[];
}

export interface StoredRevisionRecord extends RevisionSummaryV1 {
  readonly snapshot: RevisionSnapshot;
}

export interface MutationBackend {
  getCurrentRevision(): number;
  setCurrentRevision(revision: number): void;
  getEntryById(entryId: string): SavedTimelineEntry | undefined;
  getHiddenSpanById(hiddenSpanId: string): HiddenTimelineSpan | undefined;
  listEntriesForDevice(deviceId: string): SavedTimelineEntry[];
  upsertEntry(entry: SavedTimelineEntry): void;
  deleteEntryById(entryId: string): void;
  upsertHiddenSpan(span: HiddenTimelineSpan): void;
  deleteHiddenSpanById(hiddenSpanId: string): void;
  getProjectById(projectId: string): Project | undefined;
  listProjects(): Project[];
  upsertProject(project: Project): void;
  deleteProjectById(projectId: string): void;
  getCategoryById(categoryId: string): Category | undefined;
  listCategories(): Category[];
  upsertCategory(category: Category): void;
  deleteCategoryById(categoryId: string): void;
  getFieldOverrideById(overrideId: string): SpanFieldOverride | undefined;
  listFieldOverridesForDevice(deviceId: string): SpanFieldOverride[];
  upsertFieldOverride(override: SpanFieldOverride): void;
  deleteFieldOverrideById(overrideId: string): void;
  getWorkBlockById(blockId: string): CapturedWorkBlock | undefined;
  listWorkBlocksForDevice(deviceId: string): CapturedWorkBlock[];
  upsertWorkBlock(block: CapturedWorkBlock): void;
  deleteWorkBlockById(blockId: string): void;
  listRules(): AssignmentRule[];
  upsertRule(rule: AssignmentRule): void;
  deleteRuleById(ruleId: string): void;
  appendRevision(record: StoredRevisionRecord): void;
  findLatestUndoableRevision(): StoredRevisionRecord | undefined;
  markRevisionUndone(targetRevision: number, undoneByRevision: number): void;
  hasUndoableRevision(): boolean;
}

function normalizeIsoInstant(iso: string): string {
  return new Date(parseIsoInstantMs(iso)).toISOString();
}

export function normalizeHalfOpenPair(startIso: string, endIso: string): {
  readonly start: string;
  readonly end: string;
} {
  const start = normalizeIsoInstant(startIso);
  const end = normalizeIsoInstant(endIso);
  assertValidHalfOpenInterval({ startMs: Date.parse(start), endMs: Date.parse(end) });
  return { start, end };
}

export function normalizeRequiredLabel(rawLabel: string, entityName = "Entry label"): string {
  const trimmed = rawLabel.trim();
  if (trimmed.length === 0) {
    throw new RangeError(`${entityName} must not be empty.`);
  }
  return trimmed;
}

export function assertValidProjectRef(backend: MutationBackend, projectId: string | null | undefined): string | null {
  if (projectId === undefined || projectId === null) {
    return null;
  }
  const found = backend.getProjectById(projectId);
  if (found === undefined) {
    throw new RangeError(`Project "${projectId}" does not exist.`);
  }
  return found.id;
}

export function assertValidCategoryRef(
  backend: MutationBackend,
  categoryId: string | null | undefined,
): string | null {
  if (categoryId === undefined || categoryId === null) {
    return null;
  }
  const found = backend.getCategoryById(categoryId);
  if (found === undefined) {
    throw new RangeError(`Category "${categoryId}" does not exist.`);
  }
  return found.id;
}

export function assertUniqueCatalogName(
  existing: readonly { readonly id: string; readonly name: string }[],
  nextName: string,
  entityLabel: string,
  excludeId?: string,
): void {
  const normalized = nextName.toLowerCase();
  const duplicate = existing.find(
    (item) => item.id !== excludeId && item.name.trim().toLowerCase() === normalized,
  );
  if (duplicate !== undefined) {
    throw new RangeError(`A ${entityLabel} named "${duplicate.name}" already exists.`);
  }
}

function normalizeSourceAnchors(anchors: readonly SourceAnchor[] | undefined): SourceAnchor[] {
  return (anchors ?? []).map((anchor) => {
    const pair = normalizeHalfOpenPair(anchor.originalStart, anchor.originalEnd);
    return {
      bucketId: anchor.bucketId,
      eventId: anchor.eventId,
      originalStart: pair.start,
      originalEnd: pair.end,
    };
  });
}

export function checkExpectedRevision(
  backend: MutationBackend,
  expectedRevision: number | undefined,
): number {
  const currentRevision = backend.getCurrentRevision();
  if (expectedRevision !== undefined && expectedRevision !== currentRevision) {
    throw new StorageRevisionConflictError(expectedRevision, currentRevision);
  }
  return currentRevision;
}

export function applyConflictPlan(
  backend: MutationBackend,
  plan: Extract<ConflictResolutionPlan, { readonly ok: true }>,
  nowIso: string,
  beforeEntries: Map<string, SavedTimelineEntry>,
  afterEntries: Map<string, SavedTimelineEntry>,
  beforeHidden: Map<string, HiddenTimelineSpan>,
  afterHidden: Map<string, HiddenTimelineSpan>,
  affectedEntryIds: Set<string>,
  affectedHiddenIds: Set<string>,
): void {
  for (const deleteId of plan.deleteIds) {
    const existing = backend.getEntryById(deleteId);
    if (existing === undefined) {
      continue;
    }
    beforeEntries.set(existing.id, existing);
    backend.deleteEntryById(existing.id);
    afterEntries.delete(existing.id);
    affectedEntryIds.add(existing.id);

    if (existing.hiddenSpanId !== null) {
      const linkedHidden = backend.getHiddenSpanById(existing.hiddenSpanId);
      if (linkedHidden !== undefined) {
        beforeHidden.set(linkedHidden.id, linkedHidden);
        const unlinked: HiddenTimelineSpan = { ...linkedHidden, linkedEntryId: null };
        backend.upsertHiddenSpan(unlinked);
        afterHidden.set(unlinked.id, unlinked);
        affectedHiddenIds.add(unlinked.id);
      }
    }
  }

  for (const update of plan.updates) {
    const existing = backend.getEntryById(update.entryId);
    if (existing === undefined) {
      continue;
    }
    if (!beforeEntries.has(existing.id)) {
      beforeEntries.set(existing.id, existing);
    }
    const updated: SavedTimelineEntry = {
      ...existing,
      start: normalizeIsoInstant(update.start),
      end: normalizeIsoInstant(update.end),
      updatedAt: nowIso,
    };
    backend.upsertEntry(updated);
    afterEntries.set(updated.id, updated);
    affectedEntryIds.add(updated.id);
  }

  for (const split of plan.splits) {
    const splitEntry: SavedTimelineEntry = {
      id: `entry-${randomUUID()}`,
      deviceId: split.fromEntry.deviceId,
      kind: "manual",
      label: split.fromEntry.label,
      note: split.fromEntry.note,
      start: normalizeIsoInstant(split.start),
      end: normalizeIsoInstant(split.end),
      projectId: split.fromEntry.projectId ?? null,
      categoryId: split.fromEntry.categoryId ?? null,
      hiddenSpanId: null,
      sourceAnchors: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    backend.upsertEntry(splitEntry);
    afterEntries.set(splitEntry.id, splitEntry);
    affectedEntryIds.add(splitEntry.id);
  }
}

export function commitRevision(
  backend: MutationBackend,
  params: {
    readonly currentRevision: number;
    readonly operation: EditOperationV1;
    readonly deviceId: string | null;
    readonly createdAt: string;
    readonly entry: SavedTimelineEntry | null;
    readonly hiddenSpan: HiddenTimelineSpan | null;
    readonly project?: Project | null;
    readonly category?: Category | null;
    readonly fieldOverride?: SpanFieldOverride | null;
    readonly workBlock?: CapturedWorkBlock | null;
    readonly rules?: readonly AssignmentRule[];
    readonly beforeEntries: readonly SavedTimelineEntry[];
    readonly afterEntries: readonly SavedTimelineEntry[];
    readonly beforeHiddenSpans: readonly HiddenTimelineSpan[];
    readonly afterHiddenSpans: readonly HiddenTimelineSpan[];
    readonly corrections?: readonly DirectChoice[];
    readonly beforeProjects?: readonly Project[];
    readonly afterProjects?: readonly Project[];
    readonly beforeCategories?: readonly Category[];
    readonly afterCategories?: readonly Category[];
    readonly beforeFieldOverrides?: readonly SpanFieldOverride[];
    readonly afterFieldOverrides?: readonly SpanFieldOverride[];
    readonly beforeWorkBlocks?: readonly CapturedWorkBlock[];
    readonly afterWorkBlocks?: readonly CapturedWorkBlock[];
    readonly beforeRules?: readonly AssignmentRule[];
    readonly afterRules?: readonly AssignmentRule[];
    readonly affectedEntryIds: readonly string[];
    readonly affectedHiddenSpanIds: readonly string[];
    readonly affectedWorkBlockIds?: readonly string[];
  },
): RepositoryMutationResult {
  const nextRevision = params.currentRevision + 1;
  backend.setCurrentRevision(nextRevision);
  backend.appendRevision({
    revision: nextRevision,
    operation: params.operation,
    deviceId: params.deviceId,
    createdAt: params.createdAt,
    undoneByRevision: null,
    snapshot: {
      ...(params.corrections ? { corrections: params.corrections } : {}),
      beforeEntries: params.beforeEntries,
      afterEntries: params.afterEntries,
      beforeHiddenSpans: params.beforeHiddenSpans,
      afterHiddenSpans: params.afterHiddenSpans,
      ...(params.beforeProjects !== undefined ? { beforeProjects: params.beforeProjects } : {}),
      ...(params.afterProjects !== undefined ? { afterProjects: params.afterProjects } : {}),
      ...(params.beforeCategories !== undefined
        ? { beforeCategories: params.beforeCategories }
        : {}),
      ...(params.afterCategories !== undefined ? { afterCategories: params.afterCategories } : {}),
      ...(params.beforeFieldOverrides !== undefined
        ? { beforeFieldOverrides: params.beforeFieldOverrides }
        : {}),
      ...(params.afterFieldOverrides !== undefined
        ? { afterFieldOverrides: params.afterFieldOverrides }
        : {}),
      ...(params.beforeWorkBlocks !== undefined
        ? { beforeWorkBlocks: params.beforeWorkBlocks }
        : {}),
      ...(params.afterWorkBlocks !== undefined ? { afterWorkBlocks: params.afterWorkBlocks } : {}),
      ...(params.beforeRules !== undefined ? { beforeRules: params.beforeRules } : {}),
      ...(params.afterRules !== undefined ? { afterRules: params.afterRules } : {}),
    },
  });

  return {
    revision: nextRevision,
    operation: params.operation,
    entry: params.entry,
    hiddenSpan: params.hiddenSpan,
    ...(params.project !== undefined ? { project: params.project } : {}),
    ...(params.category !== undefined ? { category: params.category } : {}),
    ...(params.fieldOverride !== undefined ? { fieldOverride: params.fieldOverride } : {}),
    ...(params.workBlock !== undefined ? { workBlock: params.workBlock } : {}),
    ...(params.rules !== undefined ? { rules: params.rules } : {}),
    affectedEntryIds: [...params.affectedEntryIds],
    affectedHiddenSpanIds: [...params.affectedHiddenSpanIds],
    ...(params.affectedWorkBlockIds !== undefined
      ? { affectedWorkBlockIds: [...params.affectedWorkBlockIds] }
      : {}),
    canUndo: backend.hasUndoableRevision(),
  };
}

export function executeCreateEntry(
  backend: MutationBackend,
  command: CreateEntryCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const label = normalizeRequiredLabel(command.label);
  const { start: startIso, end: endIso } = normalizeHalfOpenPair(command.start, command.end);
  const projectId = assertValidProjectRef(backend, command.projectId);
  const categoryId = assertValidCategoryRef(backend, command.categoryId);
  const strategy = command.conflictResolution ?? "reject";

  const existingEntries = backend.listEntriesForDevice(command.deviceId);
  const plan = planEntryConflictResolution(
    existingEntries,
    command.deviceId,
    startIso,
    endIso,
    strategy,
  );
  if (!plan.ok) {
    throw new StorageConflictError(
      "The requested interval overlaps one or more saved entries on this device.",
      plan.conflicts,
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
    plan,
    nowIso,
    beforeEntries,
    afterEntries,
    beforeHidden,
    afterHidden,
    affectedEntryIds,
    affectedHiddenIds,
  );

  const created: SavedTimelineEntry = {
    id: `entry-${randomUUID()}`,
    deviceId: command.deviceId,
    kind: "manual",
    label,
    note: command.note ?? "",
    start: startIso,
    end: endIso,
    projectId,
    categoryId,
    hiddenSpanId: null,
    sourceAnchors: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  backend.upsertEntry(created);
  afterEntries.set(created.id, created);
  affectedEntryIds.add(created.id);

  return commitRevision(backend, {
    currentRevision,
    operation: "create-entry",
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: created,
    hiddenSpan: null,
    beforeEntries: [...beforeEntries.values()],
    afterEntries: [...afterEntries.values()],
    beforeHiddenSpans: [...beforeHidden.values()],
    afterHiddenSpans: [...afterHidden.values()],
    affectedEntryIds: [...affectedEntryIds],
    affectedHiddenSpanIds: [...affectedHiddenIds],
  });
}

export function executeUpdateEntry(
  backend: MutationBackend,
  entryId: string,
  command: UpdateEntryCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const existing = backend.getEntryById(entryId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Saved entry "${entryId}" was not found.`);
  }

  const nextLabel =
    command.label !== undefined ? normalizeRequiredLabel(command.label) : existing.label;
  const { start: nextStart, end: nextEnd } = normalizeHalfOpenPair(
    command.start ?? existing.start,
    command.end ?? existing.end,
  );
  const nextProjectId =
    command.projectId !== undefined
      ? assertValidProjectRef(backend, command.projectId)
      : (existing.projectId ?? null);
  const nextCategoryId =
    command.categoryId !== undefined
      ? assertValidCategoryRef(backend, command.categoryId)
      : (existing.categoryId ?? null);
  const strategy = command.conflictResolution ?? "reject";

  const deviceEntries = backend.listEntriesForDevice(existing.deviceId);
  const plan = planEntryConflictResolution(
    deviceEntries,
    existing.deviceId,
    nextStart,
    nextEnd,
    strategy,
    existing.id,
  );
  if (!plan.ok) {
    throw new StorageConflictError(
      "The updated interval overlaps one or more saved entries on this device.",
      plan.conflicts,
    );
  }

  const beforeEntries = new Map<string, SavedTimelineEntry>([[existing.id, existing]]);
  const afterEntries = new Map<string, SavedTimelineEntry>();
  const beforeHidden = new Map<string, HiddenTimelineSpan>();
  const afterHidden = new Map<string, HiddenTimelineSpan>();
  const affectedEntryIds = new Set<string>([existing.id]);
  const affectedHiddenIds = new Set<string>();

  applyConflictPlan(
    backend,
    plan,
    nowIso,
    beforeEntries,
    afterEntries,
    beforeHidden,
    afterHidden,
    affectedEntryIds,
    affectedHiddenIds,
  );

  const updated: SavedTimelineEntry = {
    ...existing,
    label: nextLabel,
    note: command.note !== undefined ? command.note : existing.note,
    start: nextStart,
    end: nextEnd,
    projectId: nextProjectId,
    categoryId: nextCategoryId,
    updatedAt: nowIso,
  };
  backend.upsertEntry(updated);
  afterEntries.set(updated.id, updated);

  return commitRevision(backend, {
    currentRevision,
    operation: "update-entry",
    deviceId: existing.deviceId,
    createdAt: nowIso,
    entry: updated,
    hiddenSpan: null,
    beforeEntries: [...beforeEntries.values()],
    afterEntries: [...afterEntries.values()],
    beforeHiddenSpans: [...beforeHidden.values()],
    afterHiddenSpans: [...afterHidden.values()],
    affectedEntryIds: [...affectedEntryIds],
    affectedHiddenSpanIds: [...affectedHiddenIds],
  });
}

export function executeSplitEntry(
  backend: MutationBackend,
  entryId: string,
  command: SplitEntryCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const existing = backend.getEntryById(entryId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Saved entry "${entryId}" was not found.`);
  }

  const splitAtIso = normalizeIsoInstant(command.splitAt);
  const validation = validateSplitEntry(existing, splitAtIso);
  if (!validation.ok) {
    throw new RangeError(validation.message);
  }

  const secondLabel =
    command.secondLabel !== undefined ? normalizeRequiredLabel(command.secondLabel) : existing.label;
  const secondNote = command.secondNote !== undefined ? command.secondNote : existing.note;

  const firstPart: SavedTimelineEntry = {
    ...existing,
    end: validation.splitAtIso,
    updatedAt: nowIso,
  };
  const secondPart: SavedTimelineEntry = {
    id: `entry-${randomUUID()}`,
    deviceId: existing.deviceId,
    kind: existing.kind,
    label: secondLabel,
    note: secondNote,
    start: validation.splitAtIso,
    end: existing.end,
    projectId: existing.projectId ?? null,
    categoryId: existing.categoryId ?? null,
    hiddenSpanId: null,
    sourceAnchors: existing.sourceAnchors,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  backend.upsertEntry(firstPart);
  backend.upsertEntry(secondPart);

  return commitRevision(backend, {
    currentRevision,
    operation: "split-entry",
    deviceId: existing.deviceId,
    createdAt: nowIso,
    entry: secondPart,
    hiddenSpan: null,
    beforeEntries: [existing],
    afterEntries: [firstPart, secondPart],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    affectedEntryIds: [firstPart.id, secondPart.id],
    affectedHiddenSpanIds: [],
  });
}

export function executeMergeEntries(
  backend: MutationBackend,
  command: MergeEntriesCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const first = backend.getEntryById(command.firstEntryId);
  if (first === undefined || first.deviceId !== command.deviceId) {
    throw new StorageNotFoundError(
      `Saved entry "${command.firstEntryId}" was not found for device "${command.deviceId}".`,
    );
  }
  const second = backend.getEntryById(command.secondEntryId);
  if (second === undefined || second.deviceId !== command.deviceId) {
    throw new StorageNotFoundError(
      `Saved entry "${command.secondEntryId}" was not found for device "${command.deviceId}".`,
    );
  }

  const deviceEntries = backend.listEntriesForDevice(command.deviceId);
  const compatibility = checkMergeCompatibility(first, second, deviceEntries);
  if (!compatibility.ok) {
    throw new RangeError(compatibility.reasons.join(" "));
  }

  const mergedEntry: SavedTimelineEntry = {
    ...compatibility.earlier,
    label: compatibility.label,
    note: compatibility.note,
    start: compatibility.mergedStart,
    end: compatibility.mergedEnd,
    updatedAt: nowIso,
  };

  backend.upsertEntry(mergedEntry);
  backend.deleteEntryById(compatibility.later.id);

  return commitRevision(backend, {
    currentRevision,
    operation: "merge-entries",
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: mergedEntry,
    hiddenSpan: null,
    beforeEntries: [compatibility.earlier, compatibility.later],
    afterEntries: [mergedEntry],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    affectedEntryIds: [compatibility.earlier.id, compatibility.later.id],
    affectedHiddenSpanIds: [],
  });
}

export function executeDeleteEntry(
  backend: MutationBackend,
  entryId: string,
  command: DeleteEntryCommand | undefined,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command?.expectedRevision);
  const existing = backend.getEntryById(entryId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Saved entry "${entryId}" was not found.`);
  }

  const beforeHidden: HiddenTimelineSpan[] = [];
  const afterHidden: HiddenTimelineSpan[] = [];
  const affectedHiddenIds: string[] = [];

  backend.deleteEntryById(existing.id);

  if (existing.hiddenSpanId !== null) {
    const linkedHidden = backend.getHiddenSpanById(existing.hiddenSpanId);
    if (linkedHidden !== undefined) {
      beforeHidden.push(linkedHidden);
      const unlinked: HiddenTimelineSpan = { ...linkedHidden, linkedEntryId: null };
      backend.upsertHiddenSpan(unlinked);
      afterHidden.push(unlinked);
      affectedHiddenIds.push(unlinked.id);
    }
  }

  return commitRevision(backend, {
    currentRevision,
    operation: "delete-entry",
    deviceId: existing.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    beforeEntries: [existing],
    afterEntries: [],
    beforeHiddenSpans: beforeHidden,
    afterHiddenSpans: afterHidden,
    affectedEntryIds: [existing.id],
    affectedHiddenSpanIds: affectedHiddenIds,
  });
}

export function executeHideSpan(
  backend: MutationBackend,
  command: HideSpanCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const { start: startIso, end: endIso } = normalizeHalfOpenPair(command.start, command.end);

  const hidden: HiddenTimelineSpan = {
    id: `hidden-${randomUUID()}`,
    deviceId: command.deviceId,
    start: startIso,
    end: endIso,
    reason: "deleted",
    linkedEntryId: null,
    sourceAnchors: normalizeSourceAnchors(command.sourceAnchors),
    createdAt: nowIso,
  };
  backend.upsertHiddenSpan(hidden);

  return commitRevision(backend, {
    currentRevision,
    operation: "hide-span",
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: hidden,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [hidden],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [hidden.id],
  });
}

export function executeCorrectCapturedSpan(
  backend: MutationBackend,
  command: CorrectCapturedSpanCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const label = normalizeRequiredLabel(command.label);
  const { start: anchorStartIso, end: anchorEndIso } = normalizeHalfOpenPair(
    command.anchorStart,
    command.anchorEnd,
  );
  const { start: startIso, end: endIso } = normalizeHalfOpenPair(command.start, command.end);
  const strategy = command.conflictResolution ?? "reject";

  const existingEntries = backend.listEntriesForDevice(command.deviceId);
  const plan = planEntryConflictResolution(
    existingEntries,
    command.deviceId,
    startIso,
    endIso,
    strategy,
  );
  if (!plan.ok) {
    throw new StorageConflictError(
      "The moved or resized interval overlaps one or more saved entries on this device.",
      plan.conflicts,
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
    plan,
    nowIso,
    beforeEntries,
    afterEntries,
    beforeHidden,
    afterHidden,
    affectedEntryIds,
    affectedHiddenIds,
  );

  const entryId = `entry-${randomUUID()}`;
  const hiddenId = `hidden-${randomUUID()}`;
  const normalizedAnchors = normalizeSourceAnchors(command.sourceAnchors);

  // Inherit uniform effective field overrides across the full anchored span (including
  // adjacent or split overrides that agree across the whole interval) when not explicitly specified.
  const deviceOverrides = backend.listFieldOverridesForDevice(command.deviceId);
  const resolvedProjectId =
    command.projectId !== undefined
      ? assertValidProjectRef(backend, command.projectId)
      : resolveUniformOverrideFieldForRange(
          deviceOverrides,
          command.deviceId,
          anchorStartIso,
          anchorEndIso,
          "project",
        );
  const resolvedCategoryId =
    command.categoryId !== undefined
      ? assertValidCategoryRef(backend, command.categoryId)
      : resolveUniformOverrideFieldForRange(
          deviceOverrides,
          command.deviceId,
          anchorStartIso,
          anchorEndIso,
          "category",
        );

  const hiddenSpan: HiddenTimelineSpan = {
    id: hiddenId,
    deviceId: command.deviceId,
    start: anchorStartIso,
    end: anchorEndIso,
    reason: command.reason,
    linkedEntryId: entryId,
    sourceAnchors: normalizedAnchors,
    createdAt: nowIso,
  };
  const entry: SavedTimelineEntry = {
    id: entryId,
    deviceId: command.deviceId,
    kind: "correction",
    label,
    note: command.note ?? "",
    start: startIso,
    end: endIso,
    projectId: resolvedProjectId,
    categoryId: resolvedCategoryId,
    hiddenSpanId: hiddenId,
    sourceAnchors: normalizedAnchors,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  backend.upsertHiddenSpan(hiddenSpan);
  backend.upsertEntry(entry);
  afterHidden.set(hiddenSpan.id, hiddenSpan);
  afterEntries.set(entry.id, entry);
  affectedHiddenIds.add(hiddenSpan.id);
  affectedEntryIds.add(entry.id);

  return commitRevision(backend, {
    currentRevision,
    operation: "correct-span",
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry,
    hiddenSpan,
    beforeEntries: [...beforeEntries.values()],
    afterEntries: [...afterEntries.values()],
    beforeHiddenSpans: [...beforeHidden.values()],
    afterHiddenSpans: [...afterHidden.values()],
    affectedEntryIds: [...affectedEntryIds],
    affectedHiddenSpanIds: [...affectedHiddenIds],
  });
}

export function executeRestoreSpan(
  backend: MutationBackend,
  command: RestoreCorrectionCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);

  if (command.hiddenSpanId === undefined && command.entryId === undefined) {
    throw new RangeError("Either hiddenSpanId or entryId is required to restore a correction.");
  }

  let hidden: HiddenTimelineSpan | undefined;
  if (command.hiddenSpanId !== undefined) {
    const foundHidden = backend.getHiddenSpanById(command.hiddenSpanId);
    if (foundHidden === undefined || foundHidden.deviceId !== command.deviceId) {
      // A hidden span emitted by a hidden Captured Work Block carries hiddenSpanId === block.id.
      // Support restoring it cleanly via /edits/restore (e.g. Day Intervals / Week grid Restore button).
      if (command.entryId === undefined) {
        const foundBlock = backend.getWorkBlockById(command.hiddenSpanId);
        if (
          foundBlock !== undefined &&
          foundBlock.deviceId === command.deviceId &&
          foundBlock.hidden
        ) {
          const updatedBlock: CapturedWorkBlock = {
            ...foundBlock,
            hidden: false,
            updatedAt: nowIso,
          };
          backend.upsertWorkBlock(updatedBlock);
          return commitRevision(backend, {
            currentRevision,
            operation: "restore-span",
            deviceId: command.deviceId,
            createdAt: nowIso,
            entry: null,
            hiddenSpan: null,
            workBlock: updatedBlock,
            beforeEntries: [],
            afterEntries: [],
            beforeHiddenSpans: [],
            afterHiddenSpans: [],
            beforeWorkBlocks: [foundBlock],
            afterWorkBlocks: [updatedBlock],
            affectedEntryIds: [],
            affectedHiddenSpanIds: [],
            affectedWorkBlockIds: [updatedBlock.id],
          });
        }
      }
      throw new StorageNotFoundError(
        `Hidden span "${command.hiddenSpanId}" was not found for device "${command.deviceId}".`,
      );
    }
    hidden = foundHidden;
  }

  let entry: SavedTimelineEntry | undefined;
  if (command.entryId !== undefined) {
    const foundEntry = backend.getEntryById(command.entryId);
    if (foundEntry === undefined || foundEntry.deviceId !== command.deviceId) {
      throw new StorageNotFoundError(
        `Saved entry "${command.entryId}" was not found for device "${command.deviceId}".`,
      );
    }
    entry = foundEntry;
  }

  if (hidden !== undefined && entry !== undefined) {
    if (hidden.linkedEntryId !== entry.id || entry.hiddenSpanId !== hidden.id) {
      throw new RangeError(
        "The supplied hiddenSpanId and entryId do not belong to the same linked correction.",
      );
    }
  } else if (entry !== undefined) {
    if (entry.kind !== "correction" || entry.hiddenSpanId === null) {
      throw new RangeError(
        "Only linked captured-span corrections can be restored; delete plain manual entries directly.",
      );
    }
    const linkedHidden = backend.getHiddenSpanById(entry.hiddenSpanId);
    if (linkedHidden !== undefined && linkedHidden.deviceId === command.deviceId) {
      hidden = linkedHidden;
    }
  } else if (hidden !== undefined && hidden.linkedEntryId !== null) {
    const linkedEntry = backend.getEntryById(hidden.linkedEntryId);
    if (linkedEntry !== undefined && linkedEntry.deviceId === command.deviceId) {
      entry = linkedEntry;
    }
  }

  const beforeEntries: SavedTimelineEntry[] = [];
  const beforeHidden: HiddenTimelineSpan[] = [];
  const affectedEntryIds: string[] = [];
  const affectedHiddenIds: string[] = [];

  if (entry !== undefined) {
    beforeEntries.push(entry);
    backend.deleteEntryById(entry.id);
    affectedEntryIds.push(entry.id);
  }
  if (hidden !== undefined) {
    beforeHidden.push(hidden);
    backend.deleteHiddenSpanById(hidden.id);
    affectedHiddenIds.push(hidden.id);
  }

  return commitRevision(backend, {
    currentRevision,
    operation: "restore-span",
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    beforeEntries,
    afterEntries: [],
    beforeHiddenSpans: beforeHidden,
    afterHiddenSpans: [],
    affectedEntryIds,
    affectedHiddenSpanIds: affectedHiddenIds,
  });
}

export function executeCreateProject(
  backend: MutationBackend,
  command: CreateProjectCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const name = normalizeRequiredLabel(command.name, "Project name");
  assertUniqueCatalogName(backend.listProjects(), name, "project");

  const project: Project = {
    id: `proj-${randomUUID()}`,
    name,
    color: command.color,
    archivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  backend.upsertProject(project);

  return commitRevision(backend, {
    currentRevision,
    operation: "create-project",
    deviceId: null,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    project,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeProjects: [],
    afterProjects: [project],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
  });
}

export function executeUpdateProject(
  backend: MutationBackend,
  projectId: string,
  command: UpdateProjectCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const existing = backend.getProjectById(projectId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Project "${projectId}" was not found.`);
  }

  const nextName =
    command.name !== undefined ? normalizeRequiredLabel(command.name, "Project name") : existing.name;
  assertUniqueCatalogName(backend.listProjects(), nextName, "project", existing.id);

  let nextArchivedAt = existing.archivedAt;
  if (command.archived === true) {
    nextArchivedAt = existing.archivedAt ?? nowIso;
  } else if (command.archived === false) {
    nextArchivedAt = null;
  }

  const updated: Project = {
    ...existing,
    name: nextName,
    color: command.color ?? existing.color,
    archivedAt: nextArchivedAt,
    updatedAt: nowIso,
  };
  backend.upsertProject(updated);

  return commitRevision(backend, {
    currentRevision,
    operation: "update-project",
    deviceId: null,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    project: updated,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeProjects: [existing],
    afterProjects: [updated],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
  });
}

export function executeCreateCategory(
  backend: MutationBackend,
  command: CreateCategoryCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const name = normalizeRequiredLabel(command.name, "Category name");
  assertUniqueCatalogName(backend.listCategories(), name, "category");

  const category: Category = {
    id: `cat-${randomUUID()}`,
    name,
    color: command.color,
    scope: "global",
    projectId: null,
    archivedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  backend.upsertCategory(category);

  return commitRevision(backend, {
    currentRevision,
    operation: "create-category",
    deviceId: null,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    category,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeCategories: [],
    afterCategories: [category],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
  });
}

export function executeUpdateCategory(
  backend: MutationBackend,
  categoryId: string,
  command: UpdateCategoryCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const existing = backend.getCategoryById(categoryId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Category "${categoryId}" was not found.`);
  }

  const nextName =
    command.name !== undefined
      ? normalizeRequiredLabel(command.name, "Category name")
      : existing.name;
  assertUniqueCatalogName(backend.listCategories(), nextName, "category", existing.id);

  let nextArchivedAt = existing.archivedAt;
  if (command.archived === true) {
    nextArchivedAt = existing.archivedAt ?? nowIso;
  } else if (command.archived === false) {
    nextArchivedAt = null;
  }

  const updated: Category = {
    ...existing,
    name: nextName,
    color: command.color ?? existing.color,
    archivedAt: nextArchivedAt,
    updatedAt: nowIso,
  };
  backend.upsertCategory(updated);

  return commitRevision(backend, {
    currentRevision,
    operation: "update-category",
    deviceId: null,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    category: updated,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeCategories: [existing],
    afterCategories: [updated],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
  });
}

/**
 * Stores or updates a per-field (`project` and/or `category`) override on a captured
 * source span `[start, end)` without creating a saved manual entry. Overlapping overrides
 * on the modified field(s) are trimmed/split cleanly so resetting a sub-span to automatic
 * leaves surrounding overrides intact.
 */
export function executeSetSpanFieldOverride(
  backend: MutationBackend,
  command: SetSpanFieldOverrideCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const { start: startIso, end: endIso } = normalizeHalfOpenPair(command.start, command.end);

  if (command.project?.mode === "manual") {
    assertValidProjectRef(backend, command.project.value);
  }
  if (command.category?.mode === "manual") {
    assertValidCategoryRef(backend, command.category.value);
  }

  const normalizedAnchors = normalizeSourceAnchors(command.sourceAnchors);
  const plan = planSpanFieldOverrideMutation({
    deviceId: command.deviceId,
    startIso,
    endIso,
    ...(command.project !== undefined ? { project: command.project } : {}),
    ...(command.category !== undefined ? { category: command.category } : {}),
    sourceAnchors: normalizedAnchors,
    existingDeviceOverrides: backend.listFieldOverridesForDevice(command.deviceId),
    nowIso,
    createId: () => `ovr-${randomUUID()}`,
  });

  const upsertedIds = new Set(plan.upserted.map((item) => item.id));
  for (const removed of plan.removed) {
    if (!upsertedIds.has(removed.id)) {
      backend.deleteFieldOverrideById(removed.id);
    }
  }
  for (const item of plan.upserted) {
    backend.upsertFieldOverride(item);
  }

  return commitRevision(backend, {
    currentRevision,
    operation: "set-field-override",
    corrections: directChoices(plan.resultOverride, command.project?.mode === "manual", command.category?.mode === "manual"),
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    fieldOverride: plan.resultOverride,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeFieldOverrides: plan.removed,
    afterFieldOverrides: plan.upserted,
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
  });
}

export function executeDeleteSpanFieldOverride(
  backend: MutationBackend,
  overrideId: string,
  command: DeleteSpanFieldOverrideCommand | undefined,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command?.expectedRevision);
  const existing = backend.getFieldOverrideById(overrideId);
  if (existing === undefined) {
    throw new StorageNotFoundError(`Span field override "${overrideId}" was not found.`);
  }

  backend.deleteFieldOverrideById(existing.id);

  return commitRevision(backend, {
    currentRevision,
    operation: "delete-field-override",
    deviceId: existing.deviceId,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    fieldOverride: null,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeFieldOverrides: [existing],
    afterFieldOverrides: [],
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
  });
}

function areFieldOverridesEqual(left: SpanFieldOverride, right: SpanFieldOverride): boolean {
  return (
    left.id === right.id &&
    left.deviceId === right.deviceId &&
    left.start === right.start &&
    left.end === right.end &&
    left.projectOverridden === right.projectOverridden &&
    left.projectId === right.projectId &&
    left.categoryOverridden === right.categoryOverridden &&
    left.categoryId === right.categoryId &&
    left.createdAt === right.createdAt &&
    left.updatedAt === right.updatedAt &&
    left.sourceAnchors.length === right.sourceAnchors.length &&
    left.sourceAnchors.every((anchor, idx) => {
      const other = right.sourceAnchors[idx];
      return (
        other !== undefined &&
        anchor.bucketId === other.bucketId &&
        anchor.eventId === other.eventId &&
        anchor.originalStart === other.originalStart &&
        anchor.originalEnd === other.originalEnd
      );
    })
  );
}

/**
 * Atomically applies multiple captured-span field override ranges and optional saved-entry
 * project/category updates for one device in a single undoable revision.
 */
export function executeBatchAssign(
  backend: MutationBackend,
  command: BatchAssignCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const entryUpdates = command.entryUpdates ?? [];
  const pinSpec = command.pinWorkBlock;
  const updateBlockSpec = command.updateWorkBlock;
  if (pinSpec !== undefined && updateBlockSpec !== undefined) {
    throw new RangeError(
      "Cannot specify both pinWorkBlock and updateWorkBlock in one batch assignment.",
    );
  }
  if (
    command.ranges.length === 0 &&
    entryUpdates.length === 0 &&
    pinSpec === undefined &&
    updateBlockSpec === undefined
  ) {
    throw new RangeError(
      "Batch assignment requires at least one range, entry update, or pinned Work Block.",
    );
  }
  if (command.ranges.length > BATCH_ASSIGN_MAX_RANGES) {
    throw new RangeError(
      `Batch assignment supports at most ${String(BATCH_ASSIGN_MAX_RANGES)} ranges per request.`,
    );
  }
  if (entryUpdates.length > BATCH_ASSIGN_MAX_ENTRY_UPDATES) {
    throw new RangeError(
      `Batch assignment supports at most ${String(BATCH_ASSIGN_MAX_ENTRY_UPDATES)} entry updates per request.`,
    );
  }
  const totalAnchors = command.ranges.reduce(
    (sum, item) => sum + (item.sourceAnchors?.length ?? 0),
    0,
  );
  if (totalAnchors > BATCH_ASSIGN_MAX_TOTAL_ANCHORS) {
    throw new RangeError(
      `Batch assignment supports at most ${String(BATCH_ASSIGN_MAX_TOTAL_ANCHORS)} total source anchors per request.`,
    );
  }

  // Validate all range bounds, project/category references, and entry targets before writing.
  const normalizedRanges = command.ranges.map((item) => {
    const { start: startIso, end: endIso } = normalizeHalfOpenPair(item.start, item.end);
    if (item.project === undefined && item.category === undefined) {
      throw new RangeError("At least one field action (project or category) must be provided.");
    }
    if (item.project?.mode === "manual") {
      assertValidProjectRef(backend, item.project.value);
    }
    if (item.category?.mode === "manual") {
      assertValidCategoryRef(backend, item.category.value);
    }
    return {
      startIso,
      endIso,
      project: item.project,
      category: item.category,
      sourceAnchors: normalizeSourceAnchors(item.sourceAnchors),
    };
  });

  const seenEntryIds = new Set<string>();
  const resolvedEntryUpdates: {
    readonly existing: SavedTimelineEntry;
    readonly updated: SavedTimelineEntry;
  }[] = [];

  for (const item of entryUpdates) {
    if (seenEntryIds.has(item.entryId)) {
      throw new RangeError(`Duplicate entryId "${item.entryId}" in batch assignment.`);
    }
    seenEntryIds.add(item.entryId);
    if (item.projectId === undefined && item.categoryId === undefined) {
      throw new RangeError("At least one field (projectId or categoryId) must be specified.");
    }
    const existing = backend.getEntryById(item.entryId);
    if (existing === undefined || existing.deviceId !== command.deviceId) {
      throw new StorageNotFoundError(
        `Saved entry "${item.entryId}" was not found on device "${command.deviceId}".`,
      );
    }
    if (item.projectId !== undefined) {
      assertValidProjectRef(backend, item.projectId);
    }
    if (item.categoryId !== undefined) {
      assertValidCategoryRef(backend, item.categoryId);
    }
    const nextProjectId =
      item.projectId !== undefined ? item.projectId : (existing.projectId ?? null);
    const nextCategoryId =
      item.categoryId !== undefined ? item.categoryId : (existing.categoryId ?? null);
    if (
      nextProjectId !== (existing.projectId ?? null) ||
      nextCategoryId !== (existing.categoryId ?? null)
    ) {
      resolvedEntryUpdates.push({
        existing,
        updated: {
          ...existing,
          projectId: nextProjectId,
          categoryId: nextCategoryId,
          updatedAt: nowIso,
        },
      });
    }
  }

  // Validate optional pinWorkBlock before writing
  let pinnedBlock: CapturedWorkBlock | null = null;
  if (pinSpec !== undefined) {
    const { start: pinStart, end: pinEnd } = normalizeHalfOpenPair(pinSpec.start, pinSpec.end);
    const conflicting = findConflictingWorkBlocks(
      backend.listWorkBlocksForDevice(command.deviceId),
      command.deviceId,
      pinStart,
      pinEnd,
    );
    if (conflicting.length > 0) {
      throw new StorageConflictError(
        "Pinned Work Block overlaps an existing Work Block on this device.",
        conflicting.map((b) => ({
          entryId: b.id,
          label: b.label.trim().length > 0 ? b.label.trim() : "Work Block",
          start: b.start,
          end: b.end,
        })),
      );
    }
    const projectMode = pinSpec.projectMode ?? "inherit";
    const categoryMode = pinSpec.categoryMode ?? "inherit";
    const projectId =
      projectMode === "manual" ? assertValidProjectRef(backend, pinSpec.projectId) : null;
    const categoryId =
      categoryMode === "manual" ? assertValidCategoryRef(backend, pinSpec.categoryId) : null;
    pinnedBlock = {
      id: `blk-${randomUUID()}`,
      deviceId: command.deviceId,
      label: (pinSpec.label ?? "").trim(),
      note: "",
      start: pinStart,
      end: pinEnd,
      projectMode,
      projectId,
      categoryMode,
      categoryId,
      hidden: false,
      evidenceFingerprint: pinSpec.evidenceFingerprint ?? null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  }

  let updatedBlockPair: {
    readonly before: CapturedWorkBlock;
    readonly after: CapturedWorkBlock;
  } | null = null;
  if (updateBlockSpec !== undefined) {
    const existingBlock = backend.getWorkBlockById(updateBlockSpec.blockId);
    if (existingBlock === undefined || existingBlock.deviceId !== command.deviceId) {
      throw new StorageNotFoundError(
        `Work Block "${updateBlockSpec.blockId}" was not found on device "${command.deviceId}".`,
      );
    }
    const nextProjectMode = updateBlockSpec.projectMode ?? existingBlock.projectMode;
    const nextCategoryMode = updateBlockSpec.categoryMode ?? existingBlock.categoryMode;
    if (
      nextProjectMode === "inherit" &&
      updateBlockSpec.projectId !== undefined &&
      updateBlockSpec.projectId !== null
    ) {
      throw new RangeError("projectId must be null when projectMode is inherit.");
    }
    if (
      nextCategoryMode === "inherit" &&
      updateBlockSpec.categoryId !== undefined &&
      updateBlockSpec.categoryId !== null
    ) {
      throw new RangeError("categoryId must be null when categoryMode is inherit.");
    }
    const rawProjectId =
      updateBlockSpec.projectId !== undefined ? updateBlockSpec.projectId : existingBlock.projectId;
    const rawCategoryId =
      updateBlockSpec.categoryId !== undefined
        ? updateBlockSpec.categoryId
        : existingBlock.categoryId;
    const nextProjectId =
      nextProjectMode === "manual" ? assertValidProjectRef(backend, rawProjectId) : null;
    const nextCategoryId =
      nextCategoryMode === "manual" ? assertValidCategoryRef(backend, rawCategoryId) : null;
    updatedBlockPair = {
      before: existingBlock,
      after: {
        ...existingBlock,
        projectMode: nextProjectMode,
        projectId: nextProjectId,
        categoryMode: nextCategoryMode,
        categoryId: nextCategoryId,
        evidenceFingerprint:
          updateBlockSpec.evidenceFingerprint !== undefined
            ? updateBlockSpec.evidenceFingerprint
            : existingBlock.evidenceFingerprint,
        updatedAt: nowIso,
      },
    };
  }

  // Plan all range overrides sequentially in memory against a rolling map so exact before/after
  // snapshots capture every net deletion, trim, split, and upsert cleanly for single-step Undo.
  const initialOverrides = backend.listFieldOverridesForDevice(command.deviceId);
  const initialById = new Map(initialOverrides.map((item) => [item.id, item]));
  const workingById = new Map(initialById);
  const corrections: DirectChoice[] = [];
  let lastResultOverride: SpanFieldOverride | null = null;

  const blockToClear =
    pinnedBlock !== null
      ? { start: pinnedBlock.start, end: pinnedBlock.end, clear: pinSpec?.clearIntervalOverrides }
      : updatedBlockPair !== null
        ? {
            start: updatedBlockPair.after.start,
            end: updatedBlockPair.after.end,
            clear: updateBlockSpec?.clearIntervalOverrides,
          }
        : null;

  if (
    blockToClear !== null &&
    blockToClear.clear !== undefined &&
    (blockToClear.clear.project === true || blockToClear.clear.category === true)
  ) {
    const clearPlan = planSpanFieldOverrideMutation({
      deviceId: command.deviceId,
      startIso: blockToClear.start,
      endIso: blockToClear.end,
      ...(blockToClear.clear.project === true ? { project: { mode: "automatic" as const } } : {}),
      ...(blockToClear.clear.category === true
        ? { category: { mode: "automatic" as const } }
        : {}),
      sourceAnchors: [],
      existingDeviceOverrides: [...workingById.values()],
      nowIso,
      createId: () => `ovr-${randomUUID()}`,
    });
    for (const removed of clearPlan.removed) {
      workingById.delete(removed.id);
    }
    for (const upserted of clearPlan.upserted) {
      workingById.set(upserted.id, upserted);
    }
  }

  for (const range of normalizedRanges) {
    const plan = planSpanFieldOverrideMutation({
      deviceId: command.deviceId,
      startIso: range.startIso,
      endIso: range.endIso,
      ...(range.project !== undefined ? { project: range.project } : {}),
      ...(range.category !== undefined ? { category: range.category } : {}),
      sourceAnchors: range.sourceAnchors,
      existingDeviceOverrides: [...workingById.values()],
      nowIso,
      createId: () => `ovr-${randomUUID()}`,
    });
    for (const removed of plan.removed) {
      workingById.delete(removed.id);
    }
    for (const upserted of plan.upserted) {
      workingById.set(upserted.id, upserted);
    }
    if (plan.resultOverride !== null) {
      corrections.push(...directChoices(plan.resultOverride, range.project?.mode === "manual", range.category?.mode === "manual"));
      lastResultOverride = plan.resultOverride;
    }
  }

  const beforeFieldOverrides: SpanFieldOverride[] = [];
  const afterFieldOverrides: SpanFieldOverride[] = [];

  for (const [id, initial] of initialById.entries()) {
    const final = workingById.get(id);
    if (final === undefined) {
      beforeFieldOverrides.push(initial);
      backend.deleteFieldOverrideById(id);
    } else if (!areFieldOverridesEqual(initial, final)) {
      beforeFieldOverrides.push(initial);
      afterFieldOverrides.push(final);
      backend.upsertFieldOverride(final);
    }
  }
  for (const [id, final] of workingById.entries()) {
    if (!initialById.has(id)) {
      afterFieldOverrides.push(final);
      backend.upsertFieldOverride(final);
    }
  }

  const beforeEntries: SavedTimelineEntry[] = [];
  const afterEntries: SavedTimelineEntry[] = [];
  const affectedEntryIds: string[] = [];
  for (const { existing, updated } of resolvedEntryUpdates) {
    beforeEntries.push(existing);
    afterEntries.push(updated);
    affectedEntryIds.push(updated.id);
    backend.upsertEntry(updated);
  }

  const beforeWorkBlocks: CapturedWorkBlock[] = [];
  const afterWorkBlocks: CapturedWorkBlock[] = [];
  const affectedWorkBlockIds: string[] = [];
  let resultWorkBlock: CapturedWorkBlock | null = null;
  if (pinnedBlock !== null) {
    backend.upsertWorkBlock(pinnedBlock);
    afterWorkBlocks.push(pinnedBlock);
    affectedWorkBlockIds.push(pinnedBlock.id);
    resultWorkBlock = pinnedBlock;
  } else if (updatedBlockPair !== null) {
    backend.upsertWorkBlock(updatedBlockPair.after);
    beforeWorkBlocks.push(updatedBlockPair.before);
    afterWorkBlocks.push(updatedBlockPair.after);
    affectedWorkBlockIds.push(updatedBlockPair.after.id);
    resultWorkBlock = updatedBlockPair.after;
  }

  return commitRevision(backend, {
    currentRevision,
    operation: "batch-assign",
    corrections,
    deviceId: command.deviceId,
    createdAt: nowIso,
    entry: afterEntries[0] ?? null,
    hiddenSpan: null,
    fieldOverride: lastResultOverride,
    ...(resultWorkBlock !== null ? { workBlock: resultWorkBlock } : {}),
    beforeEntries,
    afterEntries,
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeFieldOverrides,
    afterFieldOverrides,
    ...(beforeWorkBlocks.length > 0 || afterWorkBlocks.length > 0
      ? { beforeWorkBlocks, afterWorkBlocks, affectedWorkBlockIds }
      : {}),
    affectedEntryIds,
    affectedHiddenSpanIds: [],
  });
}

export function executeReplaceRules(
  backend: MutationBackend,
  command: ReplaceRulesCommand,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command.expectedRevision);
  const validation = validateAssignmentRuleset(command.rules, {
    projects: backend.listProjects(),
    categories: backend.listCategories(),
  });
  if (!validation.valid) {
    const firstIssue = validation.issues[0];
    throw new RangeError(firstIssue?.message ?? "Invalid assignment ruleset.");
  }

  const beforeRules = backend.listRules();
  const afterRules = materializeAssignmentRules(command.rules, beforeRules, nowIso);

  const afterIds = new Set(afterRules.map((rule) => rule.id));
  for (const prev of beforeRules) {
    if (!afterIds.has(prev.id)) {
      backend.deleteRuleById(prev.id);
    }
  }
  for (const next of afterRules) {
    backend.upsertRule(next);
  }

  return commitRevision(backend, {
    currentRevision,
    operation: "replace-rules",
    deviceId: null,
    createdAt: nowIso,
    entry: null,
    hiddenSpan: null,
    rules: afterRules,
    beforeEntries: [],
    afterEntries: [],
    beforeHiddenSpans: [],
    afterHiddenSpans: [],
    beforeRules,
    afterRules,
    affectedEntryIds: [],
    affectedHiddenSpanIds: [],
  });
}

function reverseCollectionSnapshot<T extends { readonly id: string }>(
  beforeItems: readonly T[],
  afterItems: readonly T[],
  upsert: (item: T) => void,
  remove: (id: string) => void,
  affectedIds?: Set<string>,
): void {
  const beforeIds = new Set(beforeItems.map((item) => item.id));
  for (const createdOrModified of afterItems) {
    affectedIds?.add(createdOrModified.id);
    if (!beforeIds.has(createdOrModified.id)) {
      remove(createdOrModified.id);
    }
  }
  for (const restored of beforeItems) {
    affectedIds?.add(restored.id);
    upsert(restored);
  }
}

export function executeUndoLatest(
  backend: MutationBackend,
  command: UndoRevisionCommand | undefined,
  nowIso: string,
): RepositoryMutationResult {
  const currentRevision = checkExpectedRevision(backend, command?.expectedRevision);
  const target = backend.findLatestUndoableRevision();
  if (target === undefined) {
    throw new StorageNothingToUndoError();
  }

  const affectedEntryIds = new Set<string>();
  const affectedHiddenIds = new Set<string>();
  const affectedWorkBlockIds = new Set<string>();
  const beforeProjects = target.snapshot.beforeProjects ?? [];
  const afterProjects = target.snapshot.afterProjects ?? [];
  const beforeCategories = target.snapshot.beforeCategories ?? [];
  const afterCategories = target.snapshot.afterCategories ?? [];
  const beforeOverrides = target.snapshot.beforeFieldOverrides ?? [];
  const afterOverrides = target.snapshot.afterFieldOverrides ?? [];
  const beforeWorkBlocks = target.snapshot.beforeWorkBlocks ?? [];
  const afterWorkBlocks = target.snapshot.afterWorkBlocks ?? [];
  const beforeRules = target.snapshot.beforeRules ?? [];
  const afterRules = target.snapshot.afterRules ?? [];

  reverseCollectionSnapshot(
    target.snapshot.beforeEntries,
    target.snapshot.afterEntries,
    (item) => backend.upsertEntry(item),
    (id) => backend.deleteEntryById(id),
    affectedEntryIds,
  );
  reverseCollectionSnapshot(
    target.snapshot.beforeHiddenSpans,
    target.snapshot.afterHiddenSpans,
    (item) => backend.upsertHiddenSpan(item),
    (id) => backend.deleteHiddenSpanById(id),
    affectedHiddenIds,
  );
  reverseCollectionSnapshot(
    beforeProjects,
    afterProjects,
    (item) => backend.upsertProject(item),
    (id) => backend.deleteProjectById(id),
  );
  reverseCollectionSnapshot(
    beforeCategories,
    afterCategories,
    (item) => backend.upsertCategory(item),
    (id) => backend.deleteCategoryById(id),
  );
  reverseCollectionSnapshot(
    beforeOverrides,
    afterOverrides,
    (item) => backend.upsertFieldOverride(item),
    (id) => backend.deleteFieldOverrideById(id),
  );
  reverseCollectionSnapshot(
    beforeWorkBlocks,
    afterWorkBlocks,
    (item) => backend.upsertWorkBlock(item),
    (id) => backend.deleteWorkBlockById(id),
    affectedWorkBlockIds,
  );
  reverseCollectionSnapshot(
    beforeRules,
    afterRules,
    (item) => backend.upsertRule(item),
    (id) => backend.deleteRuleById(id),
  );

  const nextRevision = currentRevision + 1;
  backend.setCurrentRevision(nextRevision);
  backend.markRevisionUndone(target.revision, nextRevision);
  backend.appendRevision({
    revision: nextRevision,
    operation: "undo",
    deviceId: target.deviceId,
    createdAt: nowIso,
    undoneByRevision: null,
    snapshot: {
      beforeEntries: target.snapshot.afterEntries,
      afterEntries: target.snapshot.beforeEntries,
      beforeHiddenSpans: target.snapshot.afterHiddenSpans,
      afterHiddenSpans: target.snapshot.beforeHiddenSpans,
      ...(beforeProjects.length > 0 || afterProjects.length > 0
        ? { beforeProjects: afterProjects, afterProjects: beforeProjects }
        : {}),
      ...(beforeCategories.length > 0 || afterCategories.length > 0
        ? { beforeCategories: afterCategories, afterCategories: beforeCategories }
        : {}),
      ...(beforeOverrides.length > 0 || afterOverrides.length > 0
        ? { beforeFieldOverrides: afterOverrides, afterFieldOverrides: beforeOverrides }
        : {}),
      ...(beforeWorkBlocks.length > 0 || afterWorkBlocks.length > 0
        ? { beforeWorkBlocks: afterWorkBlocks, afterWorkBlocks: beforeWorkBlocks }
        : {}),
      ...(beforeRules.length > 0 || afterRules.length > 0
        ? { beforeRules: afterRules, afterRules: beforeRules }
        : {}),
    },
  });

  return {
    revision: nextRevision,
    operation: "undo",
    entry: target.snapshot.beforeEntries[0] ?? null,
    hiddenSpan: target.snapshot.beforeHiddenSpans[0] ?? null,
    ...(beforeProjects.length > 0 || afterProjects.length > 0
      ? { project: beforeProjects[0] ?? null }
      : {}),
    ...(beforeCategories.length > 0 || afterCategories.length > 0
      ? { category: beforeCategories[0] ?? null }
      : {}),
    ...(beforeOverrides.length > 0 || afterOverrides.length > 0
      ? { fieldOverride: beforeOverrides[0] ?? null }
      : {}),
    ...(beforeWorkBlocks.length > 0 || afterWorkBlocks.length > 0
      ? { workBlock: beforeWorkBlocks[0] ?? null, affectedWorkBlockIds: [...affectedWorkBlockIds] }
      : {}),
    ...(beforeRules.length > 0 || afterRules.length > 0 ? { rules: backend.listRules() } : {}),
    affectedEntryIds: [...affectedEntryIds],
    affectedHiddenSpanIds: [...affectedHiddenIds],
    canUndo: backend.hasUndoableRevision(),
  };
}
