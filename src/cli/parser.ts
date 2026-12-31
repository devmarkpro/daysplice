import {
  findCommandSpec,
  type CliCommandSpec,
  type CliHandlerId,
  type CliOptionSpec,
} from "./registry.ts";

export type ParsedOptionValue = string | boolean | number;

export type CliParseResult =
  | { readonly kind: "help"; readonly commandPath: readonly string[] }
  | { readonly kind: "version" }
  | {
      readonly kind: "command";
      readonly handlerId: CliHandlerId;
      readonly commandPath: readonly string[];
      readonly options: Readonly<Record<string, ParsedOptionValue>>;
      readonly positionals: readonly string[];
    }
  | {
      readonly kind: "error";
      readonly message: string;
      readonly commandPath: readonly string[];
    };

const STRICT_INT_RE = /^-?(?:0|[1-9]\d{0,9})$/;

function buildOptionLookup(
  command: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
): {
  readonly byLong: ReadonlyMap<string, CliOptionSpec>;
  readonly byShort: ReadonlyMap<string, CliOptionSpec>;
} {
  const byLong = new Map<string, CliOptionSpec>();
  const byShort = new Map<string, CliOptionSpec>();
  for (const opt of [...globalOptions, ...command.options]) {
    byLong.set(opt.long, opt);
    if (opt.short !== undefined) {
      byShort.set(opt.short, opt);
    }
  }
  return { byLong, byShort };
}

function parseOptionValue(
  spec: CliOptionSpec,
  rawValue: string,
): { readonly ok: true; readonly value: ParsedOptionValue } | { readonly ok: false; readonly message: string } {
  if (spec.type === "int") {
    if (!STRICT_INT_RE.test(rawValue)) {
      return {
        ok: false,
        message: `Option "--${spec.long}" expects an integer value, received "${rawValue}".`,
      };
    }
    const parsed = Number(rawValue);
    if (
      !Number.isSafeInteger(parsed) ||
      (spec.min !== undefined && parsed < spec.min) ||
      (spec.max !== undefined && parsed > spec.max)
    ) {
      const rangeText =
        spec.min !== undefined && spec.max !== undefined
          ? ` between ${String(spec.min)} and ${String(spec.max)}`
          : "";
      return {
        ok: false,
        message: `Option "--${spec.long}" must be an integer${rangeText}, received "${rawValue}".`,
      };
    }
    return { ok: true, value: parsed };
  }

  if (rawValue.trim().length === 0) {
    return {
      ok: false,
      message: `Option "--${spec.long}" requires a non-empty value.`,
    };
  }

  if (spec.enumValues !== undefined) {
    if (spec.commaSeparated === true) {
      const parts = rawValue.split(",").map((part) => part.trim());
      if (parts.length === 0 || parts.some((part) => part.length === 0)) {
        return {
          ok: false,
          message: `Option "--${spec.long}" must be a non-empty comma-separated list of values (${spec.enumValues.join(", ")}).`,
        };
      }
      for (const part of parts) {
        if (!spec.enumValues.includes(part)) {
          return {
            ok: false,
            message: `Invalid value "${part}" in "--${spec.long}". Expected one of: ${spec.enumValues.join(", ")}.`,
          };
        }
      }
      return { ok: true, value: parts.join(",") };
    }
    if (!spec.enumValues.includes(rawValue)) {
      return {
        ok: false,
        message: `Option "--${spec.long}" must be one of: ${spec.enumValues.join(", ")}. Received "${rawValue}".`,
      };
    }
  }

  return { ok: true, value: rawValue };
}

export function parseCliArgv(
  argv: readonly string[],
  root: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
): CliParseResult {
  if (argv.length === 0) {
    return { kind: "help", commandPath: [] };
  }

  const commandPath: string[] = [];
  const options: Record<string, ParsedOptionValue> = {};
  const positionals: string[] = [];
  let currentCommand = root;
  let acceptFlags = true;

  for (let idx = 0; idx < argv.length; idx += 1) {
    const token = argv[idx];
    if (token === undefined) {
      continue;
    }

    if (acceptFlags && token === "--") {
      acceptFlags = false;
      continue;
    }

    if (acceptFlags && token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      const longName = eqIdx >= 0 ? token.slice(2, eqIdx) : token.slice(2);
      const inlineValue = eqIdx >= 0 ? token.slice(eqIdx + 1) : undefined;
      const { byLong } = buildOptionLookup(currentCommand, globalOptions);
      const spec = byLong.get(longName);
      if (spec === undefined) {
        return {
          kind: "error",
          message: `Unknown option "--${longName}". Run "daysplice${commandPath.length > 0 ? ` ${commandPath.join(" ")}` : ""} --help" for usage.`,
          commandPath,
        };
      }

      if (spec.type === "boolean") {
        if (inlineValue !== undefined) {
          return {
            kind: "error",
            message: `Option "--${spec.long}" is a boolean flag and does not accept a value.`,
            commandPath,
          };
        }
        options[spec.long] = true;
        continue;
      }

      const rawValue = inlineValue ?? argv[idx + 1];
      if (rawValue === undefined || (inlineValue === undefined && rawValue.startsWith("-"))) {
        return {
          kind: "error",
          message: `Option "--${spec.long}" requires a value.`,
          commandPath,
        };
      }
      if (inlineValue === undefined) {
        idx += 1;
      }

      const parsed = parseOptionValue(spec, rawValue);
      if (!parsed.ok) {
        return { kind: "error", message: parsed.message, commandPath };
      }
      options[spec.long] = parsed.value;
      continue;
    }

    if (acceptFlags && token.startsWith("-") && token.length > 1) {
      const shortName = token.slice(1);
      if (shortName.length !== 1) {
        return {
          kind: "error",
          message: `Unknown option "${token}". Use full "--flag" syntax or single short flags.`,
          commandPath,
        };
      }
      const { byShort } = buildOptionLookup(currentCommand, globalOptions);
      const spec = byShort.get(shortName);
      if (spec === undefined) {
        return {
          kind: "error",
          message: `Unknown option "-${shortName}". Run "daysplice${commandPath.length > 0 ? ` ${commandPath.join(" ")}` : ""} --help" for usage.`,
          commandPath,
        };
      }

      if (spec.type === "boolean") {
        options[spec.long] = true;
        continue;
      }

      const rawValue = argv[idx + 1];
      if (rawValue === undefined || rawValue.startsWith("-")) {
        return {
          kind: "error",
          message: `Option "-${shortName}" (--${spec.long}) requires a value.`,
          commandPath,
        };
      }
      idx += 1;
      const parsed = parseOptionValue(spec, rawValue);
      if (!parsed.ok) {
        return { kind: "error", message: parsed.message, commandPath };
      }
      options[spec.long] = parsed.value;
      continue;
    }

    // Check subcommand match when no positional arguments have been consumed yet
    if (positionals.length === 0 && currentCommand.subcommands !== undefined) {
      const matchedSub = currentCommand.subcommands.find((sub) => sub.name === token);
      if (matchedSub !== undefined) {
        commandPath.push(matchedSub.name);
        currentCommand = matchedSub;
        continue;
      }
      return {
        kind: "error",
        message: `Unknown command "${token}". Run "daysplice${commandPath.length > 0 ? ` ${commandPath.join(" ")}` : ""} --help" to list available commands.`,
        commandPath,
      };
    }

    positionals.push(token);
  }

  if (options["help"] === true) {
    return { kind: "help", commandPath };
  }

  if (options["version"] === true) {
    return { kind: "version" };
  }

  const resolvedSpec = findCommandSpec(root, commandPath);
  if (resolvedSpec === null) {
    return {
      kind: "error",
      message: `Unknown command "${commandPath.join(" ")}".`,
      commandPath: [],
    };
  }

  // Invoking a group command without a subcommand (e.g. bare "daysplice" or "daysplice config") shows help
  if (resolvedSpec.subcommands !== undefined && resolvedSpec.subcommands.length > 0) {
    return { kind: "help", commandPath };
  }

  const expectedPositionals = resolvedSpec.positionals ?? [];
  if (positionals.length > expectedPositionals.length) {
    return {
      kind: "error",
      message: `Unexpected argument "${positionals[expectedPositionals.length] ?? ""}" for "daysplice ${commandPath.join(" ")}".`,
      commandPath,
    };
  }

  for (let i = 0; i < expectedPositionals.length; i += 1) {
    const posSpec = expectedPositionals[i];
    if (posSpec === undefined) {
      continue;
    }
    const provided = positionals[i];
    if (provided === undefined) {
      if (posSpec.required) {
        return {
          kind: "error",
          message: `Missing required argument <${posSpec.name}> for "daysplice ${commandPath.join(" ")}".`,
          commandPath,
        };
      }
      continue;
    }
    if (posSpec.enumValues !== undefined && !posSpec.enumValues.includes(provided)) {
      return {
        kind: "error",
        message: `Invalid <${posSpec.name}> "${provided}". Expected one of: ${posSpec.enumValues.join(", ")}.`,
        commandPath,
      };
    }
  }

  if (resolvedSpec.handlerId === undefined) {
    return {
      kind: "error",
      message: `Command "${commandPath.join(" ")}" has no executable handler.`,
      commandPath,
    };
  }

  return {
    kind: "command",
    handlerId: resolvedSpec.handlerId,
    commandPath,
    options,
    positionals,
  };
}
