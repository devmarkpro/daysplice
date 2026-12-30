# Desktop portability review

This bounded architecture review evaluates standalone desktop distribution across macOS, Windows, and Linux after the read-only Day Review release (#6) and before committing to a SQLite driver in #8.

## Decision

1. **Continue local web delivery** (single-process loopback Fastify + React via `npm start`) through Milestones 02–06.
2. **Defer desktop shell selection and installer packaging.** No desktop prototype, chosen shell, or shipped installer is scheduled. Both Electron and Tauri remain viable later because the architectural boundaries stay intact.
3. **Isolate SQLite behind a repository interface in #8 and evaluate Node 26's built-in `node:sqlite` first.** On the pinned Node `26.15.0` LTS runtime, `node:sqlite` (`DatabaseSync` and `backup`) was checked locally and runs with zero experimental warnings, zero native C++ build toolchains, and zero per-ABI `.node` addon rebuilds across OS families. Keeping SQL, transactions, and migrations strictly inside a repository adapter (with an in-memory twin for tests) lets Daysplice use `node:sqlite`, switch to `better-sqlite3` + Drizzle ORM if needed, or later port the storage host to Rust without modifying React, contracts, or domain logic.

---

## 1. Audited portability boundaries

Every boundary required from Issue #1 was audited against the shipped Day Review release (`tests/boundaries/desktop-portability.test.tsx` and `tests/boundaries/portable-boundaries.test.ts`):

| Boundary | Current implementation | What is tested today |
| --- | --- | --- |
| **Pure time and interval calculations** | `src/domain/` (`tsconfig.domain.json`: ES2024, `types: []`, ESLint blocks packages/Node/DOM/`globalThis`) | Zero Node, DOM, Fastify, React, or DB imports; tested against 14 plain JSON vectors (`fixtures/contracts/interval-vectors.v1.json`) and native Node 26 `Temporal`. |
| **Versioned JSON wire contracts** | `src/contracts/` + `fixtures/contracts/*.v1.json` | Pure Zod schemas + plain JSON fixtures (`health`, `devices`, `device-activity`, `timeline`, `api-error`, `interval-vectors`) checked for JSON round-trip and schema invariants. |
| **Transport-agnostic React client** | `src/client/api/client.ts` (`DayspliceClient` over `ClientTransport`); direct `fetch` restricted by ESLint to `httpTransport.ts` | `<App />` (Day Review) mounted over an in-process Fastify `app.inject()` transport (modeling an IPC/command bridge) with all non-fake-upstream `fetch` calls rejected, plus local `createDemoClient()`. |
| **Injectable application data directory & config** | `src/server/config.ts` (`DAYSPLICE_DATA_DIR`, `DAYSPLICE_CONFIG_PATH`, `DAYSPLICE_CLIENT_DIST_DIR`, `port: 0`) | Tested with a temporary OS-style app-data directory outside an isolated synthetic working directory holding owner-only (`0600`) `config.json`, asserting no extra files are created in either directory. |
| **Decoupled service lifecycle & capture ownership** | `src/server/service.ts` (`start`/`stop`/`restart`) + injectable read-only `ActivityWatchAdapter` via `createDayspliceService(config, { activityWatchAdapter })` | Routes cannot import `service.ts` or `main.ts` (ESLint). Tested with a synthetic host-owned capture supervisor exercising start, pause, `service.restart()`, resume, and stop while keeping preserved history readable and blocking all non-service `fetch` traffic. Real OS process supervision is not built or tested in this review. |

**Gap closed during this review:** `createDayspliceService` now forwards optional `CreateAppOptions` (including `activityWatchAdapter`) to `createApp`, keeping read-adapter injection inside `DayspliceService` cleanly separate from any external host process supervisor.

---

## 2. Candidate comparison: Electron vs. Tauri

No desktop shell was prototyped in this review; packaging size, memory, and WebView behavior below are architectural assessments and estimates rather than measured builds.

| Dimension | Electron + Node Fastify service | Tauri + packaged Node sidecar | Tauri + Rust host |
| --- | --- | --- | --- |
| **What carries over directly** | React UI, `src/domain/`, `src/contracts/`, Fastify routes, storage adapter, MCP server. | React UI, `src/domain/`, `src/contracts/`, Fastify service (as bundled sidecar), MCP server. | React UI, `fixtures/contracts/*.v1.json` test vectors, and wire schemas only; server, interval engine, rules, persistence, and MCP must be ported to Rust. |
| **SQLite driver packaging (macOS, Windows, Linux)** | With built-in `node:sqlite`: zero native addon compilation once the chosen Electron version bundles a Node release shipping `node:sqlite` (unverified until a shell version is picked). With `better-sqlite3`: native C++ addon requires `@electron/rebuild` against Electron's custom V8 ABI per OS/arch (`darwin-arm64`, `darwin-x64`, `win32-x64`, `win32-arm64`, `linux-x64`, `linux-arm64`), plus signing the `.node` binary. | Bundling Node (`node:sqlite` or Node SEA) avoids C++ `.node` addon rebuilds; with `better-sqlite3`, the `.node` binary must be extracted outside the single executable and signed per target triple. Sidecar binary must be code-signed and bundled per architecture (`externalBin`). | `rusqlite` (`bundled` SQLite compiled statically into the Rust binary) or `sqlx`: cleanest native packaging with zero Node runtime, at the cost of maintaining a Rust rewrite of the service and domain layers. |
| **WebView rendering & interaction behavior** | Bundled Chromium (expected to stay closest to Playwright `chromium` CI across CSS Grid, `:focus-visible`, `<input type="date">`, pointer capture for #10/#12, and ECharts, though Electron-specific Chromium version lag remains unverified). | System WebView: WKWebView (macOS), Edge WebView2 (Windows), WebKitGTK (Linux). Requires testing timeline pointer capture, sticky week-grid scrolling, `<input type="date">`, focus outlines, and ECharts canvas/SVG on all three engines. | Same system WebView matrix as Tauri + sidecar. |
| **Background MCP availability (window closed)** | Main process can stay alive in system tray / menu bar hosting the single Fastify instance while `BrowserWindow` is closed, so stdio MCP clients keep talking to Fastify without a second SQLite writer. | Rust tray app must keep the Node sidecar alive when the WebView window closes, manage graceful shutdown on quit/OS logout, and avoid orphaned sidecar processes on crash. | Rust host owns SQLite and loopback HTTP/IPC directly in one tray daemon, avoiding sidecar supervision complexity. |
| **Estimated package size & memory (unmeasured)** | Largest (typically ~100–150 MB installer and higher idle RAM due to bundled Chromium + Node). | Medium (typically ~10 MB Tauri shell plus ~40–60 MB bundled Node sidecar; lower idle RAM when the WebView window is closed). | Smallest (typically ~8–15 MB installer and lowest memory footprint). |
| **Maintenance cost for one maintainer** | Lowest: one TypeScript codebase, one test suite, single browser engine family. | Medium: TypeScript codebase plus Rust Tauri glue, sidecar lifecycle supervision, and three WebView engines to test. | Highest: dual-runtime maintenance or full Rust port of interval reconstruction, rules, reports, persistence, and MCP. |

### Unverified risks (explicitly not prototyped in this review)

- **WebKitGTK on Linux Wayland/NVIDIA:** WebKitGTK GPU/DMA-BUF compositing bugs, font metric differences, and pointer-capture edge cases during cross-day timeline drag (#10/#12) have not been tested on real Linux Wayland desktops.
- **Electron Node/V8 version alignment with `node:sqlite` vs. `better-sqlite3`:** Electron releases lag upstream Node LTS minor versions; verifying exact `node:sqlite` availability or `@electron/rebuild` compatibility with Node 26 LTS features is deferred until a desktop shell is pursued.
- **Windows WebView2 offline bootstrap & ARM64 builds:** Preinstalled WebView2 availability on minimal Windows installs and Windows ARM64 packaging were not tested.
- **Tauri sidecar crash recovery:** Ensuring an abrupt Rust host termination never leaves an orphaned Node sidecar holding the SQLite lock or loopback port requires OS job-object / process-group testing (`JobObject` on Windows, `PR_SET_PDEATHSIG` on Linux, parent-pipe EOF watch on macOS).
- **MCP authentication UX when GUI is closed:** Human-in-the-loop UI approvals for MCP writes (#24/#25) need a clear notification/bring-to-front flow if the window is minimized to tray.

---

## 3. ActivityWatch lifecycle, privacy, signing, and redistribution

If a standalone desktop installer is built later, it must preserve existing user activity history and treat ActivityWatch as an independent local capture system:

### Existing-install detection, data isolation, and non-duplication
- **Detect both running and stopped installations:** Probe the configured loopback ActivityWatch endpoint (`http://127.0.0.1:5600/api/0/buckets/` or user-configured URL) first, AND inspect standard OS ActivityWatch application/data directories read-only before ever offering bundled capture. Never open or write an existing ActivityWatch SQLite database directly.
- **Isolate any managed profile to prevent silent import or migration:** Starting a bundled `aw-server-rust` against default ActivityWatch data paths when an existing installation is stopped can automatically import an existing Python database or upgrade an existing Rust SQLite schema in place (see [ActivityWatch migration docs](https://docs.activitywatch.net/en/latest/migrating.html)). Any opt-in Daysplice-managed ActivityWatch instance must therefore use an isolated Daysplice-owned profile/database directory and prohibit automatic adoption, import, or in-place migration of existing user ActivityWatch data.
- **Never start duplicate watchers:** If an existing `aw-server` or `aw-watcher-window`/`aw-watcher-afk` is detected (running or installed), default to reusing the user's installation read-only and keep bundled capture disabled unless the user explicitly opts into an isolated managed profile.
- **Preserve existing history:** Uninstalling or resetting Daysplice must never delete, migrate, or modify an existing ActivityWatch installation or its data directory.

### Opt-in capture, supervision, updates, rollback, and port conflicts
- **Explicit consent:** Bundled ActivityWatch management must be opt-in with plain-language disclosure of what window titles and idle status are captured locally.
- **Visible, pausable, removable:** Show capture status (Reusing existing install / Managed & running / Paused / Stopped) in the UI, allow pausing/stopping managed watchers cleanly without hiding or deleting previously captured history, and keep login-item startup strictly opt-in.
- **Migration-safe updates and rollback:** Keeping a previous executable alone cannot roll back an incompatible database schema migration. Before updating a managed ActivityWatch server, stop supervised processes gracefully (`SIGTERM` / Windows console signal with bounded timeout), check release schema-compatibility notes, and take a verified backup snapshot (using a supported backup/export method) of the managed database so rollback restores both binary and compatible database state. Always back up Daysplice's own SQLite database before running Daysplice schema migrations.
- **Port conflicts:** Bind Daysplice's local service to an ephemeral loopback port (`port: 0`) when hosted inside a desktop app (or user-configured loopback port in CLI/MCP mode). If ActivityWatch's default port (`5600`) is occupied by an existing or unknown process, surface a clear diagnostic instead of killing or overriding it.

### OS permissions and privacy prompts
- **macOS:** `aw-watcher-window` requires macOS Accessibility (and depending on macOS version/watcher, Automation/Screen Recording) permissions to read active window titles. Daysplice itself only reads loopback HTTP and should guide the user through macOS System Settings only if capture is missing or user-enabled. Register login items exclusively via user-approved `SMAppService`.
- **Windows:** Bind strictly to `127.0.0.1` so Windows Defender Firewall does not prompt for inbound network access. Sign installers and executables with Authenticode to avoid SmartScreen blocks.
- **Linux:** Document Wayland limitations clearly: `aw-watcher-window` works reliably on X11, while Wayland compositors (GNOME, KDE, Sway, Hyprland) require compositor-specific extensions or `aw-watcher-window-wayland`. Support `systemd --user` units as opt-in only and verify Flatpak/AppImage loopback IPC access.
- **Browser extensions (`aw-watcher-web`):** Never silently install browser extensions; link users to the official extension stores if they opt into website attribution (#14).

### Code signing, notarization, and component redistribution
- **Signing & notarization:**
  - macOS: Developer ID Application + Installer certificates, Hardened Runtime, Apple notarization, and signing every nested helper/sidecar/`.node` binary.
  - Windows: Authenticode signing (EV/OV or Azure Trusted Signing) for installer, main executable, and any sidecar/native DLLs.
  - Linux: Published SHA-256 checksums and signed release manifests (`.deb`, `.rpm`, AppImage, or Flatpak).
- **Redistribution and licensing checks before any bundled release:**
  - **ActivityWatch (`MPL-2.0`):** File-level copyleft. Supervising unmodified official binaries avoids relicensing Daysplice, but redistributing ActivityWatch binaries still requires shipping the MPL-2.0 license text, preserving copyright notices, and providing a clear pointer to the exact corresponding upstream source revision.
  - **Bundled runtime & UI dependencies:** Audit and generate a `THIRD_PARTY_NOTICES` bundle and SBOM covering Node.js (`MIT`), SQLite (`Public Domain`), React/Fastify/ECharts/Zod, and either Electron/Chromium (`MIT`/`BSD` + Chromium notices) or Tauri (`Apache-2.0`/`MIT`).
  - **ActivityWatch experimental Tauri distribution** remains a reference only. Embedding `aw-server` alone does not provide window/idle capture watchers or handle existing installations.

---

## 4. SQLite persistence (#8) and OS packaging implications

Implemented in **#8 (Persist manual entries and reversible timeline corrections)**:
1. **Driver selection (`node:sqlite`):** Daysplice uses Node 26 LTS (`26.15.0`) built-in `node:sqlite` (`DatabaseSync` and online `backup`) strictly inside `src/server/storage/sqliteRepository.ts` behind `TimelineStorageRepository` (`src/server/storage/repository.ts`), enforced by ESLint (`eslint.config.mjs`). The exact repository contract is verified against both `createInMemoryTimelineRepository()` and `createSqliteTimelineRepository()` (`tests/server/storage.repository.test.ts`). Zero native C++ dependencies (`better-sqlite3`, `node-gyp`) were added.
2. **Owner-only storage, migrations, and recovery:** `SqliteTimelineRepository` stores `daysplice.sqlite` (WAL mode, `synchronous = FULL`, `foreign_keys = ON`) and verified pre-migration snapshots (`backups/daysplice-pre-v<N>-<timestamp>-<hex>.sqlite`) under the injected `ServerConfig.dataDir`. Pending migrations against an existing database always run online `backup()` + `PRAGMA integrity_check` first and execute each migration inside `BEGIN IMMEDIATE` / `COMMIT` with rollback on error; `restoreSqliteBackup()` atomically restores a verified backup after removing stale `-wal`/`-shm` sidecars.
3. **Single-writer & UI session boundary:** Only the single loopback Fastify service opens SQLite. Browser mutations require an authenticated UI session (`HttpOnly; SameSite=Strict` cookie + `X-Daysplice-CSRF`), rejecting anonymous callers (`401`) and `Authorization` / MCP bearer tokens (`403`) even with a valid same-origin `Origin` header.

### Packaging implications across desktop OS families

| OS family | Driver & binary packaging | Owner-only data directory & permissions | Locking, WAL & backup recovery notes |
| --- | --- | --- | --- |
| **macOS** (`darwin-arm64`, `darwin-x64`) | Built-in `node:sqlite` eliminates `.node` addon builds and nested native binary signing/notarization. If Electron is selected later, confirm the chosen Electron release bundles a Node version shipping `node:sqlite` (otherwise swap only `src/server/storage/`). | Inject `dataDir` under `~/Library/Application Support/Daysplice`. POSIX `0700` on `dataDir`/`backups/` and `0600` on `.sqlite`, `-wal`, `-shm`, and backups are enforced automatically. | Keep `dataDir` on local APFS (avoid iCloud Drive synced folders) so SQLite WAL shared-memory locks and atomic backup renames stay reliable across restarts. |
| **Windows** (`win32-x64`, `win32-arm64`) | Built-in `node:sqlite` avoids MSVC Build Tools, Python/`node-gyp`, per-ABI `.node` rebuilds, and extra Authenticode DLL signing for both Node CLI/Tauri sidecar and compatible Electron builds. | POSIX `chmod` is skipped on `win32`; installers/launchers must inject `dataDir` under `%LOCALAPPDATA%\Daysplice` (which inherits per-user Windows NTFS ACLs restricted to the signed-in account and `SYSTEM`). | Windows holds mandatory file locks on open `.sqlite`, `-wal`, and `-shm` handles: ensure the single Fastify process closes cleanly (`service.stop()`) before `restoreSqliteBackup()` or upgrades, and use OS job objects (`JobObject`) if running as a Tauri sidecar. |
| **Linux** (`linux-x64`, `linux-arm64`) | Built-in `node:sqlite` eliminates `glibc`/`musl` C++ ABI rebuilds and distro-specific `libsqlite3` version drift when shipping a bundled Node runtime or sidecar. | Inject `dataDir` under `$XDG_DATA_HOME/daysplice` (`~/.local/share/daysplice`). POSIX `0700` on directories and `0600` on `.sqlite`, `-wal`, `-shm`, and backups are enforced automatically. | Keep `dataDir` on a local POSIX filesystem supporting WAL byte-range locks (avoid NFS/FUSE mounts without flock). Under Flatpak/AppImage, persist `dataDir` inside the sandboxed XDG data path so pre-migration backups survive app updates. |

**When to revisit a desktop shell:** Reopen shell selection only after Milestones 02–05 (editing, week view, projects/rules, and reports) are stable in local web delivery and real user friction with running Node/browser locally justifies maintaining OS signing, installers, and capture onboarding.
