import { CONTRACT_VERSION } from "../../contracts/index.ts";
import { createActivityWatchAdapter } from "../../server/activitywatch/index.ts";
import {
  assertLoopbackActivityWatchUrl,
  isContainerModeEnabled,
  resolveLoopbackProbeHost,
  resolveServerConfig,
  toPublicServerConfig,
  type ActivityWatchAdapterConfig,
} from "../../server/config.ts";
import {
  CliUsageError,
  formatHostForUrl,
  getBooleanOption,
  getIntOption,
  getStringOption,
  nonEmptyString,
  resolveCommandDataPaths,
  sanitizeTerminalText,
  type CliIo,
} from "../context.ts";
import { assertCliLoopbackUrl, probeDayspliceService } from "../httpClient.ts";
import type { ParsedOptionValue } from "../parser.ts";

const DEFAULT_STATUS_TIMEOUT_MS = 3_000;

export async function runStatusCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): Promise<number> {
  const jsonOutput = getBooleanOption(options, "json");
  const timeoutMs = getIntOption(options, "timeout") ?? DEFAULT_STATUS_TIMEOUT_MS;

  // Validate explicit CLI URLs before reading any local config files
  const containerMode = isContainerModeEnabled(io.env);
  const explicitUrl = nonEmptyString(getStringOption(options, "url"));
  const explicitAwUrl = nonEmptyString(getStringOption(options, "aw-url"));
  try {
    if (explicitUrl !== undefined) {
      assertCliLoopbackUrl(explicitUrl, "Daysplice service URL");
    }
    if (explicitAwUrl !== undefined) {
      assertLoopbackActivityWatchUrl(explicitAwUrl, { allowContainerGateway: containerMode });
    }
  } catch (error: unknown) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }

  const { dataDir, explicitConfigPath, inspected } = resolveCommandDataPaths(options, io);

  let configError: string | null = null;
  let reportingTimeZone: string | null = null;
  let mcpTokenCount = 0;
  let defaultServiceUrl = "http://127.0.0.1:43110";
  let defaultAwUrl = "http://127.0.0.1:5600";
  let awApiKey: string | undefined;
  let awAdapterConfig: ActivityWatchAdapterConfig | undefined;

  try {
    const resolved = resolveServerConfig(
      {
        dataDir,
        ...(explicitConfigPath !== undefined ? { localConfigPath: explicitConfigPath } : {}),
      },
      io.env,
      io.cwd,
    );
    const pub = toPublicServerConfig(resolved);
    reportingTimeZone = pub.reportingTimeZone;
    mcpTokenCount = pub.mcpTokenCount;
    const probeHost = resolveLoopbackProbeHost(pub.host);
    defaultServiceUrl = `http://${formatHostForUrl(probeHost)}:${String(pub.port)}`;
    defaultAwUrl = pub.activityWatchUrl;
    awApiKey = resolved.activityWatchApiKey;
    awAdapterConfig = resolved.activityWatch;
  } catch (error: unknown) {
    configError = error instanceof Error ? error.message : "Failed to load local configuration.";
  }

  let serviceUrl: string;
  let awUrl: string;
  try {
    serviceUrl = assertCliLoopbackUrl(
      explicitUrl ?? nonEmptyString(io.env["DAYSPLICE_URL"]) ?? defaultServiceUrl,
      "Daysplice service URL",
    );
    awUrl = assertLoopbackActivityWatchUrl(
      explicitAwUrl ?? nonEmptyString(io.env["DAYSPLICE_AW_URL"]) ?? defaultAwUrl,
      { allowContainerGateway: containerMode },
    );
  } catch (error: unknown) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }

  const fallbackAwConfig: ActivityWatchAdapterConfig = {
    bucketsPath: "/api/0/buckets/",
    bucketEventsPathTemplate: "/api/0/buckets/{bucketId}/events",
    chunkDurationMs: 6 * 60 * 60 * 1000,
    minChunkDurationMs: 60 * 1000,
    maxEventsPerRequest: 1000,
    maxRequestsPerBucket: 64,
    maxRangeMs: 14 * 24 * 60 * 60 * 1000,
    requestTimeoutMs: timeoutMs,
  };
  const effectiveAdapterConfig: ActivityWatchAdapterConfig = {
    ...(awAdapterConfig ?? fallbackAwConfig),
    requestTimeoutMs: timeoutMs,
  };

  const [serviceProbe, awProbe] = await Promise.all([
    probeDayspliceService({ serviceUrl, timeoutMs }),
    (async () => {
      try {
        const adapter = createActivityWatchAdapter({
          activityWatchUrl: awUrl,
          ...(awApiKey !== undefined ? { activityWatchApiKey: awApiKey } : {}),
          allowContainerGateway: containerMode,
          reportingTimeZone: reportingTimeZone ?? "UTC",
          adapterConfig: effectiveAdapterConfig,
        });
        const discovered = await adapter.discoverDevices(AbortSignal.timeout(timeoutMs));
        return {
          url: awUrl,
          reachable: true,
          status: discovered.status,
          deviceCount: discovered.devices.length,
          devices: discovered.devices.map((d) => ({
            deviceId: d.deviceId,
            hostname: d.hostname,
            windowWatcher: d.watchers.window,
            afkWatcher: d.watchers.afk,
            webWatcher: d.watchers.web ?? "missing",
          })),
          error: null,
        };
      } catch (error: unknown) {
        return {
          url: awUrl,
          reachable: false,
          status: "offline" as const,
          deviceCount: 0,
          devices: [],
          error:
            error instanceof Error
              ? error.message
              : `Could not reach ActivityWatch at ${awUrl}.`,
        };
      }
    })(),
  ]);

  const healthy =
    configError === null &&
    inspected.configPermissionsOk &&
    serviceProbe.reachable &&
    awProbe.reachable &&
    awProbe.status === "ready";

  const payload = {
    contractVersion: CONTRACT_VERSION,
    healthy,
    service: {
      url: serviceProbe.url,
      reachable: serviceProbe.reachable,
      appVersion: serviceProbe.health?.appVersion ?? null,
      reportingTimeZone: serviceProbe.health?.reportingTimeZone ?? reportingTimeZone,
      deviceCount: serviceProbe.devices?.devices.length ?? null,
      error: serviceProbe.error,
    },
    activityWatch: awProbe,
    config: {
      dataDir: inspected.dataDir,
      dataDirIsSymlink: inspected.dataDirIsSymlink,
      configPath: inspected.configPath,
      databasePath: inspected.databasePath,
      configExists: inspected.configExists,
      databaseExists: inspected.databaseExists,
      permissionsOk: inspected.configPermissionsOk,
      permissionWarning: inspected.configPermissionWarning,
      mcpTokenCount,
      error: configError,
    },
  };

  if (jsonOutput) {
    io.writeStdout(`${JSON.stringify(payload, null, 2)}\n`);
    return healthy ? 0 : 1;
  }

  const safeVersion = sanitizeTerminalText(payload.service.appVersion ?? "unknown");
  const safeZone = sanitizeTerminalText(payload.service.reportingTimeZone ?? "unknown");
  const safeServiceErr = sanitizeTerminalText(payload.service.error ?? "not running");
  const safeAwErr = sanitizeTerminalText(payload.activityWatch.error ?? "not reachable");

  const lines = [
    `Daysplice status: ${healthy ? "ready" : "degraded"}`,
    "",
    `  Daysplice service (${payload.service.url}): ${payload.service.reachable ? `online (v${safeVersion}, zone ${safeZone})` : `offline (${safeServiceErr})`}`,
    `  ActivityWatch (${payload.activityWatch.url}): ${payload.activityWatch.reachable ? `online (${String(payload.activityWatch.deviceCount)} device(s), ${payload.activityWatch.status})` : `offline (${safeAwErr})`}`,
    `  Data directory:   ${payload.config.dataDir}`,
    `  Config file:      ${payload.config.configPath} (${payload.config.configExists ? (payload.config.permissionsOk ? "0600 ok" : "permission warning") : "not present"})`,
    `  SQLite database:  ${payload.config.databasePath} (${payload.config.databaseExists ? "present" : "not created yet"})`,
    `  MCP tokens:       ${String(payload.config.mcpTokenCount)}`,
  ];

  if (payload.config.permissionWarning !== null) {
    lines.push("", `  Warning: ${sanitizeTerminalText(payload.config.permissionWarning)}`);
  }
  if (payload.config.error !== null) {
    lines.push("", `  Config error: ${sanitizeTerminalText(payload.config.error)}`);
  }
  lines.push("");

  io.writeStdout(lines.join("\n"));
  return healthy ? 0 : 1;
}
