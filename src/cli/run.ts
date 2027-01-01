import { assertNoCliSecretFlags } from "../mcp/index.ts";
import { getPackageVersion } from "../server/config.ts";
import { runAiDoctorCommand, runAiSetupCommand } from "./commands/ai.ts";
import { runAutopilotCommand } from "./commands/autopilot.ts";
import { runCompletionCommand } from "./commands/completion.ts";
import {
  runConfigGetCommand,
  runConfigSetCommand,
  runConfigShowCommand,
  runConfigUnsetCommand,
} from "./commands/config.ts";
import {
  runIconsClearCommand,
  runIconsRefreshCommand,
  runIconsStatusCommand,
} from "./commands/icons.ts";
import { runMcpServeCommand, runMcpSetupCommand, runMcpTokenCreateCommand } from "./commands/mcp.ts";
import { runServeCommand } from "./commands/serve.ts";
import { runStatusCommand } from "./commands/status.ts";
import { CliUsageError, createDefaultCliIo, type CliIo } from "./context.ts";
import { formatCliHelp, formatCliVersion } from "./help.ts";
import { parseCliArgv, type ParsedOptionValue } from "./parser.ts";
import {
  CLI_COMMAND_TREE,
  GLOBAL_OPTIONS,
  type CliHandlerId,
  type CliOptionSpec,
} from "./registry.ts";

const VALUE_TAKING_FLAGS = new Set<string>(
  [
    ...GLOBAL_OPTIONS,
    ...(CLI_COMMAND_TREE.subcommands?.flatMap((sub) => [
      ...sub.options,
      ...(sub.subcommands?.flatMap((nested) => [
        ...nested.options,
        ...(nested.subcommands?.flatMap((leaf) => leaf.options) ?? []),
      ]) ?? []),
    ]) ?? []),
  ]
    .filter((opt: CliOptionSpec) => opt.type !== "boolean")
    .flatMap((opt: CliOptionSpec) => [
      `--${opt.long}`,
      ...(opt.short !== undefined ? [`-${opt.short}`] : []),
    ]),
);

/**
 * Inspects flag-position tokens specifically for `daysplice mcp serve` so
 * forbidden CLI secret flags (`--token`, `--mcp-token`, `-t`) always return an
 * explicit security error (exit 2), while never falsely rejecting option values
 * like `--label "-test"` on other subcommands.
 */
function checkForbiddenMcpServeSecretFlags(argv: readonly string[]): string | null {
  const commandTokens: string[] = [];
  const flagTokens: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === undefined) {
      continue;
    }
    if (token === "--") {
      break;
    }
    if (token.startsWith("-")) {
      flagTokens.push(token);
      if (!token.includes("=") && VALUE_TAKING_FLAGS.has(token)) {
        i += 1; // Skip the option's value token
      }
      continue;
    }
    commandTokens.push(token);
  }

  if (commandTokens[0] !== "mcp" || commandTokens[1] !== "serve") {
    return null;
  }

  try {
    assertNoCliSecretFlags(flagTokens);
    return null;
  } catch (error: unknown) {
    return error instanceof Error ? error.message : String(error);
  }
}

function dispatchHandler(
  handlerId: CliHandlerId,
  options: Readonly<Record<string, ParsedOptionValue>>,
  positionals: readonly string[],
  rawArgv: readonly string[],
  io: CliIo,
): Promise<number> | number {
  switch (handlerId) {
    case "serve":
      return runServeCommand(options, io);
    case "status":
      return runStatusCommand(options, io);
    case "config.show":
      return runConfigShowCommand(options, io);
    case "config.get":
      return runConfigGetCommand(options, positionals, io);
    case "config.set":
      return runConfigSetCommand(options, positionals, io);
    case "config.unset":
      return runConfigUnsetCommand(options, positionals, io);
    case "icons.status":
      return runIconsStatusCommand(options, io);
    case "icons.refresh":
      return runIconsRefreshCommand(options, io);
    case "icons.clear":
      return runIconsClearCommand(options, io);
    case "ai.doctor":
      return runAiDoctorCommand(options, io);
    case "ai.setup":
      return runAiSetupCommand(options, io);
    case "ai.autopilot.run":
    case "ai.autopilot.pause":
    case "ai.autopilot.resume":
    case "ai.autopilot.status":
    case "ai.autopilot.token":
      return runAutopilotCommand(handlerId, options, io);
    case "mcp.serve":
      return runMcpServeCommand(options, rawArgv, io);
    case "mcp.setup":
      return runMcpSetupCommand(positionals[0], options, io);
    case "mcp.token.create":
      return runMcpTokenCreateCommand(options, io);
    case "completion":
      return runCompletionCommand(options, positionals, io);
  }
}

export async function runCli(
  argv: readonly string[],
  ioOverride?: Partial<CliIo>,
): Promise<number> {
  const io: CliIo = {
    ...createDefaultCliIo(),
    ...ioOverride,
  };
  const appVersion = getPackageVersion();

  // Enforce explicit security message when someone tries to pass MCP secrets via CLI flags
  const secretFlagError = checkForbiddenMcpServeSecretFlags(argv);
  if (secretFlagError !== null) {
    io.writeStderr(`Error: ${secretFlagError}\n`);
    return 2;
  }

  const parsed = parseCliArgv(argv, CLI_COMMAND_TREE, GLOBAL_OPTIONS);
  if (parsed.kind === "help") {
    io.writeStdout(formatCliHelp(parsed.commandPath, CLI_COMMAND_TREE, GLOBAL_OPTIONS, appVersion));
    return 0;
  }
  if (parsed.kind === "version") {
    io.writeStdout(formatCliVersion(appVersion));
    return 0;
  }
  if (parsed.kind === "error") {
    io.writeStderr(`Error: ${parsed.message}\n`);
    return 2;
  }

  try {
    return await dispatchHandler(parsed.handlerId, parsed.options, parsed.positionals, argv, io);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    io.writeStderr(`Error: ${message}\n`);
    return error instanceof CliUsageError ? 2 : 1;
  }
}
