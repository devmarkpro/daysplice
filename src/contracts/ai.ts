import { z } from "zod";
import { CONTRACT_VERSION } from "./version.ts";

export const AI_ENDPOINT_PREFIX = "/api/v1/ai" as const;
export const AI_PROVIDERS_ENDPOINT_PATH = "/api/v1/ai/providers" as const;

export const AI_PROVIDER_IDS = ["claude", "codex", "agy", "opencode"] as const;
export const aiProviderIdV1Schema = z.enum(AI_PROVIDER_IDS);
export type AiProviderIdV1 = z.infer<typeof aiProviderIdV1Schema>;

export const AI_DISPLAY_PROVIDER_IDS = ["claude", "codex", "agy", "opencode", "demo"] as const;
export const aiDisplayProviderIdV1Schema = z.enum(AI_DISPLAY_PROVIDER_IDS);
export type AiDisplayProviderIdV1 = z.infer<typeof aiDisplayProviderIdV1Schema>;

export const AI_PROVIDER_TRANSPORTS = ["cli", "demo"] as const;
export const aiProviderTransportV1Schema = z.enum(AI_PROVIDER_TRANSPORTS);
export type AiProviderTransportV1 = z.infer<typeof aiProviderTransportV1Schema>;

export const AI_EFFORT_LEVELS = ["default", "low", "medium", "high", "max"] as const;
export const aiEffortLevelV1Schema = z.enum(AI_EFFORT_LEVELS);
export type AiEffortLevelV1 = z.infer<typeof aiEffortLevelV1Schema>;

export const AI_RUN_PRIORITIES = ["interactive", "background"] as const;
export const aiRunPriorityV1Schema = z.enum(AI_RUN_PRIORITIES);
export type AiRunPriorityV1 = z.infer<typeof aiRunPriorityV1Schema>;

export const AI_RUN_ERROR_CODES = [
  "not-installed",
  "not-authenticated",
  "unsupported-version",
  "rate-limited",
  "timeout",
  "cancelled",
  "output-too-large",
  "invalid-output",
  "policy-violation",
  "provider-error",
] as const;
export const aiRunErrorCodeV1Schema = z.enum(AI_RUN_ERROR_CODES);
export type AiRunErrorCodeV1 = z.infer<typeof aiRunErrorCodeV1Schema>;

export const AI_PROVIDER_STATUS_KINDS = [
  "ready",
  "not-installed",
  "unsupported-version",
  "error",
  "demo",
] as const;
export const aiProviderStatusKindV1Schema = z.enum(AI_PROVIDER_STATUS_KINDS);
export type AiProviderStatusKindV1 = z.infer<typeof aiProviderStatusKindV1Schema>;

export const AI_PROVIDER_COMMAND_SOURCES = ["path", "config", "missing", "demo"] as const;
export const aiProviderCommandSourceV1Schema = z.enum(AI_PROVIDER_COMMAND_SOURCES);
export type AiProviderCommandSourceV1 = z.infer<typeof aiProviderCommandSourceV1Schema>;

export const AI_DEFAULT_TIMEOUT_MS = 120_000;
export const AI_MIN_TIMEOUT_MS = 5_000;
export const AI_MAX_TIMEOUT_MS = 300_000;
export const AI_MAX_STDOUT_BYTES = 1_048_576; // 1 MiB
export const AI_MAX_STDERR_BYTES = 65_536; // 64 KiB
export const AI_RUN_QUEUE_MAX_ACTIVE = 1;
export const AI_RUN_QUEUE_MAX_QUEUED = 3;

/**
 * Safe model identifier: starts with an ASCII alphanumeric character so it can never be
 * interpreted as a CLI flag (`-...`), and contains only safe model identifier characters.
 */
export const aiModelIdV1Schema = z
  .string()
  .min(1)
  .max(120)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/#-]{0,119}$/);
export type AiModelIdV1 = z.infer<typeof aiModelIdV1Schema>;

export interface DefaultAiProviderCatalogEntryV1 {
  readonly id: AiProviderIdV1;
  readonly label: string;
  readonly defaultExecutableName: string;
  readonly allowedModels: readonly string[];
  readonly allowedEfforts: readonly AiEffortLevelV1[];
}

export const DEFAULT_AI_PROVIDER_CATALOG_V1: Readonly<
  Record<AiProviderIdV1, DefaultAiProviderCatalogEntryV1>
> = {
  claude: {
    id: "claude",
    label: "Claude Code",
    defaultExecutableName: "claude",
    allowedModels: ["default", "sonnet", "opus", "haiku"],
    allowedEfforts: ["default", "low", "medium", "high", "max"],
  },
  codex: {
    id: "codex",
    label: "OpenAI Codex",
    defaultExecutableName: "codex",
    allowedModels: ["default", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-5.4", "gpt-5.4-mini", "gpt-5.3-codex", "o4-mini"],
    allowedEfforts: ["default", "low", "medium", "high", "max"],
  },
  agy: {
    id: "agy",
    label: "Antigravity",
    defaultExecutableName: "agy",
    allowedModels: ["default", "gemini-2.5-pro", "gemini-2.5-flash"],
    allowedEfforts: ["default", "low", "medium", "high", "max"],
  },
  opencode: {
    id: "opencode",
    label: "OpenCode",
    defaultExecutableName: "opencode",
    allowedModels: ["default"],
    allowedEfforts: ["default"],
  },
};

export function buildAiProviderTestEndpointPath(providerId: AiProviderIdV1): string {
  return `${AI_PROVIDERS_ENDPOINT_PATH}/${providerId}/test`;
}

export const aiRunErrorV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  code: aiRunErrorCodeV1Schema,
  providerId: aiDisplayProviderIdV1Schema,
  message: z.string().min(1).max(400),
  guidance: z.string().min(1).max(600),
  retryable: z.boolean(),
});
export type AiRunErrorV1 = z.infer<typeof aiRunErrorV1Schema>;

export const aiProviderPreferenceV1Schema = z.strictObject({
  model: aiModelIdV1Schema,
  effort: aiEffortLevelV1Schema,
});
export type AiProviderPreferenceV1 = z.infer<typeof aiProviderPreferenceV1Schema>;

export const partialAiProviderPreferenceV1Schema = z.strictObject({
  model: aiModelIdV1Schema.optional(),
  effort: aiEffortLevelV1Schema.optional(),
});
export type PartialAiProviderPreferenceV1 = z.infer<typeof partialAiProviderPreferenceV1Schema>;

export const aiProviderPreferencesMapV1Schema = z.strictObject({
  claude: aiProviderPreferenceV1Schema,
  codex: aiProviderPreferenceV1Schema,
  agy: aiProviderPreferenceV1Schema,
  opencode: aiProviderPreferenceV1Schema,
});
export type AiProviderPreferencesMapV1 = z.infer<typeof aiProviderPreferencesMapV1Schema>;

export const DEFAULT_AI_PROVIDER_SETTINGS_V1 = {
  enabled: false,
  activeProvider: null,
  timeoutMs: AI_DEFAULT_TIMEOUT_MS,
  providers: {
    claude: { model: "default", effort: "default" },
    codex: { model: "default", effort: "default" },
    agy: { model: "default", effort: "default" },
    opencode: { model: "default", effort: "default" },
  },
} as const satisfies AiProviderSettingsV1;

export const aiProviderSettingsV1Schema = z.strictObject({
  enabled: z.boolean(),
  activeProvider: aiProviderIdV1Schema.nullable(),
  timeoutMs: z.number().int().min(AI_MIN_TIMEOUT_MS).max(AI_MAX_TIMEOUT_MS),
  providers: aiProviderPreferencesMapV1Schema,
});
export type AiProviderSettingsV1 = z.infer<typeof aiProviderSettingsV1Schema>;

export const patchAiProviderSettingsRequestV1Schema = z
  .strictObject({
    enabled: z.boolean().optional(),
    activeProvider: aiProviderIdV1Schema.nullable().optional(),
    timeoutMs: z.number().int().min(AI_MIN_TIMEOUT_MS).max(AI_MAX_TIMEOUT_MS).optional(),
    providers: z
      .strictObject({
        claude: partialAiProviderPreferenceV1Schema.optional(),
        codex: partialAiProviderPreferenceV1Schema.optional(),
        agy: partialAiProviderPreferenceV1Schema.optional(),
        opencode: partialAiProviderPreferenceV1Schema.optional(),
      })
      .optional(),
  })
  .refine(
    (value) => {
      if (
        value.enabled !== undefined ||
        value.activeProvider !== undefined ||
        value.timeoutMs !== undefined
      ) {
        return true;
      }
      if (value.providers === undefined) {
        return false;
      }
      return AI_PROVIDER_IDS.some((id) => {
        const entry = value.providers?.[id];
        return entry !== undefined && (entry.model !== undefined || entry.effort !== undefined);
      });
    },
    {
      message: "At least one editable AI provider setting must be provided.",
    },
  );
export type PatchAiProviderSettingsRequestV1 = z.infer<
  typeof patchAiProviderSettingsRequestV1Schema
>;

export const testAiProviderRequestV1Schema = z.strictObject({
  model: aiModelIdV1Schema.optional(),
  effort: aiEffortLevelV1Schema.optional(),
});
export type TestAiProviderRequestV1 = z.infer<typeof testAiProviderRequestV1Schema>;

export const aiProviderStatusV1Schema = z.strictObject({
  id: aiDisplayProviderIdV1Schema,
  label: z.string().min(1),
  transport: aiProviderTransportV1Schema,
  status: aiProviderStatusKindV1Schema,
  available: z.boolean(),
  version: z.string().min(1).nullable(),
  commandSource: aiProviderCommandSourceV1Schema,
  hasCustomExecutablePath: z.boolean(),
  flagsVerified: z.boolean(),
  missingFlags: z.array(z.string().min(1)),
  allowedModels: z.array(aiModelIdV1Schema).min(1),
  allowedEfforts: z.array(aiEffortLevelV1Schema).min(1),
  error: aiRunErrorV1Schema.nullable(),
});
export type AiProviderStatusV1 = z.infer<typeof aiProviderStatusV1Schema>;

export const aiRunQueueStatusV1Schema = z.strictObject({
  activeCount: z.number().int().min(0),
  queuedCount: z.number().int().min(0),
  maxQueued: z.number().int().min(1),
});
export type AiRunQueueStatusV1 = z.infer<typeof aiRunQueueStatusV1Schema>;

export const aiProvidersResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  mode: z.enum(["live", "demo"]),
  demoPreference: aiProviderPreferenceV1Schema.optional(),
  settings: aiProviderSettingsV1Schema,
  providers: z.array(aiProviderStatusV1Schema).min(1),
  queue: aiRunQueueStatusV1Schema,
  checkedAt: z.iso.datetime(),
});
export type AiProvidersResponseV1 = z.infer<typeof aiProvidersResponseV1Schema>;

export const aiRunEnvelopeV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  runId: z.string().min(1),
  providerId: aiDisplayProviderIdV1Schema,
  transport: aiProviderTransportV1Schema,
  providerVersion: z.string().min(1).nullable(),
  model: aiModelIdV1Schema,
  effort: aiEffortLevelV1Schema,
  priority: aiRunPriorityV1Schema,
  status: z.enum(["ok", "error"]),
  latencyMs: z.number().int().min(0),
  completedAt: z.iso.datetime(),
  error: aiRunErrorV1Schema.nullable(),
});
export type AiRunEnvelopeV1 = z.infer<typeof aiRunEnvelopeV1Schema>;

export const aiSyntheticPingOutputV1Schema = z.strictObject({
  ok: z.literal(true),
});
export type AiSyntheticPingOutputV1 = z.infer<typeof aiSyntheticPingOutputV1Schema>;

export const aiProviderTestResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  ok: z.boolean(),
  providerId: aiDisplayProviderIdV1Schema,
  transport: aiProviderTransportV1Schema,
  providerVersion: z.string().min(1).nullable(),
  model: aiModelIdV1Schema,
  effort: aiEffortLevelV1Schema,
  latencyMs: z.number().int().min(0),
  checkedAt: z.iso.datetime(),
  syntheticPingOnly: z.literal(true),
  error: aiRunErrorV1Schema.nullable(),
});
export type AiProviderTestResponseV1 = z.infer<typeof aiProviderTestResponseV1Schema>;

export function parseAiRunErrorV1(input: unknown): AiRunErrorV1 {
  return aiRunErrorV1Schema.parse(input);
}

export function parseAiProvidersResponseV1(input: unknown): AiProvidersResponseV1 {
  return aiProvidersResponseV1Schema.parse(input);
}

export function parsePatchAiProviderSettingsRequestV1(
  input: unknown,
): PatchAiProviderSettingsRequestV1 {
  return patchAiProviderSettingsRequestV1Schema.parse(input);
}

export function parseTestAiProviderRequestV1(input: unknown): TestAiProviderRequestV1 {
  return testAiProviderRequestV1Schema.parse(input);
}

export function parseAiProviderTestResponseV1(input: unknown): AiProviderTestResponseV1 {
  return aiProviderTestResponseV1Schema.parse(input);
}

export function parseAiRunEnvelopeV1(input: unknown): AiRunEnvelopeV1 {
  return aiRunEnvelopeV1Schema.parse(input);
}
