import { Buffer } from "node:buffer";
import { executeCreateWorkBlock, executeUpdateWorkBlock, executeDeleteWorkBlock, executeSplitWorkBlock, executeMergeWorkBlocks } from "./workBlockMutations.ts";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import {
  agentProposalPreviewV1Schema,
  MCP_DEFAULT_PROPOSAL_LIST_LIMIT,
  MCP_DEFAULT_PROPOSAL_TTL_MS,
  MCP_MAX_PENDING_PROPOSALS,
  MCP_MAX_PENDING_PROPOSALS_PER_TOKEN,
  MCP_MAX_PREVIEW_CONFLICTS,
  MCP_MAX_PROPOSAL_STORED_BYTES,
  MCP_MAX_RANGE_DAYS,
  MCP_MAX_RANGE_MS,
  MCP_MAX_RESPONSE_BYTES,
  MCP_MAX_RETAINED_RESOLVED_PROPOSALS,
  RULES_APPLY_SCOPE_WARNING,
  type AgentProposalAffectedRangeV1,
  type AgentProposalDomainV1,
  type AgentProposalOperationV1,
  type AgentProposalPreviewFieldV1,
  type AgentProposalPreviewV1,
  type AgentProposalRecordV1,
  type AgentProposalStatusV1,
  type AgentRulesProposalPreviewV1,
  type CreateAgentProposalRequestV1,
  type EntryConflictSummaryV1,
  type FieldOverrideActionV1,
  type McpBaseReadScopeV1,
  type McpProposedRuleSummaryV1,
  type McpRulesetPreviewExampleV1,
  type McpSpanAssignmentExplanationV1,
  type McpWriteProposalScopeV1,
} from "../../contracts/index.ts";
import {
  findConflictingEntries,
  formatDurationMs,
  redactMcpSpanAssignmentExplanation,
  sortAssignmentRules,
  sortCatalogItems,
  type AssignmentRule,
  type CapturedWorkBlock,
  type Category,
  type HiddenTimelineSpan,
  type Project,
  type SavedTimelineEntry,
  type SpanFieldOverride,
} from "../../domain/index.ts";
import {
  executeCorrectCapturedSpan,
  executeCreateCategory,
  executeCreateEntry,
  executeCreateProject,
  executeDeleteEntry,
  executeDeleteSpanFieldOverride,
  executeHideSpan,
  executeMergeEntries,
  executeReplaceRules,
  executeRestoreSpan,
  executeSetSpanFieldOverride,
  executeSplitEntry,
  executeUpdateCategory,
  executeUpdateEntry,
  executeUpdateProject,
  type MutationBackend,
  type StoredRevisionRecord,
} from "./mutationEngine.ts";
import {
  StorageDuplicateProposalError,
  StorageNotFoundError,
  StorageProposalAlreadyResolvedError,
  StorageProposalExpiredError,
  StorageProposalQueueFullError,
  StorageProposalTooLargeError,
  StorageRevisionConflictError,
  type AgentProposalSampleBinding,
  type AgentProposalsListState,
  type ApproveAgentProposalCommand,
  type ApproveAgentProposalResult,
  type CancelAgentProposalCommand,
  type CreateAgentProposalCommand,
  type ListAgentProposalsOptions,
  type PrecomputedRulesDryRun,
  type RejectAgentProposalCommand,
  type RepositoryMutationResult,
} from "./repository.ts";

export interface StoredAgentProposalRecord extends AgentProposalRecordV1 {
  readonly canonicalCommandHash: string;
  readonly command: CreateAgentProposalRequestV1;
  readonly resolvedBySessionIdHash: string | null;
}

export interface ProposalBackend {
  getProposalById(proposalId: string): StoredAgentProposalRecord | undefined;
  findProposalByIdempotencyKey(
    tokenId: string,
    idempotencyKey: string,
  ): StoredAgentProposalRecord | undefined;
  findActivePendingByCanonicalHash(
    canonicalCommandHash: string,
    nowIso: string,
  ): StoredAgentProposalRecord | undefined;
  countActivePending(nowIso: string, tokenId?: string): number;
  countProposals(options?: {
    readonly tokenId?: string;
    readonly status?: AgentProposalStatusV1;
    readonly nowIso?: string;
  }): number;
  listProposals(options?: {
    readonly tokenId?: string;
    readonly status?: AgentProposalStatusV1;
    readonly nowIso?: string;
    readonly limit?: number;
    readonly offset?: number;
  }): StoredAgentProposalRecord[];
  insertProposal(record: StoredAgentProposalRecord): void;
  updateProposalResolution(
    proposalId: string,
    update: {
      readonly status: Exclude<AgentProposalStatusV1, "pending">;
      readonly resolvedAt: string;
      readonly resolvedBySessionIdHash: string | null;
      readonly appliedRevision: number | null;
      readonly rejectionReason: string | null;
    },
  ): void;
  expireOverdueProposals(nowIso: string): void;
  pruneOldResolvedProposals(maxRetained: number): void;
}

export function stableJsonStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableJsonStringify(item)).join(",")}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const pairs = keys.map((key) => `${JSON.stringify(key)}:${stableJsonStringify(obj[key])}`);
  return `{${pairs.join(",")}}`;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function constantTimeHexEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left.toLowerCase(), "utf8");
  const rightBuf = Buffer.from(right.toLowerCase(), "utf8");
  if (leftBuf.length !== rightBuf.length) {
    return false;
  }
  return timingSafeEqual(leftBuf, rightBuf);
}

export function getProposalDomainForOperation(
  operation: AgentProposalOperationV1,
): AgentProposalDomainV1 {
  if (operation === "replace-rules") {
    return "rules";
  }
  if (
    operation === "create-project" ||
    operation === "update-project" ||
    operation === "create-category" ||
    operation === "update-category"
  ) {
    return "organization";
  }
  return "entries";
}

export function getRequiredWriteScopeForOperation(
  operation: AgentProposalOperationV1,
): McpWriteProposalScopeV1 {
  const domain = getProposalDomainForOperation(operation);
  if (domain === "rules") {
    return "write:rules";
  }
  return domain === "organization" ? "write:organization" : "write:entries";
}

export function getRequiredReadScopesForOperation(
  operation: AgentProposalOperationV1,
): readonly McpBaseReadScopeV1[] {
  const domain = getProposalDomainForOperation(operation);
  if (domain === "rules") {
    return ["read:rules", "read:timeline", "read:organization"];
  }
  return domain === "organization" ? ["read:organization"] : ["read:timeline"];
}

function redactStoredExplanationPatterns(
  explanation: McpSpanAssignmentExplanationV1,
): McpSpanAssignmentExplanationV1 {
  const redactField = (
    field: McpSpanAssignmentExplanationV1["project"],
  ): McpSpanAssignmentExplanationV1["project"] => {
    const matchedConditions = field.matchedConditions.map((cond) => ({
      field: cond.field,
      operator: cond.operator,
      pattern: null,
      patternRedacted: true,
      summary: `${cond.field} ${cond.operator} [redacted]`,
    }));
    let reason = field.reason;
    if (field.source === "rule") {
      const count = matchedConditions.length;
      const condLabel = count === 1 ? "1 condition" : `${String(count)} conditions`;
      reason =
        field.ruleName !== null
          ? `Matched rule "${field.ruleName}" (${condLabel}; patterns redacted)`
          : `Matched rule (${condLabel}; patterns redacted)`;
    }
    return {
      ...field,
      matchedConditions,
      reason,
    };
  };
  return {
    project: redactField(explanation.project),
    category: redactField(explanation.category),
  };
}

function redactRulesPreviewForMcp(
  rulesPreview: AgentRulesProposalPreviewV1,
  allowRulePatterns: boolean,
): AgentRulesProposalPreviewV1 {
  if (allowRulePatterns) {
    return rulesPreview;
  }
  return {
    ...rulesPreview,
    examples: rulesPreview.examples.map((example) => ({
      ...example,
      after: {
        ...example.after,
        explanation: redactStoredExplanationPatterns(example.after.explanation),
      },
    })),
    proposedRules: rulesPreview.proposedRules.map((rule) => ({
      ...rule,
      conditions: rule.conditions.map((cond) => ({
        field: cond.field,
        operator: cond.operator,
        value: null,
        valueRedacted: true,
        ...(cond.caseSensitive !== undefined ? { caseSensitive: cond.caseSensitive } : {}),
      })),
    })),
  };
}

export function redactAgentProposalForMcp(
  proposal: AgentProposalRecordV1,
  policy: { readonly allowNotes: boolean; readonly allowRulePatterns: boolean },
): AgentProposalRecordV1 {
  const redactedRulesPreview =
    proposal.preview.rulesPreview !== undefined
      ? redactRulesPreviewForMcp(proposal.preview.rulesPreview, policy.allowRulePatterns)
      : undefined;

  return {
    ...proposal,
    preview: {
      ...proposal.preview,
      ...(policy.allowNotes
        ? { noteRedacted: false }
        : { proposedNote: null, noteRedacted: true }),
      ...(redactedRulesPreview !== undefined ? { rulesPreview: redactedRulesPreview } : {}),
    },
  };
}

export function toPublicProposalRecord(
  stored: StoredAgentProposalRecord,
  nowMs: number,
): AgentProposalRecordV1 {
  const isOverduePending =
    stored.status === "pending" && Date.parse(stored.expiresAt) <= nowMs;
  return {
    id: stored.id,
    idempotencyKey: stored.idempotencyKey,
    tokenId: stored.tokenId,
    tokenLabel: stored.tokenLabel,
    domain: stored.domain,
    operation: stored.operation,
    deviceId: stored.deviceId,
    baseRevision: stored.baseRevision,
    previewHash: stored.previewHash,
    rationale: stored.rationale,
    preview: stored.preview,
    status: isOverduePending ? "expired" : stored.status,
    createdAt: stored.createdAt,
    expiresAt: stored.expiresAt,
    resolvedAt: isOverduePending ? stored.expiresAt : stored.resolvedAt,
    appliedRevision: stored.appliedRevision,
    rejectionReason: stored.rejectionReason,
  };
}

function createDryRunMutationBackend(source: MutationBackend): MutationBackend {
  let revision = source.getCurrentRevision();
  const entries = new Map<string, SavedTimelineEntry>();
  const deletedEntries = new Set<string>();
  const loadedDevicesEntries = new Set<string>();

  const hiddenSpans = new Map<string, HiddenTimelineSpan>();
  const deletedHidden = new Set<string>();

  const projects = new Map<string, Project>(source.listProjects().map((p) => [p.id, p]));
  const categories = new Map<string, Category>(source.listCategories().map((c) => [c.id, c]));

  const fieldOverrides = new Map<string, SpanFieldOverride>();
  const deletedOverrides = new Set<string>();
  const loadedDevicesOverrides = new Set<string>();

  const workBlocks = new Map<string, CapturedWorkBlock>();
  const deletedWorkBlocks = new Set<string>();
  const loadedDevicesWorkBlocks = new Set<string>();

  const rules = new Map<string, AssignmentRule>(source.listRules().map((r) => [r.id, r]));
  const appendedRevisions: StoredRevisionRecord[] = [];

  function ensureDeviceEntriesLoaded(deviceId: string): void {
    if (loadedDevicesEntries.has(deviceId)) {
      return;
    }
    loadedDevicesEntries.add(deviceId);
    for (const item of source.listEntriesForDevice(deviceId)) {
      if (!entries.has(item.id) && !deletedEntries.has(item.id)) {
        entries.set(item.id, item);
      }
    }
  }

  function ensureDeviceOverridesLoaded(deviceId: string): void {
    if (loadedDevicesOverrides.has(deviceId)) {
      return;
    }
    loadedDevicesOverrides.add(deviceId);
    for (const item of source.listFieldOverridesForDevice(deviceId)) {
      if (!fieldOverrides.has(item.id) && !deletedOverrides.has(item.id)) {
        fieldOverrides.set(item.id, item);
      }
    }
  }

  function ensureDeviceWorkBlocksLoaded(deviceId: string): void {
    if (loadedDevicesWorkBlocks.has(deviceId)) {
      return;
    }
    loadedDevicesWorkBlocks.add(deviceId);
    for (const item of source.listWorkBlocksForDevice(deviceId)) {
      if (!workBlocks.has(item.id) && !deletedWorkBlocks.has(item.id)) {
        workBlocks.set(item.id, item);
      }
    }
  }

  return {
    getCurrentRevision: () => revision,
    setCurrentRevision: (next) => {
      revision = next;
    },
    getEntryById: (id) => {
      if (deletedEntries.has(id)) {
        return undefined;
      }
      return entries.get(id) ?? source.getEntryById(id);
    },
    getHiddenSpanById: (id) => {
      if (deletedHidden.has(id)) {
        return undefined;
      }
      return hiddenSpans.get(id) ?? source.getHiddenSpanById(id);
    },
    listEntriesForDevice: (deviceId) => {
      ensureDeviceEntriesLoaded(deviceId);
      return [...entries.values()].filter((e) => e.deviceId === deviceId);
    },
    upsertEntry: (entry) => {
      deletedEntries.delete(entry.id);
      entries.set(entry.id, entry);
    },
    deleteEntryById: (id) => {
      entries.delete(id);
      deletedEntries.add(id);
    },
    upsertHiddenSpan: (span) => {
      deletedHidden.delete(span.id);
      hiddenSpans.set(span.id, span);
    },
    deleteHiddenSpanById: (id) => {
      hiddenSpans.delete(id);
      deletedHidden.add(id);
    },
    getProjectById: (id) => projects.get(id),
    listProjects: () => sortCatalogItems([...projects.values()]),
    upsertProject: (project) => {
      projects.set(project.id, project);
    },
    deleteProjectById: (id) => {
      projects.delete(id);
    },
    getCategoryById: (id) => categories.get(id),
    listCategories: () => sortCatalogItems([...categories.values()]),
    upsertCategory: (category) => {
      categories.set(category.id, category);
    },
    deleteCategoryById: (id) => {
      categories.delete(id);
    },
    getFieldOverrideById: (id) => {
      if (deletedOverrides.has(id)) {
        return undefined;
      }
      return fieldOverrides.get(id) ?? source.getFieldOverrideById(id);
    },
    listFieldOverridesForDevice: (deviceId) => {
      ensureDeviceOverridesLoaded(deviceId);
      return [...fieldOverrides.values()].filter((o) => o.deviceId === deviceId);
    },
    upsertFieldOverride: (override) => {
      deletedOverrides.delete(override.id);
      fieldOverrides.set(override.id, override);
    },
    deleteFieldOverrideById: (id) => {
      fieldOverrides.delete(id);
      deletedOverrides.add(id);
    },
    getWorkBlockById: (id) => {
      if (deletedWorkBlocks.has(id)) {
        return undefined;
      }
      return workBlocks.get(id) ?? source.getWorkBlockById(id);
    },
    listWorkBlocksForDevice: (deviceId) => {
      ensureDeviceWorkBlocksLoaded(deviceId);
      return [...workBlocks.values()].filter((b) => b.deviceId === deviceId);
    },
    upsertWorkBlock: (block) => {
      deletedWorkBlocks.delete(block.id);
      workBlocks.set(block.id, block);
    },
    deleteWorkBlockById: (id) => {
      workBlocks.delete(id);
      deletedWorkBlocks.add(id);
    },
    listRules: () => sortAssignmentRules([...rules.values()]),
    upsertRule: (rule) => {
      rules.set(rule.id, rule);
    },
    deleteRuleById: (id) => {
      rules.delete(id);
    },
    appendRevision: (record) => {
      appendedRevisions.push(record);
    },
    findLatestUndoableRevision: () =>
      appendedRevisions[appendedRevisions.length - 1] ?? source.findLatestUndoableRevision(),
    markRevisionUndone: () => undefined,
    hasUndoableRevision: () => appendedRevisions.length > 0 || source.hasUndoableRevision(),
  };
}

function withApprovedActorContext(
  backend: MutationBackend,
  actor: {
    readonly tokenId: string;
    readonly tokenLabel: string;
    readonly proposalId: string;
    readonly approvedAt: string;
  },
): MutationBackend {
  return {
    ...backend,
    appendRevision(record: StoredRevisionRecord): void {
      backend.appendRevision({
        ...record,
        actorKind: "mcp-approved",
        actorTokenId: actor.tokenId,
        actorTokenLabel: actor.tokenLabel,
        proposalId: actor.proposalId,
        approvedAt: actor.approvedAt,
      });
    },
  };
}

function executeProposalCommand(
  backend: MutationBackend,
  request: CreateAgentProposalRequestV1,
  expectedRevision: number,
  nowIso: string,
): RepositoryMutationResult {
  switch (request.operation) {
    case "create-work-block":
      return executeCreateWorkBlock(backend, { ...defined(request.payload), expectedRevision }, nowIso);
    case "update-work-block":
      return executeUpdateWorkBlock(backend, request.blockId, { ...defined(request.payload), expectedRevision }, nowIso);
    case "delete-work-block":
      return executeDeleteWorkBlock(backend, request.blockId, { expectedRevision }, nowIso);
    case "split-work-block":
      return executeSplitWorkBlock(backend, request.blockId, { ...defined(request.payload), expectedRevision }, nowIso);
    case "merge-work-blocks":
      return executeMergeWorkBlocks(backend, { ...defined(request.payload), expectedRevision }, nowIso);
    case "create-entry":
      return executeCreateEntry(
        backend,
        {
          deviceId: request.payload.deviceId,
          label: request.payload.label,
          start: request.payload.start,
          end: request.payload.end,
          ...(request.payload.note !== undefined ? { note: request.payload.note } : {}),
          ...(request.payload.projectId !== undefined
            ? { projectId: request.payload.projectId }
            : {}),
          ...(request.payload.categoryId !== undefined
            ? { categoryId: request.payload.categoryId }
            : {}),
          ...(request.payload.conflictResolution !== undefined
            ? { conflictResolution: request.payload.conflictResolution }
            : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "update-entry":
      return executeUpdateEntry(
        backend,
        request.entryId,
        {
          ...(request.payload.label !== undefined ? { label: request.payload.label } : {}),
          ...(request.payload.note !== undefined ? { note: request.payload.note } : {}),
          ...(request.payload.start !== undefined ? { start: request.payload.start } : {}),
          ...(request.payload.end !== undefined ? { end: request.payload.end } : {}),
          ...(request.payload.projectId !== undefined
            ? { projectId: request.payload.projectId }
            : {}),
          ...(request.payload.categoryId !== undefined
            ? { categoryId: request.payload.categoryId }
            : {}),
          ...(request.payload.conflictResolution !== undefined
            ? { conflictResolution: request.payload.conflictResolution }
            : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "split-entry":
      return executeSplitEntry(
        backend,
        request.entryId,
        {
          splitAt: request.payload.splitAt,
          ...(request.payload.secondLabel !== undefined
            ? { secondLabel: request.payload.secondLabel }
            : {}),
          ...(request.payload.secondNote !== undefined
            ? { secondNote: request.payload.secondNote }
            : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "merge-entries":
      return executeMergeEntries(
        backend,
        {
          deviceId: request.payload.deviceId,
          firstEntryId: request.payload.firstEntryId,
          secondEntryId: request.payload.secondEntryId,
          expectedRevision,
        },
        nowIso,
      );
    case "delete-entry":
      return executeDeleteEntry(backend, request.entryId, { expectedRevision }, nowIso);
    case "hide-span":
      return executeHideSpan(
        backend,
        {
          deviceId: request.payload.deviceId,
          start: request.payload.start,
          end: request.payload.end,
          ...(request.payload.sourceAnchors !== undefined
            ? { sourceAnchors: request.payload.sourceAnchors }
            : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "correct-span":
      return executeCorrectCapturedSpan(
        backend,
        {
          deviceId: request.payload.deviceId,
          label: request.payload.label,
          anchorStart: request.payload.anchorStart,
          anchorEnd: request.payload.anchorEnd,
          start: request.payload.start,
          end: request.payload.end,
          reason: request.payload.reason,
          ...(request.payload.note !== undefined ? { note: request.payload.note } : {}),
          ...(request.payload.projectId !== undefined
            ? { projectId: request.payload.projectId }
            : {}),
          ...(request.payload.categoryId !== undefined
            ? { categoryId: request.payload.categoryId }
            : {}),
          ...(request.payload.sourceAnchors !== undefined
            ? { sourceAnchors: request.payload.sourceAnchors }
            : {}),
          ...(request.payload.conflictResolution !== undefined
            ? { conflictResolution: request.payload.conflictResolution }
            : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "restore-span":
      return executeRestoreSpan(
        backend,
        {
          deviceId: request.payload.deviceId,
          ...(request.payload.hiddenSpanId !== undefined
            ? { hiddenSpanId: request.payload.hiddenSpanId }
            : {}),
          ...(request.payload.entryId !== undefined ? { entryId: request.payload.entryId } : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "set-field-override":
      return executeSetSpanFieldOverride(
        backend,
        {
          deviceId: request.payload.deviceId,
          start: request.payload.start,
          end: request.payload.end,
          ...(request.payload.project !== undefined ? { project: request.payload.project } : {}),
          ...(request.payload.category !== undefined
            ? { category: request.payload.category }
            : {}),
          ...(request.payload.sourceAnchors !== undefined
            ? { sourceAnchors: request.payload.sourceAnchors }
            : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "delete-field-override":
      return executeDeleteSpanFieldOverride(
        backend,
        request.overrideId,
        { expectedRevision },
        nowIso,
      );
    case "create-project":
      return executeCreateProject(
        backend,
        {
          name: request.payload.name,
          color: request.payload.color,
          expectedRevision,
        },
        nowIso,
      );
    case "update-project":
      return executeUpdateProject(
        backend,
        request.projectId,
        {
          ...(request.payload.name !== undefined ? { name: request.payload.name } : {}),
          ...(request.payload.color !== undefined ? { color: request.payload.color } : {}),
          ...(request.payload.archived !== undefined
            ? { archived: request.payload.archived }
            : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "create-category":
      return executeCreateCategory(
        backend,
        {
          name: request.payload.name,
          color: request.payload.color,
          expectedRevision,
        },
        nowIso,
      );
    case "update-category":
      return executeUpdateCategory(
        backend,
        request.categoryId,
        {
          ...(request.payload.name !== undefined ? { name: request.payload.name } : {}),
          ...(request.payload.color !== undefined ? { color: request.payload.color } : {}),
          ...(request.payload.archived !== undefined
            ? { archived: request.payload.archived }
            : {}),
          expectedRevision,
        },
        nowIso,
      );
    case "replace-rules":
      return executeReplaceRules(
        backend,
        {
          rules: request.payload.rules,
          expectedRevision,
        },
        nowIso,
      );
  }
}

function makeAffectedRange(start: string, end: string): AgentProposalAffectedRangeV1 {
  const startIso = new Date(Date.parse(start)).toISOString();
  const endIso = new Date(Date.parse(end)).toISOString();
  return {
    start: startIso,
    end: endIso,
    durationMs: Date.parse(endIso) - Date.parse(startIso),
  };
}

function lookupProjectName(backend: MutationBackend, projectId: string | null | undefined): string {
  if (projectId === undefined || projectId === null) {
    return "Unassigned";
  }
  return backend.getProjectById(projectId)?.name ?? projectId;
}

function lookupCategoryName(
  backend: MutationBackend,
  categoryId: string | null | undefined,
): string {
  if (categoryId === undefined || categoryId === null) {
    return "Unassigned";
  }
  return backend.getCategoryById(categoryId)?.name ?? categoryId;
}

function formatOverrideAction(
  backend: MutationBackend,
  field: "project" | "category",
  action: FieldOverrideActionV1,
): string {
  if (action.mode === "automatic") {
    return "Reset to automatic";
  }
  return field === "project"
    ? lookupProjectName(backend, action.value)
    : lookupCategoryName(backend, action.value);
}

function findConflictSummaries(
  source: MutationBackend,
  deviceId: string,
  startIso: string,
  endIso: string,
  excludeEntryId?: string,
): EntryConflictSummaryV1[] {
  return findConflictingEntries(
    source.listEntriesForDevice(deviceId),
    deviceId,
    startIso,
    endIso,
    excludeEntryId,
  ).map((entry) => ({
    entryId: entry.id,
    label: entry.label,
    start: entry.start,
    end: entry.end,
  }));
}

function clampPreviewSummary(text: string): string {
  return text.length <= 300 ? text : `${text.slice(0, 299)}…`;
}

function normalizeOptionalIso(value: unknown): unknown {
  if (typeof value !== "string") {
    return value;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : value;
}

const CANONICAL_ISO_KEYS = new Set<string>(["start", "end", "anchorStart", "anchorEnd", "splitAt"]);

function canonicalizeSemanticPayload(
  operation: AgentProposalOperationV1,
  rawPayload: Record<string, unknown>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawPayload)) {
    if (key === "expectedRevision" || value === undefined) {
      continue;
    }
    result[key] = CANONICAL_ISO_KEYS.has(key) ? normalizeOptionalIso(value) : value;
  }
  if (operation === "create-entry" || operation === "correct-span") {
    result["conflictResolution"] ??= "reject";
    result["note"] ??= "";
    result["projectId"] ??= null;
    result["categoryId"] ??= null;
  } else if (operation === "update-entry") {
    if (result["start"] !== undefined || result["end"] !== undefined) {
      result["conflictResolution"] ??= "reject";
    }
  } else if (operation === "split-entry") {
    result["secondLabel"] ??= null;
    result["secondNote"] ??= null;
  } else if (operation === "replace-rules") {
    const query = result["query"];
    if (typeof query === "object" && query !== null && "kind" in query) {
      const typed = query as Record<string, unknown>;
      if (typed["kind"] === "half-open-range") {
        result["query"] = {
          ...typed,
          start: normalizeOptionalIso(typed["start"]),
          end: normalizeOptionalIso(typed["end"]),
        };
      }
    }
    const rawRules = result["rules"];
    if (Array.isArray(rawRules)) {
      const normalizedRules = rawRules
        .map((item) => {
          const r = item as Record<string, unknown>;
          const rawConds = Array.isArray(r["conditions"]) ? r["conditions"] : [];
          return {
            id: typeof r["id"] === "string" ? r["id"].trim() : "",
            name: typeof r["name"] === "string" ? r["name"].trim() : "",
            enabled: r["enabled"] === true,
            priority: typeof r["priority"] === "number" ? r["priority"] : 0,
            matchMode: r["matchMode"],
            projectId: r["projectId"] ?? null,
            categoryId: r["categoryId"] ?? null,
            conditions: rawConds.map((c) => {
              const cond = c as Record<string, unknown>;
              return {
                field: cond["field"],
                operator: cond["operator"],
                value: typeof cond["value"] === "string" ? cond["value"].trim() : "",
                caseSensitive: cond["caseSensitive"] === true,
              };
            }),
          };
        })
        .sort((left, right) => left.priority - right.priority || left.id.localeCompare(right.id));
      result["rules"] = normalizedRules;
    }
    delete result["maxExamples"];
  }
  return result;
}

function defined<T extends object>(payload: T) {
  // The MCP preview never authorizes clearing existing interval overrides.
  return Object.fromEntries(Object.entries(payload).filter(([key, value]) => key !== "clearIntervalOverrides" && value !== undefined)) as
    { [K in keyof T as K extends "clearIntervalOverrides" ? never : K]: Exclude<T[K], undefined> };
}

function assertRangeWithinProposalLimit(start: string, end: string, label: string): void {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs - startMs > MCP_MAX_RANGE_MS) {
    throw new RangeError(
      `Proposed ${label} duration exceeds the ${String(MCP_MAX_RANGE_DAYS)}-day (336-hour) MCP safety limit.`,
    );
  }
}

function assertBoundedProposalInterval(
  mutationBackend: MutationBackend,
  request: CreateAgentProposalRequestV1,
): void {
  switch (request.operation) {
    case "create-work-block":
    case "update-work-block":
    case "merge-work-blocks":
    case "split-work-block":
    case "delete-work-block": {
      const payload = request.payload;
      const ids = "blockId" in request ? [request.blockId] : request.operation === "merge-work-blocks"
        ? [request.payload.firstBlockId, request.payload.secondBlockId] : [];
      if (ids.some((id) => mutationBackend.getWorkBlockById(id)?.hidden)) {
        throw new RangeError("Review hidden Work Blocks in Daysplice before proposing edits that could change Edited totals.");
      }
      if (("hidden" in payload && payload.hidden !== undefined && (request.operation !== "create-work-block" || payload.hidden)) ||
          "clearIntervalOverrides" in payload || "evidenceFingerprint" in payload || "firstFingerprint" in payload || "secondFingerprint" in payload) {
        throw new RangeError("Propose labels, notes and assignments without changing visibility, evidence or interval overrides.");
      }
      break;
    }
    case "create-entry":
      assertRangeWithinProposalLimit(request.payload.start, request.payload.end, "entry");
      break;
    case "update-entry": {
      const existing = mutationBackend.getEntryById(request.entryId);
      const start = request.payload.start ?? existing?.start;
      const end = request.payload.end ?? existing?.end;
      if (start !== undefined && end !== undefined) {
        assertRangeWithinProposalLimit(start, end, "entry");
      }
      break;
    }
    case "hide-span":
      assertRangeWithinProposalLimit(request.payload.start, request.payload.end, "hidden span");
      break;
    case "correct-span":
      assertRangeWithinProposalLimit(
        request.payload.anchorStart,
        request.payload.anchorEnd,
        "anchor span",
      );
      assertRangeWithinProposalLimit(request.payload.start, request.payload.end, "corrected entry");
      break;
    case "set-field-override":
      assertRangeWithinProposalLimit(request.payload.start, request.payload.end, "field override");
      break;
    default:
      break;
  }
}

function buildNoteDiffRow(beforeNote: string, afterNote: string): AgentProposalPreviewFieldV1 {
  const beforeLabel = beforeNote.length > 0 ? "Existing note (redacted)" : "None";
  if (afterNote.length === 0) {
    return { field: "note", before: beforeLabel, after: "Cleared (empty)" };
  }
  return {
    field: "note",
    before: beforeLabel,
    after: beforeNote.length > 0 ? "Replaced (expand below)" : "Added (expand below)",
  };
}

function describePriorFieldOverride(
  source: MutationBackend,
  deviceId: string,
  startIso: string,
  endIso: string,
  field: "project" | "category",
): string {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  const overlapping = source.listFieldOverridesForDevice(deviceId).filter((ov) => {
    const ovStart = Date.parse(ov.start);
    const ovEnd = Date.parse(ov.end);
    return ovStart < endMs && ovEnd > startMs;
  });
  const relevant = overlapping.filter((ov) =>
    field === "project" ? ov.projectOverridden : ov.categoryOverridden,
  );
  if (relevant.length === 0) {
    return "Automatic (no override)";
  }
  const labels = [
    ...new Set(
      relevant.map((ov) =>
        field === "project"
          ? lookupProjectName(source, ov.projectId)
          : lookupCategoryName(source, ov.categoryId),
      ),
    ),
  ];
  return labels.length === 1 ? (labels[0] ?? "Existing override") : `Mixed (${labels.join(", ")})`;
}

function appendCatalogUpdateChanges(
  changes: AgentProposalPreviewFieldV1[],
  before: { readonly name: string; readonly color: string; readonly archivedAt: string | null } | undefined,
  after:
    | { readonly name: string; readonly color: string; readonly archivedAt: string | null }
    | null
    | undefined,
): void {
  if (before === undefined || after === undefined || after === null) {
    return;
  }
  if (before.name !== after.name) {
    changes.push({ field: "name", before: before.name, after: after.name });
  }
  if (before.color !== after.color) {
    changes.push({ field: "color", before: before.color, after: after.color });
  }
  if ((before.archivedAt !== null) !== (after.archivedAt !== null)) {
    changes.push({
      field: "archived",
      before: before.archivedAt !== null ? "Archived" : "Active",
      after: after.archivedAt !== null ? "Archived" : "Active",
    });
  }
}

function buildProposalPreview(
  source: MutationBackend,
  request: CreateAgentProposalRequestV1,
  dryRunResult: RepositoryMutationResult,
  rulesDryRun?: PrecomputedRulesDryRun,
): AgentProposalPreviewV1 {
  const changes: AgentProposalPreviewFieldV1[] = [];
  let summary = "";
  let deviceId: string | null = null;
  let targetId: string | null = null;
  let targetLabel: string | null = null;
  let affectedRange: AgentProposalAffectedRangeV1 | null = null;
  let proposedNote: string | null = null;
  let conflicts: readonly EntryConflictSummaryV1[] = [];
  let conflictResolution: AgentProposalPreviewV1["conflictResolution"] = null;
  let rulesPreview: AgentRulesProposalPreviewV1 | undefined;

  switch (request.operation) {
    case "create-work-block":
    case "update-work-block":
    case "merge-work-blocks":
    case "split-work-block":
    case "delete-work-block": {
      const previous = "blockId" in request ? source.getWorkBlockById(request.blockId) : request.operation === "merge-work-blocks"
        ? source.getWorkBlockById(request.payload.firstBlockId) : undefined;
      const next = dryRunResult.workBlock;
      const block = next ?? previous;
      if (!block) throw new RangeError("Work Block not found.");
      const start = request.operation === "split-work-block" && previous ? previous.start : block.start;
      const end = request.operation === "split-work-block" && previous ? previous.end : block.end;
      assertRangeWithinProposalLimit(start, end, "Work Block");
      deviceId = block.deviceId;
      affectedRange = makeAffectedRange(start, end);
      targetId = previous?.id ?? null;
      targetLabel = block.label || "Unlabeled Work Block";
      const action = request.operation.split("-")[0];
      summary = `${action} Work Block · ${formatDurationMs(affectedRange.durationMs)}. Captured activity stays intact.`;
      changes.push({ field: "label", before: previous?.label ?? null, after: next?.label ?? null },
        { field: "start", before: previous?.start ?? null, after: next?.start ?? null },
        { field: "end", before: previous?.end ?? null, after: next?.end ?? null });
      for (const field of ["project", "category"] as const) {
        const describe = (b?: CapturedWorkBlock | null) => !b ? null : b[`${field}Mode`] !== "manual" ? b[`${field}Mode`] :
          (field === "project" ? lookupProjectName(source, b.projectId) : lookupCategoryName(source, b.categoryId));
        changes.push({ field, before: describe(previous), after: describe(next) });
      }
      let beforeNote = previous?.note ?? "";
      let afterNote = next?.note ?? "";
      if (request.operation === "split-work-block") {
        changes.push({ field: "second block", before: null, after: request.payload.secondLabel ?? previous?.label ?? "" });
        afterNote = request.payload.secondNote ?? beforeNote;
      }
      if (request.operation === "merge-work-blocks") {
        const other = source.getWorkBlockById(request.payload.secondBlockId);
        changes.push({ field: "merged block", before: other?.label ?? null, after: next?.label ?? null });
        beforeNote ||= other?.note ?? "";
        if (afterNote) proposedNote = afterNote;
      }
      if (beforeNote !== afterNote) {
        proposedNote = afterNote || null;
        changes.push(buildNoteDiffRow(beforeNote, afterNote));
      }
      conflicts = findConflictSummaries(source, deviceId, start, end);
      break;
    }
    case "create-entry": {
      const created = dryRunResult.entry;
      deviceId = request.payload.deviceId;
      targetLabel = created?.label ?? request.payload.label;
      affectedRange = makeAffectedRange(
        created?.start ?? request.payload.start,
        created?.end ?? request.payload.end,
      );
      proposedNote =
        request.payload.note !== undefined && request.payload.note.length > 0
          ? request.payload.note
          : null;
      conflictResolution = request.payload.conflictResolution ?? "reject";
      conflicts = findConflictSummaries(
        source,
        deviceId,
        affectedRange.start,
        affectedRange.end,
      );
      changes.push(
        { field: "label", before: null, after: targetLabel },
        { field: "start", before: null, after: affectedRange.start },
        { field: "end", before: null, after: affectedRange.end },
        {
          field: "project",
          before: null,
          after: lookupProjectName(source, request.payload.projectId),
        },
        {
          field: "category",
          before: null,
          after: lookupCategoryName(source, request.payload.categoryId),
        },
      );
      summary = `Create manual entry "${targetLabel}" (${formatDurationMs(affectedRange.durationMs)}) on ${deviceId}`;
      break;
    }
    case "update-entry": {
      const before = source.getEntryById(request.entryId);
      const after = dryRunResult.entry;
      deviceId = before?.deviceId ?? after?.deviceId ?? null;
      targetId = request.entryId;
      targetLabel = after?.label ?? before?.label ?? request.entryId;
      if (after !== null) {
        affectedRange = makeAffectedRange(after.start, after.end);
      }
      if (request.payload.note !== undefined) {
        proposedNote = request.payload.note;
      }
      if (
        deviceId !== null &&
        affectedRange !== null &&
        (request.payload.start !== undefined || request.payload.end !== undefined)
      ) {
        conflictResolution = request.payload.conflictResolution ?? "reject";
        conflicts = findConflictSummaries(
          source,
          deviceId,
          affectedRange.start,
          affectedRange.end,
          request.entryId,
        );
      }
      if (before !== undefined && after !== null) {
        if (before.label !== after.label) {
          changes.push({ field: "label", before: before.label, after: after.label });
        }
        if (before.start !== after.start) {
          changes.push({ field: "start", before: before.start, after: after.start });
        }
        if (before.end !== after.end) {
          changes.push({ field: "end", before: before.end, after: after.end });
        }
        if ((before.projectId ?? null) !== (after.projectId ?? null)) {
          changes.push({
            field: "project",
            before: lookupProjectName(source, before.projectId),
            after: lookupProjectName(source, after.projectId),
          });
        }
        if ((before.categoryId ?? null) !== (after.categoryId ?? null)) {
          changes.push({
            field: "category",
            before: lookupCategoryName(source, before.categoryId),
            after: lookupCategoryName(source, after.categoryId),
          });
        }
        if (request.payload.note !== undefined && before.note !== after.note) {
          changes.push(buildNoteDiffRow(before.note, after.note));
        }
      }
      summary = `Update entry "${targetLabel}"${deviceId !== null ? ` on ${deviceId}` : ""}`;
      break;
    }
    case "split-entry": {
      const before = source.getEntryById(request.entryId);
      deviceId = before?.deviceId ?? null;
      targetId = request.entryId;
      targetLabel = before?.label ?? request.entryId;
      if (before !== undefined) {
        affectedRange = makeAffectedRange(before.start, before.end);
        const splitAtIso = new Date(Date.parse(request.payload.splitAt)).toISOString();
        changes.push(
          { field: "firstEnd", before: before.end, after: splitAtIso },
          { field: "secondStart", before: null, after: splitAtIso },
          { field: "secondEnd", before: null, after: before.end },
          {
            field: "secondLabel",
            before: null,
            after: request.payload.secondLabel ?? before.label,
          },
        );
        if (request.payload.secondNote !== undefined) {
          changes.push(buildNoteDiffRow("", request.payload.secondNote));
        } else if (before.note.length > 0) {
          changes.push({
            field: "secondNote",
            before: null,
            after: "Inherited from first entry (redacted)",
          });
        }
      }
      if (request.payload.secondNote !== undefined && request.payload.secondNote.length > 0) {
        proposedNote = request.payload.secondNote;
      }
      summary = `Split entry "${targetLabel}" into two entries`;
      break;
    }
    case "merge-entries": {
      const first = source.getEntryById(request.payload.firstEntryId);
      const second = source.getEntryById(request.payload.secondEntryId);
      const [earlier, later] =
        first !== undefined && second !== undefined && Date.parse(second.start) < Date.parse(first.start)
          ? [second, first]
          : [first, second];
      const merged = dryRunResult.entry;
      deviceId = request.payload.deviceId;
      targetId = earlier?.id ?? request.payload.firstEntryId;
      targetLabel = merged?.label ?? earlier?.label ?? request.payload.firstEntryId;
      if (merged !== null) {
        affectedRange = makeAffectedRange(merged.start, merged.end);
        changes.push(
          {
            field: "entries",
            before: `${earlier?.label ?? request.payload.firstEntryId} + ${later?.label ?? request.payload.secondEntryId}`,
            after: merged.label,
          },
          { field: "start", before: earlier?.start ?? null, after: merged.start },
          { field: "end", before: later?.end ?? null, after: merged.end },
        );
      }
      summary = `Merge entries into "${targetLabel}" on ${deviceId}`;
      break;
    }
    case "delete-entry": {
      const before = source.getEntryById(request.entryId);
      deviceId = before?.deviceId ?? null;
      targetId = request.entryId;
      targetLabel = before?.label ?? request.entryId;
      if (before !== undefined) {
        affectedRange = makeAffectedRange(before.start, before.end);
        changes.push(
          { field: "label", before: before.label, after: null },
          { field: "duration", before: formatDurationMs(affectedRange.durationMs), after: null },
        );
        if (before.hiddenSpanId !== null) {
          changes.push({
            field: "hiddenSpan",
            before: "Linked captured span hidden",
            after: "Remains hidden (use restore-span to show Observed)",
          });
        }
      }
      summary = `Delete entry "${targetLabel}"${deviceId !== null ? ` on ${deviceId}` : ""}`;
      break;
    }
    case "hide-span": {
      deviceId = request.payload.deviceId;
      affectedRange = makeAffectedRange(request.payload.start, request.payload.end);
      changes.push(
        { field: "start", before: affectedRange.start, after: "Hidden in Edited" },
        { field: "end", before: affectedRange.end, after: "Hidden in Edited" },
      );
      if (request.payload.sourceAnchors !== undefined && request.payload.sourceAnchors.length > 0) {
        changes.push({
          field: "sourceAnchors",
          before: null,
          after: `${String(request.payload.sourceAnchors.length)} anchor(s)`,
        });
      }
      summary = `Hide captured interval (${formatDurationMs(affectedRange.durationMs)}) in Edited on ${deviceId}`;
      break;
    }
    case "correct-span": {
      deviceId = request.payload.deviceId;
      targetLabel = request.payload.label;
      affectedRange = makeAffectedRange(request.payload.start, request.payload.end);
      proposedNote =
        request.payload.note !== undefined && request.payload.note.length > 0
          ? request.payload.note
          : null;
      conflictResolution = request.payload.conflictResolution ?? "reject";
      conflicts = findConflictSummaries(
        source,
        deviceId,
        affectedRange.start,
        affectedRange.end,
      );
      const anchorRange = makeAffectedRange(request.payload.anchorStart, request.payload.anchorEnd);
      const effectiveProjectId = dryRunResult.entry?.projectId ?? request.payload.projectId;
      const effectiveCategoryId = dryRunResult.entry?.categoryId ?? request.payload.categoryId;
      changes.push(
        { field: "reason", before: "Captured span", after: request.payload.reason },
        { field: "label", before: null, after: targetLabel },
        { field: "start", before: anchorRange.start, after: affectedRange.start },
        { field: "end", before: anchorRange.end, after: affectedRange.end },
        {
          field: "project",
          before: null,
          after: lookupProjectName(source, effectiveProjectId),
        },
        {
          field: "category",
          before: null,
          after: lookupCategoryName(source, effectiveCategoryId),
        },
      );
      if (request.payload.sourceAnchors !== undefined && request.payload.sourceAnchors.length > 0) {
        changes.push({
          field: "sourceAnchors",
          before: null,
          after: `${String(request.payload.sourceAnchors.length)} anchor(s)`,
        });
      }
      summary = `Correct captured span (${request.payload.reason}) as "${targetLabel}" on ${deviceId}`;
      break;
    }
    case "restore-span": {
      deviceId = request.payload.deviceId;
      targetId = request.payload.hiddenSpanId ?? request.payload.entryId ?? null;
      const explicitEntry =
        request.payload.entryId !== undefined
          ? source.getEntryById(request.payload.entryId)
          : undefined;
      const resolvedHiddenId =
        request.payload.hiddenSpanId ?? explicitEntry?.hiddenSpanId ?? undefined;
      const hidden =
        resolvedHiddenId !== undefined ? source.getHiddenSpanById(resolvedHiddenId) : undefined;
      const linkedEntry =
        explicitEntry ??
        (hidden?.linkedEntryId !== null && hidden?.linkedEntryId !== undefined
          ? source.getEntryById(hidden.linkedEntryId)
          : undefined);
      if (linkedEntry !== undefined) {
        targetLabel = linkedEntry.label;
        affectedRange = makeAffectedRange(linkedEntry.start, linkedEntry.end);
        changes.push({
          field: "entry",
          before: `${linkedEntry.label} (${formatDurationMs(affectedRange.durationMs)})`,
          after: "Removed correction entry",
        });
      }
      if (hidden !== undefined) {
        const hiddenRange = makeAffectedRange(hidden.start, hidden.end);
        affectedRange ??= hiddenRange;
        changes.push({
          field: "hiddenSpan",
          before: `${hidden.reason} (${formatDurationMs(hiddenRange.durationMs)})`,
          after: "Restored to Observed",
        });
      } else if (
        linkedEntry === undefined &&
        request.payload.entryId === undefined &&
        request.payload.hiddenSpanId !== undefined
      ) {
        const hiddenBlock = source.getWorkBlockById(request.payload.hiddenSpanId);
        if (hiddenBlock !== undefined && hiddenBlock.deviceId === deviceId && hiddenBlock.hidden) {
          targetLabel =
            hiddenBlock.label.trim().length > 0 ? hiddenBlock.label.trim() : "Work Block";
          affectedRange = makeAffectedRange(hiddenBlock.start, hiddenBlock.end);
          changes.push({
            field: "hidden",
            before: "true",
            after: "false",
          });
        }
      }
      summary =
        targetLabel !== null
          ? `Restore "${targetLabel}" to Observed on ${deviceId}`
          : `Restore hidden/corrected span on ${deviceId}`;
      break;
    }
    case "set-field-override": {
      deviceId = request.payload.deviceId;
      affectedRange = makeAffectedRange(request.payload.start, request.payload.end);
      if (request.payload.project !== undefined) {
        changes.push({
          field: "project",
          before: describePriorFieldOverride(
            source,
            deviceId,
            affectedRange.start,
            affectedRange.end,
            "project",
          ),
          after: formatOverrideAction(source, "project", request.payload.project),
        });
      }
      if (request.payload.category !== undefined) {
        changes.push({
          field: "category",
          before: describePriorFieldOverride(
            source,
            deviceId,
            affectedRange.start,
            affectedRange.end,
            "category",
          ),
          after: formatOverrideAction(source, "category", request.payload.category),
        });
      }
      if (request.payload.sourceAnchors !== undefined && request.payload.sourceAnchors.length > 0) {
        changes.push({
          field: "sourceAnchors",
          before: null,
          after: `${String(request.payload.sourceAnchors.length)} anchor(s)`,
        });
      }
      summary = `Set Edited field override (${formatDurationMs(affectedRange.durationMs)}) on ${deviceId}`;
      break;
    }
    case "delete-field-override": {
      const before = source.getFieldOverrideById(request.overrideId);
      deviceId = before?.deviceId ?? null;
      targetId = request.overrideId;
      if (before !== undefined) {
        affectedRange = makeAffectedRange(before.start, before.end);
        changes.push({
          field: "override",
          before: `${before.projectOverridden ? lookupProjectName(source, before.projectId) : "auto"} / ${before.categoryOverridden ? lookupCategoryName(source, before.categoryId) : "auto"}`,
          after: "Automatic assignment",
        });
      }
      summary = `Delete field override on ${deviceId ?? "device"}`;
      break;
    }
    case "create-project": {
      const created = dryRunResult.project;
      targetLabel = created?.name ?? request.payload.name;
      changes.push(
        { field: "name", before: null, after: targetLabel },
        { field: "color", before: null, after: request.payload.color },
      );
      summary = `Create project "${targetLabel}" (${request.payload.color})`;
      break;
    }
    case "update-project": {
      const before = source.getProjectById(request.projectId);
      const after = dryRunResult.project;
      targetId = request.projectId;
      targetLabel = after?.name ?? before?.name ?? request.projectId;
      appendCatalogUpdateChanges(changes, before, after);
      summary = `Update project "${targetLabel}"`;
      break;
    }
    case "create-category": {
      const created = dryRunResult.category;
      targetLabel = created?.name ?? request.payload.name;
      changes.push(
        { field: "name", before: null, after: targetLabel },
        { field: "color", before: null, after: request.payload.color },
      );
      summary = `Create global category "${targetLabel}" (${request.payload.color})`;
      break;
    }
    case "update-category": {
      const before = source.getCategoryById(request.categoryId);
      const after = dryRunResult.category;
      targetId = request.categoryId;
      targetLabel = after?.name ?? before?.name ?? request.categoryId;
      appendCatalogUpdateChanges(changes, before, after);
      summary = `Update global category "${targetLabel}"`;
      break;
    }
    case "replace-rules": {
      if (rulesDryRun === undefined) {
        throw new RangeError(
          "A read-only dry-run rules preview is required before proposing a ruleset revision.",
        );
      }
      const existingCount = source.listRules().length;
      const nextRules = dryRunResult.rules ?? [];
      const nextCount = nextRules.length;
      deviceId = rulesDryRun.deviceId;
      targetLabel = nextCount === 1 ? "1 assignment rule" : `${String(nextCount)} assignment rules`;
      affectedRange = {
        start: rulesDryRun.range.start,
        end: rulesDryRun.range.end,
        durationMs: rulesDryRun.range.durationMs,
      };
      const projectedExamples: McpRulesetPreviewExampleV1[] = rulesDryRun.examples.map((ex) => {
        const redactedExp = redactMcpSpanAssignmentExplanation(ex.after.explanation, true);
        return {
          start: ex.start,
          end: ex.end,
          durationMs: ex.durationMs,
          app: ex.app,
          ...(ex.site !== undefined ? { site: ex.site } : {}),
          before: ex.before,
          after: {
            projectId: ex.after.projectId,
            categoryId: ex.after.categoryId,
            projectSource: ex.after.projectSource,
            categorySource: ex.after.categorySource,
            projectRuleId: ex.after.projectRuleId,
            categoryRuleId: ex.after.categoryRuleId,
            explanation: {
              project: {
                ...redactedExp.project,
                matchedConditions: [...redactedExp.project.matchedConditions],
              },
              category: {
                ...redactedExp.category,
                matchedConditions: [...redactedExp.category.matchedConditions],
              },
            },
          },
          changedFields: [...ex.changedFields],
          blockedByManualOverride: { ...ex.blockedByManualOverride },
        };
      });
      const proposedRules: McpProposedRuleSummaryV1[] = nextRules.map((rule) => ({
        id: rule.id,
        name: rule.name,
        enabled: rule.enabled,
        priority: rule.priority,
        matchMode: rule.matchMode,
        conditions: rule.conditions.map((cond) => ({
          field: cond.field,
          operator: cond.operator,
          value: cond.value,
          valueRedacted: false,
          ...(cond.caseSensitive !== undefined ? { caseSensitive: cond.caseSensitive } : {}),
        })),
        projectId: rule.projectId,
        projectName: rule.projectId !== null ? lookupProjectName(source, rule.projectId) : null,
        categoryId: rule.categoryId,
        categoryName: rule.categoryId !== null ? lookupCategoryName(source, rule.categoryId) : null,
      }));
      rulesPreview = {
        reportingTimeZone: rulesDryRun.reportingTimeZone,
        deviceId: rulesDryRun.deviceId,
        range: rulesDryRun.range,
        sampleEvidenceHash: rulesDryRun.sampleEvidenceHash,
        scopeWarning: RULES_APPLY_SCOPE_WARNING,
        summary: {
          ...rulesDryRun.summary,
          ruleMatchCounts: [...rulesDryRun.summary.ruleMatchCounts],
        },
        examples: projectedExamples,
        proposedRules,
      };
      const ruleWord = nextCount === 1 ? "rule" : "rules";
      const existingWord = existingCount === 1 ? "rule" : "rules";
      const changedWord = rulesDryRun.summary.changedSpanCount === 1 ? "span" : "spans";
      const overrideWord =
        rulesDryRun.summary.manualOverrideConflictCount === 1 ? "override" : "overrides";
      changes.push(
        {
          field: "rulesCount",
          before: `${String(existingCount)} ${existingWord}`,
          after: `${String(nextCount)} ${ruleWord}`,
        },
        {
          field: "matchedSpans",
          before: null,
          after: `${String(rulesDryRun.summary.matchedSpanCount)} of ${String(rulesDryRun.summary.totalActiveSpans)} sampled`,
        },
        {
          field: "changedSpans",
          before: null,
          after: `${String(rulesDryRun.summary.changedSpanCount)} (${String(rulesDryRun.summary.changedProjectCount)} project · ${String(rulesDryRun.summary.changedCategoryCount)} category)`,
        },
        {
          field: "manualOverrideConflicts",
          before: null,
          after: `${String(rulesDryRun.summary.manualOverrideConflictCount)} (manual overrides preserved)`,
        },
      );
      summary = `Replace assignment ruleset (${String(nextCount)} ${ruleWord}): ${String(rulesDryRun.summary.changedSpanCount)} changed ${changedWord}, ${String(rulesDryRun.summary.manualOverrideConflictCount)} manual ${overrideWord} preserved on ${deviceId}`;
      break;
    }
  }

  return {
    summary: clampPreviewSummary(summary),
    deviceId,
    targetId,
    targetLabel,
    affectedRange,
    changes,
    proposedNote,
    noteRedacted: false,
    conflicts: [...conflicts],
    conflictResolution,
    rawActivityWatchImmutable: true,
    ...(rulesPreview !== undefined ? { rulesPreview } : {}),
  };
}

export function executeCreateAgentProposal(
  mutationBackend: MutationBackend,
  proposalBackend: ProposalBackend,
  command: CreateAgentProposalCommand,
  nowDate: Date,
): AgentProposalRecordV1 {
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();

  // Sweep overdue pending proposals first so they never occupy queue capacity or block fresh retries
  proposalBackend.expireOverdueProposals(nowIso);

  const currentRevision = mutationBackend.getCurrentRevision();
  const topExpectedRevision = command.request.expectedRevision;
  const payloadExpectedRevision = command.request.payload.expectedRevision;
  if (
    topExpectedRevision !== undefined &&
    payloadExpectedRevision !== undefined &&
    topExpectedRevision !== payloadExpectedRevision
  ) {
    throw new RangeError(
      "Conflicting expectedRevision values between top-level request and payload.",
    );
  }
  const requestedExpectedRevision = topExpectedRevision ?? payloadExpectedRevision;
  if (
    requestedExpectedRevision !== undefined &&
    requestedExpectedRevision !== currentRevision
  ) {
    throw new StorageRevisionConflictError(requestedExpectedRevision, currentRevision);
  }

  assertBoundedProposalInterval(mutationBackend, command.request);

  const idempotencyKey = command.request.idempotencyKey ?? null;
  if (idempotencyKey !== null) {
    const existingByKey = proposalBackend.findProposalByIdempotencyKey(
      command.tokenId,
      idempotencyKey,
    );
    if (existingByKey !== undefined) {
      throw new StorageDuplicateProposalError(
        `Idempotency key "${idempotencyKey}" has already been used for proposal "${existingByKey.id}".`,
      );
    }
  }

  const domain = getProposalDomainForOperation(command.request.operation);
  const {
    rationale: _ignoredRationale,
    idempotencyKey: _ignoredIdempotencyKey,
    expectedRevision: _ignoredExpectedRevision,
    payload: rawPayload,
    ...semanticRequestRest
  } = command.request;
  const semanticPayload = canonicalizeSemanticPayload(
    command.request.operation,
    rawPayload as Record<string, unknown>,
  );
  const canonicalCommandHash = sha256Hex(
    stableJsonStringify({
      tokenId: command.tokenId,
      domain,
      operation: command.request.operation,
      baseRevision: currentRevision,
      sampleEvidenceHash: command.rulesDryRun?.sampleEvidenceHash ?? null,
      request: {
        ...semanticRequestRest,
        payload: semanticPayload,
      },
    }),
  );

  const existingDuplicate = proposalBackend.findActivePendingByCanonicalHash(
    canonicalCommandHash,
    nowIso,
  );
  if (existingDuplicate !== undefined) {
    throw new StorageDuplicateProposalError(
      `An identical pending proposal ("${existingDuplicate.id}") already exists at revision ${String(currentRevision)}.`,
    );
  }

  if (proposalBackend.countActivePending(nowIso, command.tokenId) >= MCP_MAX_PENDING_PROPOSALS_PER_TOKEN) {
    throw new StorageProposalQueueFullError(MCP_MAX_PENDING_PROPOSALS_PER_TOKEN);
  }
  if (proposalBackend.countActivePending(nowIso) >= MCP_MAX_PENDING_PROPOSALS) {
    throw new StorageProposalQueueFullError(MCP_MAX_PENDING_PROPOSALS);
  }

  if (
    command.request.operation === "replace-rules" &&
    command.rulesDryRun !== undefined &&
    command.rulesDryRun.baseRevision !== currentRevision
  ) {
    throw new StorageRevisionConflictError(command.rulesDryRun.baseRevision, currentRevision);
  }

  // Dry-run against a cloned in-memory view of the current repository state (zero persistent writes!)
  const dryRunBackend = createDryRunMutationBackend(mutationBackend);
  const dryRunResult = executeProposalCommand(
    dryRunBackend,
    command.request,
    currentRevision,
    nowIso,
  );
  const preview = buildProposalPreview(
    mutationBackend,
    command.request,
    dryRunResult,
    command.rulesDryRun,
  );
  if (preview.conflicts.length > MCP_MAX_PREVIEW_CONFLICTS) {
    throw new RangeError(
      `Proposed edit overlaps ${String(preview.conflicts.length)} saved entries, exceeding the ${String(MCP_MAX_PREVIEW_CONFLICTS)}-conflict preview limit. Narrow the interval before proposing.`,
    );
  }
  const validatedPreview = agentProposalPreviewV1Schema.parse(preview);

  // Enforce a strict byte limit on stored proposal JSON BEFORE persisting so oversized
  // payloads can never commit ghost proposals or breach the 256 KiB MCP response cap.
  const serializedProposalBytes =
    Buffer.byteLength(JSON.stringify(command.request), "utf8") +
    Buffer.byteLength(JSON.stringify(validatedPreview), "utf8");
  if (serializedProposalBytes > MCP_MAX_PROPOSAL_STORED_BYTES) {
    throw new StorageProposalTooLargeError(MCP_MAX_PROPOSAL_STORED_BYTES);
  }

  const ttlMs = command.ttlMs ?? MCP_DEFAULT_PROPOSAL_TTL_MS;
  const expiresAt = new Date(nowMs + ttlMs).toISOString();
  const proposalId = `prop-${randomUUID()}`;
  const previewHash = sha256Hex(
    stableJsonStringify({
      id: proposalId,
      tokenId: command.tokenId,
      domain,
      operation: command.request.operation,
      baseRevision: currentRevision,
      command: command.request,
      preview: validatedPreview,
      expiresAt,
    }),
  );

  const stored: StoredAgentProposalRecord = {
    id: proposalId,
    idempotencyKey,
    tokenId: command.tokenId,
    tokenLabel: command.tokenLabel,
    domain,
    operation: command.request.operation,
    deviceId: validatedPreview.deviceId,
    baseRevision: currentRevision,
    previewHash,
    rationale: command.request.rationale ?? null,
    preview: validatedPreview,
    status: "pending",
    createdAt: nowIso,
    expiresAt,
    resolvedAt: null,
    appliedRevision: null,
    rejectionReason: null,
    canonicalCommandHash,
    command: command.request,
    resolvedBySessionIdHash: null,
  };

  const publicRecord = toPublicProposalRecord(stored, nowMs);
  // MCP Streamable HTTP serializes tool output as both JSON-escaped content[0].text
  // and structuredContent; reject before persisting if the full response would exceed 256 KiB.
  const MCP_DUAL_RESPONSE_ENVELOPE_HEADROOM_BYTES = 8_192;
  const serializedPublicProposal = JSON.stringify(publicRecord);
  const estimatedMcpDualResponseBytes =
    Buffer.byteLength(serializedPublicProposal, "utf8") +
    Buffer.byteLength(JSON.stringify(serializedPublicProposal), "utf8") +
    MCP_DUAL_RESPONSE_ENVELOPE_HEADROOM_BYTES;
  if (estimatedMcpDualResponseBytes > MCP_MAX_RESPONSE_BYTES) {
    throw new StorageProposalTooLargeError(MCP_MAX_RESPONSE_BYTES);
  }

  proposalBackend.insertProposal(stored);
  proposalBackend.pruneOldResolvedProposals(MCP_MAX_RETAINED_RESOLVED_PROPOSALS);
  return publicRecord;
}

export type ApprovalTransactionOutcome =
  | { readonly ok: true; readonly result: ApproveAgentProposalResult }
  | { readonly ok: false; readonly expired: true };

type PendingProposalLookup =
  | { readonly ok: true; readonly stored: StoredAgentProposalRecord }
  | { readonly ok: false; readonly expired: true };

function loadActivePendingOrExpire(
  proposalBackend: ProposalBackend,
  proposalId: string,
  nowMs: number,
  nowIso: string,
  requiredTokenId?: string,
): PendingProposalLookup {
  const stored = proposalBackend.getProposalById(proposalId);
  if (
    stored === undefined ||
    (requiredTokenId !== undefined && stored.tokenId !== requiredTokenId)
  ) {
    throw new StorageNotFoundError(`Agent proposal "${proposalId}" was not found.`);
  }
  if (stored.status === "expired") {
    throw new StorageProposalExpiredError();
  }
  if (stored.status !== "pending") {
    throw new StorageProposalAlreadyResolvedError(stored.status);
  }
  if (Date.parse(stored.expiresAt) <= nowMs) {
    proposalBackend.updateProposalResolution(proposalId, {
      status: "expired",
      resolvedAt: nowIso,
      resolvedBySessionIdHash: null,
      appliedRevision: null,
      rejectionReason: null,
    });
    return { ok: false, expired: true };
  }
  return { ok: true, stored };
}

export function executeApproveAgentProposal(
  mutationBackend: MutationBackend,
  proposalBackend: ProposalBackend,
  proposalId: string,
  command: ApproveAgentProposalCommand,
  nowDate: Date,
): ApprovalTransactionOutcome {
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();

  const lookup = loadActivePendingOrExpire(proposalBackend, proposalId, nowMs, nowIso);
  if (!lookup.ok) {
    return lookup;
  }
  const { stored } = lookup;

  if (!constantTimeHexEqual(command.previewHash, stored.previewHash)) {
    throw new StorageRevisionConflictError(command.expectedRevision, stored.baseRevision);
  }

  const currentRevision = mutationBackend.getCurrentRevision();
  if (
    command.expectedRevision !== stored.baseRevision ||
    currentRevision !== stored.baseRevision
  ) {
    throw new StorageRevisionConflictError(command.expectedRevision, currentRevision);
  }

  const actorBackend = withApprovedActorContext(mutationBackend, {
    tokenId: stored.tokenId,
    tokenLabel: stored.tokenLabel,
    proposalId: stored.id,
    approvedAt: nowIso,
  });

  const mutation = executeProposalCommand(actorBackend, stored.command, stored.baseRevision, nowIso);
  const sessionIdHash = sha256Hex(command.uiSessionId);

  proposalBackend.updateProposalResolution(proposalId, {
    status: "approved",
    resolvedAt: nowIso,
    resolvedBySessionIdHash: sessionIdHash,
    appliedRevision: mutation.revision,
    rejectionReason: null,
  });

  const updated = proposalBackend.getProposalById(proposalId);
  return {
    ok: true,
    result: {
      proposal: toPublicProposalRecord(
        updated ?? {
          ...stored,
          status: "approved",
          resolvedAt: nowIso,
          appliedRevision: mutation.revision,
          resolvedBySessionIdHash: sessionIdHash,
        },
        nowMs,
      ),
      mutation,
    },
  };
}

export type ResolutionTransactionOutcome =
  | { readonly ok: true; readonly proposal: AgentProposalRecordV1 }
  | { readonly ok: false; readonly expired: true };

export function executeRejectAgentProposal(
  proposalBackend: ProposalBackend,
  proposalId: string,
  command: RejectAgentProposalCommand,
  nowDate: Date,
): ResolutionTransactionOutcome {
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();

  const lookup = loadActivePendingOrExpire(proposalBackend, proposalId, nowMs, nowIso);
  if (!lookup.ok) {
    return lookup;
  }
  const { stored } = lookup;

  const sessionIdHash = sha256Hex(command.uiSessionId);
  const reason = command.reason?.trim() ?? null;
  proposalBackend.updateProposalResolution(proposalId, {
    status: "rejected",
    resolvedAt: nowIso,
    resolvedBySessionIdHash: sessionIdHash,
    appliedRevision: null,
    rejectionReason: reason,
  });

  const updated = proposalBackend.getProposalById(proposalId);
  return {
    ok: true,
    proposal: toPublicProposalRecord(
      updated ?? {
        ...stored,
        status: "rejected",
        resolvedAt: nowIso,
        rejectionReason: reason,
        resolvedBySessionIdHash: sessionIdHash,
      },
      nowMs,
    ),
  };
}

export function executeCancelAgentProposal(
  proposalBackend: ProposalBackend,
  proposalId: string,
  command: CancelAgentProposalCommand,
  nowDate: Date,
): ResolutionTransactionOutcome {
  const nowMs = nowDate.getTime();
  const nowIso = nowDate.toISOString();

  const lookup = loadActivePendingOrExpire(
    proposalBackend,
    proposalId,
    nowMs,
    nowIso,
    command.tokenId,
  );
  if (!lookup.ok) {
    return lookup;
  }
  const { stored } = lookup;

  proposalBackend.updateProposalResolution(proposalId, {
    status: "cancelled",
    resolvedAt: nowIso,
    resolvedBySessionIdHash: null,
    appliedRevision: null,
    rejectionReason: "Cancelled by proposing MCP agent.",
  });

  const updated = proposalBackend.getProposalById(proposalId);
  return {
    ok: true,
    proposal: toPublicProposalRecord(
      updated ?? {
        ...stored,
        status: "cancelled",
        resolvedAt: nowIso,
        rejectionReason: "Cancelled by proposing MCP agent.",
      },
      nowMs,
    ),
  };
}

export function createAgentProposalRepositoryMethods(
  backend: MutationBackend,
  proposalBackend: ProposalBackend,
  runTransaction: <T>(fn: () => T) => T,
  now: () => Date,
) {
  return {
    createAgentProposal: (command: CreateAgentProposalCommand): AgentProposalRecordV1 =>
      runTransaction(() => executeCreateAgentProposal(backend, proposalBackend, command, now())),
    listAgentProposals(opts?: ListAgentProposalsOptions): AgentProposalsListState {
      const nowDate = now();
      const nowMs = nowDate.getTime();
      const nowIso = nowDate.toISOString();
      const limit = Math.max(0, Math.floor(opts?.limit ?? MCP_DEFAULT_PROPOSAL_LIST_LIMIT));
      const offset = Math.max(0, Math.floor(opts?.offset ?? 0));
      const pendingCount = proposalBackend.countActivePending(nowIso, opts?.tokenId);
      const totalCount = proposalBackend.countProposals({
        ...(opts?.tokenId !== undefined ? { tokenId: opts.tokenId } : {}),
        ...(opts?.status !== undefined ? { status: opts.status } : {}),
        nowIso,
      });
      const proposals = proposalBackend
        .listProposals({
          ...(opts?.tokenId !== undefined ? { tokenId: opts.tokenId } : {}),
          ...(opts?.status !== undefined ? { status: opts.status } : {}),
          nowIso,
          limit,
          offset,
        })
        .map((item) => toPublicProposalRecord(item, nowMs));
      return {
        currentRevision: backend.getCurrentRevision(),
        canUndo: backend.hasUndoableRevision(),
        pendingCount,
        totalCount,
        proposals,
      };
    },
    getAgentProposal(proposalId: string): AgentProposalRecordV1 | null {
      const found = proposalBackend.getProposalById(proposalId);
      return found !== undefined ? toPublicProposalRecord(found, now().getTime()) : null;
    },
    getAgentProposalSampleBinding(proposalId: string): AgentProposalSampleBinding | null {
      const found = proposalBackend.getProposalById(proposalId);
      if (
        found === undefined ||
        found.command.operation !== "replace-rules" ||
        found.preview.rulesPreview === undefined
      ) {
        return null;
      }
      return {
        query: found.command.payload.query,
        sampleEvidenceHash: found.preview.rulesPreview.sampleEvidenceHash,
      };
    },
    approveAgentProposal(
      proposalId: string,
      command: ApproveAgentProposalCommand,
    ): ApproveAgentProposalResult {
      const outcome = runTransaction(() =>
        executeApproveAgentProposal(backend, proposalBackend, proposalId, command, now()),
      );
      if (!outcome.ok) {
        throw new StorageProposalExpiredError();
      }
      return outcome.result;
    },
    rejectAgentProposal(
      proposalId: string,
      command: RejectAgentProposalCommand,
    ): AgentProposalRecordV1 {
      const outcome = runTransaction(() =>
        executeRejectAgentProposal(proposalBackend, proposalId, command, now()),
      );
      if (!outcome.ok) {
        throw new StorageProposalExpiredError();
      }
      return outcome.proposal;
    },
    cancelAgentProposal(
      proposalId: string,
      command: CancelAgentProposalCommand,
    ): AgentProposalRecordV1 {
      const outcome = runTransaction(() =>
        executeCancelAgentProposal(proposalBackend, proposalId, command, now()),
      );
      if (!outcome.ok) {
        throw new StorageProposalExpiredError();
      }
      return outcome.proposal;
    },
  };
}
