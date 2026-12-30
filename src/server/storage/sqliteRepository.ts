import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { backup, DatabaseSync } from "node:sqlite";
import type { EditOperationV1, RevisionSummaryV1 } from "../../contracts/index.ts";
import type {
  HiddenSpanReason,
  HiddenTimelineSpan,
  SavedEntryKind,
  SavedTimelineEntry,
  SourceAnchor,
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
  type RevisionSnapshot,
  type StoredRevisionRecord,
} from "./mutationEngine.ts";
import type {
  DeviceEditState,
  RepositoryRevisionsState,
  TimelineStorageRepository,
} from "./repository.ts";

export interface SqliteMigration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export interface SqliteRepositoryOptions {
  readonly dataDir: string;
  readonly dbFileName?: string;
  readonly migrations?: readonly SqliteMigration[];
  readonly now?: () => Date;
}

export interface SqliteTimelineRepository extends TimelineStorageRepository {
  readonly schemaVersion: number;
  readonly lastPreMigrationBackupPath: string | null;
}

export const DEFAULT_SQLITE_MIGRATIONS: readonly SqliteMigration[] = [
  {
    version: 1,
    name: "001_initial_timeline_editing",
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      INSERT OR IGNORE INTO meta (key, value) VALUES ('current_revision', '0');

      CREATE TABLE IF NOT EXISTS entries (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('manual', 'correction')),
        label TEXT NOT NULL CHECK (length(trim(label)) > 0),
        note TEXT NOT NULL,
        start_iso TEXT NOT NULL,
        end_iso TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
        hidden_span_id TEXT,
        source_anchors_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_entries_device_time
        ON entries (device_id, start_ms, end_ms);

      CREATE TABLE IF NOT EXISTS hidden_spans (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        start_iso TEXT NOT NULL,
        end_iso TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
        reason TEXT NOT NULL CHECK (reason IN ('deleted', 'moved', 'resized')),
        linked_entry_id TEXT,
        source_anchors_json TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_hidden_spans_device_time
        ON hidden_spans (device_id, start_ms, end_ms);

      CREATE TABLE IF NOT EXISTS revision_log (
        revision INTEGER PRIMARY KEY,
        operation TEXT NOT NULL,
        device_id TEXT,
        created_at TEXT NOT NULL,
        undone_by_revision INTEGER,
        snapshot_json TEXT NOT NULL
      );
    `,
  },
];

function ensureOwnerOnlyDirectory(dirPath: string): void {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") {
    fs.chmodSync(dirPath, 0o700);
  }
}

function enforceOwnerOnlyFile(filePath: string): void {
  if (process.platform !== "win32" && fs.existsSync(filePath)) {
    fs.chmodSync(filePath, 0o600);
  }
}

function enforceSqliteFilePermissions(dbPath: string): void {
  enforceOwnerOnlyFile(dbPath);
  enforceOwnerOnlyFile(`${dbPath}-wal`);
  enforceOwnerOnlyFile(`${dbPath}-shm`);
}

function readAppliedMigrationVersions(db: DatabaseSync): Set<number> {
  const tableRow = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'",
    )
    .get() as { readonly name?: string } | undefined;

  if (tableRow?.name !== "schema_migrations") {
    return new Set<number>();
  }

  const rows = db.prepare("SELECT version FROM schema_migrations ORDER BY version ASC").all() as {
    readonly version: number;
  }[];
  return new Set(rows.map((row) => Number(row.version)));
}

function verifyBackupIntegrity(backupPath: string): void {
  const checkDb = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const row = checkDb.prepare("PRAGMA integrity_check").get() as
      | { readonly integrity_check?: string }
      | undefined;
    if (row?.integrity_check !== "ok") {
      throw new Error(`Pre-migration SQLite backup failed integrity check: "${backupPath}".`);
    }
  } finally {
    checkDb.close();
  }
}

function preCreateOwnerOnlyFileIfMissing(filePath: string): void {
  if (!fs.existsSync(filePath)) {
    const fd = fs.openSync(
      filePath,
      fs.constants.O_CREAT | fs.constants.O_EXCL | fs.constants.O_RDWR,
      0o600,
    );
    fs.closeSync(fd);
    enforceOwnerOnlyFile(filePath);
  }
}

function safeRollback(db: DatabaseSync): void {
  try {
    db.exec("ROLLBACK;");
  } catch {
    // Ignore when SQLite already rolled back the failed transaction
  }
}

export function restoreSqliteBackup(backupPath: string, targetDbPath: string): void {
  const resolvedBackup = path.resolve(backupPath);
  const resolvedTarget = path.resolve(targetDbPath);
  if (!fs.existsSync(resolvedBackup)) {
    throw new Error(`SQLite backup file was not found: "${resolvedBackup}".`);
  }

  verifyBackupIntegrity(resolvedBackup);
  ensureOwnerOnlyDirectory(path.dirname(resolvedTarget));

  const suffix = randomBytes(4).toString("hex");
  const tempTarget = `${resolvedTarget}.restore-${suffix}`;
  const walPath = `${resolvedTarget}-wal`;
  const shmPath = `${resolvedTarget}-shm`;
  const walStash = `${walPath}.stash-${suffix}`;
  const shmStash = `${shmPath}.stash-${suffix}`;
  let stashedWal = false;
  let stashedShm = false;

  try {
    fs.copyFileSync(resolvedBackup, tempTarget);
    enforceOwnerOnlyFile(tempTarget);

    // Stash WAL/SHM sidecars before replacing the DB file so a failed rename can restore them intact
    if (fs.existsSync(walPath)) {
      fs.renameSync(walPath, walStash);
      stashedWal = true;
    }
    if (fs.existsSync(shmPath)) {
      fs.renameSync(shmPath, shmStash);
      stashedShm = true;
    }

    fs.renameSync(tempTarget, resolvedTarget);
    enforceOwnerOnlyFile(resolvedTarget);

    if (stashedWal) {
      fs.rmSync(walStash, { force: true });
    }
    if (stashedShm) {
      fs.rmSync(shmStash, { force: true });
    }
  } catch (error) {
    if (stashedWal && fs.existsSync(walStash) && !fs.existsSync(walPath)) {
      try {
        fs.renameSync(walStash, walPath);
      } catch {
        // Best-effort WAL restoration
      }
    }
    if (stashedShm && fs.existsSync(shmStash) && !fs.existsSync(shmPath)) {
      try {
        fs.renameSync(shmStash, shmPath);
      } catch {
        // Best-effort SHM restoration
      }
    }
    fs.rmSync(tempTarget, { force: true });
    throw error;
  }
}

async function createPreMigrationBackup(
  db: DatabaseSync,
  backupsDir: string,
  targetVersion: number,
  now: () => Date,
): Promise<string> {
  ensureOwnerOnlyDirectory(backupsDir);
  const stamp = now().toISOString().replaceAll(":", "-").replaceAll(".", "-");
  const suffix = randomBytes(4).toString("hex");
  const backupPath = path.join(
    backupsDir,
    `daysplice-pre-v${String(targetVersion)}-${stamp}-${suffix}.sqlite`,
  );
  await backup(db, backupPath);
  enforceOwnerOnlyFile(backupPath);
  verifyBackupIntegrity(backupPath);
  return backupPath;
}

interface RawEntryRow {
  readonly id: string;
  readonly device_id: string;
  readonly kind: string;
  readonly label: string;
  readonly note: string;
  readonly start_iso: string;
  readonly end_iso: string;
  readonly hidden_span_id: string | null;
  readonly source_anchors_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RawHiddenRow {
  readonly id: string;
  readonly device_id: string;
  readonly start_iso: string;
  readonly end_iso: string;
  readonly reason: string;
  readonly linked_entry_id: string | null;
  readonly source_anchors_json: string;
  readonly created_at: string;
}

interface RawRevisionRow {
  readonly revision: number;
  readonly operation: string;
  readonly device_id: string | null;
  readonly created_at: string;
  readonly undone_by_revision: number | null;
  readonly snapshot_json: string;
}

function mapEntryRow(row: RawEntryRow): SavedTimelineEntry {
  return {
    id: row.id,
    deviceId: row.device_id,
    kind: row.kind as SavedEntryKind,
    label: row.label,
    note: row.note,
    start: row.start_iso,
    end: row.end_iso,
    hiddenSpanId: row.hidden_span_id,
    sourceAnchors: JSON.parse(row.source_anchors_json) as SourceAnchor[],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapHiddenRow(row: RawHiddenRow): HiddenTimelineSpan {
  return {
    id: row.id,
    deviceId: row.device_id,
    start: row.start_iso,
    end: row.end_iso,
    reason: row.reason as HiddenSpanReason,
    linkedEntryId: row.linked_entry_id,
    sourceAnchors: JSON.parse(row.source_anchors_json) as SourceAnchor[],
    createdAt: row.created_at,
  };
}

function mapRevisionRow(row: RawRevisionRow): StoredRevisionRecord {
  return {
    revision: Number(row.revision),
    operation: row.operation as EditOperationV1,
    deviceId: row.device_id,
    createdAt: row.created_at,
    undoneByRevision: row.undone_by_revision === null ? null : Number(row.undone_by_revision),
    snapshot: JSON.parse(row.snapshot_json) as RevisionSnapshot,
  };
}

export async function openExistingSqliteTimelineRepository(
  options: SqliteRepositoryOptions,
): Promise<SqliteTimelineRepository | null> {
  const dataDir = path.resolve(options.dataDir);
  const dbPath = path.join(dataDir, options.dbFileName ?? "daysplice.sqlite");
  if (!fs.existsSync(dbPath)) {
    return null;
  }
  return createSqliteTimelineRepository(options);
}

export async function createSqliteTimelineRepository(
  options: SqliteRepositoryOptions,
): Promise<SqliteTimelineRepository> {
  const now = options.now ?? (() => new Date());
  const migrations = [...(options.migrations ?? DEFAULT_SQLITE_MIGRATIONS)].sort(
    (left, right) => left.version - right.version,
  );

  const dataDir = path.resolve(options.dataDir);
  const backupsDir = path.join(dataDir, "backups");
  const dbPath = path.join(dataDir, options.dbFileName ?? "daysplice.sqlite");

  ensureOwnerOnlyDirectory(dataDir);
  const existedBeforeOpen = fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0;
  preCreateOwnerOnlyFileIfMissing(dbPath);

  const db = new DatabaseSync(dbPath, {
    enableForeignKeyConstraints: true,
    timeout: 5000,
  });

  let lastPreMigrationBackupPath: string | null = null;
  let schemaVersion: number;

  try {
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = FULL;");
    db.exec("PRAGMA foreign_keys = ON;");
    enforceSqliteFilePermissions(dbPath);

    const applied = readAppliedMigrationVersions(db);
    const pending = migrations.filter((migration) => !applied.has(migration.version));

    if (pending.length > 0 && existedBeforeOpen) {
      const targetVersion = pending[pending.length - 1]?.version ?? 0;
      lastPreMigrationBackupPath = await createPreMigrationBackup(
        db,
        backupsDir,
        targetVersion,
        now,
      );
    }

    for (const migration of pending) {
      db.exec("BEGIN IMMEDIATE;");
      try {
        db.exec(migration.sql);
        db.prepare(
          "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
        ).run(migration.version, migration.name, now().toISOString());
        db.exec("COMMIT;");
      } catch (error) {
        safeRollback(db);
        const backupHint =
          lastPreMigrationBackupPath !== null
            ? ` Pre-migration backup preserved at "${lastPreMigrationBackupPath}".`
            : "";
        throw new Error(
          `SQLite migration v${String(migration.version)} (${migration.name}) failed.${backupHint}`,
          { cause: error },
        );
      }
    }

    enforceSqliteFilePermissions(dbPath);
    const allApplied = readAppliedMigrationVersions(db);
    schemaVersion = allApplied.size > 0 ? Math.max(...allApplied) : 0;
  } catch (error) {
    db.close();
    throw error;
  }

  const getRevisionStmt = db.prepare("SELECT value FROM meta WHERE key = 'current_revision'");
  const setRevisionStmt = db.prepare(
    "INSERT INTO meta (key, value) VALUES ('current_revision', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  );
  const getEntryStmt = db.prepare("SELECT * FROM entries WHERE id = ?");
  const getHiddenStmt = db.prepare("SELECT * FROM hidden_spans WHERE id = ?");
  const listDeviceEntriesStmt = db.prepare(
    "SELECT * FROM entries WHERE device_id = ? ORDER BY start_ms ASC, end_ms ASC, id ASC",
  );
  const listDeviceEntriesInRangeStmt = db.prepare(
    "SELECT * FROM entries WHERE device_id = ? AND start_ms < ? AND end_ms > ? ORDER BY start_ms ASC, end_ms ASC, id ASC",
  );
  const listDeviceHiddenStmt = db.prepare(
    "SELECT * FROM hidden_spans WHERE device_id = ? ORDER BY start_ms ASC, end_ms ASC, id ASC",
  );
  const listDeviceHiddenInRangeStmt = db.prepare(
    "SELECT * FROM hidden_spans WHERE device_id = ? AND start_ms < ? AND end_ms > ? ORDER BY start_ms ASC, end_ms ASC, id ASC",
  );
  const upsertEntryStmt = db.prepare(`
    INSERT INTO entries (
      id, device_id, kind, label, note, start_iso, end_iso, start_ms, end_ms,
      hidden_span_id, source_anchors_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      device_id = excluded.device_id,
      kind = excluded.kind,
      label = excluded.label,
      note = excluded.note,
      start_iso = excluded.start_iso,
      end_iso = excluded.end_iso,
      start_ms = excluded.start_ms,
      end_ms = excluded.end_ms,
      hidden_span_id = excluded.hidden_span_id,
      source_anchors_json = excluded.source_anchors_json,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at
  `);
  const deleteEntryStmt = db.prepare("DELETE FROM entries WHERE id = ?");
  const upsertHiddenStmt = db.prepare(`
    INSERT INTO hidden_spans (
      id, device_id, start_iso, end_iso, start_ms, end_ms,
      reason, linked_entry_id, source_anchors_json, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      device_id = excluded.device_id,
      start_iso = excluded.start_iso,
      end_iso = excluded.end_iso,
      start_ms = excluded.start_ms,
      end_ms = excluded.end_ms,
      reason = excluded.reason,
      linked_entry_id = excluded.linked_entry_id,
      source_anchors_json = excluded.source_anchors_json,
      created_at = excluded.created_at
  `);
  const deleteHiddenStmt = db.prepare("DELETE FROM hidden_spans WHERE id = ?");
  const appendRevisionStmt = db.prepare(`
    INSERT INTO revision_log (revision, operation, device_id, created_at, undone_by_revision, snapshot_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const latestUndoableStmt = db.prepare(`
    SELECT * FROM revision_log
    WHERE operation != 'undo' AND undone_by_revision IS NULL
    ORDER BY revision DESC
    LIMIT 1
  `);
  const markUndoneStmt = db.prepare(
    "UPDATE revision_log SET undone_by_revision = ? WHERE revision = ?",
  );
  const listRevisionsStmt = db.prepare(
    "SELECT revision, operation, device_id, created_at, undone_by_revision FROM revision_log ORDER BY revision DESC LIMIT ?",
  );

  const backend: MutationBackend = {
    getCurrentRevision(): number {
      const row = getRevisionStmt.get() as { readonly value?: string } | undefined;
      return row?.value !== undefined ? Number(row.value) : 0;
    },
    setCurrentRevision(revision: number): void {
      setRevisionStmt.run(String(revision));
    },
    getEntryById(entryId: string): SavedTimelineEntry | undefined {
      const row = getEntryStmt.get(entryId) as RawEntryRow | undefined;
      return row !== undefined ? mapEntryRow(row) : undefined;
    },
    getHiddenSpanById(hiddenSpanId: string): HiddenTimelineSpan | undefined {
      const row = getHiddenStmt.get(hiddenSpanId) as RawHiddenRow | undefined;
      return row !== undefined ? mapHiddenRow(row) : undefined;
    },
    listEntriesForDevice(deviceId: string): SavedTimelineEntry[] {
      const rows = listDeviceEntriesStmt.all(deviceId) as unknown as RawEntryRow[];
      return rows.map(mapEntryRow);
    },
    upsertEntry(entry: SavedTimelineEntry): void {
      upsertEntryStmt.run(
        entry.id,
        entry.deviceId,
        entry.kind,
        entry.label,
        entry.note,
        entry.start,
        entry.end,
        Date.parse(entry.start),
        Date.parse(entry.end),
        entry.hiddenSpanId,
        JSON.stringify(entry.sourceAnchors),
        entry.createdAt,
        entry.updatedAt,
      );
    },
    deleteEntryById(entryId: string): void {
      deleteEntryStmt.run(entryId);
    },
    upsertHiddenSpan(span: HiddenTimelineSpan): void {
      upsertHiddenStmt.run(
        span.id,
        span.deviceId,
        span.start,
        span.end,
        Date.parse(span.start),
        Date.parse(span.end),
        span.reason,
        span.linkedEntryId,
        JSON.stringify(span.sourceAnchors),
        span.createdAt,
      );
    },
    deleteHiddenSpanById(hiddenSpanId: string): void {
      deleteHiddenStmt.run(hiddenSpanId);
    },
    appendRevision(record: StoredRevisionRecord): void {
      appendRevisionStmt.run(
        record.revision,
        record.operation,
        record.deviceId,
        record.createdAt,
        record.undoneByRevision,
        JSON.stringify(record.snapshot),
      );
    },
    findLatestUndoableRevision(): StoredRevisionRecord | undefined {
      const row = latestUndoableStmt.get() as RawRevisionRow | undefined;
      return row !== undefined ? mapRevisionRow(row) : undefined;
    },
    markRevisionUndone(targetRevision: number, undoneByRevision: number): void {
      markUndoneStmt.run(undoneByRevision, targetRevision);
    },
    hasUndoableRevision(): boolean {
      return latestUndoableStmt.get() !== undefined;
    },
  };

  function runTransaction<T>(fn: () => T): T {
    db.exec("BEGIN IMMEDIATE;");
    try {
      const result = fn();
      enforceSqliteFilePermissions(dbPath);
      db.exec("COMMIT;");
      return result;
    } catch (error) {
      safeRollback(db);
      throw error;
    }
  }

  let closed = false;

  return {
    schemaVersion,
    lastPreMigrationBackupPath,

    getState() {
      return {
        currentRevision: backend.getCurrentRevision(),
        canUndo: backend.hasUndoableRevision(),
      };
    },

    listDeviceState(deviceId, range): DeviceEditState {
      const entryRows =
        range !== undefined
          ? (listDeviceEntriesInRangeStmt.all(
              deviceId,
              Date.parse(range.end),
              Date.parse(range.start),
            ) as unknown as RawEntryRow[])
          : (listDeviceEntriesStmt.all(deviceId) as unknown as RawEntryRow[]);

      const hiddenRows =
        range !== undefined
          ? (listDeviceHiddenInRangeStmt.all(
              deviceId,
              Date.parse(range.end),
              Date.parse(range.start),
            ) as unknown as RawHiddenRow[])
          : (listDeviceHiddenStmt.all(deviceId) as unknown as RawHiddenRow[]);

      return {
        revision: backend.getCurrentRevision(),
        canUndo: backend.hasUndoableRevision(),
        entries: entryRows.map(mapEntryRow),
        hiddenSpans: hiddenRows.map(mapHiddenRow),
      };
    },

    listRevisions(limit = 50): RepositoryRevisionsState {
      const normalizedLimit = Math.max(0, Math.floor(limit));
      const rows =
        normalizedLimit === 0
          ? []
          : (listRevisionsStmt.all(normalizedLimit) as unknown as {
              readonly revision: number;
              readonly operation: string;
              readonly device_id: string | null;
              readonly created_at: string;
              readonly undone_by_revision: number | null;
            }[]);
      const revisions: RevisionSummaryV1[] = rows.map((row) => ({
        revision: Number(row.revision),
        operation: row.operation as EditOperationV1,
        deviceId: row.device_id,
        createdAt: row.created_at,
        undoneByRevision: row.undone_by_revision === null ? null : Number(row.undone_by_revision),
      }));
      return {
        currentRevision: backend.getCurrentRevision(),
        canUndo: backend.hasUndoableRevision(),
        revisions,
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
    undoLatest: (command) =>
      runTransaction(() => executeUndoLatest(backend, command, now().toISOString())),
    close(): void {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}
