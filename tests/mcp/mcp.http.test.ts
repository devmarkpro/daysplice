import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_MCP_READ_SCOPES,
  MCP_MAX_RESPONSE_BYTES,
  type McpScopeV1,
} from "../../src/contracts/index.ts";
import { createDayspliceMcpHttpHandler } from "../../src/mcp/index.ts";
import { createDayspliceService, type DayspliceService } from "../../src/server/service.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";

const READ_TOKEN = "dsp_mcp_http_readonly_test_token_0123456789abcdef";
const WRITE_TOKEN = "dsp_mcp_http_write_test_token_0123456789abcdef01";
const REVOKED_TOKEN = "dsp_mcp_http_revoked_test_token_0123456789abcdef";
const EXPIRED_TOKEN = "dsp_mcp_http_expired_test_token_0123456789abcdef";
const PRIVATE_TITLE = "Synthetic Private Streamable HTTP Title";

function rawHttpRequest(
  urlString: string,
  options: {
    readonly method?: string;
    readonly headers?: Record<string, string>;
    readonly body?: string;
  } = {},
): Promise<{
  readonly status: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly text: string;
}> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      urlString,
      {
        method: options.method ?? "GET",
        headers: options.headers ?? {},
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

async function startFakeActivityWatch(): Promise<{
  readonly url: string;
  readonly close: () => Promise<void>;
}> {
  const buckets = {
    "aw-watcher-window_test-machine": {
      id: "aw-watcher-window_test-machine",
      type: "currentwindow",
      client: "aw-watcher-window",
      hostname: "test-machine",
    },
    "aw-watcher-afk_test-machine": {
      id: "aw-watcher-afk_test-machine",
      type: "afkstatus",
      client: "aw-watcher-afk",
      hostname: "test-machine",
    },
  };
  const events: Record<string, readonly unknown[]> = {
    "aw-watcher-window_test-machine": [
      {
        id: 1,
        timestamp: "2026-03-09T09:00:00.000Z",
        duration: 1800,
        data: { app: "Code", title: PRIVATE_TITLE },
      },
    ],
    "aw-watcher-afk_test-machine": [
      {
        id: 1,
        timestamp: "2026-03-09T09:00:00.000Z",
        duration: 1800,
        data: { status: "not-afk" },
      },
    ],
  };

  const server = http.createServer((req, res) => {
    const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json");
    if (parsed.pathname === "/api/0/buckets/" || parsed.pathname === "/api/0/buckets") {
      res.end(JSON.stringify(buckets));
      return;
    }
    const match = /^\/api\/0\/buckets\/([^/]+)\/events$/.exec(parsed.pathname);
    if (match?.[1] !== undefined) {
      res.end(JSON.stringify(events[decodeURIComponent(match[1])] ?? []));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (addr === null || typeof addr !== "object") {
    throw new Error("Expected fake AW address");
  }
  return {
    url: `http://127.0.0.1:${String(addr.port)}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe("Loopback Streamable HTTP MCP transport (/mcp)", () => {
  const services: DayspliceService[] = [];
  const clients: Client[] = [];
  const awClosers: (() => Promise<void>)[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const client of clients.splice(0)) {
      await client.close().catch(() => undefined);
    }
    for (const service of services.splice(0)) {
      await service.stop();
    }
    for (const close of awClosers.splice(0)) {
      await close();
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  async function startTestService(options: {
    readonly allowWriteProposals?: boolean;
    readonly extraTokens?: readonly {
      readonly id: string;
      readonly label: string;
      readonly token: string;
      readonly scopes: readonly McpScopeV1[];
      readonly revoked?: boolean;
    }[];
  } = {}) {
    const aw = await startFakeActivityWatch();
    awClosers.push(aw.close);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-mcp-http-test-"));
    tempDirs.push(dataDir);
    const uiBootstrapSecret = "bootstrap-secret-streamable-http-test-123456";

    const mcpHttpHandler = createDayspliceMcpHttpHandler({
      serverVersion: "0.1.0-test",
      allowWriteProposals: options.allowWriteProposals === true,
    });

    const service = createDayspliceService(
      {
        host: "127.0.0.1",
        port: 0,
        dataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: aw.url,
        uiBootstrapSecret,
        mcpAllowWriteProposals: options.allowWriteProposals === true,
        mcpTokens: [
          {
            id: "http-ro",
            label: "HTTP Read Only",
            token: READ_TOKEN,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
          },
          {
            id: "http-write",
            label: "HTTP Proposal Client",
            token: WRITE_TOKEN,
            scopes: [...DEFAULT_MCP_READ_SCOPES, "read:ai", "write:entries"],
          },
          {
            id: "http-revoked",
            label: "HTTP Revoked",
            token: REVOKED_TOKEN,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
            revoked: true,
          },
          {
            id: "http-expired",
            label: "HTTP Expired",
            token: EXPIRED_TOKEN,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
            expiresAt: "2020-01-01T00:00:00.000Z",
          },
          ...(options.extraTokens ?? []),
        ],
      },
      {
        timelineRepository: createInMemoryTimelineRepository(),
        mcpHttpHandler,
      },
    );
    services.push(service);
    const address = await service.start();
    return { baseUrl: address.baseUrl, uiBootstrapSecret };
  }

  it("serves read-only MCP tools over StreamableHTTPClientTransport with default redaction and rejects writes", async () => {
    const { baseUrl } = await startTestService({ allowWriteProposals: false });
    expect(new URL(baseUrl).port).not.toBe("43110");
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${READ_TOKEN}`,
        },
      },
    });
    const client = new Client({ name: "http-ro-client", version: "1.0.0" });
    clients.push(client);
    await client.connect(transport);

    const listed = await client.listTools();
    expect(listed.tools.map((t) => t.name)).toHaveLength(13);
    expect(listed.tools.some((t) => t.name.startsWith("daysplice_propose_"))).toBe(false);

    const caps = await client.callTool({ name: "daysplice_get_capabilities", arguments: {} });
    expect(caps.isError).toBeFalsy();
    const capsBody = caps.structuredContent as { readonly tokenId: string; readonly mode: string };
    expect(capsBody.tokenId).toBe("http-ro");
    expect(capsBody.mode).toBe("read-only");

    const timeline = await client.callTool({
      name: "daysplice_get_edited_timeline",
      arguments: { deviceId: "test-machine", date: "2026-03-09" },
    });
    expect(timeline.isError).toBeFalsy();
    expect(JSON.stringify(timeline.structuredContent)).not.toContain(PRIVATE_TITLE);
    const tl = timeline.structuredContent as {
      readonly observed: { readonly totals: { readonly activeMs: number } };
      readonly edited: { readonly totals: { readonly activeMs: number } };
    };
    expect(tl.observed.totals.activeMs).toBe(1_800_000);
    expect(tl.edited.totals.activeMs).toBe(1_800_000);

    const deniedAi = await client.callTool({
      name: "daysplice_list_ai_artifacts",
      arguments: { deviceId: "test-machine", date: "2026-03-09" },
    });
    expect(deniedAi.isError).toBe(true);

    const deniedWrite = await client.callTool({
      name: "daysplice_propose_entry_edit",
      arguments: {},
    });
    expect(deniedWrite.isError).toBe(true);
    expect(JSON.stringify(deniedWrite.content)).toContain("read-only-mode");
  });

  it("supports opt-in write proposals over Streamable HTTP MCP with UI-only approval and Undo", async () => {
    const { baseUrl, uiBootstrapSecret } = await startTestService({ allowWriteProposals: true });

    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${WRITE_TOKEN}`,
        },
      },
    });
    const client = new Client({ name: "http-proposal-client", version: "1.0.0" });
    clients.push(client);
    await client.connect(transport);

    const listed = await client.listTools();
    expect(listed.tools.some((t) => t.name === "daysplice_propose_work_block_edit")).toBe(true);

    const proposed = await client.callTool({
      name: "daysplice_propose_work_block_edit",
      arguments: {
        operation: "create-work-block",
        deviceId: "test-machine",
        label: "HTTP MCP Focus Block",
        start: "2026-03-09T09:00:00Z",
        end: "2026-03-09T09:30:00Z",
      },
    });
    expect(proposed.isError).toBeFalsy();
    const proposal = (
      proposed.structuredContent as {
        readonly proposal: {
          readonly id: string;
          readonly status: string;
          readonly baseRevision: number;
          readonly previewHash: string;
        };
      }
    ).proposal;
    expect(proposal.status).toBe("pending");

    // Establish authenticated UI session via bootstrap secret
    const sessionRes = await rawHttpRequest(`${baseUrl}/api/v1/session`, {
      method: "POST",
      headers: {
        Origin: baseUrl,
        "x-daysplice-bootstrap": uiBootstrapSecret,
      },
    });
    expect(sessionRes.status).toBe(200);
    const cookieHeader = String(
      Array.isArray(sessionRes.headers["set-cookie"])
        ? sessionRes.headers["set-cookie"][0]
        : sessionRes.headers["set-cookie"] ?? "",
    ).split(";")[0] ?? "";
    const { csrfToken } = JSON.parse(sessionRes.text) as { readonly csrfToken: string };

    const approveRes = await rawHttpRequest(
      `${baseUrl}/api/v1/edits/proposals/${proposal.id}/approve`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: baseUrl,
          Cookie: cookieHeader,
          "x-daysplice-csrf": csrfToken,
        },
        body: JSON.stringify({
          expectedRevision: proposal.baseRevision,
          previewHash: proposal.previewHash,
        }),
      },
    );
    expect(approveRes.status).toBe(200);

    const sessionsAfterApprove = await client.callTool({
      name: "daysplice_get_sessions",
      arguments: { deviceId: "test-machine", date: "2026-03-09" },
    });
    expect(JSON.stringify(sessionsAfterApprove.structuredContent)).toContain("HTTP MCP Focus Block");

    const undoRes = await rawHttpRequest(`${baseUrl}/api/v1/edits/undo`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        Cookie: cookieHeader,
        "x-daysplice-csrf": csrfToken,
      },
      body: JSON.stringify({ expectedRevision: proposal.baseRevision + 1 }),
    });
    expect(undoRes.status).toBe(200);

    const sessionsAfterUndo = await client.callTool({
      name: "daysplice_get_sessions",
      arguments: { deviceId: "test-machine", date: "2026-03-09" },
    });
    expect(JSON.stringify(sessionsAfterUndo.structuredContent)).not.toContain(
      "HTTP MCP Focus Block",
    );
  });

  it("enforces authentication, loopback Host, Origin/Sec-Fetch-Site, autopilot rejection, 405, and body limits on /mcp", async () => {
    const { baseUrl } = await startTestService();

    // Unauthenticated POST -> 401 + WWW-Authenticate: Bearer + no-store
    const unauthPost = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(unauthPost.status).toBe(401);
    expect(unauthPost.headers["www-authenticate"]).toBe("Bearer");
    expect(unauthPost.headers["cache-control"]).toBe("no-store");
    expect(unauthPost.headers["x-content-type-options"]).toBe("nosniff");

    // Unauthenticated browser-like GET /mcp -> 401 JSON (never SPA HTML or Set-Cookie)
    const unauthNavGet = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "Sec-Fetch-Site": "none",
        "Sec-Fetch-Mode": "navigate",
        "Sec-Fetch-Dest": "document",
      },
    });
    expect(unauthNavGet.status).toBe(401);
    expect(unauthNavGet.headers["set-cookie"]).toBeUndefined();

    // Unknown well-formed Bearer token -> 401 + WWW-Authenticate: Bearer
    const unknownTokenRes = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: "Bearer dsp_mcp_unknown_wellformed_token_0123456789abcdef",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(unknownTokenRes.status).toBe(401);
    expect(unknownTokenRes.headers["www-authenticate"]).toBe("Bearer");

    // Revoked token -> 401
    const revokedRes = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${REVOKED_TOKEN}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(revokedRes.status).toBe(401);

    // Forged scope header -> 403
    const forgedScope = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${READ_TOKEN}`,
        "x-daysplice-scopes": "read:titles",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(forgedScope.status).toBe(403);

    // Autopilot trigger token -> 403
    const autopilotToken = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: "Bearer dsp_auto_0123456789abcdefghijklmnopqrstuvwxyzABCDEFG",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(autopilotToken.status).toBe(403);

    // Cross-origin Origin -> 403
    const crossOrigin = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${READ_TOKEN}`,
        Origin: "http://evil.example",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(crossOrigin.status).toBe(403);

    // Cross-site Sec-Fetch-Site -> 403
    const crossSite = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${READ_TOKEN}`,
        "Sec-Fetch-Site": "cross-site",
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(crossSite.status).toBe(403);

    // Non-loopback Host -> 403
    const badHost = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Host: "evil.example:43110",
        Authorization: `Bearer ${READ_TOKEN}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(badHost.status).toBe(403);

    // Authenticated GET and DELETE -> 405 with Allow: POST, no session cookie
    for (const method of ["GET", "DELETE"] as const) {
      const methodRes = await rawHttpRequest(`${baseUrl}/mcp`, {
        method,
        headers: {
          Authorization: `Bearer ${READ_TOKEN}`,
          Accept: "text/event-stream",
        },
      });
      expect(methodRes.status).toBe(405);
      expect(methodRes.headers["allow"]).toBe("POST");
      expect(methodRes.headers["set-cookie"]).toBeUndefined();
    }

    // Oversized body (>256 KiB) -> 413
    const hugeBody = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "daysplice_get_capabilities", arguments: { pad: "a".repeat(270_000) } },
    });
    const tooLarge = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${READ_TOKEN}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: hugeBody,
    });
    expect(tooLarge.status).toBe(413);

    // Expired token -> 401
    const expiredRes = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${EXPIRED_TOKEN}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(expiredRes.status).toBe(401);

    // Encoded /%6dcp target must still enforce /mcp auth & 405 policy (never SPA fallback)
    const encodedGet = await rawHttpRequest(`${baseUrl}/%6dcp`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${READ_TOKEN}`,
        Accept: "text/html",
      },
    });
    expect(encodedGet.status).toBe(405);
    expect(encodedGet.headers["allow"]).toBe("POST");
    expect(encodedGet.headers["x-content-type-options"]).toBe("nosniff");
    expect(encodedGet.headers["set-cookie"]).toBeUndefined();

    // Unsupported Content-Type -> 415 with no-store and nosniff headers
    const wrongContentType = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${READ_TOKEN}`,
        "Content-Type": "text/plain",
        Accept: "application/json, text/event-stream",
      },
      body: "not-json",
    });
    expect(wrongContentType.status).toBe(415);
    expect(wrongContentType.headers["cache-control"]).toBe("no-store");
    expect(wrongContentType.headers["x-content-type-options"]).toBe("nosniff");

    // Unknown subpath under /mcp/ -> 404 JSON (authenticated), never SPA HTML
    const subPath = await rawHttpRequest(`${baseUrl}/mcp/unknown`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${READ_TOKEN}`,
        Accept: "text/html",
      },
    });
    expect(subPath.status).toBe(404);
    expect(subPath.headers["set-cookie"]).toBeUndefined();
  });

  it("cleans up without hanging when a Streamable HTTP MCP client disconnects mid-request", async () => {
    // Slow upstream ActivityWatch server that holds responses open until closed
    const heldResponses: http.ServerResponse[] = [];
    let resolveUpstreamReached!: () => void;
    const upstreamReached = new Promise<void>((resolve) => {
      resolveUpstreamReached = resolve;
    });
    const slowAw = http.createServer((_req, res) => {
      heldResponses.push(res);
      resolveUpstreamReached();
    });
    await new Promise<void>((resolve) => slowAw.listen(0, "127.0.0.1", resolve));
    const slowAwAddr = slowAw.address();
    if (slowAwAddr === null || typeof slowAwAddr !== "object") {
      throw new Error("Expected slow AW port");
    }
    awClosers.push(async () => {
      for (const res of heldResponses) {
        res.destroy();
      }
      await new Promise<void>((resolve) => slowAw.close(() => resolve()));
    });

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-mcp-abort-test-"));
    tempDirs.push(dataDir);
    const service = createDayspliceService(
      {
        host: "127.0.0.1",
        port: 0,
        dataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: `http://127.0.0.1:${String(slowAwAddr.port)}`,
        mcpTokens: [
          {
            id: "http-abort",
            label: "HTTP Abort Test",
            token: READ_TOKEN,
            scopes: [...DEFAULT_MCP_READ_SCOPES],
          },
        ],
      },
      {
        timelineRepository: createInMemoryTimelineRepository(),
        mcpHttpHandler: createDayspliceMcpHttpHandler({
          serverVersion: "0.1.0-test",
          requestTimeoutMs: 5_000,
        }),
      },
    );
    services.push(service);
    const address = await service.start();

    // Send a tool call, confirm ActivityWatch actually received it, then drop the TCP connection
    await new Promise<void>((resolve, reject) => {
      let reachedUpstream = false;
      const req = http.request(
        `${address.baseUrl}/mcp`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${READ_TOKEN}`,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
        },
        (res) => {
          reject(
            new Error(
              `Expected request to stay pending at slow upstream, but received HTTP ${String(res.statusCode)}.`,
            ),
          );
        },
      );
      req.on("error", (err) => {
        if (reachedUpstream) {
          resolve();
        } else {
          reject(err);
        }
      });
      req.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "daysplice_list_devices", arguments: {} },
        }),
      );
      req.end();

      upstreamReached.then(() => {
        reachedUpstream = true;
        expect(heldResponses).toHaveLength(1);
        req.destroy();
        resolve();
      }, reject);
    });

    // service.stop() must complete promptly without hanging on leaked MCP promises
    const stopStart = Date.now();
    await service.stop();
    expect(Date.now() - stopStart).toBeLessThan(3_000);
  });

  it("enforces the default 256 KiB response-size cap after MCP dual serialization while allowing near-limit responses", async () => {
    // Build a dense synthetic day whose internal /api/v1/mcp/timeline payload is ~145-180 KiB
    // (valid under 256 KiB on REST), so MCP dual serialization (text + structuredContent) crosses 256 KiB.
    const denseWindowEvents = Array.from({ length: 180 }, (_, idx) => {
      const startMs = Date.parse("2026-03-09T08:00:00.000Z") + idx * 60_000;
      const appTag = idx % 2 === 0 ? "SyntheticStudioAlpha" : "SyntheticEditorBeta";
      return {
        id: idx + 1,
        timestamp: new Date(startMs).toISOString(),
        duration: 60,
        data: {
          app: `${appTag}-${String(idx).padStart(3, "0")}-${"x".repeat(45)}`,
          title: `Synthetic Dense Title ${String(idx)} ${"t".repeat(180)}`,
        },
      };
    });
    const denseAfkEvents = [
      {
        id: 1,
        timestamp: "2026-03-09T08:00:00.000Z",
        duration: 180 * 60,
        data: { status: "not-afk" },
      },
    ];
    const denseBuckets = {
      "aw-watcher-window_dense-host": {
        id: "aw-watcher-window_dense-host",
        type: "currentwindow",
        client: "aw-watcher-window",
        hostname: "dense-host",
      },
      "aw-watcher-afk_dense-host": {
        id: "aw-watcher-afk_dense-host",
        type: "afkstatus",
        client: "aw-watcher-afk",
        hostname: "dense-host",
      },
    };
    const denseAw = http.createServer((req, res) => {
      const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
      res.setHeader("Content-Type", "application/json");
      if (parsed.pathname === "/api/0/buckets/" || parsed.pathname === "/api/0/buckets") {
        res.end(JSON.stringify(denseBuckets));
        return;
      }
      if (parsed.pathname.includes("aw-watcher-window_dense-host")) {
        res.end(JSON.stringify(denseWindowEvents));
        return;
      }
      res.end(JSON.stringify(denseAfkEvents));
    });
    await new Promise<void>((resolve) => denseAw.listen(0, "127.0.0.1", resolve));
    const denseAddr = denseAw.address();
    if (denseAddr === null || typeof denseAddr !== "object") {
      throw new Error("Expected dense AW port");
    }
    awClosers.push(() => new Promise<void>((resolve) => denseAw.close(() => resolve())));

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-mcp-cap-test-"));
    tempDirs.push(dataDir);
    const titlesToken = "dsp_mcp_http_dense_titles_token_0123456789abcdef";

    const service = createDayspliceService(
      {
        host: "127.0.0.1",
        port: 0,
        dataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: `http://127.0.0.1:${String(denseAddr.port)}`,
        mcpTokens: [
          {
            id: "http-dense",
            label: "HTTP Dense Titles",
            token: titlesToken,
            scopes: [...DEFAULT_MCP_READ_SCOPES, "read:titles"],
          },
        ],
      },
      {
        timelineRepository: createInMemoryTimelineRepository(),
        mcpHttpHandler: createDayspliceMcpHttpHandler({
          serverVersion: "0.1.0-test",
        }),
      },
    );
    services.push(service);
    const { baseUrl } = await service.start();

    // Confirm internal REST /api/v1/mcp/timeline with limit=180 is strictly under 256 KiB
    const restRes = await rawHttpRequest(
      `${baseUrl}/api/v1/mcp/timeline?deviceId=dense-host&date=2026-03-09&limit=180`,
      { headers: { Authorization: `Bearer ${titlesToken}` } },
    );
    expect(restRes.status).toBe(200);
    const restBytes = Buffer.byteLength(restRes.text, "utf8");
    expect(restBytes).toBeGreaterThan(130_000);
    expect(restBytes).toBeLessThan(MCP_MAX_RESPONSE_BYTES);

    // Same query over POST /mcp expands >256 KiB after dual text + structuredContent serialization -> 413
    const overLimitRes = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${titlesToken}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "daysplice_get_edited_timeline",
          arguments: { deviceId: "dense-host", date: "2026-03-09", limit: 180 },
        },
      }),
    });
    expect(overLimitRes.status).toBe(413);
    expect(overLimitRes.headers["cache-control"]).toBe("no-store");
    expect(overLimitRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(JSON.parse(overLimitRes.text)).toMatchObject({ code: "response-too-large" });

    // Near-limit query (limit=90) fits safely within the default 256 KiB HTTP cap -> 200 OK
    const nearLimitRes = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${titlesToken}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "daysplice_get_edited_timeline",
          arguments: { deviceId: "dense-host", date: "2026-03-09", limit: 90 },
        },
      }),
    });
    expect(nearLimitRes.status).toBe(200);
    const nearLimitBytes = Buffer.byteLength(nearLimitRes.text, "utf8");
    expect(nearLimitBytes).toBeGreaterThan(100_000);
    expect(nearLimitBytes).toBeLessThanOrEqual(MCP_MAX_RESPONSE_BYTES);
  });

  it("rejects write proposals that fit under 160 KiB stored but exceed 256 KiB after MCP dual serialization before persistence", async () => {
    // 50 synthetic window events with long app labels produce a ~132 KiB preview (< 160 KiB stored limit)
    // for a single tiny rule (~0.5 KiB), yet MCP dual serialization (text + structuredContent) exceeds 256 KiB.
    const denseExamplesWindow = Array.from({ length: 50 }, (_, idx) => ({
      id: idx + 1,
      timestamp: new Date(Date.parse("2026-03-09T09:00:00.000Z") + idx * 60_000).toISOString(),
      duration: 60,
      data: {
        app: `SyntheticLongApp-${String(idx).padStart(2, "0")}-${"a".repeat(1900)}`,
        title: "Synthetic Example Title",
      },
    }));
    const denseExamplesAfk = [
      {
        id: 1,
        timestamp: "2026-03-09T09:00:00.000Z",
        duration: 50 * 60,
        data: { status: "not-afk" },
      },
    ];
    const denseExamplesBuckets = {
      "aw-watcher-window_prop-host": {
        id: "aw-watcher-window_prop-host",
        type: "currentwindow",
        client: "aw-watcher-window",
        hostname: "prop-host",
      },
      "aw-watcher-afk_prop-host": {
        id: "aw-watcher-afk_prop-host",
        type: "afkstatus",
        client: "aw-watcher-afk",
        hostname: "prop-host",
      },
    };
    const propAw = http.createServer((req, res) => {
      const parsed = new URL(req.url ?? "/", "http://127.0.0.1");
      res.setHeader("Content-Type", "application/json");
      if (parsed.pathname === "/api/0/buckets/" || parsed.pathname === "/api/0/buckets") {
        res.end(JSON.stringify(denseExamplesBuckets));
        return;
      }
      if (parsed.pathname.includes("aw-watcher-window_prop-host")) {
        res.end(JSON.stringify(denseExamplesWindow));
        return;
      }
      res.end(JSON.stringify(denseExamplesAfk));
    });
    await new Promise<void>((resolve) => propAw.listen(0, "127.0.0.1", resolve));
    const propAwAddr = propAw.address();
    if (propAwAddr === null || typeof propAwAddr !== "object") {
      throw new Error("Expected proposal AW port");
    }
    awClosers.push(() => new Promise<void>((resolve) => propAw.close(() => resolve())));

    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-mcp-prop-cap-"));
    tempDirs.push(dataDir);
    const rulesToken = "dsp_mcp_http_rules_cap_token_0123456789abcdef01";
    const repo = createInMemoryTimelineRepository();
    const project = repo.createProject({ name: "Atlas", color: "teal" }).project;
    if (project === null || project === undefined) {
      throw new Error("Expected created project");
    }

    const service = createDayspliceService(
      {
        host: "127.0.0.1",
        port: 0,
        dataDir,
        serveClient: false,
        reportingTimeZone: "UTC",
        activityWatchUrl: `http://127.0.0.1:${String(propAwAddr.port)}`,
        mcpAllowWriteProposals: true,
        mcpTokens: [
          {
            id: "http-rules-cap",
            label: "HTTP Rules Cap",
            token: rulesToken,
            scopes: [...DEFAULT_MCP_READ_SCOPES, "read:rule-patterns", "write:rules"],
          },
        ],
      },
      {
        timelineRepository: repo,
        mcpHttpHandler: createDayspliceMcpHttpHandler({
          serverVersion: "0.1.0-test",
          allowWriteProposals: true,
        }),
      },
    );
    services.push(service);
    const { baseUrl } = await service.start();

    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${rulesToken}` } },
    });
    const client = new Client({ name: "http-rules-cap-client", version: "1.0.0" });
    clients.push(client);
    await client.connect(transport);

    const res = await client.callTool({
      name: "daysplice_propose_rule_revision",
      arguments: {
        deviceId: "prop-host",
        date: "2026-03-09",
        maxExamples: 50,
        rules: [
          {
            id: "rule-match-long-apps",
            name: "Match Long Synthetic Apps",
            enabled: true,
            priority: 0,
            matchMode: "all",
            conditions: [
              { field: "app", operator: "contains", value: "SyntheticLongApp-" },
            ],
            projectId: project.id,
            categoryId: null,
          },
        ],
      },
    });
    expect(res.isError).toBe(true);
    expect(JSON.stringify(res.content)).toContain("response-too-large");
    // Error mentions the 256 KiB MCP response cap (proving the dual-serialized check rejected it before persistence, not the 160 KiB stored limit)
    expect(JSON.stringify(res.content)).toContain(String(MCP_MAX_RESPONSE_BYTES));
    // Crucially, ZERO pending or ghost proposals exist in storage after rejection
    expect(repo.listAgentProposals({}).proposals).toHaveLength(0);

    // JSON-RPC batch requests containing a valid proposal must be rejected with 400 before dispatch (zero proposals persisted)
    const batchRes = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${rulesToken}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify([
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "daysplice_propose_rule_revision",
            arguments: {
              deviceId: "prop-host",
              date: "2026-03-09",
              maxExamples: 1,
              rules: [
                {
                  id: "small-batch-rule",
                  name: "Small Batch Rule",
                  enabled: true,
                  priority: 0,
                  matchMode: "all",
                  conditions: [{ field: "app", operator: "contains", value: "SyntheticLongApp-" }],
                  projectId: project.id,
                  categoryId: null,
                },
              ],
            },
          },
        },
        {
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "daysplice_get_capabilities", arguments: {} },
        },
      ]),
    });
    expect(batchRes.status).toBe(400);
    expect(repo.listAgentProposals({}).proposals).toHaveLength(0);

    // Oversized JSON-RPC string request id (>128 bytes) must be rejected with 400 before dispatch (zero proposals persisted)
    const longIdRes = await rawHttpRequest(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${rulesToken}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: "x".repeat(200),
        method: "tools/call",
        params: {
          name: "daysplice_propose_rule_revision",
          arguments: {
            deviceId: "prop-host",
            date: "2026-03-09",
            maxExamples: 1,
            rules: [
              {
                id: "small-id-rule",
                name: "Small Id Rule",
                enabled: true,
                priority: 0,
                matchMode: "all",
                conditions: [{ field: "app", operator: "contains", value: "SyntheticLongApp-" }],
                projectId: project.id,
                categoryId: null,
              },
            ],
          },
        },
      }),
    });
    expect(longIdRes.status).toBe(400);
    expect(repo.listAgentProposals({}).proposals).toHaveLength(0);
  });

  it("aborts cleanly when signal fires while streaming a direct Request body without parsedBody", async () => {
    const handler = createDayspliceMcpHttpHandler({ serverVersion: "0.1.0-test" });
    let cancelled = false;
    const hangingStream = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request("http://127.0.0.1:43110/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      },
      body: hangingStream,
      // Node Request with ReadableStream body requires duplex: "half"
      ...({ duplex: "half" } as Record<string, unknown>),
    });
    const controller = new AbortController();
    const pending = handler({
      request,
      token: READ_TOKEN,
      serviceUrl: "http://127.0.0.1:43110",
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 30);
    const response = await pending;
    expect(response.status).toBe(499);
    expect(cancelled).toBe(true);
  });
});
