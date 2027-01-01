import { Buffer } from "node:buffer";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import type { Readable, Writable } from "node:stream";
import { AI_MAX_STDERR_BYTES, AI_MAX_STDOUT_BYTES } from "../../contracts/index.ts";

const WINDOWS_SHELL_SHIM_EXTENSIONS = new Set([
  ".cmd",
  ".bat",
  ".ps1",
  ".vbs",
  ".vbe",
  ".js",
  ".jse",
  ".wsf",
  ".wsh",
]);

const BASE_ALLOWED_ENV_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "LOGNAME",
  "SHELL",
  "LANG",
  "TMPDIR",
  "TMP",
  "TEMP",
  "NO_COLOR",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "NODE_EXTRA_CA_CERTS",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "USERPROFILE",
  "APPDATA",
  "LOCALAPPDATA",
  "SYSTEMROOT",
  "PATHEXT",
]);

const ALWAYS_STRIPPED_ENV_PREFIXES = ["DAYSPLICE_", "AW_", "ACTIVITYWATCH_"];

const DEFAULT_KILL_GRACE_MS = 3_000;

export function isWindowsShellShimPath(filePath: string): boolean {
  const ext = path.extname(filePath.trim()).toLowerCase();
  return WINDOWS_SHELL_SHIM_EXTENSIONS.has(ext);
}

export type ResolveCliExecutableResult =
  | {
      readonly ok: true;
      readonly executablePath: string;
      readonly source: "config" | "path";
    }
  | {
      readonly ok: false;
      readonly reason: "not-installed" | "windows-shim";
      readonly source: "config" | "path" | "missing";
      readonly shimPath?: string;
    };

function isExecutableRegularFile(candidatePath: string, platform: NodeJS.Platform): boolean {
  try {
    const stat = fs.statSync(candidatePath);
    if (!stat.isFile()) {
      return false;
    }
    if (platform !== "win32") {
      fs.accessSync(candidatePath, fs.constants.X_OK);
    }
    return true;
  } catch {
    return false;
  }
}

export function resolveCliExecutable(
  defaultBinaryName: string,
  configuredPath: string | null,
  options: {
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly platform?: NodeJS.Platform;
  } = {},
): ResolveCliExecutableResult {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;

  if (configuredPath !== null) {
    const trimmed = configuredPath.trim();
    if (trimmed.length === 0 || trimmed.includes("\0") || /[\r\n]/.test(trimmed)) {
      return { ok: false, reason: "not-installed", source: "config" };
    }
    if (isWindowsShellShimPath(trimmed)) {
      return { ok: false, reason: "windows-shim", source: "config", shimPath: trimmed };
    }
    const resolved = path.resolve(trimmed);
    if (!isExecutableRegularFile(resolved, platform)) {
      return { ok: false, reason: "not-installed", source: "config" };
    }
    return { ok: true, executablePath: resolved, source: "config" };
  }

  const rawPath = env["PATH"] ?? env["Path"] ?? "";
  const separator = platform === "win32" ? ";" : ":";
  const pathDirs = rawPath
    .split(separator)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);

  let foundShimPath: string | null = null;
  for (const dir of pathDirs) {
    if (platform === "win32") {
      const exeCandidate = path.resolve(path.join(dir, `${defaultBinaryName}.exe`));
      if (isExecutableRegularFile(exeCandidate, platform)) {
        return { ok: true, executablePath: exeCandidate, source: "path" };
      }
      const rawCandidate = path.resolve(path.join(dir, defaultBinaryName));
      if (
        !isWindowsShellShimPath(rawCandidate) &&
        isExecutableRegularFile(rawCandidate, platform)
      ) {
        return { ok: true, executablePath: rawCandidate, source: "path" };
      }
      for (const ext of [".cmd", ".bat", ".ps1"]) {
        const shimCandidate = path.resolve(path.join(dir, `${defaultBinaryName}${ext}`));
        try {
          if (fs.statSync(shimCandidate).isFile()) {
            foundShimPath ??= shimCandidate;
          }
        } catch {
          // ignore missing shim candidate
        }
      }
    } else {
      const candidate = path.resolve(path.join(dir, defaultBinaryName));
      if (isWindowsShellShimPath(candidate)) {
        foundShimPath ??= candidate;
        continue;
      }
      if (isExecutableRegularFile(candidate, platform)) {
        return { ok: true, executablePath: candidate, source: "path" };
      }
      for (const ext of [".cmd", ".bat", ".ps1"]) {
        const shimCandidate = path.resolve(path.join(dir, `${defaultBinaryName}${ext}`));
        try {
          if (fs.statSync(shimCandidate).isFile()) {
            foundShimPath ??= shimCandidate;
          }
        } catch {
          // ignore missing shim candidate
        }
      }
    }
  }

  if (foundShimPath !== null) {
    return { ok: false, reason: "windows-shim", source: "path", shimPath: foundShimPath };
  }
  return { ok: false, reason: "not-installed", source: "missing" };
}

function matchesAuthPattern(key: string, pattern: string | RegExp): boolean {
  if (typeof pattern === "string") {
    return key === pattern;
  }
  return pattern.test(key);
}

export function buildSanitizedCliEnv(
  sourceEnv: Readonly<Record<string, string | undefined>>,
  authEnvPatterns: readonly (string | RegExp)[],
): Record<string, string> {
  const sanitized: Record<string, string> = {};

  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value === undefined) {
      continue;
    }
    const upperKey = key.toUpperCase();
    if (ALWAYS_STRIPPED_ENV_PREFIXES.some((prefix) => upperKey.startsWith(prefix))) {
      continue;
    }
    const isBaseAllowed =
      BASE_ALLOWED_ENV_KEYS.has(key) ||
      BASE_ALLOWED_ENV_KEYS.has(upperKey) ||
      upperKey.startsWith("LC_");
    const isProviderAuthAllowed = authEnvPatterns.some((pattern) =>
      matchesAuthPattern(key, pattern),
    );
    if (isBaseAllowed || isProviderAuthAllowed) {
      sanitized[key] = value;
    }
  }

  sanitized["NO_COLOR"] = "1";
  sanitized["CI"] = "1";
  sanitized["TERM"] = "dumb";
  return sanitized;
}

/**
 * Fixed-cap ring buffer retaining only the last `maxBytes` of stderr text in memory
 * for internal error classification (never written verbatim to logs or API payloads).
 */
export class StderrRingBuffer {
  private readonly maxBytes: number;
  private buffer: Buffer = Buffer.alloc(0);

  constructor(maxBytes: number = AI_MAX_STDERR_BYTES) {
    this.maxBytes = Math.max(1, maxBytes);
  }

  append(chunk: Buffer): void {
    if (chunk.byteLength === 0) {
      return;
    }
    if (chunk.byteLength >= this.maxBytes) {
      this.buffer = Buffer.from(chunk.subarray(chunk.byteLength - this.maxBytes));
      return;
    }
    const combined = Buffer.concat([this.buffer, chunk]);
    this.buffer =
      combined.byteLength > this.maxBytes
        ? Buffer.from(combined.subarray(combined.byteLength - this.maxBytes))
        : combined;
  }

  toUtf8(): string {
    return this.buffer.toString("utf8");
  }

  get byteLength(): number {
    return this.buffer.byteLength;
  }
}

export type CliTerminationReason =
  | "completed"
  | "timeout"
  | "cancelled"
  | "output-too-large"
  | "policy-violation"
  | "spawn-error";

export interface PreparedCliIoFiles {
  readonly args: readonly string[];
  readonly stdinText?: string;
  readonly outputFilePath?: string;
}

export interface RunHardenedCliProcessOptions {
  readonly executablePath: string;
  readonly prepare: (context: {
    readonly emptyCwd: string;
    readonly ioDir: string;
  }) => PreparedCliIoFiles;
  readonly authEnvPatterns: readonly (string | RegExp)[];
  readonly timeoutMs: number;
  readonly maxStdoutBytes?: number;
  readonly maxStderrBytes?: number;
  readonly killGraceMs?: number;
  readonly signal?: AbortSignal;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly platform?: NodeJS.Platform;
  readonly onStdoutLine?: (line: string) => "ok" | "policy-violation";
}

export interface RunHardenedCliProcessResult {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly outputFileText: string | null;
  readonly stderrForClassification: string;
  readonly durationMs: number;
  readonly terminationReason: CliTerminationReason;
  readonly spawnErrorCode?: string;
}

function createOwnerOnlyTempDir(prefix: string, platform: NodeJS.Platform): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  if (platform !== "win32") {
    fs.chmodSync(dir, 0o700);
  }
  return dir;
}

function removeDirQuietly(dirPath: string): void {
  try {
    fs.rmSync(dirPath, { recursive: true, force: true });
  } catch {
    // Best-effort temp cleanup
  }
}

function isPosixProcessGroupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (error: unknown) {
    const code =
      typeof error === "object" && error !== null && "code" in error
        ? String((error as { readonly code: unknown }).code)
        : "";
    return code !== "ESRCH";
  }
}

function killWindowsProcessTree(pid: number, force: boolean): void {
  const systemRoot = process.env["SYSTEMROOT"] ?? "C:\\Windows";
  const taskkillPath = path.win32.join(systemRoot, "System32", "taskkill.exe");
  const args = force ? ["/PID", String(pid), "/T", "/F"] : ["/PID", String(pid), "/T"];
  try {
    const killer = spawn(taskkillPath, args, {
      shell: false,
      windowsHide: true,
      stdio: "ignore",
    });
    killer.on("error", () => {
      // Fallback handled by direct child.kill()
    });
  } catch {
    // Ignore if taskkill is unavailable
  }
}

function terminateChildProcessGroup(
  child: ChildProcessByStdio<Writable, Readable, Readable>,
  platform: NodeJS.Platform,
  signal: "SIGTERM" | "SIGKILL",
): void {
  const pid = child.pid;
  if (pid === undefined) {
    return;
  }
  if (platform !== "win32") {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // Fallback to direct child signal if process group already exited
    }
  } else {
    killWindowsProcessTree(pid, signal === "SIGKILL");
  }
  try {
    child.kill(signal);
  } catch {
    // Process already exited
  }
}

async function ensureProcessGroupStopped(
  pid: number | undefined,
  platform: NodeJS.Platform,
  killGraceMs: number,
): Promise<void> {
  if (pid === undefined || platform === "win32") {
    return;
  }
  if (!isPosixProcessGroupAlive(pid)) {
    return;
  }

  const deadline = Date.now() + killGraceMs;
  while (Date.now() < deadline) {
    if (!isPosixProcessGroupAlive(pid)) {
      return;
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 25);
      timer.unref?.();
    });
  }

  if (isPosixProcessGroupAlive(pid)) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Process group already exited
    }
    // Wait briefly for OS to reap the SIGKILLed group before deleting temp dirs
    const reapDeadline = Date.now() + 250;
    while (Date.now() < reapDeadline && isPosixProcessGroupAlive(pid)) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, 20);
        timer.unref?.();
      });
    }
  }
}

export async function runHardenedCliProcess(
  options: RunHardenedCliProcessOptions,
): Promise<RunHardenedCliProcessResult> {
  const startedAt = Date.now();
  const platform = options.platform ?? process.platform;
  const maxStdoutBytes = options.maxStdoutBytes ?? AI_MAX_STDOUT_BYTES;
  const maxStderrBytes = options.maxStderrBytes ?? AI_MAX_STDERR_BYTES;
  const killGraceMs = options.killGraceMs ?? DEFAULT_KILL_GRACE_MS;

  if (options.signal?.aborted) {
    return {
      exitCode: null,
      signal: null,
      stdout: "",
      outputFileText: null,
      stderrForClassification: "",
      durationMs: 0,
      terminationReason: "cancelled",
    };
  }

  if (isWindowsShellShimPath(options.executablePath)) {
    return {
      exitCode: null,
      signal: null,
      stdout: "",
      outputFileText: null,
      stderrForClassification: "Refused Windows shell shim executable.",
      durationMs: 0,
      terminationReason: "spawn-error",
      spawnErrorCode: "WINDOWS_SHIM",
    };
  }

  const emptyCwd = createOwnerOnlyTempDir("daysplice-ai-cwd-", platform);
  const ioDir = createOwnerOnlyTempDir("daysplice-ai-io-", platform);

  try {
    const prepared = options.prepare({ emptyCwd, ioDir });
    const env = buildSanitizedCliEnv(options.env ?? process.env, options.authEnvPatterns);

    return await new Promise<RunHardenedCliProcessResult>((resolve) => {
      let settled = false;
      let terminationReason: CliTerminationReason = "completed";
      let spawnErrorCode: string | undefined;
      let killEscalationTimer: ReturnType<typeof setTimeout> | undefined;
      let timeoutTimer: ReturnType<typeof setTimeout> | undefined;
      let terminating = false;

      const stdoutChunks: Buffer[] = [];
      let stdoutByteCount = 0;
      let lineRemainder = "";
      const stderrRing = new StderrRingBuffer(maxStderrBytes);

      const child = spawn(options.executablePath, [...prepared.args], {
        cwd: emptyCwd,
        env,
        shell: false,
        detached: platform !== "win32",
        stdio: ["pipe", "pipe", "pipe"],
      });

      const triggerTerminate = (reason: Exclude<CliTerminationReason, "completed" | "spawn-error">) => {
        if (terminating) {
          return;
        }
        terminating = true;
        terminationReason = reason;
        terminateChildProcessGroup(child, platform, "SIGTERM");
        killEscalationTimer = setTimeout(() => {
          terminateChildProcessGroup(child, platform, "SIGKILL");
        }, killGraceMs);
        killEscalationTimer.unref?.();
      };

      const onAbort = () => {
        triggerTerminate("cancelled");
      };
      options.signal?.addEventListener("abort", onAbort, { once: true });

      timeoutTimer = setTimeout(() => {
        triggerTerminate("timeout");
      }, options.timeoutMs);
      timeoutTimer.unref?.();

      const cleanupTimers = () => {
        if (timeoutTimer !== undefined) {
          clearTimeout(timeoutTimer);
          timeoutTimer = undefined;
        }
        if (killEscalationTimer !== undefined) {
          clearTimeout(killEscalationTimer);
          killEscalationTimer = undefined;
        }
        options.signal?.removeEventListener("abort", onAbort);
      };

      const finish = (exitCode: number | null, exitSignal: NodeJS.Signals | null) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanupTimers();

        const finalize = async () => {
          if (terminating) {
            await ensureProcessGroupStopped(child.pid, platform, killGraceMs);
          }

          // Check any trailing partial stdout line for policy violation before returning output
          if (
            terminationReason === "completed" &&
            options.onStdoutLine !== undefined &&
            lineRemainder.trim().length > 0
          ) {
            if (options.onStdoutLine(lineRemainder) === "policy-violation") {
              terminationReason = "policy-violation";
            }
          }

          const discardOutput =
            terminationReason === "output-too-large" ||
            terminationReason === "policy-violation" ||
            terminationReason === "cancelled" ||
            terminationReason === "timeout";

          let outputFileText: string | null = null;
          if (!discardOutput && prepared.outputFilePath !== undefined) {
            try {
              const stat = fs.statSync(prepared.outputFilePath);
              if (stat.isFile()) {
                if (stat.size > maxStdoutBytes) {
                  terminationReason = "output-too-large";
                } else {
                  outputFileText = fs.readFileSync(prepared.outputFilePath, "utf8");
                }
              }
            } catch {
              outputFileText = null;
            }
          }

          const finalStdout =
            discardOutput || terminationReason === "output-too-large"
              ? ""
              : Buffer.concat(stdoutChunks, stdoutByteCount).toString("utf8");

          resolve({
            exitCode,
            signal: exitSignal,
            stdout: finalStdout,
            outputFileText: terminationReason === "output-too-large" ? null : outputFileText,
            stderrForClassification: stderrRing.toUtf8(),
            durationMs: Math.max(0, Date.now() - startedAt),
            terminationReason,
            ...(spawnErrorCode !== undefined ? { spawnErrorCode } : {}),
          });
        };

        void finalize();
      };

      child.stdin.on("error", () => {
        // Ignore EPIPE when child exits before consuming stdin
      });

      child.stdout.on("data", (rawChunk: Buffer | string) => {
        if (terminating) {
          return;
        }
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk, "utf8");
        stdoutByteCount += chunk.byteLength;
        if (stdoutByteCount > maxStdoutBytes) {
          stdoutChunks.length = 0;
          triggerTerminate("output-too-large");
          return;
        }
        stdoutChunks.push(chunk);

        if (options.onStdoutLine !== undefined) {
          lineRemainder += chunk.toString("utf8");
          let newlineIndex = lineRemainder.indexOf("\n");
          while (newlineIndex >= 0) {
            const line = lineRemainder.slice(0, newlineIndex);
            lineRemainder = lineRemainder.slice(newlineIndex + 1);
            if (line.trim().length > 0 && options.onStdoutLine(line) === "policy-violation") {
              stdoutChunks.length = 0;
              triggerTerminate("policy-violation");
              return;
            }
            newlineIndex = lineRemainder.indexOf("\n");
          }
        }
      });

      child.stderr.on("data", (rawChunk: Buffer | string) => {
        const chunk = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(rawChunk, "utf8");
        stderrRing.append(chunk);
      });

      child.on("error", (error: NodeJS.ErrnoException) => {
        if (!terminating) {
          terminationReason = "spawn-error";
          spawnErrorCode = typeof error.code === "string" ? error.code : "SPAWN_ERROR";
        }
        finish(null, null);
      });

      child.on("close", (code, exitSignal) => {
        finish(code, exitSignal);
      });

      // Deliver prompt strictly over stdin and close EOF immediately
      if (prepared.stdinText !== undefined && prepared.stdinText.length > 0) {
        child.stdin.end(prepared.stdinText, "utf8");
      } else {
        child.stdin.end();
      }
    });
  } finally {
    removeDirQuietly(emptyCwd);
    removeDirQuietly(ioDir);
  }
}
