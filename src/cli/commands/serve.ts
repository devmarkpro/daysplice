import process from "node:process";
import { assertValidReportingTimeZone } from "../../domain/index.ts";
import {
  assertLoopbackActivityWatchUrl,
  assertLoopbackHost,
  resolveServerConfig,
  type ServerConfigOverrides,
} from "../../server/config.ts";
import { createDayspliceService } from "../../server/service.ts";
import {
  CliUsageError,
  getBooleanOption,
  getIntOption,
  getStringOption,
  nonEmptyString,
  resolveCommandDataPaths,
  type CliIo,
} from "../context.ts";
import type { ParsedOptionValue } from "../parser.ts";

const SHUTDOWN_TIMEOUT_MS = 5_000;

export async function runServeCommand(
  options: Readonly<Record<string, ParsedOptionValue>>,
  io: CliIo,
): Promise<number> {
  const noServeClient = getBooleanOption(options, "no-serve-client");
  const openFlag = getBooleanOption(options, "open");
  const demoFlag = getBooleanOption(options, "demo");
  const quiet = getBooleanOption(options, "quiet");

  if (demoFlag && noServeClient) {
    throw new CliUsageError('Option "--demo" cannot be combined with "--no-serve-client".');
  }

  const host = nonEmptyString(getStringOption(options, "host"));
  const port = getIntOption(options, "port");
  const awUrl = nonEmptyString(getStringOption(options, "aw-url"));
  const timezone = nonEmptyString(getStringOption(options, "timezone"));
  const proposalTtl = getIntOption(options, "proposal-ttl");

  // Validate explicit CLI arguments before touching local data paths or config.json
  try {
    if (host !== undefined) {
      assertLoopbackHost(host);
    }
    if (awUrl !== undefined) {
      assertLoopbackActivityWatchUrl(awUrl);
    }
    if (timezone !== undefined) {
      assertValidReportingTimeZone(timezone);
    }
  } catch (error: unknown) {
    throw new CliUsageError(error instanceof Error ? error.message : String(error));
  }

  const { dataDir, explicitConfigPath, inspected } = resolveCommandDataPaths(options, io);
  if (inspected.dataDirIsSymlink) {
    throw new Error(`Data directory "${inspected.dataDir}" must not be a symbolic link.`);
  }

  const overrides: ServerConfigOverrides = {
    dataDir,
    ...(explicitConfigPath !== undefined ? { localConfigPath: explicitConfigPath } : {}),
    ...(host !== undefined ? { host } : {}),
    ...(port !== undefined ? { port } : {}),
    ...(awUrl !== undefined ? { activityWatchUrl: awUrl } : {}),
    ...(timezone !== undefined ? { reportingTimeZone: timezone } : {}),
    ...(noServeClient ? { serveClient: false } : {}),
    ...(proposalTtl !== undefined ? { mcpProposalTtlMs: proposalTtl } : {}),
    ...(quiet ? { logger: false } : {}),
  };

  const config = resolveServerConfig(overrides, io.env, io.cwd);
  const service = createDayspliceService(config);
  const address = await service.start();
  const browserUrl = demoFlag ? `${address.baseUrl}/demo` : address.baseUrl;

  if (!quiet) {
    const demoNote = demoFlag ? ` (demo: ${browserUrl})` : "";
    io.writeStdout(
      `Daysplice local service listening on ${address.baseUrl}${demoNote} (reporting timezone: ${config.reportingTimeZone}, data: ${config.dataDir})\n`,
    );
  }

  if (openFlag) {
    const launched = await io.openBrowser(browserUrl);
    if (!launched.launched && launched.error !== undefined) {
      io.writeStderr(`Could not open browser automatically: ${launched.error}\n`);
    }
  }

  return new Promise<number>((resolve) => {
    let shuttingDown = false;
    const onSigint = () => {
      void shutdown("SIGINT");
    };
    const onSigterm = () => {
      void shutdown("SIGTERM");
    };

    const cleanupListeners = (): void => {
      process.off("SIGINT", onSigint);
      process.off("SIGTERM", onSigterm);
    };

    const shutdown = async (signal: "SIGINT" | "SIGTERM"): Promise<void> => {
      if (shuttingDown) {
        io.writeStderr(`Received second ${signal}; forcing immediate exit.\n`);
        cleanupListeners();
        resolve(signal === "SIGINT" ? 130 : 143);
        return;
      }

      shuttingDown = true;
      if (!quiet) {
        io.writeStdout(`Received ${signal}; stopping Daysplice local service...\n`);
      }

      const forceExitTimer = setTimeout(() => {
        io.writeStderr("Graceful shutdown timed out; forcing exit.\n");
        cleanupListeners();
        resolve(1);
      }, SHUTDOWN_TIMEOUT_MS);
      forceExitTimer.unref();

      try {
        await service.stop();
        clearTimeout(forceExitTimer);
        cleanupListeners();
        resolve(0);
      } catch (error: unknown) {
        clearTimeout(forceExitTimer);
        cleanupListeners();
        const message = error instanceof Error ? error.message : String(error);
        io.writeStderr(`Error during shutdown: ${message}\n`);
        resolve(1);
      }
    };

    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);
  });
}
