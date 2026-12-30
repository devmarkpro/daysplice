import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import type { DayspliceService } from "../../src/server/service.ts";
import {
  startFakeActivityWatch,
  type FakeActivityWatchServer,
  type FakeAwRawBucket,
} from "./fakeActivityWatch.ts";

export interface RawHttpResponse {
  readonly statusCode: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: string;
}

export function sendRawHttpRequest(options: {
  readonly port: number;
  readonly path: string;
  readonly method?: string;
  readonly headers?: Record<string, string>;
}): Promise<RawHttpResponse> {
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

export function createLogCollector(): {
  readonly stream: Writable;
  readonly getText: () => string;
} {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      chunks.push(String(chunk));
      callback();
    },
  });
  return {
    stream,
    getText: () => chunks.join(""),
  };
}

export function makeStandardAwBuckets(
  hostname: string,
  options: { readonly includeAfk?: boolean } = {},
): Record<string, FakeAwRawBucket> {
  const windowId = `aw-watcher-window_${hostname}`;
  const buckets: Record<string, FakeAwRawBucket> = {
    [windowId]: {
      id: windowId,
      type: "currentwindow",
      client: "aw-watcher-window",
      hostname,
    },
  };
  if (options.includeAfk !== false) {
    const afkId = `aw-watcher-afk_${hostname}`;
    buckets[afkId] = {
      id: afkId,
      type: "afkstatus",
      client: "aw-watcher-afk",
      hostname,
    };
  }
  return buckets;
}

export function createServerTestHarness(tempPrefix: string): {
  readonly createTempDir: () => string;
  readonly createFakeAw: (
    ...args: Parameters<typeof startFakeActivityWatch>
  ) => Promise<FakeActivityWatchServer>;
  readonly trackService: <T extends DayspliceService>(service: T) => T;
  readonly trackApp: <T extends { close(): Promise<void> }>(app: T) => T;
  readonly cleanup: () => Promise<void>;
} {
  const activeServices: DayspliceService[] = [];
  const activeFakeServers: FakeActivityWatchServer[] = [];
  const activeApps: { close(): Promise<void> }[] = [];
  const tempDirs: string[] = [];

  return {
    createTempDir(): string {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), tempPrefix));
      tempDirs.push(dir);
      return dir;
    },
    async createFakeAw(...args: Parameters<typeof startFakeActivityWatch>) {
      const server = await startFakeActivityWatch(...args);
      activeFakeServers.push(server);
      return server;
    },
    trackService<T extends DayspliceService>(service: T): T {
      activeServices.push(service);
      return service;
    },
    trackApp<T extends { close(): Promise<void> }>(app: T): T {
      activeApps.push(app);
      return app;
    },
    async cleanup(): Promise<void> {
      while (activeApps.length > 0) {
        const app = activeApps.pop();
        if (app) {
          await app.close();
        }
      }
      while (activeServices.length > 0) {
        const service = activeServices.pop();
        if (service) {
          await service.stop();
        }
      }
      while (activeFakeServers.length > 0) {
        const server = activeFakeServers.pop();
        if (server) {
          await server.close();
        }
      }
      while (tempDirs.length > 0) {
        const dir = tempDirs.pop();
        if (dir) {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      }
    },
  };
}
