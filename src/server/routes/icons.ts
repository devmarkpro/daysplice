import { Buffer } from "node:buffer";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  CONTRACT_VERSION,
  ICON_APP_ENDPOINT_PREFIX,
  ICON_CACHE_ENDPOINT_PATH,
  ICON_CACHE_REFRESH_ENDPOINT_PATH,
  ICON_SITE_ENDPOINT_PREFIX,
  iconCacheRefreshRequestV1Schema,
  parseApiErrorResponseV1,
  type IconCacheClearResponseV1,
  type IconCacheRefreshResponseV1,
  type IconCacheStatusResponseV1,
} from "../../contracts/index.ts";
import { normalizeAppIconKey, normalizePublicIconHost } from "../../domain/index.ts";
import type { UiSessionManager } from "../auth/index.ts";
import { ConfigFileSafetyError } from "../configStore.ts";
import type { IconService, ResolvedIconResult } from "../icons/index.ts";

export interface IconRouteOptions {
  readonly uiSessions: UiSessionManager;
  readonly iconService: IconService;
}

const ICON_SANDBOX_CSP = "default-src 'none'; sandbox";

function sendResolvedIcon(
  request: FastifyRequest,
  reply: FastifyReply,
  resolved: ResolvedIconResult,
): FastifyReply {
  reply
    .header("Cache-Control", "no-store")
    .header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", ICON_SANDBOX_CSP);

  // A miss still fires the image's error event for the glyph fallback, but unlike 404 the browser
  // doesn't log it as a failed resource on every page load.
  if (resolved.status !== "hit") {
    return reply.code(204).send();
  }

  const buffer = Buffer.from(resolved.bytes);
  reply
    .code(200)
    .header("Content-Type", resolved.mimeType)
    .header("Content-Length", String(buffer.byteLength));
  return request.method === "HEAD" ? reply.send() : reply.send(buffer);
}

function formatCacheIoError(error: unknown, fallback: string): string {
  const isSafetyError =
    error instanceof ConfigFileSafetyError ||
    (error instanceof Error &&
      /symbolic link|overly broad permissions|chmod 600|owned by the current user|regular file/i.test(
        error.message,
      ));
  return isSafetyError
    ? "Icon cache directory failed local safety checks (permissions or symlink)."
    : fallback;
}

export function registerIconRoutes(
  app: FastifyInstance,
  options: IconRouteOptions,
): void {
  app.get<{ Params: { readonly domain: string } }>(
    `${ICON_SITE_ENDPOINT_PREFIX}/:domain`,
    async (request, reply): Promise<FastifyReply> => {
      if (request.headers.authorization !== undefined) {
        return reply.code(403).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "forbidden",
            message: "Bearer and MCP tokens cannot access UI icon endpoints.",
          }),
        );
      }

      const resolved = await options.iconService.resolveSiteIcon(request.params.domain);
      return sendResolvedIcon(request, reply, resolved);
    },
  );

  app.get<{ Params: { readonly appKey: string } }>(
    `${ICON_APP_ENDPOINT_PREFIX}/:appKey`,
    async (request, reply): Promise<FastifyReply> => {
      if (request.headers.authorization !== undefined) {
        return reply.code(403).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "forbidden",
            message: "Bearer and MCP tokens cannot access UI icon endpoints.",
          }),
        );
      }

      const resolved = await options.iconService.resolveAppIcon(request.params.appKey);
      return sendResolvedIcon(request, reply, resolved);
    },
  );

  // Cache metadata reveals local filesystem path and stats; require UI session and block MCP/Bearer tokens.
  app.get(
    ICON_CACHE_ENDPOINT_PATH,
    async (request, reply): Promise<IconCacheStatusResponseV1 | FastifyReply> => {
      if (request.headers.authorization !== undefined) {
        return reply.code(403).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "forbidden",
            message: "Bearer and MCP tokens cannot access icon cache status.",
          }),
        );
      }

      const session = options.uiSessions.getSessionFromRequest(request);
      if (session === null) {
        return reply.code(401).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "unauthorized",
            message: "An authenticated UI session is required to read icon cache status.",
          }),
        );
      }

      return options.iconService.getStatus();
    },
  );

  // Encapsulate POST /cache/refresh and DELETE /cache with preParsing UI-session + CSRF + MCP auth.
  void app.register(async (mutationApp) => {
    mutationApp.addHook("preParsing", async (request, reply, payload) => {
      const auth = options.uiSessions.verifyMutationRequest(request);
      if (!auth.ok) {
        return reply.code(auth.status).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: auth.code,
            message: auth.message,
          }),
        );
      }
      return payload;
    });

    mutationApp.post(
      ICON_CACHE_REFRESH_ENDPOINT_PATH,
      async (request, reply): Promise<IconCacheRefreshResponseV1 | FastifyReply> => {
        const parsed = iconCacheRefreshRequestV1Schema.safeParse(request.body ?? {});
        if (!parsed.success) {
          return reply.code(400).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "invalid-request",
              message:
                'Invalid icon cache refresh request. Use { scope: "all" }, { scope: "site", domain }, or { scope: "app", app }.',
            }),
          );
        }

        if (
          parsed.data.scope === "site" &&
          (parsed.data.domain === undefined || normalizePublicIconHost(parsed.data.domain) === null)
        ) {
          return reply.code(400).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "invalid-request",
              message:
                "Only public website domains are eligible for icon refresh (URLs, localhost, private/internal domains, and IP addresses are blocked).",
            }),
          );
        }

        if (
          parsed.data.scope === "app" &&
          (parsed.data.app === undefined || normalizeAppIconKey(parsed.data.app) === null)
        ) {
          return reply.code(400).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "invalid-request",
              message: "Invalid application name for icon refresh.",
            }),
          );
        }

        try {
          return await options.iconService.refresh(parsed.data);
        } catch (error: unknown) {
          return reply.code(500).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "internal-error",
              message: formatCacheIoError(error, "Unable to refresh local icon cache."),
            }),
          );
        }
      },
    );

    mutationApp.delete(
      ICON_CACHE_ENDPOINT_PATH,
      async (_request, reply): Promise<IconCacheClearResponseV1 | FastifyReply> => {
        try {
          return await options.iconService.clear();
        } catch (error: unknown) {
          return reply.code(500).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "internal-error",
              message: formatCacheIoError(error, "Unable to clear local icon cache."),
            }),
          );
        }
      },
    );
  });
}
