export {
  buildOpenBrowserCommand,
  openUrlInBrowser,
  type BrowserLaunchCommand,
  type BrowserLaunchResult,
} from "./browser.ts";
export { generateCompletionScript } from "./completions.ts";
export {
  CliUsageError,
  createDefaultCliIo,
  formatHostForUrl,
  sanitizeTerminalText,
  type CliIo,
} from "./context.ts";
export { formatCliHelp, formatCliVersion } from "./help.ts";
export {
  assertCliLoopbackUrl,
  probeDayspliceService,
  type DayspliceServiceProbeResult,
} from "./httpClient.ts";
export { parseCliArgv, type CliParseResult, type ParsedOptionValue } from "./parser.ts";
export {
  inspectCliDataPaths,
  isDayspliceRepoCheckout,
  isRunningAsSea,
  resolveCliDataDir,
  resolveOsAppDataDir,
  type InspectedCliDataPaths,
  type ResolveCliDataDirOptions,
} from "./paths.ts";
export {
  CLI_COMMAND_TREE,
  findCommandSpec,
  GLOBAL_OPTIONS,
  SUPPORTED_COMPLETION_SHELLS,
  type CliCommandSpec,
  type CliHandlerId,
  type CliOptionSpec,
  type CliOptionValueType,
  type CliPositionalSpec,
  type CompletionShell,
} from "./registry.ts";
export { runCli } from "./run.ts";
export {
  commitMcpTokenRegistration,
  createScopedMcpTokenEntry,
  DEFAULT_MCP_TOKEN_ID,
  DEFAULT_MCP_TOKEN_LABEL,
  ensureSafeParentDirectory,
  prepareMcpTokenRegistration,
  validateTokenCreateInput,
  withConfigRegistrationLock,
  writeOwnerOnlyTokenFile,
  type PreparedConfigRegistration,
  type ValidatedTokenCreateInput,
} from "./tokenProvisioning.ts";
