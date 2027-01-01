import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { defaultMacOsAppSearchDirs, findMacOsAppBundle } from "../../src/server/icons/localApps.ts";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-local-apps-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("local macOS app lookup (#143)", () => {
  it("searches the system helper folders after the usual app folders", () => {
    expect(defaultMacOsAppSearchDirs("/Users/example")).toEqual([
      "/Applications",
      "/System/Applications",
      "/System/Applications/Utilities",
      "/System/Library/CoreServices",
      "/System/Library/CoreServices/Applications",
      "/Users/example/Applications",
    ]);
  });

  it("matches a bundle among a folder's direct entries by its normalized name", () => {
    const coreServices = makeTempDir();
    fs.mkdirSync(path.join(coreServices, "Finder.app"));
    fs.mkdirSync(path.join(coreServices, "Screen Sharing.app"));
    expect(findMacOsAppBundle("finder", [coreServices])).toBe(path.join(coreServices, "Finder.app"));
    expect(findMacOsAppBundle("screen-sharing", [coreServices])).toBe(path.join(coreServices, "Screen Sharing.app"));
  });

  it("finds system helpers whose bundle names drop the space in their display names", () => {
    const coreServices = makeTempDir();
    fs.mkdirSync(path.join(coreServices, "ControlCenter.app"));
    fs.mkdirSync(path.join(coreServices, "NotificationCenter.app"));
    expect(findMacOsAppBundle("control-center", [coreServices])).toBe(path.join(coreServices, "ControlCenter.app"));
    expect(findMacOsAppBundle("notification-center", [coreServices])).toBe(path.join(coreServices, "NotificationCenter.app"));
  });

  it("never looks inside nested folders or at files named like bundles", () => {
    const root = makeTempDir();
    fs.mkdirSync(path.join(root, "Nested", "Deep.app"), { recursive: true });
    fs.writeFileSync(path.join(root, "Fake.app"), "not a bundle");
    expect(findMacOsAppBundle("deep", [root])).toBeNull();
    expect(findMacOsAppBundle("fake", [root])).toBeNull();
    expect(findMacOsAppBundle("finder", [path.join(root, "missing")])).toBeNull();
  });

  it.runIf(process.platform === "darwin" && fs.existsSync("/System/Library/CoreServices/Finder.app"))(
    "finds Finder on this Mac",
    () => {
      expect(findMacOsAppBundle("finder", defaultMacOsAppSearchDirs(os.homedir()))).toBe(
        "/System/Library/CoreServices/Finder.app",
      );
    },
  );
});
