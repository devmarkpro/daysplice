import { randomUUID } from "node:crypto";
import { AiPolicyConflict } from "../../shared/aiPolicy.ts";
import fs from "node:fs";
import type { z } from "zod";
import type { GroundingIssue } from "../../domain/aiGrounding.ts";
import type { OutputIssue } from "./outputIssues.ts";
import {
  AI_PROVIDER_IDS,
  CONTRACT_VERSION,
  aiSyntheticPingOutputV1Schema,
  parseAiProvidersResponseV1,
  parseAiProviderTestResponseV1,
  type AiEffortLevelV1,
  type AiModelIdV1,
  type AiProviderIdV1,
  type AiProviderSettingsV1,
  type AiProviderTestResponseV1,
  type AiProvidersResponseV1,
  type AiRunEnvelopeV1,
  type AiRunErrorV1,
  type AiRunPriorityV1,
  type PatchAiProviderSettingsRequestV1,
  type TestAiProviderRequestV1,
} from "../../contracts/index.ts";
import {
  resolveAiServerConfig,
  type AiServerConfig,
  type LocalAiConfigFileData,
  type LocalAiProviderConfigFileData,
  type ServerConfig,
} from "../config.ts";
import { readLocalConfigFileIfPresent, updateLocalConfigFileAsync } from "../configStore.ts";
import {
  inspectAllAiProviders,
  inspectAiProvider,
  type AiDoctorOptions,
  type AiProviderDoctorReport,
} from "./doctor.ts";
import { createAiRunError } from "./errors.ts";
import { runHardenedCliProcess } from "./process.ts";
import { getAiProvider } from "./providers/index.ts";
import { AiQueueError, createAiRunQueue, type AiRunQueue } from "./queue.ts";

export const AI_SYNTHETIC_PING_PROMPT =
  'Daysplice connectivity check. Reply strictly with valid JSON {"ok": true}. Do not use any tools.';

export const AI_SYNTHETIC_PING_JSON_SCHEMA = JSON.stringify({
  type: "object",
  properties: {
    ok: { type: "boolean" },
  },
  required: ["ok"],
  additionalProperties: false,
});

export class AiSettingsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AiSettingsValidationError";
  }
}

export interface AiStructuredRunRequest<T> {
  readonly beforeSend?: () => void;
  readonly providerId: AiProviderIdV1;
  readonly priority: AiRunPriorityV1;
  readonly promptText: string;
  readonly jsonSchemaString: string;
  readonly outputSchema: z.ZodType<T>;
  readonly checkGrounding?: (data: T) => GroundingIssue | null;
  readonly model?: AiModelIdV1;
  readonly effort?: AiEffortLevelV1;
  readonly timeoutMs?: number;
  readonly maxStdoutBytes?: number;
  readonly signal?: AbortSignal;
}

export type AiStructuredRunResult<T> =
  | {
      readonly ok: true;
      readonly data: T;
      readonly envelope: AiRunEnvelopeV1;
    }
  | {
      readonly ok: false;
      readonly error: AiRunErrorV1;
      readonly outputIssue?: OutputIssue;
      readonly envelope: AiRunEnvelopeV1;
    };

export interface AiService {
  getAiConfig(): AiServerConfig;
  getProvidersResponse(options?: { readonly signal?: AbortSignal }): Promise<AiProvidersResponseV1>;
  inspectProviders(options?: {
    readonly providerIds?: readonly AiProviderIdV1[];
    readonly signal?: AbortSignal;
  }): Promise<readonly AiProviderDoctorReport[]>;
  updateSettings(patch: PatchAiProviderSettingsRequestV1): Promise<AiProvidersResponseV1>;
  runStructured<T>(request: AiStructuredRunRequest<T>): Promise<AiStructuredRunResult<T>>;
  testProvider(
    providerId: AiProviderIdV1,
    request?: TestAiProviderRequestV1,
    options?: { readonly timeoutMs?: number; readonly signal?: AbortSignal },
  ): Promise<AiProviderTestResponseV1>;
  shutdown(): void;
}

export interface CreateAiServiceOptions {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly probeTimeoutMs?: number;
  readonly killGraceMs?: number;
  readonly maxStdoutBytes?: number;
  readonly queue?: AiRunQueue;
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

export function createAiService(
  config: ServerConfig,
  options: CreateAiServiceOptions = {},
): AiService {
  const queue = options.queue ?? createAiRunQueue();
  let currentAiConfig: AiServerConfig = config.ai;
  let lastSignature: string | null = null;
  const activeInspectControllers = new Set<AbortController>();

  function syncFromDiskIfChanged(): void {
    const signature = readConfigFileSignature(config.configPath);
    if (signature === lastSignature) {
      return;
    }
    if (signature === "unsafe") {
      return;
    }
    if (signature === "missing") {
      currentAiConfig = resolveAiServerConfig(undefined, config.aiOverrides);
      lastSignature = signature;
      return;
    }
    try {
      const fileData = readLocalConfigFileIfPresent(config.configPath, {
        platform: options.platform,
      });
      currentAiConfig = resolveAiServerConfig(fileData?.ai, config.aiOverrides);
      lastSignature = signature;
    } catch {
      // Preserve last valid in-memory config if disk config is temporarily invalid
    }
  }

  // Always hydrate from the latest on-disk config.json at service creation so service.restart()
  // picks up preferences persisted prior to restart while honoring config.aiOverrides.
  syncFromDiskIfChanged();

  function buildDoctorOptions(signal?: AbortSignal): AiDoctorOptions {
    return {
      ...(options.env !== undefined ? { env: options.env } : {}),
      ...(options.platform !== undefined ? { platform: options.platform } : {}),
      ...(options.probeTimeoutMs !== undefined ? { probeTimeoutMs: options.probeTimeoutMs } : {}),
      ...(options.killGraceMs !== undefined ? { killGraceMs: options.killGraceMs } : {}),
      ...(signal !== undefined ? { signal } : {}),
    };
  }

  function validateModelAndEffort(
    providerId: AiProviderIdV1,
    aiConfig: AiServerConfig,
    model: AiModelIdV1 | undefined,
    effort: AiEffortLevelV1 | undefined,
  ): { readonly model: AiModelIdV1; readonly effort: AiEffortLevelV1 } {
    const provider = getAiProvider(providerId);
    const allowedModels = aiConfig.allowedModels[providerId];
    const resolvedModel = model ?? aiConfig.settings.providers[providerId].model;
    const resolvedEffort = effort ?? aiConfig.settings.providers[providerId].effort;

    if (!allowedModels.includes(resolvedModel)) {
      throw new AiSettingsValidationError(
        `Model "${resolvedModel}" is not in the allowed list for ${provider.label} (${allowedModels.join(", ")}).`,
      );
    }
    if (!provider.allowedEfforts.includes(resolvedEffort)) {
      throw new AiSettingsValidationError(
        `Effort "${resolvedEffort}" is not supported for ${provider.label} (${provider.allowedEfforts.join(", ")}).`,
      );
    }

    return { model: resolvedModel, effort: resolvedEffort };
  }

  async function inspectProviders(
    opts: { readonly providerIds?: readonly AiProviderIdV1[]; readonly signal?: AbortSignal } = {},
  ): Promise<readonly AiProviderDoctorReport[]> {
    syncFromDiskIfChanged();
    const probeController = new AbortController();
    activeInspectControllers.add(probeController);
    const onExternalAbort = () => probeController.abort();
    opts.signal?.addEventListener("abort", onExternalAbort, { once: true });
    if (opts.signal?.aborted) {
      probeController.abort();
    }
    try {
      return await inspectAllAiProviders(currentAiConfig, {
        ...buildDoctorOptions(probeController.signal),
        ...(opts.providerIds !== undefined ? { providerIds: opts.providerIds } : {}),
      });
    } finally {
      opts.signal?.removeEventListener("abort", onExternalAbort);
      activeInspectControllers.delete(probeController);
    }
  }

  async function getProvidersResponse(
    opts: { readonly signal?: AbortSignal } = {},
  ): Promise<AiProvidersResponseV1> {
    const reports = await inspectProviders(opts);
    return parseAiProvidersResponseV1({
      contractVersion: CONTRACT_VERSION,
      mode: "live",
      settings: cloneAiSettings(currentAiConfig.settings),
      providers: reports.map((report) => report.status),
      queue: queue.getStatus(),
      checkedAt: config.now().toISOString(),
    });
  }

  async function updateSettings(
    patch: PatchAiProviderSettingsRequestV1,
  ): Promise<AiProvidersResponseV1> {
    syncFromDiskIfChanged();

    // Validate patched model/effort against current allowlists before touching disk
    if (patch.providers !== undefined) {
      for (const id of AI_PROVIDER_IDS) {
        const providerPatch = patch.providers[id];
        if (providerPatch !== undefined) {
          validateModelAndEffort(id, currentAiConfig, providerPatch.model, providerPatch.effort);
        }
      }
    }

    const saved = await updateLocalConfigFileAsync(
      config.configPath,
      (existing) => {
        // Re-validate model/effort inside the exclusive file lock against the latest on-disk allowlist
        const latestAiConfig = resolveAiServerConfig(existing.ai, config.aiOverrides);
        if (patch.providers !== undefined) {
          for (const id of AI_PROVIDER_IDS) {
            const providerPatch = patch.providers[id];
            if (providerPatch !== undefined) {
              validateModelAndEffort(id, latestAiConfig, providerPatch.model, providerPatch.effort);
            }
          }
        }

        const existingAi = existing.ai;
        const nextProviders: {
          claude?: LocalAiProviderConfigFileData;
          codex?: LocalAiProviderConfigFileData;
          agy?: LocalAiProviderConfigFileData;
          opencode?: LocalAiProviderConfigFileData;
        } = {};

        for (const id of AI_PROVIDER_IDS) {
          const existingEntry = existingAi?.providers?.[id];
          const patchEntry = patch.providers?.[id];
          const mergedEntry: {
            executablePath?: string;
            model?: AiModelIdV1;
            effort?: AiEffortLevelV1;
            allowedModels?: AiModelIdV1[];
          } = {};

          // Preserve file-only fields strictly untouched
          if (existingEntry?.executablePath !== undefined) {
            mergedEntry.executablePath = existingEntry.executablePath;
          }
          if (existingEntry?.allowedModels !== undefined) {
            mergedEntry.allowedModels = [...existingEntry.allowedModels];
          }

          const nextModel = patchEntry?.model ?? existingEntry?.model;
          if (nextModel !== undefined) {
            mergedEntry.model = nextModel;
          }
          const nextEffort = patchEntry?.effort ?? existingEntry?.effort;
          if (nextEffort !== undefined) {
            mergedEntry.effort = nextEffort;
          }

          if (Object.keys(mergedEntry).length > 0) {
            nextProviders[id] = mergedEntry;
          }
        }

        const nextAi: LocalAiConfigFileData = { ...existingAi };
        const nextEnabled = patch.enabled ?? existingAi?.enabled;
        if (nextEnabled !== undefined) {
          nextAi.enabled = nextEnabled;
        }
        const nextActive =
          patch.activeProvider !== undefined ? patch.activeProvider : existingAi?.activeProvider;
        if (nextActive !== undefined) {
          nextAi.activeProvider = nextActive;
        }
        const nextTimeout = patch.timeoutMs ?? existingAi?.timeoutMs;
        if (nextTimeout !== undefined) {
          nextAi.timeoutMs = nextTimeout;
        }
        if (Object.keys(nextProviders).length > 0) {
          nextAi.providers = nextProviders;
        }

        return {
          ...existing,
          ai: nextAi,
        };
      },
      { platform: options.platform, allowContainerGateway: config.containerMode },
    );

    currentAiConfig = resolveAiServerConfig(saved.ai, config.aiOverrides);
    // Invalidate signature so concurrent external config.json replacements are always reloaded on next read
    lastSignature = null;
    return getProvidersResponse();
  }

  async function runStructured<T>(
    request: AiStructuredRunRequest<T>,
  ): Promise<AiStructuredRunResult<T>> {
    syncFromDiskIfChanged();
    const aiConfigSnapshot = currentAiConfig;
    const provider = getAiProvider(request.providerId);
    const { model, effort } = validateModelAndEffort(
      request.providerId,
      aiConfigSnapshot,
      request.model,
      request.effort,
    );
    const timeoutMs = request.timeoutMs ?? aiConfigSnapshot.settings.timeoutMs;
    const runId = randomUUID();
    const startedAt = Date.now();

    const makeErrorResult = (
      error: AiRunErrorV1,
      providerVersion: string | null,
      outputIssue?: OutputIssue,
    ): AiStructuredRunResult<T> => ({
      ok: false,
      error,
      ...(outputIssue ? { outputIssue } : {}),
      envelope: {
        contractVersion: CONTRACT_VERSION,
        runId,
        providerId: provider.id,
        transport: provider.transport,
        providerVersion,
        model,
        effort,
        priority: request.priority,
        status: "error",
        latencyMs: Math.max(0, Date.now() - startedAt),
        completedAt: config.now().toISOString(),
        error,
      },
    });

    try {
      return await queue.enqueue(
        request.priority,
        async (queuedSignal) => {
          const doctorReport = await inspectAiProvider(
            provider,
            aiConfigSnapshot,
            buildDoctorOptions(queuedSignal),
          );

          if (
            !doctorReport.status.available ||
            doctorReport.resolvedExecutablePath === null ||
            !doctorReport.status.flagsVerified
          ) {
            const err =
              doctorReport.status.error ?? createAiRunError("not-installed", provider.id);
            return makeErrorResult(err, doctorReport.status.version);
          }

          request.beforeSend?.();
          const rawResult = await runHardenedCliProcess({
            executablePath: doctorReport.resolvedExecutablePath,
            prepare: ({ emptyCwd, ioDir }) =>
              provider.buildInvocation({
                emptyCwd,
                ioDir,
                promptText: request.promptText,
                jsonSchemaString: request.jsonSchemaString,
                model,
                effort,
                timeoutMs,
              }),
            authEnvPatterns: provider.authEnvPatterns,
            timeoutMs,
            ...(request.maxStdoutBytes !== undefined
              ? { maxStdoutBytes: request.maxStdoutBytes }
              : options.maxStdoutBytes !== undefined
                ? { maxStdoutBytes: options.maxStdoutBytes }
                : {}),
            ...(options.killGraceMs !== undefined ? { killGraceMs: options.killGraceMs } : {}),
            signal: queuedSignal,
            ...(options.env !== undefined ? { env: options.env } : {}),
            ...(options.platform !== undefined ? { platform: options.platform } : {}),
            ...(provider.inspectStreamLine !== undefined
              ? { onStdoutLine: (line: string) => provider.inspectStreamLine?.(line) ?? "ok" }
              : {}),
          });

          if (rawResult.terminationReason === "cancelled") {
            return makeErrorResult(
              createAiRunError("cancelled", provider.id),
              doctorReport.status.version,
            );
          }
          if (rawResult.terminationReason === "timeout") {
            return makeErrorResult(
              createAiRunError("timeout", provider.id),
              doctorReport.status.version,
            );
          }
          if (rawResult.terminationReason === "output-too-large") {
            return makeErrorResult(
              createAiRunError("output-too-large", provider.id),
              doctorReport.status.version,
            );
          }
          if (rawResult.terminationReason === "policy-violation") {
            return makeErrorResult(
              createAiRunError("policy-violation", provider.id),
              doctorReport.status.version,
            );
          }
          if (rawResult.terminationReason === "spawn-error") {
            const code =
              rawResult.spawnErrorCode === "WINDOWS_SHIM"
                ? "unsupported-version"
                : "not-installed";
            return makeErrorResult(
              createAiRunError(code, provider.id),
              doctorReport.status.version,
            );
          }

          const parsed = provider.parseOutput(rawResult);
          if (provider.id === "codex" && !parsed.ok && parsed.modelUnavailable) {
            return makeErrorResult(
              createAiRunError("provider-error", provider.id, {
                message: "Your Codex account does not support the selected model.",
                guidance: "Check `codex debug models`, choose an available model in Settings → AI & MCP → Providers, then test the connection again.",
                retryable: false,
              }),
              doctorReport.status.version,
            );
          }
          if (!parsed.ok || rawResult.exitCode !== 0) {
            const code = !parsed.ok && (rawResult.exitCode === 0 || parsed.errorCode === "policy-violation")
              ? parsed.errorCode : provider.classifyFailure(rawResult);
            return makeErrorResult(createAiRunError(code, provider.id), doctorReport.status.version,
              code === "invalid-output" ? "json" : undefined);
          }

          const validated = request.outputSchema.safeParse(parsed.data);
          if (!validated.success) {
            const onlyBounds = validated.error.issues.every(({ code }) => code === "too_small" || code === "too_big");
            return makeErrorResult(
              createAiRunError("invalid-output", provider.id),
              doctorReport.status.version,
              onlyBounds ? "bounds" : "schema",
            );
          }
          const issue = request.checkGrounding?.(validated.data);
          if (issue) {
            return makeErrorResult(createAiRunError("invalid-output", provider.id), doctorReport.status.version, issue);
          }

          return {
            ok: true,
            data: validated.data,
            envelope: {
              contractVersion: CONTRACT_VERSION,
              runId,
              providerId: provider.id,
              transport: provider.transport,
              providerVersion: doctorReport.status.version,
              model,
              effort,
              priority: request.priority,
              status: "ok",
              latencyMs: Math.max(0, Date.now() - startedAt),
              completedAt: config.now().toISOString(),
              error: null,
            },
          };
        },
        request.signal,
      );
    } catch (error: unknown) {
      if (error instanceof AiPolicyConflict) throw error;
      if (error instanceof AiQueueError) {
        if (error.code === "cancelled") {
          return makeErrorResult(createAiRunError("cancelled", provider.id), null);
        }
        return makeErrorResult(
          createAiRunError("rate-limited", provider.id, {
            message: error.message,
            guidance: "Wait for active AI runs to finish before starting another request.",
            retryable: true,
          }),
          null,
        );
      }
      return makeErrorResult(createAiRunError("provider-error", provider.id), null);
    }
  }

  async function testProvider(
    providerId: AiProviderIdV1,
    request: TestAiProviderRequestV1 = {},
    testOptions: { readonly timeoutMs?: number; readonly signal?: AbortSignal } = {},
  ): Promise<AiProviderTestResponseV1> {
    const result = await runStructured({
      providerId,
      priority: "interactive",
      promptText: AI_SYNTHETIC_PING_PROMPT,
      jsonSchemaString: AI_SYNTHETIC_PING_JSON_SCHEMA,
      outputSchema: aiSyntheticPingOutputV1Schema,
      ...(request.model !== undefined ? { model: request.model } : {}),
      ...(request.effort !== undefined ? { effort: request.effort } : {}),
      ...(testOptions.timeoutMs !== undefined ? { timeoutMs: testOptions.timeoutMs } : {}),
      ...(testOptions.signal !== undefined ? { signal: testOptions.signal } : {}),
    });

    return parseAiProviderTestResponseV1({
      contractVersion: CONTRACT_VERSION,
      ok: result.ok,
      providerId: result.envelope.providerId,
      transport: result.envelope.transport,
      providerVersion: result.envelope.providerVersion,
      model: result.envelope.model,
      effort: result.envelope.effort,
      latencyMs: result.envelope.latencyMs,
      checkedAt: result.envelope.completedAt,
      syntheticPingOnly: true,
      error: result.ok ? null : result.error,
    });
  }

  return {
    getAiConfig() {
      syncFromDiskIfChanged();
      return currentAiConfig;
    },
    getProvidersResponse,
    inspectProviders,
    updateSettings,
    runStructured,
    testProvider,
    shutdown() {
      for (const controller of activeInspectControllers) {
        controller.abort();
      }
      queue.cancelAll();
    },
  };
}

function cloneAiSettings(settings: AiProviderSettingsV1): AiProviderSettingsV1 {
  return {
    enabled: settings.enabled,
    activeProvider: settings.activeProvider,
    timeoutMs: settings.timeoutMs,
    providers: {
      claude: { ...settings.providers.claude },
      codex: { ...settings.providers.codex },
      agy: { ...settings.providers.agy },
      opencode: { ...settings.providers.opencode },
    },
  };
}
