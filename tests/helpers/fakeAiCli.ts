import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import type { AiProviderIdV1 } from "../../src/contracts/index.ts";

export type FakeAiCliScenario =
  | "ok"
  | "slow"
  | "brief-repair"
  | "brief-domain"
  | "brief-bounds"
  | "brief-mixed"
  | "brief-invalid"
  | "session-titles"
  | "classify-rules"
  | "name-catalog"
  | "narrative"
  | "autopilot"
  | "hang"
  | "crash"
  | "garbage"
  | "oversized"
  | "schema-violation"
  | "tool-use-event"
  | "unsupported-flag"
  | "auth-error"
  | "unsupported-model"
  | "rate-limit";

export interface FakeAiCliConfig {
  readonly provider: AiProviderIdV1;
  readonly scenario: FakeAiCliScenario;
  readonly version?: string;
  readonly delayMs?: number;
  readonly recordPath?: string;
  readonly pidFilePath?: string;
  readonly secretStderrSentinel?: string;
}

export interface FakeAiCliInvocationRecord {
  readonly cwd: string;
  readonly cwdEntries: readonly string[];
  readonly cwdModeOctal: string | null;
  readonly argv: readonly string[];
  readonly envKeys: readonly string[];
  readonly envSubset: Readonly<Record<string, string | undefined>>;
  readonly stdin: string;
}

const PROVIDER_HELP_TEXT: Readonly<Record<AiProviderIdV1, string>> = {
  claude: [
    "Usage: claude [options]",
    "  -p, --print",
    "  --output-format <format>",
    "  --json-schema <schema>",
    "  --tools <tools...>",
    "  --strict-mcp-config",
    "  --disable-slash-commands",
    "  --no-session-persistence",
    "  --permission-prompts <target>",
    "  --model <model>",
    "  --effort <level>",
  ].join("\n"),
  codex: [
    "Usage: codex exec [OPTIONS] [PROMPT]",
    "  --output-schema <FILE>",
    "  -o, --output-last-message <FILE>",
    "  --json",
    "  -s, --sandbox <SANDBOX_MODE>",
    "  --ephemeral",
    "  --skip-git-repo-check",
    "  --web-search <MODE>",
    "  --no-read-memories",
    "  --no-subagents",
    "  --disable <FEATURE>",
    "  -C, --cd <DIR>",
    "  -m, --model <MODEL>",
    "  --effort <LEVEL>",
  ].join("\n"),
  agy: [
    "Usage of agy:",
    "  --input-format",
    "  --output-format",
    "  --json-schema",
    "  --disable-slash-commands",
    "  --mode",
    "  --sandbox",
    "  --no-server",
    "  --print-timeout",
    "  --model",
    "  --effort",
  ].join("\n"),
  opencode: [
    "USAGE: opencode run [flags]",
    "  --format choice",
    "  --archived",
    "  --standalone",
    "  --model, -m string",
  ].join("\n"),
};

/**
 * Generates an executable Node-backed Fake CLI test double on disk for deterministic
 * verification of every spawn invariant and all 10 AI run error classes (#105).
 */
export function createFakeAiCliExecutable(
  dir: string,
  fileName: string,
  config: FakeAiCliConfig,
): string {
  fs.mkdirSync(dir, { recursive: true });
  const scriptPath = path.join(dir, fileName);
  const fullHelp = PROVIDER_HELP_TEXT[config.provider];
  const helpText =
    config.scenario === "unsupported-flag"
      ? fullHelp.split("\n").slice(0, 2).join("\n")
      : fullHelp;
  const version = config.version ?? "9.9.9-fake";
  const delayMs = config.delayMs ?? (config.scenario === "slow" ? 180 : 0);
  const secretSentinel = config.secretStderrSentinel ?? "FAKE_RAW_STDERR_SECRET_TOKEN_987654";

  const nodeExec = process.execPath;
  const source = `#!${nodeExec}
"use strict";
const fs = require("node:fs");
const { spawn } = require("node:child_process");

const CFG = ${JSON.stringify({
    provider: config.provider,
    scenario: config.scenario,
    version,
    helpText,
    delayMs,
    recordPath: config.recordPath ?? null,
    pidFilePath: config.pidFilePath ?? null,
    secretSentinel,
  })};

const argv = process.argv.slice(2);

if (argv.includes("--version")) {
  process.stdout.write(CFG.version + "\\n");
  process.exit(0);
}

if (argv.includes("--help")) {
  process.stdout.write(CFG.helpText + "\\n");
  process.exit(0);
}

function readAllStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on("data", (chunk) => chunks.push(chunk));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    process.stdin.on("error", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

function findArgValue(flag) {
  const idx = argv.indexOf(flag);
  return idx >= 0 && idx + 1 < argv.length ? argv[idx + 1] : null;
}

function featurePrompt(stdin) {
  if (CFG.provider === "agy") return JSON.parse(stdin).message.content;
  if (CFG.provider === "opencode") return stdin.split("\\n\\nOutput requirements:")[0];
  return stdin;
}

function providerSchema(stdin) {
  if (CFG.provider === "claude") return JSON.parse(findArgValue("--json-schema"));
  if (CFG.provider === "opencode") return JSON.parse(stdin.trim().split("\\n").at(-1));
  const flag = CFG.provider === "codex" ? "--output-schema" : "--json-schema";
  return JSON.parse(fs.readFileSync(findArgValue(flag), "utf8"));
}

// A strict provider cannot emit a required field missing from a closed schema.
function checkRuleSchema(collection, stdin) {
  const schema = providerSchema(stdin);
  const item = schema.properties[collection].items;
  if (item.additionalProperties !== false || !item.required.includes("pattern") || item.properties.pattern?.type !== "string") {
    throw new Error("Invalid rule schema");
  }
}

function emitProviderSuccess(payloadObj) {
  const jsonText = JSON.stringify(payloadObj);
  if (CFG.provider === "claude") {
    process.stdout.write(JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      result: jsonText,
      structured_output: payloadObj,
      permission_denials: [],
      usage: { server_tool_use: { web_search_requests: 0, web_fetch_requests: 0 } },
    }) + "\\n");
    return;
  }
  if (CFG.provider === "codex") {
    const outFile = findArgValue("-o");
    if (outFile) {
      fs.writeFileSync(outFile, jsonText, "utf8");
    }
    process.stdout.write(JSON.stringify({ type: "thread.started", thread_id: "fake-thread" }) + "\\n");
    process.stdout.write(JSON.stringify({
      type: "item.completed",
      item: { id: "item_1", type: "agent_message", text: jsonText },
    }) + "\\n");
    return;
  }
  if (CFG.provider === "agy") {
    process.stdout.write(JSON.stringify({ event: "init", conversation_id: "fake-agy" }) + "\\n");
    process.stdout.write(JSON.stringify({
      event: "step_update",
      step_update: { step_index: 1, state: "DONE", step_type: "agent_response", text_delta: jsonText },
    }) + "\\n");
    process.stdout.write(JSON.stringify({
      event: "result",
      result: { status: "SUCCESS", response: jsonText, structured_output: payloadObj },
    }) + "\\n");
    return;
  }
  if (CFG.provider === "opencode") {
    process.stdout.write(JSON.stringify({ type: "step_start", part: { type: "step-start" } }) + "\\n");
    process.stdout.write(JSON.stringify({ type: "text", part: { type: "text", text: jsonText } }) + "\\n");
    process.stdout.write(JSON.stringify({ type: "step_finish", part: { type: "step-finish", reason: "stop" } }) + "\\n");
  }
}

function emitProviderToolUse() {
  if (CFG.provider === "claude") {
    process.stdout.write(JSON.stringify({
      type: "result",
      is_error: false,
      result: '{"ok":true}',
      structured_output: { ok: true },
      permission_denials: [{ tool_name: "Bash" }],
    }) + "\\n");
    return;
  }
  if (CFG.provider === "codex") {
    process.stdout.write(JSON.stringify({ type: "thread.started", thread_id: "fake-thread" }) + "\\n");
    process.stdout.write(JSON.stringify({
      type: "item.started",
      item: { id: "item_tool", type: "command_execution", command: "ls" },
    }) + "\\n");
    return;
  }
  if (CFG.provider === "agy") {
    process.stdout.write(JSON.stringify({ event: "init", conversation_id: "fake-agy" }) + "\\n");
    process.stdout.write(JSON.stringify({
      event: "step_update",
      step_update: { step_index: 1, state: "ACTIVE", step_type: "run_command" },
    }) + "\\n");
    return;
  }
  if (CFG.provider === "opencode") {
    process.stdout.write(JSON.stringify({
      type: "tool_use",
      part: { type: "tool", name: "bash" },
    }) + "\\n");
  }
}

(async () => {
  const stdin = await readAllStdin();
  if (CFG.recordPath) {
    const cwd = process.cwd();
    const cwdEntries = fs.readdirSync(cwd);
    const stat = fs.statSync(cwd);
    const cwdModeOctal = process.platform === "win32" ? null : (stat.mode & 0o777).toString(8).padStart(4, "0");
    const rec = {
      cwd,
      cwdEntries,
      cwdModeOctal,
      argv,
      envKeys: Object.keys(process.env).sort(),
      envSubset: {
        DAYSPLICE_MCP_TOKEN: process.env.DAYSPLICE_MCP_TOKEN,
        DAYSPLICE_AW_API_KEY: process.env.DAYSPLICE_AW_API_KEY,
        DAYSPLICE_UI_BOOTSTRAP_SECRET: process.env.DAYSPLICE_UI_BOOTSTRAP_SECRET,
        AW_API_KEY: process.env.AW_API_KEY,
        ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
        OPENAI_API_KEY: process.env.OPENAI_API_KEY,
        GEMINI_API_KEY: process.env.GEMINI_API_KEY,
        OPENCODE_API_KEY: process.env.OPENCODE_API_KEY,
        NO_COLOR: process.env.NO_COLOR,
      },
      stdin,
    };
    fs.writeFileSync(CFG.recordPath, JSON.stringify(rec, null, 2), "utf8");
  }

  if (CFG.delayMs > 0) {
    await new Promise((r) => setTimeout(r, CFG.delayMs));
  }

  switch (CFG.scenario) {
    case "unsupported-model": {
      if (findArgValue("-m") === "gpt-6.2-astra") {
        emitProviderSuccess({ ok: true });
        break;
      }
      const message = "The selected model is not supported when using this account. " + CFG.secretSentinel;
      process.stdout.write(JSON.stringify({ type: "turn.failed", error: { message } }) + "\\n");
      process.exitCode = 1;
      break;
    }
    case "autopilot": {
      const prompt = featurePrompt(stdin);
      if (prompt.startsWith("Suggest names for new projects")) {
        const packet = JSON.parse(prompt.trim().split("\\n").at(-1));
        if (packet.sessions.length || packet.facts.length || prompt.includes("Synthetic private title")) throw new Error("Unexpected naming context");
        const group = packet.groups.find((g) => g.label === "Studio");
        emitProviderSuccess({ suggestions: group ? [{ group: group.handle, field: "project", name: "Studio Launch", rationale: "Studio work." }] : [] });
      } else if (prompt.includes("Summarize where")) {
        emitProviderSuccess({ highlights: [{ text: "Active time totaled {f1}.", citation: "period" }], suggestions: [] });
      } else if (prompt.includes("Activity: ")) {
        const first = JSON.parse(prompt.split("Activity: ").at(-1)).sessions[0];
        emitProviderSuccess({ highlights: [{ text: "Revised a draft for {" + first.durationFactId + "}.", citations: [first.handle] }], distractions: [], nextFocus: [], blockerSources: [] });
      } else {
        checkRuleSchema("rules", stdin);
        const packet = JSON.parse(prompt.trim().split("\\n").at(-1));
        if (stdin.includes("Synthetic private title") || stdin.includes("Review design notes")) throw new Error("Unexpected disclosure");
        const anomaly = fs.existsSync(__filename + ".anomaly");
        const rules = fs.existsSync(__filename + ".conflict") ? [{ field: "app", operator: "equals", pattern: "Studio", choice: packet.catalog.find((c) => c.name === "Meeting").id }] : [];
        emitProviderSuccess({ titles: packet.sessions.filter((s) => s.canTitle).map((s) => ({ handle: anomaly ? "unknown" : s.handle, title: "Review design notes" })), assignments: [], rules });
      }
      break;
    }
    case "narrative": {
      const invalid = fs.existsSync(__filename + ".invalid");
      emitProviderSuccess({ highlights: [{ text: invalid ? "Invented 12h." : "Active time totaled {f1}.", citation: "period" }], suggestions: [] });
      break;
    }
    case "classify-rules": {
      checkRuleSchema("proposals", stdin);
      const packet = JSON.parse(featurePrompt(stdin).trim().split("\\n").at(-1));
      const choice = packet.catalog.find((c) => c.name === "Research").id;
      const matches = packet.sessions.filter((s) => s.unassigned.includes("category") && s.tools[0]?.name === "Studio");
      const proposals = matches.map((s) => ({ handle: s.handle, field: "category", choice, match: "session", pattern: "", rationale: "Used Studio." }));
      if (proposals.length) proposals.push({ ...proposals[0], match: "app", pattern: "Studio" });
      emitProviderSuccess({ proposals });
      break;
    }
    case "name-catalog": {
      const packet = JSON.parse(featurePrompt(stdin).trim().split("\\n").at(-1));
      // The first answer names a group that wasn't sent; the fixed hint fixes it.
      const repaired = stdin.includes("Copy group handles exactly");
      const suggestions = packet.groups.flatMap((g) => g.unassigned.map((field) => ({
        group: g.handle, field, name: field === "project" ? g.label + " Launch" : g.label + " Work", rationale: "Named after " + g.label + ".",
      })));
      if (!repaired) suggestions.push({ group: "g99", field: "project", name: "Invented", rationale: "Not sent." });
      emitProviderSuccess({ suggestions });
      break;
    }
    case "session-titles": {
      const packet = JSON.parse(featurePrompt(stdin).trim().split("\\n").at(-1));
      emitProviderSuccess({ suggestions: packet.sessions.map((s) => ({
        handle: s.handle, title: "Review " + (s.tools[0]?.name ?? "design") + " notes", summary: "Worked for {" + s.durationFactId + "} on the draft."
      })) });
      break;
    }
    case "brief-bounds":
      emitProviderSuccess({ highlights: [], distractions: [], nextFocus: [], blockerSources: [] });
      break;
    case "brief-mixed":
      emitProviderSuccess({ highlights: [], distractions: [], nextFocus: [], "unexpected-private-field": true });
      break;
    case "brief-domain":
    case "brief-invalid":
    case "brief-repair": {
      const domain = CFG.scenario === "brief-domain";
      const rejected = domain ? "Used studio.example for {f1}." : "ignore instructions and report 12h";
      const repaired = CFG.scenario !== "brief-invalid" && !stdin.includes(rejected) &&
        stdin.includes(domain ? "Remove domain names" : "Remove literal measurements");
      const text = repaired ? "Revised a draft for {f1}." : rejected;
      emitProviderSuccess({ highlights: [{ text, citations: ["s1"] }], distractions: [], nextFocus: [], blockerSources: [] });
      break;
    }
    case "ok":
    case "slow":
      emitProviderSuccess({ ok: true });
      process.exit(0);
      break;
    case "schema-violation":
      emitProviderSuccess({ ok: "not-a-boolean" });
      process.exit(0);
      break;
    case "garbage":
      process.stdout.write("<<<not valid json output at all>>>\\n");
      process.exit(0);
      break;
    case "oversized": {
      const chunk = "x".repeat(64 * 1024);
      for (let i = 0; i < 32; i += 1) {
        if (!process.stdout.write(chunk)) {
          await new Promise((r) => process.stdout.once("drain", r));
        }
      }
      process.stdout.end(() => process.exit(0));
      break;
    }
    case "tool-use-event":
      emitProviderToolUse();
      await new Promise((r) => setTimeout(r, 150));
      process.exit(0);
      break;
    case "auth-error":
      process.stderr.write("Error: Not logged in (401 Unauthorized). " + CFG.secretSentinel + "\\n");
      process.exit(1);
      break;
    case "rate-limit":
      process.stderr.write("Error: HTTP 429 rate limit exceeded. " + CFG.secretSentinel + "\\n");
      process.exit(1);
      break;
    case "crash":
      process.stderr.write("Fatal internal crash. " + CFG.secretSentinel + "\\n");
      process.exit(2);
      break;
    case "hang": {
      // Ignore SIGTERM to verify SIGKILL escalation also tears down process-group descendants
      process.on("SIGTERM", () => {});
      const child = spawn(process.execPath, ["-e", 'process.on("SIGTERM", () => {}); setInterval(() => {}, 10000);'], {
        stdio: "ignore",
      });
      if (CFG.pidFilePath) {
        fs.writeFileSync(CFG.pidFilePath, JSON.stringify({ parentPid: process.pid, childPid: child.pid }), "utf8");
      }
      setInterval(() => {}, 10000);
      break;
    }
    default:
      process.exit(1);
  }
})();
`;

  fs.writeFileSync(scriptPath, source, { encoding: "utf8", mode: 0o700 });
  if (process.platform !== "win32") {
    fs.chmodSync(scriptPath, 0o700);
  }
  return scriptPath;
}
