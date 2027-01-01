import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import {
  getContentTypeForAssetPath,
  SEA_CLIENT_ASSET_PREFIX,
  SEA_CLIENT_MANIFEST_ASSET_KEY,
  SEA_METADATA_ASSET_KEY,
} from "../src/server/embeddedClient.ts";
import {
  bundleCliEntrypoint,
  collectValidatedClientAssets,
  readAppVersion,
} from "./lib/packaging.mjs";

const REPO_ROOT = process.cwd();
const CLIENT_DIST_DIR = path.join(REPO_ROOT, "dist", "client");
const SEA_OUT_DIR = path.join(REPO_ROOT, "dist", "sea");
const BUNDLE_PATH = path.join(SEA_OUT_DIR, "daysplice.cjs");
const METADATA_PATH = path.join(SEA_OUT_DIR, "metadata.json");
const MANIFEST_PATH = path.join(SEA_OUT_DIR, "client-manifest.json");
const SEA_CONFIG_PATH = path.join(SEA_OUT_DIR, "sea-config.json");
const BINARY_NAME = process.platform === "win32" ? "daysplice.exe" : "daysplice";
const OUTPUT_BINARY_PATH = path.join(SEA_OUT_DIR, BINARY_NAME);

function sha256File(filePath) {
  const hash = createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.allocUnsafe(65_536);
  try {
    while (true) {
      const n = fs.readSync(fd, buf, 0, buf.length, null);
      if (n === 0) {
        break;
      }
      hash.update(buf.subarray(0, n));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

async function main() {
  const version = readAppVersion(REPO_ROOT);

  process.stdout.write(`Bundling Daysplice v${version} CLI/server/MCP entrypoint for Node SEA...\n`);
  await bundleCliEntrypoint(REPO_ROOT, SEA_OUT_DIR);

  // Scan dist/client right before building the SEA manifest so sizes match exact embedded bytes
  const assets = collectValidatedClientAssets(
    REPO_ROOT,
    CLIENT_DIST_DIR,
    "SEA client manifest",
  );

  const metadata = { version };
  fs.writeFileSync(METADATA_PATH, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");

  const manifestAssets = {};
  const seaAssets = {
    [SEA_METADATA_ASSET_KEY]: METADATA_PATH,
    [SEA_CLIENT_MANIFEST_ASSET_KEY]: MANIFEST_PATH,
  };
  for (const asset of assets) {
    const assetKey = `${SEA_CLIENT_ASSET_PREFIX}${asset.relPosix}`;
    manifestAssets[asset.webPath] = {
      assetKey,
      contentType: getContentTypeForAssetPath(asset.webPath),
      byteLength: asset.byteLength,
    };
    seaAssets[assetKey] = asset.diskPath;
  }

  const manifest = {
    version,
    assets: manifestAssets,
  };
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  const seaConfig = {
    main: BUNDLE_PATH,
    mainFormat: "commonjs",
    output: OUTPUT_BINARY_PATH,
    disableExperimentalSEAWarning: true,
    useCodeCache: false,
    assets: seaAssets,
  };
  fs.writeFileSync(SEA_CONFIG_PATH, `${JSON.stringify(seaConfig, null, 2)}\n`, "utf8");

  process.stdout.write(
    `Building Node 26 SEA (${String(assets.length)} embedded UI assets) -> ${OUTPUT_BINARY_PATH}...\n`,
  );
  execFileSync(process.execPath, ["--build-sea", SEA_CONFIG_PATH], {
    cwd: REPO_ROOT,
    stdio: "inherit",
  });

  if (process.platform === "darwin") {
    process.stdout.write(
      "Applying macOS ad-hoc code signature (/usr/bin/codesign --sign - --force)...\n",
    );
    execFileSync("/usr/bin/codesign", ["--sign", "-", "--force", OUTPUT_BINARY_PATH], {
      stdio: "inherit",
    });
  }

  if (process.platform !== "win32") {
    fs.chmodSync(OUTPUT_BINARY_PATH, 0o700);
  }

  const digest = sha256File(OUTPUT_BINARY_PATH);
  const checksumPath = `${OUTPUT_BINARY_PATH}.sha256`;
  fs.writeFileSync(checksumPath, `${digest}  ${BINARY_NAME}\n`, "utf8");

  const sizeMb = (fs.statSync(OUTPUT_BINARY_PATH).size / (1024 * 1024)).toFixed(1);
  process.stdout.write(
    `Built standalone executable: ${OUTPUT_BINARY_PATH} (${sizeMb} MB, SHA-256: ${digest})\n`,
  );
}

await main();
