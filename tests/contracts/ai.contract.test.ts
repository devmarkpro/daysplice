import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  AI_PROVIDER_IDS,
  AI_RUN_ERROR_CODES,
  CONTRACT_VERSION,
  DEFAULT_AI_PROVIDER_SETTINGS_V1,
  parseAiProvidersResponseV1,
  parseAiProviderTestResponseV1,
  parseAiRunEnvelopeV1,
  parseAiRunErrorV1,
  parsePatchAiProviderSettingsRequestV1,
  parseTestAiProviderRequestV1,
} from "../../src/contracts/index.ts";

describe("AI CLI provider v1 JSON contract fixtures (#105)", () => {
  it("parses ai-providers.v1.json cleanly", () => {
    const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/ai-providers.v1.json");
    const raw: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

    const parsed = parseAiProvidersResponseV1(raw);
    expect(parsed.contractVersion).toBe(CONTRACT_VERSION);
    expect(parsed.mode).toBe("live");
    expect(parsed.settings.enabled).toBe(false);
    expect(parsed.providers.map((provider) => provider.id)).toEqual([...AI_PROVIDER_IDS]);
    expect(parsed.providers[0]?.status).toBe("ready");
    expect(parsed.providers[2]?.missingFlags).toEqual(["--input-format", "--json-schema"]);
    expect(parsed.queue.maxQueued).toBe(3);
  });

  it("parses ai-run-error.v1.json and validates all 10 required error classes", () => {
    const fixturePath = path.resolve(process.cwd(), "fixtures/contracts/ai-run-error.v1.json");
    const raw: unknown = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

    const parsed = parseAiRunErrorV1(raw);
    expect(parsed.code).toBe("policy-violation");
    expect(parsed.providerId).toBe("codex");
    expect(parsed.retryable).toBe(false);

    expect(AI_RUN_ERROR_CODES).toEqual([
      "not-installed",
      "not-authenticated",
      "unsupported-version",
      "rate-limited",
      "timeout",
      "cancelled",
      "output-too-large",
      "invalid-output",
      "policy-violation",
      "provider-error",
    ]);

    for (const code of AI_RUN_ERROR_CODES) {
      const error = parseAiRunErrorV1({
        contractVersion: CONTRACT_VERSION,
        code,
        providerId: "claude",
        message: `Example ${code} failure.`,
        guidance: `Actionable guidance for ${code}.`,
        retryable: code === "rate-limited" || code === "timeout",
      });
      expect(error.code).toBe(code);
    }
  });

  it("defaults master AI switch to OFF and rejects executablePath or flag-like model names in browser payloads", () => {
    expect(DEFAULT_AI_PROVIDER_SETTINGS_V1.enabled).toBe(false);
    expect(DEFAULT_AI_PROVIDER_SETTINGS_V1.activeProvider).toBeNull();

    expect(
      parsePatchAiProviderSettingsRequestV1({
        enabled: true,
        activeProvider: "claude",
        providers: { claude: { model: "sonnet", effort: "high" } },
      }),
    ).toEqual({
      enabled: true,
      activeProvider: "claude",
      providers: { claude: { model: "sonnet", effort: "high" } },
    });

    for (const forbidden of [
      {},
      { providers: {} },
      { providers: { claude: {} } },
      { executablePath: "/bin/sh" },
      { providers: { claude: { executablePath: "/bin/sh" } } },
      { providers: { claude: { model: "--dangerously-skip-permissions" } } },
      { providers: { claude: { model: "bad model with spaces" } } },
      { activeProvider: "demo" },
      { activeProvider: "ollama" },
      { timeoutMs: 100 },
    ]) {
      expect(() => parsePatchAiProviderSettingsRequestV1(forbidden)).toThrow();
    }

    expect(parseTestAiProviderRequestV1({})).toEqual({});
    expect(parseTestAiProviderRequestV1({ model: "sonnet", effort: "low" })).toEqual({
      model: "sonnet",
      effort: "low",
    });
    for (const forbiddenTest of [
      { executablePath: "/usr/bin/env" },
      { prompt: "custom prompt" },
      { model: "-p" },
    ]) {
      expect(() => parseTestAiProviderRequestV1(forbiddenTest)).toThrow();
    }
  });

  it("parses run envelopes and synthetic test connection responses", () => {
    const testResult = parseAiProviderTestResponseV1({
      contractVersion: CONTRACT_VERSION,
      ok: true,
      providerId: "claude",
      transport: "cli",
      providerVersion: "2.1.358",
      model: "sonnet",
      effort: "default",
      latencyMs: 842,
      checkedAt: "2026-03-09T10:00:01.000Z",
      syntheticPingOnly: true,
      error: null,
    });
    expect(testResult.syntheticPingOnly).toBe(true);

    const envelope = parseAiRunEnvelopeV1({
      contractVersion: CONTRACT_VERSION,
      runId: "run-001",
      providerId: "opencode",
      transport: "cli",
      providerVersion: "2.7.0",
      model: "default",
      effort: "default",
      priority: "interactive",
      status: "ok",
      latencyMs: 520,
      completedAt: "2026-03-09T10:00:02.000Z",
      error: null,
    });
    expect(envelope.status).toBe("ok");
  });
});
