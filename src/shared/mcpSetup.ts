import { DEFAULT_MCP_READ_SCOPES } from "../contracts/mcp.ts";

export const agentIds = ["claude", "codex", "agy", "opencode"] as const;
export function connectionGuide(agent: (typeof agentIds)[number]) {
  const file = `/absolute/path/to/${agent}.token`;
  const args = ["mcp", "serve", "--token-file", file];
  const register = `daysplice mcp token create --id ${agent}-read --write-token-file ${file} --register`;
  const snippet = agent === "claude" ? `claude mcp add --transport stdio daysplice -- daysplice ${args.join(" ")}`
    : agent === "codex" ? `codex mcp add daysplice -- daysplice ${args.join(" ")}`
    : JSON.stringify(agent === "agy" ? { mcpServers: { daysplice: { command: "daysplice", args } } }
      : { mcp: { daysplice: { type: "local", command: ["daysplice", ...args], enabled: true } } }, null, 2);
  return { agent, register, snippet, scopes: [...DEFAULT_MCP_READ_SCOPES] };
}
