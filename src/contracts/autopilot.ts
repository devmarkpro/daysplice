import { learnedMatches } from "./corrections.ts";
import { z } from "zod";
import { aiDisplayProviderIdV1Schema } from "./ai.ts";
import { isoCalendarDateV1Schema } from "./timeline.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const AUTOPILOT_PATH = "/api/v1/ai/autopilot";
export const autopilotPaths = { settings: `${AUTOPILOT_PATH}/settings`, runs: `${AUTOPILOT_PATH}/runs`,
  pause: `${AUTOPILOT_PATH}/pause`, resume: `${AUTOPILOT_PATH}/resume`, status: `${AUTOPILOT_PATH}/status` } as const;
const digest = z.string().regex(/^[0-9a-f]{64}$/);
const actions = z.strictObject({ titles: z.boolean(), assignments: z.boolean(), rules: z.boolean(), brief: z.boolean(), weekly: z.boolean() });
export const autopilotPreferences = z.strictObject({
  deviceId: z.string().min(1).max(256), providerId: aiDisplayProviderIdV1Schema, actions,
  learned: learnedMatches.optional(),
  suggestOnly: z.boolean().optional(), createProjects: z.boolean().optional(), createCategories: z.boolean().optional(),
  watcherContext: z.boolean().optional(), fullContext: z.boolean(), privateNotes: z.boolean(), onOpen: z.boolean(), nightly: z.boolean(),
  at: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/), periodicMinutes: z.union([z.literal(0), z.literal(30), z.literal(60), z.literal(120)]),
  callsPerDay: z.number().int().min(1).max(24), bytesPerDay: z.number().int().min(4096).max(2097152),
}).refine((v) => Object.values(v.actions).some(Boolean), "Select at least one action.")
  .refine((v) => !(v.createProjects || v.createCategories) || v.actions.assignments, "Enable assignments to create items.")
  .refine((v) => !v.suggestOnly || !(v.onOpen || v.nightly || v.periodicMinutes || v.actions.brief || v.actions.weekly), "Suggestions are on demand.");
export type AutopilotPreferences = z.infer<typeof autopilotPreferences>;
export const autopilotSettingsSchema = z.strictObject({
  revision: z.number().int().nonnegative(), policyRevision: z.number().int().positive(),
  state: z.enum(["off", "paused", "active"]), preferences: autopilotPreferences.nullable(), consentHash: digest.nullable(),
  firstRun: z.boolean(), updatedAt: z.iso.datetime(),
});
export type AutopilotSettings = z.infer<typeof autopilotSettingsSchema>;
export const saveAutopilotSchema = z.strictObject({ expectedRevision: z.number().int().nonnegative(),
  preferences: autopilotPreferences.nullable(), consentHash: digest.optional() });
export type SaveAutopilot = z.infer<typeof saveAutopilotSchema>;
export const organizeSchema = z.strictObject({
  titles: z.array(z.strictObject({ handle: z.string().max(20), title: z.string().trim().min(2).max(60) })).max(60),
  assignments: z.array(z.strictObject({ handle: z.string().max(20), choice: z.string().max(20) })).max(60),
  rules: z.array(z.strictObject({ field: z.enum(["app", "site", "title", "url"]),
    operator: z.enum(["equals", "domain-matches", "contains", "starts-with"]), pattern: z.string().trim().min(2).max(120)
      .refine((s) => !/[*?[\]]/.test(s)), choice: z.string().max(20) })).max(2),
});
export type OrganizeOutput = z.infer<typeof organizeSchema>;
export const autopilotRunSchema = z.strictObject({
  id: z.uuid(), deviceId: z.string().min(1).max(256), date: isoCalendarDateV1Schema, providerId: aiDisplayProviderIdV1Schema,
  trigger: z.enum(["manual", "cli", "open", "nightly", "periodic"]),
  status: z.enum(["queued", "running", "applied", "unchanged", "quarantined", "failed", "cancelled", "undone", "preview"]),
  startedAt: z.iso.datetime(), fingerprint: digest, postFingerprint: digest.nullable(),
  revision: z.number().int().positive().nullable(), rollbackRevision: z.number().int().positive().nullable(),
  labels: z.number().int().nonnegative(), assignments: z.number().int().nonnegative(), rules: z.number().int().nonnegative(),
  calls: z.number().int().nonnegative(), bytes: z.number().int().nonnegative(), rejected: z.number().int().nonnegative(),
  reason: z.enum(["anomaly", "rate-limited", "provider-error", "invalid-output", "policy-violation", "budget", "changed", "busy", "paused", "needs-review"]).nullable(),
  reviewedPatterns: z.array(digest).max(16).optional(), catalogPatterns: z.array(digest).max(16).optional(),
  createdProjects: z.int().nonnegative().optional(), createdCategories: z.int().nonnegative().optional(),
  flags: z.array(z.enum(["archived-name", "unused-rule", "rule-conflict", "high-share"])).optional(),
  artifacts: z.array(z.uuid()).max(2), items: z.array(z.strictObject({ id: z.string().max(128), kind: z.enum(["label", "assignment", "rule"]),
    fingerprint: digest, reverted: z.boolean() })).max(262),
});
export type AutopilotRun = z.infer<typeof autopilotRunSchema>;
export const runAutopilotSchema = z.strictObject({ date: z.union([isoCalendarDateV1Schema, z.literal("yesterday")]),
  dryRun: z.boolean().optional(), confirm: digest.optional(), weekly: z.boolean().optional() });
export type RunAutopilot = z.infer<typeof runAutopilotSchema>;
export const rollbackSchema = z.strictObject({ itemIds: z.array(z.string().max(128)).min(1).max(262).optional(), confirm: digest.optional() });
export type RollbackRequest = z.infer<typeof rollbackSchema>;
export const autopilotResponseSchema = z.strictObject({ contractVersion: z.literal(CONTRACT_VERSION), settings: autopilotSettingsSchema,
  outcome: z.enum(["paused", "unchanged", "budget"]).optional(),
  details: z.array(z.strictObject({ id: z.string(), runId: z.uuid(), text: z.string().max(512), owned: z.boolean() })).optional(),
  runs: z.array(autopilotRunSchema), pendingHash: digest.nullable(), preview: autopilotRunSchema.nullable(),
  retained: z.number().int().nonnegative(), message: z.string().max(300),
});
export type AutopilotResponse = z.infer<typeof autopilotResponseSchema>;
export type AutoCommand = { action: "status" | "pause" | "resume" | "quarantine-demo" }
  | { action: "settings"; input: SaveAutopilot } | { action: "run"; input: RunAutopilot }
  | { action: "rollback"; id: string; input: RollbackRequest };
export const autoTriggerResponse = z.strictObject({ contractVersion: z.literal(CONTRACT_VERSION),
  state: autopilotSettingsSchema.shape.state, message: z.string().max(300), exitCode: z.int().min(0).max(5),
  run: autopilotRunSchema.pick({ id: true, status: true, labels: true, assignments: true, rules: true,
    rejected: true, reason: true, calls: true, bytes: true }).nullable() });
