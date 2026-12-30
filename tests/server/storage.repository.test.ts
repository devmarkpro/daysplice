import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createInMemoryTimelineRepository,
  createSqliteTimelineRepository,
  DEFAULT_SQLITE_MIGRATIONS,
  restoreSqliteBackup,
  StorageConflictError,
  StorageNotFoundError,
  StorageNothingToUndoError,
  StorageRevisionConflictError,
  type SqliteMigration,
  type TimelineStorageRepository,
} from "../../src/server/storage/index.ts";

const tempDirs: string[] = [];
const openRepos: TimelineStorageRepository[] = [];

function createTempDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-storage-test-"));
  tempDirs.push(dir);
  return dir;
}

function trackRepo<T extends TimelineStorageRepository>(repo: T): T {
  openRepos.push(repo);
  return repo;
}

afterEach(() => {
  vi.restoreAllMocks();
  while (openRepos.length > 0) {
    const repo = openRepos.pop();
    if (repo) {
      repo.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

interface AdapterFactory {
  readonly name: string;
  readonly create: () => Promise<TimelineStorageRepository>;
}

const ADAPTER_FACTORIES: readonly AdapterFactory[] = [
  {
    name: "in-memory adapter",
    create: async () =>
      trackRepo(
        createInMemoryTimelineRepository({
          now: () => new Date("2026-03-09T15:00:00.000Z"),
        }),
      ),
  },
  {
    name: "SQLite (node:sqlite) adapter",
    create: async () =>
      trackRepo(
        await createSqliteTimelineRepository({
          dataDir: createTempDataDir(),
          now: () => new Date("2026-03-09T15:00:00.000Z"),
        }),
      ),
  },
];

describe.each(ADAPTER_FACTORIES)("TimelineStorageRepository contract parity ($name)", ({ create }) => {
  it("supports create, update, delete, hide, conflict resolution, revisions, and multi-step LIFO undo with stable IDs", async () => {
    const repo = await create();
    expect(repo.getState()).toEqual({ currentRevision: 0, canUndo: false });
    expect(() => repo.undoLatest()).toThrow(StorageNothingToUndoError);

    // 1. Create entry with stable ID
    const created = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Design sync",
      note: "Offline whiteboard",
      start: "2026-03-09T13:15:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
      expectedRevision: 0,
    });
    expect(created.revision).toBe(1);
    expect(created.canUndo).toBe(true);
    expect(created.entry?.id).toMatch(/^entry-/);
    const stableId = created.entry?.id ?? "";

    // Stale expectedRevision fails cleanly without mutating state
    expect(() =>
      repo.updateEntry(stableId, {
        label: "Stale update",
        expectedRevision: 0,
      }),
    ).toThrow(StorageRevisionConflictError);
    expect(repo.getState().currentRevision).toBe(1);

    // 2. Update preserves stable ID
    const updated = repo.updateEntry(stableId, {
      label: "Architecture sync",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T14:00:00.000Z",
      expectedRevision: 1,
    });
    expect(updated.revision).toBe(2);
    expect(updated.entry?.id).toBe(stableId);
    expect(updated.entry?.label).toBe("Architecture sync");

    // 3. Overlapping create rejected by default with structured conflict summary
    let conflictError: unknown;
    try {
      repo.createEntry({
        deviceId: "workstation-alpha",
        label: "Competing call",
        start: "2026-03-09T13:15:00.000Z",
        end: "2026-03-09T13:30:00.000Z",
      });
    } catch (error) {
      conflictError = error;
    }
    expect(conflictError).toBeInstanceOf(StorageConflictError);
    expect((conflictError as StorageConflictError).conflicts).toEqual([
      {
        entryId: stableId,
        label: "Architecture sync",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T14:00:00.000Z",
      },
    ]);
    expect(repo.getState().currentRevision).toBe(2);

    // 4. Explicit trim-existing splits the existing hour around 13:15-13:30 atomically in one revision
    const trimmedCreate = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Competing call",
      start: "2026-03-09T13:15:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
      conflictResolution: "trim-existing",
    });
    expect(trimmedCreate.revision).toBe(3);
    const splitState = repo.listDeviceState("workstation-alpha");
    expect(splitState.entries.map((entry) => [entry.label, entry.start, entry.end])).toEqual([
      ["Architecture sync", "2026-03-09T13:00:00.000Z", "2026-03-09T13:15:00.000Z"],
      ["Competing call", "2026-03-09T13:15:00.000Z", "2026-03-09T13:30:00.000Z"],
      ["Architecture sync", "2026-03-09T13:30:00.000Z", "2026-03-09T14:00:00.000Z"],
    ]);

    // 5. Undo reverses the entire trim/split atomically back to the single 13:00-14:00 entry
    const undoneTrim = repo.undoLatest();
    expect(undoneTrim.revision).toBe(4);
    expect(undoneTrim.operation).toBe("undo");
    const restoredSingle = repo.listDeviceState("workstation-alpha");
    expect(restoredSingle.entries).toHaveLength(1);
    expect(restoredSingle.entries[0]?.id).toBe(stableId);
    expect(restoredSingle.entries[0]?.start).toBe("2026-03-09T13:00:00.000Z");
    expect(restoredSingle.entries[0]?.end).toBe("2026-03-09T14:00:00.000Z");

    // 6. Explicit replace-existing deletes colliding entry atomically
    const replaced = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "All-hands",
      start: "2026-03-09T13:10:00.000Z",
      end: "2026-03-09T13:50:00.000Z",
      conflictResolution: "replace-existing",
    });
    expect(replaced.revision).toBe(5);
    const afterReplace = repo.listDeviceState("workstation-alpha");
    expect(afterReplace.entries).toHaveLength(1);
    expect(afterReplace.entries[0]?.label).toBe("All-hands");

    // 7. Delete and undo
    const deleted = repo.deleteEntry(afterReplace.entries[0]?.id ?? "");
    expect(deleted.revision).toBe(6);
    expect(repo.listDeviceState("workstation-alpha").entries).toHaveLength(0);

    repo.undoLatest(); // restores All-hands
    expect(repo.listDeviceState("workstation-alpha").entries).toHaveLength(1);
    expect(repo.listDeviceState("workstation-alpha").entries[0]?.label).toBe("All-hands");
  });

  it("scopes entries and hidden spans to the selected device and atomically restores moved corrections", async () => {
    const repo = await create();

    const anchor = {
      bucketId: "aw-watcher-window_workstation-alpha",
      eventId: "aw-watcher-window_workstation-alpha:1003",
      originalStart: "2026-03-09T13:00:00.000Z",
      originalEnd: "2026-03-09T13:30:00.000Z",
    };

    const moved = repo.correctCapturedSpan({
      deviceId: "workstation-alpha",
      label: "Code Studio (moved)",
      anchorStart: "2026-03-09T13:00:00.000Z",
      anchorEnd: "2026-03-09T13:30:00.000Z",
      start: "2026-03-09T14:00:00.000Z",
      end: "2026-03-09T14:30:00.000Z",
      reason: "moved",
      sourceAnchors: [anchor],
    });
    expect(moved.entry?.kind).toBe("correction");
    expect(moved.entry?.hiddenSpanId).toBe(moved.hiddenSpan?.id);
    expect(moved.hiddenSpan?.linkedEntryId).toBe(moved.entry?.id);
    expect(moved.hiddenSpan?.reason).toBe("moved");

    // Another device is completely unaffected and cannot restore alpha's hidden span
    expect(repo.listDeviceState("laptop-bravo").entries).toHaveLength(0);
    expect(repo.listDeviceState("laptop-bravo").hiddenSpans).toHaveLength(0);
    expect(() =>
      repo.restoreSpan({
        deviceId: "laptop-bravo",
        hiddenSpanId: moved.hiddenSpan?.id ?? "",
      }),
    ).toThrow(StorageNotFoundError);

    // Restoring by hiddenSpanId atomically removes BOTH the hidden span and the moved correction
    const restored = repo.restoreSpan({
      deviceId: "workstation-alpha",
      hiddenSpanId: moved.hiddenSpan?.id ?? "",
    });
    expect(restored.affectedEntryIds).toEqual([moved.entry?.id]);
    expect(restored.affectedHiddenSpanIds).toEqual([moved.hiddenSpan?.id]);
    expect(repo.listDeviceState("workstation-alpha").entries).toHaveLength(0);
    expect(repo.listDeviceState("workstation-alpha").hiddenSpans).toHaveLength(0);

    // Undo brings BOTH back atomically
    repo.undoLatest();
    const afterUndo = repo.listDeviceState("workstation-alpha");
    expect(afterUndo.entries).toHaveLength(1);
    expect(afterUndo.hiddenSpans).toHaveLength(1);
    expect(afterUndo.entries[0]?.id).toBe(moved.entry?.id);
    expect(afterUndo.hiddenSpans[0]?.id).toBe(moved.hiddenSpan?.id);

    // Restoring by entryId also atomically removes both
    repo.restoreSpan({
      deviceId: "workstation-alpha",
      entryId: moved.entry?.id ?? "",
    });
    expect(repo.listDeviceState("workstation-alpha").entries).toHaveLength(0);
    expect(repo.listDeviceState("workstation-alpha").hiddenSpans).toHaveLength(0);
  });

  it("enforces restoreSpan link integrity, listRevisions(0), deterministic tie-breaking, and undo of unlinked corrections", async () => {
    const repo = await create();

    // Create two distinct linked corrections plus a plain manual entry
    const corr1 = repo.correctCapturedSpan({
      deviceId: "workstation-alpha",
      label: "First move",
      anchorStart: "2026-03-09T13:00:00.000Z",
      anchorEnd: "2026-03-09T13:15:00.000Z",
      start: "2026-03-09T14:00:00.000Z",
      end: "2026-03-09T14:15:00.000Z",
      reason: "moved",
    });
    const corr2 = repo.correctCapturedSpan({
      deviceId: "workstation-alpha",
      label: "Second move",
      anchorStart: "2026-03-09T13:00:00.000Z",
      anchorEnd: "2026-03-09T13:30:00.000Z",
      start: "2026-03-09T14:30:00.000Z",
      end: "2026-03-09T15:00:00.000Z",
      reason: "moved",
    });
    const plainManual = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Plain meeting",
      start: "2026-03-09T16:00:00.000Z",
      end: "2026-03-09T16:30:00.000Z",
    });

    // listRevisions(0) returns empty list identically in both adapters
    expect(repo.listRevisions(0).revisions).toEqual([]);

    // Same-start hidden spans sort deterministically by end ASC
    const hiddenOrder = repo.listDeviceState("workstation-alpha").hiddenSpans;
    expect(hiddenOrder.map((h) => h.end)).toEqual([
      "2026-03-09T13:15:00.000Z",
      "2026-03-09T13:30:00.000Z",
    ]);

    // Mismatched hiddenSpanId + entryId from two different corrections is rejected
    expect(() =>
      repo.restoreSpan({
        deviceId: "workstation-alpha",
        hiddenSpanId: corr1.hiddenSpan?.id ?? "",
        entryId: corr2.entry?.id ?? "",
      }),
    ).toThrow(RangeError);

    // Non-existent second ID alongside valid first ID throws StorageNotFoundError without partial delete
    expect(() =>
      repo.restoreSpan({
        deviceId: "workstation-alpha",
        hiddenSpanId: corr1.hiddenSpan?.id ?? "",
        entryId: "entry-does-not-exist",
      }),
    ).toThrow(StorageNotFoundError);

    // Plain manual entry cannot be deleted via restoreSpan
    expect(() =>
      repo.restoreSpan({
        deviceId: "workstation-alpha",
        entryId: plainManual.entry?.id ?? "",
      }),
    ).toThrow(RangeError);

    // Deleting a correction entry unlinks its hidden span; undoing restores the link so restoreSpan removes both
    repo.deleteEntry(corr1.entry?.id ?? "");
    const unlinkedHidden = repo
      .listDeviceState("workstation-alpha")
      .hiddenSpans.find((h) => h.id === corr1.hiddenSpan?.id);
    expect(unlinkedHidden?.linkedEntryId).toBeNull();

    repo.undoLatest();
    const relinkedHidden = repo
      .listDeviceState("workstation-alpha")
      .hiddenSpans.find((h) => h.id === corr1.hiddenSpan?.id);
    expect(relinkedHidden?.linkedEntryId).toBe(corr1.entry?.id);

    const restoredPair = repo.restoreSpan({
      deviceId: "workstation-alpha",
      hiddenSpanId: corr1.hiddenSpan?.id ?? "",
    });
    expect(restoredPair.affectedEntryIds).toEqual([corr1.entry?.id]);
    expect(restoredPair.affectedHiddenSpanIds).toEqual([corr1.hiddenSpan?.id]);
  });

  it("supports atomic splitEntry and mergeEntries with single-step LIFO undo and compatibility checks (#9)", async () => {
    const repo = await create();
    const initial = repo.createEntry({
      deviceId: "workstation-alpha",
      label: "Design workshop",
      note: "Part A notes",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T14:00:00.000Z",
    });
    const initialId = initial.entry?.id ?? "";

    // Split outside bounds throws RangeError without mutating state
    expect(() =>
      repo.splitEntry(initialId, {
        splitAt: "2026-03-09T14:00:00.000Z",
      }),
    ).toThrow(RangeError);
    expect(repo.listDeviceState("workstation-alpha").entries).toHaveLength(1);

    // Atomic split into 13:00-13:20 and 13:20-14:00 with different second label
    const split = repo.splitEntry(initialId, {
      splitAt: "2026-03-09T13:20:00.000Z",
      secondLabel: "Architecture follow-up",
      secondNote: "",
    });
    expect(split.operation).toBe("split-entry");
    const splitEntries = repo.listDeviceState("workstation-alpha").entries;
    expect(splitEntries).toHaveLength(2);
    const secondId = split.entry?.id ?? "";

    // Merging incompatible labels throws RangeError without mutating state
    expect(() =>
      repo.mergeEntries({
        deviceId: "workstation-alpha",
        firstEntryId: initialId,
        secondEntryId: secondId,
      }),
    ).toThrow(/Labels do not match/i);

    // Align label, then merge atomically in one revision
    repo.updateEntry(secondId, { label: "Design workshop" });
    const merged = repo.mergeEntries({
      deviceId: "workstation-alpha",
      firstEntryId: initialId,
      secondEntryId: secondId,
    });
    expect(merged.operation).toBe("merge-entries");
    expect(merged.entry?.id).toBe(initialId);
    expect(merged.entry?.start).toBe("2026-03-09T13:00:00.000Z");
    expect(merged.entry?.end).toBe("2026-03-09T14:00:00.000Z");
    expect(merged.entry?.note).toBe("Part A notes");
    expect(repo.listDeviceState("workstation-alpha").entries).toHaveLength(1);

    // Single undo restores BOTH entries before merge with their original IDs
    repo.undoLatest();
    expect(repo.listDeviceState("workstation-alpha").entries.map((e) => e.id)).toEqual([
      initialId,
      secondId,
    ]);

    // Undo label update + undo split restores the original single unsplit 13:00-14:00 entry
    repo.undoLatest();
    repo.undoLatest();
    const backToSingle = repo.listDeviceState("workstation-alpha").entries;
    expect(backToSingle).toHaveLength(1);
    expect(backToSingle[0]?.id).toBe(initialId);
    expect(backToSingle[0]?.end).toBe("2026-03-09T14:00:00.000Z");

    // Linked captured-span corrections cannot be split (preserves atomic restore link integrity)
    const linkedCorr = repo.correctCapturedSpan({
      deviceId: "workstation-alpha",
      label: "Moved block",
      anchorStart: "2026-03-09T15:00:00.000Z",
      anchorEnd: "2026-03-09T16:00:00.000Z",
      start: "2026-03-09T16:00:00.000Z",
      end: "2026-03-09T17:00:00.000Z",
      reason: "moved",
    });
    expect(() =>
      repo.splitEntry(linkedCorr.entry?.id ?? "", {
        splitAt: "2026-03-09T16:30:00.000Z",
      }),
    ).toThrow(RangeError);
  });
});

describe("SQLite persistence, owner-only permissions, backups, and migration recovery (#8)", () => {
  it("persists entries, hidden spans, revisions, and undo across close/reopen with owner-only POSIX file permissions", async () => {
    const dataDir = createTempDataDir();
    const dbPath = path.join(dataDir, "daysplice.sqlite");

    const repo1 = trackRepo(
      await createSqliteTimelineRepository({
        dataDir,
        now: () => new Date("2026-03-09T15:00:00.000Z"),
      }),
    );
    const baseVersion = DEFAULT_SQLITE_MIGRATIONS.length;
    expect(repo1.schemaVersion).toBe(baseVersion);
    expect(repo1.lastPreMigrationBackupPath).toBeNull();

    const created = repo1.createEntry({
      deviceId: "workstation-alpha",
      label: "Sprint planning",
      note: "Private note stays local",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T13:45:00.000Z",
    });
    const hidden = repo1.hideSpan({
      deviceId: "workstation-alpha",
      start: "2026-03-09T15:00:00.000Z",
      end: "2026-03-09T15:15:00.000Z",
    });

    if (process.platform !== "win32") {
      expect(fs.statSync(dataDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(dbPath).mode & 0o777).toBe(0o600);
      if (fs.existsSync(`${dbPath}-wal`)) {
        expect(fs.statSync(`${dbPath}-wal`).mode & 0o777).toBe(0o600);
      }
    }

    // close() is idempotent so repeated close during teardown never throws
    repo1.close();
    repo1.close();

    // Reopen (simulates full process restart)
    const repo2 = trackRepo(await createSqliteTimelineRepository({ dataDir }));
    expect(repo2.getState()).toEqual({ currentRevision: 2, canUndo: true });
    const state = repo2.listDeviceState("workstation-alpha");
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]?.id).toBe(created.entry?.id);
    expect(state.hiddenSpans).toHaveLength(1);
    expect(state.hiddenSpans[0]?.id).toBe(hidden.hiddenSpan?.id);

    // Undo after restart still works cleanly
    const undone = repo2.undoLatest();
    expect(undone.revision).toBe(3);
    expect(repo2.listDeviceState("workstation-alpha").hiddenSpans).toHaveLength(0);
    expect(repo2.listDeviceState("workstation-alpha").entries).toHaveLength(1);
  });

  it("writes a verified owner-only pre-migration backup before migrating and recovers cleanly from a failed migration", async () => {
    const dataDir = createTempDataDir();
    const dbPath = path.join(dataDir, "daysplice.sqlite");

    // 1. Seed v1 database
    const repoV1 = trackRepo(
      await createSqliteTimelineRepository({
        dataDir,
        now: () => new Date("2026-03-09T15:00:00.000Z"),
      }),
    );
    const seed = repoV1.createEntry({
      deviceId: "workstation-alpha",
      label: "Before migration",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
    });
    repoV1.close();

    // 2. Attempt a multi-step migration where next version succeeds and following version fails
    const baseVersion = DEFAULT_SQLITE_MIGRATIONS.length;
    const nextVersion = baseVersion + 1;
    const failingVersion = baseVersion + 2;
    const brokenMigrations: readonly SqliteMigration[] = [
      ...DEFAULT_SQLITE_MIGRATIONS,
      {
        version: nextVersion,
        name: "003_add_temp_table",
        sql: "CREATE TABLE migration_probe (id TEXT PRIMARY KEY);",
      },
      {
        version: failingVersion,
        name: "004_broken_statement",
        sql: "ALTER TABLE non_existent_table ADD COLUMN broken TEXT;",
      },
    ];

    let migrationError: unknown;
    try {
      await createSqliteTimelineRepository({
        dataDir,
        migrations: brokenMigrations,
        now: () => new Date("2026-03-09T16:00:00.000Z"),
      });
    } catch (error) {
      migrationError = error;
    }

    expect(migrationError).toBeInstanceOf(Error);
    expect((migrationError as Error).message).toMatch(
      new RegExp(`migration v${String(failingVersion)}.*failed`, "i"),
    );
    expect((migrationError as Error).message).toMatch(/Pre-migration backup preserved/i);

    const backupsDir = path.join(dataDir, "backups");
    const backupFiles = fs.readdirSync(backupsDir).filter((file) => file.endsWith(".sqlite"));
    expect(backupFiles).toHaveLength(1);
    const backupPath = path.join(backupsDir, backupFiles[0] ?? "");

    if (process.platform !== "win32") {
      expect(fs.statSync(backupsDir).mode & 0o777).toBe(0o700);
      expect(fs.statSync(backupPath).mode & 0o777).toBe(0o600);
    }

    // 3. Recover original database from the verified pre-migration backup
    restoreSqliteBackup(backupPath, dbPath);
    if (process.platform !== "win32") {
      expect(fs.statSync(dbPath).mode & 0o777).toBe(0o600);
    }

    const recovered = trackRepo(await createSqliteTimelineRepository({ dataDir }));
    expect(recovered.schemaVersion).toBe(baseVersion);
    const recoveredEntries = recovered.listDeviceState("workstation-alpha").entries;
    expect(recoveredEntries).toHaveLength(1);
    expect(recoveredEntries[0]?.id).toBe(seed.entry?.id);
    expect(recoveredEntries[0]?.label).toBe("Before migration");
    recovered.close();

    // 4. Now apply a valid next migration -> creates a fresh backup and advances schemaVersion
    const validNextMigrations: readonly SqliteMigration[] = [
      ...DEFAULT_SQLITE_MIGRATIONS,
      {
        version: nextVersion,
        name: "003_add_notes_index",
        sql: "CREATE INDEX IF NOT EXISTS idx_entries_updated_at ON entries (updated_at);",
      },
    ];
    const upgraded = trackRepo(
      await createSqliteTimelineRepository({
        dataDir,
        migrations: validNextMigrations,
        now: () => new Date("2026-03-09T17:00:00.000Z"),
      }),
    );
    expect(upgraded.schemaVersion).toBe(nextVersion);
    expect(upgraded.lastPreMigrationBackupPath).not.toBeNull();
    expect(upgraded.listDeviceState("workstation-alpha").entries[0]?.id).toBe(seed.entry?.id);
    const secondBackupPath = upgraded.lastPreMigrationBackupPath ?? "";
    upgraded.close();

    // 5. If renameSync fails during restoreSqliteBackup, stashed WAL/SHM sidecars are restored intact
    const walPath = `${dbPath}-wal`;
    fs.writeFileSync(walPath, "synthetic-wal-sentinel", { encoding: "utf8", mode: 0o600 });
    const realRename = fs.renameSync.bind(fs);
    vi.spyOn(fs, "renameSync").mockImplementation((oldPath, newPath) => {
      if (String(newPath) === dbPath) {
        throw new Error("Simulated EBUSY lock during DB rename");
      }
      realRename(oldPath, newPath);
    });

    expect(() => restoreSqliteBackup(secondBackupPath, dbPath)).toThrow(/Simulated EBUSY/);
    expect(fs.existsSync(walPath)).toBe(true);
    expect(fs.readFileSync(walPath, "utf8")).toBe("synthetic-wal-sentinel");
    fs.rmSync(walPath, { force: true });
  });
});
