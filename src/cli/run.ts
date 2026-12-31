import { getPackageVersion } from "../server/config.ts";
import { runConfigShowCommand } from "./commands/config.ts";
import { runServeCommand } from "./commands/serve.ts";
import { runStatusCommand } from "./commands/status.ts";
import { CliUsageError, createDefaultCliIo, type CliIo } from "./context.ts";
import { formatCliHelp, formatCliVersion } from "./help.ts";
import { parseCliArgv, type ParsedOptionValue } from "./parser.ts";
import { CLI_COMMAND_TREE, GLOBAL_OPTIONS, type CliHandlerId } from "./registry.ts";

function dispatchHandler(
  handlerId: CliHandlerId,
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): Promise<number> | number {
  switch (handlerId) {
    case "serve":
      return runServeCommand(options, io);
    case "status":
      return runStatusCommand(options, io);
    case "config.show":
      return runConfigShowCommand(options, io);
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
    return await dispatchHandler(parsed.handlerId, parsed.options, io);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    io.writeStderr(`Error: ${message}\n`);
    return error instanceof CliUsageError ? 2 : 1;
  }
}
