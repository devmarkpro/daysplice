import { DEFAULT_AI_PROVIDER_CATALOG_V1 } from "../../../contracts/index.ts";
import {
  classifyErrorText,
  extractStructuredJson,
  extractVersionString,
  isRecord,
} from "./common.ts";
import type { AiProvider } from "./types.ts";

const CATALOG = DEFAULT_AI_PROVIDER_CATALOG_V1.claude;

function hasUnexpectedClaudeToolUse(envelope: Record<string, unknown>): boolean {
  const denials = envelope["permission_denials"];
  if (Array.isArray(denials) && denials.length > 0) {
    return true;
  }

  const usage = envelope["usage"];
  if (isRecord(usage)) {
    const serverToolUse = usage["server_tool_use"];
    if (isRecord(serverToolUse)) {
      const webSearch = serverToolUse["web_search_requests"];
      const webFetch = serverToolUse["web_fetch_requests"];
      if (
        (typeof webSearch === "number" && webSearch > 0) ||
        (typeof webFetch === "number" && webFetch > 0)
      ) {
        return true;
      }
    }
  }

  // Catch explicit tool_use event lines or assistant tool calls other than StructuredOutput
  if (envelope["type"] === "tool_use" || envelope["type"] === "tool_call") {
    return envelope["name"] !== "StructuredOutput";
  }

  const message = envelope["message"];
  if (isRecord(message) && Array.isArray(message["content"])) {
    for (const block of message["content"]) {
      if (
        isRecord(block) &&
        block["type"] === "tool_use" &&
        block["name"] !== "StructuredOutput"
      ) {
        return true;
      }
    }
  }

  return false;
}

export const claudeAiProvider: AiProvider = {
  id: "claude",
  label: CATALOG.label,
  transport: "cli",
  defaultExecutableName: CATALOG.defaultExecutableName,
  allowedModels: CATALOG.allowedModels,
  allowedEfforts: CATALOG.allowedEfforts,
  versionArgs: ["--version"],
  helpArgs: ["--help"],
  requiredHelpFlags: [
    "--print",
    "--output-format",
    "--json-schema",
    "--tools",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--permission-prompts",
  ],
  authEnvPatterns: [
    "ANTHROPIC_API_KEY",
    "ANTHROPIC_AUTH_TOKEN",
    "ANTHROPIC_BASE_URL",
    "ANTHROPIC_MODEL",
    "ANTHROPIC_CUSTOM_HEADERS",
    /^CLAUDE_CODE_/,
    /^ANTHROPIC_VERTEX_/,
    /^ANTHROPIC_FOUNDRY_/,
    "AWS_ACCESS_KEY_ID",
    "AWS_SECRET_ACCESS_KEY",
    "AWS_SESSION_TOKEN",
    "AWS_REGION",
    "AWS_PROFILE",
    "AWS_BEARER_TOKEN_BEDROCK",
    "GOOGLE_APPLICATION_CREDENTIALS",
    "CLOUD_ML_REGION",
  ],

  parseVersion(stdout, stderr) {
    return extractVersionString(stdout, stderr);
  },

  buildInvocation(input) {
    const args: string[] = [
      "-p",
      "--output-format",
      "json",
      "--json-schema",
      input.jsonSchemaString,
      "--tools",
      "",
      "--strict-mcp-config",
      "--disable-slash-commands",
      "--no-session-persistence",
      "--permission-prompts",
      "none",
    ];
    if (input.model !== "default") {
      args.push("--model", input.model);
    }
    if (input.effort !== "default") {
      args.push("--effort", input.effort);
    }
    return {
      args,
      stdinText: `${input.promptText}\n`,
    };
  },

  inspectStreamLine(line) {
    try {
      const parsed: unknown = JSON.parse(line);
      if (isRecord(parsed) && hasUnexpectedClaudeToolUse(parsed)) {
        return "policy-violation";
      }
    } catch {
      // Single-object multi-line JSON or non-NDJSON line; validated on completion
    }
    return "ok";
  },

  parseOutput(result) {
    const extracted = extractStructuredJson(result.stdout);
    if (!extracted.ok || !isRecord(extracted.value)) {
      return { ok: false, errorCode: "invalid-output" };
    }

    const envelope = extracted.value;
    if (hasUnexpectedClaudeToolUse(envelope)) {
      return { ok: false, errorCode: "policy-violation" };
    }

    if (envelope["is_error"] === true) {
      const errDetail = [
        typeof envelope["result"] === "string" ? envelope["result"] : "",
        typeof envelope["error"] === "string" ? envelope["error"] : "",
        result.stderrForClassification,
      ].join("\n");
      return { ok: false, errorCode: classifyErrorText(errDetail) };
    }

    if (envelope["structured_output"] !== undefined && envelope["structured_output"] !== null) {
      return { ok: true, data: envelope["structured_output"] };
    }

    if (typeof envelope["result"] === "string") {
      const parsedResult = extractStructuredJson(envelope["result"]);
      if (parsedResult.ok) {
        return { ok: true, data: parsedResult.value };
      }
      return { ok: false, errorCode: "invalid-output" };
    }

    return { ok: false, errorCode: "invalid-output" };
  },

  classifyFailure(result) {
    return classifyErrorText(`${result.stderrForClassification}\n${result.stdout}`);
  },
};
