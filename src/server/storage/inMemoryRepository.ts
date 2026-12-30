import {
  compareLexicographically,
  createDefaultGlobalCategories,
  sortAssignmentRules,
  sortCatalogItems,
  type AssignmentRule,
  type Category,
  type HiddenTimelineSpan,
  type Project,
  type SavedTimelineEntry,
  type SpanFieldOverride,
} from "../../domain/index.ts";
import {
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
  executeUndoLatest,
  executeUpdateCategory,
  executeUpdateEntry,
  executeUpdateProject,
  type MutationBackend,
  type StoredRevisionRecord,
} from "./mutationEngine.ts";
import type {
  DeviceEditState,
  OrganizationState,
  RepositoryRevisionsState,
  RulesState,
  TimelineStorageRepository,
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
  let rules = new Map<string, AssignmentRule>();
  let revisions: StoredRevisionRecord[] = [];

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
      fieldOverrides.set(override.id, override);
    },
    deleteFieldOverrideById: (id) => {
      fieldOverrides.delete(id);
    },
    listRules: () => sortAssignmentRules([...rules.values()]),
    upsertRule: (rule) => {
      rules.set(rule.id, rule);
    },
    deleteRuleById: (id) => {
      rules.delete(id);
    },
    appendRevision: (record) => {
      revisions.push(record);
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

  function runTransaction<T>(fn: () => T): T {
    const savedRevision = currentRevision;
    const savedEntries = new Map(entries);
    const savedHidden = new Map(hiddenSpans);
    const savedProjects = new Map(projects);
    const savedCategories = new Map(categories);
    const savedOverrides = new Map(fieldOverrides);
    const savedRules = new Map(rules);
    const savedRevisions = [...revisions];
    try {
      return fn();
    } catch (error) {
      currentRevision = savedRevision;
      entries = savedEntries;
      hiddenSpans = savedHidden;
      projects = savedProjects;
      categories = savedCategories;
      fieldOverrides = savedOverrides;
      rules = savedRules;
      revisions = savedRevisions;
      throw error;
    }
  }

  return {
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

      return {
        revision: currentRevision,
        canUndo: backend.hasUndoableRevision(),
        entries: deviceEntries,
        hiddenSpans: deviceHidden,
        fieldOverrides: deviceOverrides,
        projects: backend.listProjects(),
        categories: backend.listCategories(),
      };
    },

    listRevisions(limit = 50): RepositoryRevisionsState {
      const normalizedLimit = Math.max(0, Math.floor(limit));
      const slice =
        normalizedLimit === 0
          ? []
          : revisions
              .slice(-normalizedLimit)
              .reverse()
              .map(({ revision, operation, deviceId, createdAt, undoneByRevision }) => ({
                revision,
                operation,
                deviceId,
                createdAt,
                undoneByRevision,
              }));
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
    replaceRules: (command) =>
      runTransaction(() => executeReplaceRules(backend, command, now().toISOString())),
    undoLatest: (command) =>
      runTransaction(() => executeUndoLatest(backend, command, now().toISOString())),
    close() {
      // Nothing to close for in-memory adapter
    },
  };
}
