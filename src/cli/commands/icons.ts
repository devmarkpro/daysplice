import {
  type IconCacheRefreshRequestV1,
  type IconCacheStatusResponseV1,
} from "../../contracts/index.ts";
import {
  formatIconCacheBytes,
  formatIconFailedLookupReasons,
  normalizeAppIconKey,
  normalizePublicIconHost,
} from "../../domain/index.ts";
import { resolveServerConfig } from "../../server/config.ts";
import {
  createIconService,
  createOnlineIconFetcher,
  resolveLoopbackTestIconUpstreamUrl,
  type IconService,
} from "../../server/icons/index.ts";
import { createFileSettingsStore } from "../../server/settingsStore.ts";
import {
  CliUsageError,
  getBooleanOption,
  getStringOption,
  resolveCommandDataPaths,
  type CliIo,
} from "../context.ts";
import type { ParsedOptionValue } from "../parser.ts";

function formatFailedLookupsLine(
  negativeEntryCount: number,
  failedLookups: IconCacheStatusResponseV1["failedLookups"],
): string {
  const reasons = formatIconFailedLookupReasons(failedLookups);
  return reasons === "" ? String(negativeEntryCount) : `${String(negativeEntryCount)} (${reasons})`;
}

function createCliIconService(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): IconService {
  const paths = resolveCommandDataPaths(options, io);
  const envWithConfig =
    paths.explicitConfigPath !== undefined
      ? { ...io.env, DAYSPLICE_CONFIG_PATH: paths.explicitConfigPath }
      : io.env;
  const serverConfig = resolveServerConfig(
    {
      dataDir: paths.dataDir,
      serveClient: false,
    },
    envWithConfig,
    io.cwd,
  );
  const settingsStore = createFileSettingsStore(serverConfig);
  const testUpstream = resolveLoopbackTestIconUpstreamUrl(
    io.env["DAYSPLICE_ICON_TEST_UPSTREAM_URL"],
  );
  const disableLocalApps = io.env["DAYSPLICE_ICON_DISABLE_LOCAL_APPS"] === "1";

  return createIconService({
    dataDir: serverConfig.dataDir,
    settingsStore,
    platform: io.platform,
    ...(testUpstream !== null
      ? {
          fetcher: createOnlineIconFetcher({
            allowInsecureLoopbackForTest: true,
            providerUrlBuilders: {
              duckduckgo: (domain) => `${testUpstream}/ddg/${encodeURIComponent(domain)}`,
              google: (domain) => `${testUpstream}/google/${encodeURIComponent(domain)}`,
            },
          }),
        }
      : {}),
    ...(disableLocalApps ? { localAppExtractor: async () => null } : {}),
  });
}

export function runIconsStatusCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): number {
  const service = createCliIconService(options, io);
  const status = service.getStatus();

  if (getBooleanOption(options, "json")) {
    io.writeStdout(`${JSON.stringify(status, null, 2)}\n`);
    return 0;
  }

  io.writeStdout(
    [
      "Daysplice icon cache status",
      `  Icons enabled:  ${status.enabled ? "yes" : "no"}`,
      `  Fetch online:   ${status.fetchOnline ? "yes" : "no"}`,
      `  Icon source:    ${status.source}`,
      `  Cache dir:      ${status.cacheDir}`,
      `  Cached icons:   ${String(status.entryCount)} / ${String(status.maxEntries)} (${formatIconCacheBytes(status.totalBytes)} / ${formatIconCacheBytes(status.maxBytes)})`,
      `  Failed lookups: ${formatFailedLookupsLine(status.negativeEntryCount, status.failedLookups)}`,
      `  Cache version:  ${String(status.cacheVersion)}`,
      `  Last refreshed: ${status.lastRefreshedAt ?? "never"}`,
      "",
    ].join("\n"),
  );
  return 0;
}

export async function runIconsRefreshCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): Promise<number> {
  const allFlag = getBooleanOption(options, "all");
  const rawDomain = getStringOption(options, "domain");
  const rawApp = getStringOption(options, "app");

  const modeCount =
    (allFlag ? 1 : 0) + (rawDomain !== undefined ? 1 : 0) + (rawApp !== undefined ? 1 : 0);
  if (modeCount > 1) {
    throw new CliUsageError(
      "Choose at most one refresh target: --all, --domain <host>, or --app <name>.",
    );
  }

  let request: IconCacheRefreshRequestV1;
  if (rawDomain !== undefined) {
    const normalized = normalizePublicIconHost(rawDomain);
    if (normalized === null) {
      throw new CliUsageError(
        `Domain "${rawDomain}" is not eligible for icon refresh. Only public website domains are allowed (URLs, localhost, private/internal hosts, and IP addresses are blocked).`,
      );
    }
    request = { scope: "site", domain: normalized };
  } else if (rawApp !== undefined) {
    const normalizedApp = normalizeAppIconKey(rawApp);
    if (normalizedApp === null) {
      throw new CliUsageError(`Invalid application name "${rawApp}" for icon refresh.`);
    }
    request = { scope: "app", app: normalizedApp };
  } else {
    request = { scope: "all" };
  }

  const service = createCliIconService(options, io);
  const result = await service.refresh(request);

  if (getBooleanOption(options, "json")) {
    io.writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }

  io.writeStdout(
    [
      `Refreshed icon cache (scope: ${result.scope})`,
      `  Refreshed:      ${String(result.refreshedCount)}`,
      `  Failed:         ${String(result.failedCount)}`,
      `  Skipped:        ${String(result.skippedCount)}`,
      `  Cached icons:   ${String(result.status.entryCount)} (${formatIconCacheBytes(result.status.totalBytes)})`,
      `  Cache version:  ${String(result.status.cacheVersion)}`,
      "",
    ].join("\n"),
  );
  return 0;
}

export async function runIconsClearCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): Promise<number> {
  const service = createCliIconService(options, io);
  const result = await service.clear();

  if (getBooleanOption(options, "json")) {
    io.writeStdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  }

  io.writeStdout(
    [
      `Cleared icon cache (${String(result.removedCount)} cached ${result.removedCount === 1 ? "icon" : "icons"} removed).`,
      `  Cache dir:      ${result.status.cacheDir}`,
      `  Cache version:  ${String(result.status.cacheVersion)}`,
      "",
    ].join("\n"),
  );
  return 0;
}
