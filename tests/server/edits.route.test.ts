import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EDIT_CORRECT_ENDPOINT_PATH,
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_ENTRIES_MERGE_ENDPOINT_PATH,
  EDIT_HIDE_ENDPOINT_PATH,
  EDIT_RESTORE_ENDPOINT_PATH,
  EDIT_REVISIONS_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  EDITED_TIMELINE_ENDPOINT_PATH,
  parseEditedTimelineResponseV1,
  parseEditMutationResponseV1,
  parseEntryConflictResponseV1,
  parseRevisionsResponseV1,
  parseUiSessionResponseV1,
  SESSION_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import {
  UI_BOOTSTRAP_HEADER_NAME,
  UI_CSRF_HEADER_NAME,
  UI_SESSION_COOKIE_NAME,
} from "../../src/server/auth/index.ts";
import { createDayspliceService } from "../../src/server/service.ts";
import {
  createLogCollector,
  createServerTestHarness,
  makeStandardAwBuckets,
  sendRawHttpRequest,
} from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-edits-route-");

afterEach(async () => {
  await harness.cleanup();
});

function extractCookiePair(setCookieHeader: string | null): string {
  if (setCookieHeader === null) {
    throw new Error("Expected Set-Cookie header.");
  }
  const firstPart = setCookieHeader.split(";")[0]?.trim() ?? "";
  if (!firstPart.startsWith(`${UI_SESSION_COOKIE_NAME}=`)) {
    throw new Error(`Unexpected Set-Cookie value: ${setCookieHeader}`);
  }
  return firstPart;
}

async function openUiSessionViaBootstrap(
  baseUrl: string,
  bootstrapSecret: string,
): Promise<{ readonly cookie: string; readonly csrfToken: string }> {
  const response = await fetch(`${baseUrl}${SESSION_ENDPOINT_PATH}`, {
    method: "POST",
    headers: {
      origin: baseUrl,
      [UI_BOOTSTRAP_HEADER_NAME]: bootstrapSecret,
    },
  });
  expect(response.status).toBe(200);
  const setCookie = response.headers.get("set-cookie");
  expect(setCookie).toContain("HttpOnly");
  expect(setCookie).toContain("SameSite=Strict");
  const session = parseUiSessionResponseV1(await response.json());
  return {
    cookie: extractCookiePair(setCookie),
    csrfToken: session.csrfToken,
  };
}

describe("authenticated timeline editing API routes (#8)", () => {
  it("enforces authenticated UI sessions from the first mutation endpoint and redacts private notes and credentials from logs", async () => {
    const shellDir = harness.createTempDir();
    fs.writeFileSync(
      path.join(shellDir, "index.html"),
      "<!doctype html><html><body><main>Daysplice Shell</main></body></html>",
      "utf8",
    );
    const dataDir = path.join(harness.createTempDir(), "data");
    const fakeAw = await harness.createFakeAw({
      buckets: makeStandardAwBuckets("workstation-alpha"),
      eventsByBucket: {},
    });

    const bootstrapSecret = "synthetic-ui-bootstrap-secret-0123456789abcdef";
    const logs = createLogCollector();
    const service = harness.trackService(
      createDayspliceService(
        {
          host: "127.0.0.1",
          port: 0,
          dataDir,
          clientDistDir: shellDir,
          serveClient: true,
          reportingTimeZone: "America/New_York",
          activityWatchUrl: fakeAw.url,
          uiBootstrapSecret: bootstrapSecret,
          logger: true,
        },
        { logStream: logs.stream },
      ),
    );

    const { baseUrl, port } = await service.start();
    const privateNote = "Confidential client retainer review (synthetic-secret-note)";
    const mcpBearerToken = "synthetic-mcp-bearer-token-9876543210";

    const createPayload = {
      deviceId: "workstation-alpha",
      label: "Client call",
      note: privateNote,
      start: "2026-03-09T13:15:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
    };

    // 1. Anonymous POST to session and mutation endpoints fail with 401 even with a valid same-origin Origin header
    const anonSessionPost = await fetch(`${baseUrl}${SESSION_ENDPOINT_PATH}`, {
      method: "POST",
      headers: { origin: baseUrl },
    });
    expect(anonSessionPost.status).toBe(401);
    expect(anonSessionPost.headers.get("cache-control")).toBe("no-store");

    const anonMutation = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        "content-type": "application/json",
      },
      body: JSON.stringify(createPayload),
    });
    expect(anonMutation.status).toBe(401);
    expect(anonMutation.headers.get("cache-control")).toBe("no-store");

    // Cross-site HTML fetches and non-browser clients omitting Sec-Fetch-* headers do NOT mint a session cookie
    const crossSiteNav = await sendRawHttpRequest({
      port,
      path: "/",
      headers: {
        host: `127.0.0.1:${String(port)}`,
        accept: "text/html",
        "sec-fetch-site": "cross-site",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": "document",
      },
    });
    expect(crossSiteNav.statusCode).toBe(200);
    expect(crossSiteNav.headers["set-cookie"]).toBeUndefined();

    const curlLikeGet = await sendRawHttpRequest({
      port,
      path: "/",
      headers: {
        host: `127.0.0.1:${String(port)}`,
        accept: "text/html",
      },
    });
    expect(curlLikeGet.statusCode).toBe(200);
    expect(curlLikeGet.headers["set-cookie"]).toBeUndefined();

    // 2. Establish a real browser UI session through top-level HTML shell navigation + GET /api/v1/session
    const shellRes = await sendRawHttpRequest({
      port,
      path: "/",
      headers: {
        host: `127.0.0.1:${String(port)}`,
        accept: "text/html",
        "sec-fetch-site": "none",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": "document",
      },
    });
    expect(shellRes.statusCode).toBe(200);
    const rawSetCookie = shellRes.headers["set-cookie"];
    const shellSetCookie = Array.isArray(rawSetCookie) ? (rawSetCookie[0] ?? null) : (rawSetCookie ?? null);
    expect(shellSetCookie).toContain(`${UI_SESSION_COOKIE_NAME}=`);
    expect(shellSetCookie).toContain("HttpOnly");
    expect(shellSetCookie).toContain("SameSite=Strict");
    const uiCookie = extractCookiePair(shellSetCookie);

    const sessionRes = await fetch(`${baseUrl}${SESSION_ENDPOINT_PATH}`, {
      headers: {
        origin: baseUrl,
        cookie: uiCookie,
      },
    });
    expect(sessionRes.status).toBe(200);
    const uiSession = parseUiSessionResponseV1(await sessionRes.json());

    // 3. Valid UI cookie WITHOUT CSRF token is rejected (401)
    const missingCsrf = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        cookie: uiCookie,
        "content-type": "application/json",
      },
      body: JSON.stringify(createPayload),
    });
    expect(missingCsrf.status).toBe(401);

    // 4. MCP / Authorization bearer token is rejected (403) even with valid Origin AND valid UI cookie + CSRF
    const mcpOnMutation = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        cookie: uiCookie,
        [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        authorization: `Bearer ${mcpBearerToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(createPayload),
    });
    expect(mcpOnMutation.status).toBe(403);

    const mcpOnSession = await fetch(`${baseUrl}${SESSION_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        [UI_BOOTSTRAP_HEADER_NAME]: bootstrapSecret,
        authorization: `Bearer ${mcpBearerToken}`,
      },
    });
    expect(mcpOnSession.status).toBe(403);

    // 5. Cross-origin Origin, missing Origin, and Sec-Fetch-Site: same-site are rejected (403) even with valid UI cookie + CSRF
    const evilOrigin = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: "https://evil.example",
        cookie: uiCookie,
        [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        "content-type": "application/json",
      },
      body: JSON.stringify(createPayload),
    });
    expect(evilOrigin.status).toBe(403);

    const missingOriginMutation = await sendRawHttpRequest({
      port,
      path: EDIT_ENTRIES_ENDPOINT_PATH,
      method: "POST",
      headers: {
        host: `127.0.0.1:${String(port)}`,
        cookie: uiCookie,
        [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        "content-type": "application/json",
      },
    });
    expect(missingOriginMutation.statusCode).toBe(403);

    const sameSiteOtherPort = await sendRawHttpRequest({
      port,
      path: EDIT_REVISIONS_ENDPOINT_PATH,
      method: "GET",
      headers: {
        host: `127.0.0.1:${String(port)}`,
        "sec-fetch-site": "same-site",
      },
    });
    expect(sameSiteOtherPort.statusCode).toBe(403);

    // Encoded and absolute-form mutation paths still enforce Origin and auth policy
    const encodedAnonMutation = await sendRawHttpRequest({
      port,
      path: "/%61pi/v1/edits/entries",
      method: "POST",
      headers: {
        host: `127.0.0.1:${String(port)}`,
        origin: baseUrl,
      },
    });
    expect(encodedAnonMutation.statusCode).toBe(401);
    expect(encodedAnonMutation.headers["cache-control"]).toBe("no-store");

    const absoluteFormEvilMutation = await sendRawHttpRequest({
      port,
      path: `${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`,
      method: "POST",
      headers: {
        host: `127.0.0.1:${String(port)}`,
        origin: "https://evil.example",
      },
    });
    expect(absoluteFormEvilMutation.statusCode).toBe(403);
    expect(absoluteFormEvilMutation.headers["cache-control"]).toBe("no-store");

    // Malformed JSON rejects unauthenticated (401) and MCP (403) in preParsing before body parsing,
    // and returns clean 400 invalid-request (never 500) when authenticated
    const anonMalformed = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: { origin: baseUrl, "content-type": "application/json" },
      body: "{broken-json",
    });
    expect(anonMalformed.status).toBe(401);

    const mcpMalformed = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        authorization: `Bearer ${mcpBearerToken}`,
        "content-type": "application/json",
      },
      body: "{broken-json",
    });
    expect(mcpMalformed.status).toBe(403);

    const authMalformed = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        cookie: uiCookie,
        [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        "content-type": "application/json",
      },
      body: "{broken-json",
    });
    expect(authMalformed.status).toBe(400);

    // Undo when nothing to undo returns 409 revision-conflict; deleting unknown entry returns 404
    const emptyUndo = await fetch(`${baseUrl}${EDIT_UNDO_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        cookie: uiCookie,
        [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(emptyUndo.status).toBe(409);

    const deleteMissing = await fetch(
      `${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}/entry-nonexistent`,
      {
        method: "DELETE",
        headers: {
          origin: baseUrl,
          cookie: uiCookie,
          [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        },
      },
    );
    expect(deleteMissing.status).toBe(404);

    // 6. Verify no DB mutations happened from rejected attempts
    const revBefore = parseRevisionsResponseV1(
      await (await fetch(`${baseUrl}${EDIT_REVISIONS_ENDPOINT_PATH}`)).json(),
    );
    expect(revBefore.currentRevision).toBe(0);

    // 7. Authorized browser mutation succeeds (201), stale expectedRevision returns 409, and DELETE without body succeeds (200)
    const createdRes = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        cookie: uiCookie,
        [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        "content-type": "application/json",
      },
      body: JSON.stringify(createPayload),
    });
    expect(createdRes.status).toBe(201);
    const created = parseEditMutationResponseV1(await createdRes.json());
    expect(created.revision).toBe(1);
    expect(created.entry?.note).toBe(privateNote);

    const stalePatch = await fetch(
      `${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}/${encodeURIComponent(created.entry?.id ?? "")}`,
      {
        method: "PATCH",
        headers: {
          origin: baseUrl,
          cookie: uiCookie,
          [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
          "content-type": "application/json",
        },
        body: JSON.stringify({ label: "Stale edit", expectedRevision: 0 }),
      },
    );
    expect(stalePatch.status).toBe(409);

    const deleteNoBody = await fetch(
      `${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}/${encodeURIComponent(created.entry?.id ?? "")}`,
      {
        method: "DELETE",
        headers: {
          origin: baseUrl,
          cookie: uiCookie,
          [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        },
      },
    );
    expect(deleteNoBody.status).toBe(200);
    const deleted = parseEditMutationResponseV1(await deleteNoBody.json());
    expect(deleted.revision).toBe(2);
    expect(deleted.operation).toBe("delete-entry");

    // Split and merge routes enforce POST-only (405 on GET) and reject anonymous (401) and MCP (403) callers
    const getMerge405 = await fetch(`${baseUrl}${EDIT_ENTRIES_MERGE_ENDPOINT_PATH}`);
    expect(getMerge405.status).toBe(405);
    expect(getMerge405.headers.get("allow")).toBe("POST");

    const getSplit405 = await fetch(`${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}/entry-any/split`);
    expect(getSplit405.status).toBe(405);
    expect(getSplit405.headers.get("allow")).toBe("POST");

    const anonSplit = await fetch(
      `${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}/entry-any/split`,
      {
        method: "POST",
        headers: { origin: baseUrl, "content-type": "application/json" },
        body: JSON.stringify({ splitAt: "2026-03-09T13:20:00.000Z" }),
      },
    );
    expect(anonSplit.status).toBe(401);

    const mcpMerge = await fetch(`${baseUrl}${EDIT_ENTRIES_MERGE_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        authorization: `Bearer ${mcpBearerToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        deviceId: "workstation-alpha",
        firstEntryId: "a",
        secondEntryId: "b",
      }),
    });
    expect(mcpMerge.status).toBe(403);

    // Undo delete so entry is back, then split and merge it back over authenticated HTTP
    const undoDelete = await fetch(`${baseUrl}${EDIT_UNDO_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        cookie: uiCookie,
        [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({}),
    });
    expect(undoDelete.status).toBe(200);

    const splitRes = await fetch(
      `${baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}/${encodeURIComponent(created.entry?.id ?? "")}/split`,
      {
        method: "POST",
        headers: {
          origin: baseUrl,
          cookie: uiCookie,
          [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
          "content-type": "application/json",
        },
        body: JSON.stringify({ splitAt: "2026-03-09T13:20:00.000Z" }),
      },
    );
    expect(splitRes.status).toBe(201);
    const splitBody = parseEditMutationResponseV1(await splitRes.json());
    expect(splitBody.operation).toBe("split-entry");

    const mergeRes = await fetch(`${baseUrl}${EDIT_ENTRIES_MERGE_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: baseUrl,
        cookie: uiCookie,
        [UI_CSRF_HEADER_NAME]: uiSession.csrfToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        deviceId: "workstation-alpha",
        firstEntryId: created.entry?.id ?? "",
        secondEntryId: splitBody.entry?.id ?? "",
      }),
    });
    expect(mergeRes.status).toBe(200);
    const mergeBody = parseEditMutationResponseV1(await mergeRes.json());
    expect(mergeBody.operation).toBe("merge-entries");

    // 8. Logs must not leak private notes, session cookie values, CSRF tokens, bootstrap secrets, or MCP tokens
    const logText = logs.getText();
    expect(logText).not.toContain(privateNote);
    expect(logText).not.toContain(uiSession.csrfToken);
    expect(logText).not.toContain(uiCookie.split("=")[1] ?? "missing");
    expect(logText).not.toContain(bootstrapSecret);
    expect(logText).not.toContain(mcpBearerToken);
  });

  it("executes the roadmap meeting example, fixed-instant corrections under growing/missing sources, device isolation, conflicts, restart persistence, and undo without writing to ActivityWatch", async () => {
    const dataDir = path.join(harness.createTempDir(), "data");
    const bootstrapSecret = "synthetic-e2e-bootstrap-0123456789abcdef";

    const fakeAw = await harness.createFakeAw({
      buckets: {
        ...makeStandardAwBuckets("workstation-alpha"),
        ...makeStandardAwBuckets("laptop-bravo"),
      },
      eventsByBucket: {
        "aw-watcher-window_workstation-alpha": [
          {
            id: 101,
            timestamp: "2026-03-09T13:00:00.000Z", // 09:00 EDT .. 10:00 EDT
            duration: 3600,
            data: { app: "Code Studio", title: "Atlas - main.ts (synthetic)" },
          },
          {
            id: 102,
            timestamp: "2026-03-09T15:00:00.000Z", // 11:00 EDT .. 11:30 EDT (captured block to move)
            duration: 1800,
            data: { app: "Terminal", title: "Orbit - tests (synthetic)" },
          },
        ],
        "aw-watcher-afk_workstation-alpha": [
          {
            id: 201,
            timestamp: "2026-03-09T13:00:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
          {
            id: 202,
            timestamp: "2026-03-09T15:00:00.000Z",
            duration: 3600,
            data: { status: "not-afk" },
          },
        ],
        "aw-watcher-window_laptop-bravo": [
          {
            id: 301,
            timestamp: "2026-03-09T13:00:00.000Z",
            duration: 1800,
            data: { app: "Browser", title: "Docs (synthetic)" },
          },
        ],
        "aw-watcher-afk_laptop-bravo": [
          {
            id: 401,
            timestamp: "2026-03-09T13:00:00.000Z",
            duration: 1800,
            data: { status: "not-afk" },
          },
        ],
      },
    });

    const service = harness.trackService(
      createDayspliceService({
        host: "127.0.0.1",
        port: 0,
        dataDir,
        serveClient: false,
        reportingTimeZone: "America/New_York",
        activityWatchUrl: fakeAw.url,
        uiBootstrapSecret: bootstrapSecret,
      }),
    );

    const addr1 = await service.start();
    const session1 = await openUiSessionViaBootstrap(addr1.baseUrl, bootstrapSecret);
    const authHeaders = (baseUrl: string, session: { cookie: string; csrfToken: string }) => ({
      origin: baseUrl,
      cookie: session.cookie,
      [UI_CSRF_HEADER_NAME]: session.csrfToken,
      "content-type": "application/json",
    });

    // === 1. Roadmap meeting example ===
    // Add 15m meeting 09:15-09:30 EDT on Monday
    const meetingRes = await fetch(`${addr1.baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: authHeaders(addr1.baseUrl, session1),
      body: JSON.stringify({
        deviceId: "workstation-alpha",
        label: "Team meeting",
        start: "2026-03-09T13:15:00.000Z",
        end: "2026-03-09T13:30:00.000Z",
      }),
    });
    expect(meetingRes.status).toBe(201);
    const meeting = parseEditMutationResponseV1(await meetingRes.json());
    const meetingId = meeting.entry?.id ?? "";

    const mondayEdited1 = parseEditedTimelineResponseV1(
      await (
        await fetch(
          `${addr1.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
        )
      ).json(),
    );
    // Observed remains 60m editor + 30m terminal = 90m; Edited has 75m observedActive + 15m manual
    expect(mondayEdited1.observed.totals.activeMs).toBe(90 * 60_000);
    expect(mondayEdited1.edited.totals.observedActiveMs).toBe(75 * 60_000);
    expect(mondayEdited1.edited.totals.manualEntryMs).toBe(15 * 60_000);
    expect(mondayEdited1.edited.totals.activeMs).toBe(90 * 60_000);

    // Move the meeting to Tuesday -> Monday Edited restores full 60m editor (90m observedActive)
    const movedMeetingRes = await fetch(
      `${addr1.baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}/${encodeURIComponent(meetingId)}`,
      {
        method: "PATCH",
        headers: authHeaders(addr1.baseUrl, session1),
        body: JSON.stringify({
          start: "2026-03-10T13:15:00.000Z",
          end: "2026-03-10T13:30:00.000Z",
        }),
      },
    );
    expect(movedMeetingRes.status).toBe(200);

    const mondayAfterMove = parseEditedTimelineResponseV1(
      await (
        await fetch(
          `${addr1.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
        )
      ).json(),
    );
    expect(mondayAfterMove.edited.totals.observedActiveMs).toBe(90 * 60_000);
    expect(mondayAfterMove.edited.totals.manualEntryMs).toBe(0);

    const tuesdayAfterMove = parseEditedTimelineResponseV1(
      await (
        await fetch(
          `${addr1.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-10`,
        )
      ).json(),
    );
    expect(tuesdayAfterMove.observed.totals.activeMs).toBe(0);
    expect(tuesdayAfterMove.edited.totals.manualEntryMs).toBe(15 * 60_000);

    // === 2. Competing saved edit conflict + explicit trim-existing ===
    const conflictRes = await fetch(`${addr1.baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: authHeaders(addr1.baseUrl, session1),
      body: JSON.stringify({
        deviceId: "workstation-alpha",
        label: "Overlapping call",
        start: "2026-03-10T13:20:00.000Z",
        end: "2026-03-10T13:40:00.000Z",
      }),
    });
    expect(conflictRes.status).toBe(409);
    const conflictPayload = parseEntryConflictResponseV1(await conflictRes.json());
    expect(conflictPayload.conflicts[0]?.entryId).toBe(meetingId);

    const resolvedRes = await fetch(`${addr1.baseUrl}${EDIT_ENTRIES_ENDPOINT_PATH}`, {
      method: "POST",
      headers: authHeaders(addr1.baseUrl, session1),
      body: JSON.stringify({
        deviceId: "workstation-alpha",
        label: "Overlapping call",
        start: "2026-03-10T13:20:00.000Z",
        end: "2026-03-10T13:40:00.000Z",
        conflictResolution: "trim-existing",
      }),
    });
    expect(resolvedRes.status).toBe(201);

    // === 3. Fixed-instant captured block move + growing source + missing source + atomic restore ===
    const anchor = {
      bucketId: "aw-watcher-window_workstation-alpha",
      eventId: "aw-watcher-window_workstation-alpha:102",
      originalStart: "2026-03-09T15:00:00.000Z",
      originalEnd: "2026-03-09T15:30:00.000Z",
    };
    const correctRes = await fetch(`${addr1.baseUrl}${EDIT_CORRECT_ENDPOINT_PATH}`, {
      method: "POST",
      headers: authHeaders(addr1.baseUrl, session1),
      body: JSON.stringify({
        deviceId: "workstation-alpha",
        label: "Terminal (moved)",
        anchorStart: "2026-03-09T15:00:00.000Z",
        anchorEnd: "2026-03-09T15:30:00.000Z",
        start: "2026-03-09T16:00:00.000Z",
        end: "2026-03-09T16:30:00.000Z",
        reason: "moved",
        sourceAnchors: [anchor],
      }),
    });
    expect(correctRes.status).toBe(201);
    const correction = parseEditMutationResponseV1(await correctRes.json());
    const hiddenSpanId = correction.hiddenSpan?.id ?? "";

    // Grow upstream event 102 from 30m (15:00..15:30) to 45m (15:00..15:45)
    fakeAw.behavior.eventsByBucket = {
      ...fakeAw.behavior.eventsByBucket,
      "aw-watcher-window_workstation-alpha": [
        {
          id: 101,
          timestamp: "2026-03-09T13:00:00.000Z",
          duration: 3600,
          data: { app: "Code Studio", title: "Atlas - main.ts (synthetic)" },
        },
        {
          id: 102,
          timestamp: "2026-03-09T15:00:00.000Z",
          duration: 2700, // Grew by 15 minutes to 15:45Z
          data: { app: "Terminal", title: "Orbit - tests (synthetic)" },
        },
      ],
    };

    const grownTimeline = parseEditedTimelineResponseV1(
      await (
        await fetch(
          `${addr1.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
        )
      ).json(),
    );
    const hiddenSlice = grownTimeline.edited.spans.find((s) => s.kind === "hidden");
    const grownActiveSlice = grownTimeline.edited.spans.find(
      (s) => s.kind === "active" && s.start === "2026-03-09T15:30:00.000Z",
    );
    const movedSlice = grownTimeline.edited.spans.find((s) => s.kind === "manual-entry");
    expect(hiddenSlice?.start).toBe("2026-03-09T15:00:00.000Z");
    expect(hiddenSlice?.end).toBe("2026-03-09T15:30:00.000Z");
    if (hiddenSlice?.kind === "hidden") {
      expect(hiddenSlice.sourceStatus).toBe("changed");
    }
    expect(grownActiveSlice?.end).toBe("2026-03-09T15:45:00.000Z");
    expect(movedSlice?.start).toBe("2026-03-09T16:00:00.000Z");
    expect(movedSlice?.end).toBe("2026-03-09T16:30:00.000Z");
    if (movedSlice?.kind === "manual-entry") {
      expect(movedSlice.sourceStatus).toBe("changed");
    }

    // Also hide a captured span so hide endpoint is exercised end-to-end
    const hideRes = await fetch(`${addr1.baseUrl}${EDIT_HIDE_ENDPOINT_PATH}`, {
      method: "POST",
      headers: authHeaders(addr1.baseUrl, session1),
      body: JSON.stringify({
        deviceId: "workstation-alpha",
        start: "2026-03-09T13:50:00.000Z",
        end: "2026-03-09T14:00:00.000Z",
      }),
    });
    expect(hideRes.status).toBe(201);

    // === 4. Verify laptop-bravo is completely unaffected ===
    const bravoTimeline = parseEditedTimelineResponseV1(
      await (
        await fetch(
          `${addr1.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=laptop-bravo&date=2026-03-09`,
        )
      ).json(),
    );
    expect(bravoTimeline.observed.totals.activeMs).toBe(30 * 60_000);
    expect(bravoTimeline.edited.totals.observedActiveMs).toBe(30 * 60_000);
    expect(bravoTimeline.edited.totals.manualEntryMs).toBe(0);
    expect(bravoTimeline.edited.totals.hiddenMs).toBe(0);
    expect(bravoTimeline.edited.entries).toHaveLength(0);
    expect(bravoTimeline.edited.hiddenSpans).toHaveLength(0);

    // === 5. Restart DayspliceService and verify persistence, old cookie rejection, undo, missing source, and atomic restore ===
    const addr2 = await service.restart();

    // Old UI session cookie from before restart is rejected
    const staleCookieUndo = await fetch(`${addr2.baseUrl}${EDIT_UNDO_ENDPOINT_PATH}`, {
      method: "POST",
      headers: authHeaders(addr2.baseUrl, session1),
      body: JSON.stringify({}),
    });
    expect(staleCookieUndo.status).toBe(401);

    // Establish fresh session after restart even when forwarding the stale pre-restart cookie
    // (mirrors Vite dev middleware reload recovery after API --watch restart)
    const refreshAfterRestart = await fetch(`${addr2.baseUrl}${SESSION_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: addr2.baseUrl,
        cookie: session1.cookie,
        [UI_BOOTSTRAP_HEADER_NAME]: bootstrapSecret,
      },
    });
    expect(refreshAfterRestart.status).toBe(200);
    const refreshedSetCookie = refreshAfterRestart.headers.get("set-cookie");
    expect(refreshedSetCookie).toContain(`${UI_SESSION_COOKIE_NAME}=`);
    const refreshedBody = parseUiSessionResponseV1(await refreshAfterRestart.json());
    const session2 = {
      cookie: extractCookiePair(refreshedSetCookie),
      csrfToken: refreshedBody.csrfToken,
    };
    expect(session2.cookie).not.toBe(session1.cookie);

    // Re-posting with an already valid cookie reuses the session without emitting a new Set-Cookie
    const reuseSessionRes = await fetch(`${addr2.baseUrl}${SESSION_ENDPOINT_PATH}`, {
      method: "POST",
      headers: {
        origin: addr2.baseUrl,
        cookie: session2.cookie,
        [UI_BOOTSTRAP_HEADER_NAME]: bootstrapSecret,
      },
    });
    expect(reuseSessionRes.status).toBe(200);
    expect(reuseSessionRes.headers.get("set-cookie")).toBeNull();

    // Undo the hidden 13:50-14:00 span across the restart
    const undoAfterRestart = await fetch(`${addr2.baseUrl}${EDIT_UNDO_ENDPOINT_PATH}`, {
      method: "POST",
      headers: authHeaders(addr2.baseUrl, session2),
      body: JSON.stringify({}),
    });
    expect(undoAfterRestart.status).toBe(200);

    // Remove upstream event 102 -> missing source status stays inspectable and restorable
    fakeAw.behavior.eventsByBucket = {
      ...fakeAw.behavior.eventsByBucket,
      "aw-watcher-window_workstation-alpha": [
        {
          id: 101,
          timestamp: "2026-03-09T13:00:00.000Z",
          duration: 3600,
          data: { app: "Code Studio", title: "Atlas - main.ts (synthetic)" },
        },
      ],
    };

    const missingSourceTimeline = parseEditedTimelineResponseV1(
      await (
        await fetch(
          `${addr2.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
        )
      ).json(),
    );
    const missingMoved = missingSourceTimeline.edited.spans.find((s) => s.kind === "manual-entry");
    expect(missingMoved?.kind).toBe("manual-entry");
    if (missingMoved?.kind === "manual-entry") {
      expect(missingMoved.sourceStatus).toBe("missing");
    }

    // Restore the moved captured block atomically -> both hidden span and replacement entry vanish
    const restoreRes = await fetch(`${addr2.baseUrl}${EDIT_RESTORE_ENDPOINT_PATH}`, {
      method: "POST",
      headers: authHeaders(addr2.baseUrl, session2),
      body: JSON.stringify({
        deviceId: "workstation-alpha",
        hiddenSpanId,
      }),
    });
    expect(restoreRes.status).toBe(200);
    const afterRestore = parseEditedTimelineResponseV1(
      await (
        await fetch(
          `${addr2.baseUrl}${EDITED_TIMELINE_ENDPOINT_PATH}?deviceId=workstation-alpha&date=2026-03-09`,
        )
      ).json(),
    );
    expect(afterRestore.edited.entries).toHaveLength(0);
    expect(afterRestore.edited.hiddenSpans).toHaveLength(0);

    // Every single ActivityWatch request was strictly read-only GET
    expect(fakeAw.requests.length).toBeGreaterThan(0);
    expect(fakeAw.requests.every((req) => req.method === "GET")).toBe(true);
  });
});
