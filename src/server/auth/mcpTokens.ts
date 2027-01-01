import { Buffer } from "node:buffer";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  DEFAULT_MCP_READ_SCOPES,
  MCP_MIN_TOKEN_LENGTH,
  MCP_TOKEN_PREFIX,
  mcpScopeV1Schema,
  type ApiErrorCodeV1,
  type McpScopeV1,
} from "../../contracts/index.ts";
import type { McpRedactionPolicy } from "../../domain/index.ts";

const MAX_CONFIGURED_MCP_TOKENS = 32;
const MAX_BEARER_TOKEN_LENGTH = 512;
const SAFE_TOKEN_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

const FORBIDDEN_SCOPE_OVERRIDE_HEADERS: readonly string[] = [
  "x-daysplice-scopes",
  "x-mcp-scopes",
  "x-daysplice-include-sensitive",
  "x-daysplice-redact",
];

function isValidPrintableAsciiSecret(value: string): boolean {
  if (value.length < MCP_MIN_TOKEN_LENGTH || value.length > MAX_BEARER_TOKEN_LENGTH) {
    return false;
  }
  for (let idx = 0; idx < value.length; idx += 1) {
    const code = value.charCodeAt(idx);
    if (code <= 0x20 || code >= 0x7f) {
      return false;
    }
  }
  return true;
}

export const mcpTokenConfigEntrySchema = z
  .strictObject({
    id: z.string().regex(SAFE_TOKEN_ID_RE, "Token id must match /^[a-zA-Z0-9_-]{1,64}$/."),
    label: z.string().trim().min(1).max(120),
    token: z
      .string()
      .min(MCP_MIN_TOKEN_LENGTH)
      .max(MAX_BEARER_TOKEN_LENGTH)
      .refine(
        isValidPrintableAsciiSecret,
        "Token secret must contain printable ASCII characters only (no whitespace, control, or non-ASCII characters).",
      )
      .optional(),
    tokenSha256: z
      .string()
      .regex(SHA256_HEX_RE, "tokenSha256 must be a 64-character hexadecimal SHA-256 digest.")
      .optional(),
    scopes: z.array(mcpScopeV1Schema),
    expiresAt: z.iso.datetime({ offset: true }).optional(),
    revoked: z.boolean().optional(),
  })
  .superRefine((entry, ctx) => {
    const hasPlain = entry.token !== undefined;
    const hasHash = entry.tokenSha256 !== undefined;
    if (hasPlain === hasHash) {
      ctx.addIssue({
        code: "custom",
        path: ["tokenSha256"],
        message: 'Provide exactly one of "token" or "tokenSha256" for each MCP token.',
      });
    }
  });

export interface McpTokenConfigInput {
  readonly id: string;
  readonly label: string;
  readonly token?: string | undefined;
  readonly tokenSha256?: string | undefined;
  readonly scopes: readonly McpScopeV1[];
  readonly expiresAt?: string | undefined;
  readonly revoked?: boolean | undefined;
}

export interface NormalizedMcpTokenRecord {
  readonly id: string;
  readonly label: string;
  readonly tokenSha256: string;
  readonly scopes: readonly McpScopeV1[];
  readonly expiresAtMs: number | null;
  readonly revoked: boolean;
}

export type McpTokenConfigOrNormalized = McpTokenConfigInput | NormalizedMcpTokenRecord;

export interface VerifiedMcpPrincipal {
  readonly id: string;
  readonly label: string;
  readonly scopes: readonly McpScopeV1[];
  readonly scopeSet: ReadonlySet<McpScopeV1>;
  readonly redactionPolicy: McpRedactionPolicy;
}

export type McpAuthResult =
  | { readonly ok: true; readonly principal: VerifiedMcpPrincipal }
  | {
      readonly ok: false;
      readonly status: 401 | 403;
      readonly code: ApiErrorCodeV1;
      readonly message: string;
    };

export interface McpTokenManager {
  verifyRequest(request: FastifyRequest, requiredScope?: McpScopeV1): McpAuthResult;
  isMcpTokenPresentation(request: FastifyRequest): boolean;
  isTokenActive(tokenId: string): boolean;
  getTokenCount(): number;
}

export interface McpTokenManagerOptions {
  readonly tokens?: readonly NormalizedMcpTokenRecord[];
  readonly now?: () => Date;
}

export function computeMcpTokenSha256Hex(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

function computeMcpTokenSha256Buffer(rawToken: string): Buffer {
  return createHash("sha256").update(rawToken, "utf8").digest();
}

export function generateLocalMcpToken(): {
  readonly token: string;
  readonly tokenSha256: string;
} {
  const token = `${MCP_TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
  return {
    token,
    tokenSha256: computeMcpTokenSha256Hex(token),
  };
}

export function parseMcpScopesEnv(rawScopes: string | undefined): readonly McpScopeV1[] {
  if (rawScopes === undefined || rawScopes.trim() === "") {
    return [...DEFAULT_MCP_READ_SCOPES];
  }

  const rawParts = rawScopes
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (rawParts.length === 0) {
    return [...DEFAULT_MCP_READ_SCOPES];
  }

  const unique: McpScopeV1[] = [];
  const seen = new Set<string>();
  for (const part of rawParts) {
    const parsed = mcpScopeV1Schema.safeParse(part);
    if (!parsed.success) {
      throw new Error(
        `Invalid MCP scope "${part}" in DAYSPLICE_MCP_SCOPES. Allowed scopes: ${mcpScopeV1Schema.options.join(", ")}.`,
      );
    }
    if (!seen.has(parsed.data)) {
      seen.add(parsed.data);
      unique.push(parsed.data);
    }
  }
  return unique;
}

function isNormalizedMcpTokenRecord(
  entry: McpTokenConfigOrNormalized,
): entry is NormalizedMcpTokenRecord {
  return "expiresAtMs" in entry;
}

export function normalizeMcpTokenConfigs(
  entries: readonly McpTokenConfigOrNormalized[],
): readonly NormalizedMcpTokenRecord[] {
  if (entries.length > MAX_CONFIGURED_MCP_TOKENS) {
    throw new Error(
      `At most ${String(MAX_CONFIGURED_MCP_TOKENS)} local MCP tokens may be configured.`,
    );
  }

  const seenIds = new Set<string>();
  const seenDigests = new Set<string>();
  const normalized: NormalizedMcpTokenRecord[] = [];

  for (const entry of entries) {
    const candidate: McpTokenConfigInput = isNormalizedMcpTokenRecord(entry)
      ? {
          id: entry.id,
          label: entry.label,
          tokenSha256: entry.tokenSha256,
          scopes: entry.scopes,
          ...(entry.expiresAtMs !== null
            ? { expiresAt: new Date(entry.expiresAtMs).toISOString() }
            : {}),
          revoked: entry.revoked,
        }
      : entry;

    const parsed = mcpTokenConfigEntrySchema.safeParse(candidate);
    if (!parsed.success) {
      throw new Error(
        `Invalid MCP token configuration: ${parsed.error.issues[0]?.message ?? "invalid entry"}`,
      );
    }
    const data = parsed.data;
    if (seenIds.has(data.id)) {
      throw new Error(`Duplicate MCP token id "${data.id}" in local configuration.`);
    }
    seenIds.add(data.id);

    const tokenSha256 =
      data.tokenSha256 !== undefined
        ? data.tokenSha256.toLowerCase()
        : computeMcpTokenSha256Hex(data.token ?? "");
    if (seenDigests.has(tokenSha256)) {
      throw new Error(
        `Duplicate MCP token secret digest detected for token id "${data.id}". Each credential must map to a single token record.`,
      );
    }
    seenDigests.add(tokenSha256);

    const dedupedScopes = [...new Set(data.scopes)].sort((a, b) => a.localeCompare(b));
    const expiresAtMs = data.expiresAt !== undefined ? Date.parse(data.expiresAt) : null;
    if (expiresAtMs !== null && !Number.isFinite(expiresAtMs)) {
      throw new Error(`Invalid expiresAt timestamp for MCP token "${data.id}".`);
    }

    normalized.push({
      id: data.id,
      label: data.label,
      tokenSha256,
      scopes: dedupedScopes,
      expiresAtMs,
      revoked: data.revoked === true,
    });
  }

  return normalized;
}

export function extractBearerToken(rawHeader: string | readonly string[] | undefined): string | null {
  if (typeof rawHeader !== "string") {
    return null;
  }
  const spaceIdx = rawHeader.indexOf(" ");
  if (spaceIdx <= 0) {
    return null;
  }
  const scheme = rawHeader.slice(0, spaceIdx);
  if (scheme.toLowerCase() !== "bearer") {
    return null;
  }
  const token = rawHeader.slice(spaceIdx + 1);
  return isValidPrintableAsciiSecret(token) ? token : null;
}

function collectAuthorizationTokenCandidates(
  rawHeader: string | readonly string[] | undefined,
): readonly string[] {
  if (rawHeader === undefined) {
    return [];
  }
  const headerValues = typeof rawHeader === "string" ? [rawHeader] : rawHeader;
  const candidates: string[] = [];
  for (const headerValue of headerValues) {
    for (const part of headerValue.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length === 0) {
        continue;
      }
      const lower = trimmed.toLowerCase();
      const tokenPart =
        lower.startsWith("bearer") && trimmed.length > 6 && /\s/.test(trimmed[6] ?? "")
          ? trimmed.slice(6).trim()
          : trimmed;
      if (tokenPart.length > 0) {
        candidates.push(tokenPart);
      }
    }
  }
  return candidates;
}

function buildRedactionPolicy(scopeSet: ReadonlySet<McpScopeV1>): McpRedactionPolicy {
  return {
    allowTitles: scopeSet.has("read:titles"),
    allowUrls: scopeSet.has("read:urls"),
    allowNotes: scopeSet.has("read:notes"),
    allowRulePatterns: scopeSet.has("read:rule-patterns"),
  };
}

interface CompiledTokenRecord {
  readonly record: NormalizedMcpTokenRecord;
  readonly digestBuf: Buffer;
  readonly scopeSet: ReadonlySet<McpScopeV1>;
  readonly redactionPolicy: McpRedactionPolicy;
}

export function createMcpTokenManager(options: McpTokenManagerOptions = {}): McpTokenManager {
  const now = options.now ?? (() => new Date());
  const compiled: readonly CompiledTokenRecord[] = (options.tokens ?? []).map((record) => {
    const scopeSet = new Set<McpScopeV1>(record.scopes);
    return {
      record,
      digestBuf: Buffer.from(record.tokenSha256, "hex"),
      scopeSet,
      redactionPolicy: buildRedactionPolicy(scopeSet),
    };
  });

  function findMatchingTokenConstantTime(rawToken: string): CompiledTokenRecord | null {
    const candidateBuf = computeMcpTokenSha256Buffer(rawToken);
    let matched: CompiledTokenRecord | null = null;
    // Scan every configured token without early exit to avoid position timing leaks
    for (const entry of compiled) {
      if (
        entry.digestBuf.length === candidateBuf.length &&
        timingSafeEqual(entry.digestBuf, candidateBuf)
      ) {
        matched = entry;
      }
    }
    return matched;
  }

  return {
    verifyRequest(request: FastifyRequest, requiredScope?: McpScopeV1): McpAuthResult {
      for (const headerName of FORBIDDEN_SCOPE_OVERRIDE_HEADERS) {
        if (request.headers[headerName] !== undefined) {
          return {
            ok: false,
            status: 403,
            code: "forbidden",
            message: "Scope overrides in request headers are forbidden.",
          };
        }
      }

      if (compiled.length === 0) {
        return {
          ok: false,
          status: 401,
          code: "unauthorized",
          message: "No local MCP tokens are configured on this Daysplice service.",
        };
      }

      const rawToken = extractBearerToken(request.headers.authorization);
      if (rawToken === null) {
        return {
          ok: false,
          status: 401,
          code: "unauthorized",
          message: "A valid scoped local MCP Bearer token is required.",
        };
      }

      const matched = findMatchingTokenConstantTime(rawToken);
      if (matched === null) {
        return {
          ok: false,
          status: 401,
          code: "unauthorized",
          message: "Invalid local MCP token.",
        };
      }

      if (matched.record.revoked) {
        return {
          ok: false,
          status: 401,
          code: "unauthorized",
          message: "Local MCP token has been revoked.",
        };
      }

      if (
        matched.record.expiresAtMs !== null &&
        matched.record.expiresAtMs <= now().getTime()
      ) {
        return {
          ok: false,
          status: 401,
          code: "unauthorized",
          message: "Local MCP token has expired.",
        };
      }

      if (requiredScope !== undefined && !matched.scopeSet.has(requiredScope)) {
        return {
          ok: false,
          status: 403,
          code: requiredScope === "read:ai" ? "insufficient-scope" : "forbidden",
          message: `Local MCP token lacks required scope "${requiredScope}".`,
        };
      }

      return {
        ok: true,
        principal: {
          id: matched.record.id,
          label: matched.record.label,
          scopes: matched.record.scopes,
          scopeSet: matched.scopeSet,
          redactionPolicy: matched.redactionPolicy,
        },
      };
    },

    isMcpTokenPresentation(request: FastifyRequest): boolean {
      const rawAuth = request.headers.authorization;
      if (rawAuth === undefined) {
        return false;
      }
      const rawValues = typeof rawAuth === "string" ? [rawAuth] : rawAuth;
      if (rawValues.some((value) => value.includes(MCP_TOKEN_PREFIX))) {
        return true;
      }
      for (const candidate of collectAuthorizationTokenCandidates(rawAuth)) {
        if (candidate.startsWith(MCP_TOKEN_PREFIX)) {
          return true;
        }
        if (
          isValidPrintableAsciiSecret(candidate) &&
          findMatchingTokenConstantTime(candidate) !== null
        ) {
          return true;
        }
      }
      return false;
    },

    isTokenActive(tokenId: string): boolean {
      const nowMs = now().getTime();
      for (const entry of compiled) {
        if (entry.record.id !== tokenId) {
          continue;
        }
        if (entry.record.revoked) {
          return false;
        }
        if (entry.record.expiresAtMs !== null && entry.record.expiresAtMs <= nowMs) {
          return false;
        }
        return true;
      }
      return false;
    },

    getTokenCount(): number {
      return compiled.length;
    },
  };
}
