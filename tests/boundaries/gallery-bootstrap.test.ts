import { randomUUID } from "node:crypto";
import { get } from "node:http";
import { afterEach, expect, it, vi } from "vitest";
import { createServer } from "vite";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("skips the development session request for gallery links but still bootstraps the app", async () => {
  const bootstrap = vi.fn(async () => new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", bootstrap);
  vi.stubEnv("DAYSPLICE_UI_BOOTSTRAP_SECRET", randomUUID());
  vi.stubEnv("DAYSPLICE_HOST", "127.0.0.1");
  vi.stubEnv("DAYSPLICE_PORT", "1");
  const server = await createServer({
    server: { port: 0, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    logLevel: "error",
  });
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("Missing development port");
    const open = (path: string) => new Promise<number | undefined>((resolve, reject) => {
      get(`http://127.0.0.1:${address.port}${path}`, {
        headers: { accept: "text/html", "sec-fetch-site": "none", "sec-fetch-mode": "navigate", "sec-fetch-dest": "document" },
      }, (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode));
        res.on("error", reject);
      }).on("error", reject);
    });
    expect(await open("/design/controls")).toBe(200);
    expect(await open("/design/controls?sample=quiet")).toBe(200);
    expect(await open("/design/controls/?sample=quiet")).toBe(200);
    expect(bootstrap).not.toHaveBeenCalled();
    expect(await open("/day")).toBe(200);
    expect(bootstrap).toHaveBeenCalledOnce();
  } finally {
    await server.close();
  }
});
