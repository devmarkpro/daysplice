import fs from "node:fs";
import path from "node:path";
import type { Writable } from "node:stream";
import fastifyStatic from "@fastify/static";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import {
  CONTRACT_VERSION,
  parseApiErrorResponseV1,
  type ApiErrorCodeV1,
} from "../contracts/index.ts";
import {
  ActivityWatchAdapterError,
  createActivityWatchAdapter,
  type ActivityWatchAdapter,
} from "./activitywatch/index.ts";
import { isLoopbackHost, type ServerConfig } from "./config.ts";
import { registerApiRoutes } from "./routes/index.ts";

export interface CreateAppOptions {
  readonly logStream?: Writable;
  readonly activityWatchAdapter?: ActivityWatchAdapter;
}

function sendApiError(
  reply: FastifyReply,
  statusCode: number,
  code: ApiErrorCodeV1,
  message: string,
): FastifyReply {
  return reply.code(statusCode).send(
    parseApiErrorResponseV1({
      contractVersion: CONTRACT_VERSION,
      code,
      message,
    }),
  );
}

function extractHostnameFromHostHeader(hostHeader: string): string | null {
  const trimmed = hostHeader.trim();
  if (
    trimmed.length === 0 ||
    trimmed.includes("/") ||
    trimmed.includes("\\") ||
    trimmed.includes("?") ||
    trimmed.includes("#") ||
    trimmed.includes("@") ||
    /\s/.test(trimmed)
  ) {
    return null;
  }

  try {
    const parsed = new URL(`http://${trimmed}`);
    if (
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      parsed.username !== "" ||
      parsed.password !== ""
    ) {
      return null;
    }

    const lowered = trimmed.toLowerCase();
    const expectedHosts =
      parsed.port === ""
        ? [parsed.hostname.toLowerCase(), `${parsed.hostname.toLowerCase()}:80`]
        : [parsed.host.toLowerCase()];

    if (!expectedHosts.includes(lowered)) {
      return null;
    }

    return parsed.hostname;
  } catch {
    return null;
  }
}

function isAllowedLoopbackOrigin(originHeader: string, hostHeader: string): boolean {
  const requestHostname = extractHostnameFromHostHeader(hostHeader);
  if (requestHostname === null || !isLoopbackHost(requestHostname)) {
    return false;
  }

  try {
    const originUrl = new URL(originHeader);
    if (originUrl.protocol !== "http:") {
      return false;
    }
    if (!isLoopbackHost(originUrl.hostname)) {
      return false;
    }

    const requestUrl = new URL(`http://${hostHeader.trim()}`);
    return originUrl.host.toLowerCase() === requestUrl.host.toLowerCase();
  } catch {
    return false;
  }
}

function decodeRequestPathname(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    return decodeURIComponent(parsed.pathname);
  } catch {
    return rawUrl;
  }
}

function sanitizeLogPathname(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    return parsed.pathname;
  } catch {
    return "[invalid-url]";
  }
}

function isApiPathname(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function hasFileExtension(pathname: string): boolean {
  const baseName = path.posix.basename(pathname);
  return baseName.includes(".");
}

function enforceApiPolicy(
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply | undefined {
  reply.header("Cache-Control", "no-store");

  const secFetchSite = request.headers["sec-fetch-site"];
  if (typeof secFetchSite === "string" && secFetchSite.toLowerCase() === "cross-site") {
    return sendApiError(reply, 403, "forbidden", "Cross-site API requests are rejected.");
  }

  const originHeader = request.headers.origin;
  const hostHeader = request.headers.host;
  if (
    typeof originHeader === "string" &&
    (typeof hostHeader !== "string" || !isAllowedLoopbackOrigin(originHeader, hostHeader))
  ) {
    return sendApiError(reply, 403, "forbidden", "Cross-origin API requests are rejected.");
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    reply.header("Allow", "GET, HEAD");
    return sendApiError(
      reply,
      405,
      "method-not-allowed",
      "API routes accept only GET and HEAD requests.",
    );
  }

  return undefined;
}

export async function createApp(
  config: ServerConfig,
  options: CreateAppOptions = {},
): Promise<FastifyInstance> {
  const loggerConfig = config.logger
    ? {
        ...(options.logStream !== undefined ? { stream: options.logStream } : {}),
        redact: {
          paths: [
            "req.headers.authorization",
            "req.headers.cookie",
            "req.headers['x-api-key']",
            "headers.authorization",
            "headers.cookie",
            "*.authorization",
            "*.activityWatchApiKey",
            "*.apiKey",
            "*.title",
            "*.url",
            "*.windowEvents",
            "*.idleEvents",
            "*.spans",
            "*.sources",
          ],
          censor: "[redacted]",
        },
        serializers: {
          req(request: FastifyRequest) {
            return {
              method: request.method,
              url: sanitizeLogPathname(request.url),
            };
          },
          res(reply: { readonly statusCode?: number }) {
            return {
              statusCode: reply.statusCode ?? 0,
            };
          },
          err(error: Error & { readonly code?: string }) {
            return {
              type: error.name,
              ...(typeof error.code === "string" ? { code: error.code } : {}),
              message:
                error instanceof ActivityWatchAdapterError
                  ? error.message
                  : "Request error",
              stack: "",
            };
          },
        },
      }
    : false;

  const app = Fastify({
    logger: loggerConfig,
  });

  const activityWatchAdapter =
    options.activityWatchAdapter ??
    createActivityWatchAdapter({
      activityWatchUrl: config.activityWatchUrl,
      ...(config.activityWatchApiKey !== undefined
        ? { activityWatchApiKey: config.activityWatchApiKey }
        : {}),
      reportingTimeZone: config.reportingTimeZone,
      adapterConfig: config.activityWatch,
    });

  // Global Cache-Control and loopback Host validation on every request
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");

    const hostHeader = request.headers.host;
    if (typeof hostHeader !== "string") {
      return sendApiError(reply, 403, "forbidden", "Missing Host header.");
    }

    const hostname = extractHostnameFromHostHeader(hostHeader);
    if (hostname === null || !isLoopbackHost(hostname)) {
      return sendApiError(reply, 403, "forbidden", "Host header must target loopback.");
    }
  });

  app.setErrorHandler((error, request, reply) => {
    reply.header("Cache-Control", "no-store");

    if (error instanceof ActivityWatchAdapterError) {
      return sendApiError(reply, error.httpStatus, error.code, error.message);
    }

    const errorCode =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      typeof (error as { code: unknown }).code === "string"
        ? (error as { code: string }).code
        : undefined;
    const errorType = error instanceof Error ? error.name : "UnknownError";

    request.log.error(
      {
        err: {
          type: errorType,
          ...(errorCode !== undefined ? { code: errorCode } : {}),
          message: "Unhandled request error",
        },
      },
      "Unhandled request error",
    );

    return sendApiError(
      reply,
      500,
      "internal-error",
      "An unexpected internal error occurred.",
    );
  });

  // Register API routes inside an encapsulated Fastify scope so decoded and
  // absolute-form targets matching any API route always run Origin/method/no-store checks
  await app.register(async (apiApp) => {
    apiApp.addHook("onRequest", async (request, reply) => {
      return enforceApiPolicy(request, reply);
    });

    registerApiRoutes(apiApp, {
      appVersion: config.appVersion,
      reportingTimeZone: config.reportingTimeZone,
      now: config.now,
      activityWatchAdapter,
    });
  });

  if (config.serveClient) {
    const indexHtmlPath = path.join(config.clientDistDir, "index.html");
    if (!fs.existsSync(indexHtmlPath)) {
      throw new Error(
        `Built client assets not found at "${indexHtmlPath}". Run "npm run build" first (or set DAYSPLICE_SERVE_CLIENT=false for API-only mode).`,
      );
    }

    await app.register(fastifyStatic, {
      root: config.clientDistDir,
      prefix: "/",
      cacheControl: false,
    });
  }

  app.setNotFoundHandler(async (request, reply) => {
    const pathname = decodeRequestPathname(request.url);

    if (isApiPathname(pathname)) {
      const rejected = enforceApiPolicy(request, reply);
      if (rejected !== undefined) {
        return rejected;
      }
      return sendApiError(reply, 404, "not-found", "API route not found.");
    }

    const acceptHeader = request.headers.accept ?? "";
    const isHtmlNavigation =
      (request.method === "GET" || request.method === "HEAD") &&
      acceptHeader.includes("text/html") &&
      !hasFileExtension(pathname);

    if (config.serveClient && isHtmlNavigation) {
      return reply.sendFile("index.html");
    }

    return reply.code(404).send({ error: "Not found." });
  });

  return app;
}
