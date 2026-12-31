import { generateCompletionScript } from "../completions.ts";
import { CliUsageError, getBooleanOption, type CliIo } from "../context.ts";
import type { ParsedOptionValue } from "../parser.ts";
import {
  CLI_COMMAND_TREE,
  GLOBAL_OPTIONS,
  SUPPORTED_COMPLETION_SHELLS,
  type CompletionShell,
} from "../registry.ts";

function isSupportedShell(value: string): value is CompletionShell {
  return (SUPPORTED_COMPLETION_SHELLS as readonly string[]).includes(value);
}

export function runCompletionCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  positionals: readonly string[],
  io: CliIo,
): number {
  if (getBooleanOption(options, "json")) {
    throw new CliUsageError(
      'Option "--json" cannot be used with "daysplice completion" because stdout outputs the raw shell completion script.',
    );
  }

  const target = positionals[0];
  if (target === undefined || !isSupportedShell(target)) {
    throw new CliUsageError(
      `Expected <shell> to be one of: ${SUPPORTED_COMPLETION_SHELLS.join(", ")}.`,
    );
  }

  io.writeStdout(generateCompletionScript(target, CLI_COMMAND_TREE, GLOBAL_OPTIONS));
  return 0;
}
