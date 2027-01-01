import fs from "node:fs";
import path from "node:path";
import { DEFAULT_AI_PROVIDER_CATALOG_V1 } from "../../../contracts/index.ts";
import {
  classifyErrorText,
  extractStructuredJson,
  extractVersionString,
  isRecord,
} from "./common.ts";
import type { AiProvider } from "./types.ts";

const CATALOG = DEFAULT_AI_PROVIDER_CATALOG_V1.agy;

const AGY_ALLOWED_STEP_TYPES = new Set([
  "user_input",
  "agent_response",
  "thinking",
  "reasoning",
  "planner_thought",
  "checkpoint",
  "finish",
  "structured_output",
  "error",
]);

function isAgyToolUseEvent(event: Record<string, unknown>): boolean {
  const eventName = event["event"];
  if (eventName === "tool_use" || eventName === "tool_call") {
    return true;
  }
  if (eventName === "step_update" && isRecord(event["step_update"])) {
    const step = event["step_update"];
    if (step["tool_call"] !== undefined && step["tool_call"] !== null) {
      return true;
    }
    const stepType = step["step_type"];
    if (typeof stepType === "string" && !AGY_ALLOWED_STEP_TYPES.has(stepType)) {
      return true;
    }
  }
  return false;
}

export const agyAiProvider: AiProvider = {
  id: "agy",
  label: CATALOG.label,
  transport: "cli",
  defaultExecutableName: CATALOG.defaultExecutableName,
  allowedModels: CATALOG.allowedModels,
  allowedEfforts: CATALOG.allowedEfforts,
  versionArgs: ["--version"],
  helpArgs: ["--help"],
  requiredHelpFlags: [
    "--input-format",
    "--output-format",
    "--json-schema",
    "--disable-slash-commands",
    "--mode",
    "--sandbox",
    "--no-server",
    "--print-timeout",
  ],
  authEnvPatterns: [
    "GOOGLE_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "GOOGLE_CLOUD_PROJECT",
    /^AGY_/,
    /^ANTIGRAVITY_/,
  ],

  parseVersion(stdout, stderr) {
    return extractVersionString(stdout, stderr);
  },

  buildInvocation(input) {
    const schemaPath = path.join(input.ioDir, "schema.json");
    fs.writeFileSync(schemaPath, input.jsonSchemaString, { encoding: "utf8", mode: 0o600 });

    const timeoutSeconds = Math.max(1, Math.ceil(input.timeoutMs / 1000));
    const args: string[] = [
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--json-schema",
      schemaPath,
      "--disable-slash-commands",
      "--mode",
      "plan",
      "--sandbox",
      "--no-server",
      "--print-timeout",
      `${String(timeoutSeconds)}s`,
    ];
    if (input.model !== "default") {
      args.push("--model", input.model);
    }
    if (input.effort !== "default") {
      args.push("--effort", input.effort);
    }

    // Verified against agy 1.6.0: stream-json reads one NDJSON user frame from stdin
    // so zero prompt text ever appears in argv.
    const stdinFrame = JSON.stringify({
      event: "user",
      message: {
        role: "user",
        content: input.promptText,
      },
    });

    return {
      args,
      stdinText: `${stdinFrame}\n`,
    };
  },

  inspectStreamLine(line) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed) && isAgyToolUseEvent(parsed)) {
        return "policy-violation";
      }
    } catch {
      // Ignore non-JSON lines during streaming; strict parsing happens in parseOutput
    }
    return "ok";
  },

  parseOutput(result) {
    const lines = result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);

    let finalResultPayload: Record<string, unknown> | null = null;
    for (const line of lines) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        continue;
      }
      if (!isRecord(parsed)) {
        continue;
      }
      if (isAgyToolUseEvent(parsed)) {
        return { ok: false, errorCode: "policy-violation" };
      }
      if (parsed["event"] === "result" && isRecord(parsed["result"])) {
        finalResultPayload = parsed["result"];
      } else if ("status" in parsed && ("structured_output" in parsed || "response" in parsed)) {
        finalResultPayload = parsed;
      }
    }

    if (finalResultPayload === null) {
      return { ok: false, errorCode: "invalid-output" };
    }

    if (finalResultPayload["status"] === "ERROR") {
      const errText = [
        typeof finalResultPayload["error"] === "string" ? finalResultPayload["error"] : "",
        result.stderrForClassification,
      ].join("\n");
      return { ok: false, errorCode: classifyErrorText(errText) };
    }

    if (
      finalResultPayload["structured_output"] !== undefined &&
      finalResultPayload["structured_output"] !== null
    ) {
      return { ok: true, data: finalResultPayload["structured_output"] };
    }

    if (typeof finalResultPayload["response"] === "string") {
      const extracted = extractStructuredJson(finalResultPayload["response"]);
      if (extracted.ok) {
        return { ok: true, data: extracted.value };
      }
    }

    return { ok: false, errorCode: "invalid-output" };
  },

  classifyFailure(result) {
    return classifyErrorText(`${result.stderrForClassification}\n${result.stdout}`);
  },
};
