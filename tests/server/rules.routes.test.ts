import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { createDayspliceClient } from "../../src/client/api/index.ts";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";
import {
  EDIT_OVERRIDES_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_RULES_ENDPOINT_PATH,
  EDIT_RULES_PREVIEW_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  parseEditedTimelineResponseV1,
  parseRulesPreviewResponseV1,
  parseRulesResponseV1,
  parseTimelineResponseV1,
  TIMELINE_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { createUiSessionManager } from "../../src/server/auth/index.ts";
import { createDayspliceService } from "../../src/server/service.ts";
import {
  createInMemoryTimelineRepository,
  createSqliteTimelineRepository,
  DEFAULT_SQLITE_MIGRATIONS,
} from "../../src/server/storage/index.ts";
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-rules-routes-");
const { createTempDir, createFakeAw } = harness;

afterEach(async () => {
  await harness.cleanup();
});

function seedLegacyV2Database(dataDir: string): { readonly atlasId: string } {
  const dbPath = path.join(dataDir, "daysplice.sqlite");
  const db = new DatabaseSync(dbPath);
  try {
    for (const migration of DEFAULT_SQLITE_MIGRATIONS.filter((m) => m.version <= 2)) {
      db.exec(migration.sql);
      db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
      ).run(migration.version, migration.name, "2026-03-09T08:00:00.000Z");
    }
    const atlasId = "proj-legacy-atlas";
    db.prepare(
      "INSERT INTO projects (id, name, color, archived_at, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)",
    ).run(atlasId, "Atlas", "teal", "2026-03-09T08:00:00.000Z", "2026-03-09T08:00:00.000Z");
    db.prepare(
      `INSERT INTO span_field_overrides (
        id, device_id, start_iso, end_iso, start_ms, end_ms,
        project_overridden, project_id, category_overridden, category_id,
        source_anchors_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0, NULL, 1, ?, '[]', ?, ?)`,
    ).run(
      "ovr-legacy-1",
      "dev-a",
      "2026-03-09T09:00:00.000Z",
      "2026-03-09T09:30:00.000Z",
      Date.parse("2026-03-09T09:00:00.000Z"),
      Date.parse("2026-03-09T09:30:00.000Z"),
      "cat-review",
      "2026-03-09T08:05:00.000Z",
      "2026-03-09T08:05:00.000Z",
    );
    return { atlasId };
  } finally {
    db.close();
  }
}

describe("Assignment rules storage v3 migration, read-only preview, read-time evaluation, and undo (#15)", () => {
  it("upgrades a v2 SQLite database to v3 with verified backup, persists rules across reopen, and undoes ruleset replacement while preserving manual overrides", async () => {
    const dataDir = createTempDir();
    const { atlasId } = seedLegacyV2Database(dataDir);

    // Upgrade v2 -> v3 creates backup and exposes assignment_rules table
    const repoV3 = await createSqliteTimelineRepository({ dataDir });
    try {
      expect(repoV3.schemaVersion).toBe(
        DEFAULT_SQLITE_MIGRATIONS[DEFAULT_SQLITE_MIGRATIONS.length - 1]?.version,
      );
      expect(repoV3.lastPreMigrationBackupPath).not.toBeNull();
      expect(fs.existsSync(repoV3.lastPreMigrationBackupPath ?? "")).toBe(true);
      expect(repoV3.listRules().rules).toEqual([]);

      const applied = repoV3.replaceRules({
        rules: [
          {
            id: "r-atlas",
            name: "Atlas title",
            enabled: true,
            priority: 0,
            matchMode: "all",
            conditions: [{ field: "title", operator: "contains", value: "Atlas -" }],
            projectId: atlasId,
            categoryId: null,
          },
        ],
        expectedRevision: repoV3.getState().currentRevision,
      });
      expect(applied.operation).toBe("replace-rules");
      expect(repoV3.listRules().rules).toHaveLength(1);

      // Duplicate trimmed IDs rejected on both SQLite and InMemory before mutating
      const dupCmd = {
        rules: [
          { id: "dup", name: "A", enabled: true, priority: 0, matchMode: "all" as const, conditions: [{ field: "app" as const, operator: "equals" as const, value: "Code" }], projectId: atlasId, categoryId: null },
          { id: " dup ", name: "B", enabled: true, priority: 1, matchMode: "all" as const, conditions: [{ field: "app" as const, operator: "equals" as const, value: "Code" }], projectId: atlasId, categoryId: null },
        ],
      };
      expect(() => repoV3.replaceRules(dupCmd)).toThrow(/duplicate/i);
      expect(repoV3.listRules().rules).toHaveLength(1);

      const memRepo = createInMemoryTimelineRepository();
      const memProj = memRepo.createProject({ name: "Atlas", color: "teal" });
      expect(() =>
        memRepo.replaceRules({
          rules: dupCmd.rules.map((r) => ({ ...r, projectId: memProj.project?.id ?? null })),
        }),
      ).toThrow(/duplicate/i);
      expect(memRepo.listRules().rules).toEqual([]);
    } finally {
      repoV3.close();
    }

    // Reopen verifies persistence, and undo restores empty ruleset while keeping manual override intact
    const reopened = await createSqliteTimelineRepository({ dataDir });
    try {
      expect(reopened.listRules().rules.map((r) => r.id)).toEqual(["r-atlas"]);
      reopened.undoLatest();
      expect(reopened.listRules().rules).toEqual([]);
      expect(reopened.listDeviceState("dev-a").fieldOverrides).toHaveLength(1);
    } finally {
      reopened.close();
    }
  });

  it("ensures preview cannot write to disk, enforces stale-revision rejection, evaluates rules on read for all history, and splits same-app cards", async () => {
    const fakeAw = await createFakeAw({
      clipEventsToQueryRange: true,
      buckets: {
        "aw-watcher-window_host": { id: "aw-watcher-window_host", type: "currentwindow", client: "aw-watcher-window", hostname: "host" },
        "aw-watcher-afk_host": { id: "aw-watcher-afk_host", type: "afkstatus", client: "aw-watcher-afk", hostname: "host" },
        "aw-watcher-web-chrome_host": { id: "aw-watcher-web-chrome_host", type: "web.tab.current", client: "aw-watcher-web-chrome", hostname: "host" },
      },
      eventsByBucket: {
        "aw-watcher-window_host": [
          { id: 1, timestamp: "2026-03-09T09:00:00.000Z", duration: 1200, data: { app: "Code Studio", title: "Atlas - core.ts (synthetic)" } },
          { id: 2, timestamp: "2026-03-09T09:20:00.000Z", duration: 1200, data: { app: "Code Studio", title: "Orbit - ui.ts (synthetic)" } },
          { id: 3, timestamp: "2026-03-09T09:40:00.000Z", duration: 600, data: { app: "Google Chrome", title: "Docs (synthetic)" } },
          // Historical second date to prove read-time evaluation across all history
          { id: 4, timestamp: "2026-02-14T10:00:00.000Z", duration: 900, data: { app: "Code Studio", title: "Atlas - historical.ts (synthetic)" } },
        ],
        "aw-watcher-afk_host": [
          { id: 10, timestamp: "2026-03-09T09:00:00.000Z", duration: 3000, data: { status: "not-afk" } },
          { id: 11, timestamp: "2026-02-14T10:00:00.000Z", duration: 900, data: { status: "not-afk" } },
        ],
        "aw-watcher-web-chrome_host": [
          { id: 20, timestamp: "2026-03-09T09:40:00.000Z", duration: 600, data: { url: "https://docs.example.test/api?token=hide#top" } },
        ],
      },
    });

    const dataDir = createTempDir();
    const dbPath = path.join(dataDir, "daysplice.sqlite");
    const uiSessionManager = createUiSessionManager();
    const issued = uiSessionManager.issueSession();
    const service = createDayspliceService(
      {
        port: 0,
        dataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: fakeAw.url,
      },
      { uiSessionManager },
    );
    harness.trackService(service);
    const addr = await service.start();
    const mutHeaders = {
      "Content-Type": "application/json",
      Origin: addr.baseUrl,
      Cookie: issued.setCookieHeader.split(";")[0] ?? "",
      "x-daysplice-csrf": issued.session.csrfToken,
    };

    // 1) Preview before any write creates ZERO SQLite files and leaves revision 0!
    const previewBeforeWrite = await fetch(`${addr.baseUrl}${EDIT_RULES_PREVIEW_ENDPOINT_PATH}`, {
      method: "POST",
      headers: mutHeaders,
      body: JSON.stringify({
        query: { kind: "local-day", deviceId: "host", localDate: "2026-03-09" },
        rules: [
          {
            id: "r-docs",
            name: "Docs research",
            enabled: true,
            priority: 0,
            matchMode: "all",
            conditions: [{ field: "site", operator: "domain-matches", value: "example.test" }],
            projectId: null,
            categoryId: "cat-research",
          },
        ],
      }),
    });
    expect(previewBeforeWrite.status).toBe(200);
    const parsedPreview0 = parseRulesPreviewResponseV1(await previewBeforeWrite.json());
    expect(parsedPreview0.validation.valid).toBe(true);
    expect(parsedPreview0.baseRevision).toBe(0);
    expect(parsedPreview0.summary.changedCategoryCount).toBe(1);
    expect(fs.existsSync(dbPath)).toBe(false);

    // 1b) Invalid drafts on preview return 200 with structured validation.valid = false (never 500)
    const invalidPreviewRes = await fetch(`${addr.baseUrl}${EDIT_RULES_PREVIEW_ENDPOINT_PATH}`, {
      method: "POST",
      headers: mutHeaders,
      body: JSON.stringify({
        query: { kind: "local-day", deviceId: "host", localDate: "2026-03-09" },
        rules: [
          { id: "", name: "", enabled: true, priority: 0, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: null, categoryId: "cat-development" },
          { id: "r-long-name", name: "N".repeat(200), enabled: true, priority: 1, matchMode: "all", conditions: [{ field: "app", operator: "equals", value: "Code Studio" }], projectId: null, categoryId: "cat-development" },
          { id: "r-bad-dom", name: "Bad Domain", enabled: true, priority: 2, matchMode: "all", conditions: [{ field: "site", operator: "domain-matches", value: `https://${"x".repeat(480)}.test/path` }], projectId: null, categoryId: "cat-research" },
        ],
      }),
    });
    expect(invalidPreviewRes.status).toBe(200);
    const invalidPreview = parseRulesPreviewResponseV1(await invalidPreviewRes.json());
    expect(invalidPreview.validation.valid).toBe(false);
    expect(invalidPreview.validation.issues.length).toBeGreaterThanOrEqual(4);
    expect(fs.existsSync(dbPath)).toBe(false);

    // 1c) Method policy (405) and Origin/CSRF enforcement (403/401)
    expect((await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`, { method: "POST", headers: mutHeaders, body: "{}" })).status).toBe(405);
    expect((await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`, { method: "PATCH", headers: mutHeaders, body: "{}" })).status).toBe(405);
    expect((await fetch(`${addr.baseUrl}${EDIT_RULES_PREVIEW_ENDPOINT_PATH}`, { method: "PUT", headers: mutHeaders, body: "{}" })).status).toBe(405);
    expect((await fetch(`${addr.baseUrl}${EDIT_RULES_PREVIEW_ENDPOINT_PATH}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await fetch(`${addr.baseUrl}${EDIT_RULES_PREVIEW_ENDPOINT_PATH}`, { method: "POST", headers: { "Content-Type": "application/json", Origin: addr.baseUrl }, body: "{}" })).status).toBe(401);

    // 2) Create projects + one manual Edited category override on 09:00-09:20
    const p1 = (await (
      await fetch(`${addr.baseUrl}${EDIT_PROJECTS_ENDPOINT_PATH}`, {
        method: "POST",
        headers: mutHeaders,
        body: JSON.stringify({ name: "Atlas", color: "teal" }),
      })
    ).json()) as { readonly project: { readonly id: string }; readonly revision: number };
    const p2 = (await (
      await fetch(`${addr.baseUrl}${EDIT_PROJECTS_ENDPOINT_PATH}`, {
        method: "POST",
        headers: mutHeaders,
        body: JSON.stringify({ name: "Orbit", color: "indigo" }),
      })
    ).json()) as { readonly project: { readonly id: string }; readonly revision: number };
    const ovrRes = await fetch(`${addr.baseUrl}${EDIT_OVERRIDES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: mutHeaders,
      body: JSON.stringify({
        deviceId: "host",
        start: "2026-03-09T09:00:00.000Z",
        end: "2026-03-09T09:20:00.000Z",
        category: { mode: "manual", value: "cat-review" },
      }),
    });
    expect(ovrRes.status).toBe(200);
    const ovrBody = (await ovrRes.json()) as { readonly revision: number };

    const candidateRules = [
      { id: "r-atlas", name: "Atlas", enabled: true, priority: 0, matchMode: "all" as const, conditions: [{ field: "title" as const, operator: "contains" as const, value: "Atlas -" }], projectId: p1.project.id, categoryId: null },
      { id: "r-orbit", name: "Orbit", enabled: true, priority: 1, matchMode: "all" as const, conditions: [{ field: "title" as const, operator: "contains" as const, value: "Orbit -" }], projectId: p2.project.id, categoryId: null },
      { id: "r-code-dev", name: "Code dev", enabled: true, priority: 2, matchMode: "all" as const, conditions: [{ field: "app" as const, operator: "equals" as const, value: "Code Studio" }], projectId: null, categoryId: "cat-development" },
      { id: "r-docs", name: "Docs", enabled: true, priority: 3, matchMode: "all" as const, conditions: [{ field: "site" as const, operator: "domain-matches" as const, value: "example.test" }], projectId: null, categoryId: "cat-research" },
    ];

    // 3) Missing expectedRevision or unknown keys return 400; stale expectedRevision returns 409
    expect(
      (await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`, {
        method: "PUT",
        headers: mutHeaders,
        body: JSON.stringify({ rules: candidateRules }),
      })).status,
    ).toBe(400);
    expect(
      (await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`, {
        method: "PUT",
        headers: mutHeaders,
        body: JSON.stringify({ rules: candidateRules, expectedRevision: ovrBody.revision, extra: true }),
      })).status,
    ).toBe(400);
    const staleApply = await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`, {
      method: "PUT",
      headers: mutHeaders,
      body: JSON.stringify({ rules: candidateRules, expectedRevision: ovrBody.revision - 1 }),
    });
    expect(staleApply.status).toBe(409);

    // 3b) Preview against existing DB matches post-save evaluation on trailing-space patterns and leaves revision + rules unchanged
    const trailingSpaceRule = [
      { id: "r-space", name: "Trailing space check", enabled: true, priority: 0, matchMode: "all" as const, conditions: [{ field: "title" as const, operator: "contains" as const, value: "Atlas " }], projectId: p1.project.id, categoryId: null },
    ];
    const previewExistingDb = parseRulesPreviewResponseV1(
      await (await fetch(`${addr.baseUrl}${EDIT_RULES_PREVIEW_ENDPOINT_PATH}`, {
        method: "POST",
        headers: mutHeaders,
        body: JSON.stringify({
          query: { kind: "local-day", deviceId: "host", localDate: "2026-03-09" },
          rules: trailingSpaceRule,
        }),
      })).json(),
    );
    expect(previewExistingDb.baseRevision).toBe(ovrBody.revision);
    expect(previewExistingDb.summary.changedProjectCount).toBe(1);
    const rulesAfterPreview = parseRulesResponseV1(
      await (await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`)).json(),
    );
    expect(rulesAfterPreview.revision).toBe(ovrBody.revision);
    expect(rulesAfterPreview.rules).toEqual([]);

    // 4) Apply rules with matching revision
    const applyRes = await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`, {
      method: "PUT",
      headers: mutHeaders,
      body: JSON.stringify({ rules: candidateRules, expectedRevision: ovrBody.revision }),
    });
    expect(applyRes.status).toBe(200);
    const applied = parseRulesResponseV1(await applyRes.json());
    expect(applied.rules).toHaveLength(4);

    // 5) Read-time evaluation splits Code Studio into Atlas + Orbit on BOTH /api/v1/timeline and /api/v1/edits/timeline
    const obsTimeline = parseTimelineResponseV1(
      await (await fetch(`${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-03-09`)).json(),
    );
    expect(obsTimeline.spans).toHaveLength(3);
    expect(
      obsTimeline.spans.map((s) =>
        s.kind === "active" ? [s.app, s.site, s.projectId, s.categoryId, s.projectRuleId, s.categoryRuleId] : null,
      ),
    ).toEqual([
      ["Code Studio", undefined, p1.project.id, "cat-development", "r-atlas", "r-code-dev"],
      ["Code Studio", undefined, p2.project.id, "cat-development", "r-orbit", "r-code-dev"],
      ["Google Chrome", "docs.example.test", undefined, "cat-research", undefined, "r-docs"],
    ]);

    const editedTimeline = parseEditedTimelineResponseV1(
      await (await fetch(`${addr.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-03-09`)).json(),
    );
    const firstEditedSpan = editedTimeline.edited.spans[0];
    expect(firstEditedSpan?.kind).toBe("active");
    if (firstEditedSpan?.kind === "active") {
      expect(firstEditedSpan.projectId).toBe(p1.project.id);
      expect(firstEditedSpan.projectSource).toBe("rule");
      expect(firstEditedSpan.categoryId).toBe("cat-review"); // manual override wins!
      expect(firstEditedSpan.categorySource).toBe("manual");
      expect(firstEditedSpan.assignmentExplanation?.category.overriddenRuleId).toBe("r-code-dev");
    }

    // Historical date (2026-02-14) is evaluated automatically on read
    const histTimeline = parseTimelineResponseV1(
      await (await fetch(`${addr.baseUrl}${TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-02-14`)).json(),
    );
    expect(histTimeline.spans[0]?.kind === "active" ? histTimeline.spans[0].projectId : null).toBe(
      p1.project.id,
    );

    // 6) Undo restores previous empty ruleset while preserving manual override
    const undoRes = await fetch(`${addr.baseUrl}${EDIT_UNDO_ENDPOINT_PATH}`, {
      method: "POST",
      headers: mutHeaders,
      body: JSON.stringify({ expectedRevision: applied.revision }),
    });
    expect(undoRes.status).toBe(200);
    const afterUndoRules = parseRulesResponseV1(
      await (await fetch(`${addr.baseUrl}${EDIT_RULES_ENDPOINT_PATH}`)).json(),
    );
    expect(afterUndoRules.rules).toEqual([]);
    const afterUndoEdited = parseEditedTimelineResponseV1(
      await (await fetch(`${addr.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=host&date=2026-03-09`)).json(),
    );
    expect(afterUndoEdited.edited.fieldOverrides).toHaveLength(1);
  });

  it("maintains demoClient parity for read-only preview, apply, read-time evaluation, and undo", async () => {
    const demo = createDemoClient();
    const initial = await demo.getRules();
    expect(initial.rules).toEqual([]);

    const demoRules = [
      {
        id: "demo-atlas",
        name: "Atlas title",
        enabled: true,
        priority: 0,
        matchMode: "all" as const,
        conditions: [{ field: "title" as const, operator: "contains" as const, value: "Atlas -" }],
        projectId: "proj-atlas",
        categoryId: "cat-development",
      },
    ];

    const preview = await demo.previewRules(
      {
        query: { kind: "local-day", deviceId: "workstation-alpha", localDate: "2026-03-09" },
        rules: demoRules,
      },
      "demo-csrf",
    );
    expect(preview.validation.valid).toBe(true);
    expect(preview.summary.changedSpanCount).toBeGreaterThan(0);
    // Preview did not write
    expect((await demo.getRules()).revision).toBe(0);

    const applied = await demo.replaceRules({ rules: demoRules, expectedRevision: 0 }, "demo-csrf");
    expect(applied.rules).toHaveLength(1);
    const tl = await demo.getTimeline({
      kind: "local-day",
      deviceId: "workstation-alpha",
      localDate: "2026-03-09",
    });
    expect(tl.spans.some((s) => s.kind === "active" && s.projectId === "proj-atlas")).toBe(true);

    await demo.undoLatest({ expectedRevision: applied.revision }, "demo-csrf");
    expect((await demo.getRules()).rules).toEqual([]);

    // Async DayspliceClient validation failures return rejected promises catchable via .catch()
    const dummyClient = createDayspliceClient({
      async request() {
        throw new Error("Should not send invalid client payload");
      },
    });
    await expect(
      dummyClient.replaceRules({ rules: [], expectedRevision: -1 }, "csrf"),
    ).rejects.toThrow(/Invalid assignment rules payload/);
    await expect(
      dummyClient.previewRules(
        { query: { kind: "local-day", deviceId: "", localDate: "bad" }, rules: [] },
        "csrf",
      ),
    ).rejects.toThrow(/Invalid rules preview payload/);
  });
});
