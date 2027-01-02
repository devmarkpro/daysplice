import { useEffect, useId, useRef, useState } from "react";
import type { CatalogResults, CatalogSuggestion } from "../../contracts/aiCatalog.ts";
import type { AiPacketPreviewResponseV1, ReportSummaryResponseV1 } from "../../contracts/index.ts";
import type { AiDataApi } from "../ai/AiSettingsTabs.tsx";
import aiForm from "../ai/AiData.module.css";
import { PayloadInspector } from "../ai/PayloadInspector.tsx";
import { DayReviewIcon } from "../day-review/Icons.tsx";
import dayStyles from "../day-review/DayReview.module.css";
import css from "./OrganizeSection.module.css";

/** The AI actions Organize uses: the shared policy, preview and the catalog suggestion routes. */
export type OrganizeNamesApi = Pick<AiDataApi, "demo" | "load" | "preview" | "readCatalog" | "generateCatalog" | "reviewCatalog">;

type Created = NonNullable<CatalogResults["created"]>;

export interface CatalogNames {
  readonly result: CatalogResults | null;
  readonly preview: AiPacketPreviewResponseV1 | null;
  /** Whether the latest packet left out title word groups that no size limit accounts for. */
  readonly titlesWithheld: boolean;
  readonly pending: Pending | null;
  readonly error: string;
  readonly notice: string;
  readonly suggestionsFor: (groupKey: string) => readonly CatalogSuggestion[];
  readonly suggest: () => void;
  readonly send: () => void;
  readonly cancel: () => void;
  readonly remember: (value: boolean) => void;
  readonly decide: (action: "accept" | "dismiss", row: CatalogSuggestion) => Promise<Created | null>;
}

/** Which step is running. Cancel says something different once the packet has gone. */
export type Pending = "preview" | "send";
const pendingText: Record<Pending, string> = {
  preview: "Preparing what’s sent…",
  send: "Asking for names…",
};

/**
 * Loads the stored names for the report range and runs the preview, request and review steps.
 * Only the stable AI functions are effect dependencies, because Organize rebuilds its props each render.
 */
export function useCatalogNames(api: OrganizeNamesApi | null, report: ReportSummaryResponseV1, refreshVersion: number): CatalogNames {
  const { deviceId } = report.device;
  const { start, end } = report.range;
  const filter = report.filter;
  const [result, setResult] = useState<CatalogResults | null>(null);
  const [preview, setPreview] = useState<AiPacketPreviewResponseV1 | null>(null);
  const [titlesWithheld, setTitlesWithheld] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const active = useRef<AbortController | null>(null);
  // Bumped whenever newer names arrive or the range changes, so a read that started earlier can't replace them.
  const epoch = useRef(0);
  const readCatalog = api?.readCatalog;

  // A preview, a request in flight and the stored names all belong to the range and filter they were made for.
  const rangeKey = [deviceId, start, end].join("\n");
  const scopeKey = [rangeKey, filter.projectId ?? "", filter.categoryId ?? ""].join("\n");
  const [shown, setShown] = useState({ rangeKey, scopeKey });
  if (shown.scopeKey !== scopeKey) {
    setShown({ rangeKey, scopeKey });
    setPreview(null);
    setPending(null);
    setError("");
    setNotice("");
    setTitlesWithheld(false);
    if (shown.rangeKey !== rangeKey) setResult(null);
  }
  const rangeRef = useRef(rangeKey);
  // Declared before the read, so a new range's read starts with the new epoch. A filter change keeps
  // the read, because stored names belong to the range, but it still cancels a request built for the old filter.
  useEffect(() => {
    rangeRef.current = rangeKey;
    epoch.current += 1;
  }, [rangeKey]);
  useEffect(() => () => active.current?.abort(), [scopeKey]);

  useEffect(() => {
    if (!readCatalog) return;
    const controller = new AbortController();
    const started = epoch.current;
    const current = () => !controller.signal.aborted && epoch.current === started;
    readCatalog({ deviceId, start, end }, controller.signal).then(
      (data) => { if (current()) setResult(data); },
      (cause: unknown) => { if (current()) setError(cause instanceof Error ? cause.message : "Couldn’t load suggested names."); },
    );
    return () => controller.abort();
  }, [readCatalog, deviceId, start, end, refreshVersion]);

  function accept(data: CatalogResults) {
    epoch.current += 1;
    setResult(data);
  }

  async function run(task: (api: OrganizeNamesApi, signal: AbortSignal) => Promise<void>) {
    if (!api || pending) return;
    const controller = new AbortController();
    active.current = controller;
    setError("");
    setNotice("");
    try {
      await task(api, controller.signal);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Couldn’t get suggested names.");
    } finally {
      if (!controller.signal.aborted) setPending(null);
    }
  }

  async function sendPacket(api: OrganizeNamesApi, packet: AiPacketPreviewResponseV1, signal: AbortSignal) {
    const { previewId, packetHash, rememberedApprovalActive: remember } = packet;
    setPreview(null);
    setPending("send");
    const data = await api.generateCatalog({ deviceId, start, end, filter, approval: { previewId, packetHash, remember } }, signal);
    signal.throwIfAborted();
    accept(data);
    if (data.error) setError(`${data.error.message} ${data.error.guidance}`);
    else if (data.items.length === 0) setNotice("No new names this time. Existing and dismissed names don’t come back.");
    // The names sit on their groups, often below the fold, so the status says where to look.
    else setNotice(`${data.items.length === 1 ? "1 name" : `${String(data.items.length)} names`} to review on the groups below.`);
  }

  return {
    result, preview, titlesWithheld, pending, error, notice,
    suggestionsFor: (groupKey) => result?.items.filter((row) => row.group.key === groupKey) ?? [],
    suggest: () => void run(async (api, signal) => {
      setPending("preview");
      const { policy } = await api.load(signal);
      const packet = await api.preview({ feature: "name-catalog", start, end, basis: "edited", filter,
        expectedRevision: policy.policyRevision });
      signal.throwIfAborted();
      const { packet: sent, manifest } = packet;
      setTitlesWithheld(!sent.groups?.some((group) => group.kind === "title") && !manifest.compactionSteps.includes("limited-groups"));
      // A remembered approval covers this packet, so it goes without a second look, as in Daily brief.
      if (packet.rememberedApprovalActive) await sendPacket(api, packet, signal);
      else setPreview(packet);
    }),
    send: () => void run(async (api, signal) => {
      if (preview) await sendPacket(api, preview, signal);
    }),
    cancel: () => {
      active.current?.abort();
      setNotice(pending === "send" ? "Cancelled. No names were saved." : "Cancelled. Nothing was sent.");
      setPending(null);
      setPreview(null);
    },
    remember: (value) => setPreview((current) => current ? { ...current, rememberedApprovalActive: value } : current),
    async decide(action, row) {
      if (!api) return null;
      setError("");
      setNotice("");
      const requested = rangeKey;
      try {
        const data = await api.reviewCatalog({ deviceId, start, end, action, ids: [row.id] });
        // After the range changes, the saved choice still stands, but its names no longer belong on screen.
        if (rangeRef.current !== requested) return data.created;
        accept(data);
        if (action === "dismiss") setNotice(`Dismissed “${row.name}”. It won’t come back for this range.`);
        return data.created;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Couldn’t save your choice.");
        return null;
      }
    },
  };
}

/** The request side of AI names: what it does, the preview of what's sent and the current step. */
export function NamesPanel({ names, demo, groupCount, hasTitleGroups }: {
  readonly names: CatalogNames;
  readonly demo: boolean;
  readonly groupCount: number;
  /** Organize lists title word groups, which only go out when Data settings share cleaned titles. */
  readonly hasTitleGroups: boolean;
}) {
  const headingId = useId();
  const { result, preview, pending, error, notice } = names;
  const asked = (result?.items.length ?? 0) > 0;
  return (
    <section className={css.names} aria-labelledby={headingId} data-testid="organize-names">
      <div className={css.namesHead}>
        <span className={css.namesIcon} aria-hidden="true"><DayReviewIcon name="sparkle" /></span>
        <div className={css.namesText}>
          <h3 id={headingId}>Name new projects and categories</h3>
          <p>
            {demo ? "The demo suggests names without a provider." : "Your AI CLI suggests names for up to eight groups, and it may use a hosted model."}
            {" "}You see what’s sent before it goes, unless you remembered that approval, and nothing is created until you
            accept a name.
          </p>
        </div>
        {result?.enabled && groupCount > 0 && (
          // Both buttons keep their place through every step, so a late click on Cancel never lands on Send.
          <div className={css.namesActions}>
            <button key="primary" type="button" className={preview ? dayStyles.primaryButton : dayStyles.secondaryButton}
              disabled={pending !== null} onClick={preview ? names.send : names.suggest}>
              {preview || pending === "send" ? "Send and get names" : asked ? "Suggest again" : "Suggest names"}
            </button>
            {(pending !== null || preview) && (
              <button key="cancel" type="button" className={dayStyles.secondaryButton} onClick={names.cancel}>Cancel</button>
            )}
          </div>
        )}
      </div>
      {result && !result.enabled && <p className={css.namesNote}>Enable a provider in Settings → AI & MCP to get names.</p>}
      {hasTitleGroups && names.titlesWithheld && (
        <p className={css.namesNote}>
          Title word groups weren’t sent. Share cleaned window titles in Settings → AI & MCP → Data to name them.
        </p>
      )}
      {pending && <p className={css.namesNote} role="status">{pendingText[pending]}</p>}
      {notice && <p className={css.namesNote} role="status">{notice}</p>}
      {error && <div className={css.error} role="alert"><span>{error}</span></div>}
      {preview && (
        <div className={`${aiForm.panel} ${css.namesPreview}`}>
          <PayloadInspector preview={preview} busy={pending !== null} onRemember={names.remember} />
        </div>
      )}
    </section>
  );
}

/** One AI name on its group's card, with what accepting does spelled out on the button. */
export function SuggestedName({ row, busy, onAccept, onDismiss }: {
  readonly row: CatalogSuggestion;
  readonly busy: boolean;
  readonly onAccept: () => void;
  readonly onDismiss: () => void;
}) {
  const labelId = useId();
  return (
    <div className={css.suggestion} role="group" aria-labelledby={labelId} data-testid="organize-suggestion">
      <span className={css.suggestionIcon} aria-hidden="true"><DayReviewIcon name="sparkle" /></span>
      <div className={css.suggestionText}>
        <strong id={labelId}>AI suggests a new {row.field}: “{row.name}”</strong>
        <span>{row.rationale}</span>
      </div>
      <div className={css.suggestionActions}>
        <button type="button" className={dayStyles.secondaryButton} disabled={busy} onClick={onAccept}>Create and review rule</button>
        <button type="button" className={dayStyles.secondaryButton} disabled={busy} onClick={onDismiss}>Dismiss</button>
      </div>
    </div>
  );
}
