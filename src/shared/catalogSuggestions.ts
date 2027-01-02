import {
  catalogSuggestionSchema, type CatalogOutput, type CatalogResults, type CatalogScope, type CatalogSuggestion,
} from "../contracts/aiCatalog.ts";
import { CONTRACT_VERSION, type AiRunErrorV1 } from "../contracts/index.ts";
import { catalogIssue, catalogNameKey } from "../domain/aiCatalog.ts";
import { formatLocalDateInTimeZone } from "../domain/timeZone.ts";
import { AiPolicyConflict } from "./aiPolicy.ts";
import type { PacketProjection } from "./aiTimeline.ts";

type Catalog = readonly { readonly name: string }[];
interface LocalCatalog {
  readonly projects: Catalog;
  readonly categories: Catalog;
}

/** The stored day for a range: suggestions are read by device and the range's first local date. */
export function catalogDay(scope: Pick<CatalogScope, "start">, zone: string) {
  return formatLocalDateInTimeZone(Date.parse(scope.start), zone);
}

/**
 * Identifies a name for one group in one range. It leaves out the policy revision and the filter,
 * so a dismissed name stays dismissed after the person changes data settings or filters.
 */
async function fingerprint(scope: CatalogScope, groupKey: string, field: CatalogSuggestion["field"], name: string) {
  // Loaded on demand, like the other shared AI adapters, so the Demo keeps it out of the main chunk.
  const { digestJson } = await import("./aiPreview.ts");
  return digestJson([scope.deviceId, scope.start, scope.end, groupKey, field, catalogNameKey(name)]);
}

function localNames(catalog: LocalCatalog) {
  return {
    project: new Set(catalog.projects.map((item) => catalogNameKey(item.name))),
    category: new Set(catalog.categories.map((item) => catalogNameKey(item.name))),
  };
}

/**
 * Turns a checked response into pending rows. A name that matches any local item, including an
 * archived one the packet never showed, is dropped rather than rejected, and a name the person
 * already has pending or dismissed for that group isn't stored twice.
 */
export async function catalogRows(source: PacketProjection, output: CatalogOutput, runId: string, scope: CatalogScope,
  previous: readonly CatalogSuggestion[]): Promise<CatalogSuggestion[]> {
  const { packet, providerId } = source.preview;
  if (catalogIssue(output, packet) !== null || !providerId) throw new RangeError("Invalid catalog suggestion.");
  const taken = localNames(source);
  const known = new Set(previous.filter((row) => row.status !== "accepted").map((row) => row.targetFingerprint));
  const date = catalogDay(scope, packet.reportingTimeZone);
  const rows: CatalogSuggestion[] = [];
  for (const { group: handle, field, name, rationale } of output.suggestions) {
    const target = source.catalogGroups.get(handle);
    if (!target) throw new AiPolicyConflict("packet-changed");
    if (taken[field].has(catalogNameKey(name))) continue;
    const targetFingerprint = await fingerprint(scope, target.key, field, name);
    if (known.has(targetFingerprint)) continue;
    known.add(targetFingerprint);
    rows.push(catalogSuggestionSchema.parse({
      ...scope, id: crypto.randomUUID(), kind: "catalog", runId, providerId, status: "pending", date,
      field, name, rationale, handle, targetFingerprint,
      group: { key: target.key, kind: target.kind, condition: { ...target.condition } },
    }));
  }
  return rows;
}

/**
 * The suggestions to show for a range: the newest pending name for each group and field, so a
 * second request replaces the first, without names the person has since created.
 */
export function catalogResults(rows: readonly CatalogSuggestion[], scope: CatalogScope, catalog: LocalCatalog, options: {
  readonly enabled: boolean;
  readonly error?: AiRunErrorV1 | null;
  readonly created?: CatalogResults["created"];
}): CatalogResults {
  const taken = localNames(catalog);
  const latest = new Map<string, CatalogSuggestion>();
  for (const row of rows) {
    if (row.deviceId !== scope.deviceId || row.start !== scope.start || row.end !== scope.end) continue;
    const key = JSON.stringify([row.group.key, row.field]);
    if (row.status !== "pending" || taken[row.field].has(catalogNameKey(row.name))) continue;
    latest.set(key, row);
  }
  return {
    contractVersion: CONTRACT_VERSION, enabled: options.enabled, error: options.error ?? null,
    created: options.created ?? null, items: [...latest.values()],
  };
}

/** Handles are local to one packet: a previously stored g1 may now be g3 or absent. */
export function currentCatalogRows(results: CatalogResults, source: PacketProjection): CatalogResults {
  const handles = new Map([...source.catalogGroups].map(([handle, target]) => [target.key, handle]));
  return { ...results, items: results.items.flatMap((row) => {
    const handle = handles.get(row.group.key);
    return handle ? [{ ...row, handle }] : [];
  }) };
}
