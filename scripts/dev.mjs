import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import process from "node:process";

function parseDevPort(name, raw, fallback) {
  if (raw === undefined || raw.trim() === "") {
    return String(fallback);
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new RangeError(
      `Invalid ${name}="${raw}": development mode requires an integer port from 1 to 65535 (port 0 is not supported for the Vite dev proxy).`,
    );
  }
  return String(parsed);
}

const host = process.env["DAYSPLICE_HOST"]?.trim() || "127.0.0.1";
const apiPort = parseDevPort("DAYSPLICE_PORT", process.env["DAYSPLICE_PORT"], 43110);
const clientPort = parseDevPort("DAYSPLICE_CLIENT_PORT", process.env["DAYSPLICE_CLIENT_PORT"], 5173);

const uiBootstrapSecret =
  process.env["DAYSPLICE_UI_BOOTSTRAP_SECRET"]?.trim() || randomBytes(32).toString("base64url");

const env = {
  ...process.env,
  DAYSPLICE_HOST: host,
  DAYSPLICE_PORT: apiPort,
  DAYSPLICE_CLIENT_PORT: clientPort,
  DAYSPLICE_SERVE_CLIENT: "false",
  DAYSPLICE_UI_BOOTSTRAP_SECRET: uiBootstrapSecret,
};

const children = [
  spawn(process.execPath, ["--watch", "src/server/main.ts"], {
    stdio: "inherit",
    env,
  }),
  spawn(process.execPath, ["node_modules/vite/bin/vite.js"], {
    stdio: "inherit",
    env,
  }),
];

let shuttingDown = false;
let finalExitCode = 0;
let remaining = children.length;
let forceKillTimer = null;

function isChildAlive(child) {
  return child.exitCode === null && child.signalCode === null;
}

function shutdown(exitCode = 0) {
  if (shuttingDown) {
    if (exitCode !== 0 && finalExitCode === 0) {
      finalExitCode = exitCode;
    }
    return;
  }

  shuttingDown = true;
  finalExitCode = exitCode;

  for (const child of children) {
    if (isChildAlive(child)) {
      child.kill("SIGTERM");
    }
  }

  if (remaining === 0) {
    process.exit(finalExitCode);
  }

  forceKillTimer = setTimeout(() => {
    for (const child of children) {
      if (isChildAlive(child)) {
        child.kill("SIGKILL");
      }
    }
    process.exit(finalExitCode);
  }, 3000);
}

for (const child of children) {
  child.on("exit", (code, signal) => {
    remaining -= 1;

    if (!shuttingDown) {
      const exitCode = code ?? (signal ? 1 : 0);
      shutdown(exitCode);
      return;
    }

    if (remaining <= 0) {
      if (forceKillTimer !== null) {
        clearTimeout(forceKillTimer);
      }
      process.exit(finalExitCode);
    }
  });
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
