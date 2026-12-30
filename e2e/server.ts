import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

interface RunningServer {
  readonly baseUrl: string;
  readonly stop: () => Promise<number | null>;
}

export interface StartBuiltServerOptions {
  readonly activityWatchUrl?: string;
  readonly reportingTimeZone?: string;
  readonly activityWatchApiKey?: string;
  readonly dataDir?: string;
}

export function startBuiltLoopbackServer(
  options: StartBuiltServerOptions = {},
): Promise<RunningServer> {
  const serverEntry = path.resolve(process.cwd(), "dist/server/server/main.js");
  if (!fs.existsSync(serverEntry)) {
    throw new Error(
      `Built server entry not found at ${serverEntry}. Run "npm run build" before "npm run test:e2e".`,
    );
  }

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    DAYSPLICE_HOST: "127.0.0.1",
    DAYSPLICE_PORT: "0",
    DAYSPLICE_TIMEZONE: options.reportingTimeZone ?? "UTC",
    DAYSPLICE_AW_URL: options.activityWatchUrl ?? "http://127.0.0.1:1",
    DAYSPLICE_SERVE_CLIENT: "true",
  };
  if (options.activityWatchApiKey !== undefined) {
    env["DAYSPLICE_AW_API_KEY"] = options.activityWatchApiKey;
  } else {
    delete env["DAYSPLICE_AW_API_KEY"];
  }
  if (options.dataDir !== undefined) {
    env["DAYSPLICE_DATA_DIR"] = options.dataDir;
  }

  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(process.execPath, [serverEntry], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdoutBuffer = "";
    let stderrBuffer = "";
    let settled = false;

    const exitPromise = new Promise<number | null>((resolveExit) => {
      child.once("exit", (code) => resolveExit(code));
    });

    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
        reject(
          new Error(
            `Timed out waiting for Daysplice built server to listen.\nstdout:\n${stdoutBuffer}\nstderr:\n${stderrBuffer}`,
          ),
        );
      }
    }, 10_000);

    const stop = (): Promise<number | null> => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
      return exitPromise;
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      const match = /listening on (http:\/\/127\.0\.0\.1:\d+)/i.exec(stdoutBuffer);
      if (match?.[1] && !settled) {
        settled = true;
        clearTimeout(timeout);
        resolve({ baseUrl: match[1], stop });
      }
    });

    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk: string) => {
      stderrBuffer += chunk;
    });

    void exitPromise.then((code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        reject(
          new Error(
            `Daysplice built server exited early with code ${String(code)}.\nstdout:\n${stdoutBuffer}\nstderr:\n${stderrBuffer}`,
          ),
        );
      }
    });
  });
}
