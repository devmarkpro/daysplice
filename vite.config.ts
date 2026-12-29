import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

function normalizeHost(raw: string): string {
  return raw.trim().replace(/^\[|\]$/g, "");
}

function formatHostForUrl(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}

function parseDevPort(name: string, raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new RangeError(
      `Invalid ${name}="${raw}": development mode requires an integer port from 1 to 65535 (port 0 is not supported for the Vite dev proxy).`,
    );
  }
  return parsed;
}

const apiHost = normalizeHost(process.env["DAYSPLICE_HOST"] ?? "127.0.0.1");
const apiPort = parseDevPort("DAYSPLICE_PORT", process.env["DAYSPLICE_PORT"], 43110);
const clientPort = parseDevPort("DAYSPLICE_CLIENT_PORT", process.env["DAYSPLICE_CLIENT_PORT"], 5173);

export default defineConfig({
  plugins: [react()],
  server: {
    host: apiHost,
    port: clientPort,
    strictPort: true,
    proxy: {
      // Proxy only dashboard API routes during development
      "/api": {
        target: `http://${formatHostForUrl(apiHost)}:${String(apiPort)}`,
        changeOrigin: false,
      },
    },
  },
  build: {
    outDir: "dist/client",
    emptyOutDir: true,
  },
});
