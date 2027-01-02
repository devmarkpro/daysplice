import { CORRECTIONS_PATH } from "../contracts/corrections.ts";
import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import type { Writable } from "node:stream";
import fastifyStatic from "@fastify/static";
import Fastify, {
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from "fastify";
import {
  AI_PROVIDERS_ENDPOINT_PATH,
  AI_POLICY_ENDPOINT_PATH,
  AI_PACKETS_PREVIEW_ENDPOINT_PATH,
  AI_PACKETS_VERIFY_ENDPOINT_PATH,
  AI_RUNS_ENDPOINT_PATH,
  CONTRACT_VERSION,
  EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
  EDIT_CATEGORIES_ENDPOINT_PATH,
  EDIT_CORRECT_ENDPOINT_PATH,
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_ENTRIES_MERGE_ENDPOINT_PATH,
  EDIT_HIDE_ENDPOINT_PATH,
  EDIT_OVERRIDES_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_PROPOSALS_ENDPOINT_PATH,
  EDIT_RESTORE_ENDPOINT_PATH,
  EDIT_RULES_ENDPOINT_PATH,
  EDIT_RULES_PREVIEW_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
  ICON_APP_ENDPOINT_PREFIX,
  ICON_CACHE_ENDPOINT_PATH,
  ICON_CACHE_REFRESH_ENDPOINT_PATH,
  ICON_SITE_ENDPOINT_PREFIX,
  MCP_ENDPOINT_PREFIX,
  MCP_MAX_RESPONSE_BYTES,
  MCP_PROPOSALS_ENDPOINT_PATH,
  parseApiErrorResponseV1,
  SESSION_ENDPOINT_PATH,
  SETTINGS_ENDPOINT_PATH,
  type ApiErrorCodeV1,
} from "../contracts/index.ts";
import {
  ActivityWatchAdapterError,
  createActivityWatchAdapter,
  type ActivityWatchAdapter,
} from "./activitywatch/index.ts";
import { createAiService, type AiService } from "./ai/index.ts";
import { AI_BRIEF_PATH, AI_GENERATE_BRIEF_PATH } from "../contracts/aiBrief.ts";
import { autopilotPaths } from "../contracts/autopilot.ts";
import { pushPath } from "../contracts/webPush.ts";
import { createPushService } from "./push/service.ts";
import { NARRATIVE_PATH, NARRATIVE_GENERATE_PATH } from "../contracts/aiNarrative.ts";
import { AI_TITLES_PATH, AI_TITLES_GENERATE_PATH, AI_TITLES_REVIEW_PATH } from "../contracts/aiTitles.ts";
import { AI_ASSIGNMENTS_PATH, AI_ASSIGNMENTS_GENERATE_PATH, AI_ASSIGNMENTS_APPLY_PATH } from "../contracts/aiAssignments.ts";
import { AI_CATALOG_GENERATE_PATH, AI_CATALOG_PATH, AI_CATALOG_REVIEW_PATH, AI_STARTER_PATH } from "../contracts/aiCatalog.ts";
import {
  createMcpTokenManager,
  createUiSessionManager,
  extractBearerToken,
  type McpTokenManager,
  type UiSessionManager,
} from "./auth/index.ts";
import { isLoopbackHost, resolveLoopbackProbeHost, type ServerConfig } from "./config.ts";
import {
  loadSeaEmbeddedClient,
  normalizeSafeEmbeddedWebPath,
  type EmbeddedClientAsset,
  type EmbeddedClientStore,
} from "./embeddedClient.ts";
import {
  createIconService,
  createOnlineIconFetcher,
  resolveLoopbackTestIconUpstreamUrl,
  type IconService,
} from "./icons/index.ts";
import { registerApiRoutes } from "./routes/index.ts";
import { createDailyRollupCache } from "./rollupCache.ts";
import { createFileSettingsStore, type RuntimeSettingsStore } from "./settingsStore.ts";
import {
  createSqliteTimelineRepository,
  openExistingSqliteTimelineRepository,
  type TimelineStorageRepository,
} from "./storage/index.ts";

export const MCP_HTTP_ENDPOINT_PATH = "/mcp" as const;

export interface McpHttpRequestContext {
  readonly request: Request;
  readonly token: string;
  readonly serviceUrl: string;
  readonly parsedBody?: unknown;
  readonly signal?: AbortSignal;
}

export type McpHttpRequestHandler = (context: McpHttpRequestContext) => Promise<Response>;

export interface CreateAppOptions {
  readonly logStream?: Writable;
  readonly activityWatchAdapter?: ActivityWatchAdapter;
  readonly timelineRepository?: TimelineStorageRepository;
  readonly uiSessionManager?: UiSessionManager;
  readonly uiBootstrapSecret?: string;
  readonly mcpTokenManager?: McpTokenManager;
  readonly mcpHttpHandler?: McpHttpRequestHandler;
  readonly settingsStore?: RuntimeSettingsStore;
  readonly iconService?: IconService;
  readonly aiService?: AiService;
  readonly embeddedClient?: EmbeddedClientStore;
}

const POST_ONLY_EDIT_PATHS = new Set<string>([
  EDIT_ENTRIES_ENDPOINT_PATH,
  EDIT_ENTRIES_MERGE_ENDPOINT_PATH,
  EDIT_HIDE_ENDPOINT_PATH,
  EDIT_CORRECT_ENDPOINT_PATH,
  EDIT_RESTORE_ENDPOINT_PATH,
  EDIT_PROJECTS_ENDPOINT_PATH,
  EDIT_CATEGORIES_ENDPOINT_PATH,
  EDIT_OVERRIDES_ENDPOINT_PATH,
  EDIT_BATCH_ASSIGN_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_MERGE_ENDPOINT_PATH,
  EDIT_WORK_BLOCKS_REPAIR_ENDPOINT_PATH,
  EDIT_RULES_PREVIEW_ENDPOINT_PATH,
  EDIT_UNDO_ENDPOINT_PATH,
]);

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

function tryDecodeRawRequestPathname(rawUrl: string): string | null {
  try {
    let rawPath = rawUrl;
    const queryIdx = rawPath.indexOf("?");
    if (queryIdx >= 0) {
      rawPath = rawPath.slice(0, queryIdx);
    }
    const hashIdx = rawPath.indexOf("#");
    if (hashIdx >= 0) {
      rawPath = rawPath.slice(0, hashIdx);
    }
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(rawPath)) {
      const schemeEnd = rawPath.indexOf("://") + 3;
      const slashIdx = rawPath.indexOf("/", schemeEnd);
      rawPath = slashIdx >= 0 ? rawPath.slice(slashIdx) : "/";
    }
    return decodeURIComponent(rawPath);
  } catch {
    return null;
  }
}

function tryDecodeRequestPathname(rawUrl: string): string | null {
  const decoded = tryDecodeRawRequestPathname(rawUrl);
  return decoded !== null ? path.posix.normalize(decoded) : null;
}

function sendEmbeddedAsset(
  request: FastifyRequest,
  reply: FastifyReply,
  asset: EmbeddedClientAsset,
): FastifyReply {
  reply
    .code(200)
    .header("Content-Type", asset.contentType)
    .header("Content-Length", String(asset.content.byteLength))
    .header("X-Content-Type-Options", "nosniff");
  return request.method === "HEAD" ? reply.send() : reply.send(asset.content);
}

function decodeRequestPathname(rawUrl: string): string {
  const decoded = tryDecodeRequestPathname(rawUrl);
  if (decoded !== null) {
    return decoded;
  }
  const queryIdx = rawUrl.indexOf("?");
  return queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;
}

function sanitizeLogPathname(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl, "http://127.0.0.1");
    if (parsed.pathname.startsWith(`${ICON_SITE_ENDPOINT_PREFIX}/`)) {
      return `${ICON_SITE_ENDPOINT_PREFIX}/[redacted]`;
    }
    if (parsed.pathname.startsWith(`${ICON_APP_ENDPOINT_PREFIX}/`)) {
      return `${ICON_APP_ENDPOINT_PREFIX}/[redacted]`;
    }
    return parsed.pathname;
  } catch {
    return "[invalid-url]";
  }
}

function isApiPathname(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function isMcpHttpPathname(pathname: string): boolean {
  return pathname === MCP_HTTP_ENDPOINT_PATH || pathname.startsWith(`${MCP_HTTP_ENDPOINT_PATH}/`);
}

function enforceMcpHttpPolicy(
  request: FastifyRequest,
  reply: FastifyReply,
  mcpTokens: McpTokenManager,
): { readonly ok: true; readonly token: string } | { readonly ok: false; readonly reply: FastifyReply } {
  reply.header("Cache-Control", "no-store");
  reply.header("X-Content-Type-Options", "nosniff");

  const secFetchSite = request.headers["sec-fetch-site"];
  if (typeof secFetchSite === "string") {
    const normalizedSite = secFetchSite.toLowerCase();
    if (normalizedSite !== "same-origin" && normalizedSite !== "none") {
      return {
        ok: false,
        reply: sendApiError(
          reply,
          403,
          "forbidden",
          "Cross-site and cross-port MCP requests are rejected.",
        ),
      };
    }
  }

  const originHeader = request.headers.origin;
  const hostHeader = request.headers.host;
  if (
    typeof originHeader === "string" &&
    (typeof hostHeader !== "string" || !isAllowedLoopbackOrigin(originHeader, hostHeader))
  ) {
    return {
      ok: false,
      reply: sendApiError(reply, 403, "forbidden", "Cross-origin MCP requests are rejected."),
    };
  }

  if (request.headers.authorization?.includes("dsp_auto_")) {
    return {
      ok: false,
      reply: sendApiError(reply, 403, "forbidden", "Trigger tokens cannot access this route."),
    };
  }

  const auth = mcpTokens.verifyRequest(request);
  if (!auth.ok) {
    if (auth.status === 401) {
      reply.header("WWW-Authenticate", "Bearer");
    }
    return {
      ok: false,
      reply: sendApiError(reply, auth.status, auth.code, auth.message),
    };
  }

  const token = extractBearerToken(request.headers.authorization);
  if (token === null) {
    reply.header("WWW-Authenticate", "Bearer");
    return {
      ok: false,
      reply: sendApiError(
        reply,
        401,
        "unauthorized",
        "A valid scoped local MCP Bearer token is required.",
      ),
    };
  }

  return { ok: true, token };
}

const FORWARDED_MCP_HTTP_HEADERS = [
  "accept",
  "content-type",
  "mcp-protocol-version",
  "mcp-session-id",
  "last-event-id",
] as const;

function resolveBoundLoopbackHost(
  bound: ReturnType<FastifyInstance["server"]["address"]>,
  fallbackHost: string,
): string {
  if (bound === null || typeof bound !== "object" || typeof bound.address !== "string") {
    return resolveLoopbackProbeHost(fallbackHost);
  }
  if (bound.address === "0.0.0.0" || bound.address === "127.0.0.1") {
    return "127.0.0.1";
  }
  if (bound.address === "::" || bound.address === "::1") {
    return "::1";
  }
  return resolveLoopbackProbeHost(fallbackHost);
}

function buildWebMcpRequest(request: FastifyRequest, loopbackOrigin: string): Request {
  const headers = new Headers();
  for (const name of FORWARDED_MCP_HTTP_HEADERS) {
    const value = request.headers[name];
    if (typeof value === "string" && value.length > 0) {
      headers.set(name, value);
    } else if (Array.isArray(value) && value.length > 0) {
      headers.set(name, value.join(", "));
    }
  }
  return new Request(`${loopbackOrigin}${MCP_HTTP_ENDPOINT_PATH}`, {
    method: request.method,
    headers,
  });
}

function isAssetOrFilePathname(pathname: string): boolean {
  if (pathname === "/assets" || pathname.startsWith("/assets/")) {
    return true;
  }
  return pathname.split("/").some((segment) => segment.includes("."));
}

function getAllowedApiMethods(pathname: string): readonly string[] {
  if (pathname === pushPath) return ["POST"];
  if (pathname === autopilotPaths.settings) return ["GET", "HEAD", "PUT"];
  if (pathname === autopilotPaths.status || /^\/api\/v1\/ai\/autopilot\/runs\/[0-9a-f-]+$/.test(pathname)) return ["GET", "HEAD"];
  if (pathname === autopilotPaths.runs) return ["GET", "HEAD", "POST"];
  if (pathname === autopilotPaths.pause || pathname === autopilotPaths.resume || /^\/api\/v1\/ai\/autopilot\/runs\/[0-9a-f-]+\/rollback$/.test(pathname)) return ["POST"];
  if (pathname === AI_POLICY_ENDPOINT_PATH) return ["GET", "HEAD", "PUT"];
  if (pathname === AI_BRIEF_PATH || pathname === AI_GENERATE_BRIEF_PATH) return ["POST"];
  if (pathname === NARRATIVE_PATH || pathname === NARRATIVE_GENERATE_PATH) return ["POST"];
  if ([AI_TITLES_PATH, AI_TITLES_GENERATE_PATH, AI_TITLES_REVIEW_PATH].includes(pathname)) return ["POST"];
  if ([AI_ASSIGNMENTS_PATH, AI_ASSIGNMENTS_GENERATE_PATH, AI_ASSIGNMENTS_APPLY_PATH].includes(pathname)) return ["POST"];
  if ([AI_CATALOG_PATH, AI_CATALOG_GENERATE_PATH, AI_CATALOG_REVIEW_PATH, AI_STARTER_PATH, CORRECTIONS_PATH].includes(pathname)) return ["POST"];
  if (pathname === AI_RUNS_ENDPOINT_PATH) return ["GET", "HEAD", "DELETE"];
  if (pathname === AI_PACKETS_PREVIEW_ENDPOINT_PATH || pathname === AI_PACKETS_VERIFY_ENDPOINT_PATH) return ["POST"];
  if (pathname === SESSION_ENDPOINT_PATH) {
    return ["GET", "HEAD", "POST"];
  }
  if (pathname === SETTINGS_ENDPOINT_PATH) {
    return ["GET", "HEAD", "PATCH"];
  }
  if (pathname === AI_PROVIDERS_ENDPOINT_PATH) {
    return ["GET", "HEAD", "PATCH"];
  }
  if (pathname.startsWith(`${AI_PROVIDERS_ENDPOINT_PATH}/`)) {
    const remainder = pathname.slice(AI_PROVIDERS_ENDPOINT_PATH.length + 1);
    const segments = remainder.split("/");
    if (segments.length === 2 && (segments[0]?.length ?? 0) > 0 && segments[1] === "test") {
      return ["POST"];
    }
  }
  if (pathname === ICON_CACHE_ENDPOINT_PATH) {
    return ["GET", "HEAD", "DELETE"];
  }
  if (pathname === ICON_CACHE_REFRESH_ENDPOINT_PATH) {
    return ["POST"];
  }
  if (pathname === EDIT_RULES_ENDPOINT_PATH) {
    return ["GET", "HEAD", "PUT"];
  }
  if (POST_ONLY_EDIT_PATHS.has(pathname)) {
    return ["POST"];
  }
  if (pathname.startsWith(`${EDIT_ENTRIES_ENDPOINT_PATH}/`)) {
    const remainder = pathname.slice(EDIT_ENTRIES_ENDPOINT_PATH.length + 1);
    const segments = remainder.split("/");
    if (segments.length === 1 && (segments[0]?.length ?? 0) > 0) {
      return ["PATCH", "DELETE"];
    }
    if (segments.length === 2 && (segments[0]?.length ?? 0) > 0 && segments[1] === "split") {
      return ["POST"];
    }
  }
  if (
    pathname.startsWith(`${EDIT_PROJECTS_ENDPOINT_PATH}/`) ||
    pathname.startsWith(`${EDIT_CATEGORIES_ENDPOINT_PATH}/`)
  ) {
    const base = pathname.startsWith(`${EDIT_PROJECTS_ENDPOINT_PATH}/`)
      ? EDIT_PROJECTS_ENDPOINT_PATH
      : EDIT_CATEGORIES_ENDPOINT_PATH;
    const remainder = pathname.slice(base.length + 1);
    if (remainder.length > 0 && !remainder.includes("/")) {
      return ["PATCH"];
    }
  }
  if (pathname.startsWith(`${EDIT_OVERRIDES_ENDPOINT_PATH}/`)) {
    const remainder = pathname.slice(EDIT_OVERRIDES_ENDPOINT_PATH.length + 1);
    if (remainder.length > 0 && !remainder.includes("/")) {
      return ["DELETE"];
    }
  }
  if (pathname.startsWith(`${EDIT_WORK_BLOCKS_ENDPOINT_PATH}/`)) {
    const remainder = pathname.slice(EDIT_WORK_BLOCKS_ENDPOINT_PATH.length + 1);
    const segments = remainder.split("/");
    if (segments.length === 1 && (segments[0]?.length ?? 0) > 0) {
      return ["PATCH", "DELETE"];
    }
    if (
      segments.length === 2 &&
      (segments[0]?.length ?? 0) > 0 &&
      (segments[1] === "split" || segments[1] === "convert-to-entry")
    ) {
      return ["POST"];
    }
  }
  if (pathname === EDIT_PROPOSALS_ENDPOINT_PATH) {
    return ["GET", "HEAD"];
  }
  if (pathname.startsWith(`${EDIT_PROPOSALS_ENDPOINT_PATH}/`)) {
    const remainder = pathname.slice(EDIT_PROPOSALS_ENDPOINT_PATH.length + 1);
    const segments = remainder.split("/");
    if (
      segments.length === 2 &&
      (segments[0]?.length ?? 0) > 0 &&
      (segments[1] === "approve" || segments[1] === "reject")
    ) {
      return ["POST"];
    }
  }
  if (pathname === MCP_PROPOSALS_ENDPOINT_PATH) {
    return ["GET", "HEAD", "POST"];
  }
  if (pathname.startsWith(`${MCP_PROPOSALS_ENDPOINT_PATH}/`)) {
    const remainder = pathname.slice(MCP_PROPOSALS_ENDPOINT_PATH.length + 1);
    const segments = remainder.split("/");
    if (segments.length === 1 && (segments[0]?.length ?? 0) > 0) {
      return ["GET", "HEAD"];
    }
    if (segments.length === 2 && (segments[0]?.length ?? 0) > 0 && segments[1] === "cancel") {
      return ["POST"];
    }
  }
  return ["GET", "HEAD"];
}

const STATE_CHANGING_METHODS = new Set<string>(["POST", "PATCH", "DELETE", "PUT"]);

function isMcpPathname(pathname: string): boolean {
  return pathname === MCP_ENDPOINT_PREFIX || pathname.startsWith(`${MCP_ENDPOINT_PREFIX}/`);
}

function enforceApiPolicy(
  request: FastifyRequest,
  reply: FastifyReply,
  mcpTokens: McpTokenManager,
): FastifyReply | undefined {
  reply.header("Cache-Control", "no-store");

  const secFetchSite = request.headers["sec-fetch-site"];
  if (typeof secFetchSite === "string") {
    const normalizedSite = secFetchSite.toLowerCase();
    if (normalizedSite !== "same-origin" && normalizedSite !== "none") {
      return sendApiError(
        reply,
        403,
        "forbidden",
        "Cross-site and cross-port API requests are rejected.",
      );
    }
  }

  const originHeader = request.headers.origin;
  const hostHeader = request.headers.host;
  if (
    typeof originHeader === "string" &&
    (typeof hostHeader !== "string" || !isAllowedLoopbackOrigin(originHeader, hostHeader))
  ) {
    return sendApiError(reply, 403, "forbidden", "Cross-origin API requests are rejected.");
  }

  const pathname = decodeRequestPathname(request.url);
  const allowedMethods = getAllowedApiMethods(pathname);
  if (request.headers.authorization?.includes("dsp_auto_") && ![autopilotPaths.runs, autopilotPaths.status, autopilotPaths.pause, autopilotPaths.resume].some((p) => p === pathname)) {
    return sendApiError(reply, 403, "forbidden", "Trigger tokens cannot access this route.");
  }
  if (!allowedMethods.includes(request.method)) {
    reply.header("Allow", allowedMethods.join(", "));
    return sendApiError(
      reply,
      405,
      "method-not-allowed",
      `Method ${request.method} is not allowed on this API route.`,
    );
  }

  if (
    STATE_CHANGING_METHODS.has(request.method) &&
    !isMcpPathname(pathname) &&
    typeof originHeader !== "string"
  ) {
    return sendApiError(
      reply,
      403,
      "forbidden",
      "Mutation API requests require a same-origin loopback Origin header.",
    );
  }

  if (!isMcpPathname(pathname) && mcpTokens.isMcpTokenPresentation(request)) {
    return sendApiError(
      reply,
      403,
      "forbidden",
      "MCP tokens may only access scoped /api/v1/mcp/* routes.",
    );
  }

  return undefined;
}

function createRepositoryLifecycle(
  config: ServerConfig,
  injectedRepository: TimelineStorageRepository | undefined,
): {
  readonly openExistingIfPresent: () => Promise<void>;
  readonly getForRead: () => TimelineStorageRepository | null;
  readonly getForWrite: () => Promise<TimelineStorageRepository>;
  readonly close: () => Promise<void>;
} {
  let ownedRepo: TimelineStorageRepository | null = null;
  let initPromise: Promise<TimelineStorageRepository> | null = null;

  function ensureOwnedRepo(): Promise<TimelineStorageRepository> {
    if (ownedRepo !== null) {
      return Promise.resolve(ownedRepo);
    }
    initPromise ??= createSqliteTimelineRepository({
      dataDir: config.dataDir,
      now: config.now,
    })
      .then((repo) => {
        ownedRepo = repo;
        return repo;
      })
      .catch((error: unknown) => {
        initPromise = null;
        throw error;
      });
    return initPromise;
  }

  return {
    async openExistingIfPresent(): Promise<void> {
      if (injectedRepository !== undefined || ownedRepo !== null) {
        return;
      }
      const existing = await openExistingSqliteTimelineRepository({
        dataDir: config.dataDir,
        now: config.now,
      });
      if (existing !== null) {
        ownedRepo = existing;
      }
    },
    getForRead(): TimelineStorageRepository | null {
      return injectedRepository ?? ownedRepo;
    },
    async getForWrite(): Promise<TimelineStorageRepository> {
      if (injectedRepository !== undefined) {
        return injectedRepository;
      }
      return ensureOwnedRepo();
    },
    async close(): Promise<void> {
      if (initPromise !== null && ownedRepo === null) {
        try {
          await initPromise;
        } catch {
          // Ignore failed lazy initialization during shutdown
        }
      }
      if (ownedRepo !== null) {
        ownedRepo.close();
        ownedRepo = null;
      }
    },
  };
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
            "req.headers['x-daysplice-csrf']",
            "req.headers['x-daysplice-bootstrap']",
            "req.headers['x-daysplice-scopes']",
            "req.headers['x-mcp-scopes']",
            "res.headers['set-cookie']",
            "headers.authorization",
            "headers.cookie",
            "headers['x-daysplice-csrf']",
            "headers['x-daysplice-bootstrap']",
            "*.authorization",
            "*.activityWatchApiKey",
            "*.uiBootstrapSecret",
            "*.bootstrapSecret",
            "*.apiKey",
            "*.mcpTokens",
            "*.token",
            "*.tokenHash",
            "*.tokenSha256",
            "*.csrfToken",
            "*.sessionId",
            "*.uiSessionId",
            "*.title",
            "*.label",
            "*.conflicts",
            "*.url",
            "*.note",
            "*.notes",
            "*.secondNote",
            "*.proposedNote",
            "*.rationale",
            "*.rejectionReason",
            "proposal",
            "*.proposal",
            "*.proposals",
            "*.command",
            "*.preview",
            "rulesPreview",
            "*.rulesPreview",
            "proposedRules",
            "*.proposedRules",
            "examples",
            "*.examples",
            "*.explanation",
            "*.pattern",
            "*.patterns",
            "*.conditions",
            "*.rules",
            "*.matchedConditions",
            "*.assignmentExplanation",
            "*.windowEvents",
            "*.idleEvents",
            "*.webEvents",
            "*.spans",
            "*.sources",
            "*.entries",
            "*.hiddenSpans",
            "*.workBlock",
            "*.workBlocks",
            "*.blocks",
            "*.pinWorkBlock",
            "*.updateWorkBlock",
            "*.firstFingerprint",
            "*.secondFingerprint",
            "*.stderr",
            "*.stderrForClassification",
            "*.stdinText",
            "*.promptText",
            "*.packet",
            "*.outputText",
            "*.policy",
            "*.executablePath",
            "*.executablePaths",
            "*.resolvedExecutablePath",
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
    forceCloseConnections: "idle",
    routerOptions: {
      onBadUrl(_badPath, _req, res) {
        const body = JSON.stringify(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "invalid-request",
            message: "Malformed percent-encoding in request path.",
          }),
        );
        res.statusCode = 400;
        res.setHeader("Cache-Control", "no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(body);
      },
    },
  });

  // Gracefully drain in-flight keep-alive connections once app.close() starts (preClose)
  // so browser connection pools do not stall shutdown after the last response finishes,
  // while leaving app.inject() (which never triggers preClose) untouched.
  let isClosing = false;
  app.addHook("preClose", async () => {
    isClosing = true;
  });
  app.addHook("onSend", async (_request, reply, payload) => {
    if (isClosing) {
      reply.header("connection", "close");
    }
    return payload;
  });
  app.addHook("onResponse", async () => {
    if (isClosing) {
      queueMicrotask(() => {
        app.server.closeIdleConnections();
      });
    }
  });

  const activityWatchAdapter =
    options.activityWatchAdapter ??
    createActivityWatchAdapter({
      activityWatchUrl: config.activityWatchUrl,
      ...(config.activityWatchApiKey !== undefined
        ? { activityWatchApiKey: config.activityWatchApiKey }
        : {}),
      allowContainerGateway: config.containerMode,
      reportingTimeZone: config.reportingTimeZone,
      adapterConfig: config.activityWatch,
    });

  const bootstrapSecret = options.uiBootstrapSecret ?? config.uiBootstrapSecret;
  const uiSessions =
    options.uiSessionManager ??
    createUiSessionManager({
      now: config.now,
      ...(bootstrapSecret !== undefined ? { bootstrapSecret } : {}),
    });

  const mcpTokens =
    options.mcpTokenManager ??
    createMcpTokenManager({
      tokens: config.mcpTokens,
      now: config.now,
    });

  const settingsStore = options.settingsStore ?? createFileSettingsStore(config);
  const aiService = options.aiService ?? createAiService(config);

  app.addHook("preClose", async () => {
    aiService.shutdown();
  });
  const testIconUpstream = resolveLoopbackTestIconUpstreamUrl(
    process.env["DAYSPLICE_ICON_TEST_UPSTREAM_URL"],
  );
  const disableLocalAppIcons = process.env["DAYSPLICE_ICON_DISABLE_LOCAL_APPS"] === "1";
  const iconService =
    options.iconService ??
    createIconService({
      dataDir: config.dataDir,
      settingsStore,
      now: config.now,
      ...(testIconUpstream !== null
        ? {
            fetcher: createOnlineIconFetcher({
              allowInsecureLoopbackForTest: true,
              providerUrlBuilders: {
                duckduckgo: (domain) => `${testIconUpstream}/ddg/${encodeURIComponent(domain)}`,
                google: (domain) => `${testIconUpstream}/google/${encodeURIComponent(domain)}`,
              },
            }),
          }
        : {}),
      ...(disableLocalAppIcons ? { localAppExtractor: async () => null } : {}),
    });
  const getSettingsServiceSummary = () => {
    const bound = app.server.address();
    const resolvedPort =
      bound !== null && typeof bound === "object" && typeof bound.port === "number" && bound.port > 0
        ? bound.port
        : config.port;
    return {
      appVersion: config.appVersion,
      host: config.host,
      port: resolvedPort,
      reportingTimeZone: config.reportingTimeZone,
      activityWatchUrl: config.activityWatchUrl,
      hasActivityWatchApiKey: config.activityWatchApiKey !== undefined,
      mcpTokenCount: config.mcpTokens.length,
      mcpProposalTtlMs: config.mcpProposalTtlMs,
      serveClient: config.serveClient,
    };
  };

  const repoLifecycle = createRepositoryLifecycle(config, options.timelineRepository);
  await repoLifecycle.openExistingIfPresent();
  const push = createPushService({
    dataDir: config.dataDir, now: config.now, zone: config.reportingTimeZone,
    runs: () => repoLifecycle.getForRead()?.autopilotRuns(30) ?? [],
  });
  app.addHook("preClose", push.start());

  const rollupCache = createDailyRollupCache({
    maxEntries: config.rollup.cacheMaxEntries,
    ttlMs: config.rollup.cacheTtlMs,
  });

  app.addHook("onClose", async () => {
    aiService.shutdown();
    rollupCache.clear();
    await repoLifecycle.close();
  });

  // Global Cache-Control, nosniff, and loopback Host + Origin validation on every request
  app.addHook("onRequest", async (request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");

    const hostHeader = request.headers.host;
    if (typeof hostHeader !== "string") {
      return sendApiError(reply, 403, "forbidden", "Missing Host header.");
    }

    const hostname = extractHostnameFromHostHeader(hostHeader);
    if (hostname === null || !isLoopbackHost(hostname)) {
      return sendApiError(reply, 403, "forbidden", "Host header must target loopback.");
    }

    const originHeader = request.headers.origin;
    if (typeof originHeader === "string" && !isAllowedLoopbackOrigin(originHeader, hostHeader)) {
      return sendApiError(reply, 403, "forbidden", "Cross-origin requests are rejected.");
    }

    if (tryDecodeRequestPathname(request.url) === null) {
      return sendApiError(
        reply,
        400,
        "invalid-request",
        "Malformed percent-encoding in request path.",
      );
    }
  });

  app.setErrorHandler((error, request, reply) => {
    reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");

    if (error instanceof ActivityWatchAdapterError) {
      return sendApiError(reply, error.httpStatus, error.code, error.message);
    }

    const statusCode =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof (error as { statusCode: unknown }).statusCode === "number"
        ? (error as { statusCode: number }).statusCode
        : undefined;

    if (statusCode !== undefined && statusCode >= 400 && statusCode < 500) {
      return sendApiError(
        reply,
        statusCode,
        "invalid-request",
        "Malformed or unsupported request body.",
      );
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
      return enforceApiPolicy(request, reply, mcpTokens);
    });

    registerApiRoutes(apiApp, {
      webPush: push.command,
      appVersion: config.appVersion,
      reportingTimeZone: config.reportingTimeZone,
      maxRangeMs: config.activityWatch.maxRangeMs,
      rollup: config.rollup,
      rollupCache,
      mcpProposalTtlMs: config.mcpProposalTtlMs,
      now: config.now,
      activityWatchAdapter,
      uiSessions,
      mcpTokens,
      settingsStore,
      iconService,
      aiService,
      aiHiddenStrings: [config.activityWatchApiKey, bootstrapSecret].filter((value): value is string => !!value),
      getSettingsServiceSummary,
      getRepositoryForRead: repoLifecycle.getForRead,
      getRepositoryForWrite: repoLifecycle.getForWrite,
    });
  });

  const getInternalLoopbackServiceUrl = (): string => {
    const bound = app.server.address();
    const resolvedPort =
      bound !== null && typeof bound === "object" && typeof bound.port === "number" && bound.port > 0
        ? bound.port
        : config.port;
    const rawHost = resolveBoundLoopbackHost(bound, config.host);
    const formattedHost = rawHost.includes(":") && !rawHost.startsWith("[") ? `[${rawHost}]` : rawHost;
    return `http://${formattedHost}:${String(resolvedPort)}`;
  };

  if (options.mcpHttpHandler !== undefined) {
    const mcpHttpHandler = options.mcpHttpHandler;
    const verifiedMcpTokensByRequest = new WeakMap<FastifyRequest, string>();
    await app.register(async (mcpApp) => {
      mcpApp.addHook("onRequest", async (request, reply) => {
        const check = enforceMcpHttpPolicy(request, reply, mcpTokens);
        if (!check.ok) {
          return check.reply;
        }
        if (request.method !== "POST") {
          reply.header("Allow", "POST");
          return sendApiError(
            reply,
            405,
            "method-not-allowed",
            `Method ${request.method} is not allowed on ${MCP_HTTP_ENDPOINT_PATH}. Use POST for stateless Streamable HTTP MCP.`,
          );
        }
        verifiedMcpTokensByRequest.set(request, check.token);
      });

      mcpApp.route({
        method: ["GET", "POST", "DELETE", "PUT", "PATCH", "HEAD", "OPTIONS"],
        url: MCP_HTTP_ENDPOINT_PATH,
        bodyLimit: MCP_MAX_RESPONSE_BYTES,
        handler: async (request, reply) => {
          const verifiedToken = verifiedMcpTokensByRequest.get(request);
          if (verifiedToken === undefined) {
            reply.header("WWW-Authenticate", "Bearer");
            return sendApiError(
              reply,
              401,
              "unauthorized",
              "A valid scoped local MCP Bearer token is required.",
            );
          }

          const abortController = new AbortController();
          const onClose = (): void => {
            if (!reply.raw.writableEnded) {
              abortController.abort();
            }
          };
          reply.raw.once("close", onClose);

          try {
            const loopbackOrigin = getInternalLoopbackServiceUrl();
            const webRequest = buildWebMcpRequest(request, loopbackOrigin);
            const webResponse = await mcpHttpHandler({
              request: webRequest,
              token: verifiedToken,
              serviceUrl: loopbackOrigin,
              parsedBody: request.body,
              signal: abortController.signal,
            });

            if (abortController.signal.aborted || reply.raw.destroyed) {
              return;
            }

            reply.code(webResponse.status);
            reply.header("Cache-Control", "no-store");
            reply.header("X-Content-Type-Options", "nosniff");
            const contentType = webResponse.headers.get("content-type");
            if (contentType !== null) {
              reply.header("Content-Type", contentType);
            }
            const allowHeader = webResponse.headers.get("allow");
            if (allowHeader !== null) {
              reply.header("Allow", allowHeader);
            }

            if (webResponse.body === null) {
              return reply.send();
            }
            const payloadBytes = Buffer.from(await webResponse.arrayBuffer());
            if (payloadBytes.byteLength > MCP_MAX_RESPONSE_BYTES) {
              return sendApiError(
                reply,
                413,
                "response-too-large",
                `Daysplice MCP HTTP response exceeded the ${String(MCP_MAX_RESPONSE_BYTES)}-byte safety limit. Narrow the time range or lower limit.`,
              );
            }
            return reply.send(payloadBytes);
          } finally {
            reply.raw.off("close", onClose);
          }
        },
      });
    });
  }

  const embeddedClient = config.serveClient
    ? (options.embeddedClient ?? loadSeaEmbeddedClient())
    : null;

  if (config.serveClient) {
    if (embeddedClient === null) {
      const indexHtmlPath = path.join(config.clientDistDir, "index.html");
      if (!fs.existsSync(indexHtmlPath)) {
        throw new Error(
          `Built client assets not found at "${indexHtmlPath}". Run "npm run build" first (or set DAYSPLICE_SERVE_CLIENT=false for API-only mode).`,
        );
      }
    }

    // Issue an HttpOnly SameSite=Strict UI session cookie on top-level HTML shell navigation
    app.addHook("onSend", async (request, reply, payload) => {
      const pathname = decodeRequestPathname(request.url);
      const accept = request.headers.accept ?? "";
      const secFetchSite = request.headers["sec-fetch-site"];
      const secFetchMode = request.headers["sec-fetch-mode"];
      const secFetchDest = request.headers["sec-fetch-dest"];
      const isAllowedSite =
        typeof secFetchSite === "string" &&
        (secFetchSite.toLowerCase() === "same-origin" || secFetchSite.toLowerCase() === "none");
      const isAllowedMode =
        typeof secFetchMode === "string" && secFetchMode.toLowerCase() === "navigate";
      const isAllowedDest =
        typeof secFetchDest === "string" && secFetchDest.toLowerCase() === "document";

      if (
        request.method === "GET" &&
        reply.statusCode === 200 &&
        !isApiPathname(pathname) &&
        !isMcpHttpPathname(pathname) &&
        !isAssetOrFilePathname(pathname) &&
        accept.includes("text/html") &&
        isAllowedSite &&
        isAllowedMode &&
        isAllowedDest &&
        request.headers.authorization === undefined &&
        uiSessions.getSessionFromRequest(request) === null
      ) {
        const issued = uiSessions.issueSession();
        reply.header("Set-Cookie", issued.setCookieHeader);
      }
      return payload;
    });

    if (embeddedClient === null) {
      await app.register(fastifyStatic, {
        root: config.clientDistDir,
        prefix: "/",
        cacheControl: false,
      });
    }
  }

  app.setNotFoundHandler(async (request, reply) => {
    const pathname = decodeRequestPathname(request.url);

    if (isApiPathname(pathname)) {
      const rejected = enforceApiPolicy(request, reply, mcpTokens);
      if (rejected !== undefined) {
        return rejected;
      }
      if (isMcpPathname(pathname)) {
        const auth = mcpTokens.verifyRequest(request);
        if (!auth.ok) {
          return sendApiError(reply, auth.status, auth.code, auth.message);
        }
      }
      return sendApiError(reply, 404, "not-found", "API route not found.");
    }

    if (isMcpHttpPathname(pathname)) {
      reply.header("Cache-Control", "no-store");
      reply.header("X-Content-Type-Options", "nosniff");
      if (options.mcpHttpHandler === undefined) {
        return sendApiError(reply, 404, "not-found", "MCP HTTP route is not enabled on this server.");
      }
      const check = enforceMcpHttpPolicy(request, reply, mcpTokens);
      if (!check.ok) {
        return check.reply;
      }
      if (pathname === MCP_HTTP_ENDPOINT_PATH && request.method !== "POST") {
        reply.header("Allow", "POST");
        return sendApiError(
          reply,
          405,
          "method-not-allowed",
          `Method ${request.method} is not allowed on ${MCP_HTTP_ENDPOINT_PATH}. Use POST for stateless Streamable HTTP MCP.`,
        );
      }
      return sendApiError(reply, 404, "not-found", "MCP route not found.");
    }

    if (config.serveClient && embeddedClient !== null) {
      const rawDecoded = tryDecodeRawRequestPathname(request.url);
      if (rawDecoded === null || normalizeSafeEmbeddedWebPath(rawDecoded) === null) {
        return reply.code(404).send({ error: "Not found." });
      }

      const matchedAsset = embeddedClient.getAsset(rawDecoded);
      if (matchedAsset !== null) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return reply
            .code(405)
            .header("Allow", "GET, HEAD")
            .send({ error: "Method not allowed." });
        }
        return sendEmbeddedAsset(request, reply, matchedAsset);
      }

      const acceptHeader = request.headers.accept ?? "";
      const isHtmlNavigation =
        (request.method === "GET" || request.method === "HEAD") &&
        acceptHeader.includes("text/html") &&
        !isAssetOrFilePathname(rawDecoded);
      if (isHtmlNavigation) {
        return sendEmbeddedAsset(request, reply, embeddedClient.getIndexHtml());
      }

      return reply.code(404).send({ error: "Not found." });
    }

    const acceptHeader = request.headers.accept ?? "";
    const isHtmlNavigation =
      (request.method === "GET" || request.method === "HEAD") &&
      acceptHeader.includes("text/html") &&
      !isAssetOrFilePathname(pathname);

    if (config.serveClient && isHtmlNavigation) {
      return reply.sendFile("index.html");
    }

    return reply.code(404).send({ error: "Not found." });
  });

  return app;
}
