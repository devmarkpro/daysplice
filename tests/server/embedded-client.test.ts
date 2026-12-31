import { Buffer } from "node:buffer";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/server/app.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import {
  createEmbeddedClientStore,
  getContentTypeForAssetPath,
  normalizeSafeEmbeddedWebPath,
  type EmbeddedClientManifest,
} from "../../src/server/embeddedClient.ts";
import { createInMemoryTimelineRepository } from "../../src/server/storage/index.ts";
import { createServerTestHarness } from "../helpers/serverTestUtils.ts";

const harness = createServerTestHarness("daysplice-embedded-client-");

afterEach(async () => {
  await harness.cleanup();
});

function makeSyntheticEmbeddedStore() {
  const htmlBuf = Buffer.from("<!doctype html><html><body>Daysplice Embedded</body></html>", "utf8");
  const jsBuf = Buffer.from("console.log('daysplice-embedded');", "utf8");
  const cssBuf = Buffer.from("body { color: #fff; }", "utf8");

  const manifest: EmbeddedClientManifest = {
    version: "0.1.0",
    assets: {
      "/index.html": {
        assetKey: "daysplice:client/index.html",
        contentType: getContentTypeForAssetPath("/index.html"),
        byteLength: htmlBuf.byteLength,
      },
      "/assets/app.js": {
        assetKey: "daysplice:client/assets/app.js",
        contentType: getContentTypeForAssetPath("/assets/app.js"),
        byteLength: jsBuf.byteLength,
      },
      "/assets/app.css": {
        assetKey: "daysplice:client/assets/app.css",
        contentType: getContentTypeForAssetPath("/assets/app.css"),
        byteLength: cssBuf.byteLength,
      },
    },
  };

  const rawByKey = new Map<string, Buffer>([
    ["daysplice:client/index.html", htmlBuf],
    ["daysplice:client/assets/app.js", jsBuf],
    ["daysplice:client/assets/app.css", cssBuf],
  ]);

  return createEmbeddedClientStore(manifest, (key) => {
    const found = rawByKey.get(key);
    if (found === undefined) {
      throw new Error(`Missing test asset ${key}`);
    }
    return found;
  });
}

describe("Embedded SEA client asset store and Fastify serving (#57)", () => {
  it("validates manifests, rejects traversal/missing index/byteLength mismatches, and resolves MIME types", () => {
    expect(getContentTypeForAssetPath("/index.html")).toBe("text/html; charset=utf-8");
    expect(getContentTypeForAssetPath("/assets/app.js")).toBe("text/javascript; charset=utf-8");
    expect(getContentTypeForAssetPath("/assets/app.css")).toBe("text/css; charset=utf-8");
    expect(getContentTypeForAssetPath("/assets/icon.svg")).toBe("image/svg+xml");
    expect(getContentTypeForAssetPath("/assets/blob.bin")).toBe("application/octet-stream");

    expect(normalizeSafeEmbeddedWebPath("/")).toBe("/index.html");
    expect(normalizeSafeEmbeddedWebPath("/assets/app.js")).toBe("/assets/app.js");
    expect(normalizeSafeEmbeddedWebPath("/./index.html")).toBeNull();
    expect(normalizeSafeEmbeddedWebPath("/../secret")).toBeNull();
    expect(normalizeSafeEmbeddedWebPath("/assets/../index.html")).toBeNull();
    expect(normalizeSafeEmbeddedWebPath("/assets\\app.js")).toBeNull();
    expect(normalizeSafeEmbeddedWebPath("/assets//app.js")).toBeNull();
    expect(normalizeSafeEmbeddedWebPath("/assets/a\0b.js")).toBeNull();

    // Missing /index.html rejected
    expect(() =>
      createEmbeddedClientStore(
        {
          version: "0.1.0",
          assets: {
            "/assets/app.js": {
              assetKey: "daysplice:client/assets/app.js",
              contentType: "text/javascript; charset=utf-8",
              byteLength: 3,
            },
          },
        },
        () => Buffer.from("abc"),
      ),
    ).toThrow(/\/index\.html/);

    // Byte length mismatch rejected
    expect(() =>
      createEmbeddedClientStore(
        {
          version: "0.1.0",
          assets: {
            "/index.html": {
              assetKey: "daysplice:client/index.html",
              contentType: "text/html; charset=utf-8",
              byteLength: 999,
            },
          },
        },
        () => Buffer.from("short"),
      ),
    ).toThrow(/byte length mismatch/);

    // Unsafe traversal path in manifest rejected
    expect(() =>
      createEmbeddedClientStore(
        {
          version: "0.1.0",
          assets: {
            "/../escape.html": {
              assetKey: "daysplice:client/escape.html",
              contentType: "text/html; charset=utf-8",
              byteLength: 4,
            },
          },
        },
        () => Buffer.from("nope"),
      ),
    ).toThrow(/Invalid embedded client asset web path/);
  });

  it("serves embedded assets, SPA fallbacks, security headers, UI session cookies, 405, and 404 traversal rejection with zero disk files", async () => {
    const store = makeSyntheticEmbeddedStore();
    const nonExistentClientDir = "/nonexistent/daysplice/dist/client";
    const app = await createApp(
      resolveServerConfig({
        serveClient: true,
        clientDistDir: nonExistentClientDir,
        dataDir: harness.createTempDir(),
        reportingTimeZone: "UTC",
      }),
      {
        embeddedClient: store,
        timelineRepository: createInMemoryTimelineRepository(),
      },
    );

    try {
      const navHeaders = {
        host: "127.0.0.1:43110",
        accept: "text/html,application/xhtml+xml",
        "sec-fetch-site": "none",
        "sec-fetch-mode": "navigate",
        "sec-fetch-dest": "document",
      };

      // Top-level `/` serves embedded index.html with security headers and HttpOnly SameSite=Strict cookie
      const rootRes = await app.inject({ method: "GET", url: "/", headers: navHeaders });
      expect(rootRes.statusCode).toBe(200);
      expect(rootRes.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(rootRes.headers["x-content-type-options"]).toBe("nosniff");
      expect(rootRes.headers["cache-control"]).toBe("no-store");
      expect(rootRes.body).toContain("Daysplice Embedded");
      const setCookie = String(rootRes.headers["set-cookie"] ?? "");
      expect(setCookie).toContain("daysplice_ui_session=");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("SameSite=Strict");

      // HEAD / returns 200 with Content-Length and empty body
      const headRoot = await app.inject({ method: "HEAD", url: "/", headers: navHeaders });
      expect(headRoot.statusCode).toBe(200);
      expect(headRoot.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(Number(headRoot.headers["content-length"])).toBeGreaterThan(0);
      expect(headRoot.body).toBe("");

      // POST / returns 405 Method Not Allowed with Allow: GET, HEAD
      const postRoot = await app.inject({ method: "POST", url: "/", headers: navHeaders });
      expect(postRoot.statusCode).toBe(405);
      expect(postRoot.headers["allow"]).toBe("GET, HEAD");

      // SPA fallback routes (`/demo`, `/design`) serve embedded index.html with nosniff and no-store
      for (const spaPath of ["/demo", "/design", "/demo/week/2026-03-09", "/reports/custom/2026-03-10/2026-03-11"]) {
        const res = await app.inject({ method: "GET", url: spaPath, headers: navHeaders });
        expect(res.statusCode).toBe(200);
        expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
        expect(res.headers["x-content-type-options"]).toBe("nosniff");
        expect(res.headers["cache-control"]).toBe("no-store");
        expect(res.body).toContain("Daysplice Embedded");
      }

      // Cross-site, non-navigation, missing Sec-Fetch-*, or Authorization requests must NOT mint UI session cookie
      for (const untrustedHeaders of [
        { ...navHeaders, "sec-fetch-site": "cross-site" },
        { ...navHeaders, "sec-fetch-site": "same-site" },
        { ...navHeaders, "sec-fetch-mode": "cors" },
        { ...navHeaders, "sec-fetch-dest": "image" },
        { host: "127.0.0.1:43110", accept: "text/html" },
        { ...navHeaders, authorization: "Bearer dsp_mcp_placeholder_token_00000000000000" },
      ]) {
        const res = await app.inject({ method: "GET", url: "/demo", headers: untrustedHeaders });
        expect(res.statusCode).toBe(200);
        expect(res.headers["set-cookie"]).toBeUndefined();
      }

      // Embedded JS and CSS assets return proper MIME types and no Set-Cookie
      const jsRes = await app.inject({
        method: "GET",
        url: "/assets/app.js",
        headers: { host: "127.0.0.1:43110" },
      });
      expect(jsRes.statusCode).toBe(200);
      expect(jsRes.headers["content-type"]).toBe("text/javascript; charset=utf-8");
      expect(jsRes.headers["x-content-type-options"]).toBe("nosniff");
      expect(jsRes.headers["set-cookie"]).toBeUndefined();
      expect(jsRes.body).toContain("daysplice-embedded");

      // HEAD works with empty body and Content-Length
      const headRes = await app.inject({
        method: "HEAD",
        url: "/assets/app.css",
        headers: { host: "127.0.0.1:43110" },
      });
      expect(headRes.statusCode).toBe(200);
      expect(headRes.headers["content-type"]).toBe("text/css; charset=utf-8");
      expect(Number(headRes.headers["content-length"])).toBeGreaterThan(0);
      expect(headRes.body).toBe("");

      // Non-GET/HEAD on embedded asset returns 405 Method Not Allowed
      const postAsset = await app.inject({
        method: "POST",
        url: "/assets/app.js",
        headers: { host: "127.0.0.1:43110" },
      });
      expect(postAsset.statusCode).toBe(405);
      expect(postAsset.headers["allow"]).toBe("GET, HEAD");

      // Traversal paths, encoded backslashes/nulls, double slashes, asset subtrees, and unknown extensions return 404
      for (const badPath of [
        "/..%2fpackage.json",
        "/assets/..%2findex.html",
        "/assets/%2e%2e%2findex.html",
        "/%5cindex.html",
        "/assets/%5capp.js",
        "/assets/app%00.js",
        "//assets/app.js",
        "/%2e%2findex.html",
        "/assets",
        "/assets/missing.js/foo",
        "/missing.js",
        "http://127.0.0.1:43110/..%2fpackage.json",
      ]) {
        const res = await app.inject({ method: "GET", url: badPath, headers: navHeaders });
        expect(res.statusCode, `badPath=${badPath}`).toBe(404);
        expect(res.headers["set-cookie"]).toBeUndefined();
      }

      // Absolute-form URL with query string containing a slash still resolves to `/` (not `/missing.js`)
      const absQueryRoot = await app.inject({
        method: "GET",
        url: "http://127.0.0.1:43110?next=/missing.js",
        headers: navHeaders,
      });
      expect(absQueryRoot.statusCode).toBe(200);
      expect(absQueryRoot.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(absQueryRoot.body).toContain("Daysplice Embedded");

      // API routes remain strictly isolated and unaffected
      const healthRes = await app.inject({
        method: "GET",
        url: "/api/v1/health",
        headers: { host: "127.0.0.1:43110" },
      });
      expect(healthRes.statusCode).toBe(200);
      const missingApiRes = await app.inject({
        method: "GET",
        url: "/api/v1/does-not-exist",
        headers: { host: "127.0.0.1:43110" },
      });
      expect(missingApiRes.statusCode).toBe(404);
    } finally {
      await app.close();
    }
  });
});
