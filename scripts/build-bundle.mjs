import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  bundleCliEntrypoint,
  collectValidatedClientAssets,
  readAppVersion,
} from "./lib/packaging.mjs";

const REPO_ROOT = process.cwd();
const CLIENT_DIST_DIR = path.join(REPO_ROOT, "dist", "client");
const BUNDLE_OUT_DIR = path.join(REPO_ROOT, "dist", "bundle");
const BUNDLE_CLIENT_DIR = path.join(BUNDLE_OUT_DIR, "client");
const BUNDLE_ENTRYPOINT_PATH = path.join(BUNDLE_OUT_DIR, "daysplice.cjs");
const BUNDLE_PACKAGE_JSON_PATH = path.join(BUNDLE_OUT_DIR, "package.json");

function copyAssetsToDir(assets, destRoot) {
  fs.mkdirSync(destRoot, { recursive: true });
  let totalBytes = 0;
  for (const asset of assets) {
    const targetPath = path.join(destRoot, asset.relPosix);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.copyFileSync(asset.diskPath, targetPath);
    totalBytes += asset.byteLength;
  }
  return totalBytes;
}

async function main() {
  const version = readAppVersion(REPO_ROOT);
  process.stdout.write(
    `Bundling Daysplice v${version} single-file runtime for container packaging...\n`,
  );

  await bundleCliEntrypoint(REPO_ROOT, BUNDLE_OUT_DIR);
  const assets = collectValidatedClientAssets(
    REPO_ROOT,
    CLIENT_DIST_DIR,
    "runtime client assets",
  );
  const totalBytes = copyAssetsToDir(assets, BUNDLE_CLIENT_DIR);

  const minimalPkg = {
    name: "daysplice",
    version,
    private: true,
  };
  fs.writeFileSync(BUNDLE_PACKAGE_JSON_PATH, `${JSON.stringify(minimalPkg, null, 2)}\n`, "utf8");

  const bundleKb = (fs.statSync(BUNDLE_ENTRYPOINT_PATH).size / 1024).toFixed(1);
  const clientKb = (totalBytes / 1024).toFixed(1);
  process.stdout.write(
    `Built container bundle: ${BUNDLE_ENTRYPOINT_PATH} (${bundleKb} KiB) + ${String(assets.length)} validated client assets (${clientKb} KiB)\n`,
  );
}

await main();
