# Design: Cached app and website icons (#116)

## Key Decisions

### 1. Strict Privacy & SSRF Firewall
- The browser **never** talks to third-party icon origins. Every `<img>` points strictly to loopback `/api/v1/icons/site/:domain?v=<cacheVersion>` or `/api/v1/icons/app/:appKey?v=<cacheVersion>`.
- Only `src/server/icons/fetcher.ts` may perform outbound icon HTTPS requests (enforced by ESLint alongside `src/server/activitywatch/adapter.ts`).
- Before any outbound request:
  1. `settings.icons.enabled` and `settings.icons.fetchOnline` (default `true`, configurable off in Settings or `daysplice config set icons.fetchOnline false`) are re-read immediately before each outbound fetch and must both be `true`.
  2. Target domain must pass `normalizePublicIconHost`: rejects schemes, paths, queries, fragments, ports, credentials, IPv4/IPv6 literals, single-label hosts, `localhost`, and private/reserved/test/special-use suffixes (`.local`, `.internal`, `.lan`, `.corp`, `.home`, `.arpa`, `.test`, `.example`, `.invalid`, `.intranet`, `.private`, `.workgroup`, `.onion`, `.alt`).
  3. Unknown app names are **never** guessed as `<app>.com` — only own properties of `CURATED_APP_ICON_DOMAINS` may fall back to an online domain lookup after local OS app icon extraction misses.
  4. DNS resolution (`dns.promises.lookup(..., { all: true, verbatim: true })`) runs inside the shared 5-second request deadline, verifies **every** returned IPv4/IPv6 address fails `isPrivateIpAddress`, and **pins the socket connection** via a custom `lookup` callback (preserving `servername` for TLS verification) with zero second DNS lookup and manual redirect re-validation on up to 2 hops.
  5. Payloads are bounded to `<= 64 KiB` (65,536 bytes), shared 5-second deadline, strict raster `Content-Type` (`image/png`, `image/x-icon`, `image/vnd.microsoft.icon`, `image/webp`), AND binary magic-byte verification (`detectAllowedRasterIconMime`), rejecting raw SVG and spoofed MIME types; stream/transport failures fall back cleanly to the next configured provider.

### 2. Layered Resolution & Bounded Disk Cache
1. **Local OS app icon extraction (zero network):** On macOS, safely inspects standard application bundle directories (`/Applications`, `/System/Applications`, `/System/Applications/Utilities`, `~/Applications`) for a matching `.app` bundle, reads `CFBundleIconFile`, converts `.icns` to a 64×64 PNG via `/usr/bin/sips` (`execFile` with `shell: false`, 3s timeout), validates PNG magic bytes and `<= 64 KiB`, and caches it locally (`origin: "local-os"`). Injectable/disabled in unit tests so tests stay deterministic and never touch real host apps.
2. **Owner-only LRU disk cache (`<dataDir>/icon-cache/`):** Mode `0700` directory, `0600` atomic `index.json` + `<sha256>.bin` files (symlink-safe via `src/server/configStore.ts`). Caps at 500 positive entries and 25 MiB total bytes (evicting least-recently-used entries), 30-day positive TTL, and 24-hour negative-miss TTL so offline/dead domains never spam requests. Syncs `index.json` on disk signature change so CLI `daysplice icons refresh|clear` updates a running `daysplice serve` cleanly.
3. **Opt-in online provider fetch:** `duckduckgo` (`https://icons.duckduckgo.com/ip3/<domain>.ico`), `google` (`https://www.google.com/s2/favicons?domain=<domain>&sz=64`), or `auto` (DuckDuckGo then Google fallback). In-flight requests for the same `(kind, key)` are deduplicated.

### 3. Headers, Auth, and Cache Busting
- Image routes (`GET /api/v1/icons/site/:domain`, `GET /api/v1/icons/app/:appKey`) serve strictly over loopback with `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and `Content-Security-Policy: default-src 'none'; sandbox`, rejecting MCP tokens (`403`) and cross-site requests (`403`).
- Cache management routes (`GET /api/v1/icons/cache`, `POST /api/v1/icons/cache/refresh`, `DELETE /api/v1/icons/cache`) require an authenticated UI session (`401` anonymous, `403` MCP), plus `preParsing` CSRF and same-origin `Origin` checks on `POST`/`DELETE`.
- Every refresh or clear increments `cacheVersion`, which `<ToolIcon>` appends as `?v=<cacheVersion>` so updated icons reload in the browser immediately without a hard reload.

### 4. Dark-Theme Legibility & Zero-Network Demo
- `<ToolIcon>` renders fixed-size (`18px` default, `16px` compact) decorative icons (`alt=""`) with zero layout shift. When an external raster `<img>` loads, it sits on `--ds-icon-plate` (a soft light-neutral backing plate on dark surfaces and subtle frame on light surfaces) so dark monochrome logos remain clearly legible in dark mode.
- In `/demo`, `<ToolIcon>` never constructs `/api/v1/icons/*` URLs; it renders strictly local bundled geometric icons or `toolIdentity.ts` glyphs with zero network calls, while `/demo/settings` exercises cache stats, Refresh, and Clear against in-memory Demo state.
