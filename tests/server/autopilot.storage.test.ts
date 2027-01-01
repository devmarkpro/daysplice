import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, it } from "vitest";
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";
import { createInMemoryTimelineRepository, createSqliteTimelineRepository, DEFAULT_SQLITE_MIGRATIONS } from "../../src/server/storage/index.ts";
import { newRun } from "../../src/shared/autopilot.ts";
import { standardPreferences } from "../../src/domain/autopilot.ts";
import type { AutoChanges } from "../../src/server/storage/autopilotStorage.ts";

const harness = createServerTestHarness("daysplice-auto-");
afterEach(() => harness.cleanup());
const deviceId = "test-studio";
const time = "2026-03-10T08:00:00.000Z";
const hour = (n: number) => `2026-03-09T${String(n).padStart(2, "0")}:00:00.000Z`;
const stamp = { createdAt: time, updatedAt: time };

it.each([true, false])("composes a single revision, keeps later manual changes and undoes rollback (sqlite=%s)", async (sqlite) => {
  const dataDir = harness.createTempDir();
  const repo = sqlite ? await createSqliteTimelineRepository({ dataDir }) : createInMemoryTimelineRepository();
  try {
    const project = repo.createProject({ name: "Elm", color: "teal" }).project;
    if (!project) throw new Error("Missing project");
    const run = newRun(standardPreferences(deviceId, "codex", true), "manual", "2026-03-09", "a".repeat(64), time);
    const changes: AutoChanges = {
      blocks: Array.from({ length: 7 }, (_, i) => ({ ...stamp, deviceId, id: `blk-${i}`, label: "Design", note: "", hidden: false,
        start: hour(i), end: hour(i + 1), evidenceFingerprint: null, projectId: null, categoryId: null, projectMode: "inherit", categoryMode: "inherit" })),
      overrides: Array.from({ length: 4 }, (_, i) => ({ ...stamp, deviceId, id: `ovr-${i}`, start: hour(i), end: hour(i + 1),
        projectId: project.id, projectOverridden: true, categoryId: null, categoryOverridden: false, sourceAnchors: [] })),
      rules: [{ ...stamp, id: "rule-elm", name: "Elm", enabled: true, priority: 0, matchMode: "all", projectId: project.id,
        categoryId: null, conditions: [{ field: "app", operator: "equals", value: "Studio" }] }],
    };
    for (const [kind, rows] of [["label", changes.blocks], ["assignment", changes.overrides], ["rule", changes.rules]] as const) {
      for (const row of rows) run.items.push({ kind, id: row.id, fingerprint: run.fingerprint, reverted: false });
    }
    const bad = structuredClone(changes);
    const last = bad.overrides.at(-1);
    if (!last) throw new Error("Missing test assignment");
    bad.overrides[3] = { ...last, projectId: "missing" };
    expect(() => repo.applyAutopilot(run, bad, 1)).toThrow(/Assignment changed/);
    expect(repo.listDeviceState(deviceId)).toMatchObject({ workBlocks: [], fieldOverrides: [], revision: 1 });
    expect(repo.autopilotRuns()).toEqual([]);
    expect(repo.applyAutopilot(run, changes, 1).revision).toBe(2);
    expect(repo.listDeviceState(deviceId).workBlocks).toHaveLength(7);
    expect(repo.listRules().rules).toHaveLength(1);
    repo.undoLatest();
    expect(repo.listDeviceState(deviceId)).toMatchObject({ workBlocks: [], fieldOverrides: [], revision: 3 });
    expect(repo.listRules().rules).toEqual([]);
    const second = { ...run, id: crypto.randomUUID() };
    repo.applyAutopilot(second, changes, 3);
    repo.updateWorkBlock("blk-2", { label: "Manual", note: "Keep my notes" });
    expect(repo.rollbackAutopilot(second.id, ["blk-1"], 5, false).run.status).toBe("applied");
    expect(repo.listDeviceState(deviceId).workBlocks).toHaveLength(6);
    expect(repo.rollbackAutopilot(second.id, undefined, 6, true).retained).toBe(1);
    expect(repo.rollbackAutopilot(second.id, undefined, 6, false).run.status).toBe("undone");
    expect(repo.listDeviceState(deviceId).workBlocks).toMatchObject([{ label: "Manual", note: "Keep my notes" }]);
    repo.undoLatest();
    expect(repo.listDeviceState(deviceId).workBlocks).toHaveLength(6);
    expect(repo.listDeviceState(deviceId).fieldOverrides).toHaveLength(4);
    expect(repo.listRules().rules).toHaveLength(1);
    expect(repo.rollbackAutopilot(second.id, undefined, 8, true).retained).toBe(1);
    repo.undoLatest(); // undo the single-item rollback
    repo.undoLatest(); // undo the handwritten label
    expect(repo.rollbackAutopilot(second.id, undefined, 10, true).retained).toBe(0);
    repo.setSpanFieldOverride({ deviceId, start: hour(0), end: hour(1), project: { mode: "manual", value: null } });
    repo.replaceRules({ rules: changes.rules.map((r) => ({ ...r, name: "Edited rule" })) });
    expect(repo.rollbackAutopilot(second.id, undefined, 12, true).retained).toBe(2);
    repo.undoLatest();
    repo.undoLatest();
    expect(repo.rollbackAutopilot(second.id, undefined, 14, true).retained).toBe(0);
  } finally { repo.close(); }
});

it("preserves revision history and backs up v8 before migration", async () => {
  const dataDir = harness.createTempDir();
  const old = await createSqliteTimelineRepository({ dataDir, migrations: DEFAULT_SQLITE_MIGRATIONS.filter((m) => m.version < 9) });
  old.createProject({ name: "Elm", color: "teal" });
  old.close();
  const current = await createSqliteTimelineRepository({ dataDir });
  try {
    if (!current.lastPreMigrationBackupPath) throw new Error("Backup missing");
    const before = new DatabaseSync(current.lastPreMigrationBackupPath, { readOnly: true });
    try {
      expect(before.prepare("PRAGMA integrity_check").get()?.["integrity_check"]).toBe("ok");
      expect(before.prepare("SELECT max(version) AS v FROM schema_migrations").get()?.["v"]).toBe(8);
    } finally { before.close(); }
    expect(current.listRevisions().revisions[0]?.operation).toBe("create-project");
    expect(current.getAutopilot().state).toBe("off");
    expect(current.undoLatest().revision).toBe(2);
  } finally { current.close(); }
});
