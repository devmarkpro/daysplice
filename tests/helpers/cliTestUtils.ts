import { execFile, spawn, type ChildProcess } from "node:child_process";
import process from "node:process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export function buildCleanCliEnv(
  extraEnv?: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !key.startsWith("DAYSPLICE_")) {
      clean[key] = value;
    }
  }
  if (extraEnv !== undefined) {
    for (const [key, value] of Object.entries(extraEnv)) {
      if (value !== undefined) {
        clean[key] = value;
      }
    }
  }
  return clean;
}

export async function execCliCommand(
  executable: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Readonly<Record<string, string | undefined>> },
): Promise<{ readonly exitCode: number; readonly stdout: string; readonly stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(executable, [...args], {
      cwd: options.cwd,
      env: buildCleanCliEnv(options.env),
      timeout: 15_000,
    });
    return { exitCode: 0, stdout, stderr };
  } catch (error: unknown) {
    const err = error as {
      readonly code?: number;
      readonly stdout?: string;
      readonly stderr?: string;
    };
    return {
      exitCode: typeof err.code === "number" ? err.code : 1,
      stdout: err.stdout ?? "",
      stderr: err.stderr ?? "",
    };
  }
}

export async function spawnCliServe(
  executable: string,
  args: readonly string[],
  options: { readonly cwd: string; readonly env?: Readonly<Record<string, string | undefined>> },
): Promise<{
  readonly child: ChildProcess;
  readonly baseUrl: string;
  readonly stopAndWait: () => Promise<{
    readonly code: number | null;
    readonly signal: NodeJS.Signals | null;
  }>;
}> {
  const child = spawn(executable, [...args], {
    cwd: options.cwd,
    env: buildCleanCliEnv(options.env),
    stdio: ["ignore", "pipe", "pipe"],
  });

  try {
    const baseUrl = await new Promise<string>((resolve, reject) => {
      let stdout = "";
      let stderr = "";
      const timer = setTimeout(() => {
        reject(new Error(`Timed out waiting for daysplice serve. stdout=${stdout} stderr=${stderr}`));
      }, 15_000);

      child.stdout?.on("data", (chunk: Buffer) => {
        stdout += chunk.toString("utf8");
        const match = /listening on (http:\/\/[^\s]+)/.exec(stdout);
        if (match?.[1] !== undefined) {
          clearTimeout(timer);
          resolve(match[1]);
        }
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        reject(new Error(`daysplice serve exited early (${String(code)}): ${stderr}`));
      });
    });

    const stopAndWait = () =>
      new Promise<{ readonly code: number | null; readonly signal: NodeJS.Signals | null }>(
        (resolve) => {
          child.once("exit", (code, signal) => resolve({ code, signal }));
          child.kill("SIGTERM");
        },
      );

    return { child, baseUrl, stopAndWait };
  } catch (error) {
    if (child.exitCode === null) {
      child.kill("SIGKILL");
    }
    throw error;
  }
}
