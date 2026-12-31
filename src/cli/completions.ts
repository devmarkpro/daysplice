import {
  CLI_COMMAND_TREE,
  GLOBAL_OPTIONS,
  type CliCommandSpec,
  type CliOptionSpec,
  type CompletionShell,
} from "./registry.ts";

const SAFE_COMMAND_OR_LONG_RE = /^[a-z0-9][a-z0-9-]*$/;
const SAFE_SHORT_OPT_RE = /^[A-Za-z0-9]$/;
const SAFE_ENUM_VALUE_RE = /^[A-Za-z0-9._:@/-]+$/;

interface FlattenedCommandNode {
  readonly path: readonly string[];
  readonly pathKey: string;
  readonly spec: CliCommandSpec;
  readonly effectiveOptions: readonly CliOptionSpec[];
}

function assertSafeIdentifier(value: string, pattern: RegExp, label: string): void {
  if (!pattern.test(value)) {
    throw new Error(
      `Unsafe CLI registry ${label} "${value}": contains characters not permitted in shell completion scripts.`,
    );
  }
}

function validateRegistryForCompletions(
  root: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
): void {
  const validateOption = (opt: CliOptionSpec): void => {
    assertSafeIdentifier(opt.long, SAFE_COMMAND_OR_LONG_RE, "option name");
    if (opt.short !== undefined) {
      assertSafeIdentifier(opt.short, SAFE_SHORT_OPT_RE, "short option");
    }
    for (const val of opt.enumValues ?? []) {
      assertSafeIdentifier(val, SAFE_ENUM_VALUE_RE, `enum value for --${opt.long}`);
    }
  };

  assertSafeIdentifier(root.name, SAFE_COMMAND_OR_LONG_RE, "root command name");
  for (const opt of globalOptions) {
    validateOption(opt);
  }

  const visit = (node: CliCommandSpec): void => {
    assertSafeIdentifier(node.name, SAFE_COMMAND_OR_LONG_RE, "command name");
    for (const opt of node.options) {
      validateOption(opt);
    }
    for (const pos of node.positionals ?? []) {
      assertSafeIdentifier(pos.name, SAFE_COMMAND_OR_LONG_RE, "positional name");
      for (const val of pos.enumValues ?? []) {
        assertSafeIdentifier(val, SAFE_ENUM_VALUE_RE, `enum value for <${pos.name}>`);
      }
    }
    for (const sub of node.subcommands ?? []) {
      visit(sub);
    }
  };
  visit(root);
}

function flattenCommandTree(
  root: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
): readonly FlattenedCommandNode[] {
  const nodes: FlattenedCommandNode[] = [];
  const visit = (spec: CliCommandSpec, currentPath: readonly string[]): void => {
    nodes.push({
      path: currentPath,
      pathKey: currentPath.join(" "),
      spec,
      effectiveOptions: [...spec.options, ...globalOptions],
    });
    for (const sub of spec.subcommands ?? []) {
      visit(sub, [...currentPath, sub.name]);
    }
  };
  visit(root, []);
  return nodes;
}

function collectNonRootPathKeys(nodes: readonly FlattenedCommandNode[]): readonly string[] {
  return nodes.filter((node) => node.path.length > 0).map((node) => node.pathKey);
}

function collectValueTakingFlagTokens(
  nodes: readonly FlattenedCommandNode[],
): readonly string[] {
  const flags = new Set<string>();
  for (const node of nodes) {
    for (const opt of node.effectiveOptions) {
      if (opt.type !== "boolean") {
        flags.add(`--${opt.long}`);
        if (opt.short !== undefined) {
          flags.add(`-${opt.short}`);
        }
      }
    }
  }
  return [...flags].sort((a, b) => a.localeCompare(b));
}

function normalizeSingleLine(text: string): string {
  return text.replace(/[\r\n]+/g, " ").replace(/\s+/g, " ").trim();
}

function escapePosixSingleQuoted(text: string): string {
  return normalizeSingleLine(text).replace(/'/g, "'\\''");
}

function escapeFishSingleQuoted(text: string): string {
  return normalizeSingleLine(text).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
}

function escapeZshArgDescription(text: string): string {
  return normalizeSingleLine(text)
    .replace(/\\/g, "\\\\")
    .replace(/\[/g, "\\[")
    .replace(/\]/g, "\\]")
    .replace(/:/g, "\\:");
}

function escapeZshValueList(values: readonly string[]): string {
  return values.map((v) => normalizeSingleLine(v).replace(/\\/g, "\\\\").replace(/:/g, "\\:")).join(" ");
}

function toZshFunctionName(binName: string, commandPath: readonly string[]): string {
  const raw = commandPath.length === 0 ? binName : `${binName}_${commandPath.join("_")}`;
  return `_${raw.replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

function toZshCsvHelperName(binName: string, optionLong: string): string {
  return `_${binName}_opt_${optionLong.replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

function collectZshCsvHelpers(
  binName: string,
  nodes: readonly FlattenedCommandNode[],
): ReadonlyMap<string, readonly string[]> {
  const helpers = new Map<string, readonly string[]>();
  for (const node of nodes) {
    for (const opt of node.effectiveOptions) {
      if (
        opt.type !== "boolean" &&
        opt.commaSeparated === true &&
        opt.enumValues !== undefined &&
        opt.enumValues.length > 0
      ) {
        const fnName = toZshCsvHelperName(binName, opt.long);
        if (!helpers.has(fnName)) {
          helpers.set(fnName, opt.enumValues);
        }
      }
    }
  }
  return helpers;
}

function buildZshOptionAction(binName: string, option: CliOptionSpec): string {
  if (option.type === "boolean") {
    return "";
  }
  const hint = escapeZshArgDescription(option.valueHint ?? option.long);
  if (option.pathHint === "dir") {
    return `:${hint}:_files -/`;
  }
  if (option.pathHint === "file") {
    return `:${hint}:_files`;
  }
  if (option.enumValues !== undefined && option.enumValues.length > 0) {
    if (option.commaSeparated === true) {
      return `:${hint}:${toZshCsvHelperName(binName, option.long)}`;
    }
    return `:${hint}:(${escapeZshValueList(option.enumValues)})`;
  }
  return `:${hint}:`;
}

function formatZshOptionSpecs(
  binName: string,
  options: readonly CliOptionSpec[],
): readonly string[] {
  const specs: string[] = [];
  for (const opt of options) {
    const desc = escapeZshArgDescription(opt.description);
    const action = buildZshOptionAction(binName, opt);
    const exclusion = opt.short !== undefined ? `(-${opt.short} --${opt.long})` : "";
    const longEquals = opt.type !== "boolean" ? "=" : "";
    if (opt.short !== undefined) {
      const shortEntry = `${exclusion}-${opt.short}[${desc}]${action}`;
      specs.push(`'${escapePosixSingleQuoted(shortEntry)}'`);
    }
    const longEntry = `${exclusion}--${opt.long}${longEquals}[${desc}]${action}`;
    specs.push(`'${escapePosixSingleQuoted(longEntry)}'`);
  }
  return specs;
}

function generateZshCompletion(
  root: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
): string {
  const binName = root.name;
  const nodes = flattenCommandTree(root, globalOptions);
  const csvHelpers = collectZshCsvHelpers(binName, nodes);
  const lines: string[] = [
    `#compdef ${binName}`,
    `# Generated automatically from the ${binName} CLI registry. Do not edit manually.`,
    "",
  ];

  // Dedicated helper functions for comma-separated enum options avoid double-escaping
  // colons (e.g. `read:devices`) through `_arguments` + `eval` + `_values`.
  for (const [fnName, values] of csvHelpers.entries()) {
    lines.push(`${fnName}() {`);
    lines.push("  local -a vals");
    lines.push("  vals=(");
    for (const val of values) {
      lines.push(`    '${escapePosixSingleQuoted(val)}'`);
    }
    lines.push("  )");
    lines.push("  _sequence -s , compadd -a vals");
    lines.push("}", "");
  }

  for (const node of nodes) {
    const fnName = toZshFunctionName(binName, node.path);
    const subcommands = node.spec.subcommands ?? [];
    const positionals = node.spec.positionals ?? [];
    const optSpecs = formatZshOptionSpecs(binName, node.effectiveOptions);

    lines.push(`${fnName}() {`);
    if (subcommands.length > 0) {
      lines.push('  local curcontext="$curcontext" context state state_descr line');
      lines.push("  typeset -A opt_args");
      lines.push("  local -a commands");
      lines.push("  commands=(");
      for (const sub of subcommands) {
        const entry = `${sub.name}:${normalizeSingleLine(sub.summary)}`;
        lines.push(`    '${escapePosixSingleQuoted(entry)}'`);
      }
      lines.push("  )");
      lines.push("  _arguments -C \\");
      for (const spec of optSpecs) {
        lines.push(`    ${spec} \\`);
      }
      lines.push("    '1:command:->subcommand' \\");
      lines.push("    '*::arg:->args'");
      lines.push('  case "$state" in');
      lines.push("    subcommand)");
      lines.push("      _describe -t commands 'commands' commands");
      lines.push("      ;;");
      lines.push("    args)");
      lines.push('      case "$line[1]" in');
      for (const sub of subcommands) {
        const childFn = toZshFunctionName(binName, [...node.path, sub.name]);
        lines.push(`        ${sub.name})`);
        lines.push(`          ${childFn}`);
        lines.push("          ;;");
      }
      lines.push("      esac");
      lines.push("      ;;");
      lines.push("  esac");
    } else {
      const argLines: string[] = [...optSpecs];
      for (let i = 0; i < positionals.length; i += 1) {
        const pos = positionals[i];
        if (pos === undefined) {
          continue;
        }
        const posDesc = escapeZshArgDescription(pos.name);
        const posAction =
          pos.enumValues !== undefined && pos.enumValues.length > 0
            ? `(${escapeZshValueList(pos.enumValues)})`
            : "";
        argLines.push(`'${escapePosixSingleQuoted(`${String(i + 1)}:${posDesc}:${posAction}`)}'`);
      }
      if (argLines.length === 0) {
        lines.push("  :");
      } else {
        lines.push("  _arguments \\");
        for (let i = 0; i < argLines.length; i += 1) {
          const suffix = i < argLines.length - 1 ? " \\" : "";
          lines.push(`    ${argLines[i] ?? ""}${suffix}`);
        }
      }
    }
    lines.push("}", "");
  }

  const rootFn = toZshFunctionName(binName, []);
  lines.push(
    `if [ "$funcstack[1]" = "${rootFn}" ]; then`,
    `  ${rootFn} "$@"`,
    "else",
    `  compdef ${rootFn} ${binName}`,
    "fi",
    "",
  );
  return lines.join("\n");
}

function generateBashCompletion(
  root: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
): string {
  const binName = root.name;
  const nodes = flattenCommandTree(root, globalOptions);
  const valueFlags = collectValueTakingFlagTokens(nodes);
  const knownNonRootPaths = collectNonRootPathKeys(nodes);

  const lines: string[] = [
    `# Bash completion for ${binName} (compatible with Bash 3.2+ and Bash 4/5)`,
    `# Generated automatically from the ${binName} CLI registry. Do not edit manually.`,
    "",
    `_${binName}_read_compgen() {`,
    "  local line",
    "  while IFS= read -r line; do",
    '    COMPREPLY+=("$line")',
    "  done",
    "}",
    "",
    `_${binName}_ltrim_colon() {`,
    '  local cur="$1"',
    '  if [[ "$COMP_WORDBREAKS" == *:* && "$cur" == *:* ]]; then',
    '    local colon_prefix="${cur%:*}:"',
    "    local idx=${#COMPREPLY[@]}",
    "    while [[ $idx -gt 0 ]]; do",
    "      idx=$((idx - 1))",
    '      COMPREPLY[$idx]="${COMPREPLY[$idx]#"$colon_prefix"}"',
    "    done",
    "  fi",
    "}",
    "",
    `_${binName}_complete_csv() {`,
    '  local cur="$1"',
    '  local values="$2"',
    '  local prefix=""',
    '  local part="$cur"',
    '  local existing=""',
    '  if [[ "$cur" == *,* ]]; then',
    '    prefix="${cur%,*},"',
    '    part="${cur##*,}"',
    '    existing=",${cur%,*},"',
    "  fi",
    "  local item",
    "  for item in $values; do",
    '    if [[ "$existing" != *",$item,"* && "$item" == "$part"* ]]; then',
    '      COMPREPLY+=("${prefix}${item}")',
    "    fi",
    "  done",
    "}",
    "",
    `_${binName}_completions() {`,
    "  # Reassemble COMP_WORDS across Readline '=' and ':' wordbreaks so both",
    "  # `--flag=value` and colon-delimited scopes (`read:devices`) parse accurately.",
    "  local -a words=()",
    "  local cword=0",
    "  local raw_i=0",
    "  local raw_count=${#COMP_WORDS[@]}",
    "  while [[ $raw_i -lt $raw_count ]]; do",
    '    local tok="${COMP_WORDS[$raw_i]}"',
    "    local out_idx=${#words[@]}",
    '    if [[ $out_idx -gt 0 && ( "$tok" == "=" || "$tok" == ":" ) ]]; then',
    '      words[$((out_idx - 1))]="${words[$((out_idx - 1))]}${tok}"',
    "      if [[ $raw_i -eq $COMP_CWORD ]]; then",
    "        cword=$((out_idx - 1))",
    "      fi",
    '      if [[ $((raw_i + 1)) -lt $raw_count ]]; then',
    "        raw_i=$((raw_i + 1))",
    '        local next_tok="${COMP_WORDS[$raw_i]}"',
    '        if [[ -n "$next_tok" ]]; then',
    '          words[$((out_idx - 1))]="${words[$((out_idx - 1))]}${next_tok}"',
    "        fi",
    "        if [[ $raw_i -eq $COMP_CWORD ]]; then",
    "          cword=$((out_idx - 1))",
    "        fi",
    "      fi",
    "    else",
    '      words+=("$tok")',
    "      if [[ $raw_i -eq $COMP_CWORD ]]; then",
    "        cword=$out_idx",
    "      fi",
    "    fi",
    "    raw_i=$((raw_i + 1))",
    "  done",
    "",
    '  local cur="${words[$cword]}"',
    '  local prev=""',
    "  if [[ $cword -gt 0 ]]; then",
    '    prev="${words[$((cword - 1))]}"',
    "  fi",
    "",
    '  local cmd_path=""',
    "  local pos_count=0",
    "  local i=1",
    "  while [[ $i -lt $cword ]]; do",
    '    local word="${words[$i]}"',
    '    if [[ "$word" == "--" ]]; then',
    "      break",
    "    fi",
    '    case "$word" in',
    ...(valueFlags.length > 0
      ? [`      ${valueFlags.join("|")})`, "        i=$((i + 2))", "        continue", "        ;;"]
      : []),
    "      -*)",
    "        i=$((i + 1))",
    "        continue",
    "        ;;",
    "    esac",
    '    local candidate="${cmd_path:+${cmd_path} }${word}"',
    '    case "$candidate" in',
    ...(knownNonRootPaths.length > 0
      ? [
          `      ${knownNonRootPaths.map((p) => `'${escapePosixSingleQuoted(p)}'`).join("|")})`,
          '        cmd_path="$candidate"',
          "        pos_count=0",
          "        ;;",
          "      *)",
          "        pos_count=$((pos_count + 1))",
          "        ;;",
        ]
      : ["      *)", "        pos_count=$((pos_count + 1))", "        ;;"]),
    "    esac",
    "    i=$((i + 1))",
    "  done",
    "",
    '  local opt_name="$prev"',
    '  local opt_val="$cur"',
    '  local inline_prefix=""',
    '  if [[ "$cur" == --*=* ]]; then',
    '    opt_name="${cur%%=*}"',
    '    opt_val="${cur#*=}"',
    '    if [[ "$COMP_WORDBREAKS" != *=* ]]; then',
    '      inline_prefix="${opt_name}="',
    "    fi",
    "  fi",
    "",
    "  COMPREPLY=()",
    '  case "$cmd_path" in',
  ];

  for (const node of nodes) {
    const subNames = (node.spec.subcommands ?? []).map((s) => s.name);
    const positionals = node.spec.positionals ?? [];
    const allFlags = node.effectiveOptions.flatMap((opt) =>
      opt.short !== undefined ? [`-${opt.short}`, `--${opt.long}`] : [`--${opt.long}`],
    );
    const valueOpts = node.effectiveOptions.filter((opt) => opt.type !== "boolean");

    lines.push(`    '${escapePosixSingleQuoted(node.pathKey)}')`);
    if (valueOpts.length > 0) {
      lines.push('      case "$opt_name" in');
      for (const opt of valueOpts) {
        const patterns =
          opt.short !== undefined ? `-${opt.short}|--${opt.long}` : `--${opt.long}`;
        lines.push(`        ${patterns})`);
        if (opt.pathHint === "dir") {
          lines.push("          compopt -o filenames 2>/dev/null || true");
          lines.push(`          _${binName}_read_compgen < <(compgen -d -- "$opt_val")`);
        } else if (opt.pathHint === "file") {
          lines.push("          compopt -o filenames 2>/dev/null || true");
          lines.push(`          _${binName}_read_compgen < <(compgen -f -- "$opt_val")`);
        } else if (opt.enumValues !== undefined && opt.enumValues.length > 0) {
          const vals = escapePosixSingleQuoted(opt.enumValues.join(" "));
          if (opt.commaSeparated === true) {
            lines.push(`          _${binName}_complete_csv "$opt_val" '${vals}'`);
          } else {
            lines.push(`          _${binName}_read_compgen < <(compgen -W '${vals}' -- "$opt_val")`);
          }
          lines.push(`          _${binName}_ltrim_colon "$opt_val"`);
        }
        lines.push('          if [[ -n "$inline_prefix" ]]; then');
        lines.push('            COMPREPLY=("${COMPREPLY[@]/#/$inline_prefix}")');
        lines.push("          fi");
        lines.push("          return 0");
        lines.push("          ;;");
      }
      lines.push("      esac");
    }

    const flagWordList = escapePosixSingleQuoted(allFlags.join(" "));
    lines.push('      if [[ "$cur" == -* ]]; then');
    lines.push(`        _${binName}_read_compgen < <(compgen -W '${flagWordList}' -- "$cur")`);
    if (subNames.length > 0) {
      const subList = escapePosixSingleQuoted(subNames.join(" "));
      lines.push("      elif [[ $pos_count -eq 0 ]]; then");
      lines.push(`        _${binName}_read_compgen < <(compgen -W '${subList}' -- "$cur")`);
    } else if (positionals.some((p) => p.enumValues !== undefined && p.enumValues.length > 0)) {
      lines.push("      else");
      lines.push('        case "$pos_count" in');
      for (let idx = 0; idx < positionals.length; idx += 1) {
        const pos = positionals[idx];
        if (pos?.enumValues !== undefined && pos.enumValues.length > 0) {
          const vals = escapePosixSingleQuoted(pos.enumValues.join(" "));
          lines.push(`          ${String(idx)})`);
          lines.push(`            _${binName}_read_compgen < <(compgen -W '${vals}' -- "$cur")`);
          lines.push("            ;;");
        }
      }
      lines.push("        esac");
    }
    lines.push("      fi");
    lines.push("      return 0");
    lines.push("      ;;");
  }

  lines.push("  esac", "}", "", `complete -F _${binName}_completions ${binName}`, "");
  return lines.join("\n");
}

function generateFishCompletion(
  root: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
): string {
  const binName = root.name;
  const nodes = flattenCommandTree(root, globalOptions);
  const valueFlags = collectValueTakingFlagTokens(nodes);
  const knownNonRootPaths = collectNonRootPathKeys(nodes);

  const lines: string[] = [
    `# Fish completion for ${binName}`,
    `# Generated automatically from the ${binName} CLI registry. Do not edit manually.`,
    "",
    `complete -c ${binName} -f`,
    "",
    `function __${binName}_parse_context`,
    "  set -l tokens (commandline -opc)",
    "  set -l path ''",
    "  set -l pos_count 0",
    "  set -l i 2",
    "  set -l count (count $tokens)",
    "  while test $i -le $count",
    "    set -l word $tokens[$i]",
    '    if test "$word" = "--"',
    "      break",
    "    end",
    "    switch $word",
    ...(valueFlags.length > 0
      ? [
          `      case ${valueFlags.map((f) => `'${escapeFishSingleQuoted(f)}'`).join(" ")}`,
          "        set i (math $i + 2)",
          "        continue",
        ]
      : []),
    "      case '-*'",
    "        set i (math $i + 1)",
    "        continue",
    "    end",
    '    set -l candidate "$word"',
    '    if test -n "$path"',
    '      set candidate "$path $word"',
    "    end",
    "    switch $candidate",
    ...(knownNonRootPaths.length > 0
      ? [
          `      case ${knownNonRootPaths.map((p) => `'${escapeFishSingleQuoted(p)}'`).join(" ")}`,
          "        set path $candidate",
          "        set pos_count 0",
          "      case '*'",
          "        set pos_count (math $pos_count + 1)",
        ]
      : ["      case '*'", "        set pos_count (math $pos_count + 1)"]),
    "    end",
    "    set i (math $i + 1)",
    "  end",
    '  echo "$path|$pos_count"',
    "end",
    "",
    `function __${binName}_is_path`,
    `  set -l ctx (string split '|' -- (__${binName}_parse_context))`,
    '  test "$ctx[1]" = "$argv[1]"',
    "end",
    "",
    `function __${binName}_is_path_pos`,
    `  set -l ctx (string split '|' -- (__${binName}_parse_context))`,
    '  test "$ctx[1]" = "$argv[1]" -a "$ctx[2]" = "$argv[2]"',
    "end",
    "",
    `function __${binName}_complete_csv`,
    "  set -l cur (commandline -ct)",
    "  set cur (string replace -r -- '^--[^=]*=' '' \"$cur\")",
    "  set -l prefix ''",
    "  set -l existing ''",
    '  if string match -q "*,*" -- "$cur"',
    "    set prefix (string replace -r '[^,]*$' '' -- \"$cur\")",
    '    set existing ",$prefix"',
    "  end",
    "  for item in $argv",
    '    if not string match -q "*,$item,*" -- "$existing"',
    '      echo "$prefix$item"',
    "    end",
    "  end",
    "end",
    "",
  ];

  for (const node of nodes) {
    const escapedKey = escapeFishSingleQuoted(node.pathKey);
    const cond = `__${binName}_is_path '${escapedKey}'`;

    for (const sub of node.spec.subcommands ?? []) {
      const desc = escapeFishSingleQuoted(sub.summary);
      lines.push(
        `complete -c ${binName} -n "__${binName}_is_path_pos '${escapedKey}' 0" -a '${escapeFishSingleQuoted(sub.name)}' -d '${desc}'`,
      );
    }

    const positionals = node.spec.positionals ?? [];
    for (let idx = 0; idx < positionals.length; idx += 1) {
      const pos = positionals[idx];
      if (pos?.enumValues !== undefined && pos.enumValues.length > 0) {
        const desc = escapeFishSingleQuoted(pos.description);
        for (const val of pos.enumValues) {
          lines.push(
            `complete -c ${binName} -n "__${binName}_is_path_pos '${escapedKey}' ${String(idx)}" -a '${escapeFishSingleQuoted(val)}' -d '${desc}'`,
          );
        }
      }
    }

    for (const opt of node.effectiveOptions) {
      const parts = [`complete -c ${binName}`, `-n "${cond}"`];
      if (opt.short !== undefined) {
        parts.push(`-s ${opt.short}`);
      }
      parts.push(`-l ${opt.long}`);
      if (opt.type !== "boolean") {
        parts.push("-r");
      }
      if (opt.pathHint === "file") {
        parts.push("-F");
      } else if (opt.pathHint === "dir") {
        parts.push('-x -a "(__fish_complete_directories)"');
      } else if (opt.enumValues !== undefined && opt.enumValues.length > 0) {
        if (opt.commaSeparated === true) {
          const vals = opt.enumValues.map((v) => `'${escapeFishSingleQuoted(v)}'`).join(" ");
          parts.push(`-x -a "(__${binName}_complete_csv ${vals})"`);
        } else {
          const vals = escapeFishSingleQuoted(opt.enumValues.join(" "));
          parts.push(`-x -a '${vals}'`);
        }
      }
      parts.push(`-d '${escapeFishSingleQuoted(opt.description)}'`);
      lines.push(parts.join(" "));
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}

export function generateCompletionScript(
  shell: CompletionShell,
  root: CliCommandSpec = CLI_COMMAND_TREE,
  globalOptions: readonly CliOptionSpec[] = GLOBAL_OPTIONS,
): string {
  validateRegistryForCompletions(root, globalOptions);
  switch (shell) {
    case "zsh":
      return generateZshCompletion(root, globalOptions);
    case "bash":
      return generateBashCompletion(root, globalOptions);
    case "fish":
      return generateFishCompletion(root, globalOptions);
  }
}
