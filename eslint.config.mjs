import { builtinModules } from "node:module";
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";
import tseslint from "typescript-eslint";

const NODE_BARE_BUILTINS = [
  ...new Set(builtinModules.map((mod) => (mod.startsWith("node:") ? mod.slice(5) : mod))),
];

const SERVER_AND_DB_PACKAGES = [
  "fastify",
  "better-sqlite3",
  "sqlite3",
  "drizzle-orm",
];

const SERVER_AND_DB_PATTERNS = [
  {
    group: ["node:*"],
    message: "Node built-ins are forbidden in this layer.",
  },
  {
    group: ["@fastify/*"],
    message: "Fastify plugins are forbidden in this layer.",
  },
  {
    group: ["drizzle-orm/*"],
    message: "Database libraries are forbidden in this layer.",
  },
];

const FORBIDDEN_PURE_GLOBALS = [
  { name: "window", message: "DOM globals are forbidden in pure domain and contract modules." },
  { name: "document", message: "DOM globals are forbidden in pure domain and contract modules." },
  { name: "navigator", message: "DOM globals are forbidden in pure domain and contract modules." },
  { name: "localStorage", message: "Browser storage is forbidden in pure domain and contract modules." },
  { name: "sessionStorage", message: "Browser storage is forbidden in pure domain and contract modules." },
  { name: "fetch", message: "Network I/O is forbidden in pure domain and contract modules." },
  { name: "process", message: "Node globals are forbidden in pure domain and contract modules." },
  { name: "Buffer", message: "Node globals are forbidden in pure domain and contract modules." },
  {
    name: "globalThis",
    message: "globalThis is forbidden in pure domain and contract modules to preserve runtime purity.",
  },
];

const FORBIDDEN_PURE_SYNTAX = [
  {
    selector: "ImportExpression",
    message: "Dynamic import() is forbidden in pure domain and contract modules.",
  },
  {
    selector: "CallExpression[callee.name='require']",
    message: "require() is forbidden in pure domain and contract modules.",
  },
];

const SERVER_STORAGE_RESTRICTED_PATHS = [
  {
    name: "sqlite",
    message: "SQLite imports are restricted to src/server/storage/.",
  },
  {
    name: "node:sqlite",
    message: "SQLite imports are restricted to src/server/storage/.",
  },
  {
    name: "better-sqlite3",
    message: "SQLite driver imports are restricted to src/server/storage/.",
  },
  {
    name: "sqlite3",
    message: "SQLite driver imports are restricted to src/server/storage/.",
  },
  {
    name: "drizzle-orm",
    message: "ORM imports are restricted to src/server/storage/.",
  },
];

const SERVER_RESTRICTED_IMPORTS = {
  paths: [
    { name: "react", message: "Server modules cannot import React." },
    { name: "react-dom", message: "Server modules cannot import React DOM." },
    {
      name: "http",
      message: "Direct HTTP client imports are forbidden in server modules; use the ActivityWatch adapter.",
    },
    {
      name: "https",
      message: "Direct HTTPS client imports are forbidden in server modules; use the ActivityWatch adapter.",
    },
    {
      name: "node:http",
      message: "Direct node:http imports are forbidden in server modules; use the ActivityWatch adapter.",
    },
    {
      name: "node:https",
      message: "Direct node:https imports are forbidden in server modules; use the ActivityWatch adapter.",
    },
    {
      name: "child_process",
      message:
        "Subprocess execution in src/server is restricted to src/server/ai/process.ts (or src/server/icons/localApps.ts for macOS icon extraction).",
    },
    {
      name: "node:child_process",
      message:
        "Subprocess execution in src/server is restricted to src/server/ai/process.ts (or src/server/icons/localApps.ts for macOS icon extraction).",
    },
    ...SERVER_STORAGE_RESTRICTED_PATHS,
  ],
  patterns: [
    {
      group: ["react/*", "react-dom/*"],
      message: "Server modules cannot import React packages.",
    },
    {
      group: ["drizzle-orm/*"],
      message: "ORM imports are restricted to src/server/storage/.",
    },
    {
      group: ["../client/*", "../client/**", "../../client/*", "../../client/**", "**/client/**"],
      message: "Server modules cannot import from src/client.",
    },
    {
      group: ["../mcp", "../mcp/*", "../mcp/**", "../../mcp/*", "../../mcp/**", "**/mcp/**"],
      message: "Server modules cannot import from src/mcp.",
    },
    {
      group: ["../cli", "../cli/*", "../cli/**", "../../cli", "../../cli/*", "../../cli/**", "**/src/cli", "**/cli/**"],
      message: "Server modules cannot import from src/cli.",
    },
    {
      group: ["@modelcontextprotocol/*"],
      message: "MCP SDK imports belong strictly in src/mcp/.",
    },
  ],
};

const MCP_RESTRICTED_IMPORTS = {
  paths: [
    { name: "fastify", message: "MCP modules must call loopback Fastify over HTTP, not import Fastify." },
    { name: "react", message: "MCP modules cannot import React." },
    { name: "react-dom", message: "MCP modules cannot import React DOM." },
    { name: "http", message: "Use fetch strictly inside src/mcp/apiClient.ts." },
    { name: "https", message: "Use fetch strictly inside src/mcp/apiClient.ts." },
    { name: "node:http", message: "Use fetch strictly inside src/mcp/apiClient.ts." },
    { name: "node:https", message: "Use fetch strictly inside src/mcp/apiClient.ts." },
    ...SERVER_STORAGE_RESTRICTED_PATHS.map((entry) => ({
      name: entry.name,
      message: "MCP modules must never open SQLite; call the loopback Fastify service via src/mcp/apiClient.ts.",
    })),
  ],
  patterns: [
    {
      group: ["@fastify/*"],
      message: "MCP modules cannot import Fastify plugins.",
    },
    {
      group: ["react/*", "react-dom/*"],
      message: "MCP modules cannot import React packages.",
    },
    {
      group: ["drizzle-orm/*"],
      message: "MCP modules must never open SQLite or database drivers.",
    },
    {
      group: [
        "../server",
        "../server/*",
        "../server/**",
        "../../server",
        "../../server/*",
        "../../server/**",
        "**/src/server",
        "**/src/server/**",
      ],
      message: "MCP modules cannot import from src/server; use src/contracts and the Fastify HTTP API.",
    },
    {
      group: [
        "../client",
        "../client/*",
        "../client/**",
        "../../client",
        "../../client/*",
        "../../client/**",
        "**/src/client",
        "**/src/client/**",
      ],
      message: "MCP modules cannot import from src/client.",
    },
    {
      group: [
        "../cli",
        "../cli/*",
        "../cli/**",
        "../../cli",
        "../../cli/*",
        "../../cli/**",
        "**/src/cli",
        "**/src/cli/**",
      ],
      message: "MCP modules cannot import from src/cli.",
    },
  ],
};

const CLI_DOM_RESTRICTED_GLOBALS = [
  { name: "window", message: "DOM globals are forbidden in CLI modules." },
  { name: "document", message: "DOM globals are forbidden in CLI modules." },
  { name: "localStorage", message: "Browser storage is forbidden in CLI modules." },
];

const CLI_DYNAMIC_IMPORT_RESTRICTIONS = [
  {
    selector: "CallExpression[callee.property.name='getBuiltinModule']",
    message: "Dynamic built-in module loading is forbidden in CLI modules.",
  },
  {
    selector: "ImportExpression[source.type!='Literal']",
    message: "Dynamic non-literal import() is forbidden in CLI modules.",
  },
  {
    selector:
      "ImportExpression[source.value=/^(?:node:sqlite|sqlite|better-sqlite3|sqlite3|drizzle-orm(?:$|\\/)|react(?:$|\\/)|react-dom(?:$|\\/)|(?:\\.\\.\\/)+client(?:$|\\/))/]",
    message: "CLI modules cannot dynamically import SQLite, React, or src/client.",
  },
];

const CLI_RESTRICTED_IMPORTS = {
  paths: [
    { name: "react", message: "CLI modules cannot import React." },
    { name: "react-dom", message: "CLI modules cannot import React DOM." },
    { name: "http", message: "Use fetch strictly inside src/cli/httpClient.ts." },
    { name: "https", message: "Use fetch strictly inside src/cli/httpClient.ts." },
    { name: "node:http", message: "Use fetch strictly inside src/cli/httpClient.ts." },
    { name: "node:https", message: "Use fetch strictly inside src/cli/httpClient.ts." },
    ...SERVER_STORAGE_RESTRICTED_PATHS.map((entry) => ({
      name: entry.name,
      message: "CLI modules must never open SQLite directly; SQLite belongs strictly in src/server/storage/.",
    })),
  ],
  patterns: [
    {
      group: ["react/*", "react-dom/*"],
      message: "CLI modules cannot import React packages.",
    },
    {
      group: ["drizzle-orm/*"],
      message: "CLI modules must never open SQLite or database drivers.",
    },
    {
      group: [
        "../client",
        "../client/*",
        "../client/**",
        "../../client",
        "../../client/*",
        "../../client/**",
        "**/src/client",
        "**/src/client/**",
      ],
      message: "CLI modules cannot import from src/client.",
    },
  ],
};

const CROSS_LAYER_UI_OR_SERVER_PATTERNS = [
  "../server",
  "../server/*",
  "../server/**",
  "../client",
  "../client/*",
  "../client/**",
  "../mcp",
  "../mcp/*",
  "../mcp/**",
  "../cli",
  "../cli/*",
  "../cli/**",
  "**/server/**",
  "**/client/**",
  "**/mcp/**",
  "**/cli/**",
];

function createPureLayerConfig({
  files,
  packageImportRegex,
  packageImportMessage,
  crossLayerMessage,
}) {
  return {
    files,
    languageOptions: {
      globals: globals.es2024,
    },
    rules: {
      "no-restricted-globals": ["error", ...FORBIDDEN_PURE_GLOBALS],
      "no-restricted-syntax": ["error", ...FORBIDDEN_PURE_SYNTAX],
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: packageImportRegex,
              message: packageImportMessage,
            },
            {
              group: CROSS_LAYER_UI_OR_SERVER_PATTERNS,
              message: crossLayerMessage,
            },
          ],
        },
      ],
    },
  };
}

const CLIENT_RESTRICTED_SYNTAX = [
  {
    selector:
      "MemberExpression[property.name='fetch'][object.name=/^(window|globalThis|self)$/]",
    message:
      "Use DayspliceClient and its Transport interface instead of calling fetch through window/globalThis/self.",
  },
  {
    selector: "ImportExpression[source.value=/(?:\\.\\.\\/)+cli(?:$|\\/)/]",
    message: "Client modules cannot dynamically import CLI code.",
  },
];

const GRAPH_LAYOUT_IMPORT_RESTRICTION = {
  selector: "ImportDeclaration[source.value=/^d3-/]",
  message:
    "Import d3 force modules only in src/client/reports/graph/activityGraphLayout.ts so they stay in the lazily loaded graph chunk.",
};

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "coverage/**",
      "node_modules/**",
      "playwright-report/**",
      "test-results/**",
      ".claude/worktrees/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  ...tseslint.configs.stylistic,
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/consistent-type-imports": [
        "error",
        { prefer: "type-imports", fixStyle: "inline-type-imports" },
      ],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  // Pure domain boundary: allow only relative imports within src/domain (no packages, Node, DOM, Fastify, React, SQLite)
  createPureLayerConfig({
    files: ["src/domain/**/*.{ts,tsx}"],
    packageImportRegex: "^(?!\\.\\.?/)",
    packageImportMessage:
      "Domain modules cannot import external packages or Node built-ins; keep domain calculations pure.",
    crossLayerMessage: "Domain modules cannot import from src/server or src/client.",
  }),
  // Pure shared contracts boundary: allow only zod and relative contract imports
  createPureLayerConfig({
    files: ["src/contracts/**/*.{ts,tsx}"],
    packageImportRegex: "^(?!(?:zod$|\\.\\.?/))",
    packageImportMessage:
      "Contract modules may only import zod and relative contract modules to stay runtime-portable.",
    crossLayerMessage: "Contract modules cannot import from src/server or src/client.",
  }),
  // Browser React client boundary: no Node, no Fastify, no SQLite, no server imports, no direct fetch
  {
    files: ["src/client/**/*.{ts,tsx}"],
    plugins: {
      "react-hooks": reactHooks,
    },
    languageOptions: {
      globals: {
        ...globals.es2024,
        ...globals.browser,
      },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "no-restricted-globals": [
        "error",
        {
          name: "fetch",
          message:
            "Use DayspliceClient and its Transport interface instead of calling fetch directly in UI components.",
        },
        {
          name: "process",
          message: "Node globals are forbidden in browser client code.",
        },
        {
          name: "Buffer",
          message: "Node globals are forbidden in browser client code.",
        },
      ],
      "no-restricted-syntax": ["error", ...CLIENT_RESTRICTED_SYNTAX, GRAPH_LAYOUT_IMPORT_RESTRICTION],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            ...NODE_BARE_BUILTINS.map((name) => ({
              name,
              message: "Client modules cannot import Node built-ins.",
            })),
            ...SERVER_AND_DB_PACKAGES.map((name) => ({
              name,
              message: "Client modules cannot import Fastify or SQLite/ORM packages.",
            })),
          ],
          patterns: [
            ...SERVER_AND_DB_PATTERNS,
            {
              group: [
                "../server",
                "../server/*",
                "../server/**",
                "../../server/*",
                "../../server/**",
                "**/server/**",
              ],
              message:
                "Client modules cannot import from src/server; use src/contracts and DayspliceClient.",
            },
            {
              group: [
                "../mcp",
                "../mcp/*",
                "../mcp/**",
                "../../mcp/*",
                "../../mcp/**",
                "**/mcp/**",
                "@modelcontextprotocol/*",
              ],
              message: "Client modules cannot import MCP server code or SDK packages.",
            },
            {
              group: [
                "../cli",
                "../cli/*",
                "../cli/**",
                "../../cli",
                "../../cli/*",
                "../../cli/**",
                "**/src/cli",
                "**/cli/**",
              ],
              message: "Client modules cannot import CLI code.",
            },
          ],
        },
      ],
    },
  },
  // The force layout loads with the lazy graph chunk, so only its layout module may import d3-force
  {
    files: ["src/client/reports/graph/activityGraphLayout.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...CLIENT_RESTRICTED_SYNTAX],
    },
  },
  // Allow fetch strictly inside the browser HTTP transport adapter
  {
    files: ["src/client/api/httpTransport.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        {
          name: "process",
          message: "Node globals are forbidden in browser client code.",
        },
        {
          name: "Buffer",
          message: "Node globals are forbidden in browser client code.",
        },
      ],
      "no-restricted-syntax": "off",
    },
  },
  // Local Fastify service boundary: Node only, no React/DOM/client imports, no direct fetch/http outside adapter
  {
    files: ["src/server/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.es2024,
        ...globals.node,
      },
    },
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "window", message: "DOM globals are forbidden in server modules." },
        { name: "document", message: "DOM globals are forbidden in server modules." },
        { name: "localStorage", message: "Browser storage is forbidden in server modules." },
        {
          name: "fetch",
          message:
            "Keep outbound HTTP reads inside src/server/activitywatch/adapter.ts.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[property.name='fetch'][object.name=/^(globalThis|global|self)$/]",
          message:
            "Keep outbound HTTP reads inside src/server/activitywatch/adapter.ts.",
        },
        {
          selector: "ImportExpression[source.value=/(?:\\.\\.\\/)+cli(?:$|\\/)/]",
          message: "Server modules cannot dynamically import src/cli.",
        },
        {
          selector: "ImportExpression[source.value=/^(?:node:)?child_process$/]",
          message:
            "Dynamic child_process imports are restricted to src/server/ai/process.ts.",
        },
        {
          selector: "CallExpression[callee.property.name='getBuiltinModule']",
          message: "Dynamic built-in module loading is forbidden in server modules.",
        },
      ],
      "no-restricted-imports": ["error", SERVER_RESTRICTED_IMPORTS],
    },
  },
  // Allow node:child_process strictly inside the single hardened AI CLI subprocess runner and macOS local icon extractor
  {
    files: ["src/server/ai/process.ts", "src/server/icons/localApps.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: SERVER_RESTRICTED_IMPORTS.paths.filter(
            (entry) => entry.name !== "node:child_process",
          ),
          patterns: SERVER_RESTRICTED_IMPORTS.patterns,
        },
      ],
    },
  },
  // Allow SQLite/ORM strictly inside the storage adapter boundary
  {
    files: ["src/server/storage/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: SERVER_RESTRICTED_IMPORTS.paths.filter(
            (entry) =>
              !SERVER_STORAGE_RESTRICTED_PATHS.some((storage) => storage.name === entry.name),
          ),
          patterns: SERVER_RESTRICTED_IMPORTS.patterns.filter(
            (entry) => !entry.group.includes("drizzle-orm/*"),
          ),
        },
      ],
    },
  },
  // Allow fetch and node:http/node:https (for container host-gateway loopback Host rewrite) strictly inside the single ActivityWatch adapter
  {
    files: ["src/server/activitywatch/adapter.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "window", message: "DOM globals are forbidden in server modules." },
        { name: "document", message: "DOM globals are forbidden in server modules." },
        { name: "localStorage", message: "Browser storage is forbidden in server modules." },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: SERVER_RESTRICTED_IMPORTS.paths.filter(
            (entry) => entry.name !== "node:http" && entry.name !== "node:https",
          ),
          patterns: SERVER_RESTRICTED_IMPORTS.patterns,
        },
      ],
      "no-restricted-syntax": "off",
    },
  },
  // Allow lookup-pinned node:https/node:http strictly inside the bounded icon fetcher
  {
    files: ["src/server/icons/fetcher.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "window", message: "DOM globals are forbidden in server modules." },
        { name: "document", message: "DOM globals are forbidden in server modules." },
        { name: "localStorage", message: "Browser storage is forbidden in server modules." },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: SERVER_RESTRICTED_IMPORTS.paths.filter(
            (entry) => entry.name !== "node:http" && entry.name !== "node:https",
          ),
          patterns: SERVER_RESTRICTED_IMPORTS.patterns,
        },
      ],
      "no-restricted-syntax": "off",
    },
  },
  // Route registration modules keep all server restrictions AND stay decoupled from service startup/lifecycle
  {
    files: ["src/server/routes/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [...SERVER_RESTRICTED_IMPORTS.paths],
          patterns: [
            ...SERVER_RESTRICTED_IMPORTS.patterns,
            {
              regex: "^(?:\\.\\./)+(?:server/)?(?:service|main)(?:\\.[cm]?[jt]s)?$",
              message:
                "Route modules must stay decoupled from service startup and process entrypoints.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[property.name='fetch'][object.name=/^(globalThis|self)$/]",
          message:
            "Keep outbound HTTP reads inside src/server/activitywatch/adapter.ts.",
        },
        {
          selector:
            "ImportExpression[source.value=/^(?:react(?:$|\\/)|react-dom(?:$|\\/)|(?:node:)?child_process$|(?:\\.\\.\\/)+(?:(?:server\\/)?(?:service|main)(?:\\.[cm]?[jt]s)?$|client(?:$|\\/)))/]",
          message:
            "Route modules cannot dynamically import service startup, process entrypoints, child_process, React, or client modules.",
        },
        {
          selector: "CallExpression[callee.property.name='getBuiltinModule']",
          message: "Dynamic built-in module loading is forbidden in server route modules.",
        },
      ],
    },
  },
  // Standalone stdio MCP server boundary: Node only, never opens SQLite, never imports Fastify/server/client/React, fetch restricted to apiClient.ts
  {
    files: ["src/mcp/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.es2024,
        ...globals.node,
      },
    },
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "window", message: "DOM globals are forbidden in MCP modules." },
        { name: "document", message: "DOM globals are forbidden in MCP modules." },
        { name: "localStorage", message: "Browser storage is forbidden in MCP modules." },
        {
          name: "fetch",
          message: "Keep Fastify loopback HTTP calls strictly inside src/mcp/apiClient.ts.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[property.name='fetch'][object.name=/^(globalThis|self)$/]",
          message: "Keep Fastify loopback HTTP calls strictly inside src/mcp/apiClient.ts.",
        },
        {
          selector:
            "ImportExpression[source.value=/^(?:node:sqlite|sqlite|better-sqlite3|sqlite3|drizzle-orm(?:$|\\/)|fastify(?:$|\\/)|@fastify\\/|react(?:$|\\/)|react-dom(?:$|\\/)|(?:\\.\\.\\/)+(?:server|client)(?:$|\\/))/]",
          message:
            "MCP modules cannot dynamically import SQLite, Fastify, React, src/server, or src/client.",
        },
      ],
      "no-restricted-imports": ["error", MCP_RESTRICTED_IMPORTS],
    },
  },
  // Allow fetch strictly inside the single MCP loopback Fastify client
  {
    files: ["src/mcp/apiClient.ts"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "window", message: "DOM globals are forbidden in MCP modules." },
        { name: "document", message: "DOM globals are forbidden in MCP modules." },
        { name: "localStorage", message: "Browser storage is forbidden in MCP modules." },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ImportExpression[source.value=/^(?:node:sqlite|sqlite|better-sqlite3|sqlite3|drizzle-orm(?:$|\\/)|fastify(?:$|\\/)|@fastify\\/|react(?:$|\\/)|react-dom(?:$|\\/)|(?:\\.\\.\\/)+(?:server|client)(?:$|\\/))/]",
          message:
            "MCP modules cannot dynamically import SQLite, Fastify, React, src/server, or src/client.",
        },
      ],
    },
  },
  // Standalone CLI orchestration boundary: Node only, no React/DOM/client/SQLite direct imports, fetch restricted to src/cli/httpClient.ts
  {
    files: ["src/cli/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.es2024,
        ...globals.node,
      },
    },
    rules: {
      "no-restricted-globals": [
        "error",
        ...CLI_DOM_RESTRICTED_GLOBALS,
        {
          name: "fetch",
          message: "Keep loopback HTTP calls strictly inside src/cli/httpClient.ts.",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "MemberExpression[property.name='fetch'][object.name=/^(globalThis|global|self)$/]",
          message: "Keep loopback HTTP calls strictly inside src/cli/httpClient.ts.",
        },
        {
          selector:
            "MemberExpression[computed=true][object.name=/^(globalThis|global|self)$/]",
          message: "Avoid dynamic global lookups in CLI modules; keep HTTP inside src/cli/httpClient.ts.",
        },
        ...CLI_DYNAMIC_IMPORT_RESTRICTIONS,
      ],
      "no-restricted-imports": ["error", CLI_RESTRICTED_IMPORTS],
    },
  },
  // Allow fetch strictly inside the single CLI loopback HTTP client
  {
    files: ["src/cli/httpClient.ts"],
    rules: {
      "no-restricted-globals": ["error", ...CLI_DOM_RESTRICTED_GLOBALS],
      "no-restricted-syntax": ["error", ...CLI_DYNAMIC_IMPORT_RESTRICTIONS],
    },
  },
  // Scripts and config files
  {
    files: ["scripts/**/*.mjs", "*.config.{ts,mjs}"],
    languageOptions: {
      globals: {
        ...globals.es2024,
        ...globals.node,
      },
    },
  },
  // Tests
  {
    files: ["tests/**/*.{ts,tsx}", "e2e/**/*.ts"],
    languageOptions: {
      globals: {
        ...globals.es2024,
        ...globals.node,
        ...globals.browser,
      },
    },
  },
);
