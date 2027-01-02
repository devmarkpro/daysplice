import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { backup, DatabaseSync } from "node:sqlite";
import { createAiStorage } from "./aiStorage.ts";
import { createAutopilotStorage } from "./autopilotStorage.ts";
import { createTitleStorage } from "./titleStorage.ts";
import { createAssignmentStorage } from "./assignmentStorage.ts";
import { createCatalogStorage } from "./catalogStorage.ts";
import type { AiRunLedgerRecordV1 } from "../../contracts/aiPolicy.ts";
import {
  MCP_DEFAULT_PROPOSAL_LIST_LIMIT,
  type AgentProposalDomainV1,
  type AgentProposalOperationV1,
  type AgentProposalPreviewV1,
  type AgentProposalStatusV1,
  type CreateAgentProposalRequestV1,
  type EditActorKindV1,
  type EditOperationV1,
  type RevisionSummaryV1,
} from "../../contracts/index.ts";
import {
  sortAssignmentRules,
  sortCatalogItems,
  type AssignmentRule,
  type AssignmentRuleCondition,
  type AssignmentRuleMatchMode,
  type CapturedWorkBlock,
  type Category,
  type CategoryScope,
  type EvidenceFingerprint,
  type HiddenSpanReason,
  type HiddenTimelineSpan,
  type OrganizationColor,
  type Project,
  type SavedEntryKind,
  type SavedTimelineEntry,
  type SourceAnchor,
  type SpanFieldOverride,
  type WorkBlockFieldMode,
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
  type RevisionSnapshot,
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
  {
    version: 4,
    name: "004_mcp_proposals_and_audit",
    sql: `
      ALTER TABLE revision_log ADD COLUMN actor_kind TEXT NOT NULL DEFAULT 'ui' CHECK (actor_kind IN ('ui', 'mcp-approved'));
      ALTER TABLE revision_log ADD COLUMN actor_token_id TEXT;
      ALTER TABLE revision_log ADD COLUMN actor_token_label TEXT;
      ALTER TABLE revision_log ADD COLUMN proposal_id TEXT;
      ALTER TABLE revision_log ADD COLUMN approved_at TEXT;

      CREATE TABLE IF NOT EXISTS agent_proposals (
        id TEXT PRIMARY KEY,
        idempotency_key TEXT,
        token_id TEXT NOT NULL,
        token_label TEXT NOT NULL,
        domain TEXT NOT NULL CHECK (domain IN ('entries', 'organization', 'rules')),
        operation TEXT NOT NULL,
        device_id TEXT,
        base_revision INTEGER NOT NULL CHECK (base_revision >= 0),
        preview_hash TEXT NOT NULL,
        canonical_command_hash TEXT NOT NULL,
        rationale TEXT,
        command_json TEXT NOT NULL,
        preview_json TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled', 'expired')),
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        resolved_at TEXT,
        resolved_by_session_id_hash TEXT,
        applied_revision INTEGER,
        rejection_reason TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_agent_proposals_status_created
        ON agent_proposals (status, created_at DESC, id DESC);

      CREATE INDEX IF NOT EXISTS idx_agent_proposals_token_created
        ON agent_proposals (token_id, created_at DESC, id DESC);

      CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_proposals_token_idempotency
        ON agent_proposals (token_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;
    `,
  },
  {
    version: 5,
    name: "005_work_blocks",
    sql: `
      CREATE TABLE IF NOT EXISTS work_blocks (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        label TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        start_iso TEXT NOT NULL,
        end_iso TEXT NOT NULL,
        start_ms INTEGER NOT NULL,
        end_ms INTEGER NOT NULL CHECK (end_ms > start_ms),
        project_mode TEXT NOT NULL DEFAULT 'inherit' CHECK (project_mode IN ('inherit', 'manual')),
        project_id TEXT REFERENCES projects(id),
        category_mode TEXT NOT NULL DEFAULT 'inherit' CHECK (category_mode IN ('inherit', 'manual')),
        category_id TEXT REFERENCES categories(id),
        hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
        evidence_fingerprint_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_work_blocks_device_time
        ON work_blocks (device_id, start_ms, end_ms);
    `,
  },
  {
    version: 6,
    name: "006_ai_policy_and_runs",
    sql: `
      CREATE TABLE ai_disclosure_policy (
        singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
        policy_revision INTEGER NOT NULL CHECK (policy_revision > 0),
        policy_json TEXT NOT NULL CHECK (json_valid(policy_json))
      );
      CREATE TABLE ai_runs (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL CHECK (json_valid(metadata_json))
      );
      CREATE INDEX idx_ai_runs_created ON ai_runs (created_at DESC, id DESC);
    `,
  },
  {
    version: 7,
    name: "007_ai_artifacts",
    sql: `
      CREATE TABLE ai_artifacts (
        device_id TEXT NOT NULL,
        range_start TEXT NOT NULL,
        range_end TEXT NOT NULL,
        basis TEXT NOT NULL,
        kind TEXT NOT NULL,
        artifact_json TEXT NOT NULL CHECK (json_valid(artifact_json)),
        PRIMARY KEY (device_id, range_start, range_end, basis, kind)
      );
    `,
  },
  {
    version: 8,
    name: "008_ai_suggestions",
    sql: `
      CREATE TABLE ai_suggestions (
        id TEXT PRIMARY KEY, device_id TEXT NOT NULL, local_date TEXT NOT NULL,
        kind TEXT NOT NULL, target_fingerprint TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'dismissed')),
        suggestion_json TEXT NOT NULL CHECK (json_valid(suggestion_json))
      );
      CREATE INDEX idx_suggestions_scope ON ai_suggestions (device_id, local_date, kind);
      ALTER TABLE revision_log ADD COLUMN source_suggestion_id TEXT;
      ALTER TABLE revision_log ADD COLUMN source_provider TEXT;
    `,
  },
  {
    version: 9,
    name: "009_autopilot",
    sql: `
      CREATE TABLE autopilot_settings (singleton INTEGER PRIMARY KEY CHECK(singleton=1), config TEXT NOT NULL CHECK(json_valid(config)));
      CREATE TABLE autopilot_runs (id TEXT PRIMARY KEY, metadata TEXT NOT NULL CHECK(json_valid(metadata)));
      CREATE TABLE autopilot_withdrawals (artifact_id TEXT PRIMARY KEY);
      ALTER TABLE work_blocks ADD COLUMN autopilot_run_id TEXT;
      ALTER TABLE span_field_overrides ADD COLUMN autopilot_run_id TEXT;
      ALTER TABLE assignment_rules ADD COLUMN autopilot_run_id TEXT;
      ALTER TABLE ai_runs ADD COLUMN autopilot_run_id TEXT;
      ALTER TABLE ai_runs ADD COLUMN trigger TEXT;
      ALTER TABLE revision_log RENAME TO previous_revisions;
      CREATE TABLE revision_log (
        revision INTEGER PRIMARY KEY, operation TEXT NOT NULL, device_id TEXT, created_at TEXT NOT NULL,
        undone_by_revision INTEGER, snapshot_json TEXT NOT NULL,
        actor_kind TEXT NOT NULL DEFAULT 'ui' CHECK(actor_kind IN ('ui','mcp-approved','autopilot')),
        actor_token_id TEXT, actor_token_label TEXT, proposal_id TEXT, approved_at TEXT,
        source_suggestion_id TEXT, source_provider TEXT, autopilot_run_id TEXT
      );
      INSERT INTO revision_log SELECT revision, operation, device_id, created_at, undone_by_revision, snapshot_json,
        actor_kind, actor_token_id, actor_token_label, proposal_id, approved_at, source_suggestion_id, source_provider, NULL FROM previous_revisions;
      DROP TABLE previous_revisions;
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
  // Pre-create with owner-only 0o600 permissions before writing SQLite pages
  fs.closeSync(fs.openSync(backupPath, "wx", 0o600));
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
  readonly autopilot_run_id?: string | null;
  readonly source_suggestion_id?: string | null;
  readonly source_provider?: string | null;
  readonly revision: number;
  readonly operation: string;
  readonly device_id: string | null;
  readonly created_at: string;
  readonly undone_by_revision: number | null;
  readonly actor_kind?: string | null;
  readonly actor_token_id?: string | null;
  readonly actor_token_label?: string | null;
  readonly proposal_id?: string | null;
  readonly approved_at?: string | null;
  readonly snapshot_json: string;
}

interface RawProposalRow {
  readonly id: string;
  readonly idempotency_key: string | null;
  readonly token_id: string;
  readonly token_label: string;
  readonly domain: string;
  readonly operation: string;
  readonly device_id: string | null;
  readonly base_revision: number;
  readonly preview_hash: string;
  readonly canonical_command_hash: string;
  readonly rationale: string | null;
  readonly command_json: string;
  readonly preview_json: string;
  readonly status: string;
  readonly created_at: string;
  readonly expires_at: string;
  readonly resolved_at: string | null;
  readonly resolved_by_session_id_hash: string | null;
  readonly applied_revision: number | null;
  readonly rejection_reason: string | null;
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

interface RawWorkBlockRow {
  readonly id: string;
  readonly device_id: string;
  readonly label: string;
  readonly note: string;
  readonly start_iso: string;
  readonly end_iso: string;
  readonly project_mode: string;
  readonly project_id: string | null;
  readonly category_mode: string;
  readonly category_id: string | null;
  readonly hidden: number;
  readonly evidence_fingerprint_json: string | null;
  readonly created_at: string;
  readonly updated_at: string;
}

function mapWorkBlockRow(row: RawWorkBlockRow): CapturedWorkBlock {
  return {
    id: row.id,
    deviceId: row.device_id,
    label: row.label,
    note: row.note,
    start: row.start_iso,
    end: row.end_iso,
    projectMode: row.project_mode as WorkBlockFieldMode,
    projectId: row.project_id,
    categoryMode: row.category_mode as WorkBlockFieldMode,
    categoryId: row.category_id,
    hidden: Number(row.hidden) === 1,
    evidenceFingerprint:
      row.evidence_fingerprint_json !== null
        ? (JSON.parse(row.evidence_fingerprint_json) as EvidenceFingerprint)
        : null,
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

function mapRevisionSummaryFields(row: Omit<RawRevisionRow, "snapshot_json">): RevisionSummaryV1 {
  const actorKind: EditActorKindV1 =
    row.actor_kind === "autopilot" ? "autopilot" : row.actor_kind === "mcp-approved" ? "mcp-approved" : "ui";
  return {
    revision: Number(row.revision),
    operation: row.operation as EditOperationV1,
    deviceId: row.device_id,
    createdAt: row.created_at,
    undoneByRevision: row.undone_by_revision === null ? null : Number(row.undone_by_revision),
    actorKind,
    ...(row.autopilot_run_id ? { autopilotRunId: row.autopilot_run_id } : {}),
    ...(row.source_suggestion_id ? { sourceSuggestionId: row.source_suggestion_id } : {}),
    ...(row.source_provider ? { sourceProvider: row.source_provider } : {}),
    ...(row.actor_token_id !== undefined && row.actor_token_id !== null
      ? { actorTokenId: row.actor_token_id }
      : {}),
    ...(row.actor_token_label !== undefined && row.actor_token_label !== null
      ? { actorTokenLabel: row.actor_token_label }
      : {}),
    ...(row.proposal_id !== undefined && row.proposal_id !== null
      ? { proposalId: row.proposal_id }
      : {}),
    ...(row.approved_at !== undefined && row.approved_at !== null
      ? { approvedAt: row.approved_at }
      : {}),
  };
}

function mapRevisionRow(row: RawRevisionRow): StoredRevisionRecord {
  return {
    ...mapRevisionSummaryFields(row),
    snapshot: JSON.parse(row.snapshot_json) as RevisionSnapshot,
  };
}

function mapProposalRow(row: RawProposalRow): StoredAgentProposalRecord {
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    tokenId: row.token_id,
    tokenLabel: row.token_label,
    domain: row.domain as AgentProposalDomainV1,
    operation: row.operation as AgentProposalOperationV1,
    deviceId: row.device_id,
    baseRevision: Number(row.base_revision),
    previewHash: row.preview_hash,
    canonicalCommandHash: row.canonical_command_hash,
    rationale: row.rationale,
    command: JSON.parse(row.command_json) as CreateAgentProposalRequestV1,
    preview: JSON.parse(row.preview_json) as AgentProposalPreviewV1,
    status: row.status as AgentProposalStatusV1,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    resolvedAt: row.resolved_at,
    resolvedBySessionIdHash: row.resolved_by_session_id_hash,
    appliedRevision: row.applied_revision === null ? null : Number(row.applied_revision),
    rejectionReason: row.rejection_reason,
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
  const getWorkBlockStmt = db.prepare("SELECT * FROM work_blocks WHERE id = ?");
  const listDeviceWorkBlocksStmt = db.prepare(
    "SELECT * FROM work_blocks WHERE device_id = ? ORDER BY start_ms ASC, end_ms ASC, id ASC",
  );
  const listDeviceWorkBlocksInRangeStmt = db.prepare(
    "SELECT * FROM work_blocks WHERE device_id = ? AND start_ms < ? AND end_ms > ? ORDER BY start_ms ASC, end_ms ASC, id ASC",
  );
  const upsertWorkBlockStmt = db.prepare(`
    INSERT INTO work_blocks (
      id, device_id, label, note, start_iso, end_iso, start_ms, end_ms,
      project_mode, project_id, category_mode, category_id, hidden,
      evidence_fingerprint_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      device_id = excluded.device_id,
      label = excluded.label,
      note = excluded.note,
      start_iso = excluded.start_iso,
      end_iso = excluded.end_iso,
      start_ms = excluded.start_ms,
      end_ms = excluded.end_ms,
      project_mode = excluded.project_mode,
      project_id = excluded.project_id,
      category_mode = excluded.category_mode,
      category_id = excluded.category_id,
      hidden = excluded.hidden,
      evidence_fingerprint_json = excluded.evidence_fingerprint_json,
      updated_at = excluded.updated_at
  `);
  const deleteWorkBlockStmt = db.prepare("DELETE FROM work_blocks WHERE id = ?");
  const appendRevisionStmt = db.prepare(`
    INSERT INTO revision_log (
      revision, operation, device_id, created_at, undone_by_revision,
      actor_kind, actor_token_id, actor_token_label, proposal_id, approved_at, snapshot_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
  const listRevisionsStmt = db.prepare(`
    SELECT revision, operation, device_id, created_at, undone_by_revision,
           actor_kind, actor_token_id, actor_token_label, proposal_id, approved_at
           ${schemaVersion >= 8 ? ", source_suggestion_id, source_provider" : ""}
           ${schemaVersion >= 9 ? ", autopilot_run_id" : ""}
    FROM revision_log
    ORDER BY revision DESC
    LIMIT ?
  `);
  const getProposalStmt = db.prepare("SELECT * FROM agent_proposals WHERE id = ?");
  const findProposalByIdemStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE token_id = ? AND idempotency_key = ? LIMIT 1",
  );
  const findActivePendingByHashStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE status = 'pending' AND canonical_command_hash = ? AND expires_at > ? LIMIT 1",
  );
  const countActivePendingStmt = db.prepare(
    "SELECT COUNT(*) AS cnt FROM agent_proposals WHERE status = 'pending' AND expires_at > ?",
  );
  const countTokenActivePendingStmt = db.prepare(
    "SELECT COUNT(*) AS cnt FROM agent_proposals WHERE token_id = ? AND status = 'pending' AND expires_at > ?",
  );
  const countAllProposalsStmt = db.prepare("SELECT COUNT(*) AS cnt FROM agent_proposals");
  const countTokenProposalsStmt = db.prepare(
    "SELECT COUNT(*) AS cnt FROM agent_proposals WHERE token_id = ?",
  );
  const countExpiredProposalsStmt = db.prepare(
    "SELECT COUNT(*) AS cnt FROM agent_proposals WHERE status = 'expired' OR (status = 'pending' AND expires_at <= ?)",
  );
  const countTokenExpiredProposalsStmt = db.prepare(
    "SELECT COUNT(*) AS cnt FROM agent_proposals WHERE token_id = ? AND (status = 'expired' OR (status = 'pending' AND expires_at <= ?))",
  );
  const countByResolvedStatusStmt = db.prepare(
    "SELECT COUNT(*) AS cnt FROM agent_proposals WHERE status = ?",
  );
  const countTokenByResolvedStatusStmt = db.prepare(
    "SELECT COUNT(*) AS cnt FROM agent_proposals WHERE token_id = ? AND status = ?",
  );
  const listAllProposalsStmt = db.prepare(
    "SELECT * FROM agent_proposals ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
  );
  const listTokenProposalsStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE token_id = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
  );
  const listPendingProposalsStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE status = 'pending' AND expires_at > ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
  );
  const listTokenPendingProposalsStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE token_id = ? AND status = 'pending' AND expires_at > ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
  );
  const listExpiredProposalsStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE status = 'expired' OR (status = 'pending' AND expires_at <= ?) ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
  );
  const listTokenExpiredProposalsStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE token_id = ? AND (status = 'expired' OR (status = 'pending' AND expires_at <= ?)) ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
  );
  const listByResolvedStatusStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
  );
  const listTokenByResolvedStatusStmt = db.prepare(
    "SELECT * FROM agent_proposals WHERE token_id = ? AND status = ? ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
  );
  const insertProposalStmt = db.prepare(`
    INSERT INTO agent_proposals (
      id, idempotency_key, token_id, token_label, domain, operation, device_id,
      base_revision, preview_hash, canonical_command_hash, rationale,
      command_json, preview_json, status, created_at, expires_at,
      resolved_at, resolved_by_session_id_hash, applied_revision, rejection_reason
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const updateProposalResolutionStmt = db.prepare(`
    UPDATE agent_proposals
    SET status = ?, resolved_at = ?, resolved_by_session_id_hash = ?,
        applied_revision = ?, rejection_reason = ?
    WHERE id = ? AND status = 'pending'
  `);
  const expireOverdueProposalsStmt = db.prepare(`
    UPDATE agent_proposals
    SET status = 'expired', resolved_at = ?
    WHERE status = 'pending' AND expires_at <= ?
  `);
  const pruneOldResolvedProposalsStmt = db.prepare(`
    DELETE FROM agent_proposals
    WHERE status != 'pending'
      AND id NOT IN (
        SELECT id FROM agent_proposals
        WHERE status != 'pending'
        ORDER BY created_at DESC, id DESC
        LIMIT ?
      )
  `);

  const ownerTables = { label: "work_blocks", assignment: "span_field_overrides", rule: "assignment_rules" } as const;
  const beforeOwners = new Map<string, { kind: keyof typeof ownerTables; id: string; runId: string }>();
  function rememberOwner(kind: keyof typeof ownerTables, id: string) {
    if (schemaVersion < 9) return;
    const runId = db.prepare(`SELECT autopilot_run_id FROM ${ownerTables[kind]} WHERE id=?`).get(id)?.["autopilot_run_id"];
    if (typeof runId === "string") beforeOwners.set(`${kind}:${id}`, { kind, id, runId });
  }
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
      rememberOwner("assignment", override.id);
      if (schemaVersion >= 9) db.prepare("UPDATE span_field_overrides SET autopilot_run_id=NULL WHERE id=?").run(override.id);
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
      rememberOwner("assignment", overrideId);
      deleteOverrideStmt.run(overrideId);
    },
    listRules(): AssignmentRule[] {
      const rows = listRulesStmt.all() as unknown as RawRuleRow[];
      return sortAssignmentRules(rows.map(mapRuleRow));
    },
    upsertRule(rule: AssignmentRule): void {
      rememberOwner("rule", rule.id);
      if (schemaVersion >= 9) db.prepare(`UPDATE assignment_rules SET autopilot_run_id=NULL WHERE id=? AND
        (name<>? OR enabled<>? OR priority<>? OR match_mode<>? OR conditions_json<>? OR project_id IS NOT ? OR category_id IS NOT ?)`)
        .run(rule.id, rule.name, rule.enabled ? 1 : 0, rule.priority, rule.matchMode, JSON.stringify(rule.conditions), rule.projectId, rule.categoryId);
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
      rememberOwner("rule", ruleId);
      deleteRuleStmt.run(ruleId);
    },
    getWorkBlockById(blockId: string): CapturedWorkBlock | undefined {
      const row = getWorkBlockStmt.get(blockId) as RawWorkBlockRow | undefined;
      return row !== undefined ? mapWorkBlockRow(row) : undefined;
    },
    listWorkBlocksForDevice(deviceId: string): CapturedWorkBlock[] {
      const rows = listDeviceWorkBlocksStmt.all(deviceId) as unknown as RawWorkBlockRow[];
      return rows.map(mapWorkBlockRow);
    },
    upsertWorkBlock(block: CapturedWorkBlock): void {
      rememberOwner("label", block.id);
      if (schemaVersion >= 9) db.prepare("UPDATE work_blocks SET autopilot_run_id=NULL WHERE id=?").run(block.id);
      upsertWorkBlockStmt.run(
        block.id,
        block.deviceId,
        block.label,
        block.note,
        block.start,
        block.end,
        Date.parse(block.start),
        Date.parse(block.end),
        block.projectMode,
        block.projectId,
        block.categoryMode,
        block.categoryId,
        block.hidden ? 1 : 0,
        block.evidenceFingerprint !== null ? JSON.stringify(block.evidenceFingerprint) : null,
        block.createdAt,
        block.updatedAt,
      );
    },
    deleteWorkBlockById(blockId: string): void {
      rememberOwner("label", blockId);
      deleteWorkBlockStmt.run(blockId);
    },
    appendRevision(record: StoredRevisionRecord): void {
      appendRevisionStmt.run(
        record.revision,
        record.operation,
        record.deviceId,
        record.createdAt,
        record.undoneByRevision,
        record.actorKind ?? "ui",
        record.actorTokenId ?? null,
        record.actorTokenLabel ?? null,
        record.proposalId ?? null,
        record.approvedAt ?? null,
        JSON.stringify(beforeOwners.size ? { ...record.snapshot, beforeOwners: [...beforeOwners.values()] } : record.snapshot),
      );
      if (record.sourceSuggestionId) {
        db.prepare("UPDATE revision_log SET source_suggestion_id=?, source_provider=? WHERE revision=?")
          .run(record.sourceSuggestionId, record.sourceProvider ?? null, record.revision);
      }
      if (record.autopilotRunId) db.prepare("UPDATE revision_log SET autopilot_run_id=? WHERE revision=?").run(record.autopilotRunId, record.revision);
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

  const proposalBackend: ProposalBackend = {
    getProposalById(proposalId: string): StoredAgentProposalRecord | undefined {
      const row = getProposalStmt.get(proposalId) as RawProposalRow | undefined;
      return row !== undefined ? mapProposalRow(row) : undefined;
    },
    findProposalByIdempotencyKey(
      tokenId: string,
      idempotencyKey: string,
    ): StoredAgentProposalRecord | undefined {
      const row = findProposalByIdemStmt.get(tokenId, idempotencyKey) as RawProposalRow | undefined;
      return row !== undefined ? mapProposalRow(row) : undefined;
    },
    findActivePendingByCanonicalHash(
      canonicalCommandHash: string,
      nowIso: string,
    ): StoredAgentProposalRecord | undefined {
      const row = findActivePendingByHashStmt.get(canonicalCommandHash, nowIso) as
        | RawProposalRow
        | undefined;
      return row !== undefined ? mapProposalRow(row) : undefined;
    },
    countActivePending(nowIso: string, tokenId?: string): number {
      const row = (
        tokenId !== undefined
          ? countTokenActivePendingStmt.get(tokenId, nowIso)
          : countActivePendingStmt.get(nowIso)
      ) as { readonly cnt?: number } | undefined;
      return Number(row?.cnt ?? 0);
    },
    countProposals(opts): number {
      const nowIso = opts?.nowIso ?? now().toISOString();
      const status = opts?.status;
      const tokenId = opts?.tokenId;
      let row: { readonly cnt?: number } | undefined;
      if (status === undefined) {
        row = (
          tokenId !== undefined ? countTokenProposalsStmt.get(tokenId) : countAllProposalsStmt.get()
        ) as { readonly cnt?: number } | undefined;
      } else if (status === "pending") {
        row = (
          tokenId !== undefined
            ? countTokenActivePendingStmt.get(tokenId, nowIso)
            : countActivePendingStmt.get(nowIso)
        ) as { readonly cnt?: number } | undefined;
      } else if (status === "expired") {
        row = (
          tokenId !== undefined
            ? countTokenExpiredProposalsStmt.get(tokenId, nowIso)
            : countExpiredProposalsStmt.get(nowIso)
        ) as { readonly cnt?: number } | undefined;
      } else {
        row = (
          tokenId !== undefined
            ? countTokenByResolvedStatusStmt.get(tokenId, status)
            : countByResolvedStatusStmt.get(status)
        ) as { readonly cnt?: number } | undefined;
      }
      return Number(row?.cnt ?? 0);
    },
    listProposals(opts): StoredAgentProposalRecord[] {
      const limit = Math.max(0, Math.floor(opts?.limit ?? MCP_DEFAULT_PROPOSAL_LIST_LIMIT));
      const offset = Math.max(0, Math.floor(opts?.offset ?? 0));
      if (limit === 0) {
        return [];
      }
      const nowIso = opts?.nowIso ?? now().toISOString();
      const status = opts?.status;
      const tokenId = opts?.tokenId;
      let rows: RawProposalRow[];
      if (status === undefined) {
        rows = (
          tokenId !== undefined
            ? listTokenProposalsStmt.all(tokenId, limit, offset)
            : listAllProposalsStmt.all(limit, offset)
        ) as unknown as RawProposalRow[];
      } else if (status === "pending") {
        rows = (
          tokenId !== undefined
            ? listTokenPendingProposalsStmt.all(tokenId, nowIso, limit, offset)
            : listPendingProposalsStmt.all(nowIso, limit, offset)
        ) as unknown as RawProposalRow[];
      } else if (status === "expired") {
        rows = (
          tokenId !== undefined
            ? listTokenExpiredProposalsStmt.all(tokenId, nowIso, limit, offset)
            : listExpiredProposalsStmt.all(nowIso, limit, offset)
        ) as unknown as RawProposalRow[];
      } else {
        rows = (
          tokenId !== undefined
            ? listTokenByResolvedStatusStmt.all(tokenId, status, limit, offset)
            : listByResolvedStatusStmt.all(status, limit, offset)
        ) as unknown as RawProposalRow[];
      }
      return rows.map(mapProposalRow);
    },
    insertProposal(record: StoredAgentProposalRecord): void {
      insertProposalStmt.run(
        record.id,
        record.idempotencyKey,
        record.tokenId,
        record.tokenLabel,
        record.domain,
        record.operation,
        record.deviceId,
        record.baseRevision,
        record.previewHash,
        record.canonicalCommandHash,
        record.rationale,
        JSON.stringify(record.command),
        JSON.stringify(record.preview),
        record.status,
        record.createdAt,
        record.expiresAt,
        record.resolvedAt,
        record.resolvedBySessionIdHash,
        record.appliedRevision,
        record.rejectionReason,
      );
    },
    updateProposalResolution(proposalId, update): void {
      const result = updateProposalResolutionStmt.run(
        update.status,
        update.resolvedAt,
        update.resolvedBySessionIdHash,
        update.appliedRevision,
        update.rejectionReason,
        proposalId,
      );
      if (Number(result.changes) !== 1) {
        const current = getProposalStmt.get(proposalId) as RawProposalRow | undefined;
        if (current === undefined) {
          throw new StorageNotFoundError(`Agent proposal "${proposalId}" was not found.`);
        }
        throw new StorageProposalAlreadyResolvedError(current.status as AgentProposalStatusV1);
      }
    },
    expireOverdueProposals(nowIso: string): void {
      expireOverdueProposalsStmt.run(nowIso, nowIso);
    },
    pruneOldResolvedProposals(maxRetained: number): void {
      pruneOldResolvedProposalsStmt.run(Math.max(0, Math.floor(maxRetained)));
    },
  };

  function runTransaction<T>(fn: () => T): T {
    beforeOwners.clear();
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

  function insertRun(run: AiRunLedgerRecordV1) {
    db.prepare("INSERT INTO ai_runs (id, created_at, metadata_json) VALUES (?, ?, ?)")
      .run(run.id, run.createdAt, JSON.stringify(run));
    if (run.autopilotRunId) db.prepare("UPDATE ai_runs SET autopilot_run_id=?, trigger=? WHERE id=?").run(run.autopilotRunId, run.trigger ?? null, run.id);
  }
  return {
    schemaVersion,
    lastPreMigrationBackupPath,
    ...createAssignmentStorage(backend, runTransaction, {
      insertRun,
      read({ deviceId, date }) {
        return db.prepare(`SELECT suggestion_json FROM ai_suggestions WHERE device_id=? AND local_date=? AND kind IN ('rule', 'assignment') ORDER BY rowid`)
          .all(deviceId, date).map((row) => JSON.parse(String(row["suggestion_json"])) as unknown);
      },
      write(row) {
        db.prepare(`INSERT INTO ai_suggestions VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET status=excluded.status, suggestion_json=excluded.suggestion_json`)
          .run(row.id, row.deviceId, row.date, row.kind, row.targetFingerprint, row.status, JSON.stringify(row));
      },
    }, now),
    ...createCatalogStorage(backend, runTransaction, {
      insertRun,
      read({ deviceId, date }) {
        return db.prepare(`SELECT suggestion_json FROM ai_suggestions WHERE device_id=? AND local_date=? AND kind='catalog' ORDER BY rowid`)
          .all(deviceId, date).map((row) => JSON.parse(String(row["suggestion_json"])) as unknown);
      },
      write(row) {
        db.prepare(`INSERT INTO ai_suggestions VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET status=excluded.status, suggestion_json=excluded.suggestion_json`)
          .run(row.id, row.deviceId, row.date, row.kind, row.targetFingerprint, row.status, JSON.stringify(row));
      },
    }, now),
    ...createTitleStorage(backend, runTransaction, {
      insertRun,
      read({ deviceId, date }) {
        const rows = db.prepare(`SELECT s.suggestion_json, a.artifact_json FROM ai_suggestions s
          JOIN ai_artifacts a ON a.device_id=s.device_id AND a.kind='session-summary:' || s.id
            AND a.range_start=json_extract(s.suggestion_json, '$.start') AND a.range_end=json_extract(s.suggestion_json, '$.end')
            AND a.basis='edited' WHERE s.device_id=? AND s.local_date=? AND s.kind='session-title' ORDER BY s.rowid`).all(deviceId, date);
        return rows.map((r) => ({ ...JSON.parse(String(r["suggestion_json"])), ...JSON.parse(String(r["artifact_json"])) }));
      },
      write({ summary, ...row }) {
        db.prepare(`INSERT INTO ai_suggestions VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(id) DO UPDATE SET status=excluded.status, suggestion_json=excluded.suggestion_json`)
          .run(row.id, row.deviceId, row.date, row.kind, row.targetFingerprint, row.status, JSON.stringify(row));
        db.prepare(`INSERT INTO ai_artifacts VALUES (?, ?, ?, 'edited', ?, ?) ON CONFLICT DO NOTHING`)
          .run(row.deviceId, row.start, row.end, `session-summary:${row.id}`, JSON.stringify({ summary }));
      },
    }, now),
    ...createAiStorage({
      withdrawn: (id) => schemaVersion >= 9 && !!db.prepare("SELECT 1 FROM autopilot_withdrawals WHERE artifact_id=?").get(id),
      getNarrative({ deviceId, rangeStart, rangeEnd, basis }) {
        const row = db.prepare(`SELECT artifact_json FROM ai_artifacts WHERE device_id=? AND range_start=?
          AND range_end=? AND basis=? AND kind='range-review'`).get(deviceId, rangeStart, rangeEnd, basis);
        return row ? String(row["artifact_json"]) : undefined;
      },
      saveNarrative({ deviceId, rangeStart, rangeEnd, basis }, json) {
        db.prepare(`INSERT INTO ai_artifacts VALUES (?, ?, ?, ?, 'range-review', ?)
          ON CONFLICT DO UPDATE SET artifact_json=excluded.artifact_json`).run(deviceId, rangeStart, rangeEnd, basis, json);
      },
      getBrief({ deviceId, rangeStart, rangeEnd }) {
        const row = db.prepare(`SELECT artifact_json FROM ai_artifacts WHERE device_id=? AND range_start=?
          AND range_end=? AND basis='edited' AND kind='daily-brief'`).get(deviceId, rangeStart, rangeEnd);
        return row ? String(row["artifact_json"]) : undefined;
      },
      saveBrief({ deviceId, rangeStart, rangeEnd }, json) {
        db.prepare(`INSERT INTO ai_artifacts VALUES (?, ?, ?, 'edited', 'daily-brief', ?)
          ON CONFLICT DO UPDATE SET artifact_json=excluded.artifact_json`).run(deviceId, rangeStart, rangeEnd, json);
      },
      read() {
        const row = db.prepare("SELECT policy_json FROM ai_disclosure_policy WHERE singleton = 1").get();
        return row ? String(row["policy_json"]) : undefined;
      },
      save(policy) {
        db.prepare(`INSERT INTO ai_disclosure_policy VALUES (1, ?, ?)
          ON CONFLICT(singleton) DO UPDATE SET policy_revision=excluded.policy_revision,
            policy_json=excluded.policy_json`).run(policy.policyRevision, JSON.stringify(policy));
      },
      insert: insertRun,
      recent(limit) {
        const rows = db.prepare(`SELECT metadata_json, count(*) OVER () AS total
          FROM ai_runs ORDER BY created_at DESC, id DESC LIMIT ?`).all(limit);
        return { totalCount: Number(rows[0]?.["total"] ?? 0), rows: rows.map((row) => String(row["metadata_json"])) };
      },
      clear: () => Number(db.prepare("DELETE FROM ai_runs").run().changes),
    }, runTransaction, now),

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

      const workBlockRows =
        range !== undefined
          ? (listDeviceWorkBlocksInRangeStmt.all(
              deviceId,
              Date.parse(range.end),
              Date.parse(range.start),
            ) as unknown as RawWorkBlockRow[])
          : (listDeviceWorkBlocksStmt.all(deviceId) as unknown as RawWorkBlockRow[]);

      return {
        revision: backend.getCurrentRevision(),
        canUndo: backend.hasUndoableRevision(),
        entries: entryRows.map(mapEntryRow),
        hiddenSpans: hiddenRows.map(mapHiddenRow),
        fieldOverrides: overrideRows.map(mapFieldOverrideRow),
        workBlocks: workBlockRows.map(mapWorkBlockRow),
        projects: backend.listProjects(),
        categories: backend.listCategories(),
      };
    },

    listRevisions(limit = 50): RepositoryRevisionsState {
      const normalizedLimit = Math.max(0, Math.floor(limit));
      const rows =
        normalizedLimit === 0
          ? []
          : (listRevisionsStmt.all(normalizedLimit) as unknown as Omit<
              RawRevisionRow,
              "snapshot_json"
            >[]);
      const revisions: RevisionSummaryV1[] = rows.map(mapRevisionSummaryFields);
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
      settings: () => db.prepare("SELECT config FROM autopilot_settings WHERE singleton=1").get()?.["config"] as string | undefined,
      configure(json) { db.prepare("INSERT OR REPLACE INTO autopilot_settings VALUES(1,?)").run(json); },
      runs: (limit = -1) => db.prepare("SELECT metadata FROM autopilot_runs ORDER BY rowid DESC LIMIT ?").all(limit).map((r) => String(r["metadata"])),
      put(run) { db.prepare("INSERT INTO autopilot_runs VALUES(?,?) ON CONFLICT(id) DO UPDATE SET metadata=excluded.metadata").run(run.id, JSON.stringify(run)); },
      revision(id) { const row = db.prepare("SELECT * FROM revision_log WHERE revision=?").get(id) as RawRevisionRow | undefined;
        return row ? mapRevisionRow(row) : undefined; },
      clearUndo(id) { markUndoneStmt.run(null, id); },
      owner(kind, id) { const owner = db.prepare(`SELECT autopilot_run_id AS owner FROM ${ownerTables[kind]} WHERE id=?`).get(id)?.["owner"];
        return typeof owner === "string" ? owner : null; },
      stamp(kind, id, runId) { db.prepare(`UPDATE ${ownerTables[kind]} SET autopilot_run_id=? WHERE id=?`).run(runId, id); },
      withdraw(id, restore) {
        db.prepare(restore ? "DELETE FROM autopilot_withdrawals WHERE artifact_id=?" : "INSERT OR IGNORE INTO autopilot_withdrawals VALUES(?)").run(id);
      },
    }, now),
    ...createAgentProposalRepositoryMethods(backend, proposalBackend, runTransaction, now),
    close(): void {
      if (!closed) {
        closed = true;
        db.close();
      }
    },
  };
}
