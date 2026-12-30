import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_SQLITE_MIGRATIONS } from "../../src/server/storage/index.ts";

/**
 * Seeds a real schema-v1 SQLite database (prior to migration 002_projects_categories_overrides)
 * with one legacy entry and revision snapshot so v1->v2 upgrade and pre-v2 undo can be verified.
 */
export function seedLegacyV1Database(dataDir: string): void {
  const v1Migration = DEFAULT_SQLITE_MIGRATIONS.find((migration) => migration.version === 1);
  if (v1Migration === undefined) {
    throw new Error("Expected v1 SQLite migration in DEFAULT_SQLITE_MIGRATIONS.");
  }

  const dbPath = path.join(dataDir, "daysplice.sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(v1Migration.sql);
    db.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)").run(
      1,
      v1Migration.name,
      "2026-03-09T12:00:00.000Z",
    );
    db.prepare("UPDATE meta SET value = '1' WHERE key = 'current_revision'").run();
    db.prepare(
      `INSERT INTO entries (
        id, device_id, kind, label, note, start_iso, end_iso, start_ms, end_ms,
        hidden_span_id, source_anchors_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      "entry-v1-legacy",
      "workstation-alpha",
      "manual",
      "Legacy v1 entry",
      "Kept across migration",
      "2026-03-09T13:00:00.000Z",
      "2026-03-09T13:30:00.000Z",
      Date.parse("2026-03-09T13:00:00.000Z"),
      Date.parse("2026-03-09T13:30:00.000Z"),
      null,
      "[]",
      "2026-03-09T14:00:00.000Z",
      "2026-03-09T14:00:00.000Z",
    );
    db.prepare(
      "INSERT INTO revision_log (revision, operation, device_id, created_at, undone_by_revision, snapshot_json) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(
      1,
      "create-entry",
      "workstation-alpha",
      "2026-03-09T14:00:00.000Z",
      null,
      JSON.stringify({
        beforeEntries: [],
        afterEntries: [
          {
            id: "entry-v1-legacy",
            deviceId: "workstation-alpha",
            kind: "manual",
            label: "Legacy v1 entry",
            note: "Kept across migration",
            start: "2026-03-09T13:00:00.000Z",
            end: "2026-03-09T13:30:00.000Z",
            hiddenSpanId: null,
            sourceAnchors: [],
            createdAt: "2026-03-09T14:00:00.000Z",
            updatedAt: "2026-03-09T14:00:00.000Z",
          },
        ],
        beforeHiddenSpans: [],
        afterHiddenSpans: [],
      }),
    );
  } finally {
    db.close();
  }
}
