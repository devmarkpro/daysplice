import type { CorrectionCatalog } from "../ai/Corrections.tsx";
import { useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  FOLD_GAPS_UNDER_SECONDS_ERROR,
  foldGapsUnderSecondsV1Schema,
  ICON_SOURCES,
  MAX_FOLD_GAPS_UNDER_SECONDS,
  MIN_FOLD_GAPS_UNDER_SECONDS,
  type AiDisplayProviderIdV1,
  type AiProvidersResponseV1,
  type AiProviderTestResponseV1,
  type IconCacheClearResponseV1,
  type IconCacheRefreshRequestV1,
  type IconCacheRefreshResponseV1,
  type IconCacheStatusResponseV1,
  type IconLookupFailureReasonV1,
  type IconSettingsV1,
  type IconSourceV1,
  type PartialIconSettingsV1,
  type PatchAiProviderSettingsRequestV1,
  type PatchSettingsRequestV1,
  type SettingsResponseV1,
  type TestAiProviderRequestV1,
} from "../../contracts/index.ts";
import { formatDurationMs, formatIconCacheBytes, formatIconFailedLookups } from "../../domain/index.ts";
import { AiProvidersSection } from "../ai/AiProvidersSection.tsx";
import { AiSettingsTabs } from "../ai/AiSettingsTabs.tsx";
import { McpSetup } from "../ai/McpSetup.tsx";
import type { DayReviewController, TimelineViewBasis } from "../day-review/useDayReview.ts";
import {
  AppearanceContext,
  defaultAppearance,
  readAccentPresets,
} from "../appearance/appearance.ts";
import { DayReviewIcon } from "../day-review/Icons.tsx";
import type { ReviewMode } from "../day-review/useDayReview.ts";
import styles from "./SettingsView.module.css";

export interface SettingsViewProps {
  readonly catalog?: CorrectionCatalog;
  readonly aiData?: DayReviewController["aiData"];
  readonly previewDate?: string | null;
  readonly basis?: TimelineViewBasis;
  readonly mode: ReviewMode;
  readonly loadSettings: (signal?: AbortSignal) => Promise<SettingsResponseV1>;
  readonly updateSettings: (
    request: PatchSettingsRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: SettingsResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly loadIconCacheStatus?: (signal?: AbortSignal) => Promise<IconCacheStatusResponseV1>;
  readonly refreshIconCache?: (
    request?: IconCacheRefreshRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: IconCacheRefreshResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly clearIconCache?: () => Promise<
    | { readonly ok: true; readonly response: IconCacheClearResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly loadAiProviders?: (signal?: AbortSignal) => Promise<AiProvidersResponseV1>;
  readonly updateAiProviderSettings?: (
    request: PatchAiProviderSettingsRequestV1,
  ) => Promise<
    | { readonly ok: true; readonly response: AiProvidersResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly testAiProvider?: (
    providerId: AiDisplayProviderIdV1,
    request?: TestAiProviderRequestV1,
    signal?: AbortSignal,
  ) => Promise<
    | { readonly ok: true; readonly response: AiProviderTestResponseV1 }
    | { readonly ok: false; readonly message: string }
  >;
  readonly onDirtyChange: (dirty: boolean) => void;
}

type SettingsSectionId = "appearance" | "icons" | "review" | "storage" | "ai-mcp";

const SECTIONS: readonly { readonly id: SettingsSectionId; readonly label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "icons", label: "Icons & privacy" },
  { id: "review", label: "Review" },
  { id: "storage", label: "Data & storage" },
  { id: "ai-mcp", label: "AI & MCP" },
];

function parseFoldGapsInput(
  raw: string,
): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly message: string } {
  const trimmed = raw.trim();
  const parsed = /^\d+$/.test(trimmed)
    ? foldGapsUnderSecondsV1Schema.safeParse(Number(trimmed))
    : null;
  if (parsed === null || !parsed.success) {
    return { ok: false, message: FOLD_GAPS_UNDER_SECONDS_ERROR };
  }
  return { ok: true, value: parsed.data };
}

const ICON_SOURCE_LABELS: Readonly<Record<IconSourceV1, string>> = {
  auto: "Auto",
  duckduckgo: "DuckDuckGo",
  google: "Google",
};

function formatBindAddress(host: string, port: number): string {
  const formattedHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
  return `http://${formattedHost}:${String(port)}`;
}

function iconsEqual(a: IconSettingsV1, b: IconSettingsV1): boolean {
  return a.enabled === b.enabled && a.fetchOnline === b.fetchOnline && a.source === b.source;
}

function countFailedLookups(
  status: IconCacheStatusResponseV1,
  reasons: readonly IconLookupFailureReasonV1[],
): number {
  return status.failedLookups
    .filter((entry) => reasons.includes(entry.reason))
    .reduce((sum, entry) => sum + entry.count, 0);
}

function lookupsLabel(count: number): string {
  return `${String(count)} ${count === 1 ? "lookup" : "lookups"}`;
}

/**
 * Explains the failures a person can act on. A site without an icon is normal, so `not-found`
 * and the rarer reasons only appear in the counts line.
 */
function IconLookupFailureNotes({ status }: { readonly status: IconCacheStatusResponseV1 }) {
  const certificateCount = countFailedLookups(status, ["untrusted-certificate"]);
  const connectionCount = countFailedLookups(status, ["network", "timeout"]);
  return (
    <>
      {certificateCount > 0 && (
        <div className={styles.attentionNote} role="note" data-testid="settings-icon-certificate-note">
          <DayReviewIcon name="lock" />
          <p>
            <strong>Some icons are blocked by an untrusted certificate.</strong> The network returned a
            certificate this computer doesn&rsquo;t trust for {lookupsLabel(certificateCount)}. If your
            organization inspects HTTPS traffic, install its root certificate in your system&rsquo;s
            certificate store, restart Daysplice, then choose <strong>Refresh icon cache</strong>.
          </p>
        </div>
      )}
      {connectionCount > 0 && (
        <div className={styles.attentionNote} role="note" data-testid="settings-icon-connection-note">
          <DayReviewIcon name="info" />
          <p>
            {lookupsLabel(connectionCount)} couldn&rsquo;t reach the icon service. Daysplice tries again
            within an hour, or you can choose <strong>Refresh icon cache</strong> now.
          </p>
        </div>
      )}
    </>
  );
}

export function SettingsView({
  mode,
  loadSettings,
  updateSettings,
  loadIconCacheStatus,
  refreshIconCache,
  clearIconCache,
  aiData, catalog, previewDate = null, basis = "edited",
  loadAiProviders,
  updateAiProviderSettings,
  testAiProvider,
  onDirtyChange,
}: SettingsViewProps) {
  const { preference, update: updateAppearance } = useContext(AppearanceContext);
  const presets = useMemo(() => readAccentPresets(), []);
  const [activeSection, setActiveSection] = useState<SettingsSectionId>("appearance");
  const [reloadCount, setReloadCount] = useState(0);

  const [loadState, setLoadState] = useState<
    | { readonly status: "loading" }
    | { readonly status: "ready"; readonly data: SettingsResponseV1 }
    | { readonly status: "error"; readonly message: string }
  >({ status: "loading" });

  const foldGapsInputId = useId();
  const foldGapsHintId = useId();
  const foldGapsErrorId = useId();
  const [draftIcons, setDraftIcons] = useState<IconSettingsV1 | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [draftFoldGapsInput, setDraftFoldGapsInput] = useState<string | null>(null);
  const [reviewTouched, setReviewTouched] = useState(false);
  const [isSavingReview, setIsSavingReview] = useState(false);
  const [reviewSaveError, setReviewSaveError] = useState<string | null>(null);
  const [reviewSaveMessage, setReviewSaveMessage] = useState<string | null>(null);

  const [cacheStatus, setCacheStatus] = useState<IconCacheStatusResponseV1 | null>(null);
  const [cacheBusy, setCacheBusy] = useState<"refresh" | "clear" | null>(null);
  const [cacheMessage, setCacheMessage] = useState<string | null>(null);
  const [cacheError, setCacheError] = useState<string | null>(null);
  const [aiDirty, setAiDirty] = useState(false);
  const [policyDirty, setPolicyDirty] = useState(false);
  const cacheStatusSeqRef = useRef(0);
  const iconsDraftVersionRef = useRef(0);
  const reviewDraftVersionRef = useRef(0);

  useEffect(() => {
    const controller = new AbortController();

    async function fetchSettings(): Promise<void> {
      try {
        const data = await loadSettings(controller.signal);
        if (!controller.signal.aborted) {
          setLoadState({ status: "ready", data });
          setDraftIcons({ ...data.settings.icons });
          setDraftFoldGapsInput(String(data.settings.review.foldGapsUnderSeconds));
          setReviewTouched(false);
        }
      } catch (error: unknown) {
        if (controller.signal.aborted) {
          return;
        }
        const message =
          error instanceof Error && error.message.length > 0
            ? error.message
            : "Could not load settings from the local Daysplice service.";
        setLoadState({ status: "error", message });
      }
    }

    async function fetchCacheStatus(): Promise<void> {
      if (loadIconCacheStatus === undefined) {
        return;
      }
      const readSeq = cacheStatusSeqRef.current;
      try {
        const status = await loadIconCacheStatus(controller.signal);
        if (!controller.signal.aborted && cacheStatusSeqRef.current === readSeq) {
          setCacheStatus(status);
        }
      } catch {
        // Cache stats are supplemental; keep Settings usable if unavailable
      }
    }

    void fetchSettings();
    void fetchCacheStatus();
    return () => {
      controller.abort();
    };
  }, [loadIconCacheStatus, loadSettings, mode, reloadCount]);

  const savedIcons = loadState.status === "ready" ? loadState.data.settings.icons : null;
  const isDirty = savedIcons !== null && draftIcons !== null && !iconsEqual(savedIcons, draftIcons);
  const savedReview = loadState.status === "ready" ? loadState.data.settings.review : null;
  const parsedFoldDraft =
    draftFoldGapsInput === null ? null : parseFoldGapsInput(draftFoldGapsInput);
  const reviewValidationError =
    reviewTouched && parsedFoldDraft !== null && !parsedFoldDraft.ok
      ? parsedFoldDraft.message
      : null;
  const isReviewDirty =
    savedReview !== null &&
    parsedFoldDraft !== null &&
    (!parsedFoldDraft.ok || parsedFoldDraft.value !== savedReview.foldGapsUnderSeconds);
  const isSavingSettings = isSaving || isSavingReview;
  const anyDirty = isDirty || isReviewDirty || aiDirty || policyDirty;

  useLayoutEffect(() => {
    onDirtyChange(anyDirty);
  }, [anyDirty, onDirtyChange]);

  useLayoutEffect(() => {
    return () => {
      onDirtyChange(false);
    };
  }, [onDirtyChange]);

  function jumpToSection(id: SettingsSectionId): void {
    setActiveSection(id);
    const element = document.getElementById(`settings-section-${id}`);
    if (element !== null && typeof element.scrollIntoView === "function") {
      const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      element.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "start" });
    }
  }

  function updateDraftIcons(partial: Partial<IconSettingsV1>): void {
    iconsDraftVersionRef.current += 1;
    setDraftIcons((current) => (current === null ? null : { ...current, ...partial }));
    setSaveError(null);
    setSaveMessage(null);
  }

  async function handleSaveIcons(): Promise<void> {
    if (draftIcons === null || savedIcons === null || isSavingSettings || !isDirty) {
      return;
    }
    const changedIcons: {
      enabled?: boolean;
      fetchOnline?: boolean;
      source?: IconSourceV1;
    } = {};
    if (draftIcons.enabled !== savedIcons.enabled) {
      changedIcons.enabled = draftIcons.enabled;
    }
    if (draftIcons.fetchOnline !== savedIcons.fetchOnline) {
      changedIcons.fetchOnline = draftIcons.fetchOnline;
    }
    if (draftIcons.source !== savedIcons.source) {
      changedIcons.source = draftIcons.source;
    }
    const iconPatch: PartialIconSettingsV1 = changedIcons;
    const reviewDirtyAtStart = isReviewDirty;
    const reviewVersionAtStart = reviewDraftVersionRef.current;

    setIsSaving(true);
    setSaveError(null);
    setSaveMessage(null);
    const result = await updateSettings({ icons: iconPatch });
    setIsSaving(false);
    if (result.ok) {
      setLoadState({ status: "ready", data: result.response });
      setDraftIcons({ ...result.response.settings.icons });
      if (!reviewDirtyAtStart && reviewDraftVersionRef.current === reviewVersionAtStart) {
        setDraftFoldGapsInput(String(result.response.settings.review.foldGapsUnderSeconds));
      }
      setSaveMessage(
        mode === "demo"
          ? "Demo icon preferences updated in memory."
          : "Saved icon preferences to owner-only config.json.",
      );
    } else {
      setSaveError(result.message);
    }
  }

  function handleResetIcons(): void {
    if (savedIcons === null) {
      return;
    }
    iconsDraftVersionRef.current += 1;
    setDraftIcons({ ...savedIcons });
    setSaveError(null);
    setSaveMessage(null);
  }

  async function handleSaveReview(): Promise<void> {
    if (
      draftFoldGapsInput === null ||
      savedReview === null ||
      isSavingSettings ||
      !isReviewDirty
    ) {
      return;
    }
    const parsed = parseFoldGapsInput(draftFoldGapsInput);
    if (!parsed.ok) {
      setReviewTouched(true);
      setReviewSaveError(null);
      setReviewSaveMessage(null);
      return;
    }
    const iconsDirtyAtStart = isDirty;
    const iconsVersionAtStart = iconsDraftVersionRef.current;

    setIsSavingReview(true);
    setReviewSaveError(null);
    setReviewSaveMessage(null);
    const result = await updateSettings({
      review: { foldGapsUnderSeconds: parsed.value },
    });
    setIsSavingReview(false);
    if (result.ok) {
      setLoadState({ status: "ready", data: result.response });
      setDraftFoldGapsInput(String(result.response.settings.review.foldGapsUnderSeconds));
      setReviewTouched(false);
      if (!iconsDirtyAtStart && iconsDraftVersionRef.current === iconsVersionAtStart) {
        setDraftIcons({ ...result.response.settings.icons });
      }
      setReviewSaveMessage(
        mode === "demo"
          ? "Demo review preferences updated in memory."
          : "Saved review preferences to owner-only config.json.",
      );
    } else {
      setReviewSaveError(result.message);
    }
  }

  function handleResetReview(): void {
    if (savedReview === null) {
      return;
    }
    reviewDraftVersionRef.current += 1;
    setDraftFoldGapsInput(String(savedReview.foldGapsUnderSeconds));
    setReviewTouched(false);
    setReviewSaveError(null);
    setReviewSaveMessage(null);
  }

  function handleRetryLoadSettings(): void {
    setLoadState({ status: "loading" });
    setDraftIcons(null);
    setDraftFoldGapsInput(null);
    setReviewTouched(false);
    setSaveError(null);
    setSaveMessage(null);
    setReviewSaveError(null);
    setReviewSaveMessage(null);
    setReloadCount((c) => c + 1);
  }

  async function handleRefreshIconCache(): Promise<void> {
    if (refreshIconCache === undefined || cacheBusy !== null) {
      return;
    }
    const mutationSeq = ++cacheStatusSeqRef.current;
    setCacheBusy("refresh");
    setCacheError(null);
    setCacheMessage(null);
    const result = await refreshIconCache({ scope: "all" });
    setCacheBusy(null);
    if (result.ok) {
      if (cacheStatusSeqRef.current === mutationSeq) {
        setCacheStatus(result.response.status);
      }
      const { refreshedCount, skippedCount, failedCount } = result.response;
      setCacheMessage(
        mode === "demo"
          ? `Refreshed ${String(refreshedCount)} demo icons in memory (cache v${String(result.response.status.cacheVersion)}).`
          : `Refreshed ${String(refreshedCount)} cached ${refreshedCount === 1 ? "icon" : "icons"}${skippedCount > 0 ? `, ${String(skippedCount)} skipped` : ""}${failedCount > 0 ? `, ${String(failedCount)} failed` : ""} (cache v${String(result.response.status.cacheVersion)}).`,
      );
    } else {
      setCacheError(result.message);
    }
  }

  async function handleClearIconCache(): Promise<void> {
    if (clearIconCache === undefined || cacheBusy !== null) {
      return;
    }
    const mutationSeq = ++cacheStatusSeqRef.current;
    setCacheBusy("clear");
    setCacheError(null);
    setCacheMessage(null);
    const result = await clearIconCache();
    setCacheBusy(null);
    if (result.ok) {
      if (cacheStatusSeqRef.current === mutationSeq) {
        setCacheStatus(result.response.status);
      }
      const { removedCount } = result.response;
      setCacheMessage(
        mode === "demo"
          ? `Cleared ${String(removedCount)} demo icons from memory.`
          : `Cleared ${String(removedCount)} cached ${removedCount === 1 ? "icon" : "icons"} from local disk.`,
      );
    } else {
      setCacheError(result.message);
    }
  }

  return (
    <div className={styles.layout} data-testid="settings-view">
      <nav className={styles.sectionNav} aria-label="Settings sections">
        {SECTIONS.map((section) => (
          <button
            key={section.id}
            type="button"
            className={styles.sectionNavButton}
            aria-current={activeSection === section.id ? "true" : undefined}
            onClick={() => jumpToSection(section.id)}
          >
            {section.label}
          </button>
        ))}
      </nav>

      <div className={styles.sections}>
        {/* 1. Appearance */}
        <section
          id="settings-section-appearance"
          className={styles.card}
          aria-labelledby="settings-appearance-heading"
        >
          <div className={styles.cardHeader}>
            <div>
              <h2 id="settings-appearance-heading" className={styles.cardTitle}>
                Appearance
              </h2>
              <p className={styles.cardLead}>
                Saved in this browser and applied before Daysplice renders. Changes stay synced with
                the header palette button.
              </p>
            </div>
          </div>

          <fieldset className={styles.fieldGroup}>
            <legend>Theme</legend>
            <div className={styles.modeSwitch}>
              {(["system", "light", "dark"] as const).map((themeMode) => (
                <button
                  key={themeMode}
                  type="button"
                  aria-pressed={preference.mode === themeMode}
                  onClick={() => updateAppearance({ ...preference, mode: themeMode })}
                >
                  <DayReviewIcon
                    name={themeMode === "system" ? "monitor" : themeMode === "dark" ? "moon" : "sun"}
                  />
                  {themeMode === "system" ? "System" : themeMode === "dark" ? "Dark" : "Light"}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className={styles.fieldGroup}>
            <legend>Surface tone</legend>
            <div className={styles.modeSwitch}>
              {(["cool", "neutral", "warm"] as const).map((surface) => (
                <button
                  key={surface}
                  type="button"
                  aria-pressed={preference.surface === surface}
                  onClick={() => updateAppearance({ ...preference, surface })}
                >
                  {surface === "cool" ? "Cool" : surface === "neutral" ? "Neutral" : "Warm"}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className={styles.fieldGroup}>
            <legend>Accent color</legend>
            <div className={styles.swatches}>
              {Object.entries(presets).map(([name, accent]) => (
                <button
                  key={name}
                  type="button"
                  className={styles.swatchButton}
                  style={{ backgroundColor: accent }}
                  aria-label={name}
                  title={name}
                  aria-pressed={preference.accent.toLowerCase() === accent.toLowerCase()}
                  onClick={() => updateAppearance({ ...preference, accent })}
                />
              ))}
              <label className={styles.customColorLabel}>
                <input
                  type="color"
                  aria-label="Custom accent"
                  defaultValue={preference.accent}
                  key={preference.accent}
                  ref={(input) => {
                    if (!input) return;
                    const commit = () => updateAppearance({ ...preference, accent: input.value });
                    input.addEventListener("change", commit);
                    return () => input.removeEventListener("change", commit);
                  }}
                />
                Custom
              </label>
            </div>
            <p className={styles.fieldHint}>
              Daysplice adjusts accent luminance for contrast. Category and tool colors remain
              independent.
            </p>
          </fieldset>

          <fieldset className={styles.fieldGroup}>
            <legend>Day spacing</legend>
            <div className={styles.modeSwitch}>
              {(["comfortable", "compact"] as const).map((density) => (
                <button
                  key={density}
                  type="button"
                  aria-pressed={preference.density === density}
                  onClick={() => updateAppearance({ ...preference, density })}
                >
                  {density === "compact" ? "Compact" : "Comfortable"}
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className={styles.fieldGroup}>
            <legend>Timeline color key</legend>
            <div className={styles.modeSwitch}>
              {(["tool", "category"] as const).map((colorBy) => (
                <button
                  key={colorBy}
                  type="button"
                  aria-pressed={preference.colorBy === colorBy}
                  onClick={() => updateAppearance({ ...preference, colorBy })}
                >
                  {colorBy === "tool" ? "App & site" : "Category"}
                </button>
              ))}
            </div>
          </fieldset>

          <div className={styles.footerRow}>
            <span className={styles.fieldHint}>Applies immediately across all views.</span>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => updateAppearance(defaultAppearance)}
            >
              Reset appearance
            </button>
          </div>
        </section>

        {/* 2. Icons & privacy */}
        <section
          id="settings-section-icons"
          className={styles.card}
          aria-labelledby="settings-icons-heading"
        >
          <div className={styles.cardHeader}>
            <div>
              <h2 id="settings-icons-heading" className={styles.cardTitle}>
                Icons &amp; privacy
              </h2>
              <p className={styles.cardLead}>
                Control app and website icon preferences persisted in owner-only{" "}
                <code className={styles.inlineCode}>config.json</code>.
              </p>
            </div>
            {isDirty && (
              <span className={styles.statusBadge} data-tone="accent" data-testid="settings-dirty-badge">
                Unsaved changes
              </span>
            )}
          </div>

          {mode === "demo" && (
            <div className={styles.noticeBanner} role="note">
              <span>
                Demo mode keeps icon preference changes in memory for this visit and makes zero API
                or network requests.
              </span>
            </div>
          )}

          {loadState.status === "loading" && (
            <p className={styles.fieldHint} role="status">
              Loading settings…
            </p>
          )}

          {loadState.status === "error" && (
            <div className={styles.errorBanner} role="alert" data-testid="settings-load-error">
              <span>{loadState.message}</span>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleRetryLoadSettings}
              >
                Retry
              </button>
            </div>
          )}

          {loadState.status === "ready" && draftIcons !== null && (
            <>
              <fieldset className={styles.fieldGroup} disabled={isSaving}>
                <legend>Show app &amp; site icons</legend>
                <div className={styles.modeSwitch}>
                  <button
                    type="button"
                    aria-pressed={draftIcons.enabled}
                    onClick={() => updateDraftIcons({ enabled: true })}
                  >
                    On
                  </button>
                  <button
                    type="button"
                    aria-pressed={!draftIcons.enabled}
                    onClick={() => updateDraftIcons({ enabled: false })}
                  >
                    Off
                  </button>
                </div>
                <p className={styles.fieldHint}>
                  When off, Daysplice displays built-in monochrome category glyphs everywhere.
                </p>
              </fieldset>

              <fieldset className={styles.fieldGroup} disabled={isSaving || !draftIcons.enabled}>
                <legend>Fetch icons online</legend>
                <div className={styles.modeSwitch}>
                  <button
                    type="button"
                    aria-pressed={draftIcons.fetchOnline}
                    onClick={() => updateDraftIcons({ fetchOnline: true })}
                  >
                    On
                  </button>
                  <button
                    type="button"
                    aria-pressed={!draftIcons.fetchOnline}
                    onClick={() => updateDraftIcons({ fetchOnline: false })}
                  >
                    Off
                  </button>
                </div>
                <p className={styles.fieldHint}>
                  Restricts online lookups strictly to public website domains cached locally on the
                  server. Full URLs, window titles, private browsing, localhost, and internal
                  domains are never sent. CLI:{" "}
                  <code className={styles.inlineCode}>
                    daysplice config set icons.fetchOnline false
                  </code>
                </p>
              </fieldset>

              <fieldset
                className={styles.fieldGroup}
                disabled={isSaving || !draftIcons.enabled || !draftIcons.fetchOnline}
              >
                <legend>Icon source</legend>
                <div className={styles.modeSwitch}>
                  {ICON_SOURCES.map((source) => (
                    <button
                      key={source}
                      type="button"
                      aria-pressed={draftIcons.source === source}
                      onClick={() => updateDraftIcons({ source })}
                    >
                      {ICON_SOURCE_LABELS[source]}
                    </button>
                  ))}
                </div>
                <p className={styles.fieldHint}>
                  Auto tries DuckDuckGo icons first and falls back to Google favicons when cached
                  icon fetching is enabled.
                </p>
              </fieldset>

              {saveError !== null && (
                <div className={styles.errorBanner} role="alert" data-testid="settings-save-error">
                  <span>{saveError}</span>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={isSavingSettings}
                    onClick={() => void handleSaveIcons()}
                  >
                    Retry save
                  </button>
                </div>
              )}

              <div className={styles.footerRow}>
                <div>
                  {saveMessage !== null ? (
                    <p className={styles.statusText} role="status" data-testid="settings-save-status">
                      {saveMessage}
                    </p>
                  ) : (
                    <span className={styles.fieldHint}>
                      {isDirty ? "Save to persist to config.json." : "Up to date."}
                    </span>
                  )}
                </div>
                <div className={styles.actionGroup}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={!isDirty || isSaving}
                    onClick={handleResetIcons}
                  >
                    Reset changes
                  </button>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    disabled={!isDirty || isSavingSettings}
                    onClick={() => void handleSaveIcons()}
                  >
                    {isSaving ? "Saving…" : "Save changes"}
                  </button>
                </div>
              </div>

              {(cacheStatus !== null || refreshIconCache !== undefined || clearIconCache !== undefined) && (
                <div className={styles.cacheBox} data-testid="settings-icon-cache">
                  <div className={styles.cardHeader}>
                    <div>
                      <h3 className={styles.cacheHeading}>Local icon cache</h3>
                      <p className={styles.fieldHint}>
                        {cacheStatus !== null
                          ? `${String(cacheStatus.entryCount)} cached ${cacheStatus.entryCount === 1 ? "icon" : "icons"} (${formatIconCacheBytes(cacheStatus.totalBytes)} / ${formatIconCacheBytes(cacheStatus.maxBytes)}) · v${String(cacheStatus.cacheVersion)}`
                          : "Bounded local disk cache under icon-cache/."}
                      </p>
                      {cacheStatus !== null && cacheStatus.negativeEntryCount > 0 && (
                        <p className={styles.fieldHint} data-testid="settings-icon-failures">
                          {formatIconFailedLookups(cacheStatus.negativeEntryCount, cacheStatus.failedLookups)}
                        </p>
                      )}
                    </div>
                    <div className={styles.actionGroup}>
                      {refreshIconCache !== undefined && (
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          disabled={cacheBusy !== null || isSaving}
                          onClick={() => void handleRefreshIconCache()}
                        >
                          {cacheBusy === "refresh" ? "Refreshing…" : "Refresh icon cache"}
                        </button>
                      )}
                      {clearIconCache !== undefined && (
                        <button
                          type="button"
                          className={styles.secondaryButton}
                          disabled={cacheBusy !== null || isSaving}
                          onClick={() => void handleClearIconCache()}
                        >
                          {cacheBusy === "clear" ? "Clearing…" : "Clear icon cache"}
                        </button>
                      )}
                    </div>
                  </div>
                  <p className={styles.fieldHint}>
                    CLI: <code className={styles.inlineCode}>daysplice icons status</code> ·{" "}
                    <code className={styles.inlineCode}>daysplice icons refresh --all</code> ·{" "}
                    <code className={styles.inlineCode}>daysplice icons clear</code>
                  </p>
                  {cacheStatus !== null && <IconLookupFailureNotes status={cacheStatus} />}
                  {cacheError !== null && (
                    <div className={styles.errorBanner} role="alert" data-testid="settings-cache-error">
                      <span>{cacheError}</span>
                    </div>
                  )}
                  {cacheMessage !== null && (
                    <p className={styles.statusText} role="status" data-testid="settings-cache-status">
                      {cacheMessage}
                    </p>
                  )}
                </div>
              )}
            </>
          )}
        </section>

        {/* 3. Review */}
        <section
          id="settings-section-review"
          className={styles.card}
          aria-labelledby="settings-review-heading"
        >
          <div className={styles.cardHeader}>
            <div>
              <h2 id="settings-review-heading" className={styles.cardTitle}>
                Review
              </h2>
              <p className={styles.cardLead}>
                Control how Intervals displays captured gaps, persisted in owner-only{" "}
                <code className={styles.inlineCode}>config.json</code>.
              </p>
            </div>
            {isReviewDirty && (
              <span
                className={styles.statusBadge}
                data-tone="accent"
                data-testid="settings-review-dirty-badge"
              >
                Unsaved changes
              </span>
            )}
          </div>

          {mode === "demo" && (
            <div className={styles.noticeBanner} role="note">
              <span>
                Demo mode keeps review preference changes in memory for this visit and makes zero
                API or network requests.
              </span>
            </div>
          )}

          {loadState.status === "loading" && (
            <p className={styles.fieldHint} role="status">
              Loading settings…
            </p>
          )}

          {loadState.status === "error" && (
            <div className={styles.errorBanner} role="alert">
              <span>{loadState.message}</span>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={handleRetryLoadSettings}
              >
                Retry
              </button>
            </div>
          )}

          {loadState.status === "ready" && draftFoldGapsInput !== null && (
            <>
              <div className={styles.fieldGroup}>
                <label htmlFor={foldGapsInputId} className={styles.fieldLabel}>
                  Fold Unknown gaps shorter than
                </label>
                <div className={styles.numberFieldRow}>
                  <input
                    id={foldGapsInputId}
                    type="number"
                    inputMode="numeric"
                    min={MIN_FOLD_GAPS_UNDER_SECONDS}
                    max={MAX_FOLD_GAPS_UNDER_SECONDS}
                    step={1}
                    className={styles.numberInput}
                    value={draftFoldGapsInput}
                    disabled={isSavingReview}
                    aria-invalid={reviewValidationError !== null}
                    aria-describedby={
                      reviewValidationError !== null
                        ? `${foldGapsErrorId} ${foldGapsHintId}`
                        : foldGapsHintId
                    }
                    onChange={(event) => {
                      reviewDraftVersionRef.current += 1;
                      setDraftFoldGapsInput(event.target.value);
                      setReviewSaveError(null);
                      setReviewSaveMessage(null);
                    }}
                    onBlur={() => setReviewTouched(true)}
                  />
                  <span className={styles.fieldUnit}>seconds</span>
                </div>
                {reviewValidationError !== null && (
                  <p
                    id={foldGapsErrorId}
                    className={styles.fieldError}
                    role="alert"
                    data-testid="settings-review-field-error"
                  >
                    <DayReviewIcon name="alert" />
                    <span>{reviewValidationError}</span>
                  </p>
                )}
                <p id={foldGapsHintId} className={styles.fieldHint}>
                  Hides Unknown cards with no window data shorter than this limit in Intervals
                  without changing totals. 0 folds nothing. Whole seconds from 0 to 60. CLI:{" "}
                  <code className={styles.inlineCode}>
                    daysplice config set review.foldGapsUnderSeconds 0
                  </code>
                </p>
              </div>

              {reviewSaveError !== null && (
                <div
                  className={styles.errorBanner}
                  role="alert"
                  data-testid="settings-review-save-error"
                >
                  <span>{reviewSaveError}</span>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={isSavingSettings}
                    onClick={() => void handleSaveReview()}
                  >
                    Retry save
                  </button>
                </div>
              )}

              <div className={styles.footerRow}>
                <div>
                  {reviewSaveMessage !== null ? (
                    <p
                      className={styles.statusText}
                      role="status"
                      data-testid="settings-review-save-status"
                    >
                      {reviewSaveMessage}
                    </p>
                  ) : (
                    <span className={styles.fieldHint}>
                      {isReviewDirty ? "Save to persist to config.json." : "Up to date."}
                    </span>
                  )}
                </div>
                <div className={styles.actionGroup}>
                  <button
                    type="button"
                    className={styles.secondaryButton}
                    disabled={!isReviewDirty || isSavingReview}
                    onClick={handleResetReview}
                  >
                    Reset review changes
                  </button>
                  <button
                    type="button"
                    className={styles.primaryButton}
                    disabled={!isReviewDirty || isSavingSettings}
                    onClick={() => void handleSaveReview()}
                  >
                    {isSavingReview ? "Saving…" : "Save review settings"}
                  </button>
                </div>
              </div>
            </>
          )}
        </section>

        {/* 4. Data & storage */}
        <section
          id="settings-section-storage"
          className={styles.card}
          aria-labelledby="settings-storage-heading"
        >
          <div className={styles.cardHeader}>
            <div>
              <h2 id="settings-storage-heading" className={styles.cardTitle}>
                Data &amp; storage
              </h2>
              <p className={styles.cardLead}>
                Read-only resolved paths and startup settings for this local Daysplice service.
              </p>
            </div>
          </div>

          {loadState.status === "ready" ? (
            <>
              {loadState.data.paths.configPermissionWarning !== null && (
                <div className={styles.errorBanner} role="alert">
                  <span>{loadState.data.paths.configPermissionWarning}</span>
                </div>
              )}

              <dl className={styles.definitionList} data-testid="settings-storage-details">
                <div className={styles.definitionRow}>
                  <dt>Reporting timezone</dt>
                  <dd>
                    <span>{loadState.data.service.reportingTimeZone}</span>
                    <span className={styles.statusBadge}>CLI / restart</span>
                  </dd>
                </div>
                <div className={styles.definitionRow}>
                  <dt>ActivityWatch URL</dt>
                  <dd>
                    <code className={styles.inlineCode}>
                      {loadState.data.service.activityWatchUrl}
                    </code>
                    <span className={styles.statusBadge}>Read-only loopback</span>
                  </dd>
                </div>
                <div className={styles.definitionRow}>
                  <dt>Bind address</dt>
                  <dd>
                    <code className={styles.inlineCode}>
                      {formatBindAddress(loadState.data.service.host, loadState.data.service.port)}
                    </code>
                  </dd>
                </div>
                <div className={styles.definitionRow}>
                  <dt>Data directory</dt>
                  <dd>
                    <code className={styles.inlineCode}>{loadState.data.paths.dataDir}</code>
                  </dd>
                </div>
                <div className={styles.definitionRow}>
                  <dt>Config file</dt>
                  <dd>
                    <code className={styles.inlineCode}>{loadState.data.paths.configPath}</code>
                    <span
                      className={styles.statusBadge}
                      data-tone={
                        !loadState.data.paths.configPermissionsOk
                          ? "warn"
                          : loadState.data.paths.configExists
                            ? "ok"
                            : "neutral"
                      }
                    >
                      {!loadState.data.paths.configPermissionsOk
                        ? "Permission warning"
                        : loadState.data.paths.configExists
                          ? "0600 owner-only"
                          : "Created on save"}
                    </span>
                  </dd>
                </div>
                <div className={styles.definitionRow}>
                  <dt>SQLite database</dt>
                  <dd>
                    <code className={styles.inlineCode}>{loadState.data.paths.databasePath}</code>
                    <span
                      className={styles.statusBadge}
                      data-tone={loadState.data.paths.databaseExists ? "ok" : "neutral"}
                    >
                      {loadState.data.paths.databaseExists ? "Present" : "Created on first edit"}
                    </span>
                  </dd>
                </div>
                <div className={styles.definitionRow}>
                  <dt>Backups directory</dt>
                  <dd>
                    <code className={styles.inlineCode}>{loadState.data.paths.backupsDir}</code>
                  </dd>
                </div>
                <div className={styles.definitionRow}>
                  <dt>ActivityWatch API key</dt>
                  <dd>
                    <span>
                      {loadState.data.service.hasActivityWatchApiKey ? "Configured" : "Not set"}
                    </span>
                  </dd>
                </div>
              </dl>

              <p className={styles.fieldHint}>
                Startup settings such as <code className={styles.inlineCode}>reportingTimeZone</code>{" "}
                and <code className={styles.inlineCode}>activityWatchUrl</code> can be updated with{" "}
                <code className={styles.inlineCode}>daysplice config set &lt;key&gt; &lt;value&gt;</code>{" "}
                and take effect on service restart. API keys, MCP tokens, bootstrap secrets, and
                executable paths are never exposed or editable from the browser.
              </p>
            </>
          ) : (
            <p className={styles.fieldHint}>
              {loadState.status === "loading"
                ? "Inspecting local paths…"
                : "Retry loading settings above to inspect local paths."}
            </p>
          )}
        </section>

        {/* 4. AI & MCP */}
        <section
          id="settings-section-ai-mcp"
          className={styles.card}
          aria-labelledby="settings-ai-mcp-heading"
        >
          <div className={styles.cardHeader}>
            <div>
              <h2 id="settings-ai-mcp-heading" className={styles.cardTitle}>
                AI &amp; MCP
              </h2>
            </div>
          </div>

          <AiSettingsTabs catalog={catalog} api={aiData} date={previewDate} basis={basis} onDirtyChange={setPolicyDirty}
            providers={loadAiProviders !== undefined &&
            updateAiProviderSettings !== undefined &&
            testAiProvider !== undefined && (
              <AiProvidersSection
                mode={mode}
                loadAiProviders={loadAiProviders}
                updateAiProviderSettings={updateAiProviderSettings}
                testAiProvider={testAiProvider}
                onDirtyChange={setAiDirty}
              />
            )}>

          <div className={styles.cacheBox}>
            <h3 className={styles.cacheHeading}>Scoped local MCP access</h3>
            {loadState.status === "ready" && (
              <dl className={styles.definitionList}>
                <div className={styles.definitionRow}>
                  <dt>Registered MCP tokens</dt>
                  <dd>
                    <span>
                      {String(loadState.data.service.mcpTokenCount)}{" "}
                      {loadState.data.service.mcpTokenCount === 1 ? "token" : "tokens"}
                    </span>
                  </dd>
                </div>
                <div className={styles.definitionRow}>
                  <dt>Agent proposal expiry</dt>
                  <dd>
                    <span>{formatDurationMs(loadState.data.service.mcpProposalTtlMs)}</span>
                  </dd>
                </div>
              </dl>
            )}

            <McpSetup />
          </div>
          </AiSettingsTabs>
        </section>
      </div>
    </div>
  );
}
