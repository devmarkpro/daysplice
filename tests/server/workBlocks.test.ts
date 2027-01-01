import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";
import {
  EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
  EDIT_CORRECT_ENDPOINT_PATH,
  EDIT_RESTORE_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  MCP_TIMELINE_ENDPOINT_PATH,
  REPORTS_ROLLUP_ENDPOINT_PATH,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseMcpEditedTimelineResponseV1,
  parseRollupSummaryResponseV1,
} from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import {
  createMcpTokenManager,
  createUiSessionManager,
  generateLocalMcpToken,
  normalizeMcpTokenConfigs,
} from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import {
  createInMemoryTimelineRepository,
  createSqliteTimelineRepository,
  DEFAULT_SQLITE_MIGRATIONS,
  type TimelineStorageRepository,
} from "../../src/server/storage/index.ts";
import { startFakeActivityWatch } from "../helpers/fakeActivityWatch.ts";

const tempDirs: string[] = [];
const openRepos: TimelineStorageRepository[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-work-blocks-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (openRepos.length > 0) {
    openRepos.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Captured Work Blocks storage, migration 005, HTTP API, redaction, Rollups, and MCP (#89)", () => {
  it("migrates v4 SQLite DB to v5 with verified pre-migration backup, persists full Work Block lifecycle + legacy repair across restart, and reverses cleanly on Undo", async () => {
    const dataDir = createTempDir();
    // Seed a genuine v4 database first (migrations 1..4 only)
    const v4DbPath = path.join(dataDir, "daysplice.sqlite");
    const rawDb = new DatabaseSync(v4DbPath);
    try {
      rawDb.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL
        );
      `);
      for (const mig of DEFAULT_SQLITE_MIGRATIONS.filter((m) => m.version <= 4)) {
        rawDb.exec(mig.sql);
        rawDb
          .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
          .run(mig.version, mig.name, "2026-03-01T00:00:00.000Z");
      }
    } finally {
      rawDb.close();
    }

    // Reopen via repository -> applies 005_work_blocks and creates verified pre-migration backup
    const repo = await createSqliteTimelineRepository({ dataDir });
    openRepos.push(repo);
    const backupsDir = path.join(dataDir, "backups");
    expect(fs.existsSync(backupsDir)).toBe(true);
    expect(fs.readdirSync(backupsDir).some((f) => f.endsWith(".sqlite"))).toBe(true);

    const atlas = repo.createProject({ name: "Atlas", color: "teal" }).project;
    if (!atlas) throw new Error("Expected Atlas project");

    // Seed an interval override inside the block range so clearIntervalOverrides is verified
    repo.setSpanFieldOverride({
      deviceId: "dev-1",
      start: "2026-03-09T09:05:00.000Z",
      end: "2026-03-09T09:10:00.000Z",
      category: { mode: "manual", value: "cat-study" },
    });

    // 1. Create Work Block clearing overlapping category interval override atomically
    const created = repo.createWorkBlock({
      deviceId: "dev-1",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:30:00.000Z",
      label: "Morning sprint",
      note: "Private block note",
      projectMode: "manual",
      projectId: atlas.id,
      categoryMode: "manual",
      categoryId: "cat-development",
      clearIntervalOverrides: { category: true },
    });
    const blk1 = created.workBlock;
    if (!blk1) throw new Error("Expected created Work Block");
    expect(repo.listDeviceState("dev-1").fieldOverrides).toHaveLength(0);

    // Overlap rejection (409 StorageConflictError)
    expect(() =>
      repo.createWorkBlock({
        deviceId: "dev-1",
        start: "2026-03-09T09:15:00.000Z",
        end: "2026-03-09T09:45:00.000Z",
        label: "Overlapping",
      }),
    ).toThrow(/overlaps/i);

    // 2. Split Work Block into two parts
    const splitRes = repo.splitWorkBlock(blk1.id, {
      splitAt: "2026-03-09T09:15:00.000Z",
      secondLabel: "Sprint part 2",
    });
    expect(splitRes.operation).toBe("split-work-block");
    expect(repo.listDeviceState("dev-1").workBlocks).toHaveLength(2);

    // 3. Resize second block later to leave a 10m idle gap, then Merge back across the gap
    const secondBlock = repo.listDeviceState("dev-1").workBlocks[1];
    if (!secondBlock) throw new Error("Expected second split block");
    repo.updateWorkBlock(secondBlock.id, {
      start: "2026-03-09T09:25:00.000Z",
      end: "2026-03-09T09:45:00.000Z",
    });
    const mergedRes = repo.mergeWorkBlocks({
      deviceId: "dev-1",
      firstBlockId: blk1.id,
      secondBlockId: secondBlock.id,
      label: "Unified sprint",
    });
    expect(mergedRes.workBlock?.start).toBe("2026-03-09T09:00:00.000Z");
    expect(mergedRes.workBlock?.end).toBe("2026-03-09T09:45:00.000Z");
    expect(repo.listDeviceState("dev-1").workBlocks).toHaveLength(1);

    // 4. Close and reopen SQLite -> persisted cleanly
    repo.close();
    const reopened = await createSqliteTimelineRepository({ dataDir });
    openRepos.push(reopened);
    expect(reopened.listDeviceState("dev-1").workBlocks[0]?.label).toBe("Unified sprint");

    // 5. Undo merge restores both split blocks atomically
    reopened.undoLatest();
    expect(reopened.listDeviceState("dev-1").workBlocks).toHaveLength(2);

    // 6. Convert second block to claimed manual entry, then Undo
    const convRes = reopened.convertWorkBlockToEntry(secondBlock.id, {
      label: "Claimed workshop",
    });
    expect(convRes.operation).toBe("convert-work-block-to-entry");
    expect(convRes.entry?.kind).toBe("manual");
    expect(reopened.listDeviceState("dev-1").workBlocks).toHaveLength(1);
    expect(reopened.listDeviceState("dev-1").entries).toHaveLength(1);

    reopened.undoLatest();
    expect(reopened.listDeviceState("dev-1").workBlocks).toHaveLength(2);
    expect(reopened.listDeviceState("dev-1").entries).toHaveLength(0);

    // 7. Legacy label-only correction repair -> converts correction + hidden span to Work Block, Undo reverses!
    const legacy = reopened.correctCapturedSpan({
      deviceId: "dev-1",
      label: "Legacy labeled work",
      note: "Legacy note",
      anchorStart: "2026-03-09T11:00:00.000Z",
      anchorEnd: "2026-03-09T11:30:00.000Z",
      start: "2026-03-09T11:00:00.000Z",
      end: "2026-03-09T11:30:00.000Z",
      reason: "resized",
      projectId: atlas.id,
      categoryId: "cat-research",
      sourceAnchors: [],
    });
    const corrId = legacy.entry?.id;
    if (!corrId) throw new Error("Expected legacy correction entry");
    const repaired = reopened.repairCorrectionsToWorkBlocks({
      deviceId: "dev-1",
      correctionIds: [corrId],
    });
    expect(repaired.operation).toBe("repair-corrections-to-work-blocks");
    expect(reopened.listDeviceState("dev-1").entries).toHaveLength(0);
    expect(reopened.listDeviceState("dev-1").hiddenSpans).toHaveLength(0);
    expect(reopened.listDeviceState("dev-1").workBlocks.some((b) => b.label === "Legacy labeled work")).toBe(true);

    reopened.undoLatest();
    expect(reopened.listDeviceState("dev-1").entries).toHaveLength(1);
    expect(reopened.listDeviceState("dev-1").hiddenSpans).toHaveLength(1);

    // 8. Undo restores cleared interval exceptions AND hidden-block /edits/restore across SQLite restart!
    reopened.setSpanFieldOverride({
      deviceId: "dev-1",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:10:00.000Z",
      category: { mode: "manual", value: "cat-study" },
    });
    expect(reopened.listDeviceState("dev-1").fieldOverrides).toHaveLength(1);
    reopened.updateWorkBlock(blk1.id, {
      categoryMode: "manual",
      categoryId: "cat-research",
      clearIntervalOverrides: { category: true },
    });
    expect(reopened.listDeviceState("dev-1").fieldOverrides).toHaveLength(0);
    reopened.undoLatest();
    expect(reopened.listDeviceState("dev-1").fieldOverrides).toHaveLength(1);

    // Atomic batchAssign with updateWorkBlock + claimed entryUpdate reverses BOTH in one Undo!
    const claimed = reopened.createEntry({
      deviceId: "dev-1",
      label: "Offline call",
      start: "2026-03-09T09:02:00.000Z",
      end: "2026-03-09T09:08:00.000Z",
      projectId: null,
      categoryId: null,
    }).entry;
    if (!claimed) throw new Error("Expected claimed entry");
    reopened.batchAssign({
      deviceId: "dev-1",
      ranges: [],
      entryUpdates: [{ entryId: claimed.id, categoryId: "cat-research" }],
      updateWorkBlock: {
        blockId: blk1.id,
        categoryMode: "manual",
        categoryId: "cat-research",
        clearIntervalOverrides: { category: true },
      },
    });
    expect(reopened.listDeviceState("dev-1").entries.find((e) => e.id === claimed.id)?.categoryId).toBe(
      "cat-research",
    );
    expect(reopened.listDeviceState("dev-1").workBlocks.find((b) => b.id === blk1.id)?.categoryId).toBe(
      "cat-research",
    );
    expect(reopened.listDeviceState("dev-1").fieldOverrides).toHaveLength(0);
    reopened.undoLatest();
    expect(reopened.listDeviceState("dev-1").entries.find((e) => e.id === claimed.id)?.categoryId).toBeNull();
    expect(reopened.listDeviceState("dev-1").fieldOverrides).toHaveLength(1);

    // Hidden Work Block restored via restoreSpan persists & Undoes cleanly across SQLite restart
    reopened.updateWorkBlock(blk1.id, { hidden: true });
    reopened.restoreSpan({ deviceId: "dev-1", hiddenSpanId: blk1.id });
    expect(reopened.listDeviceState("dev-1").workBlocks.find((b) => b.id === blk1.id)?.hidden).toBe(false);
    reopened.close();
    const reopened2 = await createSqliteTimelineRepository({ dataDir });
    openRepos.push(reopened2);
    expect(reopened2.listDeviceState("dev-1").workBlocks.find((b) => b.id === blk1.id)?.hidden).toBe(false);
    reopened2.undoLatest();
    expect(reopened2.listDeviceState("dev-1").workBlocks.find((b) => b.id === blk1.id)?.hidden).toBe(true);

    // Merge refuses silent note truncation (>4000 chars) and implicit visibility conflict
    reopened2.updateWorkBlock(blk1.id, { note: "A".repeat(2500), hidden: true });
    reopened2.updateWorkBlock(secondBlock.id, { note: "B".repeat(2500), hidden: false });
    expect(() =>
      reopened2.mergeWorkBlocks({
        deviceId: "dev-1",
        firstBlockId: blk1.id,
        secondBlockId: secondBlock.id,
      }),
    ).toThrow(/4000-character limit/i);
    expect(() =>
      reopened2.mergeWorkBlocks({
        deviceId: "dev-1",
        firstBlockId: blk1.id,
        secondBlockId: secondBlock.id,
        note: "Short explicit note",
      }),
    ).toThrow(/different visibility states/i);

    // Resizing a block without supplying a new evidenceFingerprint invalidates stale fingerprint to null (M2)!
    reopened2.updateWorkBlock(blk1.id, {
      evidenceFingerprint: {
        captureCount: 1,
        activeMs: 900_000,
        firstStart: "2026-03-09T09:00:00.000Z",
        lastEnd: "2026-03-09T09:15:00.000Z",
        digest: "1122334455667788",
      },
    });
    expect(
      reopened2.listDeviceState("dev-1").workBlocks.find((b) => b.id === blk1.id)
        ?.evidenceFingerprint,
    ).not.toBeNull();
    reopened2.updateWorkBlock(blk1.id, {
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:12:00.000Z",
    });
    expect(
      reopened2.listDeviceState("dev-1").workBlocks.find((b) => b.id === blk1.id)
        ?.evidenceFingerprint,
    ).toBeNull();

    // MCP restore-span proposal preview targeting a hidden Work Block reports affectedRange & hidden: true -> false
    const restoreProp = reopened2.createAgentProposal({
      tokenId: "tok-agent",
      tokenLabel: "Agent",
      request: {
        operation: "restore-span",
        payload: { deviceId: "dev-1", hiddenSpanId: blk1.id },
      },
    });
    expect(restoreProp.preview.affectedRange).toMatchObject({
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:12:00.000Z",
    });
    expect(restoreProp.preview.changes).toContainEqual({
      field: "hidden",
      before: "true",
      after: "false",
    });
  });

  it("enforces auth, log redaction, Rollup privacy, and MCP notes-scope redaction + claimed-only savedEntries over HTTP", async () => {
    const fakeAw = await startFakeActivityWatch();
    const repo = createInMemoryTimelineRepository();
    openRepos.push(repo);
    const atlas = repo.createProject({ name: "Atlas", color: "teal" }).project;
    if (!atlas) throw new Error("Expected project");

    const tokNoNotes = generateLocalMcpToken();
    const tokWithNotes = generateLocalMcpToken();
    const mcpTokens = createMcpTokenManager({
      tokens: normalizeMcpTokenConfigs([
        {
          id: "tok-read",
          label: "Read only",
          tokenSha256: tokNoNotes.tokenSha256,
          scopes: ["read:devices", "read:activity", "read:timeline", "read:reports"],
        },
        {
          id: "tok-notes",
          label: "With notes",
          tokenSha256: tokWithNotes.tokenSha256,
          scopes: ["read:devices", "read:activity", "read:timeline", "read:reports", "read:notes"],
        },
      ]),
    });
    const uiSessions = createUiSessionManager();
    const issued = uiSessions.issueSession();

    const logChunks: string[] = [];
    const logStream = new PassThrough();
    logStream.on("data", (chunk: Buffer) => logChunks.push(chunk.toString("utf8")));

    const config = resolveServerConfig({
      serveClient: false,
      logger: true,
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "America/New_York",
    });
    const app = await createApp(config, {
      timelineRepository: repo,
      uiSessionManager: uiSessions,
      mcpTokenManager: mcpTokens,
      logStream,
    });

    try {
      const authHeaders = {
        host: "127.0.0.1:43110",
        origin: "http://127.0.0.1:43110",
        cookie: `daysplice_ui_session=${issued.session.sessionId}`,
        "x-daysplice-csrf": issued.session.csrfToken,
      };

      // Anonymous rejected
      const anon = await app.inject({
        method: "POST",
        url: EDIT_WORK_BLOCKS_ENDPOINT_PATH,
        headers: { host: authHeaders.host, origin: authHeaders.origin },
        payload: {
          deviceId: "workstation-alpha",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T15:00:00.000Z",
        },
      });
      expect(anon.statusCode).toBe(401);

      // Create Work Block with private note
      const createRes = await app.inject({
        method: "POST",
        url: EDIT_WORK_BLOCKS_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {
          deviceId: "workstation-alpha",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T15:00:00.000Z",
          label: "SECRET_BLOCK_LABEL_Q4",
          note: "SUPER_PRIVATE_WORK_BLOCK_NOTE_999",
          projectMode: "manual",
          projectId: atlas.id,
          categoryMode: "manual",
          categoryId: "cat-development",
        },
      });
      expect(createRes.statusCode).toBe(201);
      const created = parseEditMutationResponseV1(createRes.json());
      expect(created.workBlock?.id).toBeTruthy();

      // Edited timeline returns workBlocks and preserves manualEntryMs === 0
      const tlRes = await app.inject({
        method: "GET",
        url: `${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
      });
      const tl = parseEditedTimelineResponseV1(tlRes.json());
      expect(tl.edited.workBlocks).toHaveLength(1);
      expect(tl.edited.totals.manualEntryMs).toBe(0);

      // Rollups reflect Work Block category/project totals WITHOUT leaking block labels or notes!
      const rollupRes = await app.inject({
        method: "GET",
        url: `${REPORTS_ROLLUP_ENDPOINT_PATH}?deviceId=workstation-alpha&horizon=month&month=2026-03&basis=edited`,
      });
      expect(rollupRes.statusCode).toBe(200);
      expect(rollupRes.body).not.toContain("SECRET_BLOCK_LABEL_Q4");
      expect(rollupRes.body).not.toContain("SUPER_PRIVATE_WORK_BLOCK_NOTE_999");
      const rollup = parseRollupSummaryResponseV1(rollupRes.json());
      expect(rollup.totals.totalActiveMs).toBeGreaterThan(0);

      // MCP without read:notes redacts blocks[].note and keeps savedEntries empty (claimed-only!)
      const mcpResNoNotes = await app.inject({
        method: "GET",
        url: `${MCP_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
        headers: { host: authHeaders.host, authorization: `Bearer ${tokNoNotes.token}` },
      });
      expect(mcpResNoNotes.statusCode).toBe(200);
      const mcpNoNotes = parseMcpEditedTimelineResponseV1(mcpResNoNotes.json());
      expect(mcpNoNotes.edited.entries).toHaveLength(0);
      expect(mcpNoNotes.edited.blocks).toHaveLength(1);
      expect(mcpNoNotes.edited.blocks?.[0]).toMatchObject({
        basis: "captured-evidence",
        label: "SECRET_BLOCK_LABEL_Q4",
        note: null,
        noteRedacted: true,
      });

      // MCP with read:notes reveals blocks[].note cleanly
      const mcpResWithNotes = await app.inject({
        method: "GET",
        url: `${MCP_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
        headers: { host: authHeaders.host, authorization: `Bearer ${tokWithNotes.token}` },
      });
      const mcpWithNotes = parseMcpEditedTimelineResponseV1(mcpResWithNotes.json());
      expect(mcpWithNotes.edited.blocks?.[0]?.note).toBe("SUPER_PRIVATE_WORK_BLOCK_NOTE_999");
      expect(mcpWithNotes.edited.blocks?.[0]?.noteRedacted).toBe(false);

      // batch-assign pinWorkBlock + single Undo
      const pinRes = await app.inject({
        method: "POST",
        url: EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {
          deviceId: "workstation-alpha",
          ranges: [],
          pinWorkBlock: {
            start: "2026-03-09T16:00:00.000Z",
            end: "2026-03-09T17:00:00.000Z",
            projectMode: "manual",
            projectId: atlas.id,
          },
        },
      });
      expect(pinRes.statusCode).toBe(200);
      expect(repo.listDeviceState("workstation-alpha").workBlocks).toHaveLength(2);

      // Merge & repair endpoints are wired & authenticated
      const mergeBad = await app.inject({
        method: "POST",
        url: EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {
          deviceId: "workstation-alpha",
          firstBlockId: "blk-missing-1",
          secondBlockId: "blk-missing-2",
        },
      });
      expect(mergeBad.statusCode).toBe(404);

      const repairBad = await app.inject({
        method: "POST",
        url: EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {
          deviceId: "workstation-alpha",
          correctionIds: ["entry-missing"],
        },
      });
      expect(repairBad.statusCode).toBe(404);

      // Undo removes pinned block cleanly
      const undoRes = await app.inject({
        method: "POST",
        url: EDIT_UNDO_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {},
      });
      expect(undoRes.statusCode).toBe(200);
      expect(repo.listDeviceState("workstation-alpha").workBlocks).toHaveLength(1);

      // Hide Work Block, then restore via /edits/restore (Interval/Week Restore button compatibility)
      const blkId = created.workBlock?.id;
      if (!blkId) throw new Error("Expected block id");
      const hideRes = await app.inject({
        method: "PATCH",
        url: `${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/${blkId}`,
        headers: authHeaders,
        payload: { hidden: true },
      });
      expect(hideRes.statusCode).toBe(200);
      expect(repo.listDeviceState("workstation-alpha").workBlocks[0]?.hidden).toBe(true);

      const restoreBlockRes = await app.inject({
        method: "POST",
        url: EDIT_RESTORE_ENDPOINT_PATH,
        headers: authHeaders,
        payload: { deviceId: "workstation-alpha", hiddenSpanId: blkId },
      });
      expect(restoreBlockRes.statusCode).toBe(200);
      expect(repo.listDeviceState("workstation-alpha").workBlocks[0]?.hidden).toBe(false);

      // Legacy correction repair over HTTP verifies LIVE Observed source anchors!
      // Grab a real active span outside [13:00, 15:00) from the edited timeline
      const tlFresh = parseEditedTimelineResponseV1(
        (
          await app.inject({
            method: "GET",
            url: `${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
          })
        ).json(),
      );
      const laterActive = tlFresh.observed.spans.find(
        (s) => s.kind === "active" && Date.parse(s.start) >= Date.parse("2026-03-09T15:00:00.000Z"),
      );
      if (!laterActive || laterActive.kind !== "active" || laterActive.sources.length === 0) {
        throw new Error("Expected an active span after 15:00Z in fake ActivityWatch fixture");
      }

      // 1) Unanchored legacy correction MUST be rejected with 400
      const unanchoredCorr = parseEditMutationResponseV1(
        (
          await app.inject({
            method: "POST",
            url: EDIT_CORRECT_ENDPOINT_PATH,
            headers: authHeaders,
            payload: {
              deviceId: "workstation-alpha",
              label: "Unanchored legacy",
              anchorStart: laterActive.start,
              anchorEnd: laterActive.end,
              start: laterActive.start,
              end: laterActive.end,
              reason: "resized",
              sourceAnchors: [],
            },
          })
        ).json(),
      );
      const rejectUnanchored = await app.inject({
        method: "POST",
        url: EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {
          deviceId: "workstation-alpha",
          correctionIds: [unanchoredCorr.entry?.id ?? ""],
        },
      });
      expect(rejectUnanchored.statusCode).toBe(400);

      // Undo the unanchored correction and create a REAL anchored legacy correction
      await app.inject({ method: "POST", url: EDIT_UNDO_ENDPOINT_PATH, headers: authHeaders, payload: {} });
      const anchoredCorr = parseEditMutationResponseV1(
        (
          await app.inject({
            method: "POST",
            url: EDIT_CORRECT_ENDPOINT_PATH,
            headers: authHeaders,
            payload: {
              deviceId: "workstation-alpha",
              label: "Anchored legacy work",
              note: "PRIVATE_REPAIRED_NOTE_777",
              anchorStart: laterActive.start,
              anchorEnd: laterActive.end,
              start: laterActive.start,
              end: laterActive.end,
              reason: "resized",
              projectId: atlas.id,
              categoryId: "cat-development",
              sourceAnchors: laterActive.sources.map((src) => ({
                bucketId: src.bucketId,
                eventId: src.eventId,
                originalStart: src.originalStart,
                originalEnd: src.originalEnd,
              })),
            },
          })
        ).json(),
      );
      const repairOk = await app.inject({
        method: "POST",
        url: EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {
          deviceId: "workstation-alpha",
          correctionIds: [anchoredCorr.entry?.id ?? ""],
        },
      });
      expect(repairOk.statusCode).toBe(200);
      const repairedPayload = parseEditMutationResponseV1(repairOk.json());
      expect(repairedPayload.workBlock?.label).toBe("Anchored legacy work");
      expect(repairedPayload.workBlock?.evidenceFingerprint).not.toBeNull();
      expect(repo.listDeviceState("workstation-alpha").entries).toHaveLength(0);

      // Server logs NEVER contain private block notes!
      expect(logChunks.join("")).not.toContain("SUPER_PRIVATE_WORK_BLOCK_NOTE_999");
      expect(logChunks.join("")).not.toContain("PRIVATE_REPAIRED_NOTE_777");
    } finally {
      await app.close();
      await fakeAw.close();
    }
  });

  it("maintains full Work Block lifecycle, contract validation, and Undo parity in Demo client", async () => {
    const demo = createDemoClient({ sampleRules: false });
    const session = await demo.getSession();

    // Contract validation parity: one-sided resize and inherit+non-null ID rejected with 400
    await expect(
      demo.createWorkBlock(
        {
          deviceId: "workstation-alpha",
          start: "2026-03-09T13:00:00.000Z",
          end: "2026-03-09T15:00:00.000Z",
          label: "Bad",
          note: "",
          projectMode: "inherit",
          projectId: "proj-atlas",
          categoryMode: "inherit",
          categoryId: null,
          hidden: false,
        },
        session.csrfToken,
      ),
    ).rejects.toThrow(/projectId must be null/i);

    const res = await demo.createWorkBlock(
      {
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T15:00:00.000Z",
        label: "Demo sprint",
        note: "Demo private note",
        projectMode: "manual",
        projectId: "proj-atlas",
        categoryMode: "manual",
        categoryId: "cat-development",
        hidden: false,
      },
      session.csrfToken,
    );
    const blkId = res.workBlock?.id;
    if (!blkId) throw new Error("Expected Demo block id");
    expect(res.workBlock?.label).toBe("Demo sprint");

    // One-sided resize rejected in Demo just like live server!
    await expect(
      demo.updateWorkBlock(blkId, { start: "2026-03-09T13:10:00.000Z" }, session.csrfToken),
    ).rejects.toThrow(/Both start and end/i);

    // Hide + restore via restoreSpan + Undo
    await demo.updateWorkBlock(blkId, { hidden: true }, session.csrfToken);
    await demo.restoreSpan(
      { deviceId: "workstation-alpha", hiddenSpanId: blkId },
      session.csrfToken,
    );
    const afterRestore = await demo.getEditedTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-09",
    });
    expect(afterRestore.edited.workBlocks?.[0]?.hidden).toBe(false);

    // Split + merge (verifying explicit visibility & note preservation) + convert + Undo
    await demo.splitWorkBlock(
      blkId,
      { splitAt: "2026-03-09T14:00:00.000Z", secondLabel: "Part 2", secondNote: "Second note" },
      session.csrfToken,
    );
    const afterSplit = await demo.getEditedTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-09",
    });
    expect(afterSplit.edited.workBlocks).toHaveLength(2);
    const secondId = afterSplit.edited.workBlocks?.[1]?.id;
    if (!secondId) throw new Error("Expected second split block");

    // Atomic batchAssign with updateWorkBlock + entryUpdates
    const manual = await demo.createEntry(
      {
        deviceId: "workstation-alpha",
        label: "Demo call",
        start: "2026-03-09T13:05:00.000Z",
        end: "2026-03-09T13:15:00.000Z",
        projectId: null,
        categoryId: null,
      },
      session.csrfToken,
    );
    const manualId = manual.entry?.id;
    if (!manualId) throw new Error("Expected manual entry");
    await demo.batchAssign(
      {
        deviceId: "workstation-alpha",
        ranges: [],
        entryUpdates: [{ entryId: manualId, categoryId: "cat-research" }],
        updateWorkBlock: {
          blockId: blkId,
          categoryMode: "manual",
          categoryId: "cat-research",
        },
      },
      session.csrfToken,
    );
    const afterBatch = await demo.getEditedTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-09",
    });
    expect(afterBatch.edited.entries.find((e) => e.id === manualId)?.categoryId).toBe("cat-research");
    expect(afterBatch.edited.workBlocks?.find((b) => b.id === blkId)?.categoryId).toBe("cat-research");

    // Merge preserves both notes
    const merged = await demo.mergeWorkBlocks(
      {
        deviceId: "workstation-alpha",
        firstBlockId: blkId,
        secondBlockId: secondId,
      },
      session.csrfToken,
    );
    expect(merged.workBlock?.note).toBe("Demo private note\n\nSecond note");

    // Convert to claimed entry and Undo
    await demo.deleteEntry(manualId, {}, session.csrfToken);
    const converted = await demo.convertWorkBlockToEntry(
      blkId,
      { label: "Claimed demo sprint" },
      session.csrfToken,
    );
    expect(converted.entry?.kind).toBe("manual");
    await demo.undoLatest({}, session.csrfToken);
    const afterConvUndo = await demo.getEditedTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-09",
    });
    expect(afterConvUndo.edited.workBlocks).toHaveLength(1);
  });
});
