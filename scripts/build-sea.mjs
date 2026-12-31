import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import process from "node:process";
import { build as viteBuild } from "vite";
import {
  getContentTypeForAssetPath,
  SEA_CLIENT_ASSET_PREFIX,
  SEA_CLIENT_MANIFEST_ASSET_KEY,
  SEA_METADATA_ASSET_KEY,
} from "../src/server/embeddedClient.ts";

const REPO_ROOT = process.cwd();
const CLIENT_DIST_DIR = path.join(REPO_ROOT, "dist", "client");
const SEA_OUT_DIR = path.join(REPO_ROOT, "dist", "sea");
const BUNDLE_PATH = path.join(SEA_OUT_DIR, "daysplice.cjs");
const METADATA_PATH = path.join(SEA_OUT_DIR, "metadata.json");
const MANIFEST_PATH = path.join(SEA_OUT_DIR, "client-manifest.json");
const SEA_CONFIG_PATH = path.join(SEA_OUT_DIR, "sea-config.json");
const BINARY_NAME = process.platform === "win32" ? "daysplice.exe" : "daysplice";
const OUTPUT_BINARY_PATH = path.join(SEA_OUT_DIR, BINARY_NAME);

function compareCodePoints(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function readAppVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  if (typeof pkg.version !== "string" || pkg.version.trim().length === 0) {
    throw new Error("package.json is missing a valid version string.");
  }
  return pkg.version.trim();
}

function assertSafeClientRoot(rootDir) {
  const rootStat = fs.lstatSync(rootDir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`Client dist root "${rootDir}" must be a real non-symlink directory.`);
  }
  const realRepo = fs.realpathSync(REPO_ROOT);
  const realRoot = fs.realpathSync(rootDir);
  const rel = path.relative(realRepo, realRoot);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Client dist root "${rootDir}" must resolve inside repository root.`);
  }
}

const PROHIBITED_ASSET_SEGMENTS = new Set(["data", "exports", "backups", ".git", "node_modules"]);
const PROHIBITED_ASSET_FILENAMES = new Set(["config.json", "package.json", "package-lock.json"]);
const ALLOWED_WEB_ASSET_EXTENSIONS = new Set([
  ".html",
  ".js",
  ".mjs",
  ".css",
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ico",
  ".woff2",
  ".woff",
]);

function assertAllowedWebAssetEntry(relPosix, fileName) {
  const lowerName = fileName.toLowerCase();
  const segments = relPosix.split("/").map((s) => s.toLowerCase());
  for (const seg of segments) {
    if (PROHIBITED_ASSET_SEGMENTS.has(seg)) {
      throw new Error(
        `Refusing to embed prohibited directory/segment "${relPosix}" into SEA client manifest.`,
      );
    }
  }
  if (
    PROHIBITED_ASSET_FILENAMES.has(lowerName) ||
    lowerName.includes(".sqlite") ||
    lowerName.endsWith(".db") ||
    lowerName.endsWith(".token") ||
    lowerName.endsWith(".key") ||
    lowerName.endsWith(".pem") ||
    lowerName.endsWith(".env") ||
    lowerName.endsWith(".csv")
  ) {
    throw new Error(`Refusing to embed prohibited/secret file "${relPosix}" into SEA client manifest.`);
  }
  const ext = path.posix.extname(lowerName);
  if (!ALLOWED_WEB_ASSET_EXTENSIONS.has(ext)) {
    throw new Error(
      `Refusing to embed unexpected file type "${relPosix}" (extension "${ext || "(none)"}") into SEA client manifest.`,
    );
  }
  const isTopLevelAllowed =
    relPosix === "index.html" || lowerName.startsWith("favicon.") || relPosix.startsWith("assets/");
  if (!isTopLevelAllowed) {
    throw new Error(
      `Refusing to embed unexpected path "${relPosix}" outside index.html, favicon.*, or assets/ into SEA client manifest.`,
    );
  }
}

function collectClientAssets(rootDir) {
  const indexPath = path.join(rootDir, "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error(
      `Built client assets not found at "${indexPath}". Run "npm run build:client" first.`,
    );
  }
  assertSafeClientRoot(rootDir);

  const collected = [];
  const walk = (currentDir, relPosixDir) => {
    const entries = fs
      .readdirSync(currentDir, { withFileTypes: true })
      .sort((a, b) => compareCodePoints(a.name, b.name));

    for (const entry of entries) {
      const fullPath = path.join(currentDir, entry.name);
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        throw new Error(`Refusing to embed symbolic link inside dist/client: "${fullPath}".`);
      }
      if (entry.name.startsWith(".") || entry.name.toLowerCase().endsWith(".map")) {
        continue;
      }

      const relPosix = relPosixDir.length > 0 ? `${relPosixDir}/${entry.name}` : entry.name;
      if (stat.isDirectory()) {
        if (PROHIBITED_ASSET_SEGMENTS.has(entry.name.toLowerCase())) {
          throw new Error(
            `Refusing to embed prohibited directory "${relPosix}" into SEA client manifest.`,
          );
        }
        walk(fullPath, relPosix);
      } else if (stat.isFile()) {
        assertAllowedWebAssetEntry(relPosix, entry.name);
        collected.push({
          webPath: `/${relPosix}`,
          assetKey: `${SEA_CLIENT_ASSET_PREFIX}${relPosix}`,
          diskPath: fullPath,
          contentType: getContentTypeForAssetPath(`/${relPosix}`),
          byteLength: stat.size,
        });
      } else {
        throw new Error(`Refusing to embed non-regular file inside dist/client: "${fullPath}".`);
      }
    }
  };

  walk(rootDir, "");
  collected.sort((a, b) => compareCodePoints(a.webPath, b.webPath));
  return collected;
}

async function bundleCliEntrypoint() {
  const builtins = new Set();
  for (const mod of builtinModules) {
    const bare = mod.startsWith("node:") ? mod.slice(5) : mod;
    builtins.add(bare);
    builtins.add(`node:${bare}`);
  }

  await viteBuild({
    configFile: false,
    logLevel: "warn",
    resolve: { conditions: ["node"] },
    ssr: { noExternal: true },
    build: {
      ssr: path.join(REPO_ROOT, "src", "cli", "main.ts"),
      outDir: SEA_OUT_DIR,
      emptyOutDir: true,
      target: "node26",
      minify: true,
      rolldownOptions: {
        external: (id) => builtins.has(id) || id.startsWith("node:"),
        output: {
          format: "cjs",
          codeSplitting: false,
          entryFileNames: "daysplice.cjs",
        },
      },
    },
  });
}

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
  const version = readAppVersion();

  process.stdout.write(`Bundling Daysplice v${version} CLI/server/MCP entrypoint for Node SEA...\n`);
  await bundleCliEntrypoint();

  // Scan dist/client right before building the SEA manifest so sizes match exact embedded bytes
  const assets = collectClientAssets(CLIENT_DIST_DIR);

  const metadata = { version };
  fs.writeFileSync(METADATA_PATH, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");

  const manifestAssets = {};
  const seaAssets = {
    [SEA_METADATA_ASSET_KEY]: METADATA_PATH,
    [SEA_CLIENT_MANIFEST_ASSET_KEY]: MANIFEST_PATH,
  };
  for (const asset of assets) {
    manifestAssets[asset.webPath] = {
      assetKey: asset.assetKey,
      contentType: asset.contentType,
      byteLength: asset.byteLength,
    };
    seaAssets[asset.assetKey] = asset.diskPath;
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
    process.stdout.write("Applying macOS ad-hoc code signature (/usr/bin/codesign --sign - --force)...\n");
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
