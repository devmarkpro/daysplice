import type { DirectChoice } from "../../domain/corrections.ts";
import { autopilotRunSchema, autopilotSettingsSchema, type AutopilotRun, type AutopilotSettings } from "../../contracts/autopilot.ts";
import { COMPLETED_WORK_DELAY_MS, defaultAutopilot } from "../../domain/autopilot.ts";
import { describeChanges } from "../../shared/autopilot.ts";
import { validateAssignmentRuleset, type AssignmentRule, type Project, type Category, type CapturedWorkBlock, type SpanFieldOverride } from "../../domain/index.ts";
import { assertUniqueCatalogName, checkExpectedRevision, commitRevision, executeUndoLatest, type MutationBackend, type RevisionSnapshot, type StoredRevisionRecord } from "./mutationEngine.ts";
import type { UndoRevisionCommand } from "./repository.ts";

type Kind = AutopilotRun["items"][number]["kind"];
interface Store {
  settings(): string | undefined;
  configure(json: string): void;
  runs(limit?: number): string[];
  put(run: AutopilotRun): void;
  revision(id: number): StoredRevisionRecord | undefined;
  clearUndo(id: number): void;
  owner(kind: Kind, id: string): string | null;
  stamp(kind: Kind, id: string, runId: string | null): void;
  withdraw(runId: string, restore: boolean): void;
}
export interface AutoChanges {
  projects?: Project[];
  categories?: Category[];
  blocks: CapturedWorkBlock[];
  overrides: SpanFieldOverride[];
  rules: AssignmentRule[];
}
export interface AutopilotStorage {
  recentCorrections(deviceId: string): DirectChoice[];
  getAutopilot(): AutopilotSettings;
  putAutopilot(settings: AutopilotSettings, revision: number): void;
  autopilotRuns(limit?: number): AutopilotRun[];
  describeAutopilot(run: AutopilotRun): ReturnType<typeof describeChanges>;
  storeAutopilotRun(run: AutopilotRun): void;
  applyAutopilot(run: AutopilotRun, changes: AutoChanges, expectedRevision: number): AutopilotRun;
  rollbackAutopilot(id: string, items: string[] | undefined, expectedRevision: number, preview: boolean): { run: AutopilotRun; retained: number };
}
const overlaps = (a: { start: string; end: string }, b: { start: string; end: string }) => Date.parse(a.start) < Date.parse(b.end) && Date.parse(b.start) < Date.parse(a.end);

export function createAutopilotStorage(backend: MutationBackend, transaction: <T>(fn: () => T) => T, store: Store, now: () => Date) {
  function getAutopilot() {
    const json = store.settings();
    return json ? autopilotSettingsSchema.parse(JSON.parse(json)) : defaultAutopilot();
  }
  function autopilotRuns(limit?: number) {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) throw new RangeError("Invalid run limit");
    return store.runs(limit).map((text) => autopilotRunSchema.parse(JSON.parse(text)));
  }
  function getRun(id: string) {
    const run = autopilotRuns().find((r) => r.id === id);
    if (!run) throw new RangeError("Run not found.");
    return run;
  }
  function commit(run: AutopilotRun, snapshot: RevisionSnapshot, rollback: boolean) {
    const traced: MutationBackend = { ...backend, appendRevision(record) {
      backend.appendRevision({ ...record, actorKind: "autopilot", autopilotRunId: run.id });
    } };
    return commitRevision(traced, { ...snapshot, currentRevision: backend.getCurrentRevision(),
      deviceId: run.deviceId, operation: rollback ? "autopilot-rollback" : "autopilot-apply", createdAt: now().toISOString(),
      entry: null, hiddenSpan: null, affectedEntryIds: [], affectedHiddenSpanIds: [],
      affectedWorkBlockIds: [...new Set([...(snapshot.beforeWorkBlocks ?? []), ...(snapshot.afterWorkBlocks ?? [])].map((b) => b.id))] }).revision;
  }
  function save(input: AutopilotRun) {
    const run = autopilotRunSchema.parse(input);
    store.put(run);
    return run;
  }
  const empty = { beforeEntries: [], afterEntries: [], beforeHiddenSpans: [], afterHiddenSpans: [] };
  const methods: AutopilotStorage = {
    getAutopilot, autopilotRuns,
    recentCorrections(deviceId) {
      const rows: DirectChoice[] = [];
      const latest = backend.getCurrentRevision();
      for (let i = latest; i > Math.max(0, latest - 200); i--) {
        const revision = store.revision(i);
        if (!revision || (revision.operation !== "set-field-override" && revision.operation !== "batch-assign") || revision.deviceId !== deviceId || revision.undoneByRevision !== null ||
          revision.sourceSuggestionId || (revision.actorKind && revision.actorKind !== "ui")) continue;
        rows.push(...revision.snapshot.corrections ?? []);
      }
      return rows;
    },
    describeAutopilot(run) {
      const snapshot = run.revision ? store.revision(run.revision)?.snapshot : null;
      if (!snapshot) return [];
      const changes = { projects: snapshot.afterProjects ?? [], categories: snapshot.afterCategories ?? [],
        blocks: snapshot.afterWorkBlocks ?? [], overrides: snapshot.afterFieldOverrides ?? [], rules: snapshot.afterRules ?? [] };
      return describeChanges(run, changes, (id) => backend.getProjectById(id)?.name ?? backend.getCategoryById(id)?.name ?? "Archived")
        .map((row) => {
          const item = run.items.find((i) => i.id === row.id);
          return { ...row, owned: !!item && store.owner(item.kind, item.id) === run.id };
        });
    },
    putAutopilot: (settings, revision) => transaction(() => {
      if (getAutopilot().revision !== revision) throw new RangeError("Autopilot settings changed. Refresh first.");
      store.configure(JSON.stringify(autopilotSettingsSchema.parse(settings)));
    }),
    storeAutopilotRun: (run) => transaction(() => { save(run); }),
    applyAutopilot: (run, changes, revision) => transaction(() => {
      checkExpectedRevision(backend, revision);
      const { deviceId } = run;
      const { blocks, overrides, rules, projects = [], categories = [] } = changes;
      for (const item of projects) {
        if (backend.getProjectById(item.id) || !overrides.some((o) => o.projectId === item.id)) throw new RangeError("Invalid project.");
        assertUniqueCatalogName(backend.listProjects(), item.name, "project");
        backend.upsertProject(item);
      }
      for (const item of categories) {
        if (backend.getCategoryById(item.id) || !overrides.some((o) => o.categoryId === item.id)) throw new RangeError("Invalid category.");
        assertUniqueCatalogName(backend.listCategories(), item.name, "category");
        backend.upsertCategory(item);
      }
      if (!(blocks.length || overrides.length || rules.length)) throw new RangeError("No timeline changes to commit.");
      const existing = backend.listWorkBlocksForDevice(deviceId);
      const original: CapturedWorkBlock[] = [];
      const existingOverrides = backend.listFieldOverridesForDevice(deviceId);
      const previousRules = backend.listRules();
      if (blocks.length > 60 || overrides.length > 60 || rules.length > 2 ||
          !validateAssignmentRuleset([...previousRules, ...rules], { projects: backend.listProjects(), categories: backend.listCategories() }).valid) {
        throw new RangeError("Invalid Autopilot plan.");
      }
      const owners = new Set(run.items.map((item) => `${item.kind}:${item.id}`));
      if (new Set(run.items.map((i) => i.id)).size !== run.items.length || owners.size !== blocks.length + overrides.length + rules.length) throw new RangeError("Invalid run items.");
      for (const block of blocks) {
        const old = backend.getWorkBlockById(block.id);
        if (!owners.has(`label:${block.id}`) || block.deviceId !== deviceId || block.hidden || !block.label.trim() || block.label.length > 60 ||
          Date.parse(block.end) > now().getTime() - COMPLETED_WORK_DELAY_MS || !(Date.parse(block.start) < Date.parse(block.end))) throw new RangeError("Invalid block.");
        if (old) {
          if (old.label.trim() || old.hidden || old.deviceId !== deviceId || old.start !== block.start || old.end !== block.end) throw new RangeError("Block changed.");
          original.push(old);
          backend.upsertWorkBlock({ ...old, label: block.label, updatedAt: block.updatedAt });
        } else {
          if (block.note || block.categoryMode !== "inherit" || block.projectMode !== "inherit" || block.categoryId || block.projectId ||
              existing.some((b) => overlaps(b, block)) || backend.listEntriesForDevice(deviceId).some((e) => overlaps(e, block))) throw new RangeError("Session changed.");
          backend.upsertWorkBlock(block);
          existing.push(block);
        }
        store.stamp("label", block.id, run.id);
      }
      for (const override of overrides) {
        if (!owners.has(`assignment:${override.id}`) || override.deviceId !== deviceId || backend.getFieldOverrideById(override.id) ||
          existingOverrides.some((o) => overlaps(o, override)) || Date.parse(override.end) > now().getTime() - COMPLETED_WORK_DELAY_MS ||
          !(Date.parse(override.start) < Date.parse(override.end)) || (!override.projectOverridden && !override.categoryOverridden) ||
          backend.listEntriesForDevice(deviceId).some((e) => overlaps(e, override)) ||
          (override.projectOverridden && (!override.projectId || backend.getProjectById(override.projectId)?.archivedAt !== null)) ||
          (override.categoryOverridden && (!override.categoryId || backend.getCategoryById(override.categoryId)?.archivedAt !== null))) throw new RangeError("Assignment changed.");
        backend.upsertFieldOverride(override);
        existingOverrides.push(override);
        store.stamp("assignment", override.id, run.id);
      }
      for (const rule of rules) {
        if (!owners.has(`rule:${rule.id}`) || previousRules.some((r) => r.id === rule.id || r.priority >= rule.priority) ||
            rule.conditions.some((c) => c.operator === "glob" || /[*?]/.test(c.value))) throw new RangeError("Invalid new rule.");
        backend.upsertRule(rule);
        store.stamp("rule", rule.id, run.id);
      }
      const applied = commit(run, { ...empty, afterProjects: projects, afterCategories: categories, beforeWorkBlocks: original, afterWorkBlocks: blocks,
        beforeFieldOverrides: [], afterFieldOverrides: overrides, beforeRules: [], afterRules: rules }, false);
      return save({ ...run, revision: applied, status: "applied" });
    }),
    rollbackAutopilot: (id, items, revision, preview) => transaction(() => {
      checkExpectedRevision(backend, revision);
      const run = getRun(id);
      if (!run.revision && run.status === "applied" && run.artifacts.length && !items) {
        if (preview) return { run, retained: 0 };
        for (const artifact of run.artifacts) store.withdraw(artifact, false);
        return { run: save({ ...run, status: "undone" }), retained: 0 };
      }
      const target = run.revision && store.revision(run.revision);
      if (!target || target.undoneByRevision !== null || target.autopilotRunId !== id) throw new RangeError("This run is not reversible.");
      const requested = run.items.filter((i) => !i.reverted && (!items || items.includes(i.id)));
      const eligible = new Set(requested.filter((i) => store.owner(i.kind, i.id) === id).map((i) => i.id));
      const snap = target.snapshot;
      // Catalog IDs can be referenced from any device. Only remove them with the untouched batch.
      const removeCatalog = !items && revision === run.revision && eligible.size === run.items.length;
      const projects = snap.afterProjects ?? [];
      const categories = snap.afterCategories ?? [];
      const retained = requested.length - eligible.size + (removeCatalog ? 0 : projects.length + categories.length);
      const blocks = snap.afterWorkBlocks?.filter((b) => eligible.has(b.id)) ?? [];
      const originals = snap.beforeWorkBlocks?.filter((b) => eligible.has(b.id)) ?? [];
      const overrides = snap.afterFieldOverrides?.filter((o) => eligible.has(o.id)) ?? [];
      const rules = snap.afterRules?.filter((r) => eligible.has(r.id)) ?? [];
      const updated = { ...run, items: run.items.map((i) => eligible.has(i.id) ? { ...i, reverted: true } : i) };
      if (preview || (!eligible.size && (items || !run.artifacts.length))) return { run: updated, retained };
      for (const block of blocks) backend.deleteWorkBlockById(block.id);
      for (const original of originals) backend.upsertWorkBlock(original);
      for (const override of overrides) backend.deleteFieldOverrideById(override.id);
      for (const rule of rules) backend.deleteRuleById(rule.id);
      if (removeCatalog) {
        for (const item of projects) backend.deleteProjectById(item.id);
        for (const item of categories) backend.deleteCategoryById(item.id);
      }
      const rollbackRevision = commit(run, { ...empty,
        ...(removeCatalog ? { beforeProjects: projects, beforeCategories: categories } : {}), beforeWorkBlocks: blocks, afterWorkBlocks: originals,
        beforeFieldOverrides: overrides, afterFieldOverrides: [], beforeRules: rules, afterRules: [] }, true);
      const complete = !items || updated.items.every((i) => i.reverted);
      if (complete) {
        backend.markRevisionUndone(target.revision, rollbackRevision);
        for (const artifact of run.artifacts) store.withdraw(artifact, false);
      }
      return { run: save({ ...updated, rollbackRevision, status: complete ? "undone" : "applied" }), retained };
    }),
  };
  function undoLatest(command?: UndoRevisionCommand) {
    return transaction(() => {
      const target = backend.findLatestUndoableRevision();
      const result = executeUndoLatest(backend, command, now().toISOString());
      for (const { kind, id, runId } of target?.snapshot.beforeOwners ?? []) store.stamp(kind, id, runId);
      if (!target?.autopilotRunId) return result;
      const run = getRun(target.autopilotRunId);
      const restore = target.operation === "autopilot-rollback";
      if (restore && run.revision) store.clearUndo(run.revision);
      const ids = new Set([...(target.snapshot.beforeWorkBlocks ?? []), ...(target.snapshot.beforeFieldOverrides ?? []),
        ...(target.snapshot.beforeRules ?? [])].map((item) => item.id));
      const items = run.items.map((item) => {
        if (restore && !ids.has(item.id)) return item;
        if (restore) store.stamp(item.kind, item.id, run.id);
        return { ...item, reverted: !restore };
      });
      for (const artifact of run.artifacts) store.withdraw(artifact, restore);
      save({ ...run, items, status: restore ? "applied" : "undone", rollbackRevision: restore ? null : result.revision });
      return result;
    });
  }
  return { ...methods, undoLatest };
}
