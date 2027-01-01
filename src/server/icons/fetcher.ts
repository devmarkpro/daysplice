import { Buffer } from "node:buffer";
import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import type { IconSourceV1 } from "../../contracts/index.ts";
import {
  detectAllowedRasterIconMime,
  isAllowedRasterContentType,
  isPrivateIpAddress,
  MAX_ICON_PAYLOAD_BYTES,
  normalizePublicIconHost,
  type AllowedRasterIconMime,
} from "../../domain/index.ts";

export interface FetchedIconPayload {
  readonly bytes: Uint8Array;
  readonly mimeType: AllowedRasterIconMime;
}

export interface FetchSiteIconOptions {
  /** Re-evaluated after DNS lookup and before every provider connection and redirect hop. */
  readonly shouldContinue?: () => boolean;
}

export interface OnlineIconFetcher {
  fetchSiteIcon(
    domain: string,
    source: IconSourceV1,
    options?: FetchSiteIconOptions,
  ): Promise<FetchedIconPayload | null>;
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
}

interface ValidatedIpTarget {
  readonly address: string;
  readonly family: 4 | 6;
}

interface RawPinnedHttpResult {
  readonly status: number;
  readonly contentType: string | null;
  readonly location: string | null;
  readonly body: Uint8Array | null;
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

async function runWithDeadline<T>(
  work: () => Promise<T>,
  remainingMs: number,
): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false }> {
  if (remainingMs <= 0) {
    return { ok: false };
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const value = await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Icon lookup timed out")), remainingMs);
      }),
    ]);
    return { ok: true, value };
  } catch {
    return { ok: false };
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
}): Promise<RawPinnedHttpResult | null> {
  if (params.remainingMs <= 0) {
    return Promise.resolve(null);
  }

  return new Promise<RawPinnedHttpResult | null>((resolve) => {
    let settled = false;
    const finish = (value: RawPinnedHttpResult | null): void => {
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
            servername: params.url.hostname,
            rejectUnauthorized: true,
          })
        : http.request(baseOpts);

    const timer = setTimeout(() => {
      req.destroy();
      finish(null);
    }, params.remainingMs);

    req.on("error", () => {
      finish(null);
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
        finish({ status, contentType, location, body: null });
        return;
      }

      if (status !== 200 || !isAllowedRasterContentType(contentType)) {
        req.destroy();
        res.destroy();
        finish({ status, contentType, location, body: null });
        return;
      }

      const rawLength = res.headers["content-length"];
      const contentLengthHeader = Array.isArray(rawLength) ? rawLength[0] : rawLength;
      if (contentLengthHeader !== undefined) {
        const declared = Number(contentLengthHeader);
        if (Number.isFinite(declared) && declared > params.maxBytes) {
          req.destroy();
          finish(null);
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
          finish(null);
          return;
        }
        chunks.push(buf);
      });

      res.on("error", () => {
        finish(null);
      });

      res.on("aborted", () => {
        finish(null);
      });

      res.on("end", () => {
        if (!res.complete) {
          finish(null);
          return;
        }
        finish({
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
  const builders = {
    duckduckgo: options.providerUrlBuilders?.duckduckgo ?? DEFAULT_PROVIDER_URLS.duckduckgo,
    google: options.providerUrlBuilders?.google ?? DEFAULT_PROVIDER_URLS.google,
  };

  async function resolveSafeOutboundTarget(
    rawUrl: string,
    deadlineMs: number,
  ): Promise<{ readonly url: URL; readonly targets: readonly ValidatedIpTarget[] } | null> {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      return null;
    }

    if (parsed.username !== "" || parsed.password !== "") {
      return null;
    }

    if (allowInsecureLoopback) {
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return null;
      }
      // In test mode with an explicit lookupAddresses stub, always invoke and enforce strict public-IP checks
      if (options.lookupAddresses !== undefined) {
        const looked = await runWithDeadline(
          () => lookupAddresses(parsed.hostname),
          deadlineMs - Date.now(),
        );
        if (!looked.ok) {
          return null;
        }
        const targets = toValidatedIpTargets(looked.value, false);
        return targets !== null ? { url: parsed, targets } : null;
      }
      // Without a lookup stub, permit strictly numeric loopback IPs (127.0.0.1 / ::1)
      const cleanHost = parsed.hostname.trim().replace(/^\[|\]$/g, "");
      const targets = toValidatedIpTargets([cleanHost], true);
      return targets !== null ? { url: parsed, targets } : null;
    }

    if (parsed.protocol !== "https:") {
      return null;
    }

    if (normalizePublicIconHost(parsed.hostname) === null) {
      return null;
    }

    const looked = await runWithDeadline(
      () => lookupAddresses(parsed.hostname),
      deadlineMs - Date.now(),
    );
    if (!looked.ok) {
      return null;
    }

    const targets = toValidatedIpTargets(looked.value, false);
    return targets !== null ? { url: parsed, targets } : null;
  }

  async function fetchSingleCandidate(
    initialUrl: string,
    deadlineMs: number,
    shouldContinue?: () => boolean,
  ): Promise<FetchedIconPayload | null> {
    let currentUrl = initialUrl;

    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      if (Date.now() >= deadlineMs || (shouldContinue !== undefined && !shouldContinue())) {
        return null;
      }

      const resolved = await resolveSafeOutboundTarget(currentUrl, deadlineMs);
      if (resolved === null) {
        return null;
      }

      // Re-check live privacy settings after DNS lookup and right before opening socket
      if (Date.now() >= deadlineMs || (shouldContinue !== undefined && !shouldContinue())) {
        return null;
      }

      const result = await executePinnedRequest({
        url: resolved.url,
        targets: resolved.targets,
        maxBytes,
        remainingMs: deadlineMs - Date.now(),
      });
      if (result === null) {
        return null;
      }

      if (result.status >= 300 && result.status < 400) {
        if (result.location === null || result.location.trim().length === 0 || hop === maxRedirects) {
          return null;
        }
        try {
          currentUrl = new URL(result.location, resolved.url).toString();
        } catch {
          return null;
        }
        continue;
      }

      if (result.status !== 200 || result.body === null) {
        return null;
      }

      const detectedMime = detectAllowedRasterIconMime(result.body);
      if (detectedMime === null) {
        return null;
      }

      return { bytes: result.body, mimeType: detectedMime };
    }

    return null;
  }

  return {
    async fetchSiteIcon(
      rawDomain: string,
      source: IconSourceV1,
      fetchOptions?: FetchSiteIconOptions,
    ): Promise<FetchedIconPayload | null> {
      const domain = normalizePublicIconHost(rawDomain);
      if (domain === null) {
        return null;
      }

      const sharedDeadlineMs = Date.now() + timeoutMs;
      const shouldContinue = fetchOptions?.shouldContinue;

      for (const provider of getProviderOrder(source)) {
        if (
          Date.now() >= sharedDeadlineMs ||
          (shouldContinue !== undefined && !shouldContinue())
        ) {
          return null;
        }
        const url = builders[provider](domain);
        const result = await fetchSingleCandidate(url, sharedDeadlineMs, shouldContinue);
        if (result !== null) {
          return result;
        }
      }

      return null;
    },
  };
}
