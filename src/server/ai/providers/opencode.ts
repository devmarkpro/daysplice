import { DEFAULT_AI_PROVIDER_CATALOG_V1 } from "../../../contracts/index.ts";
import {
  classifyErrorText,
  extractStructuredJson,
  extractVersionString,
  isRecord,
} from "./common.ts";
import type { AiProvider } from "./types.ts";

const CATALOG = DEFAULT_AI_PROVIDER_CATALOG_V1.opencode;

const OPENCODE_TOOL_TYPES = new Set([
  "tool",
  "tool_use",
  "tool_call",
  "tool-use",
  "tool-call",
  "tool-invocation",
]);

function isOpenCodeToolUseEvent(event: Record<string, unknown>): boolean {
  if (typeof event["type"] === "string" && OPENCODE_TOOL_TYPES.has(event["type"])) {
    return true;
  }
  const part = event["part"];
  if (isRecord(part) && typeof part["type"] === "string" && OPENCODE_TOOL_TYPES.has(part["type"])) {
    return true;
  }
  return false;
}

export const opencodeAiProvider: AiProvider = {
  id: "opencode",
  label: CATALOG.label,
  transport: "cli",
  defaultExecutableName: CATALOG.defaultExecutableName,
  allowedModels: CATALOG.allowedModels,
  allowedEfforts: CATALOG.allowedEfforts,
  versionArgs: ["--version"],
  helpArgs: ["run", "--help"],
  requiredHelpFlags: ["--format", "--archived", "--standalone"],
  authEnvPatterns: [
    /^OPENCODE_/,
    "ANTHROPIC_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
    "GOOGLE_API_KEY",
    "OPENROUTER_API_KEY",
    "GROQ_API_KEY",
    "XAI_API_KEY",
    "MISTRAL_API_KEY",
    "DEEPSEEK_API_KEY",
    /^AZURE_OPENAI_/,
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "AWS_REGION",
    "AWS_PROFILE",
  ],

  parseVersion(stdout, stderr) {
    return extractVersionString(stdout, stderr);
  },

  buildInvocation(input) {
    const args: string[] = ["run", "--format", "json", "--archived", "--standalone"];
    if (input.model !== "default") {
      args.push("-m", input.model);
    }
    const stdinText = `${input.promptText}\n\nOutput requirements: Reply strictly with a single valid JSON object conforming to this JSON Schema and nothing else:\n${input.jsonSchemaString}\n`;
    return {
      args,
      stdinText,
    };
  },

  inspectStreamLine(line) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed) && isOpenCodeToolUseEvent(parsed)) {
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

    const textParts: string[] = [];
    const errorMessages: string[] = [];
    let sawJsonEvent = false;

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
      sawJsonEvent = true;
      if (isOpenCodeToolUseEvent(parsed)) {
        return { ok: false, errorCode: "policy-violation" };
      }
      if (parsed["type"] === "error") {
        if (typeof parsed["message"] === "string") {
          errorMessages.push(parsed["message"]);
        } else if (isRecord(parsed["error"]) && typeof parsed["error"]["message"] === "string") {
          errorMessages.push(parsed["error"]["message"]);
        } else {
          errorMessages.push("provider error");
        }
      } else if (parsed["type"] === "text" && isRecord(parsed["part"])) {
        const text = parsed["part"]["text"];
        if (typeof text === "string") {
          textParts.push(text);
        }
      }
    }

    if (errorMessages.length > 0) {
      return {
        ok: false,
        errorCode: classifyErrorText([...errorMessages, result.stderrForClassification].join("\n")),
      };
    }

    if (!sawJsonEvent || textParts.length === 0) {
      return { ok: false, errorCode: "invalid-output" };
    }

    const extracted = extractStructuredJson(textParts.join(""));
    if (!extracted.ok) {
      return { ok: false, errorCode: "invalid-output" };
    }
    return { ok: true, data: extracted.value };
  },

  classifyFailure(result) {
    return classifyErrorText(`${result.stderrForClassification}\n${result.stdout}`);
  },
};
