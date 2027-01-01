import os from "node:os";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import type { ParsedOptionValue } from "./parser.ts";
import { openUrlInBrowser, type BrowserLaunchResult } from "./browser.ts";
import {
  inspectCliDataPaths,
  resolveCliDataDir,
  type InspectedCliDataPaths,
} from "./paths.ts";

export interface CliIo {
  readonly writeStdout: (text: string) => void;
  readonly writeStderr: (text: string) => void;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly cwd: string;
  readonly platform: NodeJS.Platform;
  readonly homedir: string;
  readonly openBrowser: (url: string) => Promise<BrowserLaunchResult> | BrowserLaunchResult;
  readonly confirm?: (prompt: string) => Promise<boolean>;
}

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CliUsageError";
  }
}

export function nonEmptyString(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

export function formatHostForUrl(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

/**
 * Strips C0/C1 control characters (including ESC / ANSI / OSC sequences)
 * before printing untrusted remote diagnostic text to a terminal.
 */
export function sanitizeTerminalText(value: string): string {
  let out = "";
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if ((code >= 0x00 && code <= 0x1f) || (code >= 0x7f && code <= 0x9f)) {
      continue;
    }
    out += value.charAt(i);
  }
  return out;
}

export function createDefaultCliIo(): CliIo {
  return {
    writeStdout: (text: string) => {
      process.stdout.write(text);
    },
    writeStderr: (text: string) => {
      process.stderr.write(text);
    },
    env: process.env,
    cwd: process.cwd(),
    platform: process.platform,
    homedir: os.homedir(),
    openBrowser: (url: string) => openUrlInBrowser(url, process.platform, process.env),
    confirm: async (prompt: string): Promise<boolean> => {
      if (!process.stdin.isTTY || !process.stderr.isTTY) {
        return false;
      }
      // Write interactive prompts to stderr so stdout stays strictly clean for --json output.
      const rl = createInterface({ input: process.stdin, output: process.stderr });
      try {
        const answer = (await rl.question(prompt)).trim().toLowerCase();
        return answer === "y" || answer === "yes";
      } finally {
        rl.close();
      }
    },
  };
}

export function getStringOption(
  options: Readonly<Record<string, ParsedOptionValue>>,
  key: string,
): string | undefined {
  const value = options[key];
  return typeof value === "string" ? value : undefined;
}

export function getIntOption(
  options: Readonly<Record<string, ParsedOptionValue>>,
  key: string,
): number | undefined {
  const value = options[key];
  return typeof value === "number" ? value : undefined;
}

export function getBooleanOption(
  options: Readonly<Record<string, ParsedOptionValue>>,
  key: string,
): boolean {
  return options[key] === true;
}

export function resolveCommandDataPaths(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): {
  readonly dataDir: string;
  readonly explicitConfigPath: string | undefined;
  readonly inspected: InspectedCliDataPaths;
} {
  const explicitDataDir = nonEmptyString(getStringOption(options, "data-dir"));
  const explicitConfigPath =
    nonEmptyString(getStringOption(options, "config")) ??
    nonEmptyString(io.env["DAYSPLICE_CONFIG_PATH"]);
  const dataDir = resolveCliDataDir({
    explicitDataDir,
    env: io.env,
    cwd: io.cwd,
    platform: io.platform,
    homedir: io.homedir,
  });
  const inspected = inspectCliDataPaths({
    dataDir,
    explicitConfigPath,
    cwd: io.cwd,
    platform: io.platform,
  });
  return { dataDir, explicitConfigPath, inspected };
}
