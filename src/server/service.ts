import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { createApp, type CreateAppOptions } from "./app.ts";
import {
  isResolvedServerConfig,
  resolveServerConfig,
  toPublicServerConfig,
  type PublicServerConfig,
  type ServerConfig,
  type ServerConfigOverrides,
} from "./config.ts";

export interface ServiceAddress {
  readonly host: string;
  readonly port: number;
  readonly baseUrl: string;
}

export interface DayspliceService {
  start(): Promise<ServiceAddress>;
  stop(): Promise<void>;
  restart(): Promise<ServiceAddress>;
  isRunning(): boolean;
  getAddress(): ServiceAddress | null;
  getConfig(): Readonly<PublicServerConfig>;
}

function formatBaseUrl(host: string, port: number): string {
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${formattedHost}:${String(port)}`;
}

function extractAddress(app: FastifyInstance, fallbackHost: string): ServiceAddress {
  const rawAddress = app.server.address();
  if (rawAddress !== null && typeof rawAddress === "object") {
    const info = rawAddress as AddressInfo;
    const host = info.address === "::1" ? "::1" : fallbackHost;
    return {
      host,
      port: info.port,
      baseUrl: formatBaseUrl(host, info.port),
    };
  }
  throw new Error("Unable to determine bound service address after startup.");
}

export function createDayspliceService(
  configOrOverrides: ServerConfig | ServerConfigOverrides = {},
  appOptions: CreateAppOptions = {},
): DayspliceService {
  const config = isResolvedServerConfig(configOrOverrides)
    ? configOrOverrides
    : resolveServerConfig(configOrOverrides);
  let activeApp: FastifyInstance | null = null;
  let activeAddress: ServiceAddress | null = null;
  let operationQueue: Promise<void> = Promise.resolve();

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = operationQueue.then(operation, operation);
    operationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function startInternal(): Promise<ServiceAddress> {
    if (activeApp !== null && activeAddress !== null) {
      return activeAddress;
    }

    const app = await createApp(config, appOptions);
    try {
      await app.listen({
        host: config.host,
        port: config.port,
      });
      activeApp = app;
      activeAddress = extractAddress(app, config.host);
      return activeAddress;
    } catch (error) {
      await app.close();
      throw error;
    }
  }

  async function stopInternal(): Promise<void> {
    if (activeApp === null) {
      return;
    }

    const appToClose = activeApp;
    activeApp = null;
    activeAddress = null;
    await appToClose.close();
  }

  return {
    start: () => enqueue(startInternal),
    stop: () => enqueue(stopInternal),
    restart: () =>
      enqueue(async () => {
        await stopInternal();
        return startInternal();
      }),
    isRunning: () => activeApp !== null,
    getAddress: () => activeAddress,
    getConfig: () => toPublicServerConfig(config),
  };
}
