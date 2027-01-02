import { watcherChoices, watcherHint, watcherKey } from "./watcherContext.ts";
import { z } from "zod";
import {
  aiDisplayProviderIdV1Schema,
  aiEffortLevelV1Schema,
  aiModelIdV1Schema,
  aiRunErrorCodeV1Schema,
} from "./ai.ts";
import { reportBasisV1Schema, reportFilterV1Schema } from "./reports.ts";
import { isoCalendarDateV1Schema } from "./timeline.ts";
import { validateHalfOpenPair } from "./validation.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const AI_POLICY_ENDPOINT_PATH = "/api/v1/ai/policy" as const;
export const AI_PACKETS_PREVIEW_ENDPOINT_PATH = "/api/v1/ai/packets/preview" as const;
export const AI_PACKETS_VERIFY_ENDPOINT_PATH = "/api/v1/ai/packets/verify" as const;
export const AI_RUNS_ENDPOINT_PATH = "/api/v1/ai/runs" as const;

export const AI_FEATURE_IDS = [
  "daily-brief",
  "session-titles",
  "classify-rules",
  "range-review",
  "autopilot",
  "name-catalog",
] as const;
export const aiFeatureIdV1Schema = z.enum(AI_FEATURE_IDS);
export type AiFeatureIdV1 = z.infer<typeof aiFeatureIdV1Schema>;

export const AI_DISCLOSURE_FIELD_KEYS = [
  "appNames",
  "siteDomains",
  "workBlockLabels",
  "projects",
  "categories",
  "clockTimes",
  "windowTitles",
  "minimizedUrlPaths",
  "privateNotes",
  "rulePatterns",
] as const;
export const aiDisclosureFieldKeyV1Schema = z.enum([...AI_DISCLOSURE_FIELD_KEYS, "watcherContext"]);
export type AiDisclosureFieldKeyV1 = z.infer<typeof aiDisclosureFieldKeyV1Schema>;

export const AI_EXCLUSION_TARGET_KINDS = ["app", "domain", "project", "category"] as const;
export const aiExclusionTargetKindV1Schema = z.enum(AI_EXCLUSION_TARGET_KINDS);
export type AiExclusionTargetKindV1 = z.infer<typeof aiExclusionTargetKindV1Schema>;

export const AI_EXCLUSION_MODES = ["omit", "private"] as const;
export const aiExclusionModeV1Schema = z.enum(AI_EXCLUSION_MODES);
export type AiExclusionModeV1 = z.infer<typeof aiExclusionModeV1Schema>;

export const AI_COMPACTION_STEPS = [
  "dropped-titles",
  "merged-small-sessions",
  "capped-top-tools",
  "limited-aggregates",
  "limited-groups",
] as const;
export const aiCompactionStepV1Schema = z.enum(AI_COMPACTION_STEPS);
export type AiCompactionStepV1 = z.infer<typeof aiCompactionStepV1Schema>;

export const AI_DEFAULT_MAX_PACKET_BYTES = 32_768;
export const AI_MIN_PACKET_BYTES = 4_096;
export const AI_MAX_PACKET_BYTES = 262_144;
export const AI_DEFAULT_PACKET_PREVIEW_TTL_MS = 10 * 60 * 1000;
export const AI_MAX_EXCLUSION_RULES = 128;
export const AI_MAX_REMEMBERED_APPROVALS = 32;
export const AI_MAX_SANITIZED_TITLE_CHARS = 120;

export const aiDisclosureFieldsV1Schema = z.strictObject({
  appNames: z.boolean(),
  siteDomains: z.boolean(),
  workBlockLabels: z.boolean(),
  projects: z.boolean(),
  categories: z.boolean(),
  clockTimes: z.boolean(),
  windowTitles: z.boolean(),
  minimizedUrlPaths: z.boolean(),
  privateNotes: z.boolean(),
  rulePatterns: z.boolean(),
});
export type AiDisclosureFieldsV1 = z.infer<typeof aiDisclosureFieldsV1Schema>;

export const partialAiDisclosureFieldsV1Schema = aiDisclosureFieldsV1Schema.partial();
export type PartialAiDisclosureFieldsV1 = z.infer<typeof partialAiDisclosureFieldsV1Schema>;

export const DEFAULT_AI_DISCLOSURE_FIELDS_V1 = {
  appNames: true,
  siteDomains: true,
  workBlockLabels: true,
  projects: true,
  categories: true,
  clockTimes: true,
  windowTitles: false,
  minimizedUrlPaths: false,
  privateNotes: false,
  rulePatterns: false,
} as const satisfies AiDisclosureFieldsV1;

export const aiExclusionRuleV1Schema = z.strictObject({
  id: z.string().min(1).max(128),
  targetKind: aiExclusionTargetKindV1Schema,
  pattern: z.string().trim().min(1).max(200),
  mode: aiExclusionModeV1Schema,
  builtIn: z.boolean().optional(),
}).refine((rule) => rule.targetKind !== "domain" ||
  rule.pattern.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)),
  "Use a domain without a protocol, port, wildcard or path.");
export type AiExclusionRuleV1 = z.infer<typeof aiExclusionRuleV1Schema>;

export const DEFAULT_AI_PASSWORD_MANAGER_EXCLUSIONS_V1: readonly AiExclusionRuleV1[] = [
  { id: "builtin-pm-1password-app", targetKind: "app", pattern: "1Password", mode: "omit", builtIn: true },
  { id: "builtin-pm-bitwarden-app", targetKind: "app", pattern: "Bitwarden", mode: "omit", builtIn: true },
  { id: "builtin-pm-keepassxc-app", targetKind: "app", pattern: "KeePassXC", mode: "omit", builtIn: true },
  { id: "builtin-pm-lastpass-app", targetKind: "app", pattern: "LastPass", mode: "omit", builtIn: true },
  { id: "builtin-pm-dashlane-app", targetKind: "app", pattern: "Dashlane", mode: "omit", builtIn: true },
  { id: "builtin-pm-protonpass-app", targetKind: "app", pattern: "Proton Pass", mode: "omit", builtIn: true },
  { id: "builtin-pm-keychain-app", targetKind: "app", pattern: "Keychain Access", mode: "omit", builtIn: true },
  ...["Keeper", "NordPass", "KeePass", "Passwords"].map((name): AiExclusionRuleV1 => ({
    id: `builtin-pm-${name.toLowerCase()}-app`, targetKind: "app", pattern: name, mode: "omit", builtIn: true,
  })),
  ...["lastpass.com", "dashlane.com", "keepersecurity.com", "nordpass.com", "pass.proton.me", "bitwarden.eu"].map((name): AiExclusionRuleV1 => ({
    id: `builtin-pm-${name}`, targetKind: "domain", pattern: name, mode: "omit", builtIn: true,
  })),
  { id: "builtin-pm-1password-domain", targetKind: "domain", pattern: "1password.com", mode: "omit", builtIn: true },
  { id: "builtin-pm-bitwarden-domain", targetKind: "domain", pattern: "bitwarden.com", mode: "omit", builtIn: true },
];

export interface AiSuggestedExclusionPresetV1 {
  readonly id: "banking" | "health" | "messaging";
  readonly label: string;
  readonly description: string;
  readonly rules: readonly Omit<AiExclusionRuleV1, "id">[];
}

export const AI_SUGGESTED_EXCLUSION_PRESETS_V1: readonly AiSuggestedExclusionPresetV1[] = [
  {
    id: "banking",
    label: "Banking & finance",
    description: "Keep personal banking and brokerage domains unnamed as Private activity.",
    rules: [
      { targetKind: "domain", pattern: "chase.com", mode: "private" },
      { targetKind: "domain", pattern: "ing.nl", mode: "private" },
      { targetKind: "domain", pattern: "wise.com", mode: "private" },
      { targetKind: "domain", pattern: "paypal.com", mode: "private" },
    ],
  },
  {
    id: "health",
    label: "Health & medical",
    description: "Omit MyChart, WebMD and Mayo Clinic domains.",
    rules: [
      { targetKind: "domain", pattern: "mychart.org", mode: "omit" },
      { targetKind: "domain", pattern: "webmd.com", mode: "omit" },
      { targetKind: "domain", pattern: "mayoclinic.org", mode: "omit" },
    ],
  },
  {
    id: "messaging",
    label: "Personal messaging",
    description: "Mark personal chat apps as unnamed Private activity.",
    rules: [
      { targetKind: "app", pattern: "Messages", mode: "private" },
      { targetKind: "app", pattern: "WhatsApp", mode: "private" },
      { targetKind: "app", pattern: "Signal", mode: "private" },
      { targetKind: "app", pattern: "Telegram", mode: "private" },
    ],
  },
];

export const aiRememberedApprovalV1Schema = z.strictObject({
  watcherScope: watcherKey.optional(),
  feature: aiFeatureIdV1Schema,
  providerId: aiDisplayProviderIdV1Schema,
  policyRevision: z.number().int().positive(),
  approvedAt: z.iso.datetime(),
});
export type AiRememberedApprovalV1 = z.infer<typeof aiRememberedApprovalV1Schema>;

export const aiFeatureOverridesMapV1Schema = z.strictObject({
  "daily-brief": partialAiDisclosureFieldsV1Schema.optional(),
  "session-titles": partialAiDisclosureFieldsV1Schema.optional(),
  "classify-rules": partialAiDisclosureFieldsV1Schema.optional(),
  "range-review": partialAiDisclosureFieldsV1Schema.optional(),
  autopilot: partialAiDisclosureFieldsV1Schema.optional(),
  "name-catalog": partialAiDisclosureFieldsV1Schema.optional(),
});
export type AiFeatureOverridesMapV1 = z.infer<typeof aiFeatureOverridesMapV1Schema>;

const policyFields = aiDisclosureFieldsV1Schema.extend({ privateNotes: z.literal(false) });
const exclusions = z.array(aiExclusionRuleV1Schema).max(AI_MAX_EXCLUSION_RULES)
  .refine((rules) => new Set(rules.map((r) => r.id)).size === rules.length);
export const aiDisclosurePolicyV1Schema = z.strictObject({
  policyRevision: z.number().int().positive(),
  fields: policyFields,
  watcherChoices: watcherChoices.optional(),
  watcherContext: z.boolean().optional(),
  featureOverrides: aiFeatureOverridesMapV1Schema,
  privateBrowsingMode: aiExclusionModeV1Schema,
  exclusions,
  maxPacketBytes: z.number().int().min(AI_MIN_PACKET_BYTES).max(AI_MAX_PACKET_BYTES),
  rememberedApprovals: z
    .array(aiRememberedApprovalV1Schema)
    .max(AI_MAX_REMEMBERED_APPROVALS),
  updatedAt: z.iso.datetime(),
});
export type AiDisclosurePolicyV1 = z.infer<typeof aiDisclosurePolicyV1Schema>;

export const putAiDisclosurePolicyRequestV1Schema = z.strictObject({
  expectedRevision: z.number().int().positive(),
  fields: policyFields,
  watcherChoices: watcherChoices.optional(),
  watcherContext: z.boolean().optional(),
  featureOverrides: aiFeatureOverridesMapV1Schema.optional(),
  privateBrowsingMode: aiExclusionModeV1Schema,
  exclusions,
  maxPacketBytes: z.number().int().min(AI_MIN_PACKET_BYTES).max(AI_MAX_PACKET_BYTES).optional(),
});
export type PutAiDisclosurePolicyRequestV1 = z.infer<
  typeof putAiDisclosurePolicyRequestV1Schema
>;

export const aiPolicyResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  policy: aiDisclosurePolicyV1Schema,
  revokedApprovalsCount: z.number().int().min(0),
});
export type AiPolicyResponseV1 = z.infer<typeof aiPolicyResponseV1Schema>;

export const aiPacketFactKindV1Schema = z.enum([
  "duration",
  "clock-time",
  "count",
  "percent",
]);
export type AiPacketFactKindV1 = z.infer<typeof aiPacketFactKindV1Schema>;

export const aiPacketFactV1Schema = z.strictObject({
  id: z.string().regex(/^f[1-9]\d*$/),
  kind: aiPacketFactKindV1Schema,
  label: z.string().min(1).max(200),
  durationMs: z.number().int().min(0).optional(),
  count: z.number().int().min(0).optional(),
  percent: z.number().min(0).max(100).optional(),
  localTime: z.string().min(1).max(40).optional(),
  direction: z.enum(["up", "down", "same"]).optional(),
});
export type AiPacketFactV1 = z.infer<typeof aiPacketFactV1Schema>;

export const aiPacketToolSummaryV1Schema = z.strictObject({
  kind: z.enum(["app", "site", "unattributed"]),
  name: z.string().min(1).max(200),
  durationFactId: z.string().regex(/^f[1-9]\d*$/),
});
export type AiPacketToolSummaryV1 = z.infer<typeof aiPacketToolSummaryV1Schema>;

export const aiPacketSessionV1Schema = z.strictObject({
  handle: z.string().regex(/^[sbmp][1-9]\d*$/),
  kind: z.enum(["session", "work-block", "manual-entry", "private-activity", "private-browsing"]),
  startFactId: z.string().regex(/^f[1-9]\d*$/).optional(),
  endFactId: z.string().regex(/^f[1-9]\d*$/).optional(),
  durationFactId: z.string().regex(/^f[1-9]\d*$/),
  label: z.string().min(1).max(200).optional(),
  project: z.string().min(1).max(120).nullable(),
  category: z.string().min(1).max(120).nullable(),
  tools: z.array(aiPacketToolSummaryV1Schema),
  sanitizedTitles: z.array(z.string().min(1).max(AI_MAX_SANITIZED_TITLE_CHARS)).optional(),
  minimizedUrls: z.array(z.string().min(1).max(512)).optional(),
  note: z.string().min(1).max(500).optional(),
  rulePatterns: z.array(z.string().min(1).max(256)).optional(),
  unassigned: z.array(z.enum(["project", "category"])).optional(),
  manualExample: z.boolean().optional(),
  canTitle: z.boolean().optional(),
  watcherContext: z.array(watcherHint).max(12).optional(),
});
export type AiPacketSessionV1 = z.infer<typeof aiPacketSessionV1Schema>;

/** The most Organize groups one `name-catalog` request can name. */
export const AI_MAX_CATALOG_GROUPS = 8;

/**
 * An unassigned Organize group to name. The label and titles are disclosed only when the policy
 * allows their field; the rule condition and durations stay on the device.
 */
export const aiPacketGroupV1Schema = z.strictObject({
  handle: z.string().regex(/^g[1-9]\d{0,2}$/),
  kind: z.enum(["app", "site", "title"]),
  label: z.string().min(1).max(200),
  titles: z.array(z.string().min(1).max(AI_MAX_SANITIZED_TITLE_CHARS)).max(3).optional(),
  unassigned: z.array(z.enum(["project", "category"])).min(1).max(2),
});
export type AiPacketGroupV1 = z.infer<typeof aiPacketGroupV1Schema>;

export const aiPacketV1Schema = z.strictObject({
  schemaVersion: z.literal(1),
  feature: aiFeatureIdV1Schema,
  deviceLabel: z.literal("Device A"),
  basis: reportBasisV1Schema,
  reportingTimeZone: z.string().min(1),
  range: z.strictObject({
    start: z.iso.datetime().optional(),
    end: z.iso.datetime().optional(),
    localDates: z.array(isoCalendarDateV1Schema).min(1),
  }),
  facts: z.array(aiPacketFactV1Schema),
  sessions: z.array(aiPacketSessionV1Schema),
  catalog: z.array(z.strictObject({ id: z.string().regex(/^[pc]\d+$/), name: z.string().min(1).max(120) })).max(64).optional(),
  evidence: z.array(z.strictObject({ handle: z.string().max(32), label: z.string().max(160), metricIds: z.array(z.string().regex(/^f[1-9]\d*$/)) })).optional(),
  groups: z.array(aiPacketGroupV1Schema).max(AI_MAX_CATALOG_GROUPS).optional(),
});
export type AiPacketV1 = z.infer<typeof aiPacketV1Schema>;

export const aiPacketManifestV1Schema = z.strictObject({
  watcherScope: watcherKey.optional(),
  watcherLimited: z.boolean().optional(),
  policyRevision: z.number().int().positive(),
  disclosedFields: z.array(aiDisclosureFieldKeyV1Schema),
  includedSessionCount: z.number().int().min(0),
  includedSpanCount: z.number().int().min(0),
  compactedSessionCount: z.number().int().min(0),
  excludedSpanCount: z.number().int().min(0),
  excludedDurationMs: z.number().int().min(0),
  privateBrowsingDurationMs: z.number().int().min(0),
  omittedDurationMs: z.number().int().min(0),
  privateActivityDurationMs: z.number().int().min(0),
  utf8Bytes: z.number().int().min(0),
  approxTokens: z.number().int().min(0),
  maxPacketBytes: z.number().int().min(AI_MIN_PACKET_BYTES).max(AI_MAX_PACKET_BYTES),
  compactionSteps: z.array(aiCompactionStepV1Schema),
});
export type AiPacketManifestV1 = z.infer<typeof aiPacketManifestV1Schema>;

export const periodV1Schema = z.strictObject({
  startDate: isoCalendarDateV1Schema, endDate: isoCalendarDateV1Schema,
  projectId: z.string().min(1).max(128).nullable(), categoryId: z.string().min(1).max(128).nullable(),
}).refine((v) => v.startDate <= v.endDate && Date.parse(v.endDate) - Date.parse(v.startDate) <= 365 * 86400000);
export const aiPacketPreviewRequestV1Schema = z
  .strictObject({
    feature: aiFeatureIdV1Schema,
    deviceId: z.string().min(1).max(256),
    period: periodV1Schema.optional(),
    date: isoCalendarDateV1Schema.optional(),
    start: z.iso.datetime().optional(),
    end: z.iso.datetime().optional(),
    basis: reportBasisV1Schema.optional(),
    /** The report filter whose unassigned groups `name-catalog` names. */
    filter: reportFilterV1Schema.optional(),
    expectedRevision: z.number().int().positive(),
  })
  .superRefine((req, ctx) => {
    if (req.filter && req.feature !== "name-catalog") {
      ctx.addIssue({ code: "custom", message: "Only name-catalog previews take a report filter.", path: ["filter"] });
    }
    const hasDate = req.date !== undefined;
    const hasRange = req.start !== undefined || req.end !== undefined;
    if (req.period) {
      if (req.feature !== "range-review" || hasDate || hasRange || !req.basis) {
        ctx.addIssue({ code: "custom", message: "Choose a single review period and basis." });
      }
      return;
    }
    if (hasDate && hasRange) {
      ctx.addIssue({
        code: "custom",
        message: "Provide either date or start/end, not both.",
        path: ["date"],
      });
      return;
    }
    if (!hasDate && (req.start === undefined || req.end === undefined)) {
      ctx.addIssue({
        code: "custom",
        message: "Provide date (YYYY-MM-DD) or both start and end ISO timestamps.",
        path: ["date"],
      });
      return;
    }
    if (req.start !== undefined && req.end !== undefined) {
      validateHalfOpenPair(req.start, req.end, ctx);
    }
  });
export type AiPacketPreviewRequestV1 = z.infer<typeof aiPacketPreviewRequestV1Schema>;

export const aiPacketPreviewResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  previewId: z.uuid(),
  packetHash: z.string().regex(/^[0-9a-f]{64}$/),
  expiresAt: z.iso.datetime(),
  providerId: aiDisplayProviderIdV1Schema.nullable(),
  model: aiModelIdV1Schema.nullable(),
  rememberedApprovalActive: z.boolean(),
  manifest: aiPacketManifestV1Schema,
  packet: aiPacketV1Schema,
});
export type AiPacketPreviewResponseV1 = z.infer<typeof aiPacketPreviewResponseV1Schema>;

export const verifyAiPacketRequestV1Schema = z.strictObject({
  previewId: z.uuid(),
  packetHash: z.string().regex(/^[0-9a-f]{64}$/),
  remember: z.boolean(),
});
export type VerifyAiPacketRequestV1 = z.infer<typeof verifyAiPacketRequestV1Schema>;

export const aiRunLedgerStatusV1Schema = z.enum(["ok", "error", "cancelled"]);
export type AiRunLedgerStatusV1 = z.infer<typeof aiRunLedgerStatusV1Schema>;

/**
 * Strictly metadata-only AI run ledger record.
 * Never stores packet text, AI output text, window titles, URLs, notes, or raw stderr.
 */
export const aiRunLedgerRecordV1Schema = z.strictObject({
  autopilotRunId: z.uuid().optional(),
  trigger: z.enum(["manual", "open", "nightly", "periodic", "cli"]).optional(),
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  feature: aiFeatureIdV1Schema,
  providerId: aiDisplayProviderIdV1Schema,
  providerVersion: z.string().regex(/^[a-zA-Z0-9.+_-]{1,80}$/).nullable(),
  model: aiModelIdV1Schema,
  effort: aiEffortLevelV1Schema,
  promptVersion: z.string().regex(/^[a-zA-Z0-9._-]{1,64}$/),
  policyRevision: z.number().int().positive(),
  packetHash: z.string().regex(/^[0-9a-f]{64}$/),
  packetBytes: z.number().int().min(0),
  approxTokens: z.number().int().min(0),
  disclosedFields: z.array(aiDisclosureFieldKeyV1Schema),
  status: aiRunLedgerStatusV1Schema,
  errorCode: aiRunErrorCodeV1Schema.nullable(),
  outputHash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
  latencyMs: z.number().int().min(0),
  createdAt: z.iso.datetime(),
});
export type AiRunLedgerRecordV1 = z.infer<typeof aiRunLedgerRecordV1Schema>;

export const aiRunsListResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  totalCount: z.number().int().min(0),
  runs: z.array(aiRunLedgerRecordV1Schema),
});
export type AiRunsListResponseV1 = z.infer<typeof aiRunsListResponseV1Schema>;

export const aiRunsClearResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  removedCount: z.number().int().min(0),
});
export type AiRunsClearResponseV1 = z.infer<typeof aiRunsClearResponseV1Schema>;

export function parseAiPolicyResponseV1(input: unknown): AiPolicyResponseV1 {
  return aiPolicyResponseV1Schema.parse(input);
}

export function parsePutAiDisclosurePolicyRequestV1(
  input: unknown,
): PutAiDisclosurePolicyRequestV1 {
  return putAiDisclosurePolicyRequestV1Schema.parse(input);
}

export function parseAiPacketPreviewRequestV1(input: unknown): AiPacketPreviewRequestV1 {
  return aiPacketPreviewRequestV1Schema.parse(input);
}

export function parseAiPacketPreviewResponseV1(input: unknown): AiPacketPreviewResponseV1 {
  return aiPacketPreviewResponseV1Schema.parse(input);
}

export function parseAiRunsListResponseV1(input: unknown): AiRunsListResponseV1 {
  return aiRunsListResponseV1Schema.parse(input);
}

export function parseAiRunsClearResponseV1(input: unknown): AiRunsClearResponseV1 {
  return aiRunsClearResponseV1Schema.parse(input);
}
