import { Buffer } from "node:buffer";
import type { WatcherEventV1 } from "../../contracts/index.ts";
import { sanitizeWebUrl } from "../../domain/browserAttribution.ts";
import { hasPrivateBrowsingMarker } from "../../domain/reconstruct.ts";

const OMIT = "[withheld]";
const sensitiveName = /(?:authorization|password|passwd|passphrase|cookie|secret|token|apikey|privatekey|sessionid)$/;
const privacyFlags = new Set(["incognito", "isincognito", "private", "isprivate", "privatebrowsing"]);
const publicFlags = new Set<unknown>([false, 0, "false", "0", null]);
const forbiddenKeys = new Set(["__proto__", "prototype", "constructor"]);

type JsonField = WatcherEventV1["data"][string];

function minimizeText(text: string, field: string): string {
  if (/(?:url|uri|href|canonical|link)$/.test(field) && text.trim()) {
    return sanitizeWebUrl(text)?.url ?? OMIT;
  }
  return text.replace(/\b[a-z][a-z0-9+.\-]{0,31}:\/\/[^\s<>"]+/gi, (url) => sanitizeWebUrl(url)?.url ?? OMIT);
}

export function inspectFields(data: Record<string, unknown>, browser: boolean): {
  fields: WatcherEventV1["data"];
  privateEvent: boolean;
  limited: boolean;
} {
  let remaining = 1024;
  let privateEvent = browser && typeof data.title === "string" && hasPrivateBrowsingMarker(data.title);
  let limited = false;

  function visit(value: unknown, field: string, depth: number): JsonField {
    remaining -= 1;
    if (remaining < 0 || depth > 10) throw new RangeError("Watcher data exceeds inspection limits.");
    if (typeof value === "string") {
      const clean = minimizeText(value, field);
      if (clean.length <= 16384) return clean;
      limited = true;
      return `${clean.slice(0, 16384)}…`;
    }
    if (value === null || typeof value === "boolean") return value;
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (Array.isArray(value)) return value.map((item: unknown) => visit(item, field, depth + 1));
    if (typeof value !== "object") throw new TypeError("Invalid watcher value.");
    return project(value, depth + 1);
  }

  function project(object: object, depth: number): Record<string, JsonField> {
    if (Object.keys(object).length > remaining) throw new RangeError("Too many watcher fields.");
    const result: Record<string, JsonField> = {};
    for (const [key, value] of Object.entries(object) as [string, unknown][]) {
      const field = key.toLowerCase().replaceAll(/[^a-z0-9]/g, "");
      if (privacyFlags.has(field) && !publicFlags.has(value)) {
        privateEvent = true;
      }
      if (forbiddenKeys.has(key) || key.length > 256 || key.includes("://")) {
        limited = true;
        continue;
      }
      result[key] = sensitiveName.test(field) ? OMIT : visit(value, field, depth);
    }
    return result;
  }

  const fields = project(data, 0);
  if (Buffer.byteLength(JSON.stringify(fields)) > 32768) throw new RangeError("Watcher event too large.");
  return { fields: privateEvent ? {} : fields, privateEvent, limited };
}
