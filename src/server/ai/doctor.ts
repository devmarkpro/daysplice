import {
  AI_PROVIDER_IDS,
  type AiProviderIdV1,
  type AiProviderStatusV1,
} from "../../contracts/index.ts";
import type { AiServerConfig } from "../config.ts";
import { createAiRunError } from "./errors.ts";
import { resolveCliExecutable, runHardenedCliProcess } from "./process.ts";
import { checkMissingHelpFlags, classifyErrorText } from "./providers/common.ts";
import { getAiProvider, type AiProvider } from "./providers/index.ts";

const DEFAULT_DOCTOR_PROBE_TIMEOUT_MS = 10_000;

export interface AiDoctorOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly probeTimeoutMs?: number;
  readonly killGraceMs?: number;
  readonly signal?: AbortSignal;
}

export interface AiProviderDoctorReport {
  readonly status: AiProviderStatusV1;
  /** Resolved local executable path for server/CLI diagnostics (never returned to browser HTTP responses). */
  readonly resolvedExecutablePath: string | null;
}

export async function inspectAiProvider(
  provider: AiProvider,
  aiConfig: AiServerConfig,
  options: AiDoctorOptions = {},
): Promise<AiProviderDoctorReport> {
  const configuredPath = aiConfig.executablePaths[provider.id];
  const hasCustomExecutablePath = configuredPath !== null;
  const allowedModels = [...aiConfig.allowedModels[provider.id]];
  const allowedEfforts = [...provider.allowedEfforts];
  const probeTimeoutMs = options.probeTimeoutMs ?? DEFAULT_DOCTOR_PROBE_TIMEOUT_MS;

  const resolved = resolveCliExecutable(provider.defaultExecutableName, configuredPath, {
    ...(options.env !== undefined ? { env: options.env } : {}),
    ...(options.platform !== undefined ? { platform: options.platform } : {}),
  });

  if (!resolved.ok) {
    if (resolved.reason === "windows-shim") {
      return {
        resolvedExecutablePath: null,
        status: {
          id: provider.id,
          label: provider.label,
          transport: provider.transport,
          status: "unsupported-version",
          available: false,
          version: null,
          commandSource: resolved.source,
          hasCustomExecutablePath,
          flagsVerified: false,
          missingFlags: [],
          allowedModels,
          allowedEfforts,
          error: createAiRunError("unsupported-version", provider.id, {
            message: `${provider.label} resolved to a Windows shell shim (.cmd/.bat/.ps1), which Daysplice refuses to spawn without a shell.`,
            guidance: `Point ai.providers.${provider.id}.executablePath in owner-only config.json to the native .exe binary instead of a shell shim.`,
          }),
        },
      };
    }

    return {
      resolvedExecutablePath: null,
      status: {
        id: provider.id,
        label: provider.label,
        transport: provider.transport,
        status: "not-installed",
        available: false,
        version: null,
        commandSource: resolved.source,
        hasCustomExecutablePath,
        flagsVerified: false,
        missingFlags: [],
        allowedModels,
        allowedEfforts,
        error: createAiRunError("not-installed", provider.id),
      },
    };
  }

  const sharedProbeOptions = {
    executablePath: resolved.executablePath,
    authEnvPatterns: provider.authEnvPatterns,
    timeoutMs: probeTimeoutMs,
    ...(options.killGraceMs !== undefined ? { killGraceMs: options.killGraceMs } : {}),
    ...(options.signal !== undefined ? { signal: options.signal } : {}),
    ...(options.env !== undefined ? { env: options.env } : {}),
    ...(options.platform !== undefined ? { platform: options.platform } : {}),
  };

  const [versionRun, helpRun] = await Promise.all([
    runHardenedCliProcess({
      ...sharedProbeOptions,
      prepare: () => ({ args: provider.versionArgs }),
    }),
    runHardenedCliProcess({
      ...sharedProbeOptions,
      prepare: () => ({ args: provider.helpArgs }),
    }),
  ]);

  if (versionRun.terminationReason === "cancelled" || helpRun.terminationReason === "cancelled") {
    return {
      resolvedExecutablePath: resolved.executablePath,
      status: {
        id: provider.id,
        label: provider.label,
        transport: provider.transport,
        status: "error",
        available: false,
        version: null,
        commandSource: resolved.source,
        hasCustomExecutablePath,
        flagsVerified: false,
        missingFlags: [],
        allowedModels,
        allowedEfforts,
        error: createAiRunError("cancelled", provider.id),
      },
    };
  }

  if (
    versionRun.terminationReason === "spawn-error" ||
    helpRun.terminationReason === "spawn-error"
  ) {
    const isMissingBinary =
      (versionRun.terminationReason === "spawn-error" && versionRun.spawnErrorCode === "ENOENT") ||
      (helpRun.terminationReason === "spawn-error" && helpRun.spawnErrorCode === "ENOENT");
    return {
      resolvedExecutablePath: isMissingBinary ? null : resolved.executablePath,
      status: {
        id: provider.id,
        label: provider.label,
        transport: provider.transport,
        status: isMissingBinary ? "not-installed" : "error",
        available: false,
        version: null,
        commandSource: resolved.source,
        hasCustomExecutablePath,
        flagsVerified: false,
        missingFlags: [],
        allowedModels,
        allowedEfforts,
        error: isMissingBinary
          ? createAiRunError("not-installed", provider.id)
          : createAiRunError("provider-error", provider.id, {
              message: `${provider.label} CLI could not be started by Daysplice.`,
              guidance: `Check executable permissions and OS security settings for ${provider.label}, then run \`daysplice ai doctor --provider ${provider.id}\`.`,
            }),
      },
    };
  }

  const version = provider.parseVersion(versionRun.stdout, versionRun.stderrForClassification);

  if (versionRun.terminationReason === "timeout" || helpRun.terminationReason === "timeout") {
    return {
      resolvedExecutablePath: resolved.executablePath,
      status: {
        id: provider.id,
        label: provider.label,
        transport: provider.transport,
        status: "error",
        available: false,
        version,
        commandSource: resolved.source,
        hasCustomExecutablePath,
        flagsVerified: false,
        missingFlags: [],
        allowedModels,
        allowedEfforts,
        error: createAiRunError("timeout", provider.id, {
          message: `${provider.label} CLI timed out while checking version and supported flags.`,
        }),
      },
    };
  }

  const helpText = `${helpRun.stdout}\n${helpRun.stderrForClassification}`;
  const missingFlags = checkMissingHelpFlags(helpText, provider.requiredHelpFlags);

  if (missingFlags.length > 0) {
    return {
      resolvedExecutablePath: resolved.executablePath,
      status: {
        id: provider.id,
        label: provider.label,
        transport: provider.transport,
        status: "unsupported-version",
        available: false,
        version,
        commandSource: resolved.source,
        hasCustomExecutablePath,
        flagsVerified: false,
        missingFlags: [...missingFlags],
        allowedModels,
        allowedEfforts,
        error: createAiRunError("unsupported-version", provider.id, { missingFlags }),
      },
    };
  }

  if (versionRun.exitCode !== 0 || helpRun.exitCode !== 0) {
    const combinedFailure = [
      versionRun.stderrForClassification,
      versionRun.stdout,
      helpRun.stderrForClassification,
    ].join("\n");
    const classified = classifyErrorText(combinedFailure);
    return {
      resolvedExecutablePath: resolved.executablePath,
      status: {
        id: provider.id,
        label: provider.label,
        transport: provider.transport,
        status: classified === "unsupported-version" ? "unsupported-version" : "error",
        available: false,
        version: versionRun.exitCode === 0 ? version : null,
        commandSource: resolved.source,
        hasCustomExecutablePath,
        flagsVerified: false,
        missingFlags: [],
        allowedModels,
        allowedEfforts,
        error: createAiRunError(classified, provider.id, {
          message: `${provider.label} CLI capability probe exited with a non-zero status.`,
        }),
      },
    };
  }

  return {
    resolvedExecutablePath: resolved.executablePath,
    status: {
      id: provider.id,
      label: provider.label,
      transport: provider.transport,
      status: "ready",
      available: true,
      version,
      commandSource: resolved.source,
      hasCustomExecutablePath,
      flagsVerified: true,
      missingFlags: [],
      allowedModels,
      allowedEfforts,
      error: null,
    },
  };
}

export async function inspectAllAiProviders(
  aiConfig: AiServerConfig,
  options: AiDoctorOptions & { readonly providerIds?: readonly AiProviderIdV1[] } = {},
): Promise<readonly AiProviderDoctorReport[]> {
  const targetIds = options.providerIds ?? AI_PROVIDER_IDS;
  return Promise.all(
    targetIds.map((id) => inspectAiProvider(getAiProvider(id), aiConfig, options)),
  );
}
