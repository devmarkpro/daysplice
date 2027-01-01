import { createHash, randomBytes } from "node:crypto";
import { lstatSync, readFileSync, unlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { runAutopilotSchema } from "../../contracts/autopilot.ts";
import { isContainerModeEnabled } from "../../server/config.ts";
import { updateLocalConfigFile } from "../../server/configStore.ts";
import { CliUsageError, getBooleanOption, getStringOption, resolveCommandDataPaths, sanitizeTerminalText, type CliIo } from "../context.ts";
import { triggerAutopilot } from "../httpClient.ts";
import type { ParsedOptionValue } from "../parser.ts";
import { writeOwnerOnlyTokenFile } from "../tokenProvisioning.ts";

export async function runAutopilotCommand(handler: `ai.autopilot.${"run" | "status" | "pause" | "resume" | "token"}`,
  options: Readonly<Record<string, ParsedOptionValue>>, io: CliIo) {
  const { inspected, dataDir } = resolveCommandDataPaths(options, io);
  const file = resolve(io.cwd, getStringOption(options, "token-file") ?? io.env["DAYSPLICE_AUTOPILOT_TOKEN_FILE"] ?? join(dataDir, "autopilot.token"));
  const json = getBooleanOption(options, "json");
  if (handler === "ai.autopilot.token") {
    if (file === inspected.configPath) throw new CliUsageError("Choose a separate trigger file.");
    const token = `dsp_auto_${randomBytes(32).toString("base64url")}`;
    const triggerTokenSha256 = createHash("sha256").update(token).digest("hex");
    writeOwnerOnlyTokenFile(file, token, io);
    try {
      updateLocalConfigFile(
        inspected.configPath,
        (c) => ({ ...c, ai: { ...c.ai, autopilot: { ...c.ai?.autopilot, triggerTokenSha256 } } }),
        { platform: io.platform, allowContainerGateway: isContainerModeEnabled(io.env) },
      );
    } catch (error) { unlinkSync(file); throw error; }
    io.writeStdout(json ? `${JSON.stringify({ registered: true, file })}\n` : `Registered trigger file: ${sanitizeTerminalText(file)}\n`);
    return 0;
  }
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.size > 128 || (io.platform !== "win32" && (stat.mode & 0o077))) throw new CliUsageError("Use an owner-only trigger file (chmod 600).");
  const token = readFileSync(file, "utf8").trim();
  if (!/^dsp_auto_[\w-]{43}$/.test(token)) throw new CliUsageError("Invalid trigger file.");
  const action = handler === "ai.autopilot.run" ? "runs" : handler === "ai.autopilot.status" ? "status" : handler === "ai.autopilot.pause" ? "pause" : "resume";
  const week = getStringOption(options, "week");
  const date = getStringOption(options, "date") ?? week ?? "yesterday";
  if (week && week !== date) throw new CliUsageError("Choose a single date for --date and --week.");
  const input = runAutopilotSchema.parse({ date, weekly: !!week, dryRun: getBooleanOption(options, "dry-run") });
  const result = await triggerAutopilot(getStringOption(options, "url") ?? "http://127.0.0.1:43110", token, action,
    getBooleanOption(options, "wait") ? 900000 : 180000, action === "runs" ? input : undefined);
  if (!result) {
    io.writeStderr("Service offline or timed out. Check status before retrying.\n");
    return 3;
  }
  io.writeStdout(json ? `${JSON.stringify(result)}\n` : `${result.state}: ${sanitizeTerminalText(result.message || result.run?.status || "No runs yet")}\n`);
  return result.exitCode;
}
