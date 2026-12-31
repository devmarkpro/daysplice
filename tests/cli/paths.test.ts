import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  inspectCliDataPaths,
  isDayspliceRepoCheckout,
  resolveCliDataDir,
  resolveOsAppDataDir,
} from "../../src/cli/index.ts";
import { getPackageRoot } from "../../src/server/config.ts";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-cli-paths-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("CLI OS data directory resolution and config permission inspection (#54)", () => {
  it("resolves OS-standard app data directories across macOS, Linux/XDG, and Windows", () => {
    expect(
      resolveOsAppDataDir({
        platform: "darwin",
        env: {},
        homedir: "/Users/alex",
      }),
    ).toBe(path.join("/Users/alex", "Library", "Application Support", "Daysplice"));

    expect(
      resolveOsAppDataDir({
        platform: "linux",
        env: {},
        homedir: "/home/alex",
      }),
    ).toBe(path.join("/home/alex", ".local", "share", "daysplice"));

    expect(
      resolveOsAppDataDir({
        platform: "linux",
        env: { XDG_DATA_HOME: "/var/lib/xdg" },
        homedir: "/home/alex",
      }),
    ).toBe(path.join("/var/lib/xdg", "daysplice"));

    expect(
      resolveOsAppDataDir({
        platform: "win32",
        env: { APPDATA: "C:\\Users\\alex\\AppData\\Roaming" },
        homedir: "C:\\Users\\alex",
      }),
    ).toBe(path.join("C:\\Users\\alex\\AppData\\Roaming", "Daysplice"));

    expect(
      resolveOsAppDataDir({
        platform: "win32",
        env: {},
        homedir: "C:\\Users\\alex",
      }),
    ).toBe(path.join("C:\\Users\\alex", "AppData", "Roaming", "Daysplice"));
  });

  it("applies exact precedence: --data-dir > DAYSPLICE_DATA_DIR > repo ./data (non-SEA) > OS dir", () => {
    const cwd = "/work/daysplice-repo";
    expect(
      resolveCliDataDir({
        explicitDataDir: "./custom-data",
        env: { DAYSPLICE_DATA_DIR: "/env/data" },
        cwd,
        platform: "darwin",
        homedir: "/Users/alex",
        isRepoCheckout: true,
        isSea: false,
      }),
    ).toBe(path.resolve(cwd, "custom-data"));

    expect(
      resolveCliDataDir({
        env: { DAYSPLICE_DATA_DIR: "/env/data" },
        cwd,
        platform: "darwin",
        homedir: "/Users/alex",
        isRepoCheckout: true,
        isSea: false,
      }),
    ).toBe(path.resolve(cwd, "/env/data"));

    expect(
      resolveCliDataDir({
        env: {},
        cwd,
        platform: "darwin",
        homedir: "/Users/alex",
        isRepoCheckout: true,
        isSea: false,
      }),
    ).toBe(path.resolve(cwd, "data"));

    // Standalone SEA binary always prefers OS app data dir even if launched inside a repo folder
    expect(
      resolveCliDataDir({
        env: {},
        cwd,
        platform: "darwin",
        homedir: "/Users/alex",
        isRepoCheckout: true,
        isSea: true,
      }),
    ).toBe(path.join("/Users/alex", "Library", "Application Support", "Daysplice"));
  });

  it("inspects config.json permissions, symlinks, and owner mismatches safely", () => {
    const dir = createTempDir();

    // Missing config is fine
    const missing = inspectCliDataPaths({ dataDir: dir });
    expect(missing.configExists).toBe(false);
    expect(missing.configPermissionsOk).toBe(true);
    expect(missing.configPermissionWarning).toBeNull();

    // 0600 regular file is valid
    const cfgPath = path.join(dir, "config.json");
    fs.writeFileSync(cfgPath, '{"reportingTimeZone":"UTC"}\n', { mode: 0o600 });
    const valid = inspectCliDataPaths({ dataDir: dir, platform: "darwin" });
    expect(valid.configExists).toBe(true);
    expect(valid.configIsSymlink).toBe(false);
    expect(valid.configPermissionsOk).toBe(true);

    // Owner mismatch flagged
    const wrongOwner = inspectCliDataPaths({
      dataDir: dir,
      platform: "darwin",
      getuid: () => -1,
    });
    expect(wrongOwner.configPermissionsOk).toBe(false);
    expect(wrongOwner.configPermissionWarning).toMatch(/not owned by the current user/);

    // Group/world readable flagged
    fs.chmodSync(cfgPath, 0o644);
    const broad = inspectCliDataPaths({ dataDir: dir, platform: "darwin" });
    expect(broad.configPermissionsOk).toBe(false);
    expect(broad.configPermissionWarning).toMatch(/chmod 600/);

    // Symlinked config.json flagged
    const linkPath = path.join(dir, "link-config.json");
    fs.symlinkSync(cfgPath, linkPath);
    const symlinked = inspectCliDataPaths({
      dataDir: dir,
      explicitConfigPath: linkPath,
      platform: "darwin",
    });
    expect(symlinked.configIsSymlink).toBe(true);
    expect(symlinked.configPermissionsOk).toBe(false);
    expect(symlinked.configPermissionWarning).toMatch(/symbolic link/);

    // Symlinked dataDir flagged
    const linkDataDir = path.join(createTempDir(), "linked-data");
    fs.symlinkSync(dir, linkDataDir);
    const symlinkedDir = inspectCliDataPaths({ dataDir: linkDataDir, platform: "darwin" });
    expect(symlinkedDir.dataDirIsSymlink).toBe(true);
    expect(symlinkedDir.configPermissionsOk).toBe(false);
    expect(symlinkedDir.configPermissionWarning).toMatch(/Data directory .* symbolic link/);
  });

  it("recognizes only this CLI's real package root as a source checkout and rejects spoofed repos", () => {
    const ownRoot = getPackageRoot();
    expect(isDayspliceRepoCheckout(ownRoot)).toBe(true);

    // Untrusted foreign folder claiming name: "daysplice" must NOT be treated as repo checkout
    const spoofedDir = createTempDir();
    fs.writeFileSync(path.join(spoofedDir, "package.json"), JSON.stringify({ name: "daysplice" }));
    expect(isDayspliceRepoCheckout(spoofedDir)).toBe(false);
  });
});
