import type {
  AiEffortLevelV1,
  AiModelIdV1,
  AiProviderIdV1,
  AiRunErrorCodeV1,
} from "../../../contracts/index.ts";
import type { PreparedCliIoFiles, RunHardenedCliProcessResult } from "../process.ts";

export interface AiProviderInvocationInput {
  readonly emptyCwd: string;
  readonly ioDir: string;
  readonly promptText: string;
  readonly jsonSchemaString: string;
  readonly model: AiModelIdV1;
  readonly effort: AiEffortLevelV1;
  readonly timeoutMs: number;
}

export type AiProviderParsedOutput =
  | { readonly ok: true; readonly data: unknown }
  | { readonly ok: false; readonly errorCode: AiRunErrorCodeV1; readonly modelUnavailable?: boolean };

/**
 * Extensible local AI provider adapter contract.
 * Currently implemented for `transport: "cli"` (Claude Code, Codex, Antigravity, OpenCode),
 * leaving room for future local `"http-loopback"` adapters without rewriting features.
 */
export interface AiProvider {
  readonly id: AiProviderIdV1;
  readonly label: string;
  readonly transport: "cli";
  readonly defaultExecutableName: string;
  readonly allowedModels: readonly string[];
  readonly allowedEfforts: readonly AiEffortLevelV1[];
  readonly versionArgs: readonly string[];
  readonly helpArgs: readonly string[];
  readonly requiredHelpFlags: readonly string[];
  readonly authEnvPatterns: readonly (string | RegExp)[];
  parseVersion(stdout: string, stderr: string): string | null;
  buildInvocation(input: AiProviderInvocationInput): PreparedCliIoFiles;
  inspectStreamLine?(line: string): "ok" | "policy-violation";
  parseOutput(result: RunHardenedCliProcessResult): AiProviderParsedOutput;
  classifyFailure(result: RunHardenedCliProcessResult): AiRunErrorCodeV1;
}
