import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import fixture from "../../fixtures/contracts/ai-runs.v1.json";
import preview from "../../fixtures/contracts/ai-packet-preview.v1.json";
import { parseAiPacketPreviewResponseV1, parseAiRunsListResponseV1 } from "../../src/contracts/index.ts";
import { createInMemoryTimelineRepository, createSqliteTimelineRepository, DEFAULT_SQLITE_MIGRATIONS } from "../../src/server/storage/index.ts";
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-disclosure-");
afterEach(() => harness.cleanup());

describe("AI storage", () => {
  it.each(["memory", "sqlite"])("keeps policy and metadata separate from edit history in %s", async (kind) => {
    const dataDir = harness.createTempDir();
    let repo = kind === "memory" ? createInMemoryTimelineRepository() : await createSqliteTimelineRepository({ dataDir });
    try {
      const before = repo.getAiPolicy();
      const receipt = parseAiPacketPreviewResponseV1(preview);
      repo.rememberAiPreview(receipt, true);
      expect(repo.getAiPolicy().rememberedApprovals).toHaveLength(1);
      const update = { expectedRevision: before.policyRevision, fields: { ...before.fields, windowTitles: true },
        exclusions: [], privateBrowsingMode: before.privateBrowsingMode };
      const changed = repo.putAiPolicy(update);
      expect(changed.revokedApprovalsCount).toBe(1);
      expect(() => repo.putAiPolicy(update)).toThrow(/changed/);
      expect(() => repo.rememberAiPreview(receipt, true)).toThrow(/changed/);
      const [row] = parseAiRunsListResponseV1(fixture).runs;
      if (!row) throw new Error("Missing run fixture");
      const unsafe = { ...row, stderr: "raw" };
      expect(() => repo.recordAiRun(unsafe)).toThrow();
      repo.recordAiRun(row);
      if (kind === "sqlite") {
        repo.close();
        repo = await createSqliteTimelineRepository({ dataDir });
      }
      expect(repo.getAiPolicy()).toEqual(changed.policy);
      expect(repo.listAiRuns()).toEqual(fixture);
      expect(repo.clearAiRuns()).toBe(1);
      expect(repo.listAiRuns().totalCount).toBe(0);
      expect(repo.getState()).toEqual({ currentRevision: 0, canUndo: false });
    } finally { repo.close(); }
  });

  it("backs up existing v5 edits before migrating", async () => {
    const dataDir = harness.createTempDir();
    const old = await createSqliteTimelineRepository({ dataDir, migrations: DEFAULT_SQLITE_MIGRATIONS.filter((m) => m.version <= 5) });
    old.createProject({ name: "Project Elm", color: "teal" });
    old.close();
    const repo = await createSqliteTimelineRepository({ dataDir });
    try {
      expect(repo.schemaVersion).toBeGreaterThanOrEqual(6);
      if (!repo.lastPreMigrationBackupPath) throw new Error("No backup");
      const backup = new DatabaseSync(repo.lastPreMigrationBackupPath, { readOnly: true });
      try {
        expect(backup.prepare("PRAGMA integrity_check").get()?.["integrity_check"]).toBe("ok");
        expect(backup.prepare("SELECT MAX(version) AS v FROM schema_migrations").get()?.["v"]).toBe(5);
        expect(backup.prepare("SELECT name FROM projects").get()?.["name"]).toBe("Project Elm");
      } finally { backup.close(); }
      expect(repo.listOrganization().projects[0]?.name).toBe("Project Elm");
      expect(repo.getAiPolicy().fields.windowTitles).toBe(false);
    } finally { repo.close(); }
  });
});
