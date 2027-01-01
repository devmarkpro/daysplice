import { useEffect, useRef, useState } from "react";
import {
  AI_PROVIDER_IDS,
  type AiDisplayProviderIdV1,
  type AiEffortLevelV1,
  type AiModelIdV1,
  type AiProviderIdV1,
  type AiProviderSettingsV1,
  type AiProviderStatusV1,
  type AiProvidersResponseV1,
  type AiProviderTestResponseV1,
  type PartialAiProviderPreferenceV1,
  type PatchAiProviderSettingsRequestV1,
  type TestAiProviderRequestV1,
} from "../../contracts/index.ts";
import type { ReviewMode } from "../day-review/useDayReview.ts";
import styles from "./AiProvidersSection.module.css";

export interface AiProvidersSectionProps {
  readonly mode: ReviewMode;
  readonly loadAiProviders: (signal?: AbortSignal) => Promise<AiProvidersResponseV1>;
  readonly updateAiProviderSettings: (
    request: PatchAiProviderSettingsRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: AiProvidersResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly testAiProvider: (
    providerId: AiDisplayProviderIdV1,
    request?: TestAiProviderRequestV1,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly ok: true; readonly response: AiProviderTestResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly onDirtyChange: (dirty: boolean) => void;
}

function cloneAiSettings(settings: AiProviderSettingsV1): AiProviderSettingsV1 {
  return {
    enabled: settings.enabled,
    activeProvider: settings.activeProvider,
    timeoutMs: settings.timeoutMs,
    providers: {
      claude: { ...settings.providers.claude },
      codex: { ...settings.providers.codex },
      agy: { ...settings.providers.agy },
      opencode: { ...settings.providers.opencode },
    },
  };
}

function aiSettingsEqual(a: AiProviderSettingsV1, b: AiProviderSettingsV1): boolean {
  if (a.enabled !== b.enabled || a.activeProvider !== b.activeProvider || a.timeoutMs !== b.timeoutMs) {
    return false;
  }
  return AI_PROVIDER_IDS.every(
    (id) =>
      a.providers[id].model === b.providers[id].model &&
      a.providers[id].effort === b.providers[id].effort,
  );
}

function statusBadgeLabel(provider: AiProviderStatusV1): string {
  switch (provider.status) {
    case "ready":
      return "Ready";
    case "demo":
      return "Demo provider";
    case "not-installed":
      return "Not installed";
    case "unsupported-version":
      return "Unsupported flags";
    case "error":
      return "Check failed";
  }
}

function statusBadgeTone(provider: AiProviderStatusV1): "ok" | "warn" | "accent" | "neutral" {
  switch (provider.status) {
    case "ready":
      return "ok";
    case "demo":
      return "accent";
    case "unsupported-version":
    case "error":
      return "warn";
    case "not-installed":
      return "neutral";
  }
}

function commandSourceLabel(provider: AiProviderStatusV1): string {
  switch (provider.commandSource) {
    case "path":
      return "PATH";
    case "config":
      return "config.json";
    case "demo":
      return "Local synthetic double";
    case "missing":
      return "Not found";
  }
}

function effortDisplayLabel(effort: AiEffortLevelV1): string {
  switch (effort) {
    case "default":
      return "CLI default";
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "max":
      return "Max";
  }
}

function modelDisplayLabel(model: AiModelIdV1): string {
  return model === "default" ? "CLI default" : model;
}

function formatProviderVersion(version: string | null): string {
  if (version === null) {
    return "Not detected";
  }
  return /^\d/.test(version) ? `v${version}` : version;
}

export function AiProvidersSection({
  mode,
  loadAiProviders,
  updateAiProviderSettings,
  testAiProvider,
  onDirtyChange,
}: AiProvidersSectionProps) {
  const [reloadCount, setReloadCount] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadState, setLoadState] = useState<
    | { readonly status: "loading" }
    | { readonly status: "ready"; readonly data: AiProvidersResponseV1 }
    | { readonly status: "error"; readonly message: string }
  >({ status: "loading" });

  const [draftSettings, setDraftSettings] = useState<AiProviderSettingsV1 | null>(null);
  const [savedDemoPref, setSavedDemoPref] = useState<{
    readonly model: AiModelIdV1;
    readonly effort: AiEffortLevelV1;
  }>({ model: "default", effort: "default" });
  const [draftDemoPref, setDraftDemoPref] = useState<{
    readonly model: AiModelIdV1;
    readonly effort: AiEffortLevelV1;
  }>({ model: "default", effort: "default" });
  const isDirtyRef = useRef(false);

  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const [testingProviderId, setTestingProviderId] = useState<AiDisplayProviderIdV1 | null>(null);
  const [testResults, setTestResults] = useState<
    Partial<Record<AiDisplayProviderIdV1, AiProviderTestResponseV1>>
  >({});
  const [testTransportErrors, setTestTransportErrors] = useState<
    Partial<Record<AiDisplayProviderIdV1, string>>
  >({});
  const [liveStatusAnnouncement, setLiveStatusAnnouncement] = useState<string | null>(null);
  const saveErrorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    async function fetchProviders(): Promise<void> {
      setIsRefreshing(true);
      try {
        const data = await loadAiProviders(controller.signal);
        if (!controller.signal.aborted) {
          setLoadState({ status: "ready", data });
          if (data.demoPreference && !isDirtyRef.current) {
            setSavedDemoPref(data.demoPreference);
            setDraftDemoPref(data.demoPreference);
          }
          // Preserve an unsaved dirty draft across background detection refreshes
          setDraftSettings((current) =>
            current !== null && isDirtyRef.current ? current : cloneAiSettings(data.settings),
          );
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          error instanceof Error && error.message.length > 0
            ? error.message
            : "Could not inspect local AI CLI providers.";
        setLoadState((prev) => (prev.status === "ready" ? prev : { status: "error", message }));
        if (isDirtyRef.current) {
          setSaveError(message);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsRefreshing(false);
        }
      }
    }

    void fetchProviders();
    return () => {
      controller.abort();
    };
  }, [loadAiProviders, mode, reloadCount]);

  const savedSettings = loadState.status === "ready" ? loadState.data.settings : null;
  const demoPrefDirty =
    mode === "demo" &&
    (draftDemoPref.model !== savedDemoPref.model || draftDemoPref.effort !== savedDemoPref.effort);
  const isDirty =
    savedSettings !== null &&
    draftSettings !== null &&
    (!aiSettingsEqual(savedSettings, draftSettings) || demoPrefDirty);

  useEffect(() => {
    isDirtyRef.current = isDirty;
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => {
    if (saveError !== null) {
      saveErrorRef.current?.focus();
    }
  }, [saveError]);

  useEffect(() => {
    return () => {
      onDirtyChange(false);
    };
  }, [onDirtyChange]);

  function updateDraft(updater: (current: AiProviderSettingsV1) => AiProviderSettingsV1): void {
    setDraftSettings((current) => (current === null ? null : updater(current)));
    setSaveError(null);
    setSaveMessage(null);
  }

  async function handleSave(): Promise<void> {
    if (draftSettings === null || savedSettings === null || isSaving || !isDirty) {
      return;
    }

    const patch: {
      enabled?: boolean;
      activeProvider?: AiProviderIdV1 | null;
      timeoutMs?: number;
      providers?: {
        claude?: PartialAiProviderPreferenceV1;
        codex?: PartialAiProviderPreferenceV1;
        agy?: PartialAiProviderPreferenceV1;
        opencode?: PartialAiProviderPreferenceV1;
      };
    } = {};

    if (draftSettings.enabled !== savedSettings.enabled) {
      patch.enabled = draftSettings.enabled;
    }
    if (draftSettings.activeProvider !== savedSettings.activeProvider) {
      patch.activeProvider = draftSettings.activeProvider;
    }
    if (draftSettings.timeoutMs !== savedSettings.timeoutMs) {
      patch.timeoutMs = draftSettings.timeoutMs;
    }

    const providerPatches: {
      claude?: PartialAiProviderPreferenceV1;
      codex?: PartialAiProviderPreferenceV1;
      agy?: PartialAiProviderPreferenceV1;
      opencode?: PartialAiProviderPreferenceV1;
    } = {};
    for (const id of AI_PROVIDER_IDS) {
      const nextPref = draftSettings.providers[id];
      const prevPref = savedSettings.providers[id];
      const entryPatch: { model?: AiModelIdV1; effort?: AiEffortLevelV1 } = {};
      if (nextPref.model !== prevPref.model) {
        entryPatch.model = nextPref.model;
      }
      if (nextPref.effort !== prevPref.effort) {
        entryPatch.effort = nextPref.effort;
      }
      if (Object.keys(entryPatch).length > 0) {
        providerPatches[id] = entryPatch;
      }
    }
    if (Object.keys(providerPatches).length > 0) {
      patch.providers = providerPatches;
    }

    setIsSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    const update = mode === "demo" ? { ...patch, enabled: draftSettings.enabled, demoPreference: draftDemoPref } : patch;
    const result = await updateAiProviderSettings(update);
    setIsSaving(false);

    if (result.ok) {
      setLoadState({ status: "ready", data: result.response });
      setDraftSettings(cloneAiSettings(result.response.settings));
      if (mode === "demo") {
        setSavedDemoPref({ ...draftDemoPref });
      }
      setSaveMessage(
        mode === "demo"
          ? "Demo AI provider preferences updated in memory."
          : "Saved local AI provider preferences to owner-only config.json.",
      );
    } else {
      setSaveError(result.message);
    }
  }

  function handleReset(): void {
    if (savedSettings === null) {
      return;
    }
    setDraftSettings(cloneAiSettings(savedSettings));
    setDraftDemoPref({ ...savedDemoPref });
    setSaveError(null);
    setSaveMessage(null);
  }

  function clearProviderTestState(providerId: AiDisplayProviderIdV1): void {
    setTestResults((prev) => ({ ...prev, [providerId]: undefined }));
    setTestTransportErrors((prev) => ({ ...prev, [providerId]: undefined }));
  }

  async function handleTestProvider(provider: AiProviderStatusV1): Promise<void> {
    if (testingProviderId !== null) {
      return;
    }

    const model =
      provider.id === "demo"
        ? draftDemoPref.model
        : (draftSettings?.providers[provider.id].model ?? "default");
    const effort =
      provider.id === "demo"
        ? draftDemoPref.effort
        : (draftSettings?.providers[provider.id].effort ?? "default");

    setTestingProviderId(provider.id);
    clearProviderTestState(provider.id);
    setLiveStatusAnnouncement(`Testing synthetic connection to ${provider.label}…`);

    const result = await testAiProvider(provider.id, { model, effort });
    setTestingProviderId(null);

    if (result.ok) {
      setTestResults((prev) => ({ ...prev, [provider.id]: result.response }));
      setLiveStatusAnnouncement(
        result.response.ok
          ? `Connected to ${provider.label} in ${String(result.response.latencyMs)} ms (synthetic ping only).`
          : `${provider.label} test failed: ${result.response.error?.message ?? "provider error"}`,
      );
    } else {
      setTestTransportErrors((prev) => ({ ...prev, [provider.id]: result.message }));
      setLiveStatusAnnouncement(`${provider.label} test failed: ${result.message}`);
    }
  }

  return (
    <div className={styles.section} data-testid="ai-providers-section">
      <div className={styles.subHeader}>
        <div>
          <h3 className={styles.subTitle}>Bring-your-own local AI CLIs</h3>
          <p className={styles.subLead}>
            Connect your own already-authenticated local CLI (Claude Code, Codex, Antigravity, or
            OpenCode). Daysplice never stores API keys and sends zero activity data from this panel.
          </p>
        </div>
        <div className={styles.badgeRow}>
          {isDirty && (
            <span
              className={styles.statusBadge}
              data-tone="accent"
              data-testid="ai-providers-dirty-badge"
            >
              Unsaved AI changes
            </span>
          )}
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={isRefreshing || isSaving || testingProviderId !== null}
            aria-busy={isRefreshing ? "true" : undefined}
            onClick={() => {
              setReloadCount((c) => c + 1);
            }}
          >
            {isRefreshing ? "Refreshing…" : "Refresh detection"}
          </button>
        </div>
      </div>

      {mode === "demo" && (
        <div className={styles.noticeBanner} role="note" data-testid="ai-demo-provider-notice">
          <span>
            Demo mode uses a labeled local <strong>Demo provider</strong> for synthetic pings and
            in-memory preferences, making zero API or network requests.
          </span>
        </div>
      )}

      {loadState.status === "loading" && (
        <p className={styles.fieldHint} role="status" aria-busy="true">
          Inspecting installed local AI CLIs and verifying non-interactive flags…
        </p>
      )}

      {loadState.status === "error" && (
        <div className={styles.errorBanner} role="alert" data-testid="ai-providers-load-error">
          <span>{loadState.message}</span>
          <button
            type="button"
            className={styles.secondaryButton}
            onClick={() => {
              setLoadState({ status: "loading" });
              setReloadCount((c) => c + 1);
            }}
          >
            Retry
          </button>
        </div>
      )}

      {loadState.status === "ready" && draftSettings !== null && (
        <>
          <fieldset className={styles.fieldGroup} disabled={isSaving}>
            <legend>Enable local AI features</legend>
            <div className={styles.modeSwitch}>
              <button
                type="button"
                aria-pressed={!draftSettings.enabled}
                onClick={() => updateDraft((curr) => ({ ...curr, enabled: false }))}
              >
                Off
              </button>
              <button
                type="button"
                aria-pressed={draftSettings.enabled}
                onClick={() => updateDraft((curr) => ({ ...curr, enabled: true }))}
              >
                On
              </button>
            </div>
            <p className={styles.fieldHint}>
              Off by default. Turning this on allows future AI features to invoke your selected
              local CLI; <strong>Test connection</strong> below sends only a fixed synthetic ping
              with zero ActivityWatch data.
            </p>
          </fieldset>

          {liveStatusAnnouncement !== null && (
            <p className={styles.fieldHint} role="status" aria-atomic="true">
              {liveStatusAnnouncement}
            </p>
          )}

          <div className={styles.providerList} data-testid="ai-provider-cards">
            {loadState.data.providers.map((provider) => {
              const liveProviderId: AiProviderIdV1 | null =
                provider.id === "demo" ? null : provider.id;
              const isSelected =
                liveProviderId === null || draftSettings.activeProvider === liveProviderId;
              const selectedModel =
                liveProviderId === null
                  ? draftDemoPref.model
                  : draftSettings.providers[liveProviderId].model;
              const selectedEffort =
                liveProviderId === null
                  ? draftDemoPref.effort
                  : draftSettings.providers[liveProviderId].effort;
              const modelSelectId = `ai-model-${provider.id}`;
              const effortSelectId = `ai-effort-${provider.id}`;
              const testResult = testResults[provider.id];
              const transportError = testTransportErrors[provider.id];
              const isTestingThis = testingProviderId === provider.id;

              return (
                <article
                  key={provider.id}
                  className={styles.providerCard}
                  data-active={isSelected ? "true" : "false"}
                  data-testid={`ai-provider-card-${provider.id}`}
                >
                  <div className={styles.providerHeader}>
                    <div className={styles.providerTitleWrap}>
                      <h4 className={styles.providerName}>{provider.label}</h4>
                      <p className={styles.providerMeta}>
                        {formatProviderVersion(provider.version)} · {commandSourceLabel(provider)}
                        {provider.hasCustomExecutablePath ? " (custom path)" : ""}
                      </p>
                    </div>
                    <div className={styles.badgeRow}>
                      <span
                        className={styles.statusBadge}
                        data-tone={statusBadgeTone(provider)}
                        data-testid={`ai-provider-status-${provider.id}`}
                      >
                        {statusBadgeLabel(provider)}
                      </span>
                    </div>
                  </div>

                  {provider.status === "not-installed" && provider.error !== null && (
                    <p className={styles.fieldHint}>{provider.error.guidance}</p>
                  )}

                  {provider.status !== "not-installed" && provider.error !== null && (
                    <div className={styles.errorBanner} role="alert">
                      <div className={styles.errorBody}>
                        <span>
                          <strong>{provider.error.code}</strong>: {provider.error.message}
                        </span>
                        <p className={styles.errorGuidance}>{provider.error.guidance}</p>
                      </div>
                    </div>
                  )}

                  {provider.available && (
                    <div className={styles.pickerGrid}>
                      <div className={styles.pickerField}>
                        <label htmlFor={modelSelectId}>Model</label>
                        <select
                          id={modelSelectId}
                          className={styles.pickerSelect}
                          value={selectedModel}
                          disabled={isSaving || provider.allowedModels.length <= 1}
                          onChange={(event) => {
                            const value = event.target.value as AiModelIdV1;
                            clearProviderTestState(provider.id);
                            if (liveProviderId === null) {
                              setDraftDemoPref((curr) => ({ ...curr, model: value }));
                              setSaveError(null);
                              setSaveMessage(null);
                            } else {
                              const id = liveProviderId;
                              updateDraft((curr) => ({
                                ...curr,
                                providers: {
                                  ...curr.providers,
                                  [id]: { ...curr.providers[id], model: value },
                                },
                              }));
                            }
                          }}
                        >
                          {provider.allowedModels.map((modelOption) => (
                            <option key={modelOption} value={modelOption}>
                              {modelDisplayLabel(modelOption)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className={styles.pickerField}>
                        <label htmlFor={effortSelectId}>Effort</label>
                        <select
                          id={effortSelectId}
                          className={styles.pickerSelect}
                          value={selectedEffort}
                          disabled={isSaving || provider.allowedEfforts.length <= 1}
                          onChange={(event) => {
                            const value = event.target.value as AiEffortLevelV1;
                            clearProviderTestState(provider.id);
                            if (liveProviderId === null) {
                              setDraftDemoPref((curr) => ({ ...curr, effort: value }));
                              setSaveError(null);
                              setSaveMessage(null);
                            } else {
                              const id = liveProviderId;
                              updateDraft((curr) => ({
                                ...curr,
                                providers: {
                                  ...curr.providers,
                                  [id]: { ...curr.providers[id], effort: value },
                                },
                              }));
                            }
                          }}
                        >
                          {provider.allowedEfforts.map((effortOption) => (
                            <option key={effortOption} value={effortOption}>
                              {effortDisplayLabel(effortOption)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  {provider.available && (
                    <div className={styles.cardActions}>
                      {liveProviderId !== null && (
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          aria-pressed={draftSettings.activeProvider === liveProviderId}
                          disabled={isSaving}
                          onClick={() => {
                            const id = liveProviderId;
                            updateDraft((curr) => ({
                              ...curr,
                              activeProvider: curr.activeProvider === id ? null : id,
                            }));
                          }}
                        >
                          {draftSettings.activeProvider === liveProviderId
                            ? "Selected provider"
                            : "Use provider"}
                        </button>
                      )}

                      <button
                        type="button"
                        className={styles.secondaryButton}
                        disabled={testingProviderId !== null}
                        aria-busy={isTestingThis ? "true" : undefined}
                        onClick={() => void handleTestProvider(provider)}
                      >
                        {isTestingThis ? "Testing…" : "Test connection"}
                      </button>
                    </div>
                  )}

                  {transportError !== undefined && (
                    <div
                      className={styles.errorBanner}
                      role="alert"
                      data-testid={`ai-provider-test-error-${provider.id}`}
                    >
                      <div className={styles.errorBody}>
                        <span>{transportError}</span>
                      </div>
                      <button
                        type="button"
                        className={styles.secondaryButton}
                        disabled={testingProviderId !== null}
                        onClick={() => void handleTestProvider(provider)}
                      >
                        Retry test
                      </button>
                    </div>
                  )}

                  {testResult !== undefined && testResult.ok && (
                    <div
                      className={styles.testResultOk}
                      data-testid={`ai-provider-test-ok-${provider.id}`}
                    >
                      <span>
                        Connected ({testResult.providerVersion ?? "verified"}) in{" "}
                        {String(testResult.latencyMs)} ms · synthetic ping only (zero activity data
                        sent).
                      </span>
                    </div>
                  )}

                  {testResult !== undefined && !testResult.ok && testResult.error !== null && (
                    <div
                      className={styles.errorBanner}
                      role="alert"
                      data-testid={`ai-provider-test-error-${provider.id}`}
                    >
                      <div className={styles.errorBody}>
                        <span>
                          <strong>{testResult.error.code}</strong>: {testResult.error.message}
                        </span>
                        <p className={styles.errorGuidance}>{testResult.error.guidance}</p>
                      </div>
                      {testResult.error.retryable && (
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          disabled={testingProviderId !== null}
                          onClick={() => void handleTestProvider(provider)}
                        >
                          Retry test
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          {saveError !== null && (
            <div
              ref={saveErrorRef}
              tabIndex={-1}
              className={styles.errorBanner}
              role="alert"
              data-testid="ai-providers-save-error"
            >
              <span>{saveError}</span>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={isSaving}
                onClick={() => void handleSave()}
              >
                Retry save
              </button>
            </div>
          )}

          <div className={styles.footerRow}>
            <div>
              {saveMessage !== null ? (
                <p
                  className={styles.statusText}
                  role="status"
                  data-testid="ai-providers-save-status"
                >
                  {saveMessage}
                </p>
              ) : (
                <span className={styles.fieldHint}>
                  {isDirty
                    ? "Save AI settings to persist to owner-only config.json."
                    : "Custom executable paths can only be configured in owner-only config.json."}
                </span>
              )}
            </div>
            <div className={styles.actionGroup}>
              <button
                type="button"
                className={styles.secondaryButton}
                disabled={!isDirty || isSaving}
                onClick={handleReset}
              >
                Reset AI changes
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                disabled={!isDirty || isSaving}
                onClick={() => void handleSave()}
              >
                {isSaving ? "Saving…" : "Save AI settings"}
              </button>
            </div>
          </div>

          <p className={styles.fieldHint}>
            CLI diagnostics:{" "}
            <code className={styles.inlineCode}>daysplice ai doctor --live</code> ·{" "}
            <code className={styles.inlineCode}>daysplice ai setup</code>
          </p>
        </>
      )}
    </div>
  );
}
