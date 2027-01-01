import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const execFileAsync = promisify(execFile);
const BINARY_NAME = process.platform === "win32" ? "daysplice.exe" : "daysplice";
const SEA_BINARY = path.resolve(
  process.cwd(),
  process.argv[2] ?? path.join("dist", "sea", BINARY_NAME),
);

function buildZeroNodeEnv(emptyPathDir, fakeHomeDir, extraEnv = {}) {
  const clean = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined) {
      continue;
    }
    const upper = key.toUpperCase();
    if (
      key.startsWith("DAYSPLICE_") ||
      upper === "PATH" ||
      upper === "HOME" ||
      upper === "XDG_DATA_HOME" ||
      upper === "APPDATA" ||
      upper === "USERPROFILE"
    ) {
      continue;
    }
    clean[key] = value;
  }
  // Explicitly set PATH to an empty directory so `node` cannot be discovered on PATH,
  // and isolate HOME/XDG_DATA_HOME/APPDATA so verification never touches real user data.
  clean["PATH"] = emptyPathDir;
  clean["HOME"] = fakeHomeDir;
  clean["USERPROFILE"] = fakeHomeDir;
  clean["XDG_DATA_HOME"] = path.join(fakeHomeDir, "xdg-data");
  clean["APPDATA"] = path.join(fakeHomeDir, "AppData", "Roaming");
  for (const [key, value] of Object.entries(extraEnv)) {
    if (value !== undefined) {
      clean[key] = value;
    }
  }
  return clean;
}

function expectedIsolatedOsDataDir(fakeHomeDir) {
  if (process.platform === "darwin") {
    return path.join(fakeHomeDir, "Library", "Application Support", "Daysplice");
  }
  if (process.platform === "win32") {
    return path.join(fakeHomeDir, "AppData", "Roaming", "Daysplice");
  }
  return path.join(fakeHomeDir, "xdg-data", "daysplice");
}

async function runSea(args, options) {
  try {
    const { stdout, stderr } = await execFileAsync(SEA_BINARY, [...args], {
      cwd: options.cwd,
      env: options.env,
      timeout: 20_000,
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
        const timeoutErr = new Error(`HTTP probe timed out after ${String(timeoutMs)}ms: ${urlString}`);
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

async function startSyntheticAw(privateTitle) {
  const buckets = {
    "aw-watcher-window_work-laptop": {
      id: "aw-watcher-window_work-laptop",
      type: "currentwindow",
      client: "aw-watcher-window",
      hostname: "work-laptop",
    },
    "aw-watcher-afk_work-laptop": {
      id: "aw-watcher-afk_work-laptop",
      type: "afkstatus",
      client: "aw-watcher-afk",
      hostname: "work-laptop",
    },
  };
  const eventsByBucket = {
    "aw-watcher-window_work-laptop": [
      {
        id: 1,
        timestamp: "2026-03-09T09:00:00.000Z",
        duration: 1800,
        data: { app: "VS Code", title: privateTitle },
      },
    ],
    "aw-watcher-afk_work-laptop": [
      {
        id: 1,
        timestamp: "2026-03-09T09:00:00.000Z",
        duration: 1800,
        data: { status: "not-afk" },
      },
    ],
  };

  const server = http.createServer((req, res) => {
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

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  assert(addr !== null && typeof addr === "object");
  return {
    url: `http://127.0.0.1:${String(addr.port)}`,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}

async function main() {
  assert(fs.existsSync(SEA_BINARY), `SEA executable not found at ${SEA_BINARY}`);
  const pkgVersion = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "package.json"), "utf8"),
  ).version;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-verify-sea-"));
  const emptyPathDir = path.join(tempDir, "empty-path");
  const fakeHomeDir = path.join(tempDir, "home");
  const workDir = path.join(tempDir, "workdir");
  const dataDir = path.join(tempDir, "data");
  const tokenFile = path.join(tempDir, "tokens", "sea.token");
  fs.mkdirSync(emptyPathDir, { recursive: true });
  fs.mkdirSync(fakeHomeDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });

  const zeroNodeEnv = buildZeroNodeEnv(emptyPathDir, fakeHomeDir);
  const privateTitle = "SEA Synthetic Confidential Title";
  const fakeAw = await startSyntheticAw(privateTitle);

  let serveChild = null;
  let mcpClient = null;

  try {
    // 1. Bare invocation, --help, and --version with zero Node on PATH
    const bare = await runSea([], { cwd: workDir, env: zeroNodeEnv });
    assert.equal(bare.exitCode, 0, bare.stderr);
    assert(bare.stdout.includes("daysplice <command> [options]"));

    const version = await runSea(["--version"], { cwd: workDir, env: zeroNodeEnv });
    assert.equal(version.exitCode, 0, version.stderr);
    assert.equal(version.stdout, `daysplice v${pkgVersion} (contract v1.0)\n`);

    // 2. config show --json verifies embeddedClientAssets, isolated OS path default, and secret redaction
    const sentinelKey = "sea-sentinel-aw-key-999";
    const sentinelBootstrap = "sea-sentinel-bootstrap-888";
    const cfgRes = await runSea(["config", "show", "--json"], {
      cwd: workDir,
      env: buildZeroNodeEnv(emptyPathDir, fakeHomeDir, {
        DAYSPLICE_AW_API_KEY: sentinelKey,
        DAYSPLICE_UI_BOOTSTRAP_SECRET: sentinelBootstrap,
      }),
    });
    assert.equal(cfgRes.exitCode, 0, cfgRes.stderr);
    assert(!cfgRes.stdout.includes(sentinelKey));
    assert(!cfgRes.stdout.includes(sentinelBootstrap));
    const cfgJson = JSON.parse(cfgRes.stdout);
    assert.equal(cfgJson.ok, true);
    assert.equal(cfgJson.service.embeddedClientAssets, true);
    assert.equal(cfgJson.service.clientDistDir, "embedded://node-sea");
    assert.equal(cfgJson.service.hasActivityWatchApiKey, true);
    assert.equal(cfgJson.paths.dataDir, expectedIsolatedOsDataDir(fakeHomeDir));

    // 3. Shell completions for zsh, bash, and fish (including config get/set/unset, icons status/refresh/clear, and setting keys)
    for (const shell of ["zsh", "bash", "fish"]) {
      const comp = await runSea(["completion", shell], { cwd: workDir, env: zeroNodeEnv });
      assert.equal(comp.exitCode, 0, `${shell} completion failed: ${comp.stderr}`);
      assert(comp.stdout.includes("daysplice"));
      assert(comp.stdout.includes("mcp"));
      assert(comp.stdout.includes("icons.fetchOnline"));
      assert(comp.stdout.includes("refresh"));
      assert(comp.stdout.includes("clear"));
    }

    // 3c. Verify `daysplice icons status|refresh|clear --json` and private-domain rejection with zero Node on PATH
    const iconsStatusRes = await runSea(
      ["icons", "status", "--data-dir", dataDir, "--json"],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(iconsStatusRes.exitCode, 0, iconsStatusRes.stderr);
    assert.equal(JSON.parse(iconsStatusRes.stdout).entryCount, 0);

    const iconsBadDomain = await runSea(
      ["icons", "refresh", "--domain", "localhost", "--data-dir", dataDir],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(iconsBadDomain.exitCode, 2);

    const iconsRefreshRes = await runSea(
      ["icons", "refresh", "--all", "--data-dir", dataDir, "--json"],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(iconsRefreshRes.exitCode, 0, iconsRefreshRes.stderr);
    assert.equal(JSON.parse(iconsRefreshRes.stdout).status.cacheVersion, 1);

    const iconsClearRes = await runSea(
      ["icons", "clear", "--data-dir", dataDir, "--json"],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(iconsClearRes.exitCode, 0, iconsClearRes.stderr);
    assert.equal(JSON.parse(iconsClearRes.stdout).status.cacheVersion, 2);

    // 3d. Verify `daysplice ai doctor --json` runs cleanly with zero Node and empty PATH
    const aiDoctorRes = await runSea(
      ["ai", "doctor", "--data-dir", dataDir, "--json"],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(aiDoctorRes.exitCode, 0, aiDoctorRes.stderr);
    const aiDoctorJson = JSON.parse(aiDoctorRes.stdout);
    assert.equal(aiDoctorJson.mode, "static");
    assert.equal(aiDoctorJson.settings.enabled, false);
    assert.equal(aiDoctorJson.providers.length, 4);
    assert.ok(aiDoctorJson.providers.every((p) => p.status === "not-installed"));

    // 3b. Verify config set / get / unset atomically updates 0600 config.json with zero Node on PATH
    const setRes = await runSea(
      ["config", "set", "icons.fetchOnline", "false", "--data-dir", dataDir, "--json"],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(setRes.exitCode, 0, setRes.stderr);
    assert.equal(JSON.parse(setRes.stdout).value, false);

    const getRes = await runSea(
      ["config", "get", "icons.fetchOnline", "--data-dir", dataDir, "--json"],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(getRes.exitCode, 0, getRes.stderr);
    assert.equal(JSON.parse(getRes.stdout).value, false);
    assert.equal(JSON.parse(getRes.stdout).source, "config");

    const unsetRes = await runSea(
      ["config", "unset", "icons.fetchOnline", "--data-dir", dataDir, "--json"],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(unsetRes.exitCode, 0, unsetRes.stderr);
    assert.equal(JSON.parse(unsetRes.stdout).value, true);
    assert.equal(JSON.parse(unsetRes.stdout).removed, true);

    const auto = (...args) => runSea(["ai", "autopilot", ...args, "--data-dir", dataDir, "--json"], { cwd: workDir, env: zeroNodeEnv });
    const provision = await auto("token", "create");
    assert.equal(provision.exitCode, 0, provision.stderr);
    assert.equal(JSON.parse(provision.stdout).registered, true);
    assert.doesNotMatch(provision.stdout + provision.stderr, /dsp_auto_/);
    assert.equal((await auto("status", "--url", "http://127.0.0.1:1")).exitCode, 3);

    // 4. Provision read-only MCP token via standalone binary
    const tokRes = await runSea(
      [
        "mcp",
        "token",
        "create",
        "--id",
        "sea-ro",
        "--label",
        "SEA Verify Client",
        "--write-token-file",
        tokenFile,
        "--register",
        "--data-dir",
        dataDir,
        "--json",
      ],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(tokRes.exitCode, 0, tokRes.stderr);
    const tokJson = JSON.parse(tokRes.stdout);
    assert.equal(tokJson.token, undefined);
    assert.equal(tokJson.tokenWrittenToFile, true);
    assert.equal(tokJson.registered, true);
    if (process.platform !== "win32") {
      assert.equal(fs.statSync(tokenFile).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.join(dataDir, "config.json")).mode & 0o777, 0o600);
    }

    const writeFile = path.join(tempDir, "tokens", "sea-proposals.token");
    const register = await runSea(["mcp", "token", "create", "--id", "sea-review", "--scopes", "read:timeline,read:ai,write:entries",
      "--write-token-file", writeFile, "--register", "--data-dir", dataDir, "--json"], { cwd: workDir, env: zeroNodeEnv });
    assert.equal(register.exitCode, 0, register.stderr);
    const setup = await runSea(["mcp", "setup", "--json"], { cwd: workDir, env: zeroNodeEnv });
    assert.equal(setup.exitCode, 0, setup.stderr);
    assert.deepEqual(JSON.parse(setup.stdout).guides.map((g) => g.agent), ["claude", "codex", "agy", "opencode"]);
    assert.doesNotMatch(setup.stdout, /dsp_mcp_/);

    // 5. Start `daysplice serve` from isolated workDir (no dist/client on disk!)
    serveChild = spawn(
      SEA_BINARY,
      [
        "serve",
        "--port",
        "0",
        "--aw-url",
        fakeAw.url,
        "--data-dir",
        dataDir,
        "--timezone",
        "UTC",
      ],
      {
        cwd: workDir,
        env: zeroNodeEnv,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    const baseUrl = await new Promise((resolve, reject) => {
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for SEA serve. stdout=${out} stderr=${err}`));
      }, 15_000);
      serveChild.stdout.on("data", (chunk) => {
        out += chunk.toString("utf8");
        const match = /listening on (http:\/\/[^\s]+)/.exec(out);
        if (match?.[1] !== undefined) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      serveChild.stderr.on("data", (chunk) => {
        err += chunk.toString("utf8");
      });
      serveChild.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`SEA serve exited early (${String(code)}): ${err}`));
      });
    });

    // 6. Verify embedded UI serving: /, /demo, /design, /assets/*, HEAD, 405, traversal 404, session cookie
    // Use node:http so Sec-Fetch-* navigation headers are sent verbatim on the wire (Fetch strips Sec-Fetch-*).
    const navHeaders = {
      Accept: "text/html,application/xhtml+xml",
      "Sec-Fetch-Site": "none",
      "Sec-Fetch-Mode": "navigate",
      "Sec-Fetch-Dest": "document",
    };
    const rootRes = await httpRequest(`${baseUrl}/`, { headers: navHeaders });
    assert.equal(rootRes.status, 200);
    assert(String(rootRes.headers["content-type"] ?? "").includes("text/html"));
    assert.equal(rootRes.headers["x-content-type-options"], "nosniff");
    assert.equal(rootRes.headers["cache-control"], "no-store");
    const rawSetCookie = rootRes.headers["set-cookie"];
    const setCookie = Array.isArray(rawSetCookie) ? rawSetCookie.join("; ") : String(rawSetCookie ?? "");
    assert(setCookie.includes("daysplice_ui_session="), `Missing UI session cookie: ${setCookie}`);
    assert(setCookie.includes("HttpOnly"));
    assert(setCookie.includes("SameSite=Strict"));
    const indexHtml = rootRes.text;
    assert(indexHtml.includes("Daysplice"));

    const autoStatus = await auto("status", "--url", baseUrl);
    assert.equal(autoStatus.exitCode, 0, autoStatus.stderr);
    assert.equal(JSON.parse(autoStatus.stdout).state, "off");
    const disabled = await auto("run", "--date", "yesterday", "--url", baseUrl);
    assert.equal(disabled.exitCode, 4, disabled.stderr);
    assert.doesNotMatch(disabled.stdout, /dsp_auto_|packet|deviceId/);
    for (const spaRoute of ["/demo", "/design", "/settings", "/demo/settings"]) {
      const spaRes = await httpRequest(`${baseUrl}${spaRoute}`, { headers: navHeaders });
      assert.equal(spaRes.status, 200, `SPA fallback failed for ${spaRoute}`);
      assert(String(spaRes.headers["content-type"] ?? "").includes("text/html"));
    }

    const jsAssetMatch = /src="(\/assets\/[^"]+\.js)"/.exec(indexHtml);
    assert(jsAssetMatch?.[1], "Expected /assets/*.js reference in embedded index.html");
    const jsAssetRes = await httpRequest(`${baseUrl}${jsAssetMatch[1]}`);
    assert.equal(jsAssetRes.status, 200);
    assert(String(jsAssetRes.headers["content-type"] ?? "").includes("text/javascript"));
    assert.equal(jsAssetRes.headers["x-content-type-options"], "nosniff");

    const headRes = await httpRequest(`${baseUrl}${jsAssetMatch[1]}`, { method: "HEAD" });
    assert.equal(headRes.status, 200);
    assert.equal(headRes.text.length, 0);

    const postAssetRes = await httpRequest(`${baseUrl}${jsAssetMatch[1]}`, { method: "POST" });
    assert.equal(postAssetRes.status, 405);
    assert.equal(postAssetRes.headers["allow"], "GET, HEAD");

    for (const traversal of ["/..%2fpackage.json", "/assets/..%2findex.html", "/assets/%2e%2e%2findex.html"]) {
      const badRes = await httpRequest(`${baseUrl}${traversal}`, { headers: navHeaders });
      assert.equal(badRes.status, 404, `Expected 404 for traversal ${traversal}`);
    }

    // 7. Verify /api/v1/health, /api/v1/devices, and authenticated UI edit persisted to real node:sqlite inside SEA
    const healthRes = await httpRequest(`${baseUrl}/api/v1/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = JSON.parse(healthRes.text);
    assert.equal(healthJson.appVersion, pkgVersion);

    const devicesRes = await httpRequest(`${baseUrl}/api/v1/devices`);
    assert.equal(devicesRes.status, 200);
    const devicesJson = JSON.parse(devicesRes.text);
    assert.equal(devicesJson.devices.length, 1);

    const sessionCookiePair = setCookie.split(";")[0];
    const sessionRes = await httpRequest(`${baseUrl}/api/v1/session`, {
      headers: { Cookie: sessionCookiePair },
    });
    assert.equal(sessionRes.status, 200);
    const sessionJson = JSON.parse(sessionRes.text);
    assert(typeof sessionJson.csrfToken === "string" && sessionJson.csrfToken.length > 0);

    const editRes = await httpRequest(`${baseUrl}/api/v1/edits/entries`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        Cookie: sessionCookiePair,
        "x-daysplice-csrf": sessionJson.csrfToken,
      },
      body: JSON.stringify({
        deviceId: "work-laptop",
        label: "SEA SQLite Verification Block",
        start: "2026-03-09T10:00:00.000Z",
        end: "2026-03-09T10:30:00.000Z",
      }),
    });
    assert.equal(editRes.status, 201, editRes.text);
    assert(fs.existsSync(path.join(dataDir, "daysplice.sqlite")));

    // 7b. Verify authenticated GET & PATCH /api/v1/settings persist cleanly inside SEA
    const settingsGetRes = await httpRequest(`${baseUrl}/api/v1/settings`, {
      headers: { Cookie: sessionCookiePair },
    });
    assert.equal(settingsGetRes.status, 200, settingsGetRes.text);
    assert.equal(JSON.parse(settingsGetRes.text).settings.icons.fetchOnline, true);

    // 7c. Verify icon loopback security headers and authenticated /api/v1/icons/cache* routes inside SEA
    const blockedIconRes = await httpRequest(`${baseUrl}/api/v1/icons/site/wiki.internal`);
    assert.equal(blockedIconRes.status, 204);
    assert.equal(blockedIconRes.headers["x-content-type-options"], "nosniff");
    assert.equal(blockedIconRes.headers["content-security-policy"], "default-src 'none'; sandbox");
    assert.equal(blockedIconRes.headers["cache-control"], "no-store");

    const cacheStatusRes = await httpRequest(`${baseUrl}/api/v1/icons/cache`, {
      headers: { Cookie: sessionCookiePair },
    });
    assert.equal(cacheStatusRes.status, 200, cacheStatusRes.text);
    assert.equal(JSON.parse(cacheStatusRes.text).cacheVersion, 2);

    const cacheRefreshRes = await httpRequest(`${baseUrl}/api/v1/icons/cache/refresh`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        Cookie: sessionCookiePair,
        "x-daysplice-csrf": sessionJson.csrfToken,
      },
      body: JSON.stringify({ scope: "all" }),
    });
    assert.equal(cacheRefreshRes.status, 200, cacheRefreshRes.text);
    assert.equal(JSON.parse(cacheRefreshRes.text).status.cacheVersion, 3);

    const cacheClearRes = await httpRequest(`${baseUrl}/api/v1/icons/cache`, {
      method: "DELETE",
      headers: {
        Origin: baseUrl,
        Cookie: sessionCookiePair,
        "x-daysplice-csrf": sessionJson.csrfToken,
      },
    });
    assert.equal(cacheClearRes.status, 200, cacheClearRes.text);
    assert.equal(JSON.parse(cacheClearRes.text).status.cacheVersion, 4);

    const settingsPatchRes = await httpRequest(`${baseUrl}/api/v1/settings`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: baseUrl,
        Cookie: sessionCookiePair,
        "x-daysplice-csrf": sessionJson.csrfToken,
      },
      body: JSON.stringify({ icons: { fetchOnline: false, source: "duckduckgo" } }),
    });
    assert.equal(settingsPatchRes.status, 200, settingsPatchRes.text);
    const patchedSettings = JSON.parse(settingsPatchRes.text);
    assert.equal(patchedSettings.settings.icons.fetchOnline, false);
    assert.equal(patchedSettings.settings.icons.source, "duckduckgo");

    // 8. Verify `daysplice status --json` against SEA server
    const statusRes = await runSea(
      [
        "status",
        "--url",
        baseUrl,
        "--aw-url",
        fakeAw.url,
        "--data-dir",
        dataDir,
        "--json",
      ],
      { cwd: workDir, env: zeroNodeEnv },
    );
    assert.equal(statusRes.exitCode, 0, statusRes.stdout + statusRes.stderr);
    const statusJson = JSON.parse(statusRes.stdout);
    assert.equal(statusJson.healthy, true);
    assert.equal(statusJson.service.reachable, true);
    assert.equal(statusJson.activityWatch.deviceCount, 1);

    // 9. Verify real stdio MCP client connected to SEA `daysplice mcp serve` with zero Node on PATH
    const transport = new StdioClientTransport({
      command: SEA_BINARY,
      args: ["mcp", "serve", "--url", baseUrl, "--token-file", tokenFile],
      cwd: workDir,
      env: zeroNodeEnv,
      stderr: "pipe",
    });
    mcpClient = new Client({ name: "daysplice-sea-verify", version: "1.0.0" });
    await mcpClient.connect(transport);

    const tools = await mcpClient.listTools();
    assert.equal(tools.tools.length, 13);

    const caps = (await mcpClient.callTool({ name: "daysplice_get_capabilities", arguments: {} }))
      .structuredContent;
    assert.equal(caps.tokenId, "sea-ro");
    assert.equal(caps.mode, "read-only");

    const tl = (
      await mcpClient.callTool({
        name: "daysplice_get_edited_timeline",
        arguments: { deviceId: "work-laptop", date: "2026-03-09" },
      })
    ).structuredContent;
    assert.equal(tl.observed.totals.activeMs, 1_800_000);
    assert.equal(tl.edited.totals.activeMs, 3_600_000); // 30m observed + 30m SQLite manual entry!
    assert(!JSON.stringify(tl).includes(privateTitle));

    const day = { deviceId: "work-laptop", date: "2026-03-09" };
    for (const [name, args] of [
      ["daysplice_get_sessions", day], ["daysplice_get_focus_insights", day],
      ["daysplice_get_rollup_summary", { deviceId: day.deviceId, horizon: "custom", startDate: day.date, endDate: day.date }],
    ]) {
      const result = await mcpClient.callTool({ name, arguments: args });
      assert(!result.isError, JSON.stringify(result.content));
      assert(result.structuredContent.privacyNotice.untrustedDataWarning);
      assert(!JSON.stringify(result.structuredContent).includes(privateTitle));
    }
    assert((await mcpClient.callTool({ name: "daysplice_list_ai_artifacts", arguments: day })).isError);
    await mcpClient.close();
    mcpClient = new Client({ name: "daysplice-sea-proposals", version: "1.0.0" });
    await mcpClient.connect(new StdioClientTransport({ command: SEA_BINARY, cwd: workDir, env: zeroNodeEnv, stderr: "pipe",
      args: ["mcp", "serve", "--url", baseUrl, "--token-file", writeFile, "--allow-write-proposals"] }));
    assert.deepEqual((await mcpClient.callTool({ name: "daysplice_list_ai_artifacts", arguments: day })).structuredContent.artifacts, []);
    assert.deepEqual((await mcpClient.callTool({ name: "daysplice_list_autopilot_runs", arguments: {} })).structuredContent.runs, []);
    const proposed = await mcpClient.callTool({ name: "daysplice_propose_work_block_edit", arguments: {
      operation: "create-work-block", deviceId: day.deviceId, label: "SEA check", start: "2026-03-09T09:00:00Z", end: "2026-03-09T09:30:00Z" } });
    assert(!proposed.isError, JSON.stringify(proposed.content));
    const { proposal } = proposed.structuredContent;
    assert.equal(proposal.status, "pending");
    const uiPost = (route, payload) => httpRequest(`${baseUrl}/api/v1/edits/${route}`, { method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl, Cookie: sessionCookiePair, "x-daysplice-csrf": sessionJson.csrfToken }, body: JSON.stringify(payload) });
    const approved = await uiPost(`proposals/${proposal.id}/approve`, { expectedRevision: proposal.baseRevision, previewHash: proposal.previewHash });
    assert.equal(approved.status, 200, approved.text);
    const chapters = (await mcpClient.callTool({ name: "daysplice_get_sessions", arguments: day })).structuredContent.sessions;
    assert(chapters.some((s) => s.label === "SEA check"));
    const undone = await uiPost("undo", { expectedRevision: proposal.baseRevision + 1 });
    assert.equal(undone.status, 200, undone.text);
    const restored = (await mcpClient.callTool({ name: "daysplice_get_sessions", arguments: day })).structuredContent.sessions;
    assert(!restored.some((s) => s.label === "SEA check"));

    await mcpClient.close();
    mcpClient = null;

    // 10. Bounded shutdown check (graceful SIGTERM exit 0 on POSIX; clean termination on Windows)
    const exitResult =
      serveChild.exitCode !== null
        ? { code: serveChild.exitCode, signal: serveChild.signalCode }
        : await new Promise((resolve, reject) => {
            const shutdownTimer = setTimeout(() => {
              reject(new Error("Timed out waiting for SEA serve process to exit after SIGTERM."));
            }, 10_000);
            serveChild.once("exit", (code, signal) => {
              clearTimeout(shutdownTimer);
              resolve({ code, signal });
            });
            serveChild.kill("SIGTERM");
          });
    if (process.platform === "win32") {
      assert(exitResult.code !== null || exitResult.signal !== null);
    } else {
      assert.equal(exitResult.code, 0);
    }

    process.stdout.write(`SEA zero-Node verification passed for ${SEA_BINARY}!\n`);
  } finally {
    if (mcpClient !== null) {
      await mcpClient.close().catch(() => undefined);
    }
    if (serveChild !== null && serveChild.exitCode === null) {
      serveChild.kill("SIGKILL");
    }
    await fakeAw.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

await main();
