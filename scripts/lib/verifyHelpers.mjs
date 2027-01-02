import assert from "node:assert/strict";
import http from "node:http";
import capabilities from "../../fixtures/contracts/mcp-capabilities.v1.json" with { type: "json" };

export async function verifyReadTools(client) {
  const { tools } = await client.listTools();
  const names = (entries) => entries.map(({ name }) => name).sort((a, b) => a.localeCompare(b));
  assert.deepEqual(names(tools), names(capabilities.tools));
}

/**
 * Shared local HTTP helper for packaging verification scripts (`verify-sea.mjs`, `verify-docker.mjs`).
 */
export function httpRequest(urlString, options = {}) {
  const timeoutMs = options.timeoutMs ?? 10_000;
  return new Promise((resolve, reject) => {
    let settled = false;
    const req = http.request(
      urlString,
      {
        method: options.method ?? "GET",
        headers: options.headers ?? {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers,
              text: Buffer.concat(chunks).toString("utf8"),
            });
          }
        });
      },
    );
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        const timeoutErr = new Error(
          `HTTP request timed out (${String(timeoutMs)}ms): ${urlString}`,
        );
        req.destroy(timeoutErr);
        reject(timeoutErr);
      }
    }, timeoutMs);
    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

/**
 * Starts a minimal synthetic ActivityWatch-compatible HTTP server with invented fixture events.
 * Optionally enforces strict `Host: 127.0.0.1:<port>` validation to verify container gateway rewriting.
 */
export async function startSyntheticActivityWatch({
  hostname,
  privateTitle,
  listenHost = "127.0.0.1",
  requireLoopbackHostHeader = false,
}) {
  const windowBucketId = `aw-watcher-window_${hostname}`;
  const afkBucketId = `aw-watcher-afk_${hostname}`;
  const buckets = {
    [windowBucketId]: {
      id: windowBucketId,
      type: "currentwindow",
      client: "aw-watcher-window",
      hostname,
    },
    [afkBucketId]: {
      id: afkBucketId,
      type: "afkstatus",
      client: "aw-watcher-afk",
      hostname,
    },
  };
  const eventsByBucket = {
    [windowBucketId]: [
      {
        id: 1,
        timestamp: "2026-03-09T09:00:00.000Z",
        duration: 1800,
        data: { app: "VS Code", title: privateTitle },
      },
    ],
    [afkBucketId]: [
      {
        id: 1,
        timestamp: "2026-03-09T09:00:00.000Z",
        duration: 1800,
        data: { status: "not-afk" },
      },
    ],
  };

  let verifiedLoopbackHostHeaderCount = 0;

  const server = http.createServer((req, res) => {
    if (requireLoopbackHostHeader) {
      const addr = server.address();
      const expectedHost =
        addr !== null && typeof addr === "object" ? `127.0.0.1:${String(addr.port)}` : "";
      if (req.headers.host !== expectedHost) {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            message: `host header is invalid (expected ${expectedHost}, got ${req.headers.host ?? ""})`,
          }),
        );
        return;
      }
      verifiedLoopbackHostHeaderCount += 1;
    }

    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json");
    if (reqUrl.pathname === "/api/0/buckets/" || reqUrl.pathname === "/api/0/buckets") {
      res.end(JSON.stringify(buckets));
      return;
    }
    const match = /^\/api\/0\/buckets\/([^/]+)\/events$/.exec(reqUrl.pathname);
    if (match?.[1] !== undefined) {
      const bucketId = decodeURIComponent(match[1]);
      res.end(JSON.stringify(eventsByBucket[bucketId] ?? []));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise((resolve) => server.listen(0, listenHost, resolve));
  const addr = server.address();
  assert(addr !== null && typeof addr === "object");
  return {
    port: addr.port,
    url: `http://127.0.0.1:${String(addr.port)}`,
    getVerifiedHostHeaderCount: () => verifiedLoopbackHostHeaderCount,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
