import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

function normalizeHost(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? "";
  if (trimmed === "") {
    return "127.0.0.1";
  }
  return trimmed.replace(/^\[|\]$/g, "");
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

/**
 * Mirrors production's top-level HTML shell navigation cookie issuance during `npm run dev`
 * without ever injecting `x-daysplice-bootstrap` onto anonymous `POST /api/v1/session` API calls.
 */
function createDevUiSessionPlugin(apiBaseUrl: string, uiBootstrapSecret: string): Plugin {
  return {
    name: "daysplice-dev-ui-session",
    configureServer(server) {
      if (uiBootstrapSecret.length === 0) {
        return;
      }

      server.middlewares.use((req, res, next) => {
        const pathname = (req.url ?? "/").split("?")[0] ?? "/";
        const accept = req.headers.accept ?? "";
        const cookie = req.headers.cookie ?? "";
        const secFetchSite = req.headers["sec-fetch-site"];
        const secFetchMode = req.headers["sec-fetch-mode"];
        const secFetchDest = req.headers["sec-fetch-dest"];

        const isAllowedSite =
          typeof secFetchSite === "string" &&
          (secFetchSite.toLowerCase() === "same-origin" || secFetchSite.toLowerCase() === "none");
        const isAllowedMode =
          typeof secFetchMode === "string" && secFetchMode.toLowerCase() === "navigate";
        const isAllowedDest =
          typeof secFetchDest === "string" && secFetchDest.toLowerCase() === "document";
        const hasExtension = (pathname.split("/").pop() ?? "").includes(".");

        if (
          req.method !== "GET" ||
          pathname === "/design/controls" ||
          pathname === "/design/controls/" ||
          pathname === "/api" ||
          pathname.startsWith("/api/") ||
          pathname.startsWith("/@") ||
          hasExtension ||
          !accept.includes("text/html") ||
          !isAllowedSite ||
          !isAllowedMode ||
          !isAllowedDest ||
          req.headers.authorization !== undefined
        ) {
          next();
          return;
        }

        // Forward any existing cookie so valid sessions are reused without churning,
        // while stale cookies from an API --watch restart are transparently replaced.
        void fetch(`${apiBaseUrl}/api/v1/session`, {
          method: "POST",
          headers: {
            origin: apiBaseUrl,
            "x-daysplice-bootstrap": uiBootstrapSecret,
            ...(cookie.length > 0 ? { cookie } : {}),
          },
        })
          .then((apiRes) => {
            const setCookie = apiRes.headers.get("set-cookie");
            if (apiRes.ok && setCookie !== null) {
              res.setHeader("Set-Cookie", setCookie);
            }
          })
          .catch(() => {
            // Dev API server may still be restarting under --watch
          })
          .finally(() => {
            next();
          });
      });
    },
  };
}

export default defineConfig(({ command }) => {
  const baseConfig = {
    plugins: [react()],
    build: {
      outDir: "dist/client",
      emptyOutDir: true,
    },
  };

  if (command !== "serve") {
    return baseConfig;
  }

  const apiHost = normalizeHost(process.env["DAYSPLICE_HOST"]);
  const apiPort = parseDevPort("DAYSPLICE_PORT", process.env["DAYSPLICE_PORT"], 43110);
  const clientPort = parseDevPort(
    "DAYSPLICE_CLIENT_PORT",
    process.env["DAYSPLICE_CLIENT_PORT"],
    5173,
  );
  const apiBaseUrl = `http://${formatHostForUrl(apiHost)}:${String(apiPort)}`;
  const uiBootstrapSecret = process.env["DAYSPLICE_UI_BOOTSTRAP_SECRET"]?.trim() ?? "";

  return {
    ...baseConfig,
    plugins: [...baseConfig.plugins, createDevUiSessionPlugin(apiBaseUrl, uiBootstrapSecret)],
    server: {
      host: apiHost,
      port: clientPort,
      strictPort: true,
      proxy: {
        // Proxy only dashboard API routes during development
        "/api": {
          target: apiBaseUrl,
          changeOrigin: false,
        },
      },
    },
  };
});
