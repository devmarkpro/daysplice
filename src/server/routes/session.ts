import type { FastifyInstance, FastifyReply } from "fastify";
import {
  CONTRACT_VERSION,
  parseApiErrorResponseV1,
  parseUiSessionResponseV1,
  SESSION_ENDPOINT_PATH,
  type UiSessionResponseV1,
} from "../../contracts/index.ts";
import type { UiSessionManager, UiSessionRecord } from "../auth/index.ts";

export interface SessionRouteOptions {
  readonly uiSessions: UiSessionManager;
}

function buildSessionPayload(session: UiSessionRecord): UiSessionResponseV1 {
  return parseUiSessionResponseV1({
    contractVersion: CONTRACT_VERSION,
    authenticated: true,
    csrfToken: session.csrfToken,
    expiresAt: new Date(session.expiresAtMs).toISOString(),
  });
}

export function registerSessionRoutes(
  app: FastifyInstance,
  options: SessionRouteOptions,
): void {
  app.get(
    SESSION_ENDPOINT_PATH,
    async (request, reply): Promise<UiSessionResponseV1 | FastifyReply> => {
      if (request.headers.authorization !== undefined) {
        return reply.code(403).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "forbidden",
            message: "Bearer and MCP tokens cannot access UI sessions.",
          }),
        );
      }

      const existing = options.uiSessions.getSessionFromRequest(request);
      if (existing === null) {
        return reply.code(401).send(
          parseApiErrorResponseV1({
            contractVersion: CONTRACT_VERSION,
            code: "unauthorized",
            message: "No active UI session found.",
          }),
        );
      }

      return buildSessionPayload(existing);
    },
  );

  app.post(
    SESSION_ENDPOINT_PATH,
    {
      preParsing: async (request, reply, payload) => {
        if (request.headers.authorization !== undefined) {
          return reply.code(403).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "forbidden",
              message: "Bearer and MCP tokens cannot establish a UI session.",
            }),
          );
        }

        if (
          options.uiSessions.getSessionFromRequest(request) === null &&
          !options.uiSessions.verifyBootstrapHeader(request)
        ) {
          return reply.code(401).send(
            parseApiErrorResponseV1({
              contractVersion: CONTRACT_VERSION,
              code: "unauthorized",
              message: "A valid UI session cookie or bootstrap credential is required.",
            }),
          );
        }

        return payload;
      },
    },
    async (request, reply): Promise<UiSessionResponseV1 | FastifyReply> => {
      const existing = options.uiSessions.getSessionFromRequest(request);
      if (existing !== null) {
        return buildSessionPayload(existing);
      }

      const issued = options.uiSessions.issueSession();
      reply.header("Set-Cookie", issued.setCookieHeader);
      return buildSessionPayload(issued.session);
    },
  );
}
