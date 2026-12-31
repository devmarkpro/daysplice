import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MCP_READ_SCOPES,
  EDIT_PROPOSALS_ENDPOINT_PATH,
  EDIT_REVISIONS_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  MCP_CAPABILITIES_ENDPOINT_PATH,
  MCP_PROPOSALS_ENDPOINT_PATH,
  parseApiErrorResponseV1,
  parseApproveAgentProposalResponseV1,
  parseMcpCapabilitiesResponseV1,
  parseMcpProposalResponseV1,
  parseMcpProposalsListResponseV1,
  parseRejectAgentProposalResponseV1,
  parseRevisionsResponseV1,
  parseUiAgentProposalsResponseV1,
  SESSION_ENDPOINT_PATH,
} from "../../src/contracts/index.ts";
import { createApp } from "../../src/server/app.ts";
import {
  generateLocalMcpToken,
  UI_BOOTSTRAP_HEADER_NAME,
  UI_CSRF_HEADER_NAME,
} from "../../src/server/auth/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import {
  createLogCollector,
  createServerTestHarness,
  makeStandardAwBuckets,
} from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-mcp-proposal-routes-");

afterEach(async () => {
  await harness.cleanup();
});

describe("Fastify MCP proposal and UI-authenticated approval route security (#24)", () => {
  it("enforces write scopes, per-token isolation, distinct UI session approval (rejecting MCP & anonymous even with valid Origin), one-time use, expiry, revision binding, and log redaction", async () => {
    let clockMs = Date.parse("2026-03-09T14:00:00.000Z");
    const fakeAw = await harness.createFakeAw({
      buckets: makeStandardAwBuckets("work-laptop"),
    });
    const repo = createInMemoryTimelineRepository({
      now: () => new Date(clockMs),
    });

    const readOnlyToken = generateLocalMcpToken();
    const writeOnlyNoReadToken = generateLocalMcpToken();
    const entriesOnlyToken = generateLocalMcpToken();
    const orgOnlyToken = generateLocalMcpToken();
    const entriesWithNotesToken = generateLocalMcpToken();
    const revokedToken = generateLocalMcpToken();
    const bootstrapSecret = "ui-bootstrap-secret-for-proposal-routes-123456";
    const logs = createLogCollector();

    const app = harness.trackApp(
      await createApp(
        resolveServerConfig({
          dataDir: harness.createTempDir(),
          serveClient: false,
          reportingTimeZone: "UTC",
          activityWatchUrl: fakeAw.url,
          uiBootstrapSecret: bootstrapSecret,
          mcpProposalTtlMs: 30_000,
          logger: true,
          now: () => new Date(clockMs),
          mcpTokens: [
            {
              id: "tok-readonly",
              label: "Readonly",
              tokenSha256: readOnlyToken.tokenSha256,
              scopes: [...DEFAULT_MCP_READ_SCOPES],
            },
            {
              id: "tok-write-no-read",
              label: "Write Only No Read",
              tokenSha256: writeOnlyNoReadToken.tokenSha256,
              scopes: ["write:entries"],
            },
            {
              id: "tok-entries",
              label: "Entries Agent",
              tokenSha256: entriesOnlyToken.tokenSha256,
              scopes: [...DEFAULT_MCP_READ_SCOPES, "write:entries"],
            },
            {
              id: "tok-org",
              label: "Org Agent",
              tokenSha256: orgOnlyToken.tokenSha256,
              scopes: [...DEFAULT_MCP_READ_SCOPES, "write:organization"],
            },
            {
              id: "tok-entries-notes",
              label: "Entries+Notes Agent",
              tokenSha256: entriesWithNotesToken.tokenSha256,
              scopes: [...DEFAULT_MCP_READ_SCOPES, "write:entries", "read:notes"],
            },
            {
              id: "tok-revoked",
              label: "Revoked Agent",
              tokenSha256: revokedToken.tokenSha256,
              scopes: [...DEFAULT_MCP_READ_SCOPES, "write:organization"],
              revoked: true,
            },
          ],
        }),
        { timelineRepository: repo, logStream: logs.stream },
      ),
    );

    const host = "127.0.0.1:43110";
    const origin = `http://${host}`;
    const privateNote = "Confidential client coaching note";
    const privateRationale = "Agent secret rationale text";

    // 1. Capabilities accurately distinguish read-only vs propose-writes
    const roCaps = parseMcpCapabilitiesResponseV1(
      (
        await app.inject({
          method: "GET",
          url: MCP_CAPABILITIES_ENDPOINT_PATH,
          headers: { host, authorization: `Bearer ${readOnlyToken.token}` },
        })
      ).json(),
    );
    expect(roCaps.mode).toBe("read-only");
    expect(roCaps.writesEnabled).toBe(false);

    const writeCaps = parseMcpCapabilitiesResponseV1(
      (
        await app.inject({
          method: "GET",
          url: MCP_CAPABILITIES_ENDPOINT_PATH,
          headers: { host, authorization: `Bearer ${entriesOnlyToken.token}` },
        })
      ).json(),
    );
    expect(writeCaps.mode).toBe("propose-writes");
    expect(writeCaps.writesEnabled).toBe(true);
    expect(writeCaps.approvalRequiredInUi).toBe(true);

    // 2. Unauthenticated & read-only tokens rejected BEFORE parsing malformed body (401 / 403, never 400)
    const unauthMalformed = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host },
      payload: { bad: true },
    });
    expect(unauthMalformed.statusCode).toBe(401);

    const roMalformed = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${readOnlyToken.token}` },
      payload: { bad: true },
    });
    expect(roMalformed.statusCode).toBe(403);

    // 2b. Write-only token lacking read:timeline is rejected (cannot exfiltrate saved entries via conflict previews)
    const writeNoRead = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${writeOnlyNoReadToken.token}` },
      payload: {
        operation: "create-entry",
        payload: {
          deviceId: "work-laptop",
          label: "Blocked exfiltration",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
        },
      },
    });
    expect(writeNoRead.statusCode).toBe(403);

    const roPropose = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${readOnlyToken.token}` },
      payload: {
        operation: "create-entry",
        payload: {
          deviceId: "work-laptop",
          label: "Blocked entry",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
        },
      },
    });
    expect(roPropose.statusCode).toBe(403);

    // 3. Domain scope isolation: entries-only cannot propose project; org-only cannot propose entry
    const wrongDomain1 = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${entriesOnlyToken.token}` },
      payload: {
        operation: "create-project",
        payload: { name: "Atlas", color: "indigo" },
      },
    });
    expect(wrongDomain1.statusCode).toBe(403);

    const wrongDomain2 = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${orgOnlyToken.token}` },
      payload: {
        operation: "create-entry",
        payload: {
          deviceId: "work-laptop",
          label: "Wrong scope entry",
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
        },
      },
    });
    expect(wrongDomain2.statusCode).toBe(403);

    // 4. Authorized entries proposal queues preview; note is redacted in MCP response without read:notes
    const createdRes = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${entriesOnlyToken.token}` },
      payload: {
        operation: "create-entry",
        payload: {
          deviceId: "work-laptop",
          label: "Atlas standup",
          note: privateNote,
          start: "2026-03-09T09:00:00.000Z",
          end: "2026-03-09T09:30:00.000Z",
        },
        rationale: privateRationale,
        idempotencyKey: "standup-1",
      },
    });
    expect(createdRes.statusCode).toBe(201);
    const created = parseMcpProposalResponseV1(createdRes.json());
    expect(created.proposal.preview.proposedNote).toBeNull();
    expect(created.proposal.preview.noteRedacted).toBe(true);
    expect(createdRes.body).not.toContain(privateNote);
    expect(repo.getState().currentRevision).toBe(0); // Not yet applied!
    expect(fakeAw.requests).toHaveLength(0); // Raw ActivityWatch untouched!

    // 5. Cross-token isolation: tok-org cannot read or cancel tok-entries' proposal
    const otherGet = await app.inject({
      method: "GET",
      url: `${MCP_PROPOSALS_ENDPOINT_PATH}/${created.proposal.id}`,
      headers: { host, authorization: `Bearer ${orgOnlyToken.token}` },
    });
    expect(otherGet.statusCode).toBe(404);

    const otherList = parseMcpProposalsListResponseV1(
      (
        await app.inject({
          method: "GET",
          url: MCP_PROPOSALS_ENDPOINT_PATH,
          headers: { host, authorization: `Bearer ${orgOnlyToken.token}` },
        })
      ).json(),
    );
    expect(otherList.proposals).toHaveLength(0);

    const otherCancel = await app.inject({
      method: "POST",
      url: `${MCP_PROPOSALS_ENDPOINT_PATH}/${created.proposal.id}/cancel`,
      headers: { host, authorization: `Bearer ${orgOnlyToken.token}` },
    });
    expect(otherCancel.statusCode).toBe(404);

    // 6. Establish a distinct authenticated UI session
    const uiSessionRes = await app.inject({
      method: "POST",
      url: SESSION_ENDPOINT_PATH,
      headers: {
        host,
        origin,
        [UI_BOOTSTRAP_HEADER_NAME]: bootstrapSecret,
      },
    });
    expect(uiSessionRes.statusCode).toBe(200);
    const cookieHeader = String(uiSessionRes.headers["set-cookie"] ?? "").split(";")[0] ?? "";
    const csrfToken = (uiSessionRes.json() as { csrfToken: string }).csrfToken;

    const approveUrl = `${EDIT_PROPOSALS_ENDPOINT_PATH}/${created.proposal.id}/approve`;
    const approvePayload = {
      previewHash: created.proposal.previewHash,
      expectedRevision: created.proposal.baseRevision,
    };

    // 7. Reject anonymous callers even with valid Origin header
    expect(
      (
        await app.inject({
          method: "GET",
          url: EDIT_PROPOSALS_ENDPOINT_PATH,
          headers: { host, origin },
        })
      ).statusCode,
    ).toBe(401);

    expect(
      (
        await app.inject({
          method: "POST",
          url: approveUrl,
          headers: { host, origin },
          payload: approvePayload,
        })
      ).statusCode,
    ).toBe(401);

    // 8. Reject UI cookie without valid CSRF token
    expect(
      (
        await app.inject({
          method: "POST",
          url: approveUrl,
          headers: { host, origin, cookie: cookieHeader },
          payload: approvePayload,
        })
      ).statusCode,
    ).toBe(401);

    expect(
      (
        await app.inject({
          method: "POST",
          url: approveUrl,
          headers: { host, origin, cookie: cookieHeader, [UI_CSRF_HEADER_NAME]: "wrong-csrf-token" },
          payload: approvePayload,
        })
      ).statusCode,
    ).toBe(401);

    // 9. Reject MCP token replay on approve/reject/list even WITH valid Origin AND valid UI cookie + CSRF
    for (const url of [
      EDIT_PROPOSALS_ENDPOINT_PATH,
      approveUrl,
      `${EDIT_PROPOSALS_ENDPOINT_PATH}/${created.proposal.id}/reject`,
    ]) {
      const method = url === EDIT_PROPOSALS_ENDPOINT_PATH ? "GET" : "POST";
      const replay = await app.inject({
        method,
        url,
        headers: {
          host,
          origin,
          cookie: cookieHeader,
          [UI_CSRF_HEADER_NAME]: csrfToken,
          authorization: `Bearer ${entriesOnlyToken.token}`,
        },
        ...(method === "POST" ? { payload: approvePayload } : {}),
      });
      expect(replay.statusCode).toBe(403);
      expect(parseApiErrorResponseV1(replay.json()).code).toBe("forbidden");
    }

    // Also verify there is NO approve route under /api/v1/mcp/*
    const fakeMcpApprove = await app.inject({
      method: "POST",
      url: `${MCP_PROPOSALS_ENDPOINT_PATH}/${created.proposal.id}/approve`,
      headers: { host, authorization: `Bearer ${entriesOnlyToken.token}` },
      payload: approvePayload,
    });
    expect(fakeMcpApprove.statusCode).toBe(405);

    // 10. Authenticated UI session lists full unredacted proposal for human review
    const uiListRes = await app.inject({
      method: "GET",
      url: EDIT_PROPOSALS_ENDPOINT_PATH,
      headers: { host, origin, cookie: cookieHeader },
    });
    expect(uiListRes.statusCode).toBe(200);
    const uiList = parseUiAgentProposalsResponseV1(uiListRes.json());
    expect(uiList.pendingCount).toBe(1);
    expect(uiList.proposals[0]?.preview.proposedNote).toBe(privateNote);
    expect(uiList.proposals[0]?.preview.noteRedacted).toBe(false);

    // 11. Authenticated UI session approves -> commits rev 1; replay fails with 409 proposal-already-resolved
    const approvedRes = await app.inject({
      method: "POST",
      url: approveUrl,
      headers: {
        host,
        origin,
        cookie: cookieHeader,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      payload: approvePayload,
    });
    expect(approvedRes.statusCode).toBe(200);
    const approved = parseApproveAgentProposalResponseV1(approvedRes.json());
    expect(approved.proposal.status).toBe("approved");
    expect(approved.mutation.revision).toBe(1);

    const replayApprove = await app.inject({
      method: "POST",
      url: approveUrl,
      headers: {
        host,
        origin,
        cookie: cookieHeader,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      payload: approvePayload,
    });
    expect(replayApprove.statusCode).toBe(409);
    expect(parseApiErrorResponseV1(replayApprove.json()).code).toBe("proposal-already-resolved");

    // 12. Audit log records mcp-approved actor provenance; UI undo reverts cleanly
    const revBeforeUndo = parseRevisionsResponseV1(
      (
        await app.inject({
          method: "GET",
          url: EDIT_REVISIONS_ENDPOINT_PATH,
          headers: { host, origin },
        })
      ).json(),
    );
    expect(revBeforeUndo.revisions[0]).toMatchObject({
      revision: 1,
      actorKind: "mcp-approved",
      actorTokenId: "tok-entries",
      actorTokenLabel: "Entries Agent",
      proposalId: created.proposal.id,
    });

    const undoRes = await app.inject({
      method: "POST",
      url: EDIT_UNDO_ENDPOINT_PATH,
      headers: {
        host,
        origin,
        cookie: cookieHeader,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      payload: { expectedRevision: 1 },
    });
    expect(undoRes.statusCode).toBe(200);
    expect(repo.listDeviceState("work-laptop").entries).toHaveLength(0);

    // 13. Expiry enforcement over HTTP (TTL = 30s)
    const expRes = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${entriesWithNotesToken.token}` },
      payload: {
        operation: "create-entry",
        payload: {
          deviceId: "work-laptop",
          label: "Expiring entry",
          note: "Visible to notes token",
          start: "2026-03-09T11:00:00.000Z",
          end: "2026-03-09T11:30:00.000Z",
        },
      },
    });
    expect(expRes.statusCode).toBe(201);
    const expProp = parseMcpProposalResponseV1(expRes.json());
    expect(expProp.proposal.preview.proposedNote).toBe("Visible to notes token");
    expect(expProp.proposal.preview.noteRedacted).toBe(false);

    clockMs += 31_000;
    const expiredApprove = await app.inject({
      method: "POST",
      url: `${EDIT_PROPOSALS_ENDPOINT_PATH}/${expProp.proposal.id}/approve`,
      headers: {
        host,
        origin,
        cookie: cookieHeader,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      payload: {
        previewHash: expProp.proposal.previewHash,
        expectedRevision: expProp.proposal.baseRevision,
      },
    });
    expect(expiredApprove.statusCode).toBe(409);
    expect(parseApiErrorResponseV1(expiredApprove.json()).code).toBe("proposal-expired");

    // 14. UI rejection works cleanly without mutating revision
    const toRejectRes = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${orgOnlyToken.token}` },
      payload: {
        operation: "create-project",
        payload: { name: "Rejected Proj", color: "rose" },
      },
    });
    const toReject = parseMcpProposalResponseV1(toRejectRes.json());
    const rejectedRes = await app.inject({
      method: "POST",
      url: `${EDIT_PROPOSALS_ENDPOINT_PATH}/${toReject.proposal.id}/reject`,
      headers: {
        host,
        origin,
        cookie: cookieHeader,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      payload: { reason: "Not needed" },
    });
    expect(rejectedRes.statusCode).toBe(200);
    expect(parseRejectAgentProposalResponseV1(rejectedRes.json()).proposal.status).toBe("rejected");

    // 14b. Stale approval submitting currentRevision (N+1) with a proposal previewed at baseRevision N is rejected (409)
    const staleBaseRes = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${orgOnlyToken.token}` },
      payload: {
        operation: "create-project",
        payload: { name: "Stale Check Proj", color: "mint" },
      },
    });
    const staleBase = parseMcpProposalResponseV1(staleBaseRes.json());
    const newerRev = repo.createProject({ name: "Intervening UI Project", color: "teal" }).revision;
    const staleWithNewRev = await app.inject({
      method: "POST",
      url: `${EDIT_PROPOSALS_ENDPOINT_PATH}/${staleBase.proposal.id}/approve`,
      headers: {
        host,
        origin,
        cookie: cookieHeader,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      payload: {
        previewHash: staleBase.proposal.previewHash,
        expectedRevision: newerRev,
      },
    });
    expect(staleWithNewRev.statusCode).toBe(409);
    expect(parseApiErrorResponseV1(staleWithNewRev.json()).code).toBe("revision-conflict");

    // 14c. update-entry replacing an existing private note without read:notes leaks neither old nor new note in MCP create/get/list
    const existingPrivateEntry = repo.createEntry({
      deviceId: "work-laptop",
      label: "Private Coaching",
      note: "Top-secret existing entry note",
      start: "2026-03-09T13:00:00.000Z",
      end: "2026-03-09T13:30:00.000Z",
    });
    const updNoteRes = await app.inject({
      method: "POST",
      url: MCP_PROPOSALS_ENDPOINT_PATH,
      headers: { host, authorization: `Bearer ${entriesOnlyToken.token}` },
      payload: {
        operation: "update-entry",
        entryId: existingPrivateEntry.entry?.id ?? "",
        payload: { note: "Top-secret replacement note" },
      },
    });
    expect(updNoteRes.statusCode).toBe(201);
    expect(updNoteRes.body).not.toContain("Top-secret existing entry note");
    expect(updNoteRes.body).not.toContain("Top-secret replacement note");
    const updNoteId = parseMcpProposalResponseV1(updNoteRes.json()).proposal.id;
    const getUpdRes = await app.inject({
      method: "GET",
      url: `${MCP_PROPOSALS_ENDPOINT_PATH}/${updNoteId}`,
      headers: { host, authorization: `Bearer ${entriesOnlyToken.token}` },
    });
    expect(getUpdRes.body).not.toContain("Top-secret existing entry note");
    expect(getUpdRes.body).not.toContain("Top-secret replacement note");

    // 14d. Approval of a proposal belonging to a revoked token is rejected (403), while human rejection succeeds
    const revokedPending = repo.createAgentProposal({
      tokenId: "tok-revoked",
      tokenLabel: "Revoked Agent",
      request: {
        operation: "create-category",
        payload: { name: "Revoked Cat", color: "gold" },
      },
      ttlMs: 60_000,
    });
    const approveRevoked = await app.inject({
      method: "POST",
      url: `${EDIT_PROPOSALS_ENDPOINT_PATH}/${revokedPending.id}/approve`,
      headers: {
        host,
        origin,
        cookie: cookieHeader,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      payload: {
        previewHash: revokedPending.previewHash,
        expectedRevision: revokedPending.baseRevision,
      },
    });
    expect(approveRevoked.statusCode).toBe(403);
    const rejectRevoked = await app.inject({
      method: "POST",
      url: `${EDIT_PROPOSALS_ENDPOINT_PATH}/${revokedPending.id}/reject`,
      headers: {
        host,
        origin,
        cookie: cookieHeader,
        [UI_CSRF_HEADER_NAME]: csrfToken,
      },
      payload: { reason: "Token revoked" },
    });
    expect(rejectRevoked.statusCode).toBe(200);

    // 14e. Queue-starvation resistance: 55 create+cancel cycles never hide an older pending proposal from UI list
    for (let i = 0; i < 55; i += 1) {
      const flood = repo.createAgentProposal({
        tokenId: "tok-org",
        tokenLabel: "Org Agent",
        request: {
          operation: "create-project",
          payload: { name: `Flood ${String(i)}`, color: "slate" },
        },
        ttlMs: 60_000,
      });
      repo.cancelAgentProposal(flood.id, { tokenId: "tok-org" });
    }
    const uiAfterFlood = parseUiAgentProposalsResponseV1(
      (
        await app.inject({
          method: "GET",
          url: EDIT_PROPOSALS_ENDPOINT_PATH,
          headers: { host, origin, cookie: cookieHeader },
        })
      ).json(),
    );
    expect(uiAfterFlood.pendingCount).toBeGreaterThanOrEqual(2);
    expect(uiAfterFlood.proposals.some((p) => p.id === staleBase.proposal.id)).toBe(true);
    expect(uiAfterFlood.proposals.some((p) => p.id === updNoteId)).toBe(true);

    // 15. Fastify logs never leak tokens, private notes, or rationales
    const logText = logs.getText();
    expect(logText.length).toBeGreaterThan(0);
    expect(logText).not.toContain(entriesOnlyToken.token);
    expect(logText).not.toContain(orgOnlyToken.token);
    expect(logText).not.toContain(privateNote);
    expect(logText).not.toContain(privateRationale);
  });
});
