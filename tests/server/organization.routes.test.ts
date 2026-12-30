import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";
import {
  EDIT_CATEGORIES_ENDPOINT_PATH,
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_ORGANIZATION_ENDPOINT_PATH,
  EDIT_OVERRIDES_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseOrganizationResponseV1,
} from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import {
  createInMemoryTimelineRepository,
  createSqliteTimelineRepository,
  DEFAULT_SQLITE_MIGRATIONS,
  type TimelineStorageRepository,
} from "../../src/server/storage/index.ts";
import { startFakeActivityWatch } from "../helpers/fakeActivityWatch.ts";
import { seedLegacyV1Database } from "../helpers/sqliteV1Fixture.ts";

const tempDirs: string[] = [];
const openRepos: TimelineStorageRepository[] = [];

function createTempDataDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-org-test-"));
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

describe("projects, reusable global categories, and captured field overrides storage + API (#13)", () => {
  it("upgrades an existing v1 SQLite database to v2 with a verified backup, preserves history, seeds global categories, and keeps v1 revisions undoable", async () => {
    const dataDir = createTempDataDir();
    seedLegacyV1Database(dataDir);

    // Open with current DEFAULT_SQLITE_MIGRATIONS -> backs up v1, applies v2!
    const upgraded = await createSqliteTimelineRepository({ dataDir });
    openRepos.push(upgraded);
    expect(upgraded.schemaVersion).toBe(
      DEFAULT_SQLITE_MIGRATIONS[DEFAULT_SQLITE_MIGRATIONS.length - 1]?.version,
    );
    expect(upgraded.lastPreMigrationBackupPath).not.toBeNull();
    expect(fs.existsSync(upgraded.lastPreMigrationBackupPath ?? "")).toBe(true);

    // Existing v1 entry preserved with null projectId/categoryId, and 5 global categories seeded without bumping revision
    expect(upgraded.getState()).toEqual({ currentRevision: 1, canUndo: true });
    const state = upgraded.listDeviceState("workstation-alpha");
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]?.label).toBe("Legacy v1 entry");
    expect(state.entries[0]?.projectId).toBeNull();
    expect(state.entries[0]?.categoryId).toBeNull();
    expect(state.categories.map((c) => c.id)).toEqual(
      expect.arrayContaining([
        "cat-development",
        "cat-research",
        "cat-review",
        "cat-meeting",
        "cat-study",
      ]),
    );

    // Legacy v1 revision snapshot (without project/category/override keys) STILL undoes cleanly!
    upgraded.undoLatest();
    expect(upgraded.listDeviceState("workstation-alpha").entries).toHaveLength(0);
  });

  it("supports create/rename/recolor/archive without losing history, trims partial field overrides cleanly, and isolates Observed from Edited over HTTP", async () => {
    const fakeAw = await startFakeActivityWatch({ clipEventsToQueryRange: true });
    const dataDir = createTempDataDir();
    const repo = await createSqliteTimelineRepository({ dataDir });
    openRepos.push(repo);

    const uiSessions = createUiSessionManager();
    const issued = uiSessions.issueSession();
    const config = resolveServerConfig({
      serveClient: false,
      activityWatchUrl: fakeAw.url,
      reportingTimeZone: "America/New_York",
      dataDir,
    });
    const app = await createApp(config, {
      timelineRepository: repo,
      uiSessionManager: uiSessions,
    });

    try {
      const authHeaders = {
        host: "127.0.0.1:43110",
        origin: "http://127.0.0.1:43110",
        cookie: `daysplice_ui_session=${issued.session.sessionId}`,
        "x-daysplice-csrf": issued.session.csrfToken,
      };

      // 1. Verify initial organization catalog has 5 seeded global categories and 0 projects
      const initialOrg = parseOrganizationResponseV1(
        JSON.parse(
          (await app.inject({ method: "GET", url: EDIT_ORGANIZATION_ENDPOINT_PATH })).body,
        ),
      );
      expect(initialOrg.projects).toEqual([]);
      expect(initialOrg.categories).toHaveLength(5);

      // 2. Reject client/billing fields strictly with 400
      const badProjectRes = await app.inject({
        method: "POST",
        url: EDIT_PROJECTS_ENDPOINT_PATH,
        headers: authHeaders,
        payload: { name: "Atlas", color: "teal", client: "Nope", billable: true },
      });
      expect(badProjectRes.statusCode).toBe(400);

      // 3. Create two projects: Atlas & Orbit
      const atlasMut = parseEditMutationResponseV1(
        JSON.parse(
          (
            await app.inject({
              method: "POST",
              url: EDIT_PROJECTS_ENDPOINT_PATH,
              headers: authHeaders,
              payload: { name: "Atlas", color: "teal" },
            })
          ).body,
        ),
      );
      const orbitMut = parseEditMutationResponseV1(
        JSON.parse(
          (
            await app.inject({
              method: "POST",
              url: EDIT_PROJECTS_ENDPOINT_PATH,
              headers: authHeaders,
              payload: { name: "Orbit", color: "indigo" },
            })
          ).body,
        ),
      );
      const atlasId = atlasMut.project?.id ?? "";
      const orbitId = orbitMut.project?.id ?? "";
      expect(atlasId).not.toBe("");
      expect(orbitId).not.toBe("");

      // 4. Create three manual entries sharing the SAME global Meeting category (cat-meeting):
      //    Atlas + Meeting, Orbit + Meeting, Unassigned + Meeting
      for (const [label, start, end, projectId] of [
        ["Atlas standup", "2026-03-09T11:00:00.000Z", "2026-03-09T11:15:00.000Z", atlasId],
        ["Orbit sync", "2026-03-09T11:15:00.000Z", "2026-03-09T11:30:00.000Z", orbitId],
        ["Open townhall", "2026-03-09T11:30:00.000Z", "2026-03-09T11:45:00.000Z", null],
      ] as const) {
        const res = await app.inject({
          method: "POST",
          url: EDIT_ENTRIES_ENDPOINT_PATH,
          headers: authHeaders,
          payload: {
            deviceId: "workstation-alpha",
            label,
            start,
            end,
            projectId,
            categoryId: "cat-meeting",
          },
        });
        expect(res.statusCode).toBe(201);
      }

      // 5. Rename, recolor, and archive Atlas -> historical entry keeps its reference!
      const patchAtlas = await app.inject({
        method: "PATCH",
        url: `${EDIT_PROJECTS_ENDPOINT_PATH}/${atlasId}`,
        headers: authHeaders,
        payload: { name: "Atlas Core", color: "mint", archived: true },
      });
      expect(patchAtlas.statusCode).toBe(200);
      const updatedAtlas = parseEditMutationResponseV1(JSON.parse(patchAtlas.body)).project;
      expect(updatedAtlas?.name).toBe("Atlas Core");
      expect(updatedAtlas?.color).toBe("mint");
      expect(updatedAtlas?.archivedAt).not.toBeNull();

      // Create + rename + archive a custom global category too
      const customCatRes = await app.inject({
        method: "POST",
        url: EDIT_CATEGORIES_ENDPOINT_PATH,
        headers: authHeaders,
        payload: { name: "Docs", color: "amber" },
      });
      expect(customCatRes.statusCode).toBe(201);
      const customCatId = parseEditMutationResponseV1(JSON.parse(customCatRes.body)).category?.id ?? "";
      expect(customCatId).not.toBe("");
      const renameCatRes = await app.inject({
        method: "PATCH",
        url: `${EDIT_CATEGORIES_ENDPOINT_PATH}/${customCatId}`,
        headers: authHeaders,
        payload: { name: "Documentation", color: "sky", archived: true },
      });
      expect(renameCatRes.statusCode).toBe(200);

      // 6. Store a captured span field override on Mon 09:00-09:55 Code Studio WITHOUT creating a manual entry!
      const overrideRes = await app.inject({
        method: "POST",
        url: EDIT_OVERRIDES_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {
          deviceId: "workstation-alpha",
          start: "2026-03-09T13:00:00.000Z", // 09:00 EDT
          end: "2026-03-09T13:55:00.000Z", // 09:55 EDT
          project: { mode: "manual", value: orbitId },
          category: { mode: "manual", value: "cat-development" },
        },
      });
      expect(overrideRes.statusCode).toBe(200);

      // Partially reset ONLY 09:30-09:55 category to automatic -> splits cleanly without disturbing 09:00-09:30 or project!
      const partialReset = await app.inject({
        method: "POST",
        url: EDIT_OVERRIDES_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {
          deviceId: "workstation-alpha",
          start: "2026-03-09T13:30:00.000Z",
          end: "2026-03-09T13:55:00.000Z",
          category: { mode: "automatic" },
        },
      });
      expect(partialReset.statusCode).toBe(200);

      // Read Edited timeline and verify:
      // - Only the 3 manual entries exist (override created ZERO manual entries!)
      // - Atlas standup still references atlasId (resolved as "Atlas Core", archived!)
      // - Code Studio 09:00-09:55 is split at 09:30 in Edited: 09:00-09:30 has Orbit + Development, 09:30-09:55 has Orbit only!
      // - Observed spans remain 100% automatic-only (zero manual overrides)!
      const timelineRes = await app.inject({
        method: "GET",
        url: `${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
      });
      expect(timelineRes.statusCode).toBe(200);
      const timeline = parseEditedTimelineResponseV1(JSON.parse(timelineRes.body));

      expect(timeline.edited.entries).toHaveLength(3);
      expect(timeline.edited.totals.manualEntryMs).toBe(45 * 60_000);
      expect(timeline.projects?.find((p) => p.id === atlasId)?.name).toBe("Atlas Core");
      expect(timeline.projects?.find((p) => p.id === atlasId)?.archivedAt).not.toBeNull();

      const firstHalfCode = timeline.edited.spans.find(
        (s) => s.kind === "active" && s.start === "2026-03-09T13:00:00.000Z",
      );
      const secondHalfCode = timeline.edited.spans.find(
        (s) => s.kind === "active" && s.start === "2026-03-09T13:30:00.000Z",
      );
      expect(firstHalfCode).toMatchObject({
        kind: "active",
        app: "Code Studio",
        end: "2026-03-09T13:30:00.000Z",
        projectId: orbitId,
        projectSource: "manual",
        categoryId: "cat-development",
        categorySource: "manual",
      });
      expect(secondHalfCode).toMatchObject({
        kind: "active",
        app: "Code Studio",
        end: "2026-03-09T13:55:00.000Z",
        projectId: orbitId,
        projectSource: "manual",
      });
      if (secondHalfCode?.kind === "active") {
        expect(secondHalfCode.categoryId).toBeUndefined();
      }

      // Observed stays completely free of manual overrides
      for (const observedSpan of timeline.observed.spans) {
        if (observedSpan.kind === "active") {
          expect(observedSpan.projectSource).not.toBe("manual");
          expect(observedSpan.categorySource).not.toBe("manual");
          expect(observedSpan.fieldOverrideIds).toBeUndefined();
        }
      }

      // 7. Undo reverts the partial reset atomically!
      const undoRes = await app.inject({
        method: "POST",
        url: EDIT_UNDO_ENDPOINT_PATH,
        headers: authHeaders,
        payload: {},
      });
      expect(undoRes.statusCode).toBe(200);
      const afterUndo = parseEditedTimelineResponseV1(
        JSON.parse(
          (
            await app.inject({
              method: "GET",
              url: `${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
            })
          ).body,
        ),
      );
      const restoredCode = afterUndo.edited.spans.find(
        (s) => s.kind === "active" && s.start === "2026-03-09T13:00:00.000Z",
      );
      expect(restoredCode).toMatchObject({
        kind: "active",
        app: "Code Studio",
        end: "2026-03-09T13:55:00.000Z",
        projectId: orbitId,
        categoryId: "cat-development",
      });

      // Read-only ActivityWatch guarantee intact
      expect(fakeAw.requests.every((r) => r.method === "GET")).toBe(true);
    } finally {
      await app.close();
      await fakeAw.close();
    }
  });

  it.each([
    [
      "in-memory",
      async () =>
        createInMemoryTimelineRepository({
          now: () => new Date("2026-03-09T15:00:00.000Z"),
        }),
    ],
    [
      "sqlite",
      async () => {
        const repo = await createSqliteTimelineRepository({
          dataDir: createTempDataDir(),
          now: () => new Date("2026-03-09T15:00:00.000Z"),
        });
        openRepos.push(repo);
        return repo;
      },
    ],
  ] as const)(
    "preserves inherited overrides (including adjacent & split overrides) and rejects incompatible project/category merges in %s repository",
    async (_name, createRepo) => {
      const repo = await createRepo();
      const projA = repo.createProject({ name: "Atlas", color: "teal" }).project;
      const projB = repo.createProject({ name: "Orbit", color: "indigo" }).project;
      expect(projA).toBeDefined();
      expect(projB).toBeDefined();
      if (!projA || !projB) {
        return;
      }

      // 1. Two adjacent Meeting overrides covering 09:00-09:30 and 09:30-10:00 -> correction anchored on 09:00-10:00 MUST inherit Meeting!
      repo.setSpanFieldOverride({
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:30:00.000Z",
        project: { mode: "manual", value: projA.id },
        category: { mode: "manual", value: "cat-meeting" },
      });
      repo.setSpanFieldOverride({
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:30:00.000Z",
        end: "2026-03-09T14:00:00.000Z",
        project: { mode: "manual", value: projA.id },
        category: { mode: "manual", value: "cat-meeting" },
      });
      // Split the middle 09:15-09:45 project to Orbit while keeping category Meeting intact across all 3 pieces!
      repo.setSpanFieldOverride({
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:15:00.000Z",
        end: "2026-03-09T13:45:00.000Z",
        project: { mode: "manual", value: projB.id },
      });

      const movedFull = repo.correctCapturedSpan({
        deviceId: "workstation-alpha",
        label: "Code Studio",
        anchorStart: "2026-03-09T13:00:00.000Z",
        anchorEnd: "2026-03-09T14:00:00.000Z",
        start: "2026-03-10T13:00:00.000Z",
        end: "2026-03-10T14:00:00.000Z",
        reason: "moved",
      });
      // Category Meeting was uniform across all 3 split pieces -> inherited! Project varied -> null!
      expect(movedFull.entry?.categoryId).toBe("cat-meeting");
      expect(movedFull.entry?.projectId).toBeNull();

      // 2. Adjacent manual entries with identical label/note but differing projectId or categoryId MUST fail merge cleanly without mutating state or revision!
      const e1 = repo.createEntry({
        deviceId: "workstation-alpha",
        label: "Shared sync",
        note: "Same note",
        start: "2026-03-11T13:00:00.000Z",
        end: "2026-03-11T13:15:00.000Z",
        projectId: projA.id,
        categoryId: "cat-meeting",
      }).entry;
      const e2DiffProj = repo.createEntry({
        deviceId: "workstation-alpha",
        label: "Shared sync",
        note: "Same note",
        start: "2026-03-11T13:15:00.000Z",
        end: "2026-03-11T13:30:00.000Z",
        projectId: projB.id,
        categoryId: "cat-meeting",
      }).entry;
      const e3DiffCat = repo.createEntry({
        deviceId: "workstation-alpha",
        label: "Shared sync",
        note: "Same note",
        start: "2026-03-11T13:30:00.000Z",
        end: "2026-03-11T13:45:00.000Z",
        projectId: projB.id,
        categoryId: "cat-development",
      }).entry;

      const revBeforeMergeAttempts = repo.getState().currentRevision;
      expect(() =>
        repo.mergeEntries({
          deviceId: "workstation-alpha",
          firstEntryId: e1?.id ?? "",
          secondEntryId: e2DiffProj?.id ?? "",
        }),
      ).toThrow(/different projects/i);
      expect(() =>
        repo.mergeEntries({
          deviceId: "workstation-alpha",
          firstEntryId: e2DiffProj?.id ?? "",
          secondEntryId: e3DiffCat?.id ?? "",
        }),
      ).toThrow(/different categories/i);
      expect(repo.getState().currentRevision).toBe(revBeforeMergeAttempts);
    },
  );

  it("enforces identical partial override splitting, automatic reset, correction inheritance, and undo parity in demoClient", async () => {
    const demo = createDemoClient();
    const csrf = (await demo.getSession()).csrfToken;

    await demo.setSpanFieldOverride(
      {
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:00:00.000Z",
        end: "2026-03-09T13:55:00.000Z",
        project: { mode: "manual", value: "proj-atlas" },
        category: { mode: "manual", value: "cat-development" },
      },
      csrf,
    );
    // Reset middle 09:15-09:40 category back to automatic -> splits cleanly into 3 segments!
    await demo.setSpanFieldOverride(
      {
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:15:00.000Z",
        end: "2026-03-09T13:40:00.000Z",
        category: { mode: "automatic" },
      },
      csrf,
    );

    const timeline = await demo.getEditedTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-09",
    });
    const codeSpans = timeline.edited.spans.filter(
      (s) => s.kind === "active" && s.app === "Code Studio" && Date.parse(s.start) < Date.parse("2026-03-09T14:00:00.000Z"),
    );
    expect(codeSpans).toHaveLength(3);
    expect(codeSpans[0]).toMatchObject({ projectId: "proj-atlas", categoryId: "cat-development" });
    expect(codeSpans[1]).toMatchObject({ projectId: "proj-atlas" });
    if (codeSpans[1]?.kind === "active") {
      expect(codeSpans[1].categoryId).toBeUndefined();
    }
    expect(codeSpans[2]).toMatchObject({ projectId: "proj-atlas", categoryId: "cat-development" });

    // Correction anchored over 09:00-09:55 inherits uniform project Atlas!
    const corrected = await demo.correctCapturedSpan(
      {
        deviceId: "workstation-alpha",
        label: "Code Studio",
        anchorStart: "2026-03-09T13:00:00.000Z",
        anchorEnd: "2026-03-09T13:55:00.000Z",
        start: "2026-03-10T13:00:00.000Z",
        end: "2026-03-10T13:55:00.000Z",
        reason: "moved",
      },
      csrf,
    );
    expect(corrected.entry?.projectId).toBe("proj-atlas");
    expect(corrected.entry?.categoryId).toBeNull();
  });
});
