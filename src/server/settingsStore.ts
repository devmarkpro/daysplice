import fs from "node:fs";
import {
  DEFAULT_ICON_SETTINGS_V1,
  DEFAULT_REVIEW_SETTINGS_V1,
  type AppSettingsV1,
  type PartialIconSettingsV1,
  type PartialReviewSettingsV1,
  type PatchSettingsRequestV1,
  type SettingsPathsSummaryV1,
} from "../contracts/index.ts";
import {
  applyIconSettingsPrecedence,
  applyReviewSettingsPrecedence,
  type ServerConfig,
} from "./config.ts";
import {
  inspectOwnerOnlyConfigPaths,
  readLocalConfigFileIfPresent,
  updateLocalConfigFileAsync,
} from "./configStore.ts";

export interface RuntimeSettingsStore {
  getSettings(): AppSettingsV1;
  updateSettings(patch: PatchSettingsRequestV1): Promise<AppSettingsV1>;
  inspectPaths(): SettingsPathsSummaryV1;
}

function readConfigFileSignature(configPath: string): string {
  try {
    const stat = fs.lstatSync(configPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      return "unsafe";
    }
    return `${String(stat.mtimeMs)}:${String(stat.size)}:${String(stat.ino)}`;
  } catch {
    return "missing";
  }
}

export function createFileSettingsStore(
  config: ServerConfig,
  options: { readonly platform?: NodeJS.Platform | undefined } = {},
): RuntimeSettingsStore {
  const pinnedIconOverrides: PartialIconSettingsV1 = { ...config.iconOverrides };
  const pinnedReviewOverrides: PartialReviewSettingsV1 = { ...config.reviewOverrides };
  let current: AppSettingsV1 = {
    icons: applyIconSettingsPrecedence(pinnedIconOverrides, config.icons),
    review: applyReviewSettingsPrecedence(pinnedReviewOverrides, config.review),
  };
  let lastSignature: string | null = null;

  function syncFromDiskIfChanged(): void {
    const signature = readConfigFileSignature(config.configPath);
    if (signature === lastSignature) {
      return;
    }

    if (signature === "unsafe") {
      // Never follow symlinks or trust non-regular files; inspectPaths() surfaces the warning.
      return;
    }

    if (signature === "missing") {
      current = {
        icons: applyIconSettingsPrecedence(pinnedIconOverrides, undefined),
        review: applyReviewSettingsPrecedence(pinnedReviewOverrides, undefined),
      };
      lastSignature = signature;
      return;
    }

    try {
      const fileData = readLocalConfigFileIfPresent(config.configPath, {
        platform: options.platform,
      });
      current = {
        icons: applyIconSettingsPrecedence(pinnedIconOverrides, fileData?.icons),
        review: applyReviewSettingsPrecedence(pinnedReviewOverrides, fileData?.review),
      };
      lastSignature = signature;
    } catch {
      // Preserve last valid in-memory settings if config.json became temporarily unreadable or invalid
    }
  }

  // Always hydrate from the latest on-disk config.json at store creation so service.restart()
  // picks up preferences saved prior to restart while preserving overrides > env > config > defaults.
  syncFromDiskIfChanged();

  return {
    getSettings(): AppSettingsV1 {
      syncFromDiskIfChanged();
      return {
        icons: { ...current.icons },
        review: { ...current.review },
      };
    },

    async updateSettings(patch: PatchSettingsRequestV1): Promise<AppSettingsV1> {
      syncFromDiskIfChanged();
      const saved = await updateLocalConfigFileAsync(
        config.configPath,
        (existing) => {
          const mergedIcons: {
            enabled?: boolean;
            fetchOnline?: boolean;
            source?: PartialIconSettingsV1["source"];
          } = {};
          const nextEnabled = patch.icons?.enabled ?? existing.icons?.enabled;
          if (nextEnabled !== undefined) {
            mergedIcons.enabled = nextEnabled;
          }
          const nextFetchOnline = patch.icons?.fetchOnline ?? existing.icons?.fetchOnline;
          if (nextFetchOnline !== undefined) {
            mergedIcons.fetchOnline = nextFetchOnline;
          }
          const nextSource = patch.icons?.source ?? existing.icons?.source;
          if (nextSource !== undefined) {
            mergedIcons.source = nextSource;
          }
          const nextFoldGapsUnderSeconds =
            patch.review?.foldGapsUnderSeconds ?? existing.review?.foldGapsUnderSeconds;
          return {
            ...existing,
            ...(Object.keys(mergedIcons).length > 0
              ? { icons: mergedIcons as PartialIconSettingsV1 }
              : {}),
            ...(nextFoldGapsUnderSeconds !== undefined
              ? { review: { foldGapsUnderSeconds: nextFoldGapsUnderSeconds } }
              : {}),
          };
        },
        { platform: options.platform, allowContainerGateway: config.containerMode },
      );

      current = {
        icons: applyIconSettingsPrecedence(pinnedIconOverrides, saved.icons),
        review: applyReviewSettingsPrecedence(pinnedReviewOverrides, saved.review),
      };
      // Invalidate signature so a concurrent CLI write right after lock release is always picked up on next read
      lastSignature = null;
      return {
        icons: { ...current.icons },
        review: { ...current.review },
      };
    },

    inspectPaths(): SettingsPathsSummaryV1 {
      const inspected = inspectOwnerOnlyConfigPaths({
        dataDir: config.dataDir,
        configPath: config.configPath,
        platform: options.platform,
      });
      return {
        dataDir: inspected.dataDir,
        configPath: inspected.configPath,
        databasePath: inspected.databasePath,
        backupsDir: inspected.backupsDir,
        configExists: inspected.configExists,
        configPermissionsOk: inspected.configPermissionsOk,
        configPermissionWarning: inspected.configPermissionWarning,
        databaseExists: inspected.databaseExists,
      };
    },
  };
}

const DEFAULT_MEMORY_SETTINGS_PATHS: SettingsPathsSummaryV1 = {
  dataDir: "/memory/daysplice",
  configPath: "/memory/daysplice/config.json",
  databasePath: "/memory/daysplice/daysplice.sqlite",
  backupsDir: "/memory/daysplice/backups",
  configExists: false,
  configPermissionsOk: true,
  configPermissionWarning: null,
  databaseExists: false,
};

export function createInMemorySettingsStore(
  initial?: Partial<AppSettingsV1>,
  paths?: SettingsPathsSummaryV1,
): RuntimeSettingsStore {
  const resolvedPaths = paths ?? DEFAULT_MEMORY_SETTINGS_PATHS;
  let current: AppSettingsV1 = {
    icons: { ...(initial?.icons ?? DEFAULT_ICON_SETTINGS_V1) },
    review: { ...(initial?.review ?? DEFAULT_REVIEW_SETTINGS_V1) },
  };
  let configExists = resolvedPaths.configExists;

  return {
    getSettings(): AppSettingsV1 {
      return {
        icons: { ...current.icons },
        review: { ...current.review },
      };
    },
    async updateSettings(patch: PatchSettingsRequestV1): Promise<AppSettingsV1> {
      current = {
        icons: {
          enabled: patch.icons?.enabled ?? current.icons.enabled,
          fetchOnline: patch.icons?.fetchOnline ?? current.icons.fetchOnline,
          source: patch.icons?.source ?? current.icons.source,
        },
        review: {
          foldGapsUnderSeconds:
            patch.review?.foldGapsUnderSeconds ?? current.review.foldGapsUnderSeconds,
        },
      };
      configExists = true;
      return {
        icons: { ...current.icons },
        review: { ...current.review },
      };
    },
    inspectPaths(): SettingsPathsSummaryV1 {
      return {
        ...resolvedPaths,
        configExists,
      };
    },
  };
}
