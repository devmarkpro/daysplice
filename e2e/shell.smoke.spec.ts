import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

interface RunningServer {
  readonly baseUrl: string;
  readonly stop: () => Promise<number | null>;
}

function startBuiltLoopbackServer(): Promise<RunningServer> {
  const serverEntry = path.resolve(process.cwd(), "dist/server/server/main.js");
  if (!fs.existsSync(serverEntry)) {
    throw new Error(
      `Built server entry not found at ${serverEntry}. Run "npm run build" before "npm run test:e2e".`,
    );
  }

  return new Promise((resolve, reject) => {
    const child: ChildProcess = spawn(process.execPath, [serverEntry], {
      env: {
        ...process.env,
        DAYSPLICE_HOST: "127.0.0.1",
        DAYSPLICE_PORT: "0",
        DAYSPLICE_TIMEZONE: "UTC",
        DAYSPLICE_AW_URL: "http://127.0.0.1:1",
        DAYSPLICE_SERVE_CLIENT: "true",
      },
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

test("built single-process loopback shell renders and checks health without ActivityWatch", async ({
  page,
}) => {
  const server = await startBuiltLoopbackServer();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") {
      consoleErrors.push(message.text());
    }
  });
  page.on("pageerror", (error) => {
    pageErrors.push(error.message);
  });

  try {
    const healthResponsePromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/v1/health") && response.request().method() === "GET",
    );

    const pageResponse = await page.goto(server.baseUrl);
    expect(pageResponse?.headers()["cache-control"]).toBe("no-store");

    const healthResponse = await healthResponsePromise;
    expect(healthResponse.status()).toBe(200);
    expect(healthResponse.headers()["cache-control"]).toBe("no-store");

    await expect(page.getByRole("heading", { name: "Daysplice", level: 1 })).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Ready");
    await expect(page.getByText("v1.0")).toBeVisible();
    await expect(page.getByText("UTC")).toBeVisible();
    await expect(page.getByText("Not contacted")).toBeVisible();

    const refreshButton = page.getByRole("button", { name: "Refresh status" });
    await refreshButton.focus();
    await expect(refreshButton).toBeFocused();

    const refreshResponsePromise = page.waitForResponse(
      (response) => response.url().endsWith("/api/v1/health") && response.request().method() === "GET",
    );
    await page.keyboard.press("Enter");
    const refreshResponse = await refreshResponsePromise;
    expect(refreshResponse.status()).toBe(200);
    expect(refreshResponse.headers()["cache-control"]).toBe("no-store");
    await expect(page.getByRole("status")).toHaveText("Ready");

    // Verify no horizontal overflow at narrow effective width (390px at 200% zoom = 195px)
    await page.setViewportSize({ width: 195, height: 640 });
    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasOverflow).toBe(false);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  } finally {
    const exitCode = await server.stop();
    expect(exitCode).toBe(0);
  }
});
