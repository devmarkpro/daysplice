import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

function normalizeHost(raw: string): string {
  return raw.trim().replace(/^\[|\]$/g, "");
}

function formatHostForUrl(host: string): string {
  return host.includes(":") ? `[${host}]` : host;
}

const apiHost = normalizeHost(process.env["DAYSPLICE_HOST"] ?? "127.0.0.1");
const apiPort = Number(process.env["DAYSPLICE_PORT"] ?? "43110");
const clientPort = Number(process.env["DAYSPLICE_CLIENT_PORT"] ?? "5173");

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
