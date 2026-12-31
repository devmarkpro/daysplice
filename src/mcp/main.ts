import process from "node:process";
import { runMcpStdioServer } from "./stdio.ts";

runMcpStdioServer()
  .then((exitCode) => {
    process.exitCode = exitCode;
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Failed to start Daysplice MCP server.";
    process.stderr.write(`Daysplice MCP startup error: ${message}\n`);
    process.exitCode = 1;
  });
