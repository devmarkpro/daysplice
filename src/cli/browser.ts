import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { isLoopbackHost } from "../server/config.ts";

export interface BrowserLaunchCommand {
  readonly command: string;
  readonly args: readonly string[];
}

export interface BrowserLaunchResult {
  readonly launched: boolean;
  readonly error?: string;
}

export function buildOpenBrowserCommand(
  rawUrl: string,
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
): BrowserLaunchCommand {
  const parsed = new URL(rawUrl);
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    !isLoopbackHost(parsed.hostname)
  ) {
    throw new Error(`Refusing to open non-loopback URL in browser: "${rawUrl}".`);
  }
  const safeUrl = parsed.toString();

  if (platform === "darwin") {
    return { command: "open", args: [safeUrl] };
  }
  if (platform === "win32") {
    const systemRoot = env["SystemRoot"]?.trim() || "C:\\Windows";
    return {
      command: path.win32.join(systemRoot, "System32", "rundll32.exe"),
      args: ["url.dll,FileProtocolHandler", safeUrl],
    };
  }
  return { command: "xdg-open", args: [safeUrl] };
}

export async function openUrlInBrowser(
  rawUrl: string,
  platform: NodeJS.Platform = process.platform,
  env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<BrowserLaunchResult> {
  let command: string;
  let args: readonly string[];
  try {
    ({ command, args } = buildOpenBrowserCommand(rawUrl, platform, env));
  } catch (error: unknown) {
    return {
      launched: false,
      error: error instanceof Error ? error.message : "Failed to launch browser.",
    };
  }

  return new Promise<BrowserLaunchResult>((resolve) => {
    let settled = false;
    const finish = (result: BrowserLaunchResult): void => {
      if (!settled) {
        settled = true;
        resolve(result);
      }
    };

    try {
      const child = spawn(command, [...args], {
        cwd: os.homedir(),
        shell: false,
        detached: true,
        stdio: "ignore",
      });
      child.once("error", (error: Error) => {
        finish({ launched: false, error: error.message });
      });
      child.once("spawn", () => {
        child.unref();
        finish({ launched: true });
      });
    } catch (error: unknown) {
      finish({
        launched: false,
        error: error instanceof Error ? error.message : "Failed to launch browser.",
      });
    }
  });
}
