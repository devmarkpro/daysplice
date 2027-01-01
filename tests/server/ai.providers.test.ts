import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  AI_PROVIDER_IDS,
  AI_RUN_ERROR_CODES,
  type AiProviderIdV1,
  type AiRunErrorCodeV1,
} from "../../src/contracts/index.ts";
import { createAiService } from "../../src/server/ai/index.ts";
import { codexAiProvider } from "../../src/server/ai/providers/codex.ts";
import { resolveServerConfig } from "../../src/server/config.ts";
import {
  createFakeAiCliExecutable,
  type FakeAiCliInvocationRecord,
  type FakeAiCliScenario,
} from "../helpers/fakeAiCli.ts";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("local AI CLI provider adapters across all 4 CLIs and all 10 error classes (#105)", () => {
  it.each(AI_PROVIDER_IDS)(
    "verifies flags, stdin-only prompt delivery, and structured JSON output for %s",
    async (providerId: AiProviderIdV1) => {
      const dir = makeTempDir(`daysplice-provider-${providerId}-`);
      const recordPath = path.join(dir, "record.json");
      const exe = createFakeAiCliExecutable(dir, `fake-${providerId}`, {
        provider: providerId,
        scenario: "ok",
        version: "4.2.1",
        recordPath,
      });

      const config = resolveServerConfig({
        dataDir: path.join(dir, "data"),
        serveClient: false,
        ai: {
          providers: {
            [providerId]: { executablePath: exe },
          },
        },
      });
      const service = createAiService(config, {
        env: { PATH: "" },
        killGraceMs: 150,
      });

      try {
        const inspected = await service.inspectProviders({ providerIds: [providerId] });
        expect(inspected).toHaveLength(1);
        expect(inspected[0]?.status.status).toBe("ready");
        expect(inspected[0]?.status.version).toBe("4.2.1");
        expect(inspected[0]?.status.flagsVerified).toBe(true);
        expect(inspected[0]?.status.commandSource).toBe("config");
        expect(inspected[0]?.status.hasCustomExecutablePath).toBe(true);

        const ping = await service.testProvider(providerId);
        expect(ping.ok).toBe(true);
        expect(ping.providerId).toBe(providerId);
        expect(ping.providerVersion).toBe("4.2.1");
        expect(ping.syntheticPingOnly).toBe(true);
        expect(ping.error).toBeNull();

        const record = JSON.parse(fs.readFileSync(recordPath, "utf8")) as FakeAiCliInvocationRecord;
        expect(record.stdin).toContain("Daysplice connectivity check");
        expect(record.argv.join(" ")).not.toContain("Daysplice connectivity check");
        if (providerId === "codex") {
          const disabled = record.argv.flatMap((arg, i) => arg === "--disable" ? [record.argv[i + 1]] : []);
          expect(disabled).toEqual(expect.arrayContaining(["shell_tool", "unified_exec", "apps", "plugins"]));
          expect(codexAiProvider.requiredHelpFlags).toContain("--disable");
        }
        expect(record.cwdEntries).toEqual([]);
        expect(fs.existsSync(record.cwd)).toBe(false);
      } finally {
        service.shutdown();
      }
    },
  );

  it.each(AI_PROVIDER_IDS)(
    "detects and blocks unexpected tool-use events as policy-violation for %s",
    async (providerId: AiProviderIdV1) => {
      const dir = makeTempDir(`daysplice-tooluse-${providerId}-`);
      const exe = createFakeAiCliExecutable(dir, `fake-${providerId}`, {
        provider: providerId,
        scenario: "tool-use-event",
      });

      const config = resolveServerConfig({
        dataDir: path.join(dir, "data"),
        serveClient: false,
        ai: {
          providers: {
            [providerId]: { executablePath: exe },
          },
        },
      });
      const service = createAiService(config, {
        env: { PATH: "" },
        killGraceMs: 150,
      });

      try {
        const res = await service.testProvider(providerId);
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe("policy-violation");
        expect(res.error?.retryable).toBe(false);
      } finally {
        service.shutdown();
      }
    },
  );

  it("still rejects generic Codex tool calls even with tools disabled", () => {
    const event = { type: "item.started", item: { type: "tool_call", tool: "synthetic" } };
    expect(codexAiProvider.inspectStreamLine?.(JSON.stringify(event))).toBe("policy-violation");
  });

  it("explains account-specific Codex model rejection and honors the next explicit choice", async () => {
    const dir = makeTempDir("daysplice-codex-model-");
    const exe = createFakeAiCliExecutable(dir, "codex", {
      provider: "codex", scenario: "unsupported-model", secretStderrSentinel: "private-provider-detail",
    });
    const service = createAiService(resolveServerConfig({ dataDir: dir,
      ai: { providers: { codex: { executablePath: exe } } } }, {}), { env: { PATH: "" } });
    try {
      const failed = await service.testProvider("codex");
      expect(failed.error?.guidance).toContain("codex debug models");
      expect(failed.error?.retryable).toBe(false);
      expect(JSON.stringify(failed)).not.toContain("private-provider-detail");
      const passed = await service.testProvider("codex", { model: "gpt-6.2-astra", effort: "low" });
      expect(passed.ok).toBe(true);
      expect(service.getAiConfig().settings.providers.codex.model).toBe("default");
    } finally { service.shutdown(); }
  });

  it("maps every single one of the 10 error classes cleanly and redacts raw stderr", async () => {
    const observedCodes = new Set<AiRunErrorCodeV1>();
    const secretSentinel = "SUPER_PRIVATE_STDERR_LEAK_XYZ";

    const scenarios: readonly {
      readonly scenario: FakeAiCliScenario;
      readonly expectedCode: AiRunErrorCodeV1;
      readonly timeoutMs?: number;
    }[] = [
      { scenario: "unsupported-flag", expectedCode: "unsupported-version" },
      { scenario: "auth-error", expectedCode: "not-authenticated" },
      { scenario: "rate-limit", expectedCode: "rate-limited" },
      { scenario: "hang", expectedCode: "timeout", timeoutMs: 200 },
      { scenario: "oversized", expectedCode: "output-too-large" },
      { scenario: "garbage", expectedCode: "invalid-output" },
      { scenario: "schema-violation", expectedCode: "invalid-output" },
      { scenario: "tool-use-event", expectedCode: "policy-violation" },
      { scenario: "crash", expectedCode: "provider-error" },
    ];

    for (const entry of scenarios) {
      const dir = makeTempDir(`daysplice-err-${entry.scenario}-`);
      const exe = createFakeAiCliExecutable(dir, "fake-claude", {
        provider: "claude",
        scenario: entry.scenario,
        secretStderrSentinel: secretSentinel,
      });
      const config = resolveServerConfig({
        dataDir: path.join(dir, "data"),
        serveClient: false,
        ai: {
          providers: { claude: { executablePath: exe } },
        },
      });
      const service = createAiService(config, {
        env: { PATH: "" },
        killGraceMs: 150,
      });

      try {
        const res = await service.testProvider(
          "claude",
          {},
          entry.timeoutMs !== undefined ? { timeoutMs: entry.timeoutMs } : {},
        );
        expect(res.ok).toBe(false);
        expect(res.error?.code).toBe(entry.expectedCode);
        // Raw stderr sentinel must NEVER leak into API error message or guidance
        expect(JSON.stringify(res)).not.toContain(secretSentinel);
        if (res.error !== null) {
          observedCodes.add(res.error.code);
        }
      } finally {
        service.shutdown();
      }
    }

    // Also cover `not-installed` (empty PATH, no config override)
    const missingDir = makeTempDir("daysplice-err-missing-");
    const missingService = createAiService(
      resolveServerConfig({ dataDir: path.join(missingDir, "data"), serveClient: false }),
      { env: { PATH: "" } },
    );
    try {
      const missingRes = await missingService.testProvider("claude");
      expect(missingRes.ok).toBe(false);
      expect(missingRes.error?.code).toBe("not-installed");
      if (missingRes.error !== null) {
        observedCodes.add(missingRes.error.code);
      }
    } finally {
      missingService.shutdown();
    }

    // Also cover `cancelled`
    const cancelDir = makeTempDir("daysplice-err-cancel-");
    const hangExe = createFakeAiCliExecutable(cancelDir, "fake-claude", {
      provider: "claude",
      scenario: "hang",
    });
    const cancelService = createAiService(
      resolveServerConfig({
        dataDir: path.join(cancelDir, "data"),
        serveClient: false,
        ai: { providers: { claude: { executablePath: hangExe } } },
      }),
      { env: { PATH: "" }, killGraceMs: 150 },
    );
    try {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 150);
      const cancelRes = await cancelService.testProvider("claude", {}, { signal: controller.signal });
      expect(cancelRes.ok).toBe(false);
      expect(cancelRes.error?.code).toBe("cancelled");
      if (cancelRes.error !== null) {
        observedCodes.add(cancelRes.error.code);
      }
    } finally {
      cancelService.shutdown();
    }

    expect([...observedCodes].sort()).toEqual([...AI_RUN_ERROR_CODES].sort());
  });

  it("rejects non-zero --version or --help probes in doctor instead of reporting ready", async () => {
    const dir = makeTempDir("daysplice-doctor-fail-");
    const badVersionExe = path.join(dir, "bad-version");
    fs.writeFileSync(
      badVersionExe,
      `#!${process.execPath}
const a = process.argv.slice(2);
if (a.includes("--version")) { process.stderr.write("Error: binary corrupted\\n"); process.exit(1); }
if (a.includes("--help")) { console.log("--print --output-format --json-schema --tools --strict-mcp-config --disable-slash-commands --no-session-persistence --permission-prompts"); process.exit(0); }
`,
      { encoding: "utf8", mode: 0o700 },
    );

    const badHelpExe = path.join(dir, "bad-help");
    fs.writeFileSync(
      badHelpExe,
      `#!${process.execPath}
const a = process.argv.slice(2);
if (a.includes("--version")) { console.log("2.1.0"); process.exit(0); }
if (a.includes("--help")) { console.log("--print --output-format --json-schema --tools --strict-mcp-config --disable-slash-commands --no-session-persistence --permission-prompts"); process.exit(2); }
`,
      { encoding: "utf8", mode: 0o700 },
    );

    const service = createAiService(
      resolveServerConfig({
        dataDir: path.join(dir, "data"),
        serveClient: false,
        ai: {
          providers: {
            claude: { executablePath: badVersionExe },
            codex: { executablePath: badHelpExe },
          },
        },
      }),
      { env: { PATH: "" } },
    );

    try {
      const [claudeRep] = await service.inspectProviders({ providerIds: ["claude"] });
      expect(claudeRep?.status.available).toBe(false);
      expect(claudeRep?.status.status).toBe("error");
      expect(claudeRep?.status.version).toBeNull();

      const [codexRep] = await service.inspectProviders({ providerIds: ["codex"] });
      expect(codexRep?.status.available).toBe(false);
      expect(codexRep?.status.status).not.toBe("ready");
    } finally {
      service.shutdown();
    }
  });
});
