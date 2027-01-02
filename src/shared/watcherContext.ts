import { compareLexicographically } from "../domain/isoInstant.ts";
import type { WatcherInput } from "../domain/aiWatcherContext.ts";
import type { WatcherEvidenceV1, WatcherEvidenceQuery } from "../contracts/watcherEvidence.ts";
import type { AiDisclosurePolicyV1, AiFeatureIdV1 } from "../contracts/aiPolicy.ts";
import { WATCHER_FEATURES } from "../contracts/watcherContext.ts";
import { watcherModeFor, watcherSamples } from "../domain/watcherFields.ts";

export type WatcherReader = (query: WatcherEvidenceQuery, signal: AbortSignal) => Promise<WatcherEvidenceV1 | null>;
export async function digestJson(value: unknown) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(value))));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function identifyWatchers(response: WatcherEvidenceV1): Promise<WatcherInput> {
  const sources = await Promise.all(response.buckets.map(async ({ client, type, bucketId, events }) => ({
    key: await digestJson([response.query.deviceId, bucketId, client, type]), client, type, events,
  })));
  return { sources, limited: response.incomplete };
}

export async function watcherCatalog(response: WatcherEvidenceV1) {
  const { sources, limited } = await identifyWatchers(response);
  return { limited, sources: sources.map(({ key, client, type, events }) => {
    const names = new Set<string>();
    for (const event of events) for (const field of watcherSamples(event.data)) names.add(field.path);
    return { key, client, type, fields: [...names].sort(compareLexicographically) };
  }) };
}
export type WatcherCatalog = Awaited<ReturnType<typeof watcherCatalog>>;

export function contextEnabled(policy: AiDisclosurePolicyV1, feature: AiFeatureIdV1) {
  return policy.watcherContext !== false && WATCHER_FEATURES.some((id) => id === feature) &&
    watcherModeFor(policy.watcherChoices ?? [], "all", feature) !== "off";
}

export async function readWatcherInput(reader: WatcherReader | undefined, query: WatcherEvidenceQuery,
  signal: AbortSignal): Promise<WatcherInput> {
  const unavailable = { sources: [], limited: true };
  if (!reader || Date.parse(query.end) - Date.parse(query.start) > 26 * 3600000) return unavailable;
  try {
    const response = await reader(query, signal);
    signal.throwIfAborted();
    if (!response || response.query.deviceId !== query.deviceId || response.query.start !== query.start ||
        response.query.end !== query.end) return unavailable;
    return await identifyWatchers(response);
  } catch {
    signal.throwIfAborted();
    return unavailable;
  }
}
