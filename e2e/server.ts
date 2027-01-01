import { expect, type Page } from "@playwright/test";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

interface RunningServer {
  readonly baseUrl: string;
  readonly dataDir: string;
  readonly stop: () => Promise<number | null>;
}

export interface StartBuiltServerOptions {
  readonly activityWatchUrl?: string;
  readonly reportingTimeZone?: string;
  readonly activityWatchApiKey?: string;
  readonly dataDir?: string;
  readonly iconUpstreamUrl?: string;
  readonly disableLocalAppIcons?: boolean;
  readonly pathEnv?: string;
  /** Reuse a port to restart the service under an open tab; 0 picks a free one. */
  readonly port?: number;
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

  const ownedTempDir =
    options.dataDir === undefined
      ? fs.mkdtempSync(path.join(os.tmpdir(), "daysplice-e2e-data-"))
      : null;
  const resolvedDataDir = options.dataDir ?? ownedTempDir ?? "";

  const cleanupOwnedTempDir = (): void => {
    if (ownedTempDir !== null) {
      fs.rmSync(ownedTempDir, { recursive: true, force: true });
    }
  };

  const env: NodeJS.ProcessEnv = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !key.startsWith("DAYSPLICE_AW_") &&
        !key.startsWith("DAYSPLICE_ICON_") &&
        !key.startsWith("DAYSPLICE_ICONS_") &&
        key !== "DAYSPLICE_UI_BOOTSTRAP_SECRET" &&
        key !== "DAYSPLICE_CONFIG_PATH",
    ),
  );

  env["DAYSPLICE_HOST"] = "127.0.0.1";
  env["DAYSPLICE_PORT"] = String(options.port ?? 0);
  env["DAYSPLICE_TIMEZONE"] = options.reportingTimeZone ?? "UTC";
  env["DAYSPLICE_AW_URL"] = options.activityWatchUrl ?? "http://127.0.0.1:1";
  env["DAYSPLICE_ICON_TEST_UPSTREAM_URL"] = options.iconUpstreamUrl ?? "http://127.0.0.1:1";
  env["DAYSPLICE_ICON_DISABLE_LOCAL_APPS"] = options.disableLocalAppIcons === false ? "0" : "1";
  env["DAYSPLICE_SERVE_CLIENT"] = "true";
  env["DAYSPLICE_DATA_DIR"] = resolvedDataDir;
  env["PATH"] = options.pathEnv ?? "";
  if (options.activityWatchApiKey !== undefined) {
    env["DAYSPLICE_AW_API_KEY"] = options.activityWatchApiKey;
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
        cleanupOwnedTempDir();
        reject(
          new Error(
            `Timed out waiting for Daysplice built server to listen.\nstdout:\n${stdoutBuffer}\nstderr:\n${stderrBuffer}`,
          ),
        );
      }
    }, 10_000);

    const stop = async (): Promise<number | null> => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGTERM");
      }
      const code = await exitPromise;
      cleanupOwnedTempDir();
      return code;
    };

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      stdoutBuffer += chunk;
      const match = /listening on (http:\/\/127\.0\.0\.1:\d+)/i.exec(stdoutBuffer);
      if (match?.[1] && !settled) {
        settled = true;
        clearTimeout(timeout);
        resolve({ baseUrl: match[1], dataDir: resolvedDataDir, stop });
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
        cleanupOwnedTempDir();
        reject(
          new Error(
            `Daysplice built server exited early with code ${String(code)}.\nstdout:\n${stdoutBuffer}\nstderr:\n${stderrBuffer}`,
          ),
        );
      }
    });
  });
}

export async function assertZeroOverflowAtWidths(
  page: Page,
  widths: readonly number[],
): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        ),
      )
      .toBe(0);
  }
}

export async function putRulesetWithSession(
  page: Page,
  baseUrl: string,
  rules: readonly Record<string, unknown>[],
  expectedRevision = 0,
): Promise<string> {
  const sessionRes = await page.request.get(`${baseUrl}/api/v1/session`);
  const { csrfToken } = (await sessionRes.json()) as { readonly csrfToken: string };
  const res = await page.request.put(`${baseUrl}/api/v1/edits/rules`, {
    headers: { Origin: baseUrl, "x-daysplice-csrf": csrfToken },
    data: { expectedRevision, rules },
  });
  expect(res.status()).toBe(200);
  return csrfToken;
}

export async function applyAppCategoryRules(
  page: Page,
  baseUrl: string,
  rules: readonly { readonly id: string; readonly name: string; readonly app: string; readonly categoryId: string }[],
): Promise<void> {
  await putRulesetWithSession(
    page,
    baseUrl,
    rules.map((r, priority) => ({
      id: r.id,
      name: r.name,
      enabled: true,
      priority,
      matchMode: "all",
      conditions: [{ field: "app", operator: "equals", value: r.app }],
      projectId: null,
      categoryId: r.categoryId,
    })),
  );
}
