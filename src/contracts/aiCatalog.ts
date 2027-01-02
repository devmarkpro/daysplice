import { z } from "zod";
import { aiDisplayProviderIdV1Schema, aiRunErrorV1Schema } from "./ai.ts";
import { AI_MAX_CATALOG_GROUPS, aiPacketGroupV1Schema, verifyAiPacketRequestV1Schema } from "./aiPolicy.ts";
import { organizationColorV1Schema } from "./organization.ts";
import { reportFilterV1Schema } from "./reports.ts";
import { assignmentRuleConditionV1Schema } from "./rules.ts";
import { isoCalendarDateV1Schema } from "./timeline.ts";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const AI_CATALOG_PATH = "/api/v1/ai/catalog";
export const AI_CATALOG_GENERATE_PATH = `${AI_CATALOG_PATH}/generate`;
export const AI_CATALOG_REVIEW_PATH = `${AI_CATALOG_PATH}/review`;
/** A name long enough to mean something and short enough to read in a picker. */
export const AI_CATALOG_NAME_MAX_CHARS = 60;

const groupHandle = aiPacketGroupV1Schema.shape.handle;
const field = z.enum(["project", "category"]);
const digest = z.string().regex(/^[0-9a-f]{64}$/);

const scopeShape = {
  deviceId: z.string().min(1).max(256),
  start: z.iso.datetime(),
  end: z.iso.datetime(),
};
const checkRange = (scope: { start: string; end: string }, ctx: z.RefinementCtx) => validateHalfOpenPair(scope.start, scope.end, ctx);

/**
 * Where suggestions belong: one device and the report range. The filter only chooses which groups
 * are sent, so a dismissal still holds after the person changes it.
 */
export const catalogScopeSchema = z.strictObject(scopeShape).superRefine(checkRange);
export type CatalogScope = z.infer<typeof catalogScopeSchema>;

/** What the provider returns. Each suggestion names one field of one group it was sent. */
export const catalogOutputSchema = z.strictObject({
  suggestions: z.array(z.strictObject({
    group: groupHandle,
    field,
    name: z.string().trim().min(2).max(AI_CATALOG_NAME_MAX_CHARS),
    rationale: z.string().trim().min(2).max(240),
  })).max(AI_MAX_CATALOG_GROUPS * 2),
});
export type CatalogOutput = z.infer<typeof catalogOutputSchema>;

export const catalogSuggestionSchema = z.strictObject({
  ...scopeShape,
  id: z.uuid(),
  kind: z.literal("catalog"),
  runId: z.string().min(1),
  providerId: aiDisplayProviderIdV1Schema,
  status: z.enum(["pending", "accepted", "dismissed"]),
  /** The first local date of the range, which keys the stored row. */
  date: isoCalendarDateV1Schema,
  field,
  name: z.string().min(1).max(AI_CATALOG_NAME_MAX_CHARS),
  rationale: z.string().min(1).max(240),
  handle: groupHandle,
  group: z.strictObject({
    key: z.string().min(1).max(320),
    kind: aiPacketGroupV1Schema.shape.kind,
    condition: assignmentRuleConditionV1Schema,
  }),
  targetFingerprint: digest,
});
export type CatalogSuggestion = z.infer<typeof catalogSuggestionSchema>;

export const catalogResultsSchema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  enabled: z.boolean(),
  error: aiRunErrorV1Schema.nullable(),
  items: z.array(catalogSuggestionSchema),
  /** The item an accepted suggestion created, so Organize can open its rule. */
  created: z.strictObject({
    field,
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(AI_CATALOG_NAME_MAX_CHARS),
    color: organizationColorV1Schema,
    condition: assignmentRuleConditionV1Schema,
  }).nullable(),
});
export type CatalogResults = z.infer<typeof catalogResultsSchema>;

export const catalogGenerationSchema = z.strictObject({
  ...scopeShape,
  filter: reportFilterV1Schema,
  approval: verifyAiPacketRequestV1Schema,
}).superRefine(checkRange);
export type CatalogGeneration = z.infer<typeof catalogGenerationSchema>;

export const catalogReviewSchema = z.strictObject({
  ...scopeShape,
  action: z.enum(["accept", "dismiss"]),
  ids: z.array(z.uuid()).min(1).max(AI_MAX_CATALOG_GROUPS * 2),
}).superRefine((review, ctx) => {
  checkRange(review, ctx);
  if (new Set(review.ids).size !== review.ids.length || (review.action === "accept" && review.ids.length !== 1)) {
    ctx.addIssue({ code: "custom", message: "Accept one suggestion at a time.", path: ["ids"] });
  }
});
export type CatalogReview = z.infer<typeof catalogReviewSchema>;

export const AI_STARTER_PATH = `${AI_CATALOG_PATH}/starter`;
const starterChoice = z.strictObject({
  group: groupHandle, field,
  name: z.string().trim().min(2).max(AI_CATALOG_NAME_MAX_CHARS).regex(/^[^\p{Cc}\p{Cf}]+$/u),
});
export const starterSchema = z.strictObject({
  ...scopeShape, expectedRevision: z.number().int().nonnegative(), packetHash: digest,
  choices: z.array(starterChoice).min(1).max(AI_MAX_CATALOG_GROUPS * 2), confirm: digest.optional(),
}).superRefine(checkRange);
export type StarterRequest = z.infer<typeof starterSchema>;
export const starterResultSchema = z.strictObject({
  hash: digest, applied: z.boolean(), counts: z.number().int().nonnegative(),
  projectMs: z.number().nonnegative(), categoryMs: z.number().nonnegative(),
  changes: z.array(starterChoice.extend({ create: z.boolean(), color: organizationColorV1Schema.optional(), durationMs: z.number().positive() })),
});
export type StarterResult = z.infer<typeof starterResultSchema>;
