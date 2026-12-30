import {
  compareLexicographically,
  type HiddenTimelineSpan,
  type SavedTimelineEntry,
} from "../../domain/index.ts";
import {
  executeCorrectCapturedSpan,
  executeCreateEntry,
  executeDeleteEntry,
  executeHideSpan,
  executeMergeEntries,
  executeRestoreSpan,
  executeSplitEntry,
  executeUndoLatest,
  executeUpdateEntry,
  type MutationBackend,
  type StoredRevisionRecord,
} from "./mutationEngine.ts";
import type {
  DeviceEditState,
  RepositoryRevisionsState,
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
    const savedRevisions = [...revisions];
    try {
      return fn();
    } catch (error) {
      currentRevision = savedRevision;
      entries = savedEntries;
      hiddenSpans = savedHidden;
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

      return {
        revision: currentRevision,
        canUndo: backend.hasUndoableRevision(),
        entries: deviceEntries,
        hiddenSpans: deviceHidden,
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

    createEntry: (command) => runTransaction(() => executeCreateEntry(backend, command, now().toISOString())),
    updateEntry: (entryId, command) =>
      runTransaction(() => executeUpdateEntry(backend, entryId, command, now().toISOString())),
    splitEntry: (entryId, command) =>
      runTransaction(() => executeSplitEntry(backend, entryId, command, now().toISOString())),
    mergeEntries: (command) =>
      runTransaction(() => executeMergeEntries(backend, command, now().toISOString())),
    deleteEntry: (entryId, command) =>
      runTransaction(() => executeDeleteEntry(backend, entryId, command, now().toISOString())),
    hideSpan: (command) => runTransaction(() => executeHideSpan(backend, command, now().toISOString())),
    correctCapturedSpan: (command) =>
      runTransaction(() => executeCorrectCapturedSpan(backend, command, now().toISOString())),
    restoreSpan: (command) =>
      runTransaction(() => executeRestoreSpan(backend, command, now().toISOString())),
    undoLatest: (command) =>
      runTransaction(() => executeUndoLatest(backend, command, now().toISOString())),
    close() {
      // Nothing to close for in-memory adapter
    },
  };
}
