import type { AiBriefScopeV1 } from "../../contracts/aiBrief.ts";
import { catalogSuggestionSchema, type CatalogSuggestion } from "../../contracts/aiCatalog.ts";
import { aiRunLedgerRecordV1Schema, type AiRunLedgerRecordV1 } from "../../contracts/aiPolicy.ts";
import { suggestOrganizationColor, type OrganizationColor } from "../../domain/index.ts";
import { executeCreateCategory, executeCreateProject, type MutationBackend } from "./mutationEngine.ts";

export interface CreatedCatalogItem {
  readonly id: string;
  readonly name: string;
  readonly color: OrganizationColor;
  readonly revision: number;
}

export interface CatalogStorage {
  /** Suggested names stored for a device on the first local date of their range. */
  readCatalog(scope: AiBriefScopeV1): CatalogSuggestion[];
  proposeCatalog(items: CatalogSuggestion[], run: AiRunLedgerRecordV1): void;
  /** Dismisses suggestions, or accepts one by creating its project or category in the same transaction. */
  resolveCatalog(items: CatalogSuggestion[], action: "accept" | "dismiss", expectedRevision: number): CreatedCatalogItem | null;
}

export function createCatalogStorage(backend: MutationBackend, transaction: <T>(apply: () => T) => T,
  store: { read(scope: AiBriefScopeV1): unknown[]; write(item: CatalogSuggestion): void; insertRun(run: AiRunLedgerRecordV1): void },
  now: () => Date): CatalogStorage {
  const readCatalog = (scope: AiBriefScopeV1) => store.read(scope).map((item) => catalogSuggestionSchema.parse(item));

  function create(row: CatalogSuggestion, expectedRevision: number): CreatedCatalogItem {
    // The revision names the suggestion, so history shows where the item came from.
    const traced: MutationBackend = { ...backend, appendRevision: (revision) => backend.appendRevision({ ...revision,
      sourceSuggestionId: row.id, sourceProvider: row.providerId }) };
    const active = (row.field === "project" ? backend.listProjects() : backend.listCategories()).filter((item) => !item.archivedAt);
    const color = suggestOrganizationColor(row.name, active.map((item) => item.color));
    const command = { name: row.name, color, expectedRevision };
    const nowIso = now().toISOString();
    const result = row.field === "project" ? executeCreateProject(traced, command, nowIso) : executeCreateCategory(traced, command, nowIso);
    const item = row.field === "project" ? result.project : result.category;
    if (!item) throw new Error("The created item is missing.");
    return { id: item.id, name: item.name, color: item.color, revision: result.revision };
  }

  return {
    readCatalog,
    proposeCatalog: (items, run) => transaction(() => {
      if (run.feature !== "name-catalog" || run.status !== "ok") throw new RangeError("Invalid catalog run.");
      for (const item of items) {
        if (item.runId !== run.id || item.providerId !== run.providerId || item.status !== "pending") throw new RangeError("Mismatched catalog run.");
        store.write(catalogSuggestionSchema.parse(item));
      }
      store.insertRun(aiRunLedgerRecordV1Schema.parse(run));
    }),
    resolveCatalog: (items, action, expectedRevision) => transaction(() => {
      const first = items[0];
      if (!first || (action === "accept" && items.length !== 1)) throw new RangeError("Accept one suggestion at a time.");
      const stored = readCatalog(first);
      const rows = items.map((chosen) => {
        const current = stored.find((row) => row.id === chosen.id && row.status === "pending" && row.targetFingerprint === chosen.targetFingerprint);
        if (!current) throw new RangeError("The suggestion changed. Refresh the list.");
        return current;
      });
      const created = action === "accept" && rows[0] ? create(rows[0], expectedRevision) : null;
      for (const row of rows) store.write({ ...row, status: action === "accept" ? "accepted" : "dismissed" });
      return created;
    }),
  };
}
