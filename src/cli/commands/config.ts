import {
  configSettingKeyV1Schema,
  CONTRACT_VERSION,
  foldGapsUnderSecondsV1Schema,
  ICON_SOURCES,
  iconSourceV1Schema,
  type ConfigSettingKeyV1,
  type ConfigSettingValueSourceV1,
  type IconSourceV1,
} from "../../contracts/index.ts";
import {
  assertLoopbackActivityWatchUrl,
  assertValidTimeZone,
  getPackageVersion,
  isContainerModeEnabled,
  resolveServerConfig,
  toPublicServerConfig,
  type LocalConfigFileData,
  type ServerConfig,
} from "../../server/config.ts";
import {
  ensureSafeParentDirectory,
  readLocalConfigFileIfPresent,
  updateLocalConfigFile,
} from "../../server/configStore.ts";
import { loadSeaEmbeddedClient } from "../../server/embeddedClient.ts";
import {
  CliUsageError,
  formatHostForUrl,
  getBooleanOption,
  resolveCommandDataPaths,
  type CliIo,
} from "../context.ts";
import type { ParsedOptionValue } from "../parser.ts";

type ConfigScalarValue = string | boolean | number;

function isRestartRequiredKey(key: ConfigSettingKeyV1): boolean {
  return key === "reportingTimeZone" || key === "activityWatchUrl";
}

function getEnvVarForKey(key: ConfigSettingKeyV1): string | null {
  switch (key) {
    case "reportingTimeZone":
      return "DAYSPLICE_TIMEZONE";
    case "activityWatchUrl":
      return "DAYSPLICE_AW_URL";
    case "icons.enabled":
      return "DAYSPLICE_ICONS_ENABLED";
    case "icons.fetchOnline":
      return "DAYSPLICE_ICONS_FETCH_ONLINE";
    case "icons.source":
      return "DAYSPLICE_ICONS_SOURCE";
    case "review.foldGapsUnderSeconds":
      return null;
  }
}

function readConfiguredValue(
  fileData: LocalConfigFileData | null,
  key: ConfigSettingKeyV1,
): ConfigScalarValue | null {
  if (fileData === null) {
    return null;
  }
  switch (key) {
    case "reportingTimeZone":
      return fileData.reportingTimeZone ?? null;
    case "activityWatchUrl":
      return fileData.activityWatchUrl ?? null;
    case "icons.enabled":
      return fileData.icons?.enabled ?? null;
    case "icons.fetchOnline":
      return fileData.icons?.fetchOnline ?? null;
    case "icons.source":
      return fileData.icons?.source ?? null;
    case "review.foldGapsUnderSeconds":
      return fileData.review?.foldGapsUnderSeconds ?? null;
  }
}

function readEffectiveValue(serverConfig: ServerConfig, key: ConfigSettingKeyV1): ConfigScalarValue {
  switch (key) {
    case "reportingTimeZone":
      return serverConfig.reportingTimeZone;
    case "activityWatchUrl":
      return serverConfig.activityWatchUrl;
    case "icons.enabled":
      return serverConfig.icons.enabled;
    case "icons.fetchOnline":
      return serverConfig.icons.fetchOnline;
    case "icons.source":
      return serverConfig.icons.source;
    case "review.foldGapsUnderSeconds":
      return serverConfig.review.foldGapsUnderSeconds;
  }
}

function resolveValueSource(
  key: ConfigSettingKeyV1,
  configuredValue: ConfigScalarValue | null,
  env: Readonly<Record<string, string | undefined>>,
): ConfigSettingValueSourceV1 {
  const envName = getEnvVarForKey(key);
  if (envName !== null) {
    const envRaw = env[envName];
    if (envRaw !== undefined && envRaw.trim().length > 0) {
      return "env";
    }
  }
  if (configuredValue !== null) {
    return "config";
  }
  return "default";
}

function parseStrictBooleanSetting(rawValue: string, key: ConfigSettingKeyV1): boolean {
  const normalized = rawValue.trim().toLowerCase();
  if (normalized === "true") {
    return true;
  }
  if (normalized === "false") {
    return false;
  }
  throw new CliUsageError(
    `Invalid boolean value "${rawValue}" for "${key}": expected "true" or "false".`,
  );
}

function parseStrictIconSourceSetting(rawValue: string, key: ConfigSettingKeyV1): IconSourceV1 {
  const parsed = iconSourceV1Schema.safeParse(rawValue.trim().toLowerCase());
  if (!parsed.success) {
    throw new CliUsageError(
      `Invalid value "${rawValue}" for "${key}": expected one of ${ICON_SOURCES.join(", ")}.`,
    );
  }
  return parsed.data;
}

function parseStrictFoldGapsUnderSecondsSetting(rawValue: string, key: ConfigSettingKeyV1): number {
  const trimmed = rawValue.trim();
  const parsed = /^\d+$/.test(trimmed)
    ? foldGapsUnderSecondsV1Schema.safeParse(Number(trimmed))
    : null;
  if (parsed === null || !parsed.success) {
    throw new CliUsageError(
      `Invalid value "${rawValue}" for "${key}": expected a whole number of seconds from 0 to 60.`,
    );
  }
  return parsed.data;
}

function parseSettingKey(rawKey: string | undefined): ConfigSettingKeyV1 {
  const parsed = configSettingKeyV1Schema.safeParse(rawKey);
  if (!parsed.success) {
    throw new CliUsageError(
      `Unknown or non-editable setting key "${rawKey ?? ""}". Allowed keys: ${configSettingKeyV1Schema.options.join(", ")}.`,
    );
  }
  return parsed.data;
}

function validateAndParseSettingValue(
  key: ConfigSettingKeyV1,
  rawValue: string | undefined,
  allowContainerGateway: boolean,
): ConfigScalarValue {
  if (rawValue === undefined || rawValue.trim().length === 0) {
    throw new CliUsageError(`Missing value for setting "${key}".`);
  }
  const trimmed = rawValue.trim();

  switch (key) {
    case "reportingTimeZone":
      try {
        return assertValidTimeZone(trimmed);
      } catch (error: unknown) {
        throw new CliUsageError(error instanceof Error ? error.message : String(error));
      }
    case "activityWatchUrl":
      try {
        return assertLoopbackActivityWatchUrl(trimmed, { allowContainerGateway });
      } catch (error: unknown) {
        throw new CliUsageError(error instanceof Error ? error.message : String(error));
      }
    case "icons.enabled":
    case "icons.fetchOnline":
      return parseStrictBooleanSetting(trimmed, key);
    case "icons.source":
      return parseStrictIconSourceSetting(trimmed, key);
    case "review.foldGapsUnderSeconds":
      return parseStrictFoldGapsUnderSecondsSetting(trimmed, key);
  }
}

function applyKeyUpdate(
  existing: LocalConfigFileData,
  key: ConfigSettingKeyV1,
  value: ConfigScalarValue,
): LocalConfigFileData {
  switch (key) {
    case "reportingTimeZone":
      return { ...existing, reportingTimeZone: String(value) };
    case "activityWatchUrl":
      return { ...existing, activityWatchUrl: String(value) };
    case "icons.enabled":
      return {
        ...existing,
        icons: {
          ...existing.icons,
          enabled: Boolean(value),
        },
      };
    case "icons.fetchOnline":
      return {
        ...existing,
        icons: {
          ...existing.icons,
          fetchOnline: Boolean(value),
        },
      };
    case "icons.source":
      return {
        ...existing,
        icons: {
          ...existing.icons,
          source: value as IconSourceV1,
        },
      };
    case "review.foldGapsUnderSeconds":
      return {
        ...existing,
        review: {
          ...existing.review,
          foldGapsUnderSeconds: Number(value),
        },
      };
  }
}

function applyKeyUnset(
  existing: LocalConfigFileData,
  key: ConfigSettingKeyV1,
): { readonly next: LocalConfigFileData; readonly removed: boolean } {
  switch (key) {
    case "reportingTimeZone": {
      const removed = existing.reportingTimeZone !== undefined;
      const { reportingTimeZone: _removed, ...rest } = existing;
      return { next: rest, removed };
    }
    case "activityWatchUrl": {
      const removed = existing.activityWatchUrl !== undefined;
      const { activityWatchUrl: _removed, ...rest } = existing;
      return { next: rest, removed };
    }
    case "icons.enabled": {
      const removed = existing.icons?.enabled !== undefined;
      if (!removed || existing.icons === undefined) {
        return { next: existing, removed: false };
      }
      const { enabled: _removed, ...restIcons } = existing.icons;
      const { icons: _oldIcons, ...rest } = existing;
      return {
        next: Object.keys(restIcons).length > 0 ? { ...rest, icons: restIcons } : rest,
        removed: true,
      };
    }
    case "icons.fetchOnline": {
      const removed = existing.icons?.fetchOnline !== undefined;
      if (!removed || existing.icons === undefined) {
        return { next: existing, removed: false };
      }
      const { fetchOnline: _removed, ...restIcons } = existing.icons;
      const { icons: _oldIcons, ...rest } = existing;
      return {
        next: Object.keys(restIcons).length > 0 ? { ...rest, icons: restIcons } : rest,
        removed: true,
      };
    }
    case "icons.source": {
      const removed = existing.icons?.source !== undefined;
      if (!removed || existing.icons === undefined) {
        return { next: existing, removed: false };
      }
      const { source: _removed, ...restIcons } = existing.icons;
      const { icons: _oldIcons, ...rest } = existing;
      return {
        next: Object.keys(restIcons).length > 0 ? { ...rest, icons: restIcons } : rest,
        removed: true,
      };
    }
    case "review.foldGapsUnderSeconds": {
      const removed = existing.review?.foldGapsUnderSeconds !== undefined;
      if (!removed || existing.review === undefined) {
        return { next: existing, removed: false };
      }
      const { foldGapsUnderSeconds: _removed, ...restReview } = existing.review;
      const { review: _oldReview, ...rest } = existing;
      return {
        next: Object.keys(restReview).length > 0 ? { ...rest, review: restReview } : rest,
        removed: true,
      };
    }
  }
}

export function runConfigShowCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): number {
  const jsonOutput = getBooleanOption(options, "json");
  const { dataDir, explicitConfigPath, inspected } = resolveCommandDataPaths(options, io);

  let configError: string | null = null;
  let publicConfig: ReturnType<typeof toPublicServerConfig> | null = null;
  try {
    const serverConfig = resolveServerConfig(
      {
        dataDir,
        ...(explicitConfigPath !== undefined ? { localConfigPath: explicitConfigPath } : {}),
      },
      io.env,
      io.cwd,
    );
    publicConfig = toPublicServerConfig(serverConfig);
  } catch (error: unknown) {
    configError = error instanceof Error ? error.message : "Failed to load local configuration.";
  }

  const ok = configError === null && inspected.configPermissionsOk;
  const appVersion = publicConfig?.appVersion ?? getPackageVersion();
  let embeddedClientAssets = false;
  try {
    embeddedClientAssets = loadSeaEmbeddedClient() !== null;
  } catch {
    // Keep default false when SEA embedded manifest cannot be loaded
  }

  const payload = {
    contractVersion: CONTRACT_VERSION,
    appVersion,
    ok,
    configError,
    paths: {
      dataDir: inspected.dataDir,
      dataDirIsSymlink: inspected.dataDirIsSymlink,
      configPath: inspected.configPath,
      databasePath: inspected.databasePath,
      backupsDir: inspected.backupsDir,
      dataDirExists: inspected.dataDirExists,
      configExists: inspected.configExists,
      configPermissionsOk: inspected.configPermissionsOk,
      configPermissionWarning: inspected.configPermissionWarning,
      databaseExists: inspected.databaseExists,
    },
    service:
      publicConfig === null
        ? null
        : {
            host: publicConfig.host,
            port: publicConfig.port,
            containerMode: publicConfig.containerMode,
            serveClient: publicConfig.serveClient,
            embeddedClientAssets,
            clientDistDir: embeddedClientAssets ? "embedded://node-sea" : publicConfig.clientDistDir,
            reportingTimeZone: publicConfig.reportingTimeZone,
            activityWatchUrl: publicConfig.activityWatchUrl,
            hasActivityWatchApiKey: publicConfig.hasActivityWatchApiKey,
            mcpTokenCount: publicConfig.mcpTokenCount,
            mcpProposalTtlMs: publicConfig.mcpProposalTtlMs,
            mcpAllowWriteProposals: publicConfig.mcpAllowWriteProposals,
            icons: publicConfig.icons,
            review: publicConfig.review,
            ai: publicConfig.ai,
            logger: publicConfig.logger,
          },
  };

  if (jsonOutput) {
    io.writeStdout(`${JSON.stringify(payload, null, 2)}\n`);
    return ok ? 0 : 1;
  }

  const lines = [
    `Daysplice configuration (v${payload.appVersion}, contract v${CONTRACT_VERSION})`,
    "",
    "Paths:",
    `  Data directory:    ${payload.paths.dataDir}${payload.paths.dataDirExists ? "" : " (not created yet)"}`,
    `  Config file:       ${payload.paths.configPath}${payload.paths.configExists ? "" : " (not present)"}`,
    `  SQLite database:   ${payload.paths.databasePath}${payload.paths.databaseExists ? "" : " (created on first edit)"}`,
    `  Backups directory: ${payload.paths.backupsDir}`,
  ];

  if (payload.paths.configPermissionWarning !== null) {
    lines.push("", `Warning: ${payload.paths.configPermissionWarning}`);
  }

  if (payload.service !== null) {
    lines.push(
      "",
      "Effective settings (secrets omitted):",
      `  Bind address:      http://${formatHostForUrl(payload.service.host)}:${String(payload.service.port)}${payload.service.containerMode ? " (container mode)" : ""}`,
      `  Serve web UI:      ${payload.service.serveClient ? "yes" : "no (API-only)"}`,
      `  Reporting zone:    ${payload.service.reportingTimeZone}`,
      `  ActivityWatch URL: ${payload.service.activityWatchUrl}`,
      `  AW API key set:    ${payload.service.hasActivityWatchApiKey ? "yes" : "no"}`,
      `  MCP tokens:        ${String(payload.service.mcpTokenCount)}`,
      `  MCP HTTP mode:     ${payload.service.mcpAllowWriteProposals ? "read + UI-approved write proposals" : "read-only"}`,
      `  Proposal TTL:      ${String(payload.service.mcpProposalTtlMs)} ms`,
      `  Icons:             ${payload.service.icons.enabled ? "enabled" : "disabled"} (online fetch: ${payload.service.icons.fetchOnline ? "on" : "off"}, source: ${payload.service.icons.source})`,
      `  Intervals gaps:    ${payload.service.review.foldGapsUnderSeconds === 0 ? "show all Unknown gaps (0s)" : `fold Unknown gaps under ${String(payload.service.review.foldGapsUnderSeconds)}s`}`,
      `  Local AI CLI:      ${payload.service.ai.enabled ? "enabled" : "disabled"} (active: ${payload.service.ai.activeProvider ?? "none"}, timeout: ${String(payload.service.ai.timeoutMs)} ms)`,
    );
  }

  if (payload.configError !== null) {
    lines.push("", `Config error: ${payload.configError}`);
  }

  lines.push("");
  io.writeStdout(lines.join("\n"));
  return ok ? 0 : 1;
}

export function runConfigGetCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  positionals: readonly string[],
  io: CliIo,
): number {
  const key = parseSettingKey(positionals[0]);
  const jsonOutput = getBooleanOption(options, "json");
  const { dataDir, explicitConfigPath, inspected } = resolveCommandDataPaths(options, io);

  if (inspected.dataDirIsSymlink) {
    throw new Error(`Data directory "${inspected.dataDir}" must not be a symbolic link.`);
  }
  if (inspected.configIsSymlink) {
    throw new Error(`Local config file "${inspected.configPath}" must not be a symbolic link.`);
  }

  const fileData = readLocalConfigFileIfPresent(inspected.configPath, { platform: io.platform });
  const serverConfig = resolveServerConfig(
    {
      dataDir,
      ...(explicitConfigPath !== undefined ? { localConfigPath: explicitConfigPath } : {}),
    },
    io.env,
    io.cwd,
  );

  const configuredValue = readConfiguredValue(fileData, key);
  const effectiveValue = readEffectiveValue(serverConfig, key);
  const source = resolveValueSource(key, configuredValue, io.env);

  if (jsonOutput) {
    io.writeStdout(
      `${JSON.stringify(
        {
          contractVersion: CONTRACT_VERSION,
          key,
          value: effectiveValue,
          configuredValue,
          source,
          configPath: inspected.configPath,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }

  io.writeStdout(`${String(effectiveValue)}\n`);
  return 0;
}

export function runConfigSetCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  positionals: readonly string[],
  io: CliIo,
): number {
  const containerMode = isContainerModeEnabled(io.env);
  const key = parseSettingKey(positionals[0]);
  const parsedValue = validateAndParseSettingValue(key, positionals[1], containerMode);
  const jsonOutput = getBooleanOption(options, "json");
  const { dataDir, explicitConfigPath, inspected } = resolveCommandDataPaths(options, io);

  if (inspected.dataDirIsSymlink) {
    throw new Error(`Data directory "${inspected.dataDir}" must not be a symbolic link.`);
  }
  if (inspected.configIsSymlink) {
    throw new Error(`Local config file "${inspected.configPath}" must not be a symbolic link.`);
  }

  const saved = updateLocalConfigFile(
    inspected.configPath,
    (existing) => applyKeyUpdate(existing, key, parsedValue),
    { platform: io.platform, allowContainerGateway: containerMode },
  );

  const serverConfig = resolveServerConfig(
    {
      dataDir,
      ...(explicitConfigPath !== undefined ? { localConfigPath: explicitConfigPath } : {}),
    },
    io.env,
    io.cwd,
  );

  const configuredValue = readConfiguredValue(saved, key);
  const effectiveValue = readEffectiveValue(serverConfig, key);
  const source = resolveValueSource(key, configuredValue, io.env);
  const restartRequired = isRestartRequiredKey(key);

  if (jsonOutput) {
    io.writeStdout(
      `${JSON.stringify(
        {
          contractVersion: CONTRACT_VERSION,
          key,
          value: effectiveValue,
          configuredValue,
          source,
          updated: true,
          restartRequired,
          configPath: inspected.configPath,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }

  const lines = [
    `Updated ${key} = ${String(configuredValue)} in ${inspected.configPath} (mode 0600).`,
  ];
  const envVar = getEnvVarForKey(key);
  if (source === "env" && envVar !== null) {
    lines.push(
      `Note: environment variable ${envVar} currently overrides this setting (effective value: ${String(effectiveValue)}).`,
    );
  }
  if (restartRequired) {
    lines.push("Note: restart any running `daysplice serve` process for startup settings to take effect.");
  }
  io.writeStdout(`${lines.join("\n")}\n`);
  return 0;
}

export function runConfigUnsetCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  positionals: readonly string[],
  io: CliIo,
): number {
  const key = parseSettingKey(positionals[0]);
  const jsonOutput = getBooleanOption(options, "json");
  const { dataDir, explicitConfigPath, inspected } = resolveCommandDataPaths(options, io);

  if (inspected.dataDirIsSymlink) {
    throw new Error(`Data directory "${inspected.dataDir}" must not be a symbolic link.`);
  }
  if (inspected.configIsSymlink) {
    throw new Error(`Local config file "${inspected.configPath}" must not be a symbolic link.`);
  }

  ensureSafeParentDirectory(inspected.configPath, "Config file", {
    create: false,
    platform: io.platform,
  });

  let removed = false;
  if (inspected.configExists) {
    updateLocalConfigFile(
      inspected.configPath,
      (existing) => {
        const result = applyKeyUnset(existing, key);
        removed = result.removed;
        return result.next;
      },
      { platform: io.platform, allowContainerGateway: isContainerModeEnabled(io.env) },
    );
  }

  const serverConfig = resolveServerConfig(
    {
      dataDir,
      ...(explicitConfigPath !== undefined ? { localConfigPath: explicitConfigPath } : {}),
    },
    io.env,
    io.cwd,
  );

  const effectiveValue = readEffectiveValue(serverConfig, key);
  const source = resolveValueSource(key, null, io.env);
  const restartRequired = isRestartRequiredKey(key);

  if (jsonOutput) {
    io.writeStdout(
      `${JSON.stringify(
        {
          contractVersion: CONTRACT_VERSION,
          key,
          value: effectiveValue,
          configuredValue: null,
          source,
          removed,
          restartRequired,
          configPath: inspected.configPath,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }

  const lines = [
    removed
      ? `Removed ${key} from ${inspected.configPath} (effective value: ${String(effectiveValue)}, source: ${source}).`
      : `Setting ${key} was not set in ${inspected.configPath} (effective value: ${String(effectiveValue)}, source: ${source}).`,
  ];
  if (removed && restartRequired) {
    lines.push("Note: restart any running `daysplice serve` process for startup settings to take effect.");
  }
  io.writeStdout(`${lines.join("\n")}\n`);
  return 0;
}
