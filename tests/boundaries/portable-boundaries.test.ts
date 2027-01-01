import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = process.cwd();

async function lintSnippet(relativeFilePath: string, code: string) {
  const eslint = new ESLint({ cwd: repoRoot });
  const [result] = await eslint.lintText(code, {
    filePath: path.resolve(repoRoot, relativeFilePath),
  });
  return result?.messages ?? [];
}

describe("portable architecture ESLint boundaries", () => {
  it("blocks Node, Fastify, SQLite, React subpaths, dynamic imports, and DOM/globalThis in src/domain (.ts and .tsx)", async () => {
    const messages = await lintSnippet(
      "src/domain/violation.ts",
      [
        'import fs from "node:fs";',
        'import Fastify from "fastify";',
        'import Database from "better-sqlite3";',
        'import { createRoot } from "react-dom/client";',
        'export const dyn = () => import("fastify");',
        "export const forbidden = [fs, Fastify, Database, createRoot, window.location, globalThis];",
      ].join("\n"),
    );

    const ruleIds = messages.map((message) => message.ruleId);
    expect(ruleIds.filter((id) => id === "no-restricted-imports")).toHaveLength(4);
    expect(ruleIds.filter((id) => id === "no-restricted-globals")).toHaveLength(2);
    expect(ruleIds).toContain("no-restricted-syntax");

    const tsxMessages = await lintSnippet(
      "src/domain/violation.tsx",
      ['import Fastify from "fastify";', "export const bad = Fastify;"].join("\n"),
    );
    expect(tsxMessages.map((m) => m.ruleId)).toContain("no-restricted-imports");
  });

  it("allows zod in src/contracts while blocking other packages, dynamic imports, and globalThis", async () => {
    const messages = await lintSnippet(
      "src/contracts/violation.ts",
      [
        'import { z } from "zod";',
        'import Fastify from "fastify";',
        'export const dyn = () => import("node:fs");',
        "export const bad = [z, Fastify, globalThis];",
      ].join("\n"),
    );

    const ruleIds = messages.map((message) => message.ruleId);
    expect(ruleIds.filter((id) => id === "no-restricted-imports")).toHaveLength(1);
    expect(ruleIds).toContain("no-restricted-globals");
    expect(ruleIds).toContain("no-restricted-syntax");
  });

  it("blocks direct fetch, window.fetch, globalThis.fetch, and server imports in React UI modules", async () => {
    const messages = await lintSnippet(
      "src/client/Violation.tsx",
      [
        'import { createDayspliceService } from "../server/service.ts";',
        'export const bad = () => [createDayspliceService, fetch("/api/v1/health"), window.fetch("/api/v1/health"), globalThis.fetch("/api/v1/health")];',
      ].join("\n"),
    );

    const ruleIds = messages.map((message) => message.ruleId);
    expect(ruleIds).toContain("no-restricted-imports");
    expect(ruleIds).toContain("no-restricted-globals");
    expect(ruleIds.filter((id) => id === "no-restricted-syntax")).toHaveLength(2);
  });

  it("blocks route modules from importing service lifecycle, React, or client code (including nested routes and dynamic imports)", async () => {
    const messages = await lintSnippet(
      "src/server/routes/violation.ts",
      [
        'import React from "react";',
        'import { App } from "../../client/App.tsx";',
        'import { createDayspliceService } from "../service.ts";',
        'export const dyn = () => import("../service.ts");',
        "export const bad = [React, App, createDayspliceService];",
      ].join("\n"),
    );

    const ruleIds = messages.map((message) => message.ruleId);
    expect(ruleIds.filter((id) => id === "no-restricted-imports")).toHaveLength(3);
    expect(ruleIds.filter((id) => id === "no-restricted-syntax")).toHaveLength(1);

    const nestedMessages = await lintSnippet(
      "src/server/routes/v1/violation.ts",
      [
        'import { createDayspliceService } from "../../service.ts";',
        'export const dynMain = () => import("../../main.ts");',
        "export const bad = createDayspliceService;",
      ].join("\n"),
    );

    const nestedRuleIds = nestedMessages.map((message) => message.ruleId);
    expect(nestedRuleIds.filter((id) => id === "no-restricted-imports")).toHaveLength(1);
    expect(nestedRuleIds.filter((id) => id === "no-restricted-syntax")).toHaveLength(1);
  });

  it("blocks fetch, globalThis.fetch, and node:http imports in src/server outside the ActivityWatch adapter", async () => {
    const routeMessages = await lintSnippet(
      "src/server/routes/violation.ts",
      [
        'import http from "node:http";',
        'export const bad = () => [http, fetch("http://127.0.0.1:5600"), globalThis.fetch("http://127.0.0.1:5600")];',
      ].join("\n"),
    );

    const routeRuleIds = routeMessages.map((message) => message.ruleId);
    expect(routeRuleIds).toContain("no-restricted-imports");
    expect(routeRuleIds).toContain("no-restricted-globals");
    expect(routeRuleIds).toContain("no-restricted-syntax");

    const adapterMessages = await lintSnippet(
      "src/server/activitywatch/adapter.ts",
      [
        'import http from "node:http";',
        'import https from "node:https";',
        'export const ok = () => [http, https, fetch("http://127.0.0.1:5600/api/0/buckets/")];',
      ].join("\n"),
    );
    expect(adapterMessages.filter((m) => m.ruleId === "no-restricted-globals")).toHaveLength(0);
    expect(adapterMessages.filter((m) => m.ruleId === "no-restricted-imports")).toHaveLength(0);

    const adapterBareHttpMessages = await lintSnippet(
      "src/server/activitywatch/adapter.ts",
      [
        'import https from "https";',
        "export const bad = https;",
      ].join("\n"),
    );
    expect(adapterBareHttpMessages.map((m) => m.ruleId)).toContain("no-restricted-imports");

    const siblingAwMessages = await lintSnippet(
      "src/server/activitywatch/other.ts",
      [
        'import https from "node:https";',
        "export const bad = https;",
      ].join("\n"),
    );
    expect(siblingAwMessages.map((m) => m.ruleId)).toContain("no-restricted-imports");
  });

  it("restricts node:sqlite, SQLite drivers, and ORM imports strictly to src/server/storage/", async () => {
    const routeMessages = await lintSnippet(
      "src/server/routes/violation.ts",
      [
        'import { DatabaseSync } from "node:sqlite";',
        'import Database from "better-sqlite3";',
        'import { sql } from "drizzle-orm";',
        "export const bad = [DatabaseSync, Database, sql];",
      ].join("\n"),
    );
    expect(routeMessages.filter((m) => m.ruleId === "no-restricted-imports")).toHaveLength(3);

    const storageMessages = await lintSnippet(
      "src/server/storage/ok.ts",
      [
        'import { DatabaseSync } from "node:sqlite";',
        "export const ok = DatabaseSync;",
      ].join("\n"),
    );
    expect(storageMessages.filter((m) => m.ruleId === "no-restricted-imports")).toHaveLength(0);
  });

  it("isolates src/mcp from SQLite, Fastify, React, src/server, src/client, src/cli, and restricts fetch strictly to src/mcp/apiClient.ts", async () => {
    const mcpViolationMessages = await lintSnippet(
      "src/mcp/violation.ts",
      [
        'import { DatabaseSync } from "node:sqlite";',
        'import Database from "better-sqlite3";',
        'import Fastify from "fastify";',
        'import React from "react";',
        'import { createApp } from "../server/app.ts";',
        'import { App } from "../client/App.tsx";',
        'import { runCli } from "../cli/run.ts";',
        'import http from "node:http";',
        'export const dyn = () => import("node:sqlite");',
        'export const bad = () => [DatabaseSync, Database, Fastify, React, createApp, App, runCli, http, fetch("http://127.0.0.1:43110"), globalThis.fetch("http://127.0.0.1:43110")];',
      ].join("\n"),
    );

    const ruleIds = mcpViolationMessages.map((m) => m.ruleId);
    expect(ruleIds.filter((id) => id === "no-restricted-imports")).toHaveLength(8);
    expect(ruleIds.filter((id) => id === "no-restricted-globals")).toHaveLength(1);
    expect(ruleIds.filter((id) => id === "no-restricted-syntax")).toHaveLength(2);

    const apiClientMessages = await lintSnippet(
      "src/mcp/apiClient.ts",
      [
        'export const ok = () => fetch("http://127.0.0.1:43110/api/v1/mcp/capabilities");',
      ].join("\n"),
    );
    expect(apiClientMessages.filter((m) => m.ruleId === "no-restricted-globals")).toHaveLength(0);

    const serverMcpMessages = await lintSnippet(
      "src/server/routes/violation.ts",
      [
        'import { createDayspliceMcpServer } from "../../mcp/server.ts";',
        'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
        "export const bad = [createDayspliceMcpServer, McpServer];",
      ].join("\n"),
    );
    expect(
      serverMcpMessages.filter((m) => m.ruleId === "no-restricted-imports"),
    ).toHaveLength(2);
  });

  it("restricts node:child_process in src/server/ai strictly to src/server/ai/process.ts (#105)", async () => {
    const providerMessages = await lintSnippet(
      "src/server/ai/providers/violation.ts",
      [
        'import { spawn } from "node:child_process";',
        'export const dyn = () => import("node:child_process");',
        "export const bad = spawn;",
      ].join("\n"),
    );
    expect(providerMessages.filter((m) => m.ruleId === "no-restricted-imports")).toHaveLength(1);
    expect(providerMessages.filter((m) => m.ruleId === "no-restricted-syntax")).toHaveLength(1);

    const routeMessages = await lintSnippet(
      "src/server/routes/aiViolation.ts",
      [
        'import { execFile } from "child_process";',
        'export const dyn = () => import("child_process");',
        "export const bad = execFile;",
      ].join("\n"),
    );
    expect(routeMessages.filter((m) => m.ruleId === "no-restricted-imports")).toHaveLength(1);
    expect(routeMessages.filter((m) => m.ruleId === "no-restricted-syntax")).toHaveLength(1);

    const processRunnerMessages = await lintSnippet(
      "src/server/ai/process.ts",
      [
        'import { spawn } from "node:child_process";',
        "export const ok = spawn;",
      ].join("\n"),
    );
    expect(processRunnerMessages.filter((m) => m.ruleId === "no-restricted-imports")).toHaveLength(
      0,
    );
  });
});
