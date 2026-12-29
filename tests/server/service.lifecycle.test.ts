import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { HEALTH_ENDPOINT_PATH, parseHealthResponseV1 } from "../../src/contracts/index.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import { createDayspliceService, type DayspliceService } from "../../src/server/service.ts";

const activeServices: DayspliceService[] = [];
const activeHttpServers: http.Server[] = [];
const tempDirs: string[] = [];

function createTempDir(withIndexHtml: boolean): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-shell-test-"));
  tempDirs.push(dir);
  if (withIndexHtml) {
    fs.writeFileSync(
      path.join(dir, "index.html"),
      "<!doctype html><html><body><main><h1>Daysplice Stub Shell</h1></main></body></html>",
      "utf8",
    );
  }
  return dir;
}

async function startFakeActivityWatch(): Promise<{
  readonly url: string;
  readonly getRequestCount: () => number;
}> {
  let requests = 0;
  const server = http.createServer((_req, res) => {
    requests += 1;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end("{}");
  });
  activeHttpServers.push(server);

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const info = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${String(info.port)}`,
    getRequestCount: () => requests,
  };
}

function sendRawHttpRequest(options: {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
}): Promise<{
  readonly statusCode: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
}> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port: options.port,
        path: options.path,
        method: options.method ?? "GET",
        headers: options.headers,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => {
          body += chunk;
        });
        res.on("end", () => {
          resolve({ statusCode: res.statusCode ?? 0, headers: res.headers, body });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

afterEach(async () => {
  while (activeServices.length > 0) {
    const service = activeServices.pop();
    if (service) {
      await service.stop();
    }
  }
  while (activeHttpServers.length > 0) {
    const server = activeHttpServers.pop();
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("server configuration", () => {
  it("normalizes loopback hosts and rejects non-loopback hosts, invalid ports, and bad timezones", () => {
    expect(resolveServerConfig({ host: " [::1] " }).host).toBe("::1");
    expect(resolveServerConfig({ host: " LOCALHOST " }).host).toBe("localhost");
    expect(() => resolveServerConfig({ host: "0.0.0.0" })).toThrow(/loopback/i);
    expect(() => resolveServerConfig({ reportingTimeZone: "Mars/Olympus" })).toThrow(/timezone/i);
    expect(() => resolveServerConfig({ port: -1 })).toThrow(/port/i);
  });

  it("fails clearly when serveClient is enabled without a built index.html", async () => {
    const emptyDir = createTempDir(false);
    const service = createDayspliceService({
      host: "127.0.0.1",
      port: 0,
      clientDistDir: emptyDir,
      serveClient: true,
    });
    activeServices.push(service);

    await expect(service.start()).rejects.toThrow(/npm run build/i);
    expect(service.isRunning()).toBe(false);
  });
});

describe("DayspliceService lifecycle and API security", () => {
  it("serves health and built shell on loopback with zero ActivityWatch traffic, enforces Host/Origin/fallback rules, and restarts while running", async () => {
    const shellDir = createTempDir(true);
    const dataDir = path.join(shellDir, "data");
    const fakeAw = await startFakeActivityWatch();
    const fixedClock = () => new Date("2026-03-10T09:00:00.000Z");

    const service = createDayspliceService({
      host: "127.0.0.1",
      port: 0,
      dataDir,
      clientDistDir: shellDir,
      serveClient: true,
      reportingTimeZone: "UTC",
      activityWatchUrl: fakeAw.url,
      appVersion: "0.1.0-test",
      now: fixedClock,
    });
    activeServices.push(service);

    expect(service.isRunning()).toBe(false);
    expect(service.getAddress()).toBeNull();

    const firstAddress = await service.start();
    expect(service.isRunning()).toBe(true);
    expect(firstAddress.host).toBe("127.0.0.1");
    expect(firstAddress.port).toBeGreaterThan(0);

    // Health check + same-origin loopback Origin allowed
    const sameOriginHealth = await sendRawHttpRequest({
      port: firstAddress.port,
      path: HEALTH_ENDPOINT_PATH,
      headers: {
        host: `127.0.0.1:${String(firstAddress.port)}`,
        origin: `http://127.0.0.1:${String(firstAddress.port)}`,
      },
    });
    expect(sameOriginHealth.statusCode).toBe(200);
    expect(sameOriginHealth.headers["cache-control"]).toBe("no-store");

    const payload = parseHealthResponseV1(JSON.parse(sameOriginHealth.body));
    expect(payload).toEqual({
      contractVersion: "1.0",
      service: "daysplice",
      status: "ok",
      appVersion: "0.1.0-test",
      reportingTimeZone: "UTC",
      activityWatchMode: "not-contacted",
      checkedAt: "2026-03-10T09:00:00.000Z",
    });

    // Encoded path and absolute-form target still enforce Origin and Cache-Control
    const encodedEvilOrigin = await sendRawHttpRequest({
      port: firstAddress.port,
      path: "/%61pi/v1/health",
      headers: {
        host: `127.0.0.1:${String(firstAddress.port)}`,
        origin: "https://evil.example",
      },
    });
    expect(encodedEvilOrigin.statusCode).toBe(403);
    expect(encodedEvilOrigin.headers["cache-control"]).toBe("no-store");

    const encodedValid = await sendRawHttpRequest({
      port: firstAddress.port,
      path: "/%61pi/v1/health",
      headers: { host: `127.0.0.1:${String(firstAddress.port)}` },
    });
    expect(encodedValid.statusCode).toBe(200);
    expect(encodedValid.headers["cache-control"]).toBe("no-store");

    const absoluteFormEvilOrigin = await sendRawHttpRequest({
      port: firstAddress.port,
      path: `${firstAddress.baseUrl}${HEALTH_ENDPOINT_PATH}`,
      headers: {
        host: `127.0.0.1:${String(firstAddress.port)}`,
        origin: "https://evil.example",
      },
    });
    expect(absoluteFormEvilOrigin.statusCode).toBe(403);
    expect(absoluteFormEvilOrigin.headers["cache-control"]).toBe("no-store");

    // Hostile Host, mismatched loopback port Origin, and Sec-Fetch-Site: cross-site are rejected
    const hostileHost = await sendRawHttpRequest({
      port: firstAddress.port,
      path: HEALTH_ENDPOINT_PATH,
      headers: { host: "evil.example" },
    });
    expect(hostileHost.statusCode).toBe(403);
    expect(hostileHost.headers["cache-control"]).toBe("no-store");

    const mismatchedPortOrigin = await sendRawHttpRequest({
      port: firstAddress.port,
      path: HEALTH_ENDPOINT_PATH,
      headers: {
        host: `127.0.0.1:${String(firstAddress.port)}`,
        origin: `http://127.0.0.1:${String(firstAddress.port + 1)}`,
      },
    });
    expect(mismatchedPortOrigin.statusCode).toBe(403);

    const crossSiteFetch = await sendRawHttpRequest({
      port: firstAddress.port,
      path: HEALTH_ENDPOINT_PATH,
      headers: {
        host: `127.0.0.1:${String(firstAddress.port)}`,
        "sec-fetch-site": "cross-site",
      },
    });
    expect(crossSiteFetch.statusCode).toBe(403);

    // Built shell & narrowed SPA fallback rules (all preserve Cache-Control: no-store)
    const shellResponse = await fetch(`${firstAddress.baseUrl}/`, {
      headers: { accept: "text/html" },
    });
    expect(shellResponse.status).toBe(200);
    expect(shellResponse.headers.get("cache-control")).toBe("no-store");
    expect(await shellResponse.text()).toContain("Daysplice Stub Shell");

    const spaRoute = await fetch(`${firstAddress.baseUrl}/day/2026-03-10`, {
      headers: { accept: "text/html" },
    });
    expect(spaRoute.status).toBe(200);
    expect(spaRoute.headers.get("cache-control")).toBe("no-store");
    expect(await spaRoute.text()).toContain("Daysplice Stub Shell");

    const missingAsset = await fetch(`${firstAddress.baseUrl}/assets/missing.js`, {
      headers: { accept: "text/html" },
    });
    expect(missingAsset.status).toBe(404);
    expect(missingAsset.headers.get("cache-control")).toBe("no-store");

    const postUnknown = await fetch(`${firstAddress.baseUrl}/anything`, {
      method: "POST",
      headers: { accept: "text/html" },
    });
    expect(postUnknown.status).toBe(404);
    expect(postUnknown.headers.get("cache-control")).toBe("no-store");

    const encodedUnknownApi = await sendRawHttpRequest({
      port: firstAddress.port,
      path: "/%61pi/does-not-exist",
      headers: {
        host: `127.0.0.1:${String(firstAddress.port)}`,
        accept: "text/html",
      },
    });
    expect(encodedUnknownApi.statusCode).toBe(404);
    expect(encodedUnknownApi.headers["cache-control"]).toBe("no-store");

    // Verify zero requests reached the running fake ActivityWatch server
    expect(fakeAw.getRequestCount()).toBe(0);

    // Restart while running: previous port closes and fresh instance serves health
    const restartedAddress = await service.restart();
    expect(service.isRunning()).toBe(true);
    expect(restartedAddress.port).toBeGreaterThan(0);

    const restartedHealth = await fetch(`${restartedAddress.baseUrl}${HEALTH_ENDPOINT_PATH}`);
    expect(restartedHealth.status).toBe(200);
    expect(fakeAw.getRequestCount()).toBe(0);

    await service.stop();
    expect(service.isRunning()).toBe(false);
    expect(service.getAddress()).toBeNull();

    await expect(fetch(`${restartedAddress.baseUrl}${HEALTH_ENDPOINT_PATH}`)).rejects.toThrow();
  });

  it("serializes overlapping start and stop calls without leaking servers", async () => {
    const shellDir = createTempDir(true);
    const service = createDayspliceService({
      host: "127.0.0.1",
      port: 0,
      clientDistDir: shellDir,
      serveClient: true,
      reportingTimeZone: "UTC",
    });
    activeServices.push(service);

    const [first, second] = await Promise.all([service.start(), service.start()]);
    expect(first).toEqual(second);
    expect(service.isRunning()).toBe(true);

    await service.stop();
    expect(service.isRunning()).toBe(false);
    await expect(fetch(`${first.baseUrl}${HEALTH_ENDPOINT_PATH}`)).rejects.toThrow();

    // Concurrent stop while starting must leave the service stopped with no leaked port
    const startPromise = service.start();
    const stopPromise = service.stop();
    const [startedAddress] = await Promise.all([startPromise, stopPromise]);

    expect(service.isRunning()).toBe(false);
    await expect(fetch(`${startedAddress.baseUrl}${HEALTH_ENDPOINT_PATH}`)).rejects.toThrow();
  });
});
