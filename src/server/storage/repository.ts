import type {
  EditOperationV1,
  FieldOverrideActionV1,
  RevisionSummaryV1,
} from "../../contracts/index.ts";
import type {
  AssignmentRule,
  AssignmentRuleDraftInput,
  Category,
  ConflictResolutionStrategy,
  EntryConflictSummary,
  HiddenSpanReason,
  HiddenTimelineSpan,
  OrganizationColor,
  Project,
  SavedTimelineEntry,
  SourceAnchor,
  SpanFieldOverride,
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
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
  readonly conflictResolution?: ConflictResolutionStrategy;
  readonly expectedRevision?: number;
}

export interface UpdateEntryCommand {
  readonly label?: string;
  readonly note?: string;
  readonly start?: string;
  readonly end?: string;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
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
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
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

export interface CreateProjectCommand {
  readonly name: string;
  readonly color: OrganizationColor;
  readonly expectedRevision?: number;
}

export interface UpdateProjectCommand {
  readonly name?: string;
  readonly color?: OrganizationColor;
  readonly archived?: boolean;
  readonly expectedRevision?: number;
}

export interface CreateCategoryCommand {
  readonly name: string;
  readonly color: OrganizationColor;
  readonly expectedRevision?: number;
}

export interface UpdateCategoryCommand {
  readonly name?: string;
  readonly color?: OrganizationColor;
  readonly archived?: boolean;
  readonly expectedRevision?: number;
}

export interface SetSpanFieldOverrideCommand {
  readonly deviceId: string;
  readonly start: string;
  readonly end: string;
  readonly project?: FieldOverrideActionV1;
  readonly category?: FieldOverrideActionV1;
  readonly sourceAnchors?: readonly SourceAnchor[];
  readonly expectedRevision?: number;
}

export interface DeleteSpanFieldOverrideCommand {
  readonly expectedRevision?: number;
}

export interface ReplaceRulesCommand {
  readonly rules: readonly AssignmentRuleDraftInput[];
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
  readonly project?: Project | null;
  readonly category?: Category | null;
  readonly fieldOverride?: SpanFieldOverride | null;
  readonly rules?: readonly AssignmentRule[];
  readonly affectedEntryIds: readonly string[];
  readonly affectedHiddenSpanIds: readonly string[];
  readonly canUndo: boolean;
}

export interface RulesState {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly rules: readonly AssignmentRule[];
}

export interface OrganizationState {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
}

export interface DeviceEditState {
  readonly revision: number;
  readonly canUndo: boolean;
  readonly entries: readonly SavedTimelineEntry[];
  readonly hiddenSpans: readonly HiddenTimelineSpan[];
  readonly fieldOverrides: readonly SpanFieldOverride[];
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
}

export interface RepositoryRevisionsState {
  readonly currentRevision: number;
  readonly canUndo: boolean;
  readonly revisions: readonly RevisionSummaryV1[];
}

export interface TimelineStorageRepository {
  getState(): { readonly currentRevision: number; readonly canUndo: boolean };
  listOrganization(): OrganizationState;
  listRules(): RulesState;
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
  createProject(command: CreateProjectCommand): RepositoryMutationResult;
  updateProject(projectId: string, command: UpdateProjectCommand): RepositoryMutationResult;
  createCategory(command: CreateCategoryCommand): RepositoryMutationResult;
  updateCategory(categoryId: string, command: UpdateCategoryCommand): RepositoryMutationResult;
  setSpanFieldOverride(command: SetSpanFieldOverrideCommand): RepositoryMutationResult;
  deleteSpanFieldOverride(
    overrideId: string,
    command?: DeleteSpanFieldOverrideCommand,
  ): RepositoryMutationResult;
  replaceRules(command: ReplaceRulesCommand): RepositoryMutationResult;
  undoLatest(command?: UndoRevisionCommand): RepositoryMutationResult;
  close(): void;
}
