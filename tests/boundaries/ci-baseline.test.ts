import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repoRoot = process.cwd();

interface PackageJsonShape {
  readonly scripts: Record<string, string>;
  readonly devDependencies: Record<string, string>;
}

interface PackageLockShape {
  readonly packages?: Record<string, { readonly version?: string; readonly resolved?: string }>;
}

describe("CI workflow and visual baseline pinning", () => {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"),
  ) as PackageJsonShape;
  const packageLock = JSON.parse(
    fs.readFileSync(path.join(repoRoot, "package-lock.json"), "utf8"),
  ) as PackageLockShape;
  const ciWorkflow = fs.readFileSync(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8");

  it("pins @playwright/test to an exact version matching package-lock.json and the CI container image", () => {
    const playwrightSpec = packageJson.devDependencies["@playwright/test"] ?? "";
    expect(playwrightSpec).toMatch(/^\d+\.\d+\.\d+$/);

    const lockedVersion = packageLock.packages?.["node_modules/@playwright/test"]?.version;
    expect(lockedVersion).toBe(playwrightSpec);

    const expectedImagePrefix = `mcr.microsoft.com/playwright:v${playwrightSpec}-noble@sha256:`;
    expect(ciWorkflow).toContain(expectedImagePrefix);
    expect(ciWorkflow).toContain("runs-on: ubuntu-24.04");
  });

  // CI and contributors install from the public registry. A lockfile written
  // behind a private mirror records URLs that nobody else can resolve.
  it("resolves every locked package from the public npm registry", () => {
    const foreign = Object.entries(packageLock.packages ?? {})
      .filter(([, entry]) => entry.resolved !== undefined && !entry.resolved.startsWith("https://registry.npmjs.org/"))
      .map(([name, entry]) => `${name} -> ${entry.resolved}`);
    expect(foreign).toEqual([]);
  });

  it("runs npm ci and every check pipeline step without contacting a live ActivityWatch server", () => {
    expect(ciWorkflow).toContain("node-version-file: .node-version");
    expect(ciWorkflow).toContain("npm ci --ignore-scripts");
    expect(ciWorkflow).toContain("DAYSPLICE_AW_URL: http://127.0.0.1:1");
    expect(ciWorkflow).toContain("TZ: UTC");

    const checkScript = packageJson.scripts["check"] ?? "";
    const checkCommands = checkScript
      .split("&&")
      .map((part) => part.trim())
      .filter((part) => part.length > 0);

    expect(checkCommands.length).toBeGreaterThanOrEqual(6);
    for (const command of checkCommands) {
      expect(ciWorkflow, `CI workflow must run "${command}"`).toContain(command);
    }
  });

  it("uploads Playwright failure artifacts when checks fail", () => {
    expect(ciWorkflow).toContain("actions/upload-artifact@v7");
    expect(ciWorkflow).toContain("playwright-report/");
    expect(ciWorkflow).toContain("test-results/");
    expect(ciWorkflow).toMatch(/if:\s*\$\{\{\s*!cancelled\(\)\s*&&\s*failure\(\)\s*\}\}/);
  });
});
