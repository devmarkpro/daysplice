import { CONTRACT_VERSION } from "../../contracts/index.ts";
import {
  getPackageVersion,
  resolveServerConfig,
  toPublicServerConfig,
} from "../../server/config.ts";
import { loadSeaEmbeddedClient } from "../../server/embeddedClient.ts";
import {
  formatHostForUrl,
  getBooleanOption,
  resolveCommandDataPaths,
  type CliIo,
} from "../context.ts";
import type { ParsedOptionValue } from "../parser.ts";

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
            serveClient: publicConfig.serveClient,
            embeddedClientAssets,
            clientDistDir: embeddedClientAssets ? "embedded://node-sea" : publicConfig.clientDistDir,
            reportingTimeZone: publicConfig.reportingTimeZone,
            activityWatchUrl: publicConfig.activityWatchUrl,
            hasActivityWatchApiKey: publicConfig.hasActivityWatchApiKey,
            mcpTokenCount: publicConfig.mcpTokenCount,
            mcpProposalTtlMs: publicConfig.mcpProposalTtlMs,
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
      `  Bind address:      http://${formatHostForUrl(payload.service.host)}:${String(payload.service.port)}`,
      `  Serve web UI:      ${payload.service.serveClient ? "yes" : "no (API-only)"}`,
      `  Reporting zone:    ${payload.service.reportingTimeZone}`,
      `  ActivityWatch URL: ${payload.service.activityWatchUrl}`,
      `  AW API key set:    ${payload.service.hasActivityWatchApiKey ? "yes" : "no"}`,
      `  MCP tokens:        ${String(payload.service.mcpTokenCount)}`,
      `  Proposal TTL:      ${String(payload.service.mcpProposalTtlMs)} ms`,
    );
  }

  if (payload.configError !== null) {
    lines.push("", `Config error: ${payload.configError}`);
  }

  lines.push("");
  io.writeStdout(lines.join("\n"));
  return ok ? 0 : 1;
}
