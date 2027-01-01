import { z } from "zod";
import { aiDisplayProviderIdV1Schema, aiRunErrorV1Schema } from "./ai.ts";
import { aiPacketFactV1Schema, periodV1Schema, verifyAiPacketRequestV1Schema } from "./aiPolicy.ts";
import { reportBasisV1Schema } from "./reports.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const NARRATIVE_PATH = "/api/v1/ai/narrative";
export const NARRATIVE_GENERATE_PATH = `${NARRATIVE_PATH}/generate`;
export const narrativeScopeSchema = z.strictObject({ deviceId: z.string().min(1).max(256), basis: reportBasisV1Schema, period: periodV1Schema });
export type NarrativeScope = z.infer<typeof narrativeScopeSchema>;
export const generateNarrativeSchema = narrativeScopeSchema.extend({ approval: verifyAiPacketRequestV1Schema });
export type GenerateNarrative = z.infer<typeof generateNarrativeSchema>;
const line = z.strictObject({ text: z.string().trim().min(1).max(360), citation: z.string().min(1).max(32) });
export const narrativeSchema = z.strictObject({ highlights: z.array(line).min(1).max(6), suggestions: z.array(line).max(3) });
export type Narrative = z.infer<typeof narrativeSchema>;
export const narrativeArtifactSchema = z.strictObject({
  runId: z.string().min(1), promptVersion: z.literal("review.v1"), createdAt: z.iso.datetime(), providerId: aiDisplayProviderIdV1Schema,
  policyRevision: z.number().int().positive(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  title: z.string().min(1).max(160), output: narrativeSchema, facts: z.array(aiPacketFactV1Schema),
  citations: z.array(z.strictObject({ handle: z.string().max(32), label: z.string().max(160), date: z.iso.date(),
    target: z.enum(["day", "week", "category"]), categoryId: z.string().nullable() })),
  missingCoverage: z.boolean(),
});
export type NarrativeArtifact = z.infer<typeof narrativeArtifactSchema>;
export const narrativeResponseSchema = z.strictObject({ contractVersion: z.literal(CONTRACT_VERSION),
  enabled: z.boolean(), stale: z.boolean(), artifact: narrativeArtifactSchema.nullable(), error: aiRunErrorV1Schema.nullable() });
export type NarrativeResponse = z.infer<typeof narrativeResponseSchema>;
