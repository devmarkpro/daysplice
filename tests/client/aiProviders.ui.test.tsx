// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CONTRACT_VERSION,
  DEFAULT_AI_PROVIDER_SETTINGS_V1,
  type AiProvidersResponseV1,
  type AiProviderTestResponseV1,
} from "../../src/contracts/index.ts";
import { AiProvidersSection } from "../../src/client/ai/AiProvidersSection.tsx";
import { createDemoClient } from "../../src/client/day-review/demoClient.ts";

afterEach(() => {
  cleanup();
});

function buildLiveProvidersResponse(
  overrides: Partial<AiProvidersResponseV1> = {},
): AiProvidersResponseV1 {
  return {
    contractVersion: CONTRACT_VERSION,
    mode: "live",
    settings: {
      enabled: false,
      activeProvider: null,
      timeoutMs: 120_000,
      providers: {
        claude: { ...DEFAULT_AI_PROVIDER_SETTINGS_V1.providers.claude },
        codex: { ...DEFAULT_AI_PROVIDER_SETTINGS_V1.providers.codex },
        agy: { ...DEFAULT_AI_PROVIDER_SETTINGS_V1.providers.agy },
        opencode: { ...DEFAULT_AI_PROVIDER_SETTINGS_V1.providers.opencode },
      },
    },
    providers: [
      {
        id: "claude",
        label: "Claude Code",
        transport: "cli",
        status: "ready",
        available: true,
        version: "2.1.358",
        commandSource: "path",
        hasCustomExecutablePath: false,
        flagsVerified: true,
        missingFlags: [],
        allowedModels: ["default", "sonnet", "opus"],
        allowedEfforts: ["default", "low", "medium", "high"],
        error: null,
      },
      {
        id: "codex",
        label: "OpenAI Codex",
        transport: "cli",
        status: "not-installed",
        available: false,
        version: null,
        commandSource: "missing",
        hasCustomExecutablePath: false,
        flagsVerified: false,
        missingFlags: [],
        allowedModels: ["default", "gpt-5.4"],
        allowedEfforts: ["default", "low", "medium", "high"],
        error: {
          contractVersion: CONTRACT_VERSION,
          code: "not-installed",
          providerId: "codex",
          message: "OpenAI Codex CLI (codex) was not found or is not executable.",
          guidance: "Install OpenAI Codex on PATH or set ai.providers.codex.executablePath in owner-only config.json.",
          retryable: false,
        },
      },
    ],
    queue: { activeCount: 0, queuedCount: 0, maxQueued: 3 },
    checkedAt: "2026-03-09T10:00:00.000Z",
    ...overrides,
  };
}

describe("AiProvidersSection UI (#105)", () => {
  it("starts OFF by default, tracks unsaved changes, saves allowlisted model/effort, and displays synthetic ping success and actionable errors", async () => {
    const initial = buildLiveProvidersResponse();
    const loadAiProviders = vi.fn().mockResolvedValue(initial);
    const updateAiProviderSettings = vi.fn().mockImplementation(async (patch) => ({
      ok: true as const,
      response: buildLiveProvidersResponse({
        settings: {
          ...initial.settings,
          enabled: patch.enabled ?? initial.settings.enabled,
          activeProvider:
            patch.activeProvider !== undefined
              ? patch.activeProvider
              : initial.settings.activeProvider,
          providers: {
            ...initial.settings.providers,
            claude: {
              model: patch.providers?.claude?.model ?? initial.settings.providers.claude.model,
              effort: patch.providers?.claude?.effort ?? initial.settings.providers.claude.effort,
            },
          },
        },
      }),
    }));
    const testAiProvider = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true as const,
        response: {
          contractVersion: CONTRACT_VERSION,
          ok: true,
          providerId: "claude",
          transport: "cli",
          providerVersion: "2.1.358",
          model: "sonnet",
          effort: "high",
          latencyMs: 412,
          checkedAt: "2026-03-09T10:00:05.000Z",
          syntheticPingOnly: true,
          error: null,
        } satisfies AiProviderTestResponseV1,
      })
      .mockResolvedValueOnce({
        ok: true as const,
        response: {
          contractVersion: CONTRACT_VERSION,
          ok: false,
          providerId: "claude",
          transport: "cli",
          providerVersion: "2.1.358",
          model: "sonnet",
          effort: "high",
          latencyMs: 120,
          checkedAt: "2026-03-09T10:00:06.000Z",
          syntheticPingOnly: true,
          error: {
            contractVersion: CONTRACT_VERSION,
            code: "rate-limited",
            providerId: "claude",
            message: "Claude Code reported a rate limit.",
            guidance: "Wait briefly before retrying.",
            retryable: true,
          },
        } satisfies AiProviderTestResponseV1,
      });
    const onDirtyChange = vi.fn();

    render(
      <AiProvidersSection
        mode="live"
        loadAiProviders={loadAiProviders}
        updateAiProviderSettings={updateAiProviderSettings}
        testAiProvider={testAiProvider}
        onDirtyChange={onDirtyChange}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId("ai-provider-card-claude")).toBeTruthy();
    });

    // Master switch starts OFF
    expect(screen.getByRole("button", { name: "Off" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("ai-provider-status-claude").textContent).toBe("Ready");
    expect(screen.getByTestId("ai-provider-status-codex").textContent).toBe("Not installed");

    // Toggle On, select Claude Code, pick allowlisted model + effort -> marks dirty
    const claudeCard = screen.getByTestId("ai-provider-card-claude");
    fireEvent.click(screen.getByRole("button", { name: "On" }));
    fireEvent.click(within(claudeCard).getByRole("button", { name: "Use provider" }));
    fireEvent.change(screen.getByLabelText("Model", { selector: "#ai-model-claude" }), {
      target: { value: "sonnet" },
    });
    fireEvent.change(screen.getByLabelText("Effort", { selector: "#ai-effort-claude" }), {
      target: { value: "high" },
    });

    expect(screen.getByTestId("ai-providers-dirty-badge")).toBeTruthy();
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    // Save changes
    fireEvent.click(screen.getByRole("button", { name: "Save AI settings" }));
    await waitFor(() => {
      expect(screen.getByTestId("ai-providers-save-status")).toBeTruthy();
    });
    expect(updateAiProviderSettings).toHaveBeenCalledWith({
      enabled: true,
      activeProvider: "claude",
      providers: { claude: { model: "sonnet", effort: "high" } },
    });

    // Test connection -> synthetic ping success
    const testBtn = within(claudeCard).getByRole("button", { name: "Test connection" });
    fireEvent.click(testBtn);
    await waitFor(() => {
      expect(screen.getByTestId("ai-provider-test-ok-claude").textContent).toContain("412 ms");
    });

    // Second test -> actionable error with Retry test
    fireEvent.click(testBtn);
    await waitFor(() => {
      expect(screen.getByTestId("ai-provider-test-error-claude").textContent).toContain("rate-limited");
    });
    expect(screen.queryByTestId("ai-provider-test-ok-claude")).toBeNull();
    expect(screen.getByRole("button", { name: "Retry test" })).toBeTruthy();

    // Dirty draft survives Refresh detection without clearing navigation guard
    fireEvent.change(screen.getByLabelText("Model", { selector: "#ai-model-claude" }), {
      target: { value: "opus" },
    });
    expect(screen.getByTestId("ai-providers-dirty-badge")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Refresh detection" }));
    await waitFor(() => {
      expect(loadAiProviders).toHaveBeenCalledTimes(2);
    });
    expect((screen.getByLabelText("Model", { selector: "#ai-model-claude" }) as HTMLSelectElement).value).toBe("opus");
    expect(screen.getByTestId("ai-providers-dirty-badge")).toBeTruthy();
  });

  it("renders a clearly labeled Demo provider in Demo mode and succeeds locally with zero network requests", async () => {
    const demoClient = createDemoClient();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      render(
        <AiProvidersSection
          mode="demo"
          loadAiProviders={(signal) => demoClient.getAiProviders(signal)}
          updateAiProviderSettings={async (patch) => ({
            ok: true,
            response: await demoClient.updateAiProviderSettings(patch, "demo-csrf"),
          })}
          testAiProvider={async (id, req) => ({
            ok: true,
            response: await demoClient.testAiProvider(id, req ?? {}, "demo-csrf"),
          })}
          onDirtyChange={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getByTestId("ai-provider-card-demo")).toBeTruthy();
      });
      expect(screen.getByTestId("ai-demo-provider-notice")).toBeTruthy();
      expect(screen.getByTestId("ai-provider-status-demo").textContent).toBe("Demo provider");

      fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
      await waitFor(() => {
        expect(screen.getByTestId("ai-provider-test-ok-demo").textContent).toContain(
          "synthetic ping only",
        );
      });
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
