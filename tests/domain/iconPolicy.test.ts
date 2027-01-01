import { describe, expect, it } from "vitest";
import {
  CURATED_APP_ICON_DOMAINS,
  detectAllowedRasterIconMime,
  formatIconCacheBytes,
  isAllowedRasterContentType,
  isEligiblePublicIconHost,
  isPrivateIpAddress,
  lookupCuratedAppIconDomain,
  MAX_ICON_PAYLOAD_BYTES,
  normalizeAppIconKey,
  normalizePublicIconHost,
} from "../../src/domain/index.ts";

describe("pure icon domain privacy, SSRF, and raster policy (#116)", () => {
  it("allows only clean public registrable domains and rejects URLs, internal TLDs, localhost, and IPs", () => {
    expect(normalizePublicIconHost("GitHub.com")).toBe("github.com");
    expect(normalizePublicIconHost("docs.figma.com.")).toBe("docs.figma.com");
    expect(normalizePublicIconHost("linear.app")).toBe("linear.app");
    expect(normalizePublicIconHost("bbc.co.uk")).toBe("bbc.co.uk");
    expect(isEligiblePublicIconHost("github.com")).toBe(true);

    // Every curated app domain must pass public-host eligibility
    for (const [appKey, domain] of Object.entries(CURATED_APP_ICON_DOMAINS)) {
      expect(isEligiblePublicIconHost(domain), `curated ${appKey} -> ${domain}`).toBe(true);
    }

    for (const blocked of [
      "",
      "localhost",
      "api.localhost",
      "router",
      "intranet",
      "nas.local",
      "wiki.internal",
      "wiki.acme",
      "git.mycorp",
      "db.prod",
      "co.uk",
      "com.au",
      "portal.corp",
      "printer.lan",
      "box.home",
      "server.home.arpa",
      "docs.example.test",
      "git.example.test",
      "app.example.com",
      "demo.invalid",
      "secret.onion",
      "private.alt",
      "https://github.com/org/repo",
      "github.com/org/repo",
      "github.com?token=secret",
      "github.com#section",
      "user@github.com",
      "github.com:443",
      "127.0.0.1",
      "10.0.0.4",
      "192.168.1.10",
      "8.8.8.8",
      "::1",
      "[::1]",
      "../github.com",
      "a..b.com",
      "-bad.com",
    ]) {
      expect(isEligiblePublicIconHost(blocked), `expected blocked: ${blocked}`).toBe(false);
    }
  });

  it("classifies private, loopback, link-local, CGNAT, multicast, mapped, and malformed IPs as unsafe", () => {
    for (const priv of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "127.255.255.254",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.0.1",
      "192.0.2.1",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
      "::",
      "::1",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1%en0",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.5",
      "::ffff:169.254.169.254",
      "64:ff9b::192.168.1.1",
      "2001:db8::1",
      "not-an-ip",
      "",
    ]) {
      expect(isPrivateIpAddress(priv), `expected private: ${priv}`).toBe(true);
    }

    for (const pub of [
      "1.1.1.1",
      "8.8.8.8",
      "140.82.121.4",
      "172.32.0.1",
      "100.128.0.1",
      "2606:4700:4700::1111",
      "2a00:1450:400e:80c::200e",
      "::ffff:8.8.8.8",
    ]) {
      expect(isPrivateIpAddress(pub), `expected public: ${pub}`).toBe(false);
    }
  });

  it("normalizes app keys safely and maps only curated well-known apps to public domains", () => {
    expect(normalizeAppIconKey("Visual Studio Code.app")).toBe("visual-studio-code");
    expect(normalizeAppIconKey("  VS Code  ")).toBe("vs-code");
    expect(normalizeAppIconKey("../../etc/passwd")).toBe("etc-passwd");
    expect(normalizeAppIconKey("   ")).toBeNull();
    // Truncating at 96 chars must never leave a trailing separator; repeated normalization stays idempotent
    const longName = `${"a".repeat(95)} b.app`;
    const once = normalizeAppIconKey(longName);
    expect(once).toBe("a".repeat(95));
    expect(normalizeAppIconKey(once ?? "")).toBe(once);

    expect(lookupCuratedAppIconDomain("Visual Studio Code")).toBe("code.visualstudio.com");
    expect(lookupCuratedAppIconDomain("Slack.app")).toBe("slack.com");
    expect(lookupCuratedAppIconDomain("InternalProprietaryApp")).toBeNull();
    // Prototype-inherited Object properties must never resolve as curated domains
    expect(lookupCuratedAppIconDomain("constructor")).toBeNull();
    expect(lookupCuratedAppIconDomain("toString")).toBeNull();
    expect(lookupCuratedAppIconDomain("__proto__")).toBeNull();
    expect(lookupCuratedAppIconDomain("valueOf")).toBeNull();
  });

  it("validates raster Content-Type and binary magic bytes while rejecting raw SVG and oversized payloads", () => {
    expect(isAllowedRasterContentType("image/png; charset=binary")).toBe(true);
    expect(isAllowedRasterContentType("image/x-icon")).toBe(true);
    expect(isAllowedRasterContentType("image/vnd.microsoft.icon")).toBe(true);
    expect(isAllowedRasterContentType("image/webp")).toBe(true);
    expect(isAllowedRasterContentType("image/svg+xml")).toBe(false);
    expect(isAllowedRasterContentType("text/html")).toBe(false);

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const ico = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10]);
    const webp = new Uint8Array([
      0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
    ]);
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
    const oversizedPng = new Uint8Array(MAX_ICON_PAYLOAD_BYTES + 1);
    oversizedPng.set(png);

    expect(detectAllowedRasterIconMime(png)).toBe("image/png");
    expect(detectAllowedRasterIconMime(ico)).toBe("image/x-icon");
    expect(detectAllowedRasterIconMime(webp)).toBe("image/webp");
    expect(detectAllowedRasterIconMime(svgBytes)).toBeNull();
    expect(detectAllowedRasterIconMime(oversizedPng)).toBeNull();
    expect(detectAllowedRasterIconMime(new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x00, 0x00]))).toBeNull();

    expect(formatIconCacheBytes(0)).toBe("0 B");
    expect(formatIconCacheBytes(512)).toBe("512 B");
    expect(formatIconCacheBytes(2048)).toBe("2.0 KiB");
    expect(formatIconCacheBytes(2 * 1024 * 1024)).toBe("2.00 MiB");
  });
});
