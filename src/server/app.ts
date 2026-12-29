import fs from "node:fs";
import path from "node:path";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import { isLoopbackHost, type ServerConfig } from "./config.ts";
import { registerApiRoutes } from "./routes/index.ts";

function extractHostnameFromHostHeader(hostHeader: string): string | null {
  const trimmed = hostHeader.trim();
  if (trimmed.length === 0) {
    return null;
  }

  try {
    const parsed = new URL(`http://${trimmed}`);
    return parsed.hostname;
  } catch {
    return null;
  }
}

function isAllowedLoopbackOrigin(originHeader: string, hostHeader: string): boolean {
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

function isApiPathname(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function hasFileExtension(pathname: string): boolean {
  const baseName = path.posix.basename(pathname);
  return baseName.includes(".");
}

function enforceApiOriginPolicy(
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply | undefined {
  reply.header("Cache-Control", "no-store");

  const secFetchSite = request.headers["sec-fetch-site"];
  if (typeof secFetchSite === "string" && secFetchSite.toLowerCase() === "cross-site") {
    return reply.code(403).send({ error: "Cross-site API requests are rejected." });
  }

  const originHeader = request.headers.origin;
  const hostHeader = request.headers.host;
  if (
    typeof originHeader === "string" &&
    (typeof hostHeader !== "string" || !isAllowedLoopbackOrigin(originHeader, hostHeader))
  ) {
    return reply.code(403).send({ error: "Cross-origin API requests are rejected." });
  }

  return undefined;
}

export async function createApp(config: ServerConfig): Promise<FastifyInstance> {
  const app = Fastify({
    logger: config.logger
      ? {
          redact: {
            paths: ["req.headers.authorization", "req.headers.cookie"],
            censor: "[redacted]",
          },
        }
      : false,
  });

  // Global Cache-Control and loopback Host validation on every request
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");

    const hostHeader = request.headers.host;
    if (typeof hostHeader !== "string") {
      return reply.code(403).send({ error: "Missing Host header." });
    }

    const hostname = extractHostnameFromHostHeader(hostHeader);
    if (hostname === null || !isLoopbackHost(hostname)) {
      return reply.code(403).send({ error: "Host header must target loopback." });
    }
  });

  // Register API routes inside an encapsulated Fastify scope so decoded and
  // absolute-form targets matching any API route always run Origin/no-store checks
  await app.register(async (apiApp) => {
    apiApp.addHook("onRequest", async (request, reply) => {
      return enforceApiOriginPolicy(request, reply);
    });

    registerApiRoutes(apiApp, {
      appVersion: config.appVersion,
      reportingTimeZone: config.reportingTimeZone,
      now: config.now,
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
      const rejected = enforceApiOriginPolicy(request, reply);
      if (rejected !== undefined) {
        return rejected;
      }
      return reply.code(404).send({ error: "API route not found." });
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
