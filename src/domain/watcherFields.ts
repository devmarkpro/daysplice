import { compareLexicographically } from "./isoInstant.ts";
import type { WatcherChoice, WatcherMode } from "../contracts/watcherContext.ts";
import type { WatcherEventV1 } from "../contracts/watcherEvidence.ts";

export type FieldValue = string | number | boolean;
export interface FieldSample { path: string; value: FieldValue }

// Preserve nested paths without promoting arbitrary object keys or identifiers to prompt text.
const reserved = /(?:password|passwd|passphrase|credential|token|secret|cookie|authorization|apikey|privatekey|hostname|deviceid|sessionid|uuid|^id$|_id$|^constructor$|^prototype$)/i;
function keyAllowed(key: string) {
  return /^[a-z][a-z0-9_-]{0,47}$/i.test(key) && !reserved.test(key.replaceAll(/[-_]/g, "")) && !/[_-]id$/i.test(key) && !/[a-z0-9]{32}/i.test(key);
}

export function watcherSamples(data: WatcherEventV1["data"]): FieldSample[] {
  const samples: FieldSample[] = [];
  function visit(value: WatcherEventV1["data"][string], path: string, depth: number) {
    if (depth > 8 || path.length > 192 || samples.length >= 128 || value === null) return;
    if (Array.isArray(value)) {
      for (const item of value.slice(0, 16)) visit(item, `${path}[]`, depth + 1);
    } else if (typeof value === "object") {
      for (const key of Object.keys(value).sort(compareLexicographically)) {
        if (keyAllowed(key)) visit(value[key] ?? null, path ? `${path}.${key}` : key, depth + 1);
      }
    } else if (path && value !== "[withheld]" && value !== "") {
      samples.push({ path, value });
    }
  }
  visit(data, "", 0);
  return samples;
}

export function watcherModeFor(choices: readonly WatcherChoice[], source: string, feature?: string, field?: string): WatcherMode {
  const match = choices.filter((c) => c.field === field && (c.source === source || c.source === "all"));
  const resolve = (key: string) => match.find((c) => c.source === key && c.feature === feature)?.mode
    ?? match.find((c) => c.source === key && !c.feature)?.mode;
  return resolve(source) ?? resolve("all") ?? "auto";
}

export function eventIntersects(event: { start: string; end: string }, start: number, end: number) {
  const at = Date.parse(event.start);
  return at < end && (event.start === event.end ? at >= start : Date.parse(event.end) > start);
}
