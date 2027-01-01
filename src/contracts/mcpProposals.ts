import { z } from "zod";
import {
  conflictResolutionStrategyV1Schema,
  correctCapturedSpanRequestV1Schema,
  createManualEntryRequestV1Schema,
  createWorkBlockRequestV1Schema, updateWorkBlockRequestV1Schema, splitWorkBlockRequestV1Schema,
  mergeWorkBlocksRequestV1Schema, deleteWorkBlockRequestV1Schema,
  deleteManualEntryRequestV1Schema,
  editMutationResponseV1Schema,
  entryConflictSummaryV1Schema,
  hideCapturedSpanRequestV1Schema,
  mergeEntriesRequestV1Schema,
  restoreCorrectionRequestV1Schema,
  splitEntryRequestV1Schema,
  updateManualEntryRequestV1Schema,
} from "./edits.ts";
import {
  MCP_MAX_CATALOG_LIMIT,
  MCP_MAX_OFFSET,
  mcpAssignmentRuleConditionV1Schema,
  mcpPrivacyNoticeV1Schema,
  mcpResultBoundsV1Schema,
  mcpSpanAssignmentExplanationV1Schema,
  validateExclusiveDateOrHalfOpenRange,
} from "./mcp.ts";
import {
  createCategoryRequestV1Schema,
  createProjectRequestV1Schema,
  deleteSpanFieldOverrideRequestV1Schema,
  fieldOverrideActionV1Schema,
  organizationColorV1Schema,
  setSpanFieldOverrideRequestV1Schema,
  updateCategoryRequestV1Schema,
  updateProjectRequestV1Schema,
} from "./organization.ts";
import {
  assignmentRuleDraftInputV1Schema,
  assignmentRuleMatchModeV1Schema,
  rulesetPreviewFieldStateV1Schema,
  rulesetPreviewSummaryV1Schema,
} from "./rules.ts";
import {
  isoCalendarDateV1Schema,
  timelineQueryV1Schema,
  timelineRangeV1Schema,
} from "./timeline.ts";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const MCP_PROPOSALS_ENDPOINT_PATH = "/api/v1/mcp/proposals" as const;
export const EDIT_PROPOSALS_ENDPOINT_PATH = "/api/v1/edits/proposals" as const;

export const MCP_DEFAULT_PROPOSAL_TTL_MS = 10 * 60 * 1000;
export const MCP_MIN_PROPOSAL_TTL_MS = 10 * 1000;
export const MCP_MAX_PROPOSAL_TTL_MS = 60 * 60 * 1000;
export const MCP_MAX_PENDING_PROPOSALS = 25 as const;
export const MCP_MAX_PENDING_PROPOSALS_PER_TOKEN = 15 as const;
export const MCP_MAX_PREVIEW_CONFLICTS = 64 as const;
export const MCP_MAX_RETAINED_RESOLVED_PROPOSALS = 500 as const;
export const MCP_MAX_PROPOSAL_STORED_BYTES = 163_840 as const;
export const MCP_DEFAULT_PROPOSAL_LIST_LIMIT = 50 as const;

export const MCP_PROPOSAL_UI_APPROVAL_NOTICE =
  "Proposal queued for human review and approval in the Daysplice UI. MCP tokens cannot approve or apply changes; raw ActivityWatch evidence remains immutable." as const;

const SAFE_PROPOSAL_RESOURCE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_IDEMPOTENCY_KEY_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

export const agentProposalDomainV1Schema = z.enum(["entries", "organization", "rules"]);

export const agentProposalStatusV1Schema = z.enum([
  "pending",
  "approved",
  "rejected",
  "cancelled",
  "expired",
]);

export const agentEntryProposalOperationV1Schema = z.enum([
  "create-entry",
  "update-entry",
  "split-entry",
  "merge-entries",
  "delete-entry",
  "hide-span",
  "correct-span",
  "restore-span",
  "set-field-override",
  "delete-field-override",
]);

export const agentProjectProposalOperationV1Schema = z.enum([
  "create-project",
  "update-project",
]);

export const agentCategoryProposalOperationV1Schema = z.enum([
  "create-category",
  "update-category",
]);

const workBlockOperation = z.enum(["create-work-block", "update-work-block", "split-work-block", "merge-work-blocks", "delete-work-block"]);
export const agentProposalOperationV1Schema = z.enum([
  ...workBlockOperation.options,
  "create-entry",
  "update-entry",
  "split-entry",
  "merge-entries",
  "delete-entry",
  "hide-span",
  "correct-span",
  "restore-span",
  "set-field-override",
  "delete-field-override",
  "create-project",
  "update-project",
  "create-category",
  "update-category",
  "replace-rules",
]);

const proposalMetadataFields = {
  rationale: z.string().trim().min(1).max(300).optional(),
  idempotencyKey: z.string().regex(SAFE_IDEMPOTENCY_KEY_RE).optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
} as const;

// Canonical Fastify POST /api/v1/mcp/proposals command envelope
const blockId = z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE);
const workBlockVariants = [
  z.strictObject({ operation: z.literal("create-work-block"), payload: createWorkBlockRequestV1Schema, ...proposalMetadataFields }),
  z.strictObject({ operation: z.literal("update-work-block"), blockId, payload: updateWorkBlockRequestV1Schema, ...proposalMetadataFields }),
  z.strictObject({ operation: z.literal("split-work-block"), blockId, payload: splitWorkBlockRequestV1Schema, ...proposalMetadataFields }),
  z.strictObject({ operation: z.literal("merge-work-blocks"), payload: mergeWorkBlocksRequestV1Schema, ...proposalMetadataFields }),
  z.strictObject({ operation: z.literal("delete-work-block"), blockId, payload: deleteWorkBlockRequestV1Schema, ...proposalMetadataFields }),
] as const;
export const mcpWorkBlockInput = z.strictObject({ operation: workBlockOperation, blockId: blockId.optional(), ...proposalMetadataFields,
  deviceId: z.string().min(1).max(256).optional(), firstBlockId: blockId.optional(), secondBlockId: blockId.optional(),
  start: z.iso.datetime({ offset: true }).optional(), end: z.iso.datetime({ offset: true }).optional(), splitAt: z.iso.datetime({ offset: true }).optional(),
  label: z.string().max(200).optional(), secondLabel: z.string().max(200).optional(), note: z.string().max(4000).optional(), secondNote: z.string().max(4000).optional(),
  projectMode: createWorkBlockRequestV1Schema.shape.projectMode.unwrap().optional(), projectId: blockId.nullable().optional(),
  categoryMode: createWorkBlockRequestV1Schema.shape.categoryMode.unwrap().optional(), categoryId: blockId.nullable().optional(),
});
export const createAgentProposalRequestV1Schema = z.discriminatedUnion("operation", [
  ...workBlockVariants,
  z.strictObject({
    operation: z.literal("create-entry"),
    payload: createManualEntryRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("update-entry"),
    entryId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE),
    payload: updateManualEntryRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("split-entry"),
    entryId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE),
    payload: splitEntryRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("merge-entries"),
    payload: mergeEntriesRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("delete-entry"),
    entryId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE),
    payload: deleteManualEntryRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("hide-span"),
    payload: hideCapturedSpanRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("correct-span"),
    payload: correctCapturedSpanRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("restore-span"),
    payload: restoreCorrectionRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("set-field-override"),
    payload: setSpanFieldOverrideRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("delete-field-override"),
    overrideId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE),
    payload: deleteSpanFieldOverrideRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("create-project"),
    payload: createProjectRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("update-project"),
    projectId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE),
    payload: updateProjectRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("create-category"),
    payload: createCategoryRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("update-category"),
    categoryId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE),
    payload: updateCategoryRequestV1Schema,
    ...proposalMetadataFields,
  }),
  z.strictObject({
    operation: z.literal("replace-rules"),
    payload: z.strictObject({
      query: timelineQueryV1Schema,
      rules: z.array(assignmentRuleDraftInputV1Schema).max(200),
      maxExamples: z.number().int().min(1).max(50).optional(),
      expectedRevision: z.number().int().nonnegative().optional(),
    }),
    ...proposalMetadataFields,
  }),
]);

// Flat MCP tool input schemas (broad client JSON-Schema compatibility, strict additionalProperties: false)
export const mcpProposeEntryEditToolInputV1Schema = z.strictObject({
  operation: agentEntryProposalOperationV1Schema,
  deviceId: z.string().min(1).max(256).optional(),
  entryId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE).optional(),
  overrideId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE).optional(),
  hiddenSpanId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE).optional(),
  firstEntryId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE).optional(),
  secondEntryId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE).optional(),
  label: z.string().trim().min(1).max(200).optional(),
  note: z.string().max(4000).optional(),
  start: z.iso.datetime({ offset: true }).optional(),
  end: z.iso.datetime({ offset: true }).optional(),
  anchorStart: z.iso.datetime({ offset: true }).optional(),
  anchorEnd: z.iso.datetime({ offset: true }).optional(),
  reason: z.enum(["moved", "resized"]).optional(),
  splitAt: z.iso.datetime({ offset: true }).optional(),
  secondLabel: z.string().trim().min(1).max(200).optional(),
  secondNote: z.string().max(4000).optional(),
  projectId: z.string().min(1).max(128).nullable().optional(),
  categoryId: z.string().min(1).max(128).nullable().optional(),
  project: fieldOverrideActionV1Schema.optional(),
  category: fieldOverrideActionV1Schema.optional(),
  conflictResolution: conflictResolutionStrategyV1Schema.optional(),
  ...proposalMetadataFields,
});

export const mcpProposeProjectEditToolInputV1Schema = z.strictObject({
  operation: agentProjectProposalOperationV1Schema,
  projectId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  color: organizationColorV1Schema.optional(),
  archived: z.boolean().optional(),
  ...proposalMetadataFields,
});

export const mcpProposeCategoryEditToolInputV1Schema = z.strictObject({
  operation: agentCategoryProposalOperationV1Schema,
  categoryId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  color: organizationColorV1Schema.optional(),
  archived: z.boolean().optional(),
  ...proposalMetadataFields,
});

export const mcpProposeRuleRevisionToolInputV1Schema = z
  .strictObject({
    deviceId: z.string().min(1).max(256),
    date: isoCalendarDateV1Schema.optional(),
    start: z.iso.datetime({ offset: true }).optional(),
    end: z.iso.datetime({ offset: true }).optional(),
    rules: z.array(assignmentRuleDraftInputV1Schema).max(200),
    maxExamples: z.number().int().min(1).max(50).optional(),
    ...proposalMetadataFields,
  })
  .superRefine((input, ctx) => {
    validateExclusiveDateOrHalfOpenRange(input, ctx);
  });

export const mcpListProposalsToolInputV1Schema = z.strictObject({
  status: agentProposalStatusV1Schema.optional(),
  limit: z.number().int().min(1).max(MCP_MAX_CATALOG_LIMIT).optional(),
  offset: z.number().int().min(0).max(MCP_MAX_OFFSET).optional(),
});

export const mcpCancelProposalToolInputV1Schema = z.strictObject({
  proposalId: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE),
});

export const agentProposalPreviewFieldV1Schema = z.strictObject({
  field: z.string().min(1).max(64),
  before: z.string().max(512).nullable(),
  after: z.string().max(512).nullable(),
});

export const agentProposalAffectedRangeV1Schema = z
  .strictObject({
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
  })
  .superRefine((range, ctx) => {
    validateHalfOpenPair(range.start, range.end, ctx, range.durationMs);
  });

export const mcpRulesetPreviewExampleV1Schema = z
  .strictObject({
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    app: z.string().min(1),
    site: z.string().min(1).max(260).optional(),
    before: rulesetPreviewFieldStateV1Schema,
    after: rulesetPreviewFieldStateV1Schema.extend({
      explanation: mcpSpanAssignmentExplanationV1Schema,
    }),
    changedFields: z.array(z.enum(["project", "category"])),
    blockedByManualOverride: z.strictObject({
      project: z.boolean(),
      category: z.boolean(),
    }),
  })
  .superRefine((example, ctx) => {
    validateHalfOpenPair(example.start, example.end, ctx, example.durationMs);
  });

export const mcpProposedRuleSummaryV1Schema = z.strictObject({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  enabled: z.boolean(),
  priority: z.number().int().nonnegative(),
  matchMode: assignmentRuleMatchModeV1Schema,
  conditions: z.array(mcpAssignmentRuleConditionV1Schema).min(1).max(10),
  projectId: z.string().min(1).max(128).nullable(),
  projectName: z.string().min(1).max(120).nullable(),
  categoryId: z.string().min(1).max(128).nullable(),
  categoryName: z.string().min(1).max(120).nullable(),
});

export const agentRulesProposalPreviewV1Schema = z.strictObject({
  reportingTimeZone: z.string().min(1),
  deviceId: z.string().min(1).max(256),
  range: timelineRangeV1Schema,
  sampleEvidenceHash: z.string().regex(SHA256_HEX_RE),
  scopeWarning: z.string().min(1).max(512),
  summary: rulesetPreviewSummaryV1Schema,
  examples: z.array(mcpRulesetPreviewExampleV1Schema).max(50),
  proposedRules: z.array(mcpProposedRuleSummaryV1Schema).max(200),
});

export const agentProposalPreviewV1Schema = z
  .strictObject({
    summary: z.string().min(1).max(300),
    deviceId: z.string().min(1).max(256).nullable(),
    targetId: z.string().min(1).max(128).nullable(),
    targetLabel: z.string().min(1).max(200).nullable(),
    affectedRange: agentProposalAffectedRangeV1Schema.nullable(),
    changes: z.array(agentProposalPreviewFieldV1Schema).max(24),
    proposedNote: z.string().max(4000).nullable(),
    noteRedacted: z.boolean(),
    conflicts: z.array(entryConflictSummaryV1Schema).max(64),
    conflictResolution: conflictResolutionStrategyV1Schema.nullable(),
    rawActivityWatchImmutable: z.literal(true),
    rulesPreview: agentRulesProposalPreviewV1Schema.optional(),
  })
  .superRefine((preview, ctx) => {
    if (preview.noteRedacted && preview.proposedNote !== null) {
      ctx.addIssue({
        code: "custom",
        path: ["proposedNote"],
        message: "proposedNote must be null when noteRedacted is true.",
      });
    }
  });

export const agentProposalRecordV1Schema = z.strictObject({
  id: z.string().regex(SAFE_PROPOSAL_RESOURCE_ID_RE),
  idempotencyKey: z.string().regex(SAFE_IDEMPOTENCY_KEY_RE).nullable(),
  tokenId: z.string().min(1).max(64),
  tokenLabel: z.string().min(1).max(120),
  domain: agentProposalDomainV1Schema,
  operation: agentProposalOperationV1Schema,
  deviceId: z.string().min(1).max(256).nullable(),
  baseRevision: z.number().int().nonnegative(),
  previewHash: z.string().regex(SHA256_HEX_RE),
  rationale: z.string().max(300).nullable(),
  preview: agentProposalPreviewV1Schema,
  status: agentProposalStatusV1Schema,
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
  resolvedAt: z.iso.datetime().nullable(),
  appliedRevision: z.number().int().positive().nullable(),
  rejectionReason: z.string().max(300).nullable(),
});

// UI-authenticated approval/rejection payloads & responses
export const approveAgentProposalRequestV1Schema = z.strictObject({
  previewHash: z.string().regex(SHA256_HEX_RE),
  expectedRevision: z.number().int().nonnegative(),
});

export const rejectAgentProposalRequestV1Schema = z.strictObject({
  reason: z.string().trim().min(1).max(300).optional(),
});

export const uiAgentProposalsResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  currentRevision: z.number().int().nonnegative(),
  canUndo: z.boolean(),
  pendingCount: z.number().int().nonnegative(),
  proposals: z.array(agentProposalRecordV1Schema).max(MCP_MAX_CATALOG_LIMIT),
});

export const approveAgentProposalResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  proposal: agentProposalRecordV1Schema,
  mutation: editMutationResponseV1Schema,
});

export const rejectAgentProposalResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  proposal: agentProposalRecordV1Schema,
});

// MCP-authenticated proposal tool responses
export const mcpProposalResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  proposal: agentProposalRecordV1Schema,
  approvalNotice: z.string().min(1),
  privacyNotice: mcpPrivacyNoticeV1Schema,
});

export const mcpProposalsListResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  currentRevision: z.number().int().nonnegative(),
  proposals: z.array(agentProposalRecordV1Schema).max(MCP_MAX_CATALOG_LIMIT),
  resultBounds: mcpResultBoundsV1Schema,
  privacyNotice: mcpPrivacyNoticeV1Schema,
});

export type AgentProposalDomainV1 = z.infer<typeof agentProposalDomainV1Schema>;
export type AgentProposalStatusV1 = z.infer<typeof agentProposalStatusV1Schema>;
export type AgentEntryProposalOperationV1 = z.infer<typeof agentEntryProposalOperationV1Schema>;
export type AgentProjectProposalOperationV1 = z.infer<typeof agentProjectProposalOperationV1Schema>;
export type AgentCategoryProposalOperationV1 = z.infer<
  typeof agentCategoryProposalOperationV1Schema
>;
export type AgentProposalOperationV1 = z.infer<typeof agentProposalOperationV1Schema>;
export type CreateAgentProposalRequestV1 = z.infer<typeof createAgentProposalRequestV1Schema>;
export type McpProposeEntryEditToolInputV1 = z.infer<typeof mcpProposeEntryEditToolInputV1Schema>;
export type McpProposeProjectEditToolInputV1 = z.infer<
  typeof mcpProposeProjectEditToolInputV1Schema
>;
export type McpProposeCategoryEditToolInputV1 = z.infer<
  typeof mcpProposeCategoryEditToolInputV1Schema
>;
export type McpProposeRuleRevisionToolInputV1 = z.infer<
  typeof mcpProposeRuleRevisionToolInputV1Schema
>;
export type McpRulesetPreviewExampleV1 = z.infer<typeof mcpRulesetPreviewExampleV1Schema>;
export type McpProposedRuleSummaryV1 = z.infer<typeof mcpProposedRuleSummaryV1Schema>;
export type AgentRulesProposalPreviewV1 = z.infer<typeof agentRulesProposalPreviewV1Schema>;
export type McpListProposalsToolInputV1 = z.infer<typeof mcpListProposalsToolInputV1Schema>;
export type McpCancelProposalToolInputV1 = z.infer<typeof mcpCancelProposalToolInputV1Schema>;
export type AgentProposalPreviewFieldV1 = z.infer<typeof agentProposalPreviewFieldV1Schema>;
export type AgentProposalAffectedRangeV1 = z.infer<typeof agentProposalAffectedRangeV1Schema>;
export type AgentProposalPreviewV1 = z.infer<typeof agentProposalPreviewV1Schema>;
export type AgentProposalRecordV1 = z.infer<typeof agentProposalRecordV1Schema>;
export type ApproveAgentProposalRequestV1 = z.infer<typeof approveAgentProposalRequestV1Schema>;
export type RejectAgentProposalRequestV1 = z.infer<typeof rejectAgentProposalRequestV1Schema>;
export type UiAgentProposalsResponseV1 = z.infer<typeof uiAgentProposalsResponseV1Schema>;
export type ApproveAgentProposalResponseV1 = z.infer<typeof approveAgentProposalResponseV1Schema>;
export type RejectAgentProposalResponseV1 = z.infer<typeof rejectAgentProposalResponseV1Schema>;
export type McpProposalResponseV1 = z.infer<typeof mcpProposalResponseV1Schema>;
export type McpProposalsListResponseV1 = z.infer<typeof mcpProposalsListResponseV1Schema>;

export function parseCreateAgentProposalRequestV1(input: unknown): CreateAgentProposalRequestV1 {
  return createAgentProposalRequestV1Schema.parse(input);
}

export function parseUiAgentProposalsResponseV1(input: unknown): UiAgentProposalsResponseV1 {
  return uiAgentProposalsResponseV1Schema.parse(input);
}

export function parseApproveAgentProposalResponseV1(
  input: unknown,
): ApproveAgentProposalResponseV1 {
  return approveAgentProposalResponseV1Schema.parse(input);
}

export function parseRejectAgentProposalResponseV1(input: unknown): RejectAgentProposalResponseV1 {
  return rejectAgentProposalResponseV1Schema.parse(input);
}

export function parseMcpProposalResponseV1(input: unknown): McpProposalResponseV1 {
  return mcpProposalResponseV1Schema.parse(input);
}

export function parseMcpProposalsListResponseV1(input: unknown): McpProposalsListResponseV1 {
  return mcpProposalsListResponseV1Schema.parse(input);
}
