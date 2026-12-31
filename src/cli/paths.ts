import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import sea from "node:sea";
import { getPackageRoot } from "../server/config.ts";

export interface ResolveCliDataDirOptions {
  readonly explicitDataDir?: string | undefined;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
  readonly platform?: NodeJS.Platform;
  readonly homedir?: string;
  readonly isRepoCheckout?: boolean;
  readonly isSea?: boolean;
}

export interface InspectedCliDataPaths {
  readonly dataDir: string;
  readonly configPath: string;
  readonly databasePath: string;
  readonly backupsDir: string;
  readonly dataDirExists: boolean;
  readonly dataDirIsSymlink: boolean;
  readonly configExists: boolean;
  readonly configIsSymlink: boolean;
  readonly configPermissionsOk: boolean;
  readonly configPermissionWarning: string | null;
  readonly databaseExists: boolean;
}

export function isRunningAsSea(): boolean {
  try {
    return typeof sea.isSea === "function" && sea.isSea();
  } catch {
    return false;
  }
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
  const platform = options.platform ?? process.platform;
  const defaultGetuid =
    typeof process.getuid === "function" ? process.getuid.bind(process) : undefined;
  const getuid = options.getuid ?? defaultGetuid;

  const dataDir = path.resolve(cwd, options.dataDir);
  const explicitCfg = options.explicitConfigPath?.trim();
  const configPath =
    explicitCfg !== undefined && explicitCfg.length > 0
      ? path.resolve(cwd, explicitCfg)
      : path.join(dataDir, "config.json");
  const databasePath = path.join(dataDir, "daysplice.sqlite");
  const backupsDir = path.join(dataDir, "backups");

  let dataDirExists = false;
  let dataDirIsSymlink = false;
  try {
    const dirStat = fs.lstatSync(dataDir);
    dataDirExists = true;
    dataDirIsSymlink = dirStat.isSymbolicLink();
  } catch {
    // Missing or inaccessible data directory keeps defaults (false)
  }

  const databaseExists = fs.existsSync(databasePath);

  let configExists = false;
  let configIsSymlink = false;
  let configPermissionsOk = !dataDirIsSymlink;
  let configPermissionWarning: string | null = dataDirIsSymlink
    ? `Data directory "${dataDir}" must not be a symbolic link.`
    : null;

  const appendWarning = (message: string): void => {
    configPermissionsOk = false;
    configPermissionWarning =
      configPermissionWarning === null ? message : `${configPermissionWarning} ${message}`;
  };

  try {
    const stat = fs.lstatSync(configPath);
    configExists = true;
    if (stat.isSymbolicLink()) {
      configIsSymlink = true;
      appendWarning(`Config file "${configPath}" must not be a symbolic link.`);
    } else if (!stat.isFile()) {
      appendWarning(`Config path "${configPath}" must be a regular file.`);
    } else if (platform !== "win32") {
      if ((stat.mode & 0o077) !== 0) {
        appendWarning(
          `Config file "${configPath}" has overly broad permissions; run "chmod 600 ${configPath}".`,
        );
      } else if (getuid !== undefined && stat.uid !== getuid()) {
        appendWarning(`Config file "${configPath}" is not owned by the current user.`);
      }
    }
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { readonly code: unknown }).code)
        : "";
    if (code !== "ENOENT") {
      appendWarning(`Unable to inspect config file "${configPath}".`);
    }
  }

  return {
    dataDir,
    configPath,
    databasePath,
    backupsDir,
    dataDirExists,
    dataDirIsSymlink,
    configExists,
    configIsSymlink,
    configPermissionsOk,
    configPermissionWarning,
    databaseExists,
  };
}
