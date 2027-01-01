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

const CATALOG = DEFAULT_AI_PROVIDER_CATALOG_V1.codex;

const CODEX_FORBIDDEN_ITEM_TYPES = new Set([
  "command_execution",
  "file_change",
  "mcp_tool_call",
  "collab_tool_call",
  "web_search",
  "tool_call",
  "tool_use",
  "function_call",
  "local_shell_call",
  "custom_tool_call",
  "code_interpreter_call",
  "computer_call",
  "image_generation_call",
]);

function isCodexToolUseEvent(event: Record<string, unknown>): boolean {
  const type = event["type"];
  if (type === "tool_use" || type === "tool_call") {
    return true;
  }
  const item = event["item"];
  if (isRecord(item) && typeof item["type"] === "string") {
    return CODEX_FORBIDDEN_ITEM_TYPES.has(item["type"]);
  }
  return false;
}

export const codexAiProvider: AiProvider = {
  id: "codex",
  label: CATALOG.label,
  transport: "cli",
  defaultExecutableName: CATALOG.defaultExecutableName,
  allowedModels: CATALOG.allowedModels,
  allowedEfforts: CATALOG.allowedEfforts,
  versionArgs: ["--version"],
  helpArgs: ["exec", "--help"],
  requiredHelpFlags: [
    "--output-schema",
    "--output-last-message",
    "--json",
    "--sandbox",
    "--ephemeral",
    "--skip-git-repo-check",
    "--web-search",
    "--no-read-memories",
    "--no-subagents",
    "--disable",
    "--cd",
  ],
  authEnvPatterns: [
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "OPENAI_ORG_ID",
    "OPENAI_PROJECT",
    "CODEX_HOME",
    "CODEX_API_KEY",
    /^AZURE_OPENAI_/,
  ],

  parseVersion(stdout, stderr) {
    return extractVersionString(stdout, stderr);
  },

  buildInvocation(input) {
    const schemaPath = path.join(input.ioDir, "schema.json");
    const outputFilePath = path.join(input.ioDir, "output.json");
    fs.writeFileSync(schemaPath, input.jsonSchemaString, { encoding: "utf8", mode: 0o600 });

    const args: string[] = [
      "exec",
      "-",
      "--output-schema",
      schemaPath,
      "-o",
      outputFilePath,
      "--json",
      "-s",
      "read-only",
      "--ephemeral",
      "--skip-git-repo-check",
      "--web-search",
      "disabled",
      "--no-read-memories",
      "--no-subagents",
      // A read-only sandbox still offers tools. Avoid starting tool calls we would have to abort.
      "--disable", "shell_tool",
      "--disable", "unified_exec",
      "--disable", "apps",
      "--disable", "plugins",
      "-C",
      input.emptyCwd,
    ];
    if (input.model !== "default") {
      args.push("-m", input.model);
    }
    if (input.effort !== "default") {
      args.push("--effort", input.effort);
    }

    return {
      args,
      stdinText: `${input.promptText}\n`,
      outputFilePath,
    };
  },

  inspectStreamLine(line) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed) && isCodexToolUseEvent(parsed)) {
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

    const errorMessages: string[] = [];
    let lastAgentMessage: string | null = null;
    let sawTurnFailed = false;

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
      if (isCodexToolUseEvent(parsed)) {
        return { ok: false, errorCode: "policy-violation" };
      }
      if (parsed["type"] === "turn.failed") {
        sawTurnFailed = true;
        if (isRecord(parsed["error"]) && typeof parsed["error"]["message"] === "string") {
          errorMessages.push(parsed["error"]["message"]);
        }
      } else if (parsed["type"] === "error" && typeof parsed["message"] === "string") {
        errorMessages.push(parsed["message"]);
      } else if (parsed["type"] === "item.completed" && isRecord(parsed["item"])) {
        const item = parsed["item"];
        if (item["type"] === "agent_message" && typeof item["text"] === "string") {
          lastAgentMessage = item["text"];
        }
      }
    }

    if (sawTurnFailed) {
      if (errorMessages.some((message) => /\bmodel\b.{0,100}\bnot supported\b.{0,100}\baccount\b/i.test(message))) {
        return { ok: false, errorCode: "provider-error", modelUnavailable: true };
      }
      return {
        ok: false,
        errorCode: classifyErrorText([...errorMessages, result.stderrForClassification].join("\n")),
      };
    }

    const candidateText =
      result.outputFileText !== null && result.outputFileText.trim().length > 0
        ? result.outputFileText
        : lastAgentMessage;

    if (candidateText === null) {
      return { ok: false, errorCode: "invalid-output" };
    }

    const extracted = extractStructuredJson(candidateText);
    if (!extracted.ok) {
      return { ok: false, errorCode: "invalid-output" };
    }
    return { ok: true, data: extracted.value };
  },

  classifyFailure(result) {
    return classifyErrorText(`${result.stderrForClassification}\n${result.stdout}`);
  },
};
