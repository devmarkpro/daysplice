import { z } from "zod";
import {
  assignmentRuleFieldV1Schema,
  assignmentRuleOperatorV1Schema,
  fieldAssignmentSourceV1Schema,
  spanAssignmentExplanationV1Schema,
} from "./organization.ts";
import { timelineQueryV1Schema, timelineRangeV1Schema } from "./timeline.ts";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const EDIT_RULES_ENDPOINT_PATH = "/api/v1/edits/rules" as const;
export const EDIT_RULES_PREVIEW_ENDPOINT_PATH = "/api/v1/edits/rules/preview" as const;

export const RULES_APPLY_SCOPE_WARNING =
  "Preview dates limit the sample only. Applying updates the live ruleset for all history and future activity. Undo restores the previous revision and preserves manual overrides." as const;

export const assignmentRuleMatchModeV1Schema = z.enum(["all", "any"]);

export const assignmentRuleConditionV1Schema = z.object({
  field: assignmentRuleFieldV1Schema,
  operator: assignmentRuleOperatorV1Schema,
  value: z.string().min(1).max(256),
  caseSensitive: z.boolean().optional(),
});

export const assignmentRuleConditionDraftV1Schema = z.strictObject({
  field: assignmentRuleFieldV1Schema,
  operator: assignmentRuleOperatorV1Schema,
  value: z.string().max(1024),
  caseSensitive: z.boolean().optional(),
});

export const assignmentRuleV1Schema = z.object({
  id: z.string().min(1).max(128),
  name: z.string().min(1).max(120),
  enabled: z.boolean(),
  priority: z.number().int().nonnegative(),
  matchMode: assignmentRuleMatchModeV1Schema,
  conditions: z.array(assignmentRuleConditionV1Schema).min(1).max(10),
  projectId: z.string().min(1).max(128).nullable(),
  categoryId: z.string().min(1).max(128).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

export const assignmentRuleDraftInputV1Schema = z.strictObject({
  id: z.string().max(128),
  name: z.string().max(240),
  enabled: z.boolean(),
  priority: z.number().int(),
  matchMode: assignmentRuleMatchModeV1Schema,
  conditions: z.array(assignmentRuleConditionDraftV1Schema).max(20),
  projectId: z.string().min(1).max(128).nullable(),
  categoryId: z.string().min(1).max(128).nullable(),
});

export const assignmentRuleValidationCodeV1Schema = z.enum([
  "too-many-rules",
  "duplicate-rule-id",
  "empty-rule-id",
  "empty-name",
  "name-too-long",
  "invalid-priority",
  "empty-conditions",
  "too-many-conditions",
  "empty-pattern",
  "pattern-too-long",
  "invalid-operator-for-field",
  "url-query-or-fragment-forbidden",
  "invalid-domain-pattern",
  "too-many-glob-wildcards",
  "case-sensitive-unsupported",
  "missing-assignment-target",
  "unknown-project",
  "unknown-category",
]);

export const assignmentRuleValidationIssueV1Schema = z.object({
  ruleIndex: z.number().int().nonnegative(),
  ruleId: z.string().min(1).max(128).nullable(),
  conditionIndex: z.number().int().nonnegative().nullable(),
  code: assignmentRuleValidationCodeV1Schema,
  message: z.string().min(1).max(512),
});

export const assignmentRulesetValidationResultV1Schema = z.object({
  valid: z.boolean(),
  issues: z.array(assignmentRuleValidationIssueV1Schema),
});

export const rulesResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  revision: z.number().int().nonnegative(),
  canUndo: z.boolean(),
  rules: z.array(assignmentRuleV1Schema).max(200),
});

export const replaceRulesRequestV1Schema = z.strictObject({
  rules: z.array(assignmentRuleDraftInputV1Schema).max(200),
  expectedRevision: z.number().int().nonnegative(),
});

export const previewRulesRequestV1Schema = z.strictObject({
  query: timelineQueryV1Schema,
  rules: z.array(assignmentRuleDraftInputV1Schema).max(250),
  maxExamples: z.number().int().min(1).max(50).optional(),
});

export const rulesetPreviewFieldStateV1Schema = z.object({
  projectId: z.string().min(1).max(128).nullable(),
  categoryId: z.string().min(1).max(128).nullable(),
  projectSource: fieldAssignmentSourceV1Schema,
  categorySource: fieldAssignmentSourceV1Schema,
  projectRuleId: z.string().min(1).max(128).nullable(),
  categoryRuleId: z.string().min(1).max(128).nullable(),
});

export const rulesetPreviewExampleV1Schema = z
  .object({
    start: z.iso.datetime(),
    end: z.iso.datetime(),
    durationMs: z.number().int().positive(),
    app: z.string().min(1),
    site: z.string().min(1).max(260).optional(),
    before: rulesetPreviewFieldStateV1Schema,
    after: rulesetPreviewFieldStateV1Schema.extend({
      explanation: spanAssignmentExplanationV1Schema,
    }),
    changedFields: z.array(z.enum(["project", "category"])),
    blockedByManualOverride: z.object({
      project: z.boolean(),
      category: z.boolean(),
    }),
  })
  .superRefine((example, ctx) => {
    validateHalfOpenPair(example.start, example.end, ctx, example.durationMs);
  });

export const rulesetPreviewRuleMatchCountV1Schema = z.object({
  ruleId: z.string().min(1).max(128),
  ruleName: z.string().max(240),
  projectMatches: z.number().int().nonnegative(),
  categoryMatches: z.number().int().nonnegative(),
  totalDurationMs: z.number().int().nonnegative(),
});

export const rulesetPreviewSummaryV1Schema = z.object({
  totalActiveSpans: z.number().int().nonnegative(),
  matchedSpanCount: z.number().int().nonnegative(),
  changedSpanCount: z.number().int().nonnegative(),
  changedProjectCount: z.number().int().nonnegative(),
  changedCategoryCount: z.number().int().nonnegative(),
  manualOverrideConflictCount: z.number().int().nonnegative(),
  ruleMatchCounts: z.array(rulesetPreviewRuleMatchCountV1Schema),
});

export const rulesPreviewResponseV1Schema = z.object({
  contractVersion: z.literal(CONTRACT_VERSION),
  reportingTimeZone: z.string().min(1),
  deviceId: z.string().min(1).max(256),
  baseRevision: z.number().int().nonnegative(),
  range: timelineRangeV1Schema,
  validation: assignmentRulesetValidationResultV1Schema,
  summary: rulesetPreviewSummaryV1Schema,
  examples: z.array(rulesetPreviewExampleV1Schema).max(50),
});

export type AssignmentRuleMatchModeV1 = z.infer<typeof assignmentRuleMatchModeV1Schema>;
export type AssignmentRuleConditionV1 = z.infer<typeof assignmentRuleConditionV1Schema>;
export type AssignmentRuleV1 = z.infer<typeof assignmentRuleV1Schema>;
export type AssignmentRuleDraftInputV1 = z.infer<typeof assignmentRuleDraftInputV1Schema>;
export type AssignmentRuleValidationIssueV1 = z.infer<typeof assignmentRuleValidationIssueV1Schema>;
export type AssignmentRulesetValidationResultV1 = z.infer<
  typeof assignmentRulesetValidationResultV1Schema
>;
export type RulesResponseV1 = z.infer<typeof rulesResponseV1Schema>;
export type ReplaceRulesRequestV1 = z.infer<typeof replaceRulesRequestV1Schema>;
export type PreviewRulesRequestV1 = z.infer<typeof previewRulesRequestV1Schema>;
export type RulesetPreviewExampleV1 = z.infer<typeof rulesetPreviewExampleV1Schema>;
export type RulesetPreviewSummaryV1 = z.infer<typeof rulesetPreviewSummaryV1Schema>;
export type RulesPreviewResponseV1 = z.infer<typeof rulesPreviewResponseV1Schema>;

export function parseRulesResponseV1(input: unknown): RulesResponseV1 {
  return rulesResponseV1Schema.parse(input);
}

export function parseRulesPreviewResponseV1(input: unknown): RulesPreviewResponseV1 {
  return rulesPreviewResponseV1Schema.parse(input);
}
