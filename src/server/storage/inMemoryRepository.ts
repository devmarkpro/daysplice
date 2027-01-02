import { type RevisionSummaryV1, type AiRunLedgerRecordV1 } from "../../contracts/index.ts";
import { createAiStorage } from "./aiStorage.ts";
import { createAutopilotStorage } from "./autopilotStorage.ts";
import { createTitleStorage } from "./titleStorage.ts";
import { createAssignmentStorage } from "./assignmentStorage.ts";
import { createCatalogStorage } from "./catalogStorage.ts";
import type { AssignmentProposal } from "../../contracts/aiAssignments.ts";
import type { CatalogSuggestion } from "../../contracts/aiCatalog.ts";
import type { TitleSuggestion } from "../../contracts/aiTitles.ts";
import {
  compareLexicographically,
  createDefaultGlobalCategories,
  sortAssignmentRules,
  sortCatalogItems,
  type AssignmentRule,
  type CapturedWorkBlock,
  type Category,
  type HiddenTimelineSpan,
  type Project,
  type SavedTimelineEntry,
  type SpanFieldOverride,
} from "../../domain/index.ts";
import {
  executeBatchAssign,
  executeCorrectCapturedSpan,
  executeCreateCategory,
  executeCreateEntry,
  executeCreateProject,
  executeDeleteEntry,
  executeDeleteSpanFieldOverride,
  executeHideSpan,
  executeMergeEntries,
  executeReplaceRules,
  executeRestoreSpan,
  executeSetSpanFieldOverride,
  executeSplitEntry,
  executeUpdateCategory,
  executeUpdateEntry,
  executeUpdateProject,
  type MutationBackend,
  type StoredRevisionRecord,
} from "./mutationEngine.ts";
import {
  executeConvertWorkBlockToEntry,
  executeCreateWorkBlock,
  executeDeleteWorkBlock,
  executeMergeWorkBlocks,
  executeRepairCorrectionsToWorkBlocks,
  executeSplitWorkBlock,
  executeUpdateWorkBlock,
} from "./workBlockMutations.ts";
import {
  createAgentProposalRepositoryMethods,
  type ProposalBackend,
  type StoredAgentProposalRecord,
} from "./proposalEngine.ts";
import {
  StorageNotFoundError,
  StorageProposalAlreadyResolvedError,
  type DeviceEditState,
  type OrganizationState,
  type RepositoryRevisionsState,
  type RulesState,
  type TimelineStorageRepository,
} from "./repository.ts";

export interface InMemoryRepositoryOptions {
  readonly now?: () => Date;
}

function overlapsRange(
  startIso: string,
  endIso: string,
  range: { readonly start: string; readonly end: string } | undefined,
): boolean {
  if (range === undefined) {
    return true;
  }
  return Date.parse(startIso) < Date.parse(range.end) && Date.parse(endIso) > Date.parse(range.start);
}

function compareTimedRecords(
  left: { readonly start: string; readonly end: string; readonly id: string },
  right: { readonly start: string; readonly end: string; readonly id: string },
): number {
  return (
    Date.parse(left.start) - Date.parse(right.start) ||
    Date.parse(left.end) - Date.parse(right.end) ||
    compareLexicographically(left.id, right.id)
  );
}

export function createInMemoryTimelineRepository(
  options: InMemoryRepositoryOptions = {},
): TimelineStorageRepository {
  const now = options.now ?? (() => new Date());
  let currentRevision = 0;
  let entries = new Map<string, SavedTimelineEntry>();
  let hiddenSpans = new Map<string, HiddenTimelineSpan>();
  let projects = new Map<string, Project>();
  let categories = new Map<string, Category>(
    createDefaultGlobalCategories().map((cat) => [cat.id, cat]),
  );
  let fieldOverrides = new Map<string, SpanFieldOverride>();
  let workBlocks = new Map<string, CapturedWorkBlock>();
  let rules = new Map<string, AssignmentRule>();
  let revisions: StoredRevisionRecord[] = [];
  let proposals = new Map<string, StoredAgentProposalRecord>();

  let owners = new Map<string, string>();
  let initialOwners = new Map<string, string>();
  let withdrawn = new Set<string>();
  let autoSettings: string | undefined;
  let autoRuns = new Map<string, string>();
  const backend: MutationBackend = {
    getCurrentRevision: () => currentRevision,
    setCurrentRevision: (revision) => {
      currentRevision = revision;
    },
    getEntryById: (id) => entries.get(id),
    getHiddenSpanById: (id) => hiddenSpans.get(id),
    listEntriesForDevice: (deviceId) =>
      [...entries.values()].filter((entry) => entry.deviceId === deviceId),
    upsertEntry: (entry) => {
      entries.set(entry.id, entry);
    },
    deleteEntryById: (id) => {
      entries.delete(id);
    },
    upsertHiddenSpan: (span) => {
      hiddenSpans.set(span.id, span);
    },
    deleteHiddenSpanById: (id) => {
      hiddenSpans.delete(id);
    },
    getProjectById: (id) => projects.get(id),
    listProjects: () => sortCatalogItems([...projects.values()]),
    upsertProject: (project) => {
      projects.set(project.id, project);
    },
    deleteProjectById: (id) => {
      projects.delete(id);
    },
    getCategoryById: (id) => categories.get(id),
    listCategories: () => sortCatalogItems([...categories.values()]),
    upsertCategory: (category) => {
      categories.set(category.id, category);
    },
    deleteCategoryById: (id) => {
      categories.delete(id);
    },
    getFieldOverrideById: (id) => fieldOverrides.get(id),
    listFieldOverridesForDevice: (deviceId) =>
      [...fieldOverrides.values()]
        .filter((item) => item.deviceId === deviceId)
        .sort(compareTimedRecords),
    upsertFieldOverride: (override) => {
      owners.delete(`assignment:${override.id}`);
      fieldOverrides.set(override.id, override);
    },
    deleteFieldOverrideById: (id) => {
      owners.delete(`assignment:${id}`);
      fieldOverrides.delete(id);
    },
    getWorkBlockById: (id) => workBlocks.get(id),
    listWorkBlocksForDevice: (deviceId) =>
      [...workBlocks.values()]
        .filter((item) => item.deviceId === deviceId)
        .sort(compareTimedRecords),
    upsertWorkBlock: (block) => {
      owners.delete(`label:${block.id}`);
      workBlocks.set(block.id, block);
    },
    deleteWorkBlockById: (id) => {
      owners.delete(`label:${id}`);
      workBlocks.delete(id);
    },
    listRules: () => sortAssignmentRules([...rules.values()]),
    upsertRule: (rule) => {
      const old = rules.get(rule.id);
      if (!old || old.name !== rule.name || old.enabled !== rule.enabled || old.priority !== rule.priority || old.matchMode !== rule.matchMode ||
        JSON.stringify(old.conditions) !== JSON.stringify(rule.conditions) || old.projectId !== rule.projectId || old.categoryId !== rule.categoryId) owners.delete(`rule:${rule.id}`);
      rules.set(rule.id, rule);
    },
    deleteRuleById: (id) => {
      owners.delete(`rule:${id}`);
      rules.delete(id);
    },
    appendRevision: (record) => {
      const beforeOwners = [...initialOwners].flatMap(([key, runId]) => {
        if (owners.get(key) === runId) return [];
        const split = key.indexOf(":");
        const kind = key.slice(0, split);
        if (kind !== "label" && kind !== "assignment" && kind !== "rule") throw new RangeError("Unknown ownership kind.");
        return [{ kind, id: key.slice(split + 1), runId } as const];
      });
      revisions.push(beforeOwners.length ? { ...record, snapshot: { ...record.snapshot, beforeOwners } } : record);
    },
    findLatestUndoableRevision: () => {
      for (let index = revisions.length - 1; index >= 0; index -= 1) {
        const candidate = revisions[index];
        if (
          candidate !== undefined &&
          candidate.operation !== "undo" &&
          candidate.undoneByRevision === null
        ) {
          return candidate;
        }
      }
      return undefined;
    },
    markRevisionUndone: (targetRevision, undoneByRevision) => {
      revisions = revisions.map((record) =>
        record.revision === targetRevision ? { ...record, undoneByRevision } : record,
      );
    },
    hasUndoableRevision: () => backend.findLatestUndoableRevision() !== undefined,
  };

  const proposalBackend: ProposalBackend = {
    getProposalById: (id) => proposals.get(id),
    findProposalByIdempotencyKey: (tokenId, key) => {
      for (const item of proposals.values()) {
        if (item.tokenId === tokenId && item.idempotencyKey === key) {
          return item;
        }
      }
      return undefined;
    },
    findActivePendingByCanonicalHash: (canonicalHash, nowIso) => {
      const nowMs = Date.parse(nowIso);
      for (const item of proposals.values()) {
        if (
          item.status === "pending" &&
          item.canonicalCommandHash === canonicalHash &&
          Date.parse(item.expiresAt) > nowMs
        ) {
          return item;
        }
      }
      return undefined;
    },
    countActivePending: (nowIso, tokenId) => {
      const nowMs = Date.parse(nowIso);
      let count = 0;
      for (const item of proposals.values()) {
        if (tokenId !== undefined && item.tokenId !== tokenId) {
          continue;
        }
        if (item.status === "pending" && Date.parse(item.expiresAt) > nowMs) {
          count += 1;
        }
      }
      return count;
    },
    countProposals: (opts) => {
      const nowMs = Date.parse(opts?.nowIso ?? now().toISOString());
      let count = 0;
      for (const item of proposals.values()) {
        if (opts?.tokenId !== undefined && item.tokenId !== opts.tokenId) {
          continue;
        }
        if (opts?.status !== undefined) {
          const effectiveStatus =
            item.status === "pending" && Date.parse(item.expiresAt) <= nowMs
              ? "expired"
              : item.status;
          if (effectiveStatus !== opts.status) {
            continue;
          }
        }
        count += 1;
      }
      return count;
    },
    listProposals: (opts) => {
      const nowMs = Date.parse(opts?.nowIso ?? now().toISOString());
      const all = [...proposals.values()]
        .filter((item) => (opts?.tokenId !== undefined ? item.tokenId === opts.tokenId : true))
        .filter((item) => {
          if (opts?.status === undefined) {
            return true;
          }
          const effectiveStatus =
            item.status === "pending" && Date.parse(item.expiresAt) <= nowMs
              ? "expired"
              : item.status;
          return effectiveStatus === opts.status;
        })
        .sort(
          (left, right) =>
            Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
            compareLexicographically(right.id, left.id),
        );
      const offset = Math.max(0, Math.floor(opts?.offset ?? 0));
      if (opts?.limit !== undefined) {
        const limit = Math.max(0, Math.floor(opts.limit));
        return all.slice(offset, offset + limit);
      }
      return offset > 0 ? all.slice(offset) : all;
    },
    insertProposal: (record) => {
      proposals.set(record.id, record);
    },
    updateProposalResolution: (proposalId, update) => {
      const existing = proposals.get(proposalId);
      if (existing === undefined) {
        throw new StorageNotFoundError(`Agent proposal "${proposalId}" was not found.`);
      }
      if (existing.status !== "pending") {
        throw new StorageProposalAlreadyResolvedError(existing.status);
      }
      proposals.set(proposalId, {
        ...existing,
        status: update.status,
        resolvedAt: update.resolvedAt,
        resolvedBySessionIdHash: update.resolvedBySessionIdHash,
        appliedRevision: update.appliedRevision,
        rejectionReason: update.rejectionReason,
      });
    },
    expireOverdueProposals: (nowIso) => {
      const nowMs = Date.parse(nowIso);
      for (const [id, item] of proposals.entries()) {
        if (item.status === "pending" && Date.parse(item.expiresAt) <= nowMs) {
          proposals.set(id, {
            ...item,
            status: "expired",
            resolvedAt: nowIso,
          });
        }
      }
    },
    pruneOldResolvedProposals: (maxRetained) => {
      const limit = Math.max(0, Math.floor(maxRetained));
      const resolved = [...proposals.values()]
        .filter((item) => item.status !== "pending")
        .sort(
          (left, right) =>
            Date.parse(right.createdAt) - Date.parse(left.createdAt) ||
            compareLexicographically(right.id, left.id),
        );
      for (const stale of resolved.slice(limit)) {
        proposals.delete(stale.id);
      }
    },
  };

  let titles = new Map<string, TitleSuggestion>();
  let assignments = new Map<string, AssignmentProposal>();
  let catalogSuggestions = new Map<string, CatalogSuggestion>();
  function runTransaction<T>(fn: () => T): T {
    const snapshot = { owners: new Map(owners), withdrawn: new Set(withdrawn), settings: autoSettings, autoRuns: new Map(autoRuns) };
    initialOwners = snapshot.owners;
    const savedTitles = new Map(titles);
    const savedAssignments = new Map(assignments);
    const savedCatalog = new Map(catalogSuggestions);
    const savedRevision = currentRevision;
    const savedEntries = new Map(entries);
    const savedHidden = new Map(hiddenSpans);
    const savedProjects = new Map(projects);
    const savedCategories = new Map(categories);
    const savedOverrides = new Map(fieldOverrides);
    const savedWorkBlocks = new Map(workBlocks);
    const savedRules = new Map(rules);
    const savedRevisions = [...revisions];
    const savedProposals = new Map(proposals);
    try {
      return fn();
    } catch (error) {
      currentRevision = savedRevision;
      owners = snapshot.owners;
      withdrawn = snapshot.withdrawn;
      autoSettings = snapshot.settings;
      autoRuns = snapshot.autoRuns;
      entries = savedEntries;
      hiddenSpans = savedHidden;
      projects = savedProjects;
      categories = savedCategories;
      fieldOverrides = savedOverrides;
      workBlocks = savedWorkBlocks;
      rules = savedRules;
      revisions = savedRevisions;
      proposals = savedProposals;
      titles = savedTitles;
      assignments = savedAssignments;
      catalogSuggestions = savedCatalog;
      throw error;
    }
  }

  let aiPolicy: string | undefined;
  const runs = new Map<string, AiRunLedgerRecordV1>();
  function insertRun(run: AiRunLedgerRecordV1) {
    if (runs.has(run.id)) throw new Error("Duplicate AI run.");
    runs.set(run.id, run);
  }
  const briefs = new Map<string, string>();
  return {
    ...createAssignmentStorage(backend, runTransaction, {
      insertRun,
      read: ({ deviceId, date }) => [...assignments.values()].filter((r) => r.deviceId === deviceId && r.date === date),
      write: (row) => { assignments.set(row.id, row); },
    }, now),
    ...createCatalogStorage(backend, runTransaction, {
      insertRun,
      read: ({ deviceId, date }) => [...catalogSuggestions.values()].filter((r) => r.deviceId === deviceId && r.date === date),
      write: (row) => { catalogSuggestions.set(row.id, row); },
    }, now),
    ...createTitleStorage(backend, runTransaction, {
      insertRun,
      read: ({ deviceId, date }) => [...titles.values()].filter((r) => r.deviceId === deviceId && r.date === date),
      write: (row) => { titles.set(row.id, row); },
    }, now),
    ...createAiStorage({
      withdrawn: (id) => withdrawn.has(id),
      getNarrative: ({ deviceId, rangeStart, rangeEnd, basis }) => briefs.get(JSON.stringify([deviceId, rangeStart, rangeEnd, basis])),
      saveNarrative({ deviceId, rangeStart, rangeEnd, basis }, json) { briefs.set(JSON.stringify([deviceId, rangeStart, rangeEnd, basis]), json); },
      getBrief: ({ deviceId, rangeStart, rangeEnd }) => briefs.get(JSON.stringify([deviceId, rangeStart, rangeEnd])),
      saveBrief({ deviceId, rangeStart, rangeEnd }, json) { briefs.set(JSON.stringify([deviceId, rangeStart, rangeEnd]), json); },
      read: () => aiPolicy,
      save(policy) { aiPolicy = JSON.stringify(policy); },
      insert: insertRun,
      recent(limit) {
        const sorted = [...runs.values()].sort((a, b) => compareLexicographically(b.createdAt, a.createdAt) || compareLexicographically(b.id, a.id));
        return { totalCount: runs.size, rows: sorted.slice(0, limit).map((r) => JSON.stringify(r)) };
      },
      clear() {
        const count = runs.size;
        runs.clear();
        return count;
      },
    }, (fn) => fn(), now),
    getState() {
      return {
        currentRevision,
        canUndo: backend.hasUndoableRevision(),
      };
    },

    listOrganization(): OrganizationState {
      return {
        revision: currentRevision,
        canUndo: backend.hasUndoableRevision(),
        projects: backend.listProjects(),
        categories: backend.listCategories(),
      };
    },

    listRules(): RulesState {
      return {
        revision: currentRevision,
        canUndo: backend.hasUndoableRevision(),
        rules: backend.listRules(),
      };
    },

    listDeviceState(deviceId, range): DeviceEditState {
      const deviceEntries = [...entries.values()]
        .filter(
          (entry) => entry.deviceId === deviceId && overlapsRange(entry.start, entry.end, range),
        )
        .sort(compareTimedRecords);

      const deviceHidden = [...hiddenSpans.values()]
        .filter(
          (span) => span.deviceId === deviceId && overlapsRange(span.start, span.end, range),
        )
        .sort(compareTimedRecords);

      const deviceOverrides = [...fieldOverrides.values()]
        .filter(
          (override) =>
            override.deviceId === deviceId && overlapsRange(override.start, override.end, range),
        )
        .sort(compareTimedRecords);

      const deviceWorkBlocks = [...workBlocks.values()]
        .filter(
          (block) => block.deviceId === deviceId && overlapsRange(block.start, block.end, range),
        )
        .sort(compareTimedRecords);

      return {
        revision: currentRevision,
        canUndo: backend.hasUndoableRevision(),
        entries: deviceEntries,
        hiddenSpans: deviceHidden,
        fieldOverrides: deviceOverrides,
        workBlocks: deviceWorkBlocks,
        projects: backend.listProjects(),
        categories: backend.listCategories(),
      };
    },

    listRevisions(limit = 50): RepositoryRevisionsState {
      const normalizedLimit = Math.max(0, Math.floor(limit));
      const slice: RevisionSummaryV1[] =
        normalizedLimit === 0
          ? []
          : revisions
              .slice(-normalizedLimit)
              .reverse()
              .map(
                ({
                  revision,
                  operation,
                  deviceId,
                  createdAt,
                  undoneByRevision,
                  actorKind,
                  actorTokenId,
                  actorTokenLabel,
                  sourceSuggestionId,
                  sourceProvider,
                  autopilotRunId,
                  proposalId,
                  approvedAt,
                }) => ({
                  revision,
                  operation,
                  deviceId,
                  createdAt,
                  undoneByRevision,
                  ...(actorKind !== undefined ? { actorKind } : { actorKind: "ui" as const }),
                  ...(actorTokenId !== undefined ? { actorTokenId } : {}),
                  ...(actorTokenLabel !== undefined ? { actorTokenLabel } : {}),
                  ...(sourceSuggestionId ? { sourceSuggestionId, sourceProvider } : {}),
                  ...(autopilotRunId ? { autopilotRunId } : {}),
                  ...(proposalId !== undefined ? { proposalId } : {}),
                  ...(approvedAt !== undefined ? { approvedAt } : {}),
                }),
              );
      return {
        currentRevision,
        canUndo: backend.hasUndoableRevision(),
        revisions: slice,
      };
    },

    createEntry: (command) =>
      runTransaction(() => executeCreateEntry(backend, command, now().toISOString())),
    updateEntry: (entryId, command) =>
      runTransaction(() => executeUpdateEntry(backend, entryId, command, now().toISOString())),
    splitEntry: (entryId, command) =>
      runTransaction(() => executeSplitEntry(backend, entryId, command, now().toISOString())),
    mergeEntries: (command) =>
      runTransaction(() => executeMergeEntries(backend, command, now().toISOString())),
    deleteEntry: (entryId, command) =>
      runTransaction(() => executeDeleteEntry(backend, entryId, command, now().toISOString())),
    hideSpan: (command) =>
      runTransaction(() => executeHideSpan(backend, command, now().toISOString())),
    correctCapturedSpan: (command) =>
      runTransaction(() => executeCorrectCapturedSpan(backend, command, now().toISOString())),
    restoreSpan: (command) =>
      runTransaction(() => executeRestoreSpan(backend, command, now().toISOString())),
    createProject: (command) =>
      runTransaction(() => executeCreateProject(backend, command, now().toISOString())),
    updateProject: (projectId, command) =>
      runTransaction(() => executeUpdateProject(backend, projectId, command, now().toISOString())),
    createCategory: (command) =>
      runTransaction(() => executeCreateCategory(backend, command, now().toISOString())),
    updateCategory: (categoryId, command) =>
      runTransaction(() =>
        executeUpdateCategory(backend, categoryId, command, now().toISOString()),
      ),
    setSpanFieldOverride: (command) =>
      runTransaction(() => executeSetSpanFieldOverride(backend, command, now().toISOString())),
    deleteSpanFieldOverride: (overrideId, command) =>
      runTransaction(() =>
        executeDeleteSpanFieldOverride(backend, overrideId, command, now().toISOString()),
      ),
    batchAssign: (command) =>
      runTransaction(() => executeBatchAssign(backend, command, now().toISOString())),
    createWorkBlock: (command) =>
      runTransaction(() => executeCreateWorkBlock(backend, command, now().toISOString())),
    updateWorkBlock: (blockId, command) =>
      runTransaction(() => executeUpdateWorkBlock(backend, blockId, command, now().toISOString())),
    deleteWorkBlock: (blockId, command) =>
      runTransaction(() => executeDeleteWorkBlock(backend, blockId, command, now().toISOString())),
    splitWorkBlock: (blockId, command) =>
      runTransaction(() => executeSplitWorkBlock(backend, blockId, command, now().toISOString())),
    mergeWorkBlocks: (command) =>
      runTransaction(() => executeMergeWorkBlocks(backend, command, now().toISOString())),
    convertWorkBlockToEntry: (blockId, command) =>
      runTransaction(() =>
        executeConvertWorkBlockToEntry(backend, blockId, command, now().toISOString()),
      ),
    repairCorrectionsToWorkBlocks: (command) =>
      runTransaction(() =>
        executeRepairCorrectionsToWorkBlocks(backend, command, now().toISOString()),
      ),
    replaceRules: (command) =>
      runTransaction(() => executeReplaceRules(backend, command, now().toISOString())),
    ...createAutopilotStorage(backend, runTransaction, {
      settings: () => autoSettings,
      configure(json) { autoSettings = json; },
      runs: (limit = autoRuns.size) => [...autoRuns.values()].slice(Math.max(0, autoRuns.size - limit)).reverse(),
      put(run) { autoRuns.set(run.id, JSON.stringify(run)); },
      revision: (id) => revisions.find((r) => r.revision === id),
      clearUndo(id) { revisions = revisions.map((r) => r.revision === id ? { ...r, undoneByRevision: null } : r); },
      owner: (kind, id) => owners.get(`${kind}:${id}`) ?? null,
      stamp(kind, id, runId) { if (runId) owners.set(`${kind}:${id}`, runId); else owners.delete(`${kind}:${id}`); },
      withdraw(id, restore) { if (restore) withdrawn.delete(id); else withdrawn.add(id); },
    }, now),
    ...createAgentProposalRepositoryMethods(backend, proposalBackend, runTransaction, now),
    close() {
      // Nothing to close for in-memory adapter
    },
  };
}
