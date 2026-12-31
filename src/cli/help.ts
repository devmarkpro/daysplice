import { CONTRACT_VERSION } from "../contracts/index.ts";
import { findCommandSpec, type CliCommandSpec, type CliOptionSpec } from "./registry.ts";

function formatOptionFlagLabel(option: CliOptionSpec): string {
  const shortPart = option.short !== undefined ? `-${option.short}, ` : "    ";
  const valuePart = option.valueHint !== undefined ? ` <${option.valueHint}>` : "";
  return `${shortPart}--${option.long}${valuePart}`;
}

function formatOptionDescription(option: CliOptionSpec): string {
  const meta: string[] = [];
  if (option.defaultLabel !== undefined) {
    meta.push(`default: ${option.defaultLabel}`);
  }
  if (option.envVar !== undefined) {
    meta.push(`env: ${option.envVar}`);
  }
  return meta.length > 0 ? `${option.description} (${meta.join(", ")})` : option.description;
}

function formatOptionSection(title: string, options: readonly CliOptionSpec[]): string[] {
  if (options.length === 0) {
    return [];
  }
  const labels = options.map(formatOptionFlagLabel);
  const maxWidth = Math.max(...labels.map((label) => label.length), 20);
  const lines = [title];
  for (let idx = 0; idx < options.length; idx += 1) {
    const opt = options[idx];
    const label = labels[idx];
    if (opt === undefined || label === undefined) {
      continue;
    }
    lines.push(`  ${label.padEnd(maxWidth + 2)}${formatOptionDescription(opt)}`);
  }
  lines.push("");
  return lines;
}

export function formatCliVersion(appVersion: string): string {
  return `daysplice v${appVersion} (contract v${CONTRACT_VERSION})\n`;
}

export function formatCliHelp(
  commandPath: readonly string[],
  root: CliCommandSpec,
  globalOptions: readonly CliOptionSpec[],
  appVersion: string,
): string {
  const spec = findCommandSpec(root, commandPath) ?? root;
  const fullName = commandPath.length > 0 ? `daysplice ${commandPath.join(" ")}` : "daysplice";

  const usageParts = [fullName];
  if (spec.subcommands !== undefined && spec.subcommands.length > 0) {
    usageParts.push("<command>");
  }
  for (const pos of spec.positionals ?? []) {
    usageParts.push(pos.required ? `<${pos.name}>` : `[${pos.name}]`);
  }
  usageParts.push("[options]");

  const lines: string[] = [
    `daysplice v${appVersion} — ${spec.summary}`,
    "",
    spec.description,
    "",
    "Usage:",
    `  ${usageParts.join(" ")}`,
    "",
  ];

  if (spec.subcommands !== undefined && spec.subcommands.length > 0) {
    const maxName = Math.max(...spec.subcommands.map((sub) => sub.name.length), 12);
    lines.push("Commands:");
    for (const sub of spec.subcommands) {
      lines.push(`  ${sub.name.padEnd(maxName + 2)}${sub.summary}`);
    }
    lines.push("");
  }

  if (spec.positionals !== undefined && spec.positionals.length > 0) {
    const maxPos = Math.max(...spec.positionals.map((pos) => pos.name.length + 2), 12);
    lines.push("Arguments:");
    for (const pos of spec.positionals) {
      const token = pos.required ? `<${pos.name}>` : `[${pos.name}]`;
      lines.push(`  ${token.padEnd(maxPos + 2)}${pos.description}`);
    }
    lines.push("");
  }

  lines.push(...formatOptionSection("Options:", spec.options));
  lines.push(...formatOptionSection("Global options:", globalOptions));

  if (spec.examples !== undefined && spec.examples.length > 0) {
    lines.push("Examples:");
    for (const example of spec.examples) {
      lines.push(`  ${example}`);
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
