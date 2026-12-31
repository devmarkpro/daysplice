import process from "node:process";
import { DEFAULT_MCP_READ_SCOPES, MCP_SENSITIVE_READ_SCOPES } from "../../contracts/index.ts";
import { generateLocalMcpToken } from "./mcpTokens.ts";

function main(): void {
  const { token, tokenSha256 } = generateLocalMcpToken();
  const snippet = {
    mcpTokens: [
      {
        id: "local-agent-readonly",
        label: "Local MCP Client (read-only)",
        tokenSha256,
        scopes: [...DEFAULT_MCP_READ_SCOPES],
      },
    ],
  };

  process.stdout.write(
    [
      "Generated a scoped local Daysplice MCP token (read-only defaults; all sensitive fields redacted).",
      "",
      "1. Save this secret token in an owner-only file (chmod 600) referenced by DAYSPLICE_MCP_TOKEN_FILE:",
      token,
      "",
      "2. Add this hash entry to your owner-only Daysplice config.json (chmod 600):",
      JSON.stringify(snippet, null, 2),
      "",
      `Optional user-granted sensitive scopes (OFF by default): ${MCP_SENSITIVE_READ_SCOPES.join(", ")}`,
      "Warning: a connected MCP client may forward tool results to a hosted AI model.",
      "",
    ].join("\n"),
  );
}

main();
