import { Buffer } from "node:buffer";
import path from "node:path";
import sea from "node:sea";
import { z } from "zod";

export const SEA_METADATA_ASSET_KEY = "daysplice:metadata.json";
export const SEA_CLIENT_MANIFEST_ASSET_KEY = "daysplice:client-manifest.json";
export const SEA_CLIENT_ASSET_PREFIX = "daysplice:client/";

const embeddedMetadataSchema = z.strictObject({
  version: z.string().min(1),
});

export const embeddedClientManifestEntrySchema = z.strictObject({
  assetKey: z.string().startsWith(SEA_CLIENT_ASSET_PREFIX),
  contentType: z.string().min(1),
  byteLength: z.number().int().nonnegative(),
});

export const embeddedClientManifestSchema = z.strictObject({
  version: z.string().min(1),
  assets: z.record(z.string().startsWith("/"), embeddedClientManifestEntrySchema),
});

export type EmbeddedClientManifest = z.infer<typeof embeddedClientManifestSchema>;

export interface EmbeddedClientAsset {
  readonly webPath: string;
  readonly contentType: string;
  readonly content: Buffer;
}

export interface EmbeddedClientStore {
  readonly version: string;
  getAsset(rawPathname: string): EmbeddedClientAsset | null;
  getIndexHtml(): EmbeddedClientAsset;
  hasAsset(rawPathname: string): boolean;
  listAssetPaths(): readonly string[];
}

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
};

export function getContentTypeForAssetPath(assetPath: string): string {
  const ext = path.posix.extname(assetPath).toLowerCase();
  return MIME_BY_EXTENSION[ext] ?? "application/octet-stream";
}

export function isSeaRuntime(): boolean {
  try {
    return typeof sea.isSea === "function" && sea.isSea();
  } catch {
    return false;
  }
}

export function readSeaEmbeddedVersion(): string | null {
  if (!isSeaRuntime()) {
    return null;
  }
  try {
    const raw = sea.getAsset(SEA_METADATA_ASSET_KEY, "utf8");
    const parsed = embeddedMetadataSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data.version : null;
  } catch {
    return null;
  }
}

/**
 * Validates an un-normalized decoded web pathname strictly against traversal,
 * backslashes, null bytes, and duplicate slashes before exact asset lookup.
 */
export function normalizeSafeEmbeddedWebPath(rawPathname: string): string | null {
  if (
    !rawPathname.startsWith("/") ||
    rawPathname.includes("\0") ||
    rawPathname.includes("\\") ||
    rawPathname.includes("//")
  ) {
    return null;
  }

  const segments = rawPathname.split("/");
  for (const segment of segments) {
    if (segment === "." || segment === "..") {
      return null;
    }
  }

  return rawPathname === "/" ? "/index.html" : rawPathname;
}

export function createEmbeddedClientStore(
  rawManifest: unknown,
  readRawAsset: (assetKey: string) => Buffer | ArrayBuffer | Uint8Array,
): EmbeddedClientStore {
  const parsed = embeddedClientManifestSchema.parse(rawManifest);
  const assetsByPath = new Map<string, EmbeddedClientAsset>();

  for (const [webPath, entry] of Object.entries(parsed.assets)) {
    const safePath = normalizeSafeEmbeddedWebPath(webPath);
    if (safePath === null || safePath !== webPath) {
      throw new Error(`Invalid embedded client asset web path: "${webPath}".`);
    }

    const raw = readRawAsset(entry.assetKey);
    const content = Buffer.isBuffer(raw)
      ? Buffer.from(raw)
      : raw instanceof Uint8Array
        ? Buffer.from(raw)
        : Buffer.from(new Uint8Array(raw));

    if (content.byteLength !== entry.byteLength) {
      throw new Error(
        `Embedded client asset "${webPath}" byte length mismatch: expected ${String(entry.byteLength)}, got ${String(content.byteLength)}.`,
      );
    }

    assetsByPath.set(webPath, {
      webPath,
      contentType: entry.contentType,
      content,
    });
  }

  const indexHtml = assetsByPath.get("/index.html");
  if (indexHtml === undefined) {
    throw new Error('Embedded client manifest is missing required "/index.html" asset.');
  }

  const sortedPaths = [...assetsByPath.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  return {
    version: parsed.version,
    getAsset(rawPathname: string): EmbeddedClientAsset | null {
      const safePath = normalizeSafeEmbeddedWebPath(rawPathname);
      if (safePath === null) {
        return null;
      }
      return assetsByPath.get(safePath) ?? null;
    },
    getIndexHtml(): EmbeddedClientAsset {
      return indexHtml;
    },
    hasAsset(rawPathname: string): boolean {
      const safePath = normalizeSafeEmbeddedWebPath(rawPathname);
      return safePath !== null && assetsByPath.has(safePath);
    },
    listAssetPaths(): readonly string[] {
      return sortedPaths;
    },
  };
}

let cachedSeaEmbeddedClient: EmbeddedClientStore | null | undefined;

export function loadSeaEmbeddedClient(): EmbeddedClientStore | null {
  if (!isSeaRuntime()) {
    return null;
  }
  if (cachedSeaEmbeddedClient !== undefined) {
    return cachedSeaEmbeddedClient;
  }

  const rawManifestText = sea.getAsset(SEA_CLIENT_MANIFEST_ASSET_KEY, "utf8");
  const rawManifest: unknown = JSON.parse(rawManifestText);
  cachedSeaEmbeddedClient = createEmbeddedClientStore(rawManifest, (assetKey) =>
    sea.getRawAsset(assetKey),
  );
  return cachedSeaEmbeddedClient;
}
