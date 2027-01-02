import { useState } from "react";
import { agentIds, connectionGuide } from "../../shared/mcpSetup.ts";
import styles from "../settings/SettingsView.module.css";
import css from "./AiData.module.css";

const names = { claude: "Claude Code", codex: "Codex", agy: "Antigravity", opencode: "OpenCode" };
export function McpSetup() {
  const [agent, setAgent] = useState<(typeof agentIds)[number]>("claude");
  const [message, setMessage] = useState("");
  const guide = connectionGuide(agent);
  async function copy(value: string, label: string) {
    try { await navigator.clipboard.writeText(value); setMessage(`Copied ${label}.`); }
    catch { setMessage("Select the text above to copy it manually."); }
  }
  return <section className={css.panel} aria-label="Connect external agents (MCP)">
    <h3>Connect external agents (MCP)</h3>
    <label>Agent<select value={agent} onChange={(e) => { setAgent(e.target.value as typeof agent); setMessage(""); }}>
      {agentIds.map((id) => <option key={id} value={id}>{names[id]}</option>)}</select></label>
    <p>Replace /absolute/path/to with a private directory in both snippets. Register once, then restart <code>daysplice serve</code>.</p>
    <pre className={styles.commandBox}>{guide.register}</pre>
    <button className={styles.secondaryButton} onClick={() => void copy(guide.register, "registration command")}>Copy registration command</button>
    <p>{agent === "agy" || agent === "opencode" ? `Merge this into your ${names[agent]} configuration.` : "Run this command in your terminal."}</p>
    <pre className={styles.commandBox}>{guide.snippet}</pre>
    <button className={styles.secondaryButton} onClick={() => void copy(guide.snippet, "agent setup")}>Copy agent setup</button>
    <span role="status">{message}</span>
    <p>Default scopes: {guide.scopes.join(", ")}. Titles, URLs, private notes, rule patterns, AI reports, watcher context and proposals require extra grants. Your agent may forward results to a hosted model.</p>
  </section>;
}
