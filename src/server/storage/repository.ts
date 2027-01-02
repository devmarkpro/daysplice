import type { BriefArtifactV1, BriefKey } from "../../contracts/aiBrief.ts";
import type { NarrativeArtifact } from "../../contracts/aiNarrative.ts";
import type { NarrativeKey } from "../../shared/narrative.ts";
import type { AiTitleStorage } from "./titleStorage.ts";
import type { AssignmentStorage } from "./assignmentStorage.ts";
import type { CatalogStorage } from "./catalogStorage.ts";
import type { AutopilotStorage } from "./autopilotStorage.ts";
import type {
  AiDisclosurePolicyV1, AiPolicyResponseV1, AiPacketPreviewResponseV1, AiRunLedgerRecordV1,
  AiRunsListResponseV1, PutAiDisclosurePolicyRequestV1,
  AgentProposalRecordV1,
  AgentProposalStatusV1,
  CreateAgentProposalRequestV1,
  EditOperationV1,
  FieldOverrideActionV1,
  RevisionSummaryV1,
  TimelineQueryV1,
  TimelineRangeV1,
} from "../../contracts/index.ts";
import type {
  AssignmentRule,
  AssignmentRuleDraftInput,
  CapturedWorkBlock,
  Category,
  ConflictResolutionStrategy,
  EntryConflictSummary,
  EvidenceFingerprint,
  HiddenSpanReason,
  HiddenTimelineSpan,
  OrganizationColor,
  Project,
  RulesetPreviewExample,
  RulesetPreviewSummary,
  SavedTimelineEntry,
  SourceAnchor,
  SpanFieldOverride,
  WorkBlockFieldMode,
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

export class StorageDuplicateProposalError extends Error {
  constructor(message = "An identical pending proposal or idempotency key already exists.") {
    super(message);
    this.name = "StorageDuplicateProposalError";
  }
}

export class StorageProposalExpiredError extends Error {
  constructor(message = "This proposal has expired and can no longer be approved or modified.") {
    super(message);
    this.name = "StorageProposalExpiredError";
  }
}

export class StorageProposalAlreadyResolvedError extends Error {
  readonly status: AgentProposalStatusV1;

  constructor(status: AgentProposalStatusV1) {
    super(`Proposal has already been resolved with status "${status}".`);
    this.name = "StorageProposalAlreadyResolvedError";
    this.status = status;
  }
}

export class StorageProposalQueueFullError extends Error {
  constructor(maxPending: number) {
    super(
      `Pending agent proposal queue is full (${String(maxPending)}). Approve, reject, or cancel existing proposals first.`,
    );
    this.name = "StorageProposalQueueFullError";
  }
}

export class StorageProposalTooLargeError extends Error {
  constructor(maxBytes: number) {
    super(
      `Proposed edit payload and preview exceed the ${String(maxBytes)}-byte safety limit. Reduce rule count, conditions, or maxExamples and retry.`,
    );
    this.name = "StorageProposalTooLargeError";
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

export interface BatchAssignRangeCommandItem {
  readonly start: string;
  readonly end: string;
  readonly project?: FieldOverrideActionV1;
  readonly category?: FieldOverrideActionV1;
  readonly sourceAnchors?: readonly SourceAnchor[];
}

export interface BatchAssignEntryUpdateCommandItem {
  readonly entryId: string;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
}

export interface BatchAssignPinWorkBlockCommandItem {
  readonly start: string;
  readonly end: string;
  readonly label?: string;
  readonly projectMode?: WorkBlockFieldMode;
  readonly projectId?: string | null;
  readonly categoryMode?: WorkBlockFieldMode;
  readonly categoryId?: string | null;
  readonly evidenceFingerprint?: EvidenceFingerprint | null;
  readonly clearIntervalOverrides?: {
    readonly project?: boolean;
    readonly category?: boolean;
  };
}

export interface BatchAssignUpdateWorkBlockCommandItem {
  readonly blockId: string;
  readonly projectMode?: WorkBlockFieldMode;
  readonly projectId?: string | null;
  readonly categoryMode?: WorkBlockFieldMode;
  readonly categoryId?: string | null;
  readonly evidenceFingerprint?: EvidenceFingerprint | null;
  readonly clearIntervalOverrides?: {
    readonly project?: boolean;
    readonly category?: boolean;
  };
}

export interface BatchAssignCommand {
  readonly deviceId: string;
  readonly ranges: readonly BatchAssignRangeCommandItem[];
  readonly entryUpdates?: readonly BatchAssignEntryUpdateCommandItem[];
  readonly pinWorkBlock?: BatchAssignPinWorkBlockCommandItem;
  readonly updateWorkBlock?: BatchAssignUpdateWorkBlockCommandItem;
  readonly expectedRevision?: number;
}

export interface CreateWorkBlockCommand {
  readonly deviceId: string;
  readonly start: string;
  readonly end: string;
  readonly label?: string;
  readonly note?: string;
  readonly projectMode?: WorkBlockFieldMode;
  readonly projectId?: string | null;
  readonly categoryMode?: WorkBlockFieldMode;
  readonly categoryId?: string | null;
  readonly hidden?: boolean;
  readonly evidenceFingerprint?: EvidenceFingerprint | null;
  readonly clearIntervalOverrides?: {
    readonly project?: boolean;
    readonly category?: boolean;
  };
  readonly expectedRevision?: number;
}

export interface UpdateWorkBlockCommand {
  readonly label?: string;
  readonly note?: string;
  readonly start?: string;
  readonly end?: string;
  readonly projectMode?: WorkBlockFieldMode;
  readonly projectId?: string | null;
  readonly categoryMode?: WorkBlockFieldMode;
  readonly categoryId?: string | null;
  readonly hidden?: boolean;
  readonly evidenceFingerprint?: EvidenceFingerprint | null;
  readonly clearIntervalOverrides?: {
    readonly project?: boolean;
    readonly category?: boolean;
  };
  readonly expectedRevision?: number;
}

export interface DeleteWorkBlockCommand {
  readonly expectedRevision?: number;
}

export interface SplitWorkBlockCommand {
  readonly splitAt: string;
  readonly secondLabel?: string;
  readonly secondNote?: string;
  readonly firstFingerprint?: EvidenceFingerprint | null;
  readonly secondFingerprint?: EvidenceFingerprint | null;
  readonly expectedRevision?: number;
}

export interface MergeWorkBlocksCommand {
  readonly deviceId: string;
  readonly firstBlockId: string;
  readonly secondBlockId: string;
  readonly label?: string;
  readonly note?: string;
  readonly projectMode?: WorkBlockFieldMode;
  readonly projectId?: string | null;
  readonly categoryMode?: WorkBlockFieldMode;
  readonly categoryId?: string | null;
  readonly hidden?: boolean;
  readonly evidenceFingerprint?: EvidenceFingerprint | null;
  readonly expectedRevision?: number;
}

export interface ConvertWorkBlockToEntryCommand {
  readonly label: string;
  readonly note?: string;
  readonly projectId?: string | null;
  readonly categoryId?: string | null;
  readonly conflictResolution?: ConflictResolutionStrategy;
  readonly expectedRevision?: number;
}

export interface RepairCorrectionsToWorkBlocksCommand {
  readonly deviceId: string;
  readonly correctionIds: readonly string[];
  readonly fingerprintsByCorrectionId?: Readonly<Record<string, EvidenceFingerprint>>;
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
  readonly workBlock?: CapturedWorkBlock | null;
  readonly rules?: readonly AssignmentRule[];
  readonly affectedEntryIds: readonly string[];
  readonly affectedHiddenSpanIds: readonly string[];
  readonly affectedWorkBlockIds?: readonly string[];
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
  readonly workBlocks: readonly CapturedWorkBlock[];
  readonly projects: readonly Project[];
  readonly categories: readonly Category[];
}

export interface RepositoryRevisionsState {
  readonly currentRevision: number;
  readonly canUndo: boolean;
  readonly revisions: readonly RevisionSummaryV1[];
}

export interface PrecomputedRulesDryRun {
  readonly reportingTimeZone: string;
  readonly deviceId: string;
  readonly baseRevision: number;
  readonly range: TimelineRangeV1;
  readonly sampleEvidenceHash: string;
  readonly summary: RulesetPreviewSummary;
  readonly examples: readonly RulesetPreviewExample[];
}

export interface AgentProposalSampleBinding {
  readonly query: TimelineQueryV1;
  readonly sampleEvidenceHash: string;
}

export interface CreateAgentProposalCommand {
  readonly tokenId: string;
  readonly tokenLabel: string;
  readonly request: CreateAgentProposalRequestV1;
  readonly ttlMs?: number;
  readonly rulesDryRun?: PrecomputedRulesDryRun;
}

export interface ListAgentProposalsOptions {
  readonly tokenId?: string;
  readonly status?: AgentProposalStatusV1;
  readonly limit?: number;
  readonly offset?: number;
}

export interface AgentProposalsListState {
  readonly currentRevision: number;
  readonly canUndo: boolean;
  readonly pendingCount: number;
  readonly totalCount: number;
  readonly proposals: readonly AgentProposalRecordV1[];
}

export interface ApproveAgentProposalCommand {
  readonly previewHash: string;
  readonly expectedRevision: number;
  readonly uiSessionId: string;
}

export interface ApproveAgentProposalResult {
  readonly proposal: AgentProposalRecordV1;
  readonly mutation: RepositoryMutationResult;
}

export interface RejectAgentProposalCommand {
  readonly reason?: string;
  readonly uiSessionId: string;
}

export interface CancelAgentProposalCommand {
  readonly tokenId: string;
}

export interface AiStorage {
  getNarrative(key: NarrativeKey): NarrativeArtifact | null;
  saveNarrative(key: NarrativeKey, artifact: NarrativeArtifact, run: AiRunLedgerRecordV1): void;
  getBrief(key: BriefKey): BriefArtifactV1 | null;
  saveBrief(key: BriefKey, artifact: BriefArtifactV1, run: AiRunLedgerRecordV1): void;
  getAiPolicy(): AiDisclosurePolicyV1;
  putAiPolicy(input: PutAiDisclosurePolicyRequestV1): AiPolicyResponseV1;
  rememberAiPreview(preview: AiPacketPreviewResponseV1, remember: boolean): AiPolicyResponseV1;
  recordAiRun(run: AiRunLedgerRecordV1): void;
  listAiRuns(): AiRunsListResponseV1;
  clearAiRuns(): number;
}

export interface TimelineStorageRepository extends AiStorage, AiTitleStorage, AssignmentStorage, CatalogStorage, AutopilotStorage {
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
  batchAssign(command: BatchAssignCommand): RepositoryMutationResult;
  createWorkBlock(command: CreateWorkBlockCommand): RepositoryMutationResult;
  updateWorkBlock(blockId: string, command: UpdateWorkBlockCommand): RepositoryMutationResult;
  deleteWorkBlock(blockId: string, command?: DeleteWorkBlockCommand): RepositoryMutationResult;
  splitWorkBlock(blockId: string, command: SplitWorkBlockCommand): RepositoryMutationResult;
  mergeWorkBlocks(command: MergeWorkBlocksCommand): RepositoryMutationResult;
  convertWorkBlockToEntry(
    blockId: string,
    command: ConvertWorkBlockToEntryCommand,
  ): RepositoryMutationResult;
  repairCorrectionsToWorkBlocks(
    command: RepairCorrectionsToWorkBlocksCommand,
  ): RepositoryMutationResult;
  replaceRules(command: ReplaceRulesCommand): RepositoryMutationResult;
  undoLatest(command?: UndoRevisionCommand): RepositoryMutationResult;
  createAgentProposal(command: CreateAgentProposalCommand): AgentProposalRecordV1;
  listAgentProposals(options?: ListAgentProposalsOptions): AgentProposalsListState;
  getAgentProposal(proposalId: string): AgentProposalRecordV1 | null;
  getAgentProposalSampleBinding(proposalId: string): AgentProposalSampleBinding | null;
  approveAgentProposal(
    proposalId: string,
    command: ApproveAgentProposalCommand,
  ): ApproveAgentProposalResult;
  rejectAgentProposal(
    proposalId: string,
    command: RejectAgentProposalCommand,
  ): AgentProposalRecordV1;
  cancelAgentProposal(
    proposalId: string,
    command: CancelAgentProposalCommand,
  ): AgentProposalRecordV1;
  close(): void;
}
