import fs from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { build as viteBuild } from "vite";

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

export function compareCodePoints(a, b) {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

export function readAppVersion(repoRoot) {
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
  if (typeof pkg.version !== "string" || pkg.version.trim().length === 0) {
    throw new Error("package.json is missing a valid version string.");
  }
  return pkg.version.trim();
}

function assertSafeClientRoot(repoRoot, rootDir) {
  const rootStat = fs.lstatSync(rootDir);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new Error(`Client dist root "${rootDir}" must be a real non-symlink directory.`);
  }
  const realRepo = fs.realpathSync(repoRoot);
  const realRoot = fs.realpathSync(rootDir);
  const rel = path.relative(realRepo, realRoot);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Client dist root "${rootDir}" must resolve inside repository root.`);
  }
}

function isProhibitedAssetFilename(lowerName) {
  return (
    PROHIBITED_ASSET_FILENAMES.has(lowerName) ||
    lowerName.includes(".sqlite") ||
    lowerName.endsWith(".db") ||
    lowerName.endsWith(".token") ||
    lowerName.endsWith(".key") ||
    lowerName.endsWith(".pem") ||
    lowerName.endsWith(".env") ||
    lowerName.endsWith(".csv")
  );
}

function assertAllowedWebAssetEntry(relPosix, fileName, targetLabel) {
  const lowerName = fileName.toLowerCase();
  const segments = relPosix.split("/").map((seg) => seg.toLowerCase());
  for (const seg of segments) {
    if (PROHIBITED_ASSET_SEGMENTS.has(seg)) {
      throw new Error(
        `Refusing to package prohibited directory/segment "${relPosix}" into ${targetLabel}.`,
      );
    }
  }
  if (isProhibitedAssetFilename(lowerName)) {
    throw new Error(`Refusing to package prohibited/secret file "${relPosix}" into ${targetLabel}.`);
  }
  const ext = path.posix.extname(lowerName);
  if (!ALLOWED_WEB_ASSET_EXTENSIONS.has(ext)) {
    throw new Error(
      `Refusing to package unexpected file type "${relPosix}" (extension "${ext || "(none)"}") into ${targetLabel}.`,
    );
  }
  const isTopLevelAllowed =
    relPosix === "index.html" || lowerName.startsWith("favicon.") || relPosix.startsWith("assets/");
  if (!isTopLevelAllowed) {
    throw new Error(
      `Refusing to package unexpected path "${relPosix}" outside index.html, favicon.*, or assets/ into ${targetLabel}.`,
    );
  }
}

function collectAssetsInDirectory(currentDir, relPosixDir, targetLabel, collected) {
  const entries = fs
    .readdirSync(currentDir, { withFileTypes: true })
    .sort((a, b) => compareCodePoints(a.name, b.name));

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    const stat = fs.lstatSync(fullPath);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to package symbolic link inside dist/client: "${fullPath}".`);
    }
    if (entry.name.startsWith(".") || entry.name.toLowerCase().endsWith(".map")) {
      continue;
    }

    const relPosix = relPosixDir.length > 0 ? `${relPosixDir}/${entry.name}` : entry.name;
    if (stat.isDirectory()) {
      if (PROHIBITED_ASSET_SEGMENTS.has(entry.name.toLowerCase())) {
        throw new Error(`Refusing to package prohibited directory "${relPosix}" into ${targetLabel}.`);
      }
      collectAssetsInDirectory(fullPath, relPosix, targetLabel, collected);
    } else if (stat.isFile()) {
      assertAllowedWebAssetEntry(relPosix, entry.name, targetLabel);
      collected.push({
        relPosix,
        webPath: `/${relPosix}`,
        diskPath: fullPath,
        byteLength: stat.size,
      });
    } else {
      throw new Error(`Refusing to package non-regular file inside dist/client: "${fullPath}".`);
    }
  }
}

export function collectValidatedClientAssets(repoRoot, clientDistDir, targetLabel) {
  const indexPath = path.join(clientDistDir, "index.html");
  if (!fs.existsSync(indexPath)) {
    throw new Error(
      `Built client assets not found at "${indexPath}". Run "npm run build:client" first.`,
    );
  }
  assertSafeClientRoot(repoRoot, clientDistDir);

  const collected = [];
  collectAssetsInDirectory(clientDistDir, "", targetLabel, collected);
  collected.sort((a, b) => compareCodePoints(a.webPath, b.webPath));
  return collected;
}

export async function bundleCliEntrypoint(repoRoot, outDir) {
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
      ssr: path.join(repoRoot, "src", "cli", "main.ts"),
      outDir,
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
