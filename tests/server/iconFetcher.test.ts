import { Buffer } from "node:buffer";
import http from "node:http";
import tls from "node:tls";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ICON_PAYLOAD_BYTES } from "../../src/domain/index.ts";
import {
  classifyIconRequestError,
  createOnlineIconFetcher,
  resolveTrustedCertificateAuthorities,
  type CertificateAuthorityStore,
} from "../../src/server/icons/fetcher.ts";
import { startFakeIconUpstream, SYNTHETIC_PNG_V1, type FakeIconUpstream } from "../helpers/fakeIconUpstream.ts";
import { createSelfSignedLoopbackCertificate } from "../helpers/selfSignedCertificate.ts";

const openUpstreams: FakeIconUpstream[] = [];

afterEach(async () => {
  await Promise.all(openUpstreams.splice(0).map((upstream) => upstream.close()));
});

async function startUpstream(...args: Parameters<typeof startFakeIconUpstream>): Promise<FakeIconUpstream> {
  const upstream = await startFakeIconUpstream(...args);
  openUpstreams.push(upstream);
  return upstream;
}

/** Stands in for an OS store that trusts `systemRoots` on top of Node's bundled roots. */
function certificateStores(systemRoots: readonly string[]) {
  return (store: CertificateAuthorityStore): readonly string[] =>
    store === "system" ? systemRoots : tls.getCACertificates("default");
}

async function closedLoopbackUrl(): Promise<string> {
  const server = http.createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address !== "object") {
    throw new Error("Expected a bound port.");
  }
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${String(address.port)}`;
}

describe("icon lookups on networks that re-sign HTTPS (#135)", () => {
  it("fetches an icon whose certificate chains to a root only the operating system trusts", async () => {
    const root = createSelfSignedLoopbackCertificate();
    const upstream = await startUpstream(undefined, { tls: root });
    const builders = { duckduckgo: (domain: string) => `${upstream.url}/ddg/${domain}` };

    const bundledOnly = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      providerUrlBuilders: builders,
      readCertificateAuthorities: certificateStores([]),
    });
    expect(await bundledOnly.fetchSiteIcon("github.com", "duckduckgo")).toEqual({
      status: "failed",
      reason: "untrusted-certificate",
    });

    const withSystemRoots = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      providerUrlBuilders: builders,
      readCertificateAuthorities: certificateStores([root.certificatePem]),
    });
    expect(await withSystemRoots.fetchSiteIcon("github.com", "duckduckgo")).toMatchObject({
      status: "fetched",
      mimeType: "image/png",
    });
  });

  it("reads the certificate stores once, on the first HTTPS lookup", async () => {
    const root = createSelfSignedLoopbackCertificate();
    const upstream = await startUpstream(undefined, { tls: root });
    const read = vi.fn(certificateStores([root.certificatePem]));
    const fetcher = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      providerUrlBuilders: { duckduckgo: (domain) => `${upstream.url}/ddg/${domain}` },
      readCertificateAuthorities: read,
    });
    expect(read).not.toHaveBeenCalled();

    await fetcher.fetchSiteIcon("github.com", "duckduckgo");
    await fetcher.fetchSiteIcon("gitlab.com", "duckduckgo");
    expect(read.mock.calls.map(([store]) => store)).toEqual(["default", "system"]);
  });

  it("skips a system certificate that can't be parsed and keeps trusting the others", async () => {
    const root = createSelfSignedLoopbackCertificate();
    const upstream = await startUpstream(undefined, { tls: root });
    const malformed = "-----BEGIN CERTIFICATE-----\nnot base64\n-----END CERTIFICATE-----\n";
    const fetcher = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      providerUrlBuilders: { duckduckgo: (domain) => `${upstream.url}/ddg/${domain}` },
      readCertificateAuthorities: certificateStores([malformed, root.certificatePem]),
    });
    expect(await fetcher.fetchSiteIcon("github.com", "duckduckgo")).toMatchObject({ status: "fetched" });
  });

  it("keeps Node's defaults when the certificate stores can't be read", async () => {
    const upstream = await startUpstream(undefined, { tls: createSelfSignedLoopbackCertificate() });
    const fetcher = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      providerUrlBuilders: { duckduckgo: (domain) => `${upstream.url}/ddg/${domain}` },
      readCertificateAuthorities: () => {
        throw new Error("Keychain unavailable");
      },
    });
    expect(await fetcher.fetchSiteIcon("github.com", "duckduckgo")).toEqual({
      status: "failed",
      reason: "untrusted-certificate",
    });
  });

  it("merges default and system roots once each, and keeps Node's defaults when a store can't be read", () => {
    expect(
      resolveTrustedCertificateAuthorities((store) => (store === "default" ? ["A", "B"] : ["B", "C"])),
    ).toEqual(["A", "B", "C"]);
    expect(
      resolveTrustedCertificateAuthorities((store) => {
        if (store === "system") {
          throw new Error("Keychain unavailable");
        }
        return ["A"];
      }),
    ).toBeUndefined();
  });

  it("maps TLS verification errors to untrusted certificates and other socket errors to network or timeout", () => {
    for (const code of [
      "SELF_SIGNED_CERT_IN_CHAIN",
      "DEPTH_ZERO_SELF_SIGNED_CERT",
      "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
      "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
      "CERT_HAS_EXPIRED",
      "ERR_TLS_CERT_ALTNAME_INVALID",
    ]) {
      expect(classifyIconRequestError(Object.assign(new Error(code), { code }))).toBe("untrusted-certificate");
    }
    expect(classifyIconRequestError(Object.assign(new Error("slow"), { code: "ETIMEDOUT" }))).toBe("timeout");
    expect(classifyIconRequestError(Object.assign(new Error("refused"), { code: "ECONNREFUSED" }))).toBe("network");
    expect(classifyIconRequestError(Object.assign(new Error("dns"), { code: "ENOTFOUND" }))).toBe("network");
    expect(classifyIconRequestError("not an error")).toBe("network");
  });
});

describe("failed icon lookup reasons (#135)", () => {
  it("records one reason for each kind of failure", async () => {
    const upstream = await startUpstream((_provider, domain) => {
      if (domain === "missing.org") {
        return { status: 404 };
      }
      if (domain === "svg.org") {
        return { status: 200, contentType: "image/png", body: "<svg xmlns=\"http://www.w3.org/2000/svg\"/>" };
      }
      if (domain === "huge.org") {
        const big = Buffer.alloc(MAX_ICON_PAYLOAD_BYTES + 16, 0x41);
        SYNTHETIC_PNG_V1.copy(big, 0);
        return { status: 200, contentType: "image/png", body: big };
      }
      if (domain === "slow.org") {
        return { status: 200, contentType: "image/png", body: SYNTHETIC_PNG_V1, waitUntil: new Promise(() => undefined) };
      }
      if (domain === "metadata.org") {
        return { status: 302, location: "http://169.254.169.254/latest/meta-data/" };
      }
      return { status: 500 };
    });
    const fetcherFor = (baseUrl: string, timeoutMs = 2_000) =>
      createOnlineIconFetcher({
        allowInsecureLoopbackForTest: true,
        timeoutMs,
        providerUrlBuilders: { duckduckgo: (domain) => `${baseUrl}/ddg/${domain}` },
      });
    const fetcher = fetcherFor(upstream.url);

    expect(await fetcher.fetchSiteIcon("missing.org", "duckduckgo")).toEqual({ status: "failed", reason: "not-found" });
    expect(await fetcher.fetchSiteIcon("svg.org", "duckduckgo")).toEqual({ status: "failed", reason: "invalid-response" });
    expect(await fetcher.fetchSiteIcon("huge.org", "duckduckgo")).toEqual({ status: "failed", reason: "invalid-response" });
    expect(await fetcher.fetchSiteIcon("error.org", "duckduckgo")).toEqual({ status: "failed", reason: "invalid-response" });
    expect(await fetcher.fetchSiteIcon("metadata.org", "duckduckgo")).toEqual({ status: "failed", reason: "blocked-address" });
    expect(await fetcherFor(upstream.url, 80).fetchSiteIcon("slow.org", "duckduckgo")).toEqual({
      status: "failed",
      reason: "timeout",
    });
    expect(await fetcherFor(await closedLoopbackUrl()).fetchSiteIcon("github.com", "duckduckgo")).toEqual({
      status: "failed",
      reason: "network",
    });

    const privateDns = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      lookupAddresses: async () => ["10.20.30.40"],
      providerUrlBuilders: { duckduckgo: (domain) => `${upstream.url}/ddg/${domain}` },
    });
    expect(await privateDns.fetchSiteIcon("github.com", "duckduckgo")).toEqual({
      status: "failed",
      reason: "blocked-address",
    });

    const failingDns = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      lookupAddresses: async () => {
        throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
      },
      providerUrlBuilders: { duckduckgo: (domain) => `${upstream.url}/ddg/${domain}` },
    });
    expect(await failingDns.fetchSiteIcon("github.com", "duckduckgo")).toEqual({ status: "failed", reason: "network" });

    expect(await fetcher.fetchSiteIcon("wiki.internal", "duckduckgo")).toEqual({ status: "ineligible" });
  });

  it("reports the most actionable reason when the providers fail differently", async () => {
    const plain = await startUpstream(() => ({ status: 404 }));
    const untrusted = await startUpstream(undefined, { tls: createSelfSignedLoopbackCertificate() });
    const fetcher = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      readCertificateAuthorities: certificateStores([]),
      providerUrlBuilders: {
        duckduckgo: (domain) => `${plain.url}/ddg/${domain}`,
        google: (domain) => `${untrusted.url}/google/${domain}`,
      },
    });

    expect(await fetcher.fetchSiteIcon("github.com", "auto")).toEqual({
      status: "failed",
      reason: "untrusted-certificate",
    });
    expect(plain.requests).toHaveLength(1);
  });

  it("reports a cancellation when the last provider answers 404 after online fetching was turned off", async () => {
    let allowed = true;
    let releaseResponse: () => void = () => undefined;
    const upstream = await startUpstream(() => {
      allowed = false;
      return {
        status: 404,
        waitUntil: new Promise<void>((resolve) => {
          releaseResponse = resolve;
        }),
      };
    });
    const fetcher = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      providerUrlBuilders: { duckduckgo: (domain) => `${upstream.url}/ddg/${domain}` },
    });

    const pending = fetcher.fetchSiteIcon("github.com", "duckduckgo", { shouldContinue: () => allowed });
    await vi.waitFor(() => expect(upstream.requests).toHaveLength(1));
    releaseResponse();
    expect(await pending).toEqual({ status: "cancelled" });
  });

  it("reports a cancellation, not a failure, when online fetching is turned off mid-lookup", async () => {
    let allowed = true;
    let releaseResponse: () => void = () => undefined;
    const upstream = await startUpstream(() => {
      allowed = false;
      return {
        status: 302,
        location: "/ddg/next-hop.org",
        waitUntil: new Promise<void>((resolve) => {
          releaseResponse = resolve;
        }),
      };
    });
    const fetcher = createOnlineIconFetcher({
      allowInsecureLoopbackForTest: true,
      providerUrlBuilders: {
        duckduckgo: (domain) => `${upstream.url}/ddg/${domain}`,
        google: (domain) => `${upstream.url}/google/${domain}`,
      },
    });

    const pending = fetcher.fetchSiteIcon("github.com", "auto", { shouldContinue: () => allowed });
    await vi.waitFor(() => expect(upstream.requests).toHaveLength(1));
    releaseResponse();
    expect(await pending).toEqual({ status: "cancelled" });
    expect(upstream.requests).toHaveLength(1);
  });
});
