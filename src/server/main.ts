import process from "node:process";
import { resolveServerConfig } from "./config.ts";
import { createDayspliceService } from "./service.ts";

const SHUTDOWN_TIMEOUT_MS = 5_000;

async function main(): Promise<void> {
  const serveClientOverride = process.argv.includes("--no-serve-client")
    ? { serveClient: false }
    : {};
  const config = resolveServerConfig(serveClientOverride);
  const service = createDayspliceService(config);
  const address = await service.start();

  process.stdout.write(
    `Daysplice local service listening on ${address.baseUrl} (reporting timezone: ${config.reportingTimeZone})\n`,
  );

  let shuttingDown = false;
  const shutdown = async (signal: "SIGINT" | "SIGTERM"): Promise<void> => {
    if (shuttingDown) {
      process.stderr.write(`Received second ${signal}; forcing immediate exit.\n`);
      process.exit(signal === "SIGINT" ? 130 : 143);
    }

    shuttingDown = true;
    process.stdout.write(`Received ${signal}; stopping Daysplice local service...\n`);

    const forceExitTimer = setTimeout(() => {
      process.stderr.write("Graceful shutdown timed out; forcing exit.\n");
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    try {
      await service.stop();
      clearTimeout(forceExitTimer);
      process.exit(0);
    } catch (error: unknown) {
      clearTimeout(forceExitTimer);
      const message = error instanceof Error ? error.stack ?? error.message : String(error);
      process.stderr.write(`Error during shutdown:\n${message}\n`);
      process.exit(1);
    }
  };

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  process.stderr.write(`Failed to start Daysplice local service:\n${message}\n`);
  process.exit(1);
});
