import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const execFileAsync = promisify(execFile);
const IMAGE_TAG = process.argv[2] ?? process.env["DAYSPLICE_DOCKER_IMAGE"] ?? "daysplice:local";
const NAV_HEADERS = {
  Accept: "text/html,application/xhtml+xml",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Dest": "document",
};

function buildDockerCliEnv() {
  const forwardedKeys = [
    "PATH",
    "HOME",
    "USER",
    "TMPDIR",
    "DOCKER_HOST",
    "DOCKER_CONTEXT",
    "DOCKER_CONFIG",
    "DOCKER_TLS_VERIFY",
    "DOCKER_CERT_PATH",
  ];
  const env = {};
  for (const key of forwardedKeys) {
    const value = process.env[key];
    if (value !== undefined) {
      env[key] = value;
    }
  }
  return env;
}

async function runDocker(args, options = {}) {
  try {
    const { stdout, stderr } = await execFileAsync("docker", [...args], {
      timeout: options.timeoutMs ?? 30_000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error) {
    return {
      exitCode: typeof error?.code === "number" ? error.code : 1,
      stdout: error?.stdout ?? "",
      stderr: error?.stderr ?? "",
    };
  }
}

function httpRequest(urlString, options = {}) {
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

async function waitForHealth(baseUrl, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "not ready";
  while (Date.now() < deadline) {
    try {
      const res = await httpRequest(`${baseUrl}/api/v1/health`, { timeoutMs: 2_000 });
      if (res.status === 200) {
        return JSON.parse(res.text);
      }
      lastErr = `HTTP ${String(res.status)}`;
    } catch (error) {
      lastErr = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for container health at ${baseUrl}: ${lastErr}`);
}

async function startSyntheticAw(privateTitle) {
  const buckets = {
    "aw-watcher-window_docker-laptop": {
      id: "aw-watcher-window_docker-laptop",
      type: "currentwindow",
      client: "aw-watcher-window",
      hostname: "docker-laptop",
    },
    "aw-watcher-afk_docker-laptop": {
      id: "aw-watcher-afk_docker-laptop",
      type: "afkstatus",
      client: "aw-watcher-afk",
      hostname: "docker-laptop",
    },
  };
  const eventsByBucket = {
    "aw-watcher-window_docker-laptop": [
      {
        id: 1,
        timestamp: "2026-03-09T09:00:00.000Z",
        duration: 1800,
        data: { app: "VS Code", title: privateTitle },
      },
    ],
    "aw-watcher-afk_docker-laptop": [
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

    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    res.setHeader("Content-Type", "application/json");
    if (reqUrl.pathname === "/api/0/buckets/" || reqUrl.pathname === "/api/0/buckets") {
      res.end(JSON.stringify(buckets));
      return;
    }
    const match = /^\/api\/0\/buckets\/([^/]+)\/events$/.exec(reqUrl.pathname);
    if (match?.[1] !== undefined) {
      res.end(JSON.stringify(eventsByBucket[decodeURIComponent(match[1])] ?? []));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "not found" }));
  });

  await new Promise((resolve) => server.listen(0, "0.0.0.0", resolve));
  const addr = server.address();
  assert(addr !== null && typeof addr === "object");
  return {
    port: addr.port,
    getVerifiedHostHeaderCount: () => verifiedLoopbackHostHeaderCount,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function resolvePublishedBaseUrl(containerName) {
  const portRes = await runDocker(["port", containerName, "43110/tcp"]);
  assert.equal(portRes.exitCode, 0, portRes.stderr);
  const firstLine = portRes.stdout.trim().split(/\r?\n/)[0]?.trim() ?? "";
  const match = /:(\d+)$/.exec(firstLine);
  assert(match?.[1], `Could not determine mapped host port from "${firstLine}"`);
  return `http://127.0.0.1:${match[1]}`;
}

async function startHardenedContainer({
  name,
  volumeName,
  awPort,
  allowWriteProposals,
  createdContainers,
}) {
  const args = [
    "run",
    "-d",
    "--name",
    name,
    "-p",
    "127.0.0.1:0:43110",
    "--add-host=host.docker.internal:host-gateway",
    "-v",
    `${volumeName}:/data`,
    "-e",
    "TZ=UTC",
    "-e",
    `DAYSPLICE_AW_URL=http://host.docker.internal:${String(awPort)}`,
    ...(allowWriteProposals ? ["-e", "DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true"] : []),
    "--read-only",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,size=64m",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges:true",
    IMAGE_TAG,
  ];
  const res = await runDocker(args);
  assert.equal(res.exitCode, 0, res.stderr);
  // Register container immediately after `docker run` succeeds so cleanup always runs even if readiness fails.
  createdContainers.push(name);
  const baseUrl = await resolvePublishedBaseUrl(name);
  const health = await waitForHealth(baseUrl);
  return { baseUrl, health };
}

async function openUiSession(baseUrl) {
  const rootRes = await httpRequest(`${baseUrl}/`, { headers: NAV_HEADERS });
  assert.equal(rootRes.status, 200);
  const rawSetCookie = rootRes.headers["set-cookie"];
  const setCookie = Array.isArray(rawSetCookie)
    ? (rawSetCookie[0] ?? "")
    : String(rawSetCookie ?? "");
  assert(setCookie.includes("daysplice_ui_session="));
  assert(setCookie.includes("HttpOnly"));
  assert(setCookie.includes("SameSite=Strict"));
  const cookiePair = setCookie.split(";")[0];
  const sessionRes = await httpRequest(`${baseUrl}/api/v1/session`, {
    headers: { Cookie: cookiePair },
  });
  assert.equal(sessionRes.status, 200);
  const { csrfToken } = JSON.parse(sessionRes.text);
  return { rootRes, cookiePair, csrfToken };
}

function uiEditPost(baseUrl, cookiePair, csrfToken, route, body) {
  return httpRequest(`${baseUrl}/api/v1/edits/${route}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: baseUrl,
      Cookie: cookiePair,
      "x-daysplice-csrf": csrfToken,
    },
    body: JSON.stringify(body),
  });
}

async function verifyImageMetadata(pkgVersion) {
  const inspectRes = await runDocker([
    "image",
    "inspect",
    IMAGE_TAG,
    "--format",
    "{{.Size}}|{{.Config.User}}",
  ]);
  assert.equal(inspectRes.exitCode, 0, `Image "${IMAGE_TAG}" not found: ${inspectRes.stderr}`);
  const [rawSize, configuredUser] = inspectRes.stdout.trim().split("|");
  const sizeMb = (Number(rawSize) / (1024 * 1024)).toFixed(1);
  assert.equal(configuredUser, "10001:10001");
  process.stdout.write(`Inspecting ${IMAGE_TAG}: uncompressed ${sizeMb} MB, user ${configuredUser}\n`);

  const pkgMgrCheck = await runDocker([
    "run",
    "--rm",
    "--entrypoint",
    "/bin/sh",
    IMAGE_TAG,
    "-c",
    "id -u; which npm >/dev/null 2>&1 && echo HAS_NPM || echo NO_NPM; which yarn >/dev/null 2>&1 && echo HAS_YARN || echo NO_YARN; which corepack >/dev/null 2>&1 && echo HAS_COREPACK || echo NO_COREPACK",
  ]);
  assert.equal(pkgMgrCheck.exitCode, 0, pkgMgrCheck.stderr);
  assert.deepEqual(pkgMgrCheck.stdout.trim().split(/\r?\n/), [
    "10001",
    "NO_NPM",
    "NO_YARN",
    "NO_COREPACK",
  ]);

  const verFromTmp = await runDocker(["run", "--rm", "-w", "/tmp", IMAGE_TAG, "--version"]);
  assert.equal(verFromTmp.exitCode, 0, verFromTmp.stderr);
  assert.equal(verFromTmp.stdout, `daysplice v${pkgVersion} (contract v1.0)\n`);

  const envCheck = await runDocker([
    "run",
    "--rm",
    "-e",
    "TZ=Europe/Amsterdam",
    "--entrypoint",
    "/usr/local/bin/node",
    IMAGE_TAG,
    "-e",
    "const fs = require('node:fs'); const tls = require('node:tls'); console.log(JSON.stringify({ caBundleExists: fs.existsSync('/etc/ssl/certs/ca-certificates.crt'), systemCaCount: tls.getCACertificates('system').length, tz: Intl.DateTimeFormat().resolvedOptions().timeZone }));",
  ]);
  assert.equal(envCheck.exitCode, 0, envCheck.stderr);
  const envMeta = JSON.parse(envCheck.stdout.trim());
  assert.equal(envMeta.caBundleExists, true);
  assert(envMeta.systemCaCount > 0);
  assert.equal(envMeta.tz, "Europe/Amsterdam");
  return sizeMb;
}

async function verifyWebUiAndActivityWatch(containerName, baseUrl, fakeAw) {
  const hcRes = await runDocker([
    "exec",
    containerName,
    "/usr/local/bin/node",
    "-e",
    "fetch('http://127.0.0.1:' + (process.env.DAYSPLICE_PORT || '43110') + '/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))",
  ]);
  assert.equal(hcRes.exitCode, 0, hcRes.stderr);

  const { rootRes, cookiePair, csrfToken } = await openUiSession(baseUrl);
  assert(String(rootRes.headers["content-type"] ?? "").includes("text/html"));
  assert.equal(rootRes.headers["cache-control"], "no-store");

  for (const spaRoute of ["/demo", "/design", "/settings", "/demo/settings"]) {
    const spaRes = await httpRequest(`${baseUrl}${spaRoute}`, { headers: NAV_HEADERS });
    assert.equal(spaRes.status, 200, `Expected 200 for ${spaRoute}`);
  }

  const jsMatch = /src="(\/assets\/[^"]+\.js)"/.exec(rootRes.text);
  assert(jsMatch?.[1], "Expected /assets/*.js in index.html");
  assert.equal((await httpRequest(`${baseUrl}${jsMatch[1]}`)).status, 200);
  assert.equal(
    (await httpRequest(`${baseUrl}${jsMatch[1]}`, { headers: { Origin: "http://evil.example" } }))
      .status,
    403,
  );
  assert.equal((await httpRequest(`${baseUrl}/..%2fpackage.json`, { headers: NAV_HEADERS })).status, 404);

  for (const evilHost of ["evil.example:43110", "192.168.1.50:43110"]) {
    const badHost = await httpRequest(`${baseUrl}/api/v1/health`, { headers: { Host: evilHost } });
    assert.equal(badHost.status, 403, `Expected 403 for Host: ${evilHost}`);
  }

  const devicesRes = await httpRequest(`${baseUrl}/api/v1/devices`);
  assert.equal(devicesRes.status, 200, devicesRes.text);
  const devicesJson = JSON.parse(devicesRes.text);
  assert.equal(devicesJson.status, "ready");
  assert.equal(devicesJson.devices[0].deviceId, "docker-laptop");
  assert(fakeAw.getVerifiedHostHeaderCount() >= 1);

  const editRes = await uiEditPost(baseUrl, cookiePair, csrfToken, "entries", {
    deviceId: "docker-laptop",
    label: "Docker Persistent SQLite Block",
    start: "2026-03-09T10:00:00.000Z",
    end: "2026-03-09T10:30:00.000Z",
  });
  assert.equal(editRes.status, 201, editRes.text);
}

async function provisionTokensAndRestart(containerName) {
  const roRes = await runDocker([
    "exec",
    containerName,
    "daysplice",
    "mcp",
    "token",
    "create",
    "--id",
    "docker-ro",
    "--label",
    "Docker Read Only",
    "--write-token-file",
    "/data/ro.token",
    "--register",
    "--json",
  ]);
  assert.equal(roRes.exitCode, 0, roRes.stderr);
  const roMeta = JSON.parse(roRes.stdout);
  assert.equal(roMeta.token, undefined);
  assert.equal(roMeta.registered, true);

  const rwRes = await runDocker([
    "exec",
    containerName,
    "daysplice",
    "mcp",
    "token",
    "create",
    "--id",
    "docker-rw",
    "--label",
    "Docker Write Proposal",
    "--scopes",
    "read:devices,read:activity,read:timeline,read:organization,read:rules,read:reports,read:ai,write:entries",
    "--write-token-file",
    "/data/rw.token",
    "--register",
    "--json",
  ]);
  assert.equal(rwRes.exitCode, 0, rwRes.stderr);
  assert.equal(JSON.parse(rwRes.stdout).registered, true);

  const permsRes = await runDocker([
    "exec",
    containerName,
    "/bin/sh",
    "-c",
    "stat -c '%a' /data/config.json /data/ro.token /data/rw.token",
  ]);
  assert.equal(permsRes.exitCode, 0, permsRes.stderr);
  assert.deepEqual(permsRes.stdout.trim().split(/\r?\n/), ["600", "600", "600"]);

  const restartRes = await runDocker(["restart", containerName]);
  assert.equal(restartRes.exitCode, 0, restartRes.stderr);
  const baseUrl = await resolvePublishedBaseUrl(containerName);
  await waitForHealth(baseUrl);

  const statusRes = await runDocker(["exec", containerName, "daysplice", "status", "--json"]);
  assert.equal(statusRes.exitCode, 0, statusRes.stdout + statusRes.stderr);
  const statusJson = JSON.parse(statusRes.stdout);
  assert.equal(statusJson.healthy, true);
  assert.equal(statusJson.activityWatch.deviceCount, 1);
  assert.equal(statusJson.config.mcpTokenCount, 2);

  const roSecret = (await runDocker(["exec", containerName, "cat", "/data/ro.token"])).stdout.trim();
  const rwSecret = (await runDocker(["exec", containerName, "cat", "/data/rw.token"])).stdout.trim();
  return { baseUrl, roSecret, rwSecret };
}

async function verifyReadOnlyTransports(containerName, baseUrl, roSecret, privateTitle) {
  const stdioClient = new Client({ name: "docker-stdio-verify", version: "1.0.0" });
  const httpClient = new Client({ name: "docker-http-ro", version: "1.0.0" });
  try {
    await stdioClient.connect(
      new StdioClientTransport({
        command: "docker",
        args: ["exec", "-i", containerName, "daysplice", "mcp", "serve", "--token-file", "/data/ro.token"],
        env: buildDockerCliEnv(),
        stderr: "pipe",
      }),
    );
    assert.equal((await stdioClient.listTools()).tools.length, 13);
    const stdioCaps = (
      await stdioClient.callTool({ name: "daysplice_get_capabilities", arguments: {} })
    ).structuredContent;
    assert.equal(stdioCaps.tokenId, "docker-ro");
    assert.equal(stdioCaps.mode, "read-only");

    const stdioTl = (
      await stdioClient.callTool({
        name: "daysplice_get_edited_timeline",
        arguments: { deviceId: "docker-laptop", date: "2026-03-09" },
      })
    ).structuredContent;
    assert.equal(stdioTl.observed.totals.activeMs, 1_800_000);
    assert.equal(stdioTl.edited.totals.activeMs, 3_600_000);
    assert(!JSON.stringify(stdioTl).includes(privateTitle));

    const initBody = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    assert.equal(
      (
        await httpRequest(`${baseUrl}/mcp`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
          body: initBody,
        })
      ).status,
      401,
    );
    assert.equal(
      (
        await httpRequest(`${baseUrl}/mcp`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${roSecret}`,
            Origin: "http://evil.example",
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: initBody,
        })
      ).status,
      403,
    );
    const getMcp = await httpRequest(`${baseUrl}/mcp`, {
      method: "GET",
      headers: { Authorization: `Bearer ${roSecret}`, Accept: "text/event-stream" },
    });
    assert.equal(getMcp.status, 405);
    assert.equal(getMcp.headers["allow"], "POST");
    assert.equal(getMcp.headers["set-cookie"], undefined);

    await httpClient.connect(
      new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${roSecret}` } },
      }),
    );
    assert.equal((await httpClient.listTools()).tools.length, 13);
    const httpTl = (
      await httpClient.callTool({
        name: "daysplice_get_edited_timeline",
        arguments: { deviceId: "docker-laptop", date: "2026-03-09" },
      })
    ).structuredContent;
    assert.equal(httpTl.observed.totals.activeMs, 1_800_000);
    assert.equal(httpTl.edited.totals.activeMs, 3_600_000);
    assert(!JSON.stringify(httpTl).includes(privateTitle));
  } finally {
    await stdioClient.close().catch(() => undefined);
    await httpClient.close().catch(() => undefined);
  }
}

async function exerciseProposalRoundTrip(client, baseUrl, cookiePair, csrfToken, label) {
  const proposed = await client.callTool({
    name: "daysplice_propose_work_block_edit",
    arguments: {
      operation: "create-work-block",
      deviceId: "docker-laptop",
      label,
      start: "2026-03-09T09:00:00Z",
      end: "2026-03-09T09:30:00Z",
    },
  });
  assert(!proposed.isError, JSON.stringify(proposed.content));
  const { proposal } = proposed.structuredContent;
  assert.equal(proposal.status, "pending");

  const approved = await uiEditPost(baseUrl, cookiePair, csrfToken, `proposals/${proposal.id}/approve`, {
    expectedRevision: proposal.baseRevision,
    previewHash: proposal.previewHash,
  });
  assert.equal(approved.status, 200, approved.text);

  const afterApprove = (
    await client.callTool({
      name: "daysplice_get_sessions",
      arguments: { deviceId: "docker-laptop", date: "2026-03-09" },
    })
  ).structuredContent.sessions;
  assert(afterApprove.some((s) => s.label === label));

  const undone = await uiEditPost(baseUrl, cookiePair, csrfToken, "undo", {
    expectedRevision: proposal.baseRevision + 1,
  });
  assert.equal(undone.status, 200, undone.text);

  const afterUndo = (
    await client.callTool({
      name: "daysplice_get_sessions",
      arguments: { deviceId: "docker-laptop", date: "2026-03-09" },
    })
  ).structuredContent.sessions;
  assert(!afterUndo.some((s) => s.label === label));
}

async function verifyWriteProposalsOnBothTransports(writeContainerName, writeBaseUrl, rwSecret) {
  const { cookiePair, csrfToken } = await openUiSession(writeBaseUrl);
  const httpWriteClient = new Client({ name: "docker-http-rw", version: "1.0.0" });
  const stdioWriteClient = new Client({ name: "docker-stdio-rw", version: "1.0.0" });
  try {
    await httpWriteClient.connect(
      new StreamableHTTPClientTransport(new URL(`${writeBaseUrl}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer ${rwSecret}` } },
      }),
    );
    await exerciseProposalRoundTrip(
      httpWriteClient,
      writeBaseUrl,
      cookiePair,
      csrfToken,
      "Docker HTTP Proposal Block",
    );

    await stdioWriteClient.connect(
      new StdioClientTransport({
        command: "docker",
        args: [
          "exec",
          "-i",
          writeContainerName,
          "daysplice",
          "mcp",
          "serve",
          "--token-file",
          "/data/rw.token",
          "--allow-write-proposals",
        ],
        env: buildDockerCliEnv(),
        stderr: "pipe",
      }),
    );
    await exerciseProposalRoundTrip(
      stdioWriteClient,
      writeBaseUrl,
      cookiePair,
      csrfToken,
      "Docker Stdio Proposal Block",
    );
  } finally {
    await httpWriteClient.close().catch(() => undefined);
    await stdioWriteClient.close().catch(() => undefined);
  }
}

async function stopAndAssertCleanExit(containerName) {
  const stopRes = await runDocker(["stop", "--time", "10", containerName]);
  assert.equal(stopRes.exitCode, 0, stopRes.stderr);
  const exitCodeRes = await runDocker(["inspect", "--format", "{{.State.ExitCode}}", containerName]);
  assert.equal(exitCodeRes.exitCode, 0, exitCodeRes.stderr);
  assert.equal(exitCodeRes.stdout.trim(), "0");
}

async function main() {
  const pkgVersion = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
  ).version;

  const suffix = randomBytes(4).toString("hex");
  const containerName = `daysplice-verify-${suffix}`;
  const writeContainerName = `daysplice-verify-rw-${suffix}`;
  const volumeName = `daysplice-verify-vol-${suffix}`;
  const privateTitle = "Docker Synthetic Confidential Title";
  const fakeAw = await startSyntheticAw(privateTitle);

  const createdContainers = [];

  try {
    const sizeMb = await verifyImageMetadata(pkgVersion);

    const volRes = await runDocker(["volume", "create", volumeName]);
    assert.equal(volRes.exitCode, 0, volRes.stderr);

    const started = await startHardenedContainer({
      name: containerName,
      volumeName,
      awPort: fakeAw.port,
      allowWriteProposals: false,
      createdContainers,
    });
    assert.equal(started.health.appVersion, pkgVersion);
    assert.equal(started.health.reportingTimeZone, "UTC");

    await verifyWebUiAndActivityWatch(containerName, started.baseUrl, fakeAw);
    const { baseUrl, roSecret, rwSecret } = await provisionTokensAndRestart(containerName);
    await verifyReadOnlyTransports(containerName, baseUrl, roSecret, privateTitle);
    await stopAndAssertCleanExit(containerName);

    const writeStarted = await startHardenedContainer({
      name: writeContainerName,
      volumeName,
      awPort: fakeAw.port,
      allowWriteProposals: true,
      createdContainers,
    });
    await verifyWriteProposalsOnBothTransports(writeContainerName, writeStarted.baseUrl, rwSecret);
    await stopAndAssertCleanExit(writeContainerName);

    process.stdout.write(
      `Docker end-to-end verification passed for ${IMAGE_TAG} (uncompressed ${sizeMb} MB, stdio + Streamable HTTP MCP reads & proposals, read-only rootfs, host.docker.internal AW)!\n`,
    );
  } finally {
    for (const name of createdContainers) {
      await runDocker(["rm", "-f", name]).catch(() => undefined);
    }
    await runDocker(["volume", "rm", "-f", volumeName]).catch(() => undefined);
    await fakeAw.close();
  }
}

await main();
