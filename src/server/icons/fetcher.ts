import { Buffer } from "node:buffer";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import type { IconLookupFailureReasonV1, IconSourceV1 } from "../../contracts/index.ts";
import {
  detectAllowedRasterIconMime,
  isAllowedRasterContentType,
  isPrivateIpAddress,
  MAX_ICON_PAYLOAD_BYTES,
  mostActionableIconLookupFailure,
  normalizePublicIconHost,
  type AllowedRasterIconMime,
} from "../../domain/index.ts";

export interface FetchedIconPayload {
  readonly bytes: Uint8Array;
  readonly mimeType: AllowedRasterIconMime;
}

export type IconFetchOutcome =
  | ({ readonly status: "fetched" } & FetchedIconPayload)
  | { readonly status: "failed"; readonly reason: IconLookupFailureReasonV1 }
  /** Online fetching or icons were turned off while the lookup ran. */
  | { readonly status: "cancelled" }
  | { readonly status: "ineligible" };

export type CertificateAuthorityStore = "default" | "system";

export interface FetchSiteIconOptions {
  /** Re-evaluated after DNS lookup and before every provider connection and redirect hop. */
  readonly shouldContinue?: () => boolean;
}

export interface OnlineIconFetcher {
  fetchSiteIcon(
    domain: string,
    source: IconSourceV1,
    options?: FetchSiteIconOptions,
  ): Promise<IconFetchOutcome>;
}

export interface OnlineIconFetcherOptions {
  readonly timeoutMs?: number;
  readonly maxBytes?: number;
  readonly maxRedirects?: number;
  readonly lookupAddresses?: (hostname: string) => Promise<readonly string[]>;
  readonly providerUrlBuilders?: Readonly<{
    readonly duckduckgo?: (domain: string) => string;
    readonly google?: (domain: string) => string;
  }>;
  /** Test-only escape hatch allowing loopback fake upstream HTTP servers in unit/E2E tests. */
  readonly allowInsecureLoopbackForTest?: boolean;
  /** Reads PEM roots from a Node certificate store. Defaults to `tls.getCACertificates`. */
  readonly readCertificateAuthorities?: (store: CertificateAuthorityStore) => readonly string[];
}

interface ValidatedIpTarget {
  readonly address: string;
  readonly family: 4 | 6;
}

interface RawPinnedHttpResponse {
  readonly kind: "response";
  readonly status: number;
  readonly contentType: string | null;
  readonly location: string | null;
  readonly body: Uint8Array | null;
}

interface IconRequestFailure {
  readonly kind: "failed";
  readonly reason: IconLookupFailureReasonV1;
}

type RawPinnedHttpResult = RawPinnedHttpResponse | IconRequestFailure;

type SafeOutboundTarget =
  | { readonly kind: "target"; readonly url: URL; readonly targets: readonly ValidatedIpTarget[] }
  | IconRequestFailure;

/**
 * OpenSSL verification codes meaning the chain or name couldn't be trusted. On networks that
 * re-sign HTTPS these appear whenever the inspecting root is missing from the trusted roots.
 */
const UNTRUSTED_CERTIFICATE_ERROR_CODES: ReadonlySet<string> = new Set([
  "CERT_CHAIN_TOO_LONG",
  "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID",
  "CERT_REVOKED",
  "CERT_SIGNATURE_FAILURE",
  "CERT_UNTRUSTED",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "ERR_TLS_CERT_ALTNAME_INVALID",
  "HOSTNAME_MISMATCH",
  "INVALID_CA",
  "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
]);

const TIMEOUT_ERROR_CODES: ReadonlySet<string> = new Set(["ETIMEDOUT", "ESOCKETTIMEDOUT"]);

const NOT_FOUND_STATUSES: ReadonlySet<number> = new Set([404, 410]);

function failure(reason: IconLookupFailureReasonV1): IconRequestFailure {
  return { kind: "failed", reason };
}

export function classifyIconRequestError(error: unknown): IconLookupFailureReasonV1 {
  const code =
    typeof error === "object" && error !== null && "code" in error && typeof error.code === "string"
      ? error.code
      : "";
  if (UNTRUSTED_CERTIFICATE_ERROR_CODES.has(code)) {
    return "untrusted-certificate";
  }
  if (TIMEOUT_ERROR_CODES.has(code)) {
    return "timeout";
  }
  return "network";
}

function defaultReadCertificateAuthorities(store: CertificateAuthorityStore): readonly string[] {
  return tls.getCACertificates(store);
}

/**
 * Node verifies against its bundled roots only, while browsers also trust the operating system's
 * store. Merging both lets icons load on networks whose HTTPS inspection root the OS trusts.
 * Returns `undefined` to keep Node's defaults when the stores can't be read.
 */
/**
 * Returns `undefined`, so requests keep Node's defaults, when the stores can't be read.
 * OpenSSL skips individual roots it can't parse and keeps the rest.
 */
function createTrustedSecureContext(
  read: (store: CertificateAuthorityStore) => readonly string[],
): tls.SecureContext | undefined {
  const certificateAuthorities = resolveTrustedCertificateAuthorities(read);
  return certificateAuthorities === undefined
    ? undefined
    : tls.createSecureContext({ ca: [...certificateAuthorities] });
}

export function resolveTrustedCertificateAuthorities(
  read: (store: CertificateAuthorityStore) => readonly string[],
): readonly string[] | undefined {
  try {
    return [...new Set([...read("default"), ...read("system")])];
  } catch {
    return undefined;
  }
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_REDIRECTS = 2;

const DEFAULT_PROVIDER_URLS = {
  duckduckgo: (domain: string): string =>
    `https://icons.duckduckgo.com/ip3/${encodeURIComponent(domain)}.ico`,
  google: (domain: string): string =>
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`,
} as const;

function isStrictNumericLoopbackHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return clean === "127.0.0.1" || clean === "::1";
}

/**
 * Validates a loopback-only fake icon upstream URL for automated tests.
 * Strictly requires `http://127.0.0.1:<port>` or `http://[::1]:<port>` with
 * no credentials, path, query, or fragment.
 */
export function resolveLoopbackTestIconUpstreamUrl(rawUrl: string | undefined): string | null {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return null;
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (
      parsed.protocol !== "http:" ||
      !isStrictNumericLoopbackHost(parsed.hostname) ||
      parsed.port === "" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.pathname !== "/" ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

async function defaultLookupAddresses(hostname: string): Promise<readonly string[]> {
  const results = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => entry.address);
}

class IconLookupDeadlineError extends Error {}

async function runWithDeadline<T>(
  work: () => Promise<T>,
  remainingMs: number,
): Promise<
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: IconLookupFailureReasonV1 }
> {
  if (remainingMs <= 0) {
    return { ok: false, reason: "timeout" };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new IconLookupDeadlineError("Icon lookup timed out")), remainingMs);
      }),
    ]);
    return { ok: true, value };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof IconLookupDeadlineError ? "timeout" : classifyIconRequestError(error),
    };
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function toValidatedIpTargets(addresses: readonly string[], allowLoopbackLiteral: boolean): readonly ValidatedIpTarget[] | null {
  if (addresses.length === 0) {
    return null;
  }
  const targets: ValidatedIpTarget[] = [];
  for (const raw of addresses) {
    const ip = raw.trim().replace(/^\[|\]$/g, "");
    const family = net.isIP(ip);
    if (family !== 4 && family !== 6) {
      return null;
    }
    if (allowLoopbackLiteral) {
      if (!isStrictNumericLoopbackHost(ip)) {
        return null;
      }
    } else if (isPrivateIpAddress(ip)) {
      return null;
    }
    targets.push({ address: ip, family });
  }
  return targets;
}

function getProviderOrder(source: IconSourceV1): readonly ("duckduckgo" | "google")[] {
  if (source === "duckduckgo") {
    return ["duckduckgo"];
  }
  if (source === "google") {
    return ["google"];
  }
  return ["duckduckgo", "google"];
}

function executePinnedRequest(params: {
  readonly url: URL;
  readonly targets: readonly ValidatedIpTarget[];
  readonly maxBytes: number;
  readonly remainingMs: number;
  readonly secureContext: tls.SecureContext | undefined;
}): Promise<RawPinnedHttpResult> {
  if (params.remainingMs <= 0) {
    return Promise.resolve(failure("timeout"));
  }

  return new Promise<RawPinnedHttpResult>((resolve) => {
    let settled = false;
    const finish = (value: RawPinnedHttpResult): void => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(value);
      }
    };

    const pinnedLookup: http.ClientRequestArgs["lookup"] = (
      _hostname,
      lookupOptions,
      callback,
    ) => {
      if (typeof lookupOptions === "object" && lookupOptions !== null && lookupOptions.all === true) {
        callback(
          null,
          params.targets.map((t) => ({ address: t.address, family: t.family })),
        );
        return;
      }
      const first = params.targets[0];
      if (first === undefined) {
        callback(new Error("No validated target IP.") as NodeJS.ErrnoException, "", 4);
        return;
      }
      callback(null, first.address, first.family);
    };

    const pathWithQuery = `${params.url.pathname}${params.url.search}`;
    const port =
      params.url.port.length > 0
        ? Number(params.url.port)
        : params.url.protocol === "https:"
          ? 443
          : 80;

    const baseOpts: http.RequestOptions = {
      protocol: params.url.protocol,
      hostname: params.url.hostname,
      port,
      path: pathWithQuery,
      method: "GET",
      headers: {
        Accept: "image/png,image/x-icon,image/vnd.microsoft.icon,image/webp",
        Host: params.url.host,
      },
      lookup: pinnedLookup,
    };

    const req =
      params.url.protocol === "https:"
        ? https.request({
            ...baseOpts,
            // RFC 6066 forbids an IP address in SNI, which only happens for loopback test upstreams.
            servername: net.isIP(params.url.hostname) === 0 ? params.url.hostname : "",
            rejectUnauthorized: true,
            // A pooled socket could come from a connection made with different trust settings.
            agent: false,
            ...(params.secureContext !== undefined ? { secureContext: params.secureContext } : {}),
          })
        : http.request(baseOpts);

    const timer = setTimeout(() => {
      req.destroy();
      finish(failure("timeout"));
    }, params.remainingMs);

    req.on("error", (error) => {
      finish(failure(classifyIconRequestError(error)));
    });

    req.on("response", (res) => {
      const status = res.statusCode ?? 0;
      const rawContentType = res.headers["content-type"];
      const contentType = Array.isArray(rawContentType)
        ? (rawContentType[0] ?? null)
        : (rawContentType ?? null);
      const rawLocation = res.headers["location"];
      const location = Array.isArray(rawLocation)
        ? (rawLocation[0] ?? null)
        : (rawLocation ?? null);

      if (status >= 300 && status < 400) {
        req.destroy();
        res.destroy();
        finish({ kind: "response", status, contentType, location, body: null });
        return;
      }

      if (status !== 200 || !isAllowedRasterContentType(contentType)) {
        req.destroy();
        res.destroy();
        finish({ kind: "response", status, contentType, location, body: null });
        return;
      }

      const rawLength = res.headers["content-length"];
      const contentLengthHeader = Array.isArray(rawLength) ? rawLength[0] : rawLength;
      if (contentLengthHeader !== undefined) {
        const declared = Number(contentLengthHeader);
        if (Number.isFinite(declared) && declared > params.maxBytes) {
          req.destroy();
          finish(failure("invalid-response"));
          return;
        }
      }

      const chunks: Buffer[] = [];
      let total = 0;

      res.on("data", (chunk: Buffer | string) => {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        total += buf.byteLength;
        if (total > params.maxBytes) {
          req.destroy();
          finish(failure("invalid-response"));
          return;
        }
        chunks.push(buf);
      });

      res.on("error", () => {
        finish(failure("network"));
      });

      res.on("aborted", () => {
        finish(failure("network"));
      });

      res.on("end", () => {
        if (!res.complete) {
          finish(failure("network"));
          return;
        }
        finish({
          kind: "response",
          status,
          contentType,
          location,
          body: new Uint8Array(Buffer.concat(chunks, total)),
        });
      });
    });

    req.end();
  });
}

export function createOnlineIconFetcher(
  options: OnlineIconFetcherOptions = {},
): OnlineIconFetcher {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = Math.min(options.maxBytes ?? MAX_ICON_PAYLOAD_BYTES, MAX_ICON_PAYLOAD_BYTES);
  const maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const lookupAddresses = options.lookupAddresses ?? defaultLookupAddresses;
  const allowInsecureLoopback = options.allowInsecureLoopbackForTest === true;
  const readCertificateAuthorities =
    options.readCertificateAuthorities ?? defaultReadCertificateAuthorities;
  const builders = {
    duckduckgo: options.providerUrlBuilders?.duckduckgo ?? DEFAULT_PROVIDER_URLS.duckduckgo,
    google: options.providerUrlBuilders?.google ?? DEFAULT_PROVIDER_URLS.google,
  };

  // Reading the OS store can take a moment, so it happens on the first online lookup, not at startup.
  // Node caches the system store for the life of the process, so one context serves every connection.
  let trustedSecureContext: { readonly value: tls.SecureContext | undefined } | null = null;
  function getTrustedSecureContext(): tls.SecureContext | undefined {
    trustedSecureContext ??= { value: createTrustedSecureContext(readCertificateAuthorities) };
    return trustedSecureContext.value;
  }

  async function lookupValidatedTargets(
    parsed: URL,
    deadlineMs: number,
  ): Promise<SafeOutboundTarget> {
    const looked = await runWithDeadline(
      () => lookupAddresses(parsed.hostname),
      deadlineMs - Date.now(),
    );
    if (!looked.ok) {
      return failure(looked.reason);
    }
    const targets = toValidatedIpTargets(looked.value, false);
    return targets !== null ? { kind: "target", url: parsed, targets } : failure("blocked-address");
  }

  async function resolveSafeOutboundTarget(
    rawUrl: string,
    deadlineMs: number,
  ): Promise<SafeOutboundTarget> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return failure("invalid-response");
    }

    if (parsed.username !== "" || parsed.password !== "") {
      return failure("blocked-address");
    }

    if (allowInsecureLoopback) {
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return failure("blocked-address");
      }
      // In test mode with an explicit lookupAddresses stub, always invoke and enforce strict public-IP checks
      if (options.lookupAddresses !== undefined) {
        return lookupValidatedTargets(parsed, deadlineMs);
      }
      // Without a lookup stub, permit strictly numeric loopback IPs (127.0.0.1 / ::1)
      const cleanHost = parsed.hostname.trim().replace(/^\[|\]$/g, "");
      const targets = toValidatedIpTargets([cleanHost], true);
      return targets !== null ? { kind: "target", url: parsed, targets } : failure("blocked-address");
    }

    if (parsed.protocol !== "https:" || normalizePublicIconHost(parsed.hostname) === null) {
      return failure("blocked-address");
    }

    return lookupValidatedTargets(parsed, deadlineMs);
  }

  async function fetchSingleCandidate(
    initialUrl: string,
    deadlineMs: number,
    shouldContinue?: () => boolean,
  ): Promise<IconFetchOutcome> {
    let currentUrl = initialUrl;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const beforeLookup = checkLookupMayContinue(deadlineMs, shouldContinue);
      if (beforeLookup !== null) {
        return beforeLookup;
      }

      const resolved = await resolveSafeOutboundTarget(currentUrl, deadlineMs);
      if (resolved.kind === "failed") {
        return { status: "failed", reason: resolved.reason };
      }

      // Loading the certificate stores on the first lookup is synchronous, so it counts against the deadline.
      const secureContext = resolved.url.protocol === "https:" ? getTrustedSecureContext() : undefined;

      // Re-check live privacy settings after DNS lookup and right before opening socket
      const beforeConnect = checkLookupMayContinue(deadlineMs, shouldContinue);
      if (beforeConnect !== null) {
        return beforeConnect;
      }

      const result = await executePinnedRequest({
        url: resolved.url,
        targets: resolved.targets,
        maxBytes,
        remainingMs: deadlineMs - Date.now(),
        secureContext,
      });
      if (result.kind === "failed") {
        return { status: "failed", reason: result.reason };
      }

      if (result.status >= 300 && result.status < 400) {
        if (result.location === null || result.location.trim().length === 0 || hop === maxRedirects) {
          return { status: "failed", reason: "invalid-response" };
        }
        try {
          currentUrl = new URL(result.location, resolved.url).toString();
        } catch {
          return { status: "failed", reason: "invalid-response" };
        }
        continue;
      }

      if (NOT_FOUND_STATUSES.has(result.status)) {
        return { status: "failed", reason: "not-found" };
      }
      if (result.status !== 200 || result.body === null) {
        return { status: "failed", reason: "invalid-response" };
      }

      const detectedMime = detectAllowedRasterIconMime(result.body);
      if (detectedMime === null) {
        return { status: "failed", reason: "invalid-response" };
      }

      return { status: "fetched", bytes: result.body, mimeType: detectedMime };
    }

    return { status: "failed", reason: "invalid-response" };
  }

  return {
    async fetchSiteIcon(
      rawDomain: string,
      source: IconSourceV1,
      fetchOptions?: FetchSiteIconOptions,
    ): Promise<IconFetchOutcome> {
      const domain = normalizePublicIconHost(rawDomain);
      if (domain === null) {
        return { status: "ineligible" };
      }

      const sharedDeadlineMs = Date.now() + timeoutMs;
      const shouldContinue = fetchOptions?.shouldContinue;
      const reasons: IconLookupFailureReasonV1[] = [];

      for (const provider of getProviderOrder(source)) {
        const beforeProvider = checkLookupMayContinue(sharedDeadlineMs, shouldContinue);
        if (beforeProvider?.status === "cancelled") {
          return beforeProvider;
        }
        if (beforeProvider !== null) {
          reasons.push(beforeProvider.reason);
          break;
        }
        const outcome = await fetchSingleCandidate(builders[provider](domain), sharedDeadlineMs, shouldContinue);
        if (outcome.status === "fetched" || outcome.status === "cancelled") {
          return outcome;
        }
        if (outcome.status === "failed") {
          reasons.push(outcome.reason);
        }
      }

      // A provider can answer after online fetching was turned off; that answer is not a failure to remember.
      if (shouldContinue !== undefined && !shouldContinue()) {
        return { status: "cancelled" };
      }
      return { status: "failed", reason: mostActionableIconLookupFailure(reasons) ?? "network" };
    },
  };
}

function checkLookupMayContinue(
  deadlineMs: number,
  shouldContinue: (() => boolean) | undefined,
): { readonly status: "cancelled" } | { readonly status: "failed"; readonly reason: "timeout" } | null {
  if (shouldContinue !== undefined && !shouldContinue()) {
    return { status: "cancelled" };
  }
  if (Date.now() >= deadlineMs) {
    return { status: "failed", reason: "timeout" };
  }
  return null;
}
