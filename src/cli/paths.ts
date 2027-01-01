import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { getPackageRoot } from "../server/config.ts";
import { inspectOwnerOnlyConfigPaths, type InspectedConfigDataPaths } from "../server/configStore.ts";
import { isSeaRuntime } from "../server/embeddedClient.ts";

export interface ResolveCliDataDirOptions {
  readonly explicitDataDir?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly platform?: NodeJS.Platform;
  readonly homedir?: string;
  readonly isRepoCheckout?: boolean;
  readonly isSea?: boolean;
}

export type InspectedCliDataPaths = InspectedConfigDataPaths;

export function isRunningAsSea(): boolean {
  return isSeaRuntime();
}

/**
 * Returns true only when `cwd` resolves to the exact realpath of this CLI's own
 * Daysplice package root (prevents untrusted third-party repos that declare
 * `"name": "daysplice"` from hijacking `./data`).
 */
export function isDayspliceRepoCheckout(
  cwd: string,
  packageRoot: string = getPackageRoot(),
): boolean {
  try {
    if (!fs.existsSync(path.join(packageRoot, "package.json"))) {
      return false;
    }
    return fs.realpathSync(cwd) === fs.realpathSync(packageRoot);
  } catch {
    return false;
  }
}

export function resolveOsAppDataDir(options?: {
  readonly platform?: NodeJS.Platform;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly homedir?: string;
}): string {
  const platform = options?.platform ?? process.platform;
  const env = options?.env ?? process.env;
  const homedir = options?.homedir ?? os.homedir();

  if (platform === "darwin") {
    return path.join(homedir, "Library", "Application Support", "Daysplice");
  }
  if (platform === "win32") {
    const appData = env["APPDATA"]?.trim();
    const base =
      appData !== undefined && appData.length > 0
        ? appData
        : path.join(homedir, "AppData", "Roaming");
    return path.join(base, "Daysplice");
  }

  const xdgDataHome = env["XDG_DATA_HOME"]?.trim();
  const base =
    xdgDataHome !== undefined && xdgDataHome.length > 0
      ? xdgDataHome
      : path.join(homedir, ".local", "share");
  return path.join(base, "daysplice");
}

export function resolveCliDataDir(options: ResolveCliDataDirOptions = {}): string {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const platform = options.platform ?? process.platform;
  const homedir = options.homedir ?? os.homedir();

  const explicit = options.explicitDataDir?.trim();
  if (explicit !== undefined && explicit.length > 0) {
    return path.resolve(cwd, explicit);
  }

  const envDataDir = env["DAYSPLICE_DATA_DIR"]?.trim();
  if (envDataDir !== undefined && envDataDir.length > 0) {
    return path.resolve(cwd, envDataDir);
  }

  const runningSea = options.isSea ?? isRunningAsSea();
  const repoCheckout = options.isRepoCheckout ?? isDayspliceRepoCheckout(cwd);
  if (!runningSea && repoCheckout) {
    return path.resolve(cwd, "data");
  }

  return resolveOsAppDataDir({ platform, env, homedir });
}

export function inspectCliDataPaths(options: {
  readonly dataDir: string;
  readonly explicitConfigPath?: string | undefined;
  readonly cwd?: string;
  readonly platform?: NodeJS.Platform;
  readonly getuid?: (() => number) | undefined;
}): InspectedCliDataPaths {
  const cwd = options.cwd ?? process.cwd();
  const dataDir = path.resolve(cwd, options.dataDir);
  const explicitCfg = options.explicitConfigPath?.trim();
  const configPath =
    explicitCfg !== undefined && explicitCfg.length > 0
      ? path.resolve(cwd, explicitCfg)
      : path.join(dataDir, "config.json");

  return inspectOwnerOnlyConfigPaths({
    dataDir,
    configPath,
    platform: options.platform,
    getuid: options.getuid,
  });
}
