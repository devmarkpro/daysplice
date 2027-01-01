import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";
import {
  EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  parseEditMutationResponseV1,
  parseEditedTimelineResponseV1,
} from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import {
  createInMemoryTimelineRepository,
  createSqliteTimelineRepository,
  type TimelineStorageRepository,
} from "../../src/server/storage/index.ts";
import { startFakeActivityWatch } from "../helpers/fakeActivityWatch.ts";

const tempDirs: string[] = [];
const openRepos: TimelineStorageRepository[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-batch-assign-"));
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

describe("atomic batch session & multi-interval assignment storage + API (#88)", () => {
  it("persists multi-range overrides + entry updates atomically in SQLite across restart and reverses everything in one Undo", async () => {
    const dataDir = createTempDir();
    const repo = await createSqliteTimelineRepository({ dataDir });
    openRepos.push(repo);

    const projA = repo.createProject({ name: "Atlas", color: "teal" }).project;
    const projB = repo.createProject({ name: "Orbit", color: "indigo" }).project;
    if (!projA || !projB) throw new Error("Expected test projects to be created");

    // Seed an existing override and a saved manual entry
    repo.setSpanFieldOverride({
      deviceId: "dev-1",
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      project: { mode: "manual", value: projA.id },
    });
    const entry = repo.createEntry({
      deviceId: "dev-1",
      label: "Sprint review",
      start: "2026-03-09T10:00:00.000Z",
      end: "2026-03-09T10:30:00.000Z",
      projectId: projA.id,
      categoryId: null,
    }).entry;
    if (!entry) throw new Error("Expected test entry to be created");
    const revBeforeBatch = repo.getState().currentRevision;

    // Single atomic batch: trims/updates override, adds second range, AND updates saved entry
    const batchRes = repo.batchAssign({
      deviceId: "dev-1",
      expectedRevision: revBeforeBatch,
      ranges: [
        {
          start: "2026-03-09T09:10:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
          project: { mode: "manual", value: projB.id },
          category: { mode: "manual", value: "cat-development" },
        },
        {
          start: "2026-03-09T11:00:00.000Z",
          end: "2026-03-09T11:15:00.000Z",
          category: { mode: "manual", value: "cat-research" },
        },
      ],
      entryUpdates: [
        {
          entryId: entry.id,
          projectId: projB.id,
          categoryId: "cat-meeting",
        },
      ],
    });
    expect(batchRes.operation).toBe("batch-assign");
    expect(batchRes.revision).toBe(revBeforeBatch + 1);
    expect(batchRes.affectedEntryIds).toEqual([entry.id]);
    expect(repo.listRevisions(5).revisions[0]?.operation).toBe("batch-assign");

    // Reject >200 ranges cleanly without writing anything
    const tooManyRanges = Array.from({ length: 201 }, (_, idx) => ({
      start: new Date(Date.parse("2026-03-09T12:00:00.000Z") + idx * 1000).toISOString(),
      end: new Date(Date.parse("2026-03-09T12:00:00.000Z") + (idx + 1) * 1000).toISOString(),
      category: { mode: "manual" as const, value: "cat-development" },
    }));
    expect(() =>
      repo.batchAssign({
        deviceId: "dev-1",
        ranges: tooManyRanges,
      }),
    ).toThrow(/at most 200 ranges/i);

    // Close and reopen SQLite -> persisted cleanly
    repo.close();
    const reopened = await createSqliteTimelineRepository({ dataDir });
    openRepos.push(reopened);
    const afterState = reopened.listDeviceState("dev-1");
    expect(afterState.entries[0]?.projectId).toBe(projB.id);
    expect(afterState.entries[0]?.categoryId).toBe("cat-meeting");
    expect(afterState.fieldOverrides.length).toBeGreaterThanOrEqual(3);

    // Single Undo restores original override AND original entry atomically
    reopened.undoLatest();
    const undoneState = reopened.listDeviceState("dev-1");
    expect(undoneState.entries[0]?.projectId).toBe(projA.id);
    expect(undoneState.entries[0]?.categoryId).toBeNull();
    expect(undoneState.fieldOverrides).toHaveLength(1);
    expect(undoneState.fieldOverrides[0]).toMatchObject({
      start: "2026-03-09T09:00:00.000Z",
      end: "2026-03-09T09:20:00.000Z",
      projectId: projA.id,
      categoryOverridden: false,
    });

    // Cross-device entry rejection + zero partial writes on mid-batch validation failure in SQLite
    const otherDevEntry = reopened.createEntry({
      deviceId: "dev-other",
      label: "Other laptop meeting",
      start: "2026-03-09T12:00:00.000Z",
      end: "2026-03-09T12:30:00.000Z",
    }).entry;
    if (!otherDevEntry) throw new Error("Expected cross-device entry");
    const revBeforeFail = reopened.getState().currentRevision;

    expect(() =>
      reopened.batchAssign({
        deviceId: "dev-1",
        ranges: [
          {
            start: "2026-03-09T15:00:00.000Z",
            end: "2026-03-09T15:30:00.000Z",
            project: { mode: "manual", value: projB.id },
          },
        ],
        entryUpdates: [{ entryId: otherDevEntry.id, projectId: projB.id }],
      }),
    ).toThrow(/not found on device/i);
    expect(reopened.getState().currentRevision).toBe(revBeforeFail);
    expect(reopened.listDeviceState("dev-1").fieldOverrides).toHaveLength(1);
    expect(reopened.listDeviceState("dev-other").entries[0]?.projectId ?? null).toBeNull();

    // Valid range #1 followed by unknown project on range #2 -> zero partial writes
    expect(() =>
      reopened.batchAssign({
        deviceId: "dev-1",
        ranges: [
          {
            start: "2026-03-09T15:00:00.000Z",
            end: "2026-03-09T15:30:00.000Z",
            project: { mode: "manual", value: projB.id },
          },
          {
            start: "2026-03-09T16:00:00.000Z",
            end: "2026-03-09T16:30:00.000Z",
            project: { mode: "manual", value: "proj-does-not-exist" },
          },
        ],
      }),
    ).toThrow();
    expect(reopened.getState().currentRevision).toBe(revBeforeFail);
    expect(reopened.listDeviceState("dev-1").fieldOverrides).toHaveLength(1);
  });

  it("enforces UI session auth, CSRF, stale revision rejection, and Observed immutability on POST /api/v1/edits/batch-assign", async () => {
    const fakeAw = await startFakeActivityWatch();
    const repo = createInMemoryTimelineRepository();
    openRepos.push(repo);
    const proj = repo.createProject({ name: "Atlas", color: "teal" }).project;
    if (!proj) throw new Error("Expected test project to be created");

    const config = resolveServerConfig({
      serveClient: false,
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "America/New_York",
    });
    const uiSessions = createUiSessionManager();
    const issued = uiSessions.issueSession();
    const app = await createApp(config, {
      timelineRepository: repo,
      uiSessionManager: uiSessions,
    });

    try {
      const baseHeaders = {
        host: "127.0.0.1:43110",
        origin: "http://127.0.0.1:43110",
      };
      const cookieHeader = `daysplice_ui_session=${issued.session.sessionId}`;
      const csrfToken = issued.session.csrfToken;

      // Anonymous request rejected (401)
      const anonRes = await app.inject({
        method: "POST",
        url: EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
        headers: baseHeaders,
        payload: {
          deviceId: "workstation-alpha",
          ranges: [
            {
              start: "2026-03-09T13:00:00.000Z",
              end: "2026-03-09T14:00:00.000Z",
              category: { mode: "manual", value: "cat-development" },
            },
          ],
        },
      });
      expect(anonRes.statusCode).toBe(401);

      // Missing CSRF rejected (401)
      const noCsrfRes = await app.inject({
        method: "POST",
        url: EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
        headers: { ...baseHeaders, cookie: cookieHeader },
        payload: {
          deviceId: "workstation-alpha",
          ranges: [
            {
              start: "2026-03-09T13:00:00.000Z",
              end: "2026-03-09T14:00:00.000Z",
              category: { mode: "manual", value: "cat-development" },
            },
          ],
        },
      });
      expect(noCsrfRes.statusCode).toBe(401);

      // Stale expectedRevision rejected cleanly (409) without partial writes
      const staleRes = await app.inject({
        method: "POST",
        url: EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
        headers: { ...baseHeaders, cookie: cookieHeader, "x-daysplice-csrf": csrfToken },
        payload: {
          deviceId: "workstation-alpha",
          expectedRevision: 999,
          ranges: [
            {
              start: "2026-03-09T13:00:00.000Z",
              end: "2026-03-09T14:00:00.000Z",
              project: { mode: "manual", value: proj.id },
            },
          ],
        },
      });
      expect(staleRes.statusCode).toBe(409);
      expect(repo.listDeviceState("workstation-alpha").fieldOverrides).toHaveLength(0);

      // Capture baseline idle & unknown totals before batch assignment
      const baselineRes = await app.inject({
        method: "GET",
        url: `${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
      });
      const baseline = parseEditedTimelineResponseV1(baselineRes.json());

      // Valid batch assignment across two runs applies cleanly and keeps Observed + idle/unknown untouched
      const okRes = await app.inject({
        method: "POST",
        url: EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
        headers: { ...baseHeaders, cookie: cookieHeader, "x-daysplice-csrf": csrfToken },
        payload: {
          deviceId: "workstation-alpha",
          expectedRevision: repo.getState().currentRevision,
          ranges: [
            {
              start: "2026-03-09T13:00:00.000Z",
              end: "2026-03-09T14:30:00.000Z",
              project: { mode: "manual", value: proj.id },
              category: { mode: "manual", value: "cat-research" },
            },
            {
              start: "2026-03-09T14:30:00.000Z",
              end: "2026-03-09T16:00:00.000Z",
              project: { mode: "manual", value: proj.id },
              category: { mode: "manual", value: "cat-research" },
            },
          ],
        },
      });
      expect(okRes.statusCode).toBe(200);
      const parsed = parseEditMutationResponseV1(okRes.json());
      expect(parsed.operation).toBe("batch-assign");

      const timelineRes = await app.inject({
        method: "GET",
        url: `${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
      });
      const timeline = parseEditedTimelineResponseV1(timelineRes.json());
      const editedActive = timeline.edited.spans.filter(
        (s): s is Extract<(typeof timeline.edited.spans)[number], { readonly kind: "active" }> =>
          s.kind === "active" &&
          s.start >= "2026-03-09T13:00:00.000Z" &&
          s.end <= "2026-03-09T16:00:00.000Z",
      );
      expect(editedActive.length).toBeGreaterThan(0);
      expect(editedActive.every((s) => s.projectId === proj.id && s.categoryId === "cat-research")).toBe(true);
      expect(timeline.edited.totals.manualEntryMs).toBe(0);
      expect(timeline.edited.totals.idleMs).toBe(baseline.edited.totals.idleMs);
      expect(timeline.edited.totals.unknownMs).toBe(baseline.edited.totals.unknownMs);
      expect(timeline.observed.totals).toEqual(baseline.observed.totals);
      expect(timeline.observed.spans.every((s) => s.kind !== "active" || s.projectId !== proj.id)).toBe(true);

      // Batch reset to automatic via { mode: "automatic" } clears overrides cleanly in one revision
      const resetRes = await app.inject({
        method: "POST",
        url: EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
        headers: { ...baseHeaders, cookie: cookieHeader, "x-daysplice-csrf": csrfToken },
        payload: {
          deviceId: "workstation-alpha",
          expectedRevision: repo.getState().currentRevision,
          ranges: [
            {
              start: "2026-03-09T13:00:00.000Z",
              end: "2026-03-09T16:00:00.000Z",
              project: { mode: "automatic" },
              category: { mode: "automatic" },
            },
          ],
        },
      });
      expect(resetRes.statusCode).toBe(200);
      expect(repo.listDeviceState("workstation-alpha").fieldOverrides).toHaveLength(0);

      // Single undo reverses reset (restores prior batch overrides), second undo clears back to baseline
      const undoResetRes = await app.inject({
        method: "POST",
        url: EDIT_UNDO_ENDPOINT_PATH,
        headers: { ...baseHeaders, cookie: cookieHeader, "x-daysplice-csrf": csrfToken },
        payload: {},
      });
      expect(undoResetRes.statusCode).toBe(200);
      expect(repo.listDeviceState("workstation-alpha").fieldOverrides.length).toBeGreaterThan(0);

      const undoRes = await app.inject({
        method: "POST",
        url: EDIT_UNDO_ENDPOINT_PATH,
        headers: { ...baseHeaders, cookie: cookieHeader, "x-daysplice-csrf": csrfToken },
        payload: {},
      });
      expect(undoRes.statusCode).toBe(200);
      expect(repo.listDeviceState("workstation-alpha").fieldOverrides).toHaveLength(0);
    } finally {
      await app.close();
      await fakeAw.close();
    }
  });

  it("supports atomic batchAssign and single-step Undo in Demo client parity", async () => {
    const demo = createDemoClient({ sampleRules: false });
    const session = await demo.getSession();
    const res = await demo.batchAssign(
      {
        deviceId: "workstation-alpha",
        ranges: [
          {
            start: "2026-03-09T13:00:00.000Z",
            end: "2026-03-09T16:00:00.000Z",
            project: { mode: "manual", value: "proj-atlas" },
            category: { mode: "manual", value: "cat-development" },
          },
        ],
        entryUpdates: [],
      },
      session.csrfToken,
    );
    expect(res.operation).toBe("batch-assign");
    const after = await demo.getEditedTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-09",
    });
    const assigned = after.edited.spans.filter(
      (s): s is Extract<(typeof after.edited.spans)[number], { readonly kind: "active" }> =>
        s.kind === "active" &&
        s.start >= "2026-03-09T13:00:00.000Z" &&
        s.end <= "2026-03-09T16:00:00.000Z",
    );
    expect(assigned.length).toBeGreaterThan(0);
    expect(assigned.every((s) => s.projectId === "proj-atlas" && s.categoryId === "cat-development")).toBe(true);

    await demo.undoLatest({}, session.csrfToken);
    const undone = await demo.getEditedTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-09",
    });
    expect(undone.edited.fieldOverrides ?? []).toHaveLength(0);
  });
});
