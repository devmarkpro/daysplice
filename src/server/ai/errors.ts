import {
  CONTRACT_VERSION,
  DEFAULT_AI_PROVIDER_CATALOG_V1,
  type AiDisplayProviderIdV1,
  type AiRunErrorCodeV1,
  type AiRunErrorV1,
} from "../../contracts/index.ts";

function getProviderLabel(providerId: AiDisplayProviderIdV1): string {
  if (providerId === "demo") {
    return "Demo provider";
  }
  return DEFAULT_AI_PROVIDER_CATALOG_V1[providerId].label;
}

function getProviderCommand(providerId: AiDisplayProviderIdV1): string {
  if (providerId === "demo") {
    return "demo";
  }
  return DEFAULT_AI_PROVIDER_CATALOG_V1[providerId].defaultExecutableName;
}

export interface CreateAiRunErrorOverrides {
  readonly message?: string;
  readonly guidance?: string;
  readonly retryable?: boolean;
  readonly missingFlags?: readonly string[];
}

export function createAiRunError(
  code: AiRunErrorCodeV1,
  providerId: AiDisplayProviderIdV1,
  overrides: CreateAiRunErrorOverrides = {},
): AiRunErrorV1 {
  const label = getProviderLabel(providerId);
  const cmd = getProviderCommand(providerId);

  let defaultMessage: string;
  let defaultGuidance: string;
  let defaultRetryable = false;

  switch (code) {
    case "not-installed":
      defaultMessage = `${label} CLI (${cmd}) was not found or is not executable.`;
      defaultGuidance = `Install ${label} on PATH or set ai.providers.${providerId}.executablePath in owner-only config.json, then run \`daysplice ai doctor --provider ${providerId}\`.`;
      defaultRetryable = false;
      break;
    case "not-authenticated":
      defaultMessage = `${label} CLI is not authenticated for non-interactive runs.`;
      defaultGuidance = `Sign in with ${label} in your terminal and verify with \`daysplice ai doctor --provider ${providerId} --live\`.`;
      defaultRetryable = false;
      break;
    case "unsupported-version": {
      const missing =
        overrides.missingFlags !== undefined && overrides.missingFlags.length > 0
          ? ` (${overrides.missingFlags.join(", ")})`
          : "";
      defaultMessage = `${label} CLI version is missing required non-interactive flags${missing}.`;
      defaultGuidance = `Update ${label} to a supported version and verify with \`daysplice ai doctor --provider ${providerId}\`.`;
      defaultRetryable = false;
      break;
    }
    case "rate-limited":
      defaultMessage = `${label} reported a rate limit or quota restriction.`;
      defaultGuidance = "Wait briefly before retrying, or switch to another configured local CLI provider.";
      defaultRetryable = true;
      break;
    case "timeout":
      defaultMessage = `${label} did not finish before the configured run timeout.`;
      defaultGuidance = "Retry the request, choose a faster allowlisted model/effort, or increase ai.timeoutMs in config.json.";
      defaultRetryable = true;
      break;
    case "cancelled":
      defaultMessage = `The ${label} run was cancelled before completion.`;
      defaultGuidance = "Start a new run when you are ready.";
      defaultRetryable = true;
      break;
    case "output-too-large":
      defaultMessage = `${label} exceeded the 1 MiB structured output limit.`;
      defaultGuidance = "Retry with a shorter scope or switch to a provider supporting strict JSON schema output.";
      defaultRetryable = true;
      break;
    case "invalid-output":
      defaultMessage = `${label} returned output that did not match the required JSON schema.`;
      defaultGuidance = `Retry once or run \`daysplice ai doctor --provider ${providerId} --live\` to verify structured JSON output.`;
      defaultRetryable = true;
      break;
    case "policy-violation":
      defaultMessage = `${label} attempted an unexpected tool invocation during a read-only structured run.`;
      defaultGuidance = `Daysplice terminated the run and discarded its output. Inspect your ${label} CLI config and re-check with \`daysplice ai doctor --provider ${providerId} --live\`.`;
      defaultRetryable = false;
      break;
    case "provider-error":
      defaultMessage = `${label} exited with an unexpected provider error.`;
      defaultGuidance = `Verify ${label} works directly in your terminal and run \`daysplice ai doctor --provider ${providerId} --live\`.`;
      defaultRetryable = true;
      break;
  }

  return {
    contractVersion: CONTRACT_VERSION,
    code,
    providerId,
    message: (overrides.message ?? defaultMessage).slice(0, 400),
    guidance: (overrides.guidance ?? defaultGuidance).slice(0, 600),
    retryable: overrides.retryable ?? defaultRetryable,
  };
}
