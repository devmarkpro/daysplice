import { z } from "zod";
import { aiDisplayProviderIdV1Schema, aiRunErrorV1Schema } from "./ai.ts";
import { aiDisclosureFieldKeyV1Schema, aiPacketFactV1Schema, verifyAiPacketRequestV1Schema } from "./aiPolicy.ts";
import { isoCalendarDateV1Schema } from "./timeline.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const AI_BRIEF_PATH = "/api/v1/ai/brief";
export const AI_GENERATE_BRIEF_PATH = "/api/v1/ai/brief/generate";
const handle = z.string().regex(/^[sbm][1-9]\d{0,5}$/);
const bullet = z.strictObject({
  text: z.string().trim().min(1).max(400),
  citations: z.array(handle).min(1).max(6),
});
export const aiBriefV1Schema = z.strictObject({
  highlights: z.array(bullet).min(1).max(8),
  distractions: z.array(bullet).max(4),
  nextFocus: z.array(bullet).max(4),
  blockerSources: z.array(handle).max(5),
});
export type AiBriefV1 = z.infer<typeof aiBriefV1Schema>;

export const aiBriefScopeV1Schema = z.strictObject({
  deviceId: z.string().min(1).max(256), date: isoCalendarDateV1Schema,
});
export type AiBriefScopeV1 = z.infer<typeof aiBriefScopeV1Schema>;
export interface BriefKey {
  deviceId: string;
  rangeStart: string;
  rangeEnd: string;
}
export const aiBriefStyleV1Schema = z.strictObject({
  language: z.string().trim().min(1).max(50),
  length: z.enum(["short", "standard", "detailed"]),
  instructions: z.string().trim().max(500),
});
export type AiBriefStyleV1 = z.infer<typeof aiBriefStyleV1Schema>;
export const generateBriefV1Schema = aiBriefScopeV1Schema.extend({
  approval: verifyAiPacketRequestV1Schema,
  style: aiBriefStyleV1Schema,
});
export type GenerateBriefV1 = z.infer<typeof generateBriefV1Schema>;

export const briefArtifactV1Schema = z.strictObject({
  kind: z.literal("daily-brief"), basis: z.literal("edited"),
  disclosedFields: z.array(aiDisclosureFieldKeyV1Schema).optional(),
  runId: z.string().min(1), providerId: aiDisplayProviderIdV1Schema,
  promptVersion: z.literal("brief.v1"), createdAt: z.iso.datetime(),
  evidenceFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  policyRevision: z.number().int().positive(),
  brief: aiBriefV1Schema,
  facts: z.array(aiPacketFactV1Schema),
  citations: z.array(z.strictObject({ handle, start: z.iso.datetime() })),
  blockers: z.array(z.string().max(500)).max(5),
}).refine(({ facts, citations, brief, blockers }) => {
  const handles = new Set(citations.map((c) => c.handle));
  const ids = new Set(facts.map((f) => f.id));
  if (handles.size !== citations.length || ids.size !== facts.length ||
      brief.blockerSources.some((id) => !handles.has(id)) || new Set(brief.blockerSources).size !== blockers.length) return false;
  if (!facts.every((f) => ({ duration: f.durationMs, count: f.count, percent: f.percent, "clock-time": f.localTime })[f.kind] !== undefined)) return false;
  return [...brief.highlights, ...brief.distractions, ...brief.nextFocus].every((row) =>
    row.citations.every((id) => handles.has(id)) &&
    Array.from(row.text.matchAll(/\{(f\d+)\}/g)).every((match) => ids.has(match[1] ?? "")));
}, "The saved brief has missing or invalid evidence.");
export type BriefArtifactV1 = z.infer<typeof briefArtifactV1Schema>;

export const briefResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  artifact: briefArtifactV1Schema.nullable(),
  stale: z.boolean(),
  enabled: z.boolean(),
  approvedProviderId: aiDisplayProviderIdV1Schema.nullable(),
  error: aiRunErrorV1Schema.nullable(),
});
export type BriefResponseV1 = z.infer<typeof briefResponseV1Schema>;
