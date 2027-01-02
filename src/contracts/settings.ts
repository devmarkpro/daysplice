import { z } from "zod";
import { CONTRACT_VERSION } from "./version.ts";

export const SETTINGS_ENDPOINT_PATH = "/api/v1/settings" as const;

export const ICON_SOURCES = ["auto", "duckduckgo", "google"] as const;
export const iconSourceV1Schema = z.enum(ICON_SOURCES);
export type IconSourceV1 = z.infer<typeof iconSourceV1Schema>;

export const DEFAULT_ICON_SETTINGS_V1 = {
  enabled: true,
  fetchOnline: true,
  source: "auto",
} as const satisfies IconSettingsV1;

export const iconSettingsV1Schema = z.strictObject({
  enabled: z.boolean(),
  fetchOnline: z.boolean(),
  source: iconSourceV1Schema,
});
export type IconSettingsV1 = z.infer<typeof iconSettingsV1Schema>;

export const partialIconSettingsV1Schema = z.strictObject({
  enabled: z.boolean().optional(),
  fetchOnline: z.boolean().optional(),
  source: iconSourceV1Schema.optional(),
});
export type PartialIconSettingsV1 = z.infer<typeof partialIconSettingsV1Schema>;

export const MIN_FOLD_GAPS_UNDER_SECONDS = 0;
export const MAX_FOLD_GAPS_UNDER_SECONDS = 60;
export const DEFAULT_FOLD_GAPS_UNDER_SECONDS = 1;
export const FOLD_GAPS_UNDER_SECONDS_ERROR =
  "Fold Unknown gaps shorter than must be a whole number of seconds from 0 to 60.";

export const foldGapsUnderSecondsV1Schema = z
  .number({ message: FOLD_GAPS_UNDER_SECONDS_ERROR })
  .int({ message: FOLD_GAPS_UNDER_SECONDS_ERROR })
  .min(MIN_FOLD_GAPS_UNDER_SECONDS, { message: FOLD_GAPS_UNDER_SECONDS_ERROR })
  .max(MAX_FOLD_GAPS_UNDER_SECONDS, { message: FOLD_GAPS_UNDER_SECONDS_ERROR });

export const DEFAULT_REVIEW_SETTINGS_V1 = {
  foldGapsUnderSeconds: DEFAULT_FOLD_GAPS_UNDER_SECONDS,
} as const satisfies ReviewSettingsV1;

export const reviewSettingsV1Schema = z.strictObject({
  foldGapsUnderSeconds: foldGapsUnderSecondsV1Schema,
});
export type ReviewSettingsV1 = z.infer<typeof reviewSettingsV1Schema>;

export const partialReviewSettingsV1Schema = z.strictObject({
  foldGapsUnderSeconds: foldGapsUnderSecondsV1Schema.optional(),
});
export type PartialReviewSettingsV1 = z.infer<typeof partialReviewSettingsV1Schema>;

export const appSettingsV1Schema = z.strictObject({
  icons: iconSettingsV1Schema,
  /** Defaults to the built-in review settings so a newer client can read an older v1 payload. */
  review: reviewSettingsV1Schema.default(() => ({ ...DEFAULT_REVIEW_SETTINGS_V1 })),
});
export type AppSettingsV1 = z.infer<typeof appSettingsV1Schema>;

export const patchSettingsRequestV1Schema = z
  .strictObject({
    icons: partialIconSettingsV1Schema.optional(),
    review: partialReviewSettingsV1Schema.optional(),
  })
  .refine(
    (value) =>
      (value.icons !== undefined &&
        (value.icons.enabled !== undefined ||
          value.icons.fetchOnline !== undefined ||
          value.icons.source !== undefined)) ||
      value.review?.foldGapsUnderSeconds !== undefined,
    {
      message: "At least one editable setting field must be provided.",
    },
  );
export type PatchSettingsRequestV1 = z.infer<typeof patchSettingsRequestV1Schema>;

export const settingsPathsSummaryV1Schema = z.strictObject({
  dataDir: z.string().min(1),
  configPath: z.string().min(1),
  databasePath: z.string().min(1),
  backupsDir: z.string().min(1),
  configExists: z.boolean(),
  configPermissionsOk: z.boolean(),
  configPermissionWarning: z.string().nullable(),
  databaseExists: z.boolean(),
});
export type SettingsPathsSummaryV1 = z.infer<typeof settingsPathsSummaryV1Schema>;

export const settingsServiceSummaryV1Schema = z.strictObject({
  appVersion: z.string().min(1),
  host: z.string().min(1),
  port: z.number().int().min(0).max(65535),
  reportingTimeZone: z.string().min(1),
  activityWatchUrl: z.string().min(1),
  hasActivityWatchApiKey: z.boolean(),
  mcpTokenCount: z.number().int().min(0),
  mcpProposalTtlMs: z.number().int().min(0),
  serveClient: z.boolean(),
});
export type SettingsServiceSummaryV1 = z.infer<typeof settingsServiceSummaryV1Schema>;

export const settingsResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  settings: appSettingsV1Schema,
  service: settingsServiceSummaryV1Schema,
  paths: settingsPathsSummaryV1Schema,
});
export type SettingsResponseV1 = z.infer<typeof settingsResponseV1Schema>;

export const CONFIG_SETTING_KEYS = [
  "reportingTimeZone",
  "activityWatchUrl",
  "icons.enabled",
  "icons.fetchOnline",
  "icons.source",
  "review.foldGapsUnderSeconds",
] as const;
export const configSettingKeyV1Schema = z.enum(CONFIG_SETTING_KEYS);
export type ConfigSettingKeyV1 = z.infer<typeof configSettingKeyV1Schema>;

export const configSettingValueSourceV1Schema = z.enum(["config", "env", "default"]);
export type ConfigSettingValueSourceV1 = z.infer<typeof configSettingValueSourceV1Schema>;

export function parseSettingsResponseV1(input: unknown): SettingsResponseV1 {
  return settingsResponseV1Schema.parse(input);
}

export function parsePatchSettingsRequestV1(input: unknown): PatchSettingsRequestV1 {
  return patchSettingsRequestV1Schema.parse(input);
}

export function getPatchSettingsValidationMessage(
  error: z.ZodError,
  fallback: string,
): string {
  const isFoldGapsRangeIssue =
    error.issues.length > 0 &&
    error.issues.every(
      (issue) => issue.path[0] === "review" && issue.path[1] === "foldGapsUnderSeconds",
    );
  return isFoldGapsRangeIssue ? FOLD_GAPS_UNDER_SECONDS_ERROR : fallback;
}
