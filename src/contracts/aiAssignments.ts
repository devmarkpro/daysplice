import { z } from "zod";
import { aiDisplayProviderIdV1Schema, aiRunErrorV1Schema } from "./ai.ts";
import { aiBriefScopeV1Schema } from "./aiBrief.ts";
import { verifyAiPacketRequestV1Schema } from "./aiPolicy.ts";
import { assignmentRuleDraftInputV1Schema, rulesetPreviewSummaryV1Schema, rulesetPreviewExampleV1Schema } from "./rules.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const AI_ASSIGNMENTS_PATH = "/api/v1/ai/assignments";
export const AI_ASSIGNMENTS_GENERATE_PATH = `${AI_ASSIGNMENTS_PATH}/generate`;
export const AI_ASSIGNMENTS_APPLY_PATH = `${AI_ASSIGNMENTS_PATH}/review`;
export const assignmentOutputSchema = z.strictObject({
  proposals: z.array(z.strictObject({
    handle: z.string().regex(/^[sb]\d+$/), field: z.enum(["project", "category"]), choice: z.string().min(1).max(16),
    match: z.enum(["session", "app", "site", "title", "url"]), pattern: z.string().max(256),
    rationale: z.string().trim().min(2).max(240),
  })).max(40),
});
export type AssignmentOutput = z.infer<typeof assignmentOutputSchema>;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
export const assignmentProposalSchema = aiBriefScopeV1Schema.extend({
  id: z.uuid(), kind: z.enum(["assignment", "rule"]), runId: z.string().min(1), providerId: aiDisplayProviderIdV1Schema,
  status: z.enum(["pending", "accepted", "dismissed"]), field: z.enum(["project", "category"]), value: z.string().min(1),
  name: z.string().min(1).max(120), handle: z.string().min(1), rationale: z.string().min(1).max(240),
  start: z.iso.datetime(), end: z.iso.datetime(), targetFingerprint: digest, durationMs: z.number().int().nonnegative(),
  rule: assignmentRuleDraftInputV1Schema.nullable(),
});
export type AssignmentProposal = z.infer<typeof assignmentProposalSchema>;
export const assignmentSampleSchema = z.strictObject({
  summary: rulesetPreviewSummaryV1Schema, examples: z.array(rulesetPreviewExampleV1Schema).max(10),
  start: z.iso.datetime(), end: z.iso.datetime(), previewHash: digest,
});
export type AssignmentSample = z.infer<typeof assignmentSampleSchema>;
export const assignmentResultsSchema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION), enabled: z.boolean(), changed: z.number().int().nonnegative(),
  error: aiRunErrorV1Schema.nullable(), items: z.array(assignmentProposalSchema.extend({ sample: assignmentSampleSchema.nullable() })),
});
export type AssignmentResults = z.infer<typeof assignmentResultsSchema>;
export const assignmentGenerationSchema = aiBriefScopeV1Schema.extend({ approval: verifyAiPacketRequestV1Schema });
export type AssignmentGeneration = z.infer<typeof assignmentGenerationSchema>;
export const assignmentReviewSchema = aiBriefScopeV1Schema.extend({
  ids: z.array(z.uuid()).min(1).max(40), action: z.enum(["dismiss", "assign", "apply-rule"]),
  previewHash: digest.optional(), allHistory: z.literal(true).optional(),
}).refine((v) => new Set(v.ids).size === v.ids.length && (v.action !== "apply-rule" || (v.ids.length === 1 && v.previewHash && v.allHistory)));
export type AssignmentReview = z.infer<typeof assignmentReviewSchema>;
