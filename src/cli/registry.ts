import { agentIds } from "../shared/mcpSetup.ts";
import {
  AI_MAX_TIMEOUT_MS,
  AI_MIN_TIMEOUT_MS,
  AI_PROVIDER_IDS,
  CONFIG_SETTING_KEYS,
  MCP_ALL_SCOPES,
} from "../contracts/index.ts";

export type CliOptionValueType = "boolean" | "string" | "int";

export type CliHandlerId =
  | "serve"
  | "status"
  | "config.show"
  | "config.get"
  | "config.set"
  | "config.unset"
  | "icons.status"
  | "icons.refresh"
  | "icons.clear"
  | "ai.doctor"
  | "ai.setup"
  | `ai.autopilot.${"status" | "pause" | "resume" | "run" | "token"}`
  | "mcp.serve"
  | "mcp.setup"
  | "mcp.token.create"
  | "completion";

export const SUPPORTED_COMPLETION_SHELLS = ["zsh", "bash", "fish"] as const;
export type CompletionShell = (typeof SUPPORTED_COMPLETION_SHELLS)[number];

export interface CliOptionSpec {
  readonly long: string;
  readonly short?: string;
  readonly type: CliOptionValueType;
  readonly valueHint?: string;
  readonly enumValues?: readonly string[];
  readonly commaSeparated?: boolean;
  readonly pathHint?: "file" | "dir";
  readonly envVar?: string;
  readonly defaultLabel?: string;
  readonly min?: number;
  readonly max?: number;
  readonly description: string;
}

export interface CliPositionalSpec {
  readonly name: string;
  readonly required: boolean;
  readonly enumValues?: readonly string[];
  readonly description: string;
}

export interface CliCommandSpec {
  readonly name: string;
  readonly handlerId?: CliHandlerId;
  readonly summary: string;
  readonly description: string;
  readonly options: readonly CliOptionSpec[];
  readonly positionals?: readonly CliPositionalSpec[];
  readonly subcommands?: readonly CliCommandSpec[];
  readonly examples?: readonly string[];
}

export const GLOBAL_OPTIONS: readonly CliOptionSpec[] = [
  {
    long: "help",
    short: "h",
    type: "boolean",
    description: "Show help for the CLI or subcommand.",
  },
  {
    long: "version",
    short: "V",
    type: "boolean",
    description: "Print the Daysplice CLI version and contract version.",
  },
  {
    long: "data-dir",
    type: "string",
    valueHint: "path",
    pathHint: "dir",
    envVar: "DAYSPLICE_DATA_DIR",
    description: "Override the Daysplice data directory (SQLite, backups, config.json).",
  },
  {
    long: "config",
    type: "string",
    valueHint: "path",
    pathHint: "file",
    envVar: "DAYSPLICE_CONFIG_PATH",
    description: "Explicit path to owner-only config.json (default: <data-dir>/config.json).",
  },
  {
    long: "json",
    type: "boolean",
    description: "Output machine-readable JSON where supported.",
  },
];

const triggerFile: CliOptionSpec = { long: "token-file", type: "string", pathHint: "file", envVar: "DAYSPLICE_AUTOPILOT_TOKEN_FILE",
  description: "Owner-only trigger credential file (default: autopilot.token in the data directory)." };
const autopilotCommand: CliCommandSpec = {
  name: "autopilot", summary: "Control approved Autopilot runs.", options: [],
  description: "Configure actions in Settings first. Trigger credentials cannot approve changes or read activity.",
  subcommands: [
    { name: "token", summary: "Manage the local trigger credential.", description: "Provision a dedicated trigger credential.", options: [],
      subcommands: [{ name: "create", handlerId: "ai.autopilot.token", summary: "Register a trigger file.",
        description: "Write a new owner-only file and replace the registered trigger digest.", options: [triggerFile] }] },
    ...(["run", "status", "pause", "resume"] as const).map((name): CliCommandSpec => ({
      name, handlerId: `ai.autopilot.${name}`, summary: `Autopilot ${name}.`, description: "Contact the running loopback service. Returns metadata only.",
      options: [triggerFile, { long: "url", type: "string", description: "Daysplice loopback service URL." },
        ...name === "run" ? [
          { long: "date", type: "string", description: "Yesterday (default) or YYYY-MM-DD in the last seven days." },
          { long: "week", type: "string", description: "Include the approved weekly review for this date (YYYY-MM-DD)." },
          { long: "dry-run", type: "boolean", description: "Call the provider for a preview without applying changes." },
          { long: "wait", type: "boolean", description: "Wait up to 15 minutes for completion instead of 3 minutes." },
        ] as const : []],
    })),
  ],
};

export const CLI_COMMAND_TREE: CliCommandSpec = {
  name: "daysplice",
  summary: "Local-first ActivityWatch timeline review, editing, reports, and MCP server.",
  description:
    "Daysplice turns local ActivityWatch window, idle, and browser evidence into an editable day/week timeline, visual reports, and scoped local MCP access.",
  options: [],
  examples: [
    "daysplice serve --open",
    "daysplice serve --port 43110 --aw-url http://127.0.0.1:5600",
    "daysplice status --json",
    "daysplice config show",
    "daysplice mcp token create --id claude-readonly --write-token-file ~/.config/daysplice/mcp.token --register",
    "daysplice mcp serve --token-file ~/.config/daysplice/mcp.token",
    "daysplice completion zsh",
  ],
  subcommands: [
    {
      name: "serve",
      handlerId: "serve",
      summary: "Start the local loopback Daysplice web UI and API service.",
      description:
        "Starts the single-process loopback Fastify service serving the Daysplice web UI and /api/v1/* routes (single SQLite writer).",
      options: [
        {
          long: "host",
          type: "string",
          valueHint: "host",
          envVar: "DAYSPLICE_HOST",
          defaultLabel: "127.0.0.1",
          description:
            "Loopback bind host (127.0.0.1, localhost, or ::1; 0.0.0.0 / :: allowed only when DAYSPLICE_CONTAINER_MODE=true).",
        },
        {
          long: "port",
          short: "p",
          type: "int",
          valueHint: "port",
          min: 0,
          max: 65535,
          envVar: "DAYSPLICE_PORT",
          defaultLabel: "43110",
          description: "Loopback TCP port (0 picks an ephemeral port).",
        },
        {
          long: "aw-url",
          type: "string",
          valueHint: "url",
          envVar: "DAYSPLICE_AW_URL",
          defaultLabel: "http://127.0.0.1:5600",
          description:
            "Read-only ActivityWatch loopback URL (container host-gateway aliases allowed only when DAYSPLICE_CONTAINER_MODE=true).",
        },
        {
          long: "timezone",
          type: "string",
          valueHint: "iana",
          envVar: "DAYSPLICE_TIMEZONE",
          description: "Reporting IANA timezone (e.g. America/New_York, Europe/Amsterdam, UTC).",
        },
        {
          long: "open",
          type: "boolean",
          defaultLabel: "false",
          description: "Open Daysplice in your default browser once listening.",
        },
        {
          long: "demo",
          type: "boolean",
          defaultLabel: "false",
          description: "When paired with --open, open directly to the synthetic /demo workspace.",
        },
        {
          long: "no-serve-client",
          type: "boolean",
          envVar: "DAYSPLICE_SERVE_CLIENT=false",
          description: "Run API-only mode without serving static browser UI assets.",
        },
        {
          long: "proposal-ttl",
          type: "int",
          valueHint: "ms",
          min: 10_000,
          max: 3_600_000,
          envVar: "DAYSPLICE_MCP_PROPOSAL_TTL_MS",
          defaultLabel: "600000",
          description: "Expiry TTL in milliseconds for pending MCP edit/rule proposals.",
        },
        {
          long: "allow-mcp-write-proposals",
          type: "boolean",
          envVar: "DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true",
          defaultLabel: "false",
          description:
            "Opt in to UI-approved write-proposal tools on the loopback Streamable HTTP /mcp endpoint (still requires token write scopes and UI approval).",
        },
        {
          long: "quiet",
          type: "boolean",
          defaultLabel: "false",
          description: "Suppress non-error startup and request log output.",
        },
      ],
      examples: [
        "daysplice serve --open",
        "daysplice serve --open --demo",
        "daysplice serve --port 43120 --timezone Europe/Amsterdam",
      ],
    },
    {
      name: "status",
      handlerId: "status",
      summary: "Check local Daysplice service, ActivityWatch, and data path health.",
      description:
        "Probes the local loopback Daysplice service and ActivityWatch read-only endpoints, checks config.json permissions, and prints readiness diagnostics. Exits 0 when both services are ready and config permissions are valid; exits 1 when offline, missing watchers, or degraded.",
      options: [
        {
          long: "url",
          type: "string",
          valueHint: "url",
          envVar: "DAYSPLICE_URL",
          defaultLabel: "http://127.0.0.1:43110",
          description: "Loopback URL of the running Daysplice service to probe.",
        },
        {
          long: "aw-url",
          type: "string",
          valueHint: "url",
          envVar: "DAYSPLICE_AW_URL",
          defaultLabel: "http://127.0.0.1:5600",
          description: "Loopback URL of the local ActivityWatch server to probe.",
        },
        {
          long: "timeout",
          type: "int",
          valueHint: "ms",
          min: 100,
          max: 30_000,
          defaultLabel: "3000",
          description: "Probe timeout in milliseconds.",
        },
      ],
      examples: [
        "daysplice status",
        "daysplice status --json",
        "daysplice status --url http://127.0.0.1:43110",
      ],
    },
    {
      name: "config",
      summary: "Inspect and update resolved Daysplice paths and non-secret settings.",
      description:
        "Inspect local Daysplice paths and view or edit non-secret settings in owner-only config.json (mode 0600). Secrets and MCP tokens are never printed or modified by config commands.",
      options: [],
      subcommands: [
        {
          name: "show",
          handlerId: "config.show",
          summary: "Print resolved paths and non-secret effective configuration.",
          description:
            "Prints resolved data directory, config.json, SQLite database, and effective non-secret settings. Never prints API keys, bootstrap secrets, or MCP tokens.",
          options: [],
          examples: ["daysplice config show", "daysplice config show --json"],
        },
        {
          name: "get",
          handlerId: "config.get",
          summary: "Print the effective value of one allowlisted setting key.",
          description:
            "Prints the effective resolved value of a non-secret setting key (reportingTimeZone, activityWatchUrl, icons.enabled, icons.fetchOnline, icons.source, review.foldGapsUnderSeconds). Use --json to include configuredValue and source (config, env, or default).",
          options: [],
          positionals: [
            {
              name: "key",
              required: true,
              enumValues: CONFIG_SETTING_KEYS,
              description:
                "Allowlisted dot-path setting key (reportingTimeZone, activityWatchUrl, icons.enabled, icons.fetchOnline, icons.source, review.foldGapsUnderSeconds).",
            },
          ],
          examples: [
            "daysplice config get icons.fetchOnline",
            "daysplice config get review.foldGapsUnderSeconds --json",
            "daysplice config get reportingTimeZone",
          ],
        },
        {
          name: "set",
          handlerId: "config.set",
          summary: "Validate and persist a setting key in owner-only config.json.",
          description:
            "Validates a non-secret setting key and typed value, then atomically updates owner-only config.json (mode 0600) while preserving all existing settings, API keys, and MCP token hashes.",
          options: [],
          positionals: [
            {
              name: "key",
              required: true,
              enumValues: CONFIG_SETTING_KEYS,
              description:
                "Allowlisted dot-path setting key (reportingTimeZone, activityWatchUrl, icons.enabled, icons.fetchOnline, icons.source, review.foldGapsUnderSeconds).",
            },
            {
              name: "value",
              required: true,
              description:
                "Typed setting value (boolean true/false, icon source auto|duckduckgo|google, whole seconds 0-60 for review.foldGapsUnderSeconds, valid IANA timezone, or loopback ActivityWatch URL).",
            },
          ],
          examples: [
            "daysplice config set icons.fetchOnline false",
            "daysplice config set review.foldGapsUnderSeconds 0",
            "daysplice config set reportingTimeZone Europe/Amsterdam",
          ],
        },
        {
          name: "unset",
          handlerId: "config.unset",
          summary: "Remove a setting key from config.json to restore its env or default value.",
          description:
            "Removes an allowlisted non-secret setting key from owner-only config.json (mode 0600) so the environment or built-in default takes effect, preserving all other settings and secrets.",
          options: [],
          positionals: [
            {
              name: "key",
              required: true,
              enumValues: CONFIG_SETTING_KEYS,
              description:
                "Allowlisted dot-path setting key to remove from config.json.",
            },
          ],
          examples: [
            "daysplice config unset icons.fetchOnline",
            "daysplice config unset reportingTimeZone --json",
          ],
        },
      ],
      examples: [
        "daysplice config show",
        "daysplice config get icons.fetchOnline",
        "daysplice config set icons.fetchOnline false",
        "daysplice config unset icons.fetchOnline",
      ],
    },
    {
      name: "icons",
      summary: "Inspect, refresh, or clear the local cached app and website icon store.",
      description:
        "Manage the bounded owner-only icon cache (<data-dir>/icon-cache/) used for app and public website icons. Online fetching follows icons.enabled, icons.fetchOnline, and icons.source in config.json.",
      options: [],
      subcommands: [
        {
          name: "status",
          handlerId: "icons.status",
          summary: "Print icon preferences, cache directory, count, size, and version.",
          description:
            "Inspect effective icon preferences (enabled, fetchOnline, source) and local disk cache statistics without making network requests.",
          options: [],
          examples: ["daysplice icons status", "daysplice icons status --json"],
        },
        {
          name: "refresh",
          handlerId: "icons.refresh",
          summary: "Re-fetch cached icons or refresh one public website domain or app.",
          description:
            "Refreshes all cached icons (--all, default) or a single eligible public website (--domain) or application (--app), incrementing cacheVersion so open browser tabs reload fresh icons.",
          options: [
            {
              long: "all",
              type: "boolean",
              defaultLabel: "true",
              description: "Refresh every entry currently in the local icon cache.",
            },
            {
              long: "domain",
              type: "string",
              valueHint: "host",
              description: "Refresh one eligible public website domain (e.g. github.com).",
            },
            {
              long: "app",
              type: "string",
              valueHint: "name",
              description: "Refresh one application icon (local OS extraction or curated fallback).",
            },
          ],
          examples: [
            "daysplice icons refresh --all",
            "daysplice icons refresh --domain github.com",
            "daysplice icons refresh --app Slack --json",
          ],
        },
        {
          name: "clear",
          handlerId: "icons.clear",
          summary: "Remove all cached icon files and reset the local icon index.",
          description:
            "Deletes all locally cached icon blobs and negative-cache entries under <data-dir>/icon-cache/ and increments cacheVersion.",
          options: [],
          examples: ["daysplice icons clear", "daysplice icons clear --json"],
        },
      ],
      examples: [
        "daysplice icons status --json",
        "daysplice icons refresh --domain github.com",
        "daysplice icons clear",
      ],
    },
    {
      name: "ai",
      summary: "Diagnose and configure local Bring-your-own AI CLI providers.",
      description:
        "Inspect locally installed AI coding CLIs (claude, codex, agy, opencode), verify non-interactive flags, test synthetic connectivity, and persist owner-only config.json provider preferences.",
      options: [],
      subcommands: [
        autopilotCommand,
        {
          name: "doctor",
          handlerId: "ai.doctor",
          summary: "Check local AI CLI paths, versions, required flags, and optional live ping.",
          description:
            "Resolves local AI CLI binaries on PATH or owner-only config.json, verifies versions and required non-interactive flags, and—only with --live—runs a fixed synthetic ping with zero activity data.",
          options: [
            {
              long: "provider",
              type: "string",
              valueHint: "id",
              enumValues: AI_PROVIDER_IDS,
              description: "Restrict diagnostics to one provider (claude, codex, agy, opencode).",
            },
            {
              long: "live",
              type: "boolean",
              description:
                "Run a fixed synthetic JSON ping against ready providers to verify auth and output.",
            },
            {
              long: "timeout",
              type: "int",
              valueHint: "ms",
              min: AI_MIN_TIMEOUT_MS,
              max: AI_MAX_TIMEOUT_MS,
              defaultLabel: "120000",
              description: "Timeout in milliseconds for --live synthetic pings (5000–300000).",
            },
          ],
          examples: [
            "daysplice ai doctor",
            "daysplice ai doctor --provider claude --live",
            "daysplice ai doctor --json",
          ],
        },
        {
          name: "setup",
          handlerId: "ai.setup",
          summary: "Detect installed local AI CLIs and save your selected provider to config.json.",
          description:
            "Detects ready local AI CLI providers on PATH or config.json, asks for confirmation (or --yes), and atomically updates owner-only 0600 config.json without modifying secrets or custom executable paths.",
          options: [
            {
              long: "provider",
              type: "string",
              valueHint: "id",
              enumValues: AI_PROVIDER_IDS,
              description: "Select a specific ready provider (claude, codex, agy, opencode).",
            },
            {
              long: "enable",
              type: "boolean",
              description: "Also turn the master ai.enabled switch ON in config.json.",
            },
            {
              long: "yes",
              short: "y",
              type: "boolean",
              description: "Skip interactive confirmation prompt and write config.json.",
            },
          ],
          examples: [
            "daysplice ai setup",
            "daysplice ai setup --provider claude --enable --yes",
            "daysplice ai setup --provider opencode --yes --json",
          ],
        },
      ],
      examples: [
        "daysplice ai doctor",
        "daysplice ai doctor --provider claude --live --json",
        "daysplice ai setup --provider claude --yes",
      ],
    },
    {
      name: "mcp",
      summary: "Run the local stdio MCP server or provision scoped MCP tokens.",
      description:
        "Expose read-only or UI-approved write-proposal MCP access over stdio and manage scoped local MCP tokens without exposing secrets on the command line.",
      options: [],
      subcommands: [
        {
          name: "setup", handlerId: "mcp.setup", summary: "Print token-file setup for external agents.",
          description: "Print local stdio configuration for Claude Code, Codex, Antigravity or OpenCode. Does not issue a token.", options: [],
          positionals: [{ name: "agent", required: false, enumValues: agentIds, description: "Print one agent or all four." }],
        },
        {
          name: "serve",
          handlerId: "mcp.serve",
          summary: "Start the local read-only stdio MCP server targeting loopback Fastify.",
          description:
            "Starts the standalone stdio Model Context Protocol (MCP) server calling the local loopback Daysplice Fastify service over HTTP (never opens SQLite). Defaults to read-only mode; stdout carries exclusively MCP JSON-RPC frames.",
          options: [
            {
              long: "url",
              type: "string",
              valueHint: "url",
              envVar: "DAYSPLICE_URL",
              defaultLabel: "http://127.0.0.1:43110",
              description: "Loopback http:// origin of the running Daysplice Fastify service.",
            },
            {
              long: "token-file",
              type: "string",
              valueHint: "path",
              pathHint: "file",
              envVar: "DAYSPLICE_MCP_TOKEN_FILE",
              description:
                "Owner-only (chmod 600) file containing the scoped local MCP Bearer token.",
            },
            {
              long: "timeout",
              type: "int",
              valueHint: "ms",
              min: 500,
              max: 60_000,
              envVar: "DAYSPLICE_MCP_TIMEOUT_MS",
              defaultLabel: "10000",
              description: "Request timeout in milliseconds for loopback Fastify calls.",
            },
            {
              long: "allow-write-proposals",
              type: "boolean",
              envVar: "DAYSPLICE_MCP_ALLOW_WRITE_PROPOSALS=true",
              defaultLabel: "false",
              description:
                "Opt in to UI-approved edit/organization/rule proposal tools (still requires matching server token scopes and human UI approval).",
            },
          ],
          examples: [
            "daysplice mcp serve --token-file ~/.config/daysplice/mcp.token",
            "daysplice mcp serve --url http://127.0.0.1:43110 --token-file ~/.config/daysplice/mcp.token --allow-write-proposals",
          ],
        },
        {
          name: "token",
          summary: "Provision scoped local MCP tokens.",
          description:
            "Generate 256-bit scoped local MCP tokens, save them to owner-only 0600 files, and atomically register SHA-256 hashes in config.json.",
          options: [],
          subcommands: [
            {
              name: "create",
              handlerId: "mcp.token.create",
              summary: "Generate a scoped local MCP token (read-only defaults).",
              description:
                "Generates a 256-bit dsp_mcp_... token defaulting strictly to safe base read scopes (all sensitive fields redacted and writes disabled unless explicitly requested). Optionally writes the secret to a new 0600 file and/or atomically registers only its tokenSha256 in owner-only config.json.",
              options: [
                {
                  long: "id",
                  type: "string",
                  valueHint: "id",
                  defaultLabel: "local-agent-readonly",
                  description:
                    "Unique token identifier matching /^[a-zA-Z0-9_-]{1,64}$/ (used in config.json and audit provenance).",
                },
                {
                  long: "label",
                  type: "string",
                  valueHint: "text",
                  defaultLabel: "Local MCP Client (read-only)",
                  description: "Human-readable client label shown in Agent approvals and audit history.",
                },
                {
                  long: "scopes",
                  type: "string",
                  valueHint: "list",
                  enumValues: MCP_ALL_SCOPES,
                  commaSeparated: true,
                  defaultLabel: "base read-only scopes",
                  description:
                    "Comma-separated MCP scopes to grant (sensitive and write:* scopes stay OFF unless explicitly listed).",
                },
                {
                  long: "expires",
                  type: "string",
                  valueHint: "iso",
                  description:
                    "Optional future ISO-8601 expiry timestamp with timezone offset (e.g. 2027-01-31T23:59:59Z).",
                },
                {
                  long: "write-token-file",
                  type: "string",
                  valueHint: "path",
                  pathHint: "file",
                  description:
                    "Create a new owner-only (0600) token secret file (rejects existing files and symlinks; omits plaintext token from stdout).",
                },
                {
                  long: "register",
                  type: "boolean",
                  defaultLabel: "false",
                  description:
                    "Atomically merge only the tokenSha256 entry into owner-only config.json (preserves existing settings; rejects duplicates).",
                },
              ],
              examples: [
                "daysplice mcp token create",
                "daysplice mcp token create --id claude-readonly --label \"Claude Desktop\" --write-token-file ~/.config/daysplice/mcp.token --register",
                "daysplice mcp token create --id claude-propose --scopes read:devices,read:activity,read:timeline,read:organization,read:rules,read:reports,write:entries --register --json",
              ],
            },
          ],
          examples: [
            "daysplice mcp token create",
            "daysplice mcp token create --id claude-readonly --write-token-file ~/.config/daysplice/mcp.token --register",
          ],
        },
      ],
      examples: [
        "daysplice mcp token create --id claude-readonly --write-token-file ~/.config/daysplice/mcp.token --register",
        "daysplice mcp serve --token-file ~/.config/daysplice/mcp.token",
      ],
    },
    {
      name: "completion",
      handlerId: "completion",
      summary: "Generate shell completion scripts for zsh, bash, or fish.",
      description: [
        "Prints a shell completion script generated directly from the Daysplice CLI registry to stdout.",
        "",
        "Installation:",
        "  zsh:  mkdir -p ~/.zsh/completions && daysplice completion zsh > ~/.zsh/completions/_daysplice",
        "        (ensure fpath=(~/.zsh/completions $fpath) and autoload -Uz compinit && compinit in ~/.zshrc)",
        "  bash: mkdir -p ~/.local/share/bash-completion/completions && daysplice completion bash > ~/.local/share/bash-completion/completions/daysplice",
        "        (or add: eval \"$(daysplice completion bash)\" to ~/.bashrc)",
        "  fish: mkdir -p ~/.config/fish/completions && daysplice completion fish > ~/.config/fish/completions/daysplice.fish",
      ].join("\n"),
      options: [],
      positionals: [
        {
          name: "shell",
          required: true,
          enumValues: SUPPORTED_COMPLETION_SHELLS,
          description: "Target shell to generate completions for (zsh, bash, or fish).",
        },
      ],
      examples: [
        "daysplice completion zsh > ~/.zsh/completions/_daysplice",
        "daysplice completion bash > ~/.local/share/bash-completion/completions/daysplice",
        "daysplice completion fish > ~/.config/fish/completions/daysplice.fish",
      ],
    },
  ],
};

export function findCommandSpec(
  root: CliCommandSpec,
  commandPath: readonly string[],
): CliCommandSpec | null {
  let current = root;
  for (const segment of commandPath) {
    const next = current.subcommands?.find((sub) => sub.name === segment);
    if (next === undefined) {
      return null;
    }
    current = next;
  }
  return current;
}
