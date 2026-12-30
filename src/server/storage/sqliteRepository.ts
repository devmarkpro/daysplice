import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { backup, DatabaseSync } from "node:sqlite";
import type { EditOperationV1, RevisionSummaryV1 } from "../../contracts/index.ts";
import {
  sortAssignmentRules,
  sortCatalogItems,
  type AssignmentRule,
  type AssignmentRuleCondition,
  type AssignmentRuleMatchMode,
  type Category,
  type CategoryScope,
  type HiddenSpanReason,
  type HiddenTimelineSpan,
  type OrganizationColor,
  type Project,
  type SavedEntryKind,
  type SavedTimelineEntry,
  type SourceAnchor,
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
  type RevisionSnapshot,
  type StoredRevisionRecord,
} from "./mutationEngine.ts";
import type {
  DeviceEditState,
  OrganizationState,
  RepositoryRevisionsState,
  RulesState,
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
  {
    version: 2,
    name: "002_projects_categories_overrides",
    sql: `
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        color TEXT NOT NULL,
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS categories (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        color TEXT NOT NULL,
        scope TEXT NOT NULL DEFAULT 'global' CHECK (scope IN ('global')),
        project_id TEXT,
        archived_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS span_field_overrides (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        start_iso TEXT NOT NULL,
        end_iso TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
        project_overridden INTEGER NOT NULL CHECK (project_overridden IN (0, 1)),
        project_id TEXT,
        category_overridden INTEGER NOT NULL CHECK (category_overridden IN (0, 1)),
        category_id TEXT,
        source_anchors_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_span_field_overrides_device_time
        ON span_field_overrides (device_id, start_ms, end_ms);

      ALTER TABLE entries ADD COLUMN project_id TEXT;
      ALTER TABLE entries ADD COLUMN category_id TEXT;

      INSERT OR IGNORE INTO categories (
        id, name, color, scope, project_id, archived_at, created_at, updated_at
      ) VALUES
        ('cat-development', 'Development', 'teal', 'global', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('cat-research', 'Research', 'violet', 'global', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('cat-review', 'Code review', 'sky', 'global', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('cat-meeting', 'Meeting', 'rose', 'global', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'),
        ('cat-study', 'Study', 'gold', 'global', NULL, NULL, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
    `,
  },
  {
    version: 3,
    name: "003_assignment_rules",
    sql: `
      CREATE TABLE IF NOT EXISTS assignment_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        enabled INTEGER NOT NULL CHECK (enabled IN (0, 1)),
        priority INTEGER NOT NULL CHECK (priority >= 0),
        match_mode TEXT NOT NULL CHECK (match_mode IN ('all', 'any')),
        conditions_json TEXT NOT NULL,
        project_id TEXT,
        category_id TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_assignment_rules_priority
        ON assignment_rules (priority ASC, id ASC);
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
  readonly project_id: string | null;
  readonly category_id: string | null;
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

interface RawProjectRow {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly archived_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RawCategoryRow {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly scope: string;
  readonly project_id: string | null;
  readonly archived_at: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RawFieldOverrideRow {
  readonly id: string;
  readonly device_id: string;
  readonly start_iso: string;
  readonly end_iso: string;
  readonly project_overridden: number;
  readonly project_id: string | null;
  readonly category_overridden: number;
  readonly category_id: string | null;
  readonly source_anchors_json: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface RawRuleRow {
  readonly id: string;
  readonly name: string;
  readonly enabled: number;
  readonly priority: number;
  readonly match_mode: string;
  readonly conditions_json: string;
  readonly project_id: string | null;
  readonly category_id: string | null;
  readonly created_at: string;
  readonly updated_at: string;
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
    projectId: row.project_id ?? null,
    categoryId: row.category_id ?? null,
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

function mapProjectRow(row: RawProjectRow): Project {
  return {
    id: row.id,
    name: row.name,
    color: row.color as OrganizationColor,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapCategoryRow(row: RawCategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    color: row.color as OrganizationColor,
    scope: row.scope as CategoryScope,
    projectId: row.project_id,
    archivedAt: row.archived_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapFieldOverrideRow(row: RawFieldOverrideRow): SpanFieldOverride {
  return {
    id: row.id,
    deviceId: row.device_id,
    start: row.start_iso,
    end: row.end_iso,
    projectOverridden: Number(row.project_overridden) === 1,
    projectId: row.project_id,
    categoryOverridden: Number(row.category_overridden) === 1,
    categoryId: row.category_id,
    sourceAnchors: JSON.parse(row.source_anchors_json) as SourceAnchor[],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapRuleRow(row: RawRuleRow): AssignmentRule {
  return {
    id: row.id,
    name: row.name,
    enabled: Number(row.enabled) === 1,
    priority: Number(row.priority),
    matchMode: row.match_mode as AssignmentRuleMatchMode,
    conditions: JSON.parse(row.conditions_json) as AssignmentRuleCondition[],
    projectId: row.project_id,
    categoryId: row.category_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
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
      project_id, category_id, hidden_span_id, source_anchors_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      device_id = excluded.device_id,
      kind = excluded.kind,
      label = excluded.label,
      note = excluded.note,
      start_iso = excluded.start_iso,
      end_iso = excluded.end_iso,
      start_ms = excluded.start_ms,
      end_ms = excluded.end_ms,
      project_id = excluded.project_id,
      category_id = excluded.category_id,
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
  const getProjectStmt = db.prepare("SELECT * FROM projects WHERE id = ?");
  const listProjectsStmt = db.prepare("SELECT * FROM projects");
  const upsertProjectStmt = db.prepare(`
    INSERT INTO projects (id, name, color, archived_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      color = excluded.color,
      archived_at = excluded.archived_at,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at
  `);
  const deleteProjectStmt = db.prepare("DELETE FROM projects WHERE id = ?");
  const getCategoryStmt = db.prepare("SELECT * FROM categories WHERE id = ?");
  const listCategoriesStmt = db.prepare("SELECT * FROM categories");
  const upsertCategoryStmt = db.prepare(`
    INSERT INTO categories (id, name, color, scope, project_id, archived_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      color = excluded.color,
      scope = excluded.scope,
      project_id = excluded.project_id,
      archived_at = excluded.archived_at,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at
  `);
  const deleteCategoryStmt = db.prepare("DELETE FROM categories WHERE id = ?");
  const getOverrideStmt = db.prepare("SELECT * FROM span_field_overrides WHERE id = ?");
  const listDeviceOverridesStmt = db.prepare(
    "SELECT * FROM span_field_overrides WHERE device_id = ? ORDER BY start_ms ASC, end_ms ASC, id ASC",
  );
  const listDeviceOverridesInRangeStmt = db.prepare(
    "SELECT * FROM span_field_overrides WHERE device_id = ? AND start_ms < ? AND end_ms > ? ORDER BY start_ms ASC, end_ms ASC, id ASC",
  );
  const upsertOverrideStmt = db.prepare(`
    INSERT INTO span_field_overrides (
      id, device_id, start_iso, end_iso, start_ms, end_ms,
      project_overridden, project_id, category_overridden, category_id,
      source_anchors_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      device_id = excluded.device_id,
      start_iso = excluded.start_iso,
      end_iso = excluded.end_iso,
      start_ms = excluded.start_ms,
      end_ms = excluded.end_ms,
      project_overridden = excluded.project_overridden,
      project_id = excluded.project_id,
      category_overridden = excluded.category_overridden,
      category_id = excluded.category_id,
      source_anchors_json = excluded.source_anchors_json,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at
  `);
  const deleteOverrideStmt = db.prepare("DELETE FROM span_field_overrides WHERE id = ?");
  const listRulesStmt = db.prepare(
    "SELECT * FROM assignment_rules ORDER BY priority ASC, id ASC",
  );
  const upsertRuleStmt = db.prepare(`
    INSERT INTO assignment_rules (
      id, name, enabled, priority, match_mode, conditions_json,
      project_id, category_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      enabled = excluded.enabled,
      priority = excluded.priority,
      match_mode = excluded.match_mode,
      conditions_json = excluded.conditions_json,
      project_id = excluded.project_id,
      category_id = excluded.category_id,
      created_at = excluded.created_at,
      updated_at = excluded.updated_at
  `);
  const deleteRuleStmt = db.prepare("DELETE FROM assignment_rules WHERE id = ?");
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
        entry.projectId ?? null,
        entry.categoryId ?? null,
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
    getProjectById(projectId: string): Project | undefined {
      const row = getProjectStmt.get(projectId) as RawProjectRow | undefined;
      return row !== undefined ? mapProjectRow(row) : undefined;
    },
    listProjects(): Project[] {
      const rows = listProjectsStmt.all() as unknown as RawProjectRow[];
      return sortCatalogItems(rows.map(mapProjectRow));
    },
    upsertProject(project: Project): void {
      upsertProjectStmt.run(
        project.id,
        project.name,
        project.color,
        project.archivedAt,
        project.createdAt,
        project.updatedAt,
      );
    },
    deleteProjectById(projectId: string): void {
      deleteProjectStmt.run(projectId);
    },
    getCategoryById(categoryId: string): Category | undefined {
      const row = getCategoryStmt.get(categoryId) as RawCategoryRow | undefined;
      return row !== undefined ? mapCategoryRow(row) : undefined;
    },
    listCategories(): Category[] {
      const rows = listCategoriesStmt.all() as unknown as RawCategoryRow[];
      return sortCatalogItems(rows.map(mapCategoryRow));
    },
    upsertCategory(category: Category): void {
      upsertCategoryStmt.run(
        category.id,
        category.name,
        category.color,
        category.scope,
        category.projectId,
        category.archivedAt,
        category.createdAt,
        category.updatedAt,
      );
    },
    deleteCategoryById(categoryId: string): void {
      deleteCategoryStmt.run(categoryId);
    },
    getFieldOverrideById(overrideId: string): SpanFieldOverride | undefined {
      const row = getOverrideStmt.get(overrideId) as RawFieldOverrideRow | undefined;
      return row !== undefined ? mapFieldOverrideRow(row) : undefined;
    },
    listFieldOverridesForDevice(deviceId: string): SpanFieldOverride[] {
      const rows = listDeviceOverridesStmt.all(deviceId) as unknown as RawFieldOverrideRow[];
      return rows.map(mapFieldOverrideRow);
    },
    upsertFieldOverride(override: SpanFieldOverride): void {
      upsertOverrideStmt.run(
        override.id,
        override.deviceId,
        override.start,
        override.end,
        Date.parse(override.start),
        Date.parse(override.end),
        override.projectOverridden ? 1 : 0,
        override.projectId,
        override.categoryOverridden ? 1 : 0,
        override.categoryId,
        JSON.stringify(override.sourceAnchors),
        override.createdAt,
        override.updatedAt,
      );
    },
    deleteFieldOverrideById(overrideId: string): void {
      deleteOverrideStmt.run(overrideId);
    },
    listRules(): AssignmentRule[] {
      const rows = listRulesStmt.all() as unknown as RawRuleRow[];
      return sortAssignmentRules(rows.map(mapRuleRow));
    },
    upsertRule(rule: AssignmentRule): void {
      upsertRuleStmt.run(
        rule.id,
        rule.name,
        rule.enabled ? 1 : 0,
        rule.priority,
        rule.matchMode,
        JSON.stringify(rule.conditions),
        rule.projectId,
        rule.categoryId,
        rule.createdAt,
        rule.updatedAt,
      );
    },
    deleteRuleById(ruleId: string): void {
      deleteRuleStmt.run(ruleId);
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

    listOrganization(): OrganizationState {
      return {
        revision: backend.getCurrentRevision(),
        canUndo: backend.hasUndoableRevision(),
        projects: backend.listProjects(),
        categories: backend.listCategories(),
      };
    },

    listRules(): RulesState {
      return {
        revision: backend.getCurrentRevision(),
        canUndo: backend.hasUndoableRevision(),
        rules: backend.listRules(),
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

      const overrideRows =
        range !== undefined
          ? (listDeviceOverridesInRangeStmt.all(
              deviceId,
              Date.parse(range.end),
              Date.parse(range.start),
            ) as unknown as RawFieldOverrideRow[])
          : (listDeviceOverridesStmt.all(deviceId) as unknown as RawFieldOverrideRow[]);

      return {
        revision: backend.getCurrentRevision(),
        canUndo: backend.hasUndoableRevision(),
        entries: entryRows.map(mapEntryRow),
        hiddenSpans: hiddenRows.map(mapHiddenRow),
        fieldOverrides: overrideRows.map(mapFieldOverrideRow),
        projects: backend.listProjects(),
        categories: backend.listCategories(),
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
    close(): void {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}
