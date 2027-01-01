import { z } from "zod";
import { aiDisplayProviderIdV1Schema, aiRunErrorV1Schema } from "./ai.ts";
import { aiBriefScopeV1Schema } from "./aiBrief.ts";
import { verifyAiPacketRequestV1Schema } from "./aiPolicy.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const AI_TITLES_PATH = "/api/v1/ai/titles";
export const AI_TITLES_GENERATE_PATH = `${AI_TITLES_PATH}/generate`;
export const AI_TITLES_REVIEW_PATH = `${AI_TITLES_PATH}/review`;
export const aiTitleText = z.string().trim().min(2).max(60);
export const titleOutputSchema = z.strictObject({
  suggestions: z.array(z.strictObject({
    handle: z.string().regex(/^[bs][1-9]\d*$/), title: aiTitleText, summary: z.string().trim().min(2).max(200),
  })).min(1).max(40),
});
export type TitleOutput = z.infer<typeof titleOutputSchema>;
export const titleSuggestionSchema = aiBriefScopeV1Schema.extend({
  kind: z.literal("session-title"), id: z.uuid(), runId: z.string().min(1), providerId: aiDisplayProviderIdV1Schema,
  start: z.iso.datetime(), end: z.iso.datetime(), workBlockId: z.string().min(1).nullable(),
  targetFingerprint: z.string().regex(/^[a-f0-9]{64}$/), title: aiTitleText, summary: z.string().min(1).max(600),
  status: z.enum(["pending", "accepted", "dismissed"]),
});
export type TitleSuggestion = z.infer<typeof titleSuggestionSchema>;
export const titleGenerationSchema = aiBriefScopeV1Schema.extend({ approval: verifyAiPacketRequestV1Schema });
export type TitleGeneration = z.infer<typeof titleGenerationSchema>;
export const titleReviewSchema = aiBriefScopeV1Schema.extend({
  action: z.enum(["approve", "dismiss"]),
  selected: z.array(z.strictObject({ id: z.uuid(), title: aiTitleText.optional() })).min(1).max(40),
}).refine(({ selected }) => new Set(selected.map((s) => s.id)).size === selected.length);
export type TitleReview = z.infer<typeof titleReviewSchema>;
export const titleResultsSchema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  items: z.array(titleSuggestionSchema.extend({ stale: z.boolean() })),
  enabled: z.boolean(), changed: z.number().int().nonnegative(), error: aiRunErrorV1Schema.nullable(),
});
export type TitleResults = z.infer<typeof titleResultsSchema>;
