import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli } from "../../src/cli/index.ts";
import {
  createActivityWatchAdapter,
  fetchContainerGatewayJsonText,
  formatLoopbackHostHeaderForPort,
} from "../../src/server/activitywatch/adapter.ts";
import { ActivityWatchAdapterError } from "../../src/server/activitywatch/errors.ts";
import {
  assertLoopbackActivityWatchUrl,
  assertLoopbackHost,
  isContainerBindHost,
  isContainerGatewayHost,
  isContainerModeEnabled,
  isLoopbackHost,
  resolveLoopbackProbeHost,
  resolveServerConfig,
} from "../../src/server/config.ts";
import { createDayspliceService, type DayspliceService } from "../../src/server/service.ts";

function httpRequest(
  urlString: string,
  options: { readonly method?: string; readonly headers?: Record<string, string> } = {},
): Promise<{ readonly status: number; readonly headers: http.IncomingHttpHeaders; readonly text: string }> {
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
    req.end();
  });
}

describe("Container-mode networking and ActivityWatch host-gateway compatibility", () => {
  const tempDirs: string[] = [];
  const servers: http.Server[] = [];
  const services: DayspliceService[] = [];

  afterEach(async () => {
    for (const service of services.splice(0)) {
      await service.stop();
    }
    for (const server of servers.splice(0)) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-container-test-"));
    tempDirs.push(dir);
    return dir;
  }

  it("keeps native defaults strictly loopback-only and permits container bind/gateway hosts only when explicitly opted in", () => {
    expect(isContainerModeEnabled({})).toBe(false);
    expect(isContainerModeEnabled({ DAYSPLICE_CONTAINER_MODE: "false" })).toBe(false);
    expect(isContainerModeEnabled({ DAYSPLICE_CONTAINER_MODE: "true" })).toBe(true);
    expect(isContainerModeEnabled({ DAYSPLICE_CONTAINER_MODE: "1" })).toBe(true);
    expect(() => isContainerModeEnabled({ DAYSPLICE_CONTAINER_MODE: "maybe" })).toThrow(/boolean/i);

    // HTTP Host / Origin check helper MUST remain strictly loopback even in container mode
    expect(isLoopbackHost("127.0.0.1")).toBe(true);
    expect(isLoopbackHost("localhost")).toBe(true);
    expect(isLoopbackHost("::1")).toBe(true);
    expect(isLoopbackHost("0.0.0.0")).toBe(false);
    expect(isLoopbackHost("::")).toBe(false);
    expect(isLoopbackHost("host.docker.internal")).toBe(false);

    expect(isContainerBindHost("0.0.0.0")).toBe(true);
    expect(isContainerBindHost("::")).toBe(true);
    expect(isContainerBindHost("127.0.0.1")).toBe(false);
    expect(isContainerGatewayHost("host.docker.internal")).toBe(true);
    expect(isContainerGatewayHost("host.containers.internal")).toBe(true);
    expect(isContainerGatewayHost("example.com")).toBe(false);

    // Native mode rejects wildcard binds and container host-gateway URLs
    expect(() => assertLoopbackHost("0.0.0.0")).toThrow(/loopback/i);
    expect(() => assertLoopbackHost("::")).toThrow(/loopback/i);
    expect(() => assertLoopbackActivityWatchUrl("http://host.docker.internal:5600")).toThrow(
      /loopback/i,
    );
    expect(() => assertLoopbackActivityWatchUrl("http://host.containers.internal:5600")).toThrow(
      /loopback/i,
    );

    // Container mode allows wildcard binds and container host-gateway aliases while still blocking arbitrary hosts
    expect(assertLoopbackHost("0.0.0.0", { allowContainerBind: true })).toBe("0.0.0.0");
    expect(assertLoopbackHost("::", { allowContainerBind: true })).toBe("::");
    expect(() => assertLoopbackHost("192.168.1.50", { allowContainerBind: true })).toThrow(
      /container/i,
    );
    expect(() => assertLoopbackHost("evil.example", { allowContainerBind: true })).toThrow(
      /container/i,
    );

    expect(
      assertLoopbackActivityWatchUrl("http://host.docker.internal:5600/", {
        allowContainerGateway: true,
      }),
    ).toBe("http://host.docker.internal:5600");
    expect(
      assertLoopbackActivityWatchUrl("http://host.containers.internal:5600/aw/", {
        allowContainerGateway: true,
      }),
    ).toBe("http://host.containers.internal:5600/aw");
    expect(() =>
      assertLoopbackActivityWatchUrl("http://192.168.1.50:5600", { allowContainerGateway: true }),
    ).toThrow(/host-gateway/i);
    expect(() =>
      assertLoopbackActivityWatchUrl("http://user:pass@host.docker.internal:5600", {
        allowContainerGateway: true,
      }),
    ).toThrow(/credentials/i);
    expect(() =>
      assertLoopbackActivityWatchUrl("http://host.docker.internal:5600?x=1", {
        allowContainerGateway: true,
      }),
    ).toThrow(/query/i);

    expect(resolveLoopbackProbeHost("0.0.0.0")).toBe("127.0.0.1");
    expect(resolveLoopbackProbeHost("::")).toBe("::1");
    expect(resolveLoopbackProbeHost("127.0.0.1")).toBe("127.0.0.1");
    expect(resolveLoopbackProbeHost("localhost")).toBe("localhost");
  });

  it("resolves ServerConfig containerMode and mcpAllowWriteProposals safely from env", () => {
    const dataDir = makeTempDir();
    expect(() =>
      resolveServerConfig(
        { dataDir },
        { DAYSPLICE_HOST: "0.0.0.0", DAYSPLICE_AW_URL: "http://host.docker.internal:5600" },
      ),
    ).toThrow(/loopback/i);

    const cfg = resolveServerConfig(
      { dataDir },
      {
        DAYSPLICE_CONTAINER_MODE: "true",
        DAYSPLICE_HOST: "0.0.0.0",
        DAYSPLICE_AW_URL: "http://host.docker.internal:5600",
        DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS: "true",
      },
    );
    expect(cfg.containerMode).toBe(true);
    expect(cfg.host).toBe("0.0.0.0");
    expect(cfg.activityWatchUrl).toBe("http://host.docker.internal:5600");
    expect(cfg.mcpAllowWriteProposals).toBe(true);

    expect(() =>
      resolveServerConfig({ dataDir }, { DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS: "yes" }),
    ).toThrow(/DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS/);
  });

  it("still enforces strictly loopback Host and Origin headers when bound to 0.0.0.0 in container mode", async () => {
    const dataDir = makeTempDir();
    const service = createDayspliceService({
      containerMode: true,
      host: "0.0.0.0",
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: "http://127.0.0.1:1",
    });
    services.push(service);
    const addr = await service.start();
    const localUrl = `http://127.0.0.1:${String(addr.port)}`;

    const okRes = await httpRequest(`${localUrl}/api/v1/health`);
    expect(okRes.status).toBe(200);

    const badHostRes = await httpRequest(`${localUrl}/api/v1/health`, {
      headers: { Host: `evil.example:${String(addr.port)}` },
    });
    expect(badHostRes.status).toBe(403);
    expect(badHostRes.text).toContain("Host header must target loopback");

    const lanHostRes = await httpRequest(`${localUrl}/api/v1/health`, {
      headers: { Host: `192.168.1.50:${String(addr.port)}` },
    });
    expect(lanHostRes.status).toBe(403);

    const badOriginRes = await httpRequest(`${localUrl}/api/v1/health`, {
      headers: { Origin: "http://evil.example" },
    });
    expect(badOriginRes.status).toBe(403);

    // Cross-origin Origin headers must also be rejected on non-API static/fallback paths
    const badStaticOriginRes = await httpRequest(`${localUrl}/`, {
      headers: { Origin: "http://evil.example" },
    });
    expect(badStaticOriginRes.status).toBe(403);
    expect(badStaticOriginRes.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("allows config set activityWatchUrl with host.docker.internal only in container mode", async () => {
    const dataDir = makeTempDir();
    const runCaptured = async (argv: readonly string[], env: Record<string, string>) => {
      let stdout = "";
      let stderr = "";
      const exitCode = await runCli(argv, {
        cwd: dataDir,
        env,
        writeStdout: (s) => {
          stdout += s;
        },
        writeStderr: (s) => {
          stderr += s;
        },
      });
      return { exitCode, stdout, stderr };
    };

    const nativeDenied = await runCaptured(
      ["config", "set", "activityWatchUrl", "http://host.docker.internal:5600", "--data-dir", dataDir],
      {},
    );
    expect(nativeDenied.exitCode).toBe(2);
    expect(nativeDenied.stderr).toMatch(/loopback/i);

    const containerAllowed = await runCaptured(
      [
        "config",
        "set",
        "activityWatchUrl",
        "http://host.docker.internal:5600",
        "--data-dir",
        dataDir,
        "--json",
      ],
      { DAYSPLICE_CONTAINER_MODE: "true" },
    );
    expect(containerAllowed.exitCode).toBe(0);
    expect(JSON.parse(containerAllowed.stdout).value).toBe("http://host.docker.internal:5600");
  });

  it("sends loopback Host: 127.0.0.1:<port> and enforces redirect, auth, status, and cap guards on container gateway HTTP requests", async () => {
    let observedHostHeader: string | undefined;
    const server = http.createServer((req, res) => {
      observedHostHeader = req.headers.host;
      if (req.url === "/ok") {
        // Mirror ActivityWatch's strict DNS-rebinding Host header check
        if (!/^127\.0\.0\.1:\d+$/.test(req.headers.host ?? "")) {
          res.statusCode = 400;
          res.end(JSON.stringify({ message: `host header is invalid (was ${req.headers.host ?? ""})` }));
          return;
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ buckets: "ok" }));
        return;
      }
      if (req.url === "/redirect") {
        res.statusCode = 302;
        res.setHeader("Location", "http://127.0.0.1/other");
        res.end();
        return;
      }
      if (req.url === "/auth") {
        res.statusCode = 401;
        res.end();
        return;
      }
      if (req.url === "/down") {
        res.statusCode = 503;
        res.end();
        return;
      }
      if (req.url === "/huge") {
        res.setHeader("Content-Length", String(12 * 1024 * 1024));
        res.end("x");
        return;
      }
      res.statusCode = 404;
      res.end();
    });
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    if (addr === null || typeof addr !== "object") {
      throw new Error("Expected bound port");
    }

    const baseUrl = `http://127.0.0.1:${String(addr.port)}`;
    expect(formatLoopbackHostHeaderForPort(new URL("http://host.docker.internal:5600"))).toBe(
      "127.0.0.1:5600",
    );
    expect(formatLoopbackHostHeaderForPort(new URL("http://host.docker.internal"))).toBe(
      "127.0.0.1",
    );

    const ok = await fetchContainerGatewayJsonText(
      new URL(`${baseUrl}/ok`),
      { Accept: "application/json" },
      AbortSignal.timeout(5000),
    );
    expect(ok.status).toBe(200);
    expect(observedHostHeader).toBe(`127.0.0.1:${String(addr.port)}`);
    expect(JSON.parse(ok.rawText)).toEqual({ buckets: "ok" });

    await expect(
      fetchContainerGatewayJsonText(
        new URL(`${baseUrl}/redirect`),
        { Accept: "application/json" },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toMatchObject({ code: "activitywatch-invalid-response", httpStatus: 502 });

    await expect(
      fetchContainerGatewayJsonText(
        new URL(`${baseUrl}/auth`),
        { Accept: "application/json" },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toMatchObject({ code: "activitywatch-auth-required", httpStatus: 502 });

    await expect(
      fetchContainerGatewayJsonText(
        new URL(`${baseUrl}/down`),
        { Accept: "application/json" },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toMatchObject({ code: "activitywatch-unavailable", httpStatus: 503 });

    await expect(
      fetchContainerGatewayJsonText(
        new URL(`${baseUrl}/huge`),
        { Accept: "application/json" },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toBeInstanceOf(ActivityWatchAdapterError);

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      fetchContainerGatewayJsonText(
        new URL(`${baseUrl}/ok`),
        { Accept: "application/json" },
        aborted.signal,
      ),
    ).rejects.toMatchObject({ code: "activitywatch-unavailable", httpStatus: 503 });

    // Reject disallowed hosts directly inside fetchContainerGatewayJsonText
    await expect(
      fetchContainerGatewayJsonText(
        new URL("http://evil.example:5600/api/0/buckets/"),
        { Accept: "application/json" },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toMatchObject({ code: "activitywatch-invalid-response", httpStatus: 502 });

    // Prematurely severed upstream stream must fail fast with 503 activitywatch-unavailable
    const truncatingServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": "100" });
      res.write('{"partial":');
      res.socket?.destroy();
    });
    servers.push(truncatingServer);
    await new Promise<void>((resolve) => truncatingServer.listen(0, "127.0.0.1", resolve));
    const truncAddr = truncatingServer.address();
    if (truncAddr === null || typeof truncAddr !== "object") {
      throw new Error("Expected truncating server port");
    }
    await expect(
      fetchContainerGatewayJsonText(
        new URL(`http://127.0.0.1:${String(truncAddr.port)}/truncated`),
        { Accept: "application/json" },
        AbortSignal.timeout(5000),
      ),
    ).rejects.toMatchObject({ code: "activitywatch-unavailable", httpStatus: 503 });
  });

  it("wires allowContainerGateway in createActivityWatchAdapter, probes wildcard 0.0.0.0 binds via daysplice status, and rejects native container URLs in serve", async () => {
    const awConfig = {
      bucketsPath: "/api/0/buckets/",
      bucketEventsPathTemplate: "/api/0/buckets/{bucketId}/events",
      chunkDurationMs: 6 * 60 * 60 * 1000,
      minChunkDurationMs: 60 * 1000,
      maxEventsPerRequest: 1000,
      maxRequestsPerBucket: 64,
      maxRangeMs: 14 * 24 * 60 * 60 * 1000,
      requestTimeoutMs: 5000,
    };

    expect(() =>
      createActivityWatchAdapter({
        activityWatchUrl: "http://host.docker.internal:5600",
        reportingTimeZone: "UTC",
        adapterConfig: awConfig,
      }),
    ).toThrow(/loopback/i);

    expect(() =>
      createActivityWatchAdapter({
        activityWatchUrl: "http://host.docker.internal:5600",
        allowContainerGateway: true,
        reportingTimeZone: "UTC",
        adapterConfig: awConfig,
      }),
    ).not.toThrow();

    const dataDir = makeTempDir();
    let serveStderr = "";
    const badServeCode = await runCli(
      ["serve", "--aw-url", "http://host.docker.internal:5600", "--data-dir", dataDir],
      {
        cwd: dataDir,
        env: {},
        writeStdout: () => undefined,
        writeStderr: (s) => {
          serveStderr += s;
        },
      },
    );
    expect(badServeCode).toBe(2);
    expect(serveStderr).toMatch(/loopback/i);

    // Start service bound to 0.0.0.0 in container mode and verify `daysplice status --json` probes 127.0.0.1
    const fakeAw = http.createServer((_req, res) => {
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          "aw-watcher-window_status-host": {
            id: "aw-watcher-window_status-host",
            type: "currentwindow",
            client: "aw-watcher-window",
            hostname: "status-host",
          },
        }),
      );
    });
    servers.push(fakeAw);
    await new Promise<void>((resolve) => fakeAw.listen(0, "127.0.0.1", resolve));
    const awAddr = fakeAw.address();
    if (awAddr === null || typeof awAddr !== "object") {
      throw new Error("Expected fake AW port");
    }
    const awUrl = `http://127.0.0.1:${String(awAddr.port)}`;

    const service = createDayspliceService({
      containerMode: true,
      host: "0.0.0.0",
      port: 0,
      dataDir,
      serveClient: false,
      reportingTimeZone: "UTC",
      activityWatchUrl: awUrl,
    });
    services.push(service);
    const bound = await service.start();

    let statusOut = "";
    const statusCode = await runCli(["status", "--data-dir", dataDir, "--json"], {
      cwd: dataDir,
      env: {
        DAYSPLICE_CONTAINER_MODE: "true",
        DAYSPLICE_HOST: "0.0.0.0",
        DAYSPLICE_PORT: String(bound.port),
        DAYSPLICE_AW_URL: awUrl,
      },
      writeStdout: (s) => {
        statusOut += s;
      },
      writeStderr: () => undefined,
    });
    expect(statusCode).toBe(0);
    const statusPayload = JSON.parse(statusOut) as {
      readonly healthy: boolean;
      readonly service: { readonly url: string; readonly reachable: boolean };
    };
    expect(statusPayload.healthy).toBe(true);
    expect(statusPayload.service.url).toBe(`http://127.0.0.1:${String(bound.port)}`);
    expect(statusPayload.service.reachable).toBe(true);
  });
});
