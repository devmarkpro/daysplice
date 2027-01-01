import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  MCP_MAX_PENDING_PROPOSALS,
  createAgentProposalRequestV1Schema,
  MCP_MAX_PENDING_PROPOSALS_PER_TOKEN,
  MCP_MAX_PREVIEW_CONFLICTS,
} from "../../src/contracts/index.ts";
import {
  createInMemoryTimelineRepository,
  createSqliteTimelineRepository,
  DEFAULT_SQLITE_MIGRATIONS,
  StorageConflictError,
  StorageDuplicateProposalError,
  StorageNotFoundError,
  StorageProposalAlreadyResolvedError,
  StorageProposalExpiredError,
  StorageProposalQueueFullError,
  StorageProposalTooLargeError,
  StorageRevisionConflictError,
  type TimelineStorageRepository,
} from "../../src/server/storage/index.ts";

const tempDirs: string[] = [];
const openRepos: TimelineStorageRepository[] = [];

it.each([false, true])("binds every Work Block operation to a reviewed revision with single-step Undo (sqlite=%s)", async (sqlite) => {
  const repo = sqlite ? await createSqliteTimelineRepository({ dataDir: createTempDir() }) : createInMemoryTimelineRepository();
  openRepos.push(repo);
  const deviceId = "test-device";
  const state = () => repo.listDeviceState(deviceId);
  function propose(input: unknown) {
    return repo.createAgentProposal({ tokenId: "local", tokenLabel: "Local", request: createAgentProposalRequestV1Schema.parse(input) });
  }
  function approve(input: unknown) {
    const before = state();
    const p = propose(input);
    expect(p.status).toBe("pending");
    expect(state()).toEqual(before);
    expect(p.preview.affectedRange?.durationMs).toBeGreaterThan(0);
    const approval = { expectedRevision: p.baseRevision, previewHash: p.previewHash, uiSessionId: "ui-session" };
    expect(() => repo.approveAgentProposal(p.id, { ...approval, previewHash: "0".repeat(64) })).toThrow();
    repo.approveAgentProposal(p.id, approval);
    expect(repo.listRevisions().revisions[0]).toMatchObject({ actorKind: "mcp-approved", proposalId: p.id, revision: p.baseRevision + 1 });
    return p.preview;
  }
  const create = { operation: "create-work-block", payload: { deviceId, start: "2026-03-09T08:00:00Z", end: "2026-03-09T09:00:00Z", label: "Sketch" } };
  expect(approve(create).changes.some((change) => change.field === "note")).toBe(false);
  expect(() => propose(create)).toThrow(StorageConflictError);
  const blockId = state().workBlocks[0]?.id;
  approve({ operation: "update-work-block", blockId, payload: { label: "Design notes", note: "First private note" } });
  expect(state().workBlocks[0]?.label).toBe("Design notes");
  approve({ operation: "split-work-block", blockId, payload: { splitAt: "2026-03-09T08:30:00Z", secondNote: "Second private note" } });
  const split = state().workBlocks;
  expect(split).toHaveLength(2);
  const merge = approve({ operation: "merge-work-blocks", payload: { deviceId, firstBlockId: split[0]?.id, secondBlockId: split[1]?.id } });
  expect(merge.proposedNote).toContain("First private note");
  expect(merge.proposedNote).toContain("Second private note");
  expect(merge.proposedNote).toBe(state().workBlocks[0]?.note);
  expect(state().workBlocks).toHaveLength(1);
  approve({ operation: "delete-work-block", blockId: state().workBlocks[0]?.id, payload: {} });
  expect(state().workBlocks).toHaveLength(0);
  repo.undoLatest();
  expect(state().workBlocks).toHaveLength(1);
  repo.undoLatest();
  expect(state().workBlocks).toEqual(split);
  if (!blockId) throw new Error("Missing split block");
  repo.updateWorkBlock(blockId, { hidden: true });
  expect(() => propose({ operation: "delete-work-block", blockId, payload: {} })).toThrow(/hidden Work Blocks/);
  expect(state().workBlocks[0]?.hidden).toBe(true);
  expect(state()).toMatchObject({ entries: [], hiddenSpans: [] });
});

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-proposals-storage-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (openRepos.length > 0) {
    openRepos.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("MCP edit proposal storage, v3->v4 migration backup, binding, audit provenance, and undo (#24)", () => {
  it("migrates a v3 SQLite database to v4 with a verified online backup and persists audit provenance across reopen", async () => {
    const dataDir = createTempDir();
    const v3Migrations = DEFAULT_SQLITE_MIGRATIONS.filter((m) => m.version <= 3);
    let clockMs = Date.parse("2026-03-09T12:00:00.000Z");

    // Seed a legacy v3 SQLite database before v4 migration exists
    const dbPath = path.join(dataDir, "daysplice.sqlite");
    const legacyDb = new DatabaseSync(dbPath);
    try {
      for (const migration of v3Migrations) {
        legacyDb.exec(migration.sql);
        legacyDb
          .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(migration.version, migration.name, "2026-03-09T11:00:00.000Z");
      }
      legacyDb
        .prepare("INSERT INTO meta (key, value) VALUES ('current_revision', '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
        .run();
      legacyDb
        .prepare(
          "INSERT INTO projects (id, name, color, archived_at, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)",
        )
        .run(
          "proj-atlas",
          "Atlas",
          "indigo",
          "2026-03-09T11:30:00.000Z",
          "2026-03-09T11:30:00.000Z",
        );
      legacyDb
        .prepare(
          "INSERT INTO revision_log (revision, operation, device_id, created_at, undone_by_revision, snapshot_json) VALUES (1, 'create-project', NULL, ?, NULL, ?)",
        )
        .run(
          "2026-03-09T11:30:00.000Z",
          JSON.stringify({
            beforeEntries: [],
            afterEntries: [],
            beforeHiddenSpans: [],
            afterHiddenSpans: [],
            beforeProjects: [],
            afterProjects: [
              {
                id: "proj-atlas",
                name: "Atlas",
                color: "indigo",
                archivedAt: null,
                createdAt: "2026-03-09T11:30:00.000Z",
                updatedAt: "2026-03-09T11:30:00.000Z",
              },
            ],
          }),
        );
    } finally {
      legacyDb.close();
    }

    // Reopen with full migrations (v4): creates verified backup and upgrades cleanly
    const v4Repo = await createSqliteTimelineRepository({
      dataDir,
      now: () => new Date(clockMs),
    });
    openRepos.push(v4Repo);
    expect(v4Repo.schemaVersion).toBe(
      DEFAULT_SQLITE_MIGRATIONS[DEFAULT_SQLITE_MIGRATIONS.length - 1]?.version,
    );
    expect(v4Repo.lastPreMigrationBackupPath).not.toBeNull();
    expect(fs.existsSync(v4Repo.lastPreMigrationBackupPath ?? "")).toBe(true);
    expect(v4Repo.listOrganization().projects.map((p) => p.name)).toEqual(["Atlas"]);

    // Queue and approve a project proposal, then verify persistence across reopen
    const prop = v4Repo.createAgentProposal({
      tokenId: "agent-alpha",
      tokenLabel: "Claude Desktop",
      request: {
        operation: "create-project",
        payload: { name: "Orbit", color: "teal" },
        rationale: "Add Orbit project for sprint work.",
        idempotencyKey: "proj-orbit-1",
      },
    });
    expect(prop.status).toBe("pending");
    expect(prop.baseRevision).toBe(1);

    clockMs += 30_000;
    const approved = v4Repo.approveAgentProposal(prop.id, {
      previewHash: prop.previewHash,
      expectedRevision: prop.baseRevision,
      uiSessionId: "ui-session-123",
    });
    expect(approved.proposal.status).toBe("approved");
    expect(approved.proposal.appliedRevision).toBe(2);
    expect(approved.mutation.revision).toBe(2);
    v4Repo.close();

    // Reopen and verify audit log + proposal history survived cleanly
    const reopened = await createSqliteTimelineRepository({
      dataDir,
      now: () => new Date(clockMs),
    });
    openRepos.push(reopened);
    const revisions = reopened.listRevisions();
    expect(revisions.revisions[0]).toMatchObject({
      revision: 2,
      operation: "create-project",
      actorKind: "mcp-approved",
      actorTokenId: "agent-alpha",
      actorTokenLabel: "Claude Desktop",
      proposalId: prop.id,
      undoneByRevision: null,
    });
    expect(revisions.revisions[1]).toMatchObject({
      revision: 1,
      operation: "create-project",
      actorKind: "ui",
    });

    // Atomic undo reverts the MCP-approved project and records undoneByRevision
    const undone = reopened.undoLatest({ expectedRevision: 2 });
    expect(undone.revision).toBe(3);
    expect(reopened.listOrganization().projects.map((p) => p.name)).toEqual(["Atlas"]);
    const afterUndoRevs = reopened.listRevisions();
    expect(afterUndoRevs.revisions.find((r) => r.revision === 2)?.undoneByRevision).toBe(3);
  });

  it.each(["sqlite", "in-memory"] as const)(
    "enforces preview binding, conflicts, duplicates, expiry, one-time use, cross-token isolation, and queue cap identically in %s",
    async (kind) => {
      let clockMs = Date.parse("2026-03-09T14:00:00.000Z");
      const now = () => new Date(clockMs);
      const repo: TimelineStorageRepository =
        kind === "sqlite"
          ? await createSqliteTimelineRepository({ dataDir: createTempDir(), now })
          : createInMemoryTimelineRepository({ now });
      openRepos.push(repo);

      // Seed existing entry to test overlap conflicts
      const existing = repo.createEntry({
        deviceId: "work-laptop",
        label: "Existing Focus",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T10:00:00.000Z",
      });
      expect(existing.revision).toBe(1);

      // 1. Unresolvable overlap conflict fails immediately without queuing a proposal
      expect(() =>
        repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "create-entry",
            payload: {
              deviceId: "work-laptop",
              label: "Overlapping Call",
              start: "2026-03-09T09:30:00.000Z",
              end: "2026-03-09T10:30:00.000Z",
            },
          },
        }),
      ).toThrow(StorageConflictError);
      expect(repo.listAgentProposals().proposals).toHaveLength(0);

      // 2. Explicit trim-existing conflict resolution previews exact affected conflicts without mutating
      const conflictProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "create-entry",
          payload: {
            deviceId: "work-laptop",
            label: "Trimmed Call",
            note: "Private agenda",
            start: "2026-03-09T09:30:00.000Z",
            end: "2026-03-09T10:00:00.000Z",
            conflictResolution: "trim-existing",
          },
          idempotencyKey: "call-1",
        },
        ttlMs: 60_000,
      });
      expect(conflictProp.preview.conflicts).toHaveLength(1);
      expect(conflictProp.preview.conflicts[0]?.label).toBe("Existing Focus");
      expect(repo.getState().currentRevision).toBe(1); // Zero mutation before approval!
      expect(repo.listDeviceState("work-laptop").entries).toHaveLength(1);
      expect(repo.listOrganization().projects).toHaveLength(0);

      // 3. Duplicate idempotencyKey AND identical active proposal (even with varied rationale or timestamp offset) are rejected
      expect(() =>
        repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "create-category",
            payload: { name: "Design", color: "mint" },
            idempotencyKey: "call-1",
          },
        }),
      ).toThrow(StorageDuplicateProposalError);

      expect(() =>
        repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "create-entry",
            payload: {
              deviceId: "work-laptop",
              label: "Trimmed Call",
              note: "Private agenda",
              start: "2026-03-09T09:30:00.000Z",
              end: "2026-03-09T10:00:00.000Z",
              conflictResolution: "trim-existing",
            },
            idempotencyKey: "call-1",
          },
        }),
      ).toThrow(StorageDuplicateProposalError);

      // 3b. Identical semantic payload with DIFFERENT rationale, non-Z offset, and NO idempotencyKey is ALSO rejected as duplicate
      expect(() =>
        repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "create-entry",
            payload: {
              deviceId: "work-laptop",
              label: "Trimmed Call",
              note: "Private agenda",
              start: "2026-03-09T10:30:00+01:00",
              end: "2026-03-09T11:00:00+01:00",
              conflictResolution: "trim-existing",
            },
            rationale: "Different wording + offset should still match canonical payload hash",
          },
        }),
      ).toThrow(StorageDuplicateProposalError);

      // 4. Tampered previewHash is rejected
      const tamperedHash = `${conflictProp.previewHash.slice(0, -1)}${conflictProp.previewHash.endsWith("0") ? "1" : "0"}`;
      expect(() =>
        repo.approveAgentProposal(conflictProp.id, {
          previewHash: tamperedHash,
          expectedRevision: conflictProp.baseRevision,
          uiSessionId: "ui-1",
        }),
      ).toThrow(StorageRevisionConflictError);

      // 5. Cross-token cancel is rejected (isolated)
      expect(() =>
        repo.cancelAgentProposal(conflictProp.id, { tokenId: "other-agent" }),
      ).toThrow(StorageNotFoundError);

      // 6. Valid approval succeeds atomically and trims existing entry; replay fails (one-time use)
      const approved = repo.approveAgentProposal(conflictProp.id, {
        previewHash: conflictProp.previewHash,
        expectedRevision: conflictProp.baseRevision,
        uiSessionId: "ui-1",
      });
      expect(approved.mutation.revision).toBe(2);
      expect(repo.listDeviceState("work-laptop").entries).toHaveLength(2);
      expect(() =>
        repo.approveAgentProposal(conflictProp.id, {
          previewHash: conflictProp.previewHash,
          expectedRevision: conflictProp.baseRevision,
          uiSessionId: "ui-1",
        }),
      ).toThrow(StorageProposalAlreadyResolvedError);

      // 7. Stale revision rejection: create proposal at rev 2, advance to rev 3 externally, approve fails
      const staleProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "create-category",
          payload: { name: "Design", color: "mint" },
        },
        ttlMs: 60_000,
      });
      repo.createProject({ name: "External UI Edit", color: "gold" }); // rev 3
      expect(() =>
        repo.approveAgentProposal(staleProp.id, {
          previewHash: staleProp.previewHash,
          expectedRevision: staleProp.baseRevision,
          uiSessionId: "ui-1",
        }),
      ).toThrow(StorageRevisionConflictError);
      // Human rejects stale proposal
      const rejected = repo.rejectAgentProposal(staleProp.id, {
        reason: "Stale after UI edit",
        uiSessionId: "ui-1",
      });
      expect(rejected.status).toBe("rejected");

      // 8. Expiry check: advance clock past TTL -> approve transitions status to expired and throws
      const expiringProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "create-category",
          payload: { name: "Operations", color: "sky" },
        },
        ttlMs: 10_000,
      });
      clockMs += 15_000;
      expect(repo.getAgentProposal(expiringProp.id)?.status).toBe("expired");
      expect(() =>
        repo.approveAgentProposal(expiringProp.id, {
          previewHash: expiringProp.previewHash,
          expectedRevision: expiringProp.baseRevision,
          uiSessionId: "ui-1",
        }),
      ).toThrow(StorageProposalExpiredError);

      // 8b. Comprehensive preview fidelity across ALL remaining operations
      const existingEntries = repo.listDeviceState("work-laptop").entries;
      const firstEntry = existingEntries[0];
      const secondEntry = existingEntries[1];
      expect(firstEntry).toBeDefined();
      expect(secondEntry).toBeDefined();
      if (firstEntry !== undefined && secondEntry !== undefined) {
        // End-only update-entry conflict preview (omits start to exercise saved-start fallback)
        const endConflictProp = repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "update-entry",
            entryId: firstEntry.id,
            payload: {
              end: "2026-03-09T09:45:00.000Z",
              conflictResolution: "trim-existing",
            },
          },
          ttlMs: 60_000,
        });
        expect(endConflictProp.preview.conflicts).toHaveLength(1);
        expect(endConflictProp.preview.conflicts[0]?.label).toBe("Trimmed Call");
        repo.cancelAgentProposal(endConflictProp.id, { tokenId: "agent-1" });

        // Note-clearing update-entry explicitly shows "Cleared (empty)" without exposing raw note text
        const clearNoteProp = repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "update-entry",
            entryId: secondEntry.id,
            payload: { note: "" },
          },
          ttlMs: 60_000,
        });
        const noteChange = clearNoteProp.preview.changes.find((c) => c.field === "note");
        expect(noteChange).toEqual({
          field: "note",
          before: "Existing note (redacted)",
          after: "Cleared (empty)",
        });
        expect(JSON.stringify(clearNoteProp.preview.changes)).not.toContain("Private agenda");
        repo.cancelAgentProposal(clearNoteProp.id, { tokenId: "agent-1" });

        // Split-entry preview shows firstEnd, secondStart, secondEnd, secondLabel, and note inheritance
        const splitProp = repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "split-entry",
            entryId: secondEntry.id,
            payload: { splitAt: "2026-03-09T09:45:00.000Z", secondLabel: "Part 2" },
          },
          ttlMs: 60_000,
        });
        expect(splitProp.preview.changes.map((c) => c.field)).toEqual([
          "firstEnd",
          "secondStart",
          "secondEnd",
          "secondLabel",
          "secondNote",
        ]);
        repo.cancelAgentProposal(splitProp.id, { tokenId: "agent-1" });

        // Merge-entries with REVERSED order still previews exact chronological earlier->later start/end
        const mergeA = repo.createEntry({
          deviceId: "work-laptop",
          label: "Deep Focus",
          start: "2026-03-09T14:00:00.000Z",
          end: "2026-03-09T14:30:00.000Z",
        });
        const mergeB = repo.createEntry({
          deviceId: "work-laptop",
          label: "Deep Focus",
          start: "2026-03-09T14:30:00.000Z",
          end: "2026-03-09T15:00:00.000Z",
        });
        const mergeProp = repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "merge-entries",
            payload: {
              deviceId: "work-laptop",
              firstEntryId: mergeB.entry?.id ?? "",
              secondEntryId: mergeA.entry?.id ?? "",
            },
          },
          ttlMs: 60_000,
        });
        expect(mergeProp.preview.changes.find((c) => c.field === "start")?.before).toBe(
          "2026-03-09T14:00:00.000Z",
        );
        expect(mergeProp.preview.changes.find((c) => c.field === "end")?.before).toBe(
          "2026-03-09T15:00:00.000Z",
        );
        repo.cancelAgentProposal(mergeProp.id, { tokenId: "agent-1" });
      }

      // Field override + correct-span inheriting project/category + restore-span by hiddenSpanId + delete-entry warning
      const extProj = repo.listOrganization().projects[0];
      expect(extProj).toBeDefined();
      const setOverrideRes = repo.setSpanFieldOverride({
        deviceId: "work-laptop",
        start: "2026-03-09T11:00:00.000Z",
        end: "2026-03-09T11:30:00.000Z",
        project: { mode: "manual", value: extProj?.id ?? null },
      });
      const overrideId = setOverrideRes.fieldOverride?.id ?? "";

      const setOverrideProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "set-field-override",
          payload: {
            deviceId: "work-laptop",
            start: "2026-03-09T11:00:00.000Z",
            end: "2026-03-09T11:30:00.000Z",
            project: { mode: "automatic" },
          },
        },
        ttlMs: 60_000,
      });
      expect(setOverrideProp.preview.changes.find((c) => c.field === "project")).toEqual({
        field: "project",
        before: "External UI Edit",
        after: "Reset to automatic",
      });
      repo.cancelAgentProposal(setOverrideProp.id, { tokenId: "agent-1" });

      const delOverrideProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "delete-field-override",
          overrideId,
          payload: {},
        },
        ttlMs: 60_000,
      });
      expect(delOverrideProp.preview.changes.find((c) => c.field === "override")?.after).toBe(
        "Automatic assignment",
      );
      repo.cancelAgentProposal(delOverrideProp.id, { tokenId: "agent-1" });

      const correctProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "correct-span",
          payload: {
            deviceId: "work-laptop",
            label: "Inherited Correction",
            anchorStart: "2026-03-09T11:00:00.000Z",
            anchorEnd: "2026-03-09T11:30:00.000Z",
            start: "2026-03-09T11:00:00.000Z",
            end: "2026-03-09T11:30:00.000Z",
            reason: "resized",
          },
        },
        ttlMs: 60_000,
      });
      expect(correctProp.preview.changes.find((c) => c.field === "project")?.after).toBe(
        "External UI Edit",
      );
      repo.cancelAgentProposal(correctProp.id, { tokenId: "agent-1" });

      const hideProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "hide-span",
          payload: {
            deviceId: "work-laptop",
            start: "2026-03-09T12:00:00.000Z",
            end: "2026-03-09T12:15:00.000Z",
          },
        },
        ttlMs: 60_000,
      });
      expect(hideProp.preview.changes.map((c) => c.field)).toEqual(["start", "end"]);
      repo.cancelAgentProposal(hideProp.id, { tokenId: "agent-1" });

      const corrected = repo.correctCapturedSpan({
        deviceId: "work-laptop",
        label: "Corrected Block",
        anchorStart: "2026-03-09T11:00:00.000Z",
        anchorEnd: "2026-03-09T11:30:00.000Z",
        start: "2026-03-09T11:00:00.000Z",
        end: "2026-03-09T11:30:00.000Z",
        reason: "resized",
      });
      expect(corrected.entry).not.toBeNull();
      expect(corrected.hiddenSpan).not.toBeNull();

      // Delete-entry on a correction warns that linked hiddenSpan remains hidden
      const delCorrectionProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "delete-entry",
          entryId: corrected.entry?.id ?? "",
          payload: {},
        },
        ttlMs: 60_000,
      });
      expect(delCorrectionProp.preview.changes.map((c) => c.field)).toContain("hiddenSpan");
      repo.cancelAgentProposal(delCorrectionProp.id, { tokenId: "agent-1" });

      // Restore-span by hiddenSpanId ONLY still surfaces linked correction entry deletion!
      const restoreByHiddenProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "restore-span",
          payload: {
            deviceId: "work-laptop",
            hiddenSpanId: corrected.hiddenSpan?.id ?? "",
          },
        },
        ttlMs: 60_000,
      });
      expect(restoreByHiddenProp.preview.targetLabel).toBe("Corrected Block");
      expect(restoreByHiddenProp.preview.changes.map((c) => c.field)).toContain("entry");
      expect(restoreByHiddenProp.preview.changes.map((c) => c.field)).toContain("hiddenSpan");
      repo.cancelAgentProposal(restoreByHiddenProp.id, { tokenId: "agent-1" });

      // Update-project & update-category previews
      const updProjProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "update-project",
          projectId: extProj?.id ?? "",
          payload: { name: "Renamed External", archived: true },
        },
        ttlMs: 60_000,
      });
      expect(updProjProp.preview.changes.map((c) => c.field)).toEqual(["name", "archived"]);
      repo.cancelAgentProposal(updProjProp.id, { tokenId: "agent-1" });

      const firstCat = repo.listOrganization().categories[0];
      expect(firstCat).toBeDefined();
      const updCatProp = repo.createAgentProposal({
        tokenId: "agent-1",
        tokenLabel: "Agent 1",
        request: {
          operation: "update-category",
          categoryId: firstCat?.id ?? "",
          payload: { color: "amber" },
        },
        ttlMs: 60_000,
      });
      expect(updCatProp.preview.changes.map((c) => c.field)).toEqual(["color"]);
      repo.cancelAgentProposal(updCatProp.id, { tokenId: "agent-1" });

      // Reject > 14 day interval proposals cleanly before persisting
      expect(() =>
        repo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "create-entry",
            payload: {
              deviceId: "work-laptop",
              label: "Oversized 10-year range",
              start: "2020-01-01T00:00:00.000Z",
              end: "2030-01-01T00:00:00.000Z",
              conflictResolution: "replace-existing",
            },
          },
        }),
      ).toThrow(RangeError);

      // Status-filtered listAgentProposals, offset, and totalCount parity
      const cancelledAll = repo.listAgentProposals({ status: "cancelled", limit: 2, offset: 1 });
      expect(cancelledAll.totalCount).toBe(12);
      expect(cancelledAll.proposals).toHaveLength(2);
      expect(repo.listAgentProposals({ status: "approved" }).proposals).toHaveLength(1);
      expect(repo.listAgentProposals({ status: "rejected" }).proposals).toHaveLength(1);
      expect(repo.listAgentProposals({ status: "expired" }).proposals).toHaveLength(1);
      expect(repo.listAgentProposals({ status: "pending" }).pendingCount).toBe(0);

      // 9. Per-token cap (15) isolates tokens, while global cap (25) still bounds total active pending
      const queueProjectProposal = (
        tokenId: string,
        tokenLabel: string,
        name: string,
        color: "slate" | "teal",
      ) =>
        repo.createAgentProposal({
          tokenId,
          tokenLabel,
          request: {
            operation: "create-project",
            payload: { name, color },
          },
          ttlMs: 60_000,
        });

      for (let i = 0; i < MCP_MAX_PENDING_PROPOSALS_PER_TOKEN; i += 1) {
        queueProjectProposal("agent-1", "Agent 1", `QueueProjA ${String(i)}`, "slate");
      }
      expect(() => queueProjectProposal("agent-1", "Agent 1", "OverflowProjA", "slate")).toThrow(
        StorageProposalQueueFullError,
      );

      // Second token is NOT starved when agent-1 hits its per-token cap, up to global cap (25)
      const remainingGlobal = MCP_MAX_PENDING_PROPOSALS - MCP_MAX_PENDING_PROPOSALS_PER_TOKEN;
      for (let i = 0; i < remainingGlobal; i += 1) {
        queueProjectProposal("agent-2", "Agent 2", `QueueProjB ${String(i)}`, "teal");
      }
      expect(() => queueProjectProposal("agent-2", "Agent 2", "OverflowGlobal", "teal")).toThrow(
        StorageProposalQueueFullError,
      );

      // 10. >64 overlapping entries rejected BEFORE insert without poisoning listAgentProposals
      const busyRepo =
        kind === "sqlite"
          ? await createSqliteTimelineRepository({
              dataDir: createTempDir(),
              now,
            })
          : createInMemoryTimelineRepository({ now });
      openRepos.push(busyRepo);
      const dayStart = Date.parse("2026-03-09T00:00:00.000Z");
      for (let i = 0; i <= MCP_MAX_PREVIEW_CONFLICTS; i += 1) {
        busyRepo.createEntry({
          deviceId: "busy-dev",
          label: `Slot ${String(i)}`,
          start: new Date(dayStart + i * 600_000).toISOString(),
          end: new Date(dayStart + (i + 1) * 600_000).toISOString(),
        });
      }
      expect(() =>
        busyRepo.createAgentProposal({
          tokenId: "agent-1",
          tokenLabel: "Agent 1",
          request: {
            operation: "create-entry",
            payload: {
              deviceId: "busy-dev",
              label: "Replace 65 slots",
              start: new Date(dayStart).toISOString(),
              end: new Date(dayStart + (MCP_MAX_PREVIEW_CONFLICTS + 2) * 600_000).toISOString(),
              conflictResolution: "replace-existing",
            },
          },
        }),
      ).toThrow(/exceeding the 64-conflict preview limit/);
      expect(busyRepo.listAgentProposals().proposals).toHaveLength(0);
    },
  );

  it.each(["sqlite", "in-memory"] as const)(
    "handles replace-rules proposals, sampleEvidenceHash binding, approval audit, and Undo preserving manual overrides identically in %s (#25)",
    async (kind) => {
      let clockMs = Date.parse("2026-03-09T15:00:00.000Z");
      const now = () => new Date(clockMs);
      const repo: TimelineStorageRepository =
        kind === "sqlite"
          ? await createSqliteTimelineRepository({ dataDir: createTempDir(), now })
          : createInMemoryTimelineRepository({ now });
      openRepos.push(repo);

      const atlas = repo.createProject({ name: "Atlas", color: "indigo" }).project;
      const devCat = repo.listOrganization().categories.find((c) => c.name === "Development");
      expect(atlas).toBeDefined();
      expect(devCat).toBeDefined();

      // Seed a NON-EMPTY prior ruleset so rollback restores real prior rules (not just empty list)
      const priorRev = repo.replaceRules({
        rules: [
          {
            id: "prior-rule",
            name: "Prior Terminal Rule",
            enabled: true,
            priority: 20,
            matchMode: "all",
            conditions: [{ field: "app", operator: "equals", value: "Terminal" }],
            projectId: atlas?.id ?? null,
            categoryId: null,
          },
        ],
        expectedRevision: repo.getState().currentRevision,
      });

      // Existing manual field override must remain intact across rule apply AND undo
      const manualOv = repo.setSpanFieldOverride({
        deviceId: "work-laptop",
        start: "2026-03-09T10:00:00.000Z",
        end: "2026-03-09T11:00:00.000Z",
        project: { mode: "manual", value: atlas?.id ?? null },
        expectedRevision: priorRev.revision,
      });
      const baseRevision = manualOv.revision;

      const sampleHash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
      const makeDryRun = (rev: number, hash = sampleHash) => ({
        reportingTimeZone: "UTC",
        deviceId: "work-laptop",
        baseRevision: rev,
        range: {
          start: "2026-03-09T00:00:00.000Z",
          end: "2026-03-10T00:00:00.000Z",
          durationMs: 86_400_000,
        },
        sampleEvidenceHash: hash,
        summary: {
          totalActiveSpans: 2,
          matchedSpanCount: 2,
          changedSpanCount: 1,
          changedProjectCount: 1,
          changedCategoryCount: 1,
          manualOverrideConflictCount: 1,
          ruleMatchCounts: [
            {
              ruleId: "rule-code-atlas",
              ruleName: "Code Studio -> Atlas/Dev",
              projectMatches: 1,
              categoryMatches: 1,
              totalDurationMs: 3_600_000,
            },
          ],
        },
        examples: [],
      });

      const ruleCode = {
        id: "rule-code-atlas",
        name: "Code Studio -> Atlas/Dev",
        enabled: true,
        priority: 10,
        matchMode: "all" as const,
        conditions: [{ field: "app" as const, operator: "equals" as const, value: "Code Studio" }],
        projectId: atlas?.id ?? null,
        categoryId: devCat?.id ?? null,
      };
      const ruleDocs = {
        id: "rule-docs-atlas",
        name: "Docs -> Atlas",
        enabled: true,
        priority: 20,
        matchMode: "all" as const,
        conditions: [{ field: "site" as const, operator: "equals" as const, value: "docs.example.com" }],
        projectId: atlas?.id ?? null,
        categoryId: null,
      };
      const candidateRules = [ruleCode, ruleDocs];

      const ruleProp = repo.createAgentProposal({
        tokenId: "rules-agent",
        tokenLabel: "Rules Agent",
        request: {
          operation: "replace-rules",
          payload: {
            query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
            rules: candidateRules,
          },
          rationale: "Classify Code Studio sessions automatically.",
          idempotencyKey: "rules-rev-1",
        },
        rulesDryRun: makeDryRun(baseRevision),
        ttlMs: 60_000,
      });

      expect(ruleProp.domain).toBe("rules");
      expect(ruleProp.operation).toBe("replace-rules");
      expect(ruleProp.preview.rulesPreview?.sampleEvidenceHash).toBe(sampleHash);
      expect(repo.getAgentProposalSampleBinding(ruleProp.id)).toEqual({
        query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
        sampleEvidenceHash: sampleHash,
      });
      expect(repo.listRules().rules.map((r) => r.id)).toEqual(["prior-rule"]);

      // Reordered rules + trailing whitespace + caseSensitive:false is caught as duplicate!
      expect(() =>
        repo.createAgentProposal({
          tokenId: "rules-agent",
          tokenLabel: "Rules Agent",
          request: {
            operation: "replace-rules",
            payload: {
              query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
              rules: [
                {
                  ...ruleDocs,
                  name: "Docs -> Atlas   ",
                  conditions: [
                    {
                      field: "site",
                      operator: "equals",
                      value: "docs.example.com  ",
                      caseSensitive: false,
                    },
                  ],
                },
                ruleCode,
              ],
            },
          },
          rulesDryRun: makeDryRun(baseRevision),
        }),
      ).toThrow(StorageDuplicateProposalError);

      // Fresh preview with a NEW sampleEvidenceHash (after ActivityWatch drift) is NOT blocked as duplicate -> then cancel & reject!
      const driftedHash = "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";
      const toCancel = repo.createAgentProposal({
        tokenId: "rules-agent",
        tokenLabel: "Rules Agent",
        request: {
          operation: "replace-rules",
          payload: {
            query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
            rules: candidateRules,
          },
        },
        rulesDryRun: makeDryRun(baseRevision, driftedHash),
        ttlMs: 60_000,
      });
      expect(repo.cancelAgentProposal(toCancel.id, { tokenId: "rules-agent" }).status).toBe(
        "cancelled",
      );

      const toReject = repo.createAgentProposal({
        tokenId: "rules-agent",
        tokenLabel: "Rules Agent",
        request: {
          operation: "replace-rules",
          payload: {
            query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
            rules: [ruleCode],
          },
        },
        rulesDryRun: makeDryRun(baseRevision),
        ttlMs: 60_000,
      });
      expect(
        repo.rejectAgentProposal(toReject.id, { reason: "Skip", uiSessionId: "ui-rules-1" }).status,
      ).toBe("rejected");

      // Approve atomically -> installs 2 new rules with mcp-approved audit provenance
      const approved = repo.approveAgentProposal(ruleProp.id, {
        previewHash: ruleProp.previewHash,
        expectedRevision: ruleProp.baseRevision,
        uiSessionId: "ui-rules-1",
      });
      expect(approved.proposal.status).toBe("approved");
      expect(repo.listRules().rules.map((r) => r.id)).toEqual(["rule-code-atlas", "rule-docs-atlas"]);
      expect(repo.listRevisions().revisions[0]).toMatchObject({
        operation: "replace-rules",
        actorKind: "mcp-approved",
        actorTokenId: "rules-agent",
        proposalId: ruleProp.id,
      });

      // Atomic Undo restores NON-EMPTY prior-rule while preserving existing manual field override
      const undone = repo.undoLatest({ expectedRevision: approved.mutation.revision });
      expect(repo.listRules().rules.map((r) => r.id)).toEqual(["prior-rule"]);
      expect(repo.listDeviceState("work-laptop").fieldOverrides).toHaveLength(1);
      expect(
        repo.listRevisions().revisions.find((r) => r.revision === approved.mutation.revision)
          ?.undoneByRevision,
      ).toBe(undone.revision);

      // Intervening ruleset revision makes a pending rule proposal stale (StorageRevisionConflictError)
      const staleRuleProp = repo.createAgentProposal({
        tokenId: "rules-agent",
        tokenLabel: "Rules Agent",
        request: {
          operation: "replace-rules",
          payload: {
            query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
            rules: candidateRules,
          },
        },
        rulesDryRun: makeDryRun(undone.revision),
        ttlMs: 60_000,
      });
      const interveningRev = repo.replaceRules({
        rules: [],
        expectedRevision: undone.revision,
      });
      expect(() =>
        repo.approveAgentProposal(staleRuleProp.id, {
          previewHash: staleRuleProp.previewHash,
          expectedRevision: staleRuleProp.baseRevision,
          uiSessionId: "ui-rules-1",
        }),
      ).toThrow(StorageRevisionConflictError);
      repo.cancelAgentProposal(staleRuleProp.id, { tokenId: "rules-agent" });

      // Oversized 150-rule x 10-condition proposal (>160 KiB) fails with StorageProposalTooLargeError and leaves ZERO pending proposals
      const hugeRules = Array.from({ length: 150 }, (_, idx) => ({
        id: `huge-rule-${String(idx)}`,
        name: `Huge Rule ${String(idx)}`,
        enabled: true,
        priority: idx,
        matchMode: "all" as const,
        conditions: Array.from({ length: 10 }, (__, cIdx) => ({
          field: "app" as const,
          operator: "contains" as const,
          value: `pattern-${String(idx)}-${String(cIdx)}-${"x".repeat(160)}`,
        })),
        projectId: atlas?.id ?? null,
        categoryId: null,
      }));
      expect(() =>
        repo.createAgentProposal({
          tokenId: "rules-agent",
          tokenLabel: "Rules Agent",
          request: {
            operation: "replace-rules",
            payload: {
              query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
              rules: hugeRules,
            },
          },
          rulesDryRun: makeDryRun(interveningRev.revision),
        }),
      ).toThrow(StorageProposalTooLargeError);
      expect(repo.listAgentProposals({ status: "pending" }).proposals).toHaveLength(0);

      // Expiry check on a fresh replace-rules proposal
      const expRuleProp = repo.createAgentProposal({
        tokenId: "rules-agent",
        tokenLabel: "Rules Agent",
        request: {
          operation: "replace-rules",
          payload: {
            query: { kind: "local-day", deviceId: "work-laptop", localDate: "2026-03-09" },
            rules: candidateRules,
          },
        },
        rulesDryRun: makeDryRun(interveningRev.revision),
        ttlMs: 10_000,
      });
      clockMs += 15_000;
      expect(() =>
        repo.approveAgentProposal(expRuleProp.id, {
          previewHash: expRuleProp.previewHash,
          expectedRevision: expRuleProp.baseRevision,
          uiSessionId: "ui-rules-1",
        }),
      ).toThrow(StorageProposalExpiredError);
    },
  );
});
