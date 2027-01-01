import { z } from "zod";
import { iconSourceV1Schema } from "./settings.ts";
import { CONTRACT_VERSION } from "./version.ts";

export const ICON_SITE_ENDPOINT_PREFIX = "/api/v1/icons/site" as const;
export const ICON_APP_ENDPOINT_PREFIX = "/api/v1/icons/app" as const;
export const ICON_CACHE_ENDPOINT_PATH = "/api/v1/icons/cache" as const;
export const ICON_CACHE_REFRESH_ENDPOINT_PATH = "/api/v1/icons/cache/refresh" as const;

export const iconCacheRefreshScopeV1Schema = z.enum(["all", "site", "app"]);
export type IconCacheRefreshScopeV1 = z.infer<typeof iconCacheRefreshScopeV1Schema>;

export const iconCacheStatusResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  enabled: z.boolean(),
  fetchOnline: z.boolean(),
  source: iconSourceV1Schema,
  cacheVersion: z.number().int().min(0),
  cacheDir: z.string().min(1),
  entryCount: z.number().int().min(0),
  negativeEntryCount: z.number().int().min(0),
  totalBytes: z.number().int().min(0),
  maxEntries: z.number().int().min(1),
  maxBytes: z.number().int().min(1),
  lastRefreshedAt: z.iso.datetime().nullable(),
});
export type IconCacheStatusResponseV1 = z.infer<typeof iconCacheStatusResponseV1Schema>;

export const iconCacheRefreshRequestV1Schema = z
  .strictObject({
    scope: iconCacheRefreshScopeV1Schema.default("all"),
    domain: z.string().trim().min(1).max(253).optional(),
    app: z.string().trim().min(1).max(128).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.scope === "all") {
      if (value.domain !== undefined || value.app !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: 'Refresh scope "all" must not specify domain or app.',
        });
      }
      return;
    }
    if (value.scope === "site") {
      if (value.domain === undefined || value.app !== undefined) {
        ctx.addIssue({
          code: "custom",
          message: 'Refresh scope "site" requires domain and must not specify app.',
        });
      }
      return;
    }
    if (value.app === undefined || value.domain !== undefined) {
      ctx.addIssue({
        code: "custom",
        message: 'Refresh scope "app" requires app and must not specify domain.',
      });
    }
  });
export type IconCacheRefreshRequestV1 = z.infer<typeof iconCacheRefreshRequestV1Schema>;

export const iconCacheRefreshResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  scope: iconCacheRefreshScopeV1Schema,
  refreshedCount: z.number().int().min(0),
  failedCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  status: iconCacheStatusResponseV1Schema,
});
export type IconCacheRefreshResponseV1 = z.infer<typeof iconCacheRefreshResponseV1Schema>;

export const iconCacheClearResponseV1Schema = z.strictObject({
  contractVersion: z.literal(CONTRACT_VERSION),
  removedCount: z.number().int().min(0),
  status: iconCacheStatusResponseV1Schema,
});
export type IconCacheClearResponseV1 = z.infer<typeof iconCacheClearResponseV1Schema>;

export function parseIconCacheStatusResponseV1(input: unknown): IconCacheStatusResponseV1 {
  return iconCacheStatusResponseV1Schema.parse(input);
}

export function parseIconCacheRefreshRequestV1(input: unknown): IconCacheRefreshRequestV1 {
  return iconCacheRefreshRequestV1Schema.parse(input);
}

export function parseIconCacheRefreshResponseV1(input: unknown): IconCacheRefreshResponseV1 {
  return iconCacheRefreshResponseV1Schema.parse(input);
}

export function parseIconCacheClearResponseV1(input: unknown): IconCacheClearResponseV1 {
  return iconCacheClearResponseV1Schema.parse(input);
}
