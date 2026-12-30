import type {
  EditOperationV1,
  RevisionSummaryV1,
} from "../../contracts/index.ts";
import type {
  ConflictResolutionStrategy,
  EntryConflictSummary,
  HiddenSpanReason,
  HiddenTimelineSpan,
  SavedTimelineEntry,
  SourceAnchor,
} from "../../domain/index.ts";

export class StorageConflictError extends Error {
  readonly conflicts: readonly EntryConflictSummary[];

  constructor(message: string, conflicts: readonly EntryConflictSummary[]) {
    super(message);
    this.name = "StorageConflictError";
    this.conflicts = conflicts;
  }
}

export class StorageRevisionConflictError extends Error {
  readonly expectedRevision: number;
  readonly actualRevision: number;

  constructor(expectedRevision: number, actualRevision: number) {
    super(
      `Revision conflict: expected revision ${String(expectedRevision)}, but current revision is ${String(actualRevision)}.`,
    );
    this.name = "StorageRevisionConflictError";
    this.expectedRevision = expectedRevision;
    this.actualRevision = actualRevision;
  }
}

export class StorageNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StorageNotFoundError";
  }
}

export class StorageNothingToUndoError extends Error {
  constructor() {
    super("There are no edits available to undo.");
    this.name = "StorageNothingToUndoError";
  }
}

export interface CreateEntryCommand {
  readonly deviceId: string;
  readonly label: string;
  readonly note?: string;
  readonly start: string;
  readonly end: string;
  readonly conflictResolution?: ConflictResolutionStrategy;
  readonly expectedRevision?: number;
}

export interface UpdateEntryCommand {
  readonly label?: string;
  readonly note?: string;
  readonly start?: string;
  readonly end?: string;
  readonly conflictResolution?: ConflictResolutionStrategy;
  readonly expectedRevision?: number;
}

export interface DeleteEntryCommand {
  readonly expectedRevision?: number;
}

export interface HideSpanCommand {
  readonly deviceId: string;
  readonly start: string;
  readonly end: string;
  readonly sourceAnchors?: readonly SourceAnchor[];
  readonly expectedRevision?: number;
}

export interface CorrectCapturedSpanCommand {
  readonly deviceId: string;
  readonly label: string;
  readonly note?: string;
  readonly anchorStart: string;
  readonly anchorEnd: string;
  readonly start: string;
  readonly end: string;
  readonly reason: Exclude<HiddenSpanReason, "deleted">;
  readonly sourceAnchors?: readonly SourceAnchor[];
  readonly conflictResolution?: ConflictResolutionStrategy;
  readonly expectedRevision?: number;
}

export interface RestoreCorrectionCommand {
  readonly deviceId: string;
  readonly hiddenSpanId?: string;
  readonly entryId?: string;
  readonly expectedRevision?: number;
}

export interface SplitEntryCommand {
  readonly splitAt: string;
  readonly secondLabel?: string;
  readonly secondNote?: string;
  readonly expectedRevision?: number;
}

export interface MergeEntriesCommand {
  readonly deviceId: string;
  readonly firstEntryId: string;
  readonly secondEntryId: string;
  readonly expectedRevision?: number;
}

export interface UndoRevisionCommand {
  readonly expectedRevision?: number;
}

export interface RepositoryMutationResult {
  readonly revision: number;
  readonly operation: EditOperationV1;
  readonly entry: SavedTimelineEntry | null;
  readonly hiddenSpan: HiddenTimelineSpan | null;
  readonly affectedEntryIds: readonly string[];
  readonly affectedHiddenSpanIds: readonly string[];
  readonly canUndo: boolean;
}

export interface DeviceEditState {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly entries: readonly SavedTimelineEntry[];
  readonly hiddenSpans: readonly HiddenTimelineSpan[];
}

export interface RepositoryRevisionsState {
  readonly currentRevision: number;
  readonly canUndo: boolean;
  readonly revisions: readonly RevisionSummaryV1[];
}

export interface TimelineStorageRepository {
  getState(): { readonly currentRevision: number; readonly canUndo: boolean };
  listDeviceState(
    deviceId: string,
    range?: { readonly start: string; readonly end: string },
  ): DeviceEditState;
  listRevisions(limit?: number): RepositoryRevisionsState;
  createEntry(command: CreateEntryCommand): RepositoryMutationResult;
  updateEntry(entryId: string, command: UpdateEntryCommand): RepositoryMutationResult;
  splitEntry(entryId: string, command: SplitEntryCommand): RepositoryMutationResult;
  mergeEntries(command: MergeEntriesCommand): RepositoryMutationResult;
  deleteEntry(entryId: string, command?: DeleteEntryCommand): RepositoryMutationResult;
  hideSpan(command: HideSpanCommand): RepositoryMutationResult;
  correctCapturedSpan(command: CorrectCapturedSpanCommand): RepositoryMutationResult;
  restoreSpan(command: RestoreCorrectionCommand): RepositoryMutationResult;
  undoLatest(command?: UndoRevisionCommand): RepositoryMutationResult;
  close(): void;
}
