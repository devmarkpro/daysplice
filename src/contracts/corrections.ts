import { z } from "zod";
import { isoCalendarDateV1Schema } from "./timeline.ts";

export const CORRECTIONS_PATH = "/api/v1/ai/catalog/corrections";
const id = z.string().min(1).max(128);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const match = z.strictObject({ app: z.string().min(1).max(160), site: z.string().min(1).max(255).nullable(),
  evidenceDays: z.int().min(2).max(7), field: z.enum(["project", "category"]), targetId: id, startsOn: isoCalendarDateV1Schema });
export type LearnedMatch = z.infer<typeof match>;
export const learnedMatches = z.array(match).max(20).refine((items) =>
  new Set(items.map((m) => JSON.stringify([m.app, m.site, m.field]))).size === items.length, "Choose one target per match.");
export const correctionRequest = z.strictObject({ deviceId: z.string().min(1).max(256), expectedRevision: z.int().positive(),
  selection: match.optional(), confirm: hash.optional() }).refine((v) => !v.confirm || !!v.selection);
export const correctionResult = z.strictObject({ suggestions: learnedMatches, hash: hash.nullable(),
  count: z.int().min(0).max(60), durationMs: z.number().nonnegative(), applied: z.boolean() });
export type CorrectionRequest = z.infer<typeof correctionRequest>;
export type CorrectionResult = z.infer<typeof correctionResult>;
