import { Buffer } from "node:buffer";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { ApiErrorCodeV1 } from "../../contracts/index.ts";

export const UI_SESSION_COOKIE_NAME = "daysplice_ui_session" as const;
export const UI_CSRF_HEADER_NAME = "x-daysplice-csrf" as const;
export const UI_BOOTSTRAP_HEADER_NAME = "x-daysplice-bootstrap" as const;

const DEFAULT_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_ACTIVE_SESSIONS = 64;

export interface UiSessionRecord {
  readonly sessionId: string;
  readonly csrfToken: string;
  readonly kind: "ui";
  readonly createdAtMs: number;
  readonly expiresAtMs: number;
}

export interface IssuedUiSession {
  readonly session: UiSessionRecord;
  readonly setCookieHeader: string;
  readonly expiresAt: string;
}

export type MutationAuthResult =
  | { readonly ok: true; readonly session: UiSessionRecord }
  | {
      readonly ok: false;
      readonly status: 401 | 403;
      readonly code: ApiErrorCodeV1;
      readonly message: string;
    };

export interface UiSessionManagerOptions {
  readonly now?: () => Date;
  readonly ttlMs?: number;
  readonly bootstrapSecret?: string;
}

export interface UiSessionManager {
  issueSession(): IssuedUiSession;
  getSessionFromRequest(request: FastifyRequest): UiSessionRecord | null;
  verifyBootstrapHeader(request: FastifyRequest): boolean;
  verifyMutationRequest(request: FastifyRequest): MutationAuthResult;
  revokeAll(): void;
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, "utf8");
  const rightBuf = Buffer.from(right, "utf8");
  if (leftBuf.length !== rightBuf.length) {
    return false;
  }
  return timingSafeEqual(leftBuf, rightBuf);
}

export function extractSessionIdFromCookieHeader(cookieHeader: string | undefined): string | null {
  if (cookieHeader === undefined || cookieHeader.trim().length === 0) {
    return null;
  }

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const name = pair.slice(0, eqIndex).trim();
    if (name === UI_SESSION_COOKIE_NAME) {
      const value = pair.slice(eqIndex + 1).trim();
      return value.length > 0 ? value : null;
    }
  }

  return null;
}

function buildSetCookieHeader(sessionId: string, ttlSeconds: number): string {
  return `${UI_SESSION_COOKIE_NAME}=${sessionId}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${String(ttlSeconds)}`;
}

export function createUiSessionManager(
  options: UiSessionManagerOptions = {},
): UiSessionManager {
  const now = options.now ?? (() => new Date());
  const ttlMs = options.ttlMs ?? DEFAULT_SESSION_TTL_MS;
  const bootstrapSecret = options.bootstrapSecret ?? randomBytes(32).toString("base64url");
  const sessions = new Map<string, UiSessionRecord>();

  function pruneExpired(nowMs: number): void {
    for (const [id, session] of sessions.entries()) {
      if (session.expiresAtMs <= nowMs) {
        sessions.delete(id);
      }
    }
  }

  function getActiveSession(cookieHeader: string | undefined): UiSessionRecord | null {
    const sessionId = extractSessionIdFromCookieHeader(cookieHeader);
    if (sessionId === null) {
      return null;
    }
    const session = sessions.get(sessionId);
    if (session === undefined) {
      return null;
    }
    if (session.expiresAtMs <= now().getTime()) {
      sessions.delete(sessionId);
      return null;
    }
    return session;
  }

  return {
    issueSession(): IssuedUiSession {
      const nowMs = now().getTime();
      pruneExpired(nowMs);

      while (sessions.size >= MAX_ACTIVE_SESSIONS) {
        const oldestKey = sessions.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        sessions.delete(oldestKey);
      }

      const sessionId = randomBytes(32).toString("base64url");
      const csrfToken = randomBytes(32).toString("base64url");
      const expiresAtMs = nowMs + ttlMs;
      const session: UiSessionRecord = {
        sessionId,
        csrfToken,
        kind: "ui",
        createdAtMs: nowMs,
        expiresAtMs,
      };
      sessions.set(sessionId, session);

      return {
        session,
        setCookieHeader: buildSetCookieHeader(sessionId, Math.max(1, Math.floor(ttlMs / 1000))),
        expiresAt: new Date(expiresAtMs).toISOString(),
      };
    },

    getSessionFromRequest(request: FastifyRequest): UiSessionRecord | null {
      const cookieHeader =
        typeof request.headers.cookie === "string" ? request.headers.cookie : undefined;
      return getActiveSession(cookieHeader);
    },

    verifyBootstrapHeader(request: FastifyRequest): boolean {
      if (request.headers.authorization !== undefined) {
        return false;
      }
      const raw = request.headers[UI_BOOTSTRAP_HEADER_NAME];
      const headerValue = typeof raw === "string" ? raw.trim() : "";
      if (headerValue.length === 0) {
        return false;
      }
      return constantTimeStringEqual(headerValue, bootstrapSecret);
    },

    verifyMutationRequest(request: FastifyRequest): MutationAuthResult {
      // Reject any bearer / MCP Authorization token on browser mutation routes even with valid Origin
      if (request.headers.authorization !== undefined) {
        return {
          ok: false,
          status: 403,
          code: "forbidden",
          message: "Bearer and MCP tokens are not permitted on UI mutation routes.",
        };
      }

      const cookieHeader =
        typeof request.headers.cookie === "string" ? request.headers.cookie : undefined;
      const session = getActiveSession(cookieHeader);
      if (session === null) {
        return {
          ok: false,
          status: 401,
          code: "unauthorized",
          message: "An authenticated UI session is required for timeline edits.",
        };
      }

      const rawCsrf = request.headers[UI_CSRF_HEADER_NAME];
      const csrfHeader = typeof rawCsrf === "string" ? rawCsrf.trim() : "";
      if (csrfHeader.length === 0 || !constantTimeStringEqual(csrfHeader, session.csrfToken)) {
        return {
          ok: false,
          status: 401,
          code: "unauthorized",
          message: "Missing or invalid UI session CSRF token.",
        };
      }

      return { ok: true, session };
    },

    revokeAll(): void {
      sessions.clear();
    },
  };
}
