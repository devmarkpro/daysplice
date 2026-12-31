export type CliOptionValueType = "boolean" | "string" | "int";

export type CliHandlerId = "serve" | "status" | "config.show";

export interface CliOptionSpec {
  readonly long: string;
  readonly short?: string;
  readonly type: CliOptionValueType;
  readonly valueHint?: string;
  readonly enumValues?: readonly string[];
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
          description: "Loopback bind host (127.0.0.1, localhost, or ::1 only).",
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
          description: "Read-only local ActivityWatch loopback URL.",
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
      summary: "Inspect resolved Daysplice paths and non-secret settings.",
      description: "Inspect local Daysplice paths and effective configuration.",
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
      ],
      examples: ["daysplice config show", "daysplice config show --json"],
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
