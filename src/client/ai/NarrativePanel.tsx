import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { NarrativeArtifact, NarrativeResponse, NarrativeScope } from "../../contracts/aiNarrative.ts";
import type { AiPacketPreviewResponseV1 } from "../../contracts/aiPolicy.ts";
import { missingCoverageNote, narrativeLines, narrativeMarkdown } from "../../domain/aiNarrative.ts";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import { PayloadInspector } from "./PayloadInspector.tsx";
import buttons from "../settings/SettingsView.module.css";
import form from "./AiData.module.css";
import css from "./BriefPanel.module.css";

type Destination = NarrativeArtifact["citations"][number];
interface Props { scope: NarrativeScope; evidence: object; api: AiDataApi; onOpen: (target: Destination) => void; demo: boolean }

function ReviewText({ artifact, stale, onOpen }: Pick<Props, "onOpen"> & { artifact: NarrativeArtifact; stale: boolean }) {
  const [status, setStatus] = useState("");
  function download() {
    const url = URL.createObjectURL(new Blob([narrativeMarkdown(artifact)], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `daysplice-review-${artifact.createdAt.slice(0, 10)}.md`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function copy() {
    try { await navigator.clipboard.writeText(narrativeMarkdown(artifact)); setStatus("Copied Markdown."); }
    catch { setStatus("Clipboard unavailable. Download the Markdown instead."); }
  }
  return <>
    <h3>{artifact.title}</h3>
    {artifact.missingCoverage && <p>{missingCoverageNote}</p>}
    {narrativeLines(artifact).map(({ heading, rows }) => <div key={heading}>
      <h4>{heading}</h4>
      <ul>{rows.map(({ text, target }, i) => <li key={`${target.handle}:${i}`}>{text}
        <button type="button" disabled={stale} onClick={() => onOpen(target)}>{target.label}</button>
      </li>)}</ul>
    </div>)}
    <div className={buttons.actionGroup}>
      <button type="button" className={buttons.secondaryButton} onClick={() => void copy()}>Copy Markdown</button>
      <button type="button" className={buttons.secondaryButton} onClick={download}>Download .md</button>
    </div>
    {status && <p role="status">{status}</p>}
  </>;
}

export function NarrativePanel({ scope, evidence, api, onOpen, demo }: Props) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<NarrativeResponse>();
  const [preview, setPreview] = useState<AiPacketPreviewResponseV1>();
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const active = useRef<AbortController | null>(null);
  const recheck = useEffectEvent(() => { void run("read"); });
  useEffect(() => {
    if (open) recheck();
    return () => active.current?.abort();
  }, [open, evidence]);
  async function run(action: "read" | "preview" | "generate") {
    if (action === "read") {
      setPreview(undefined);
      setResult((previous) => previous ? { ...previous, stale: true } : previous);
    } else if (pending) return;
    setError("");
    const request = new AbortController();
    active.current = request;
    const { signal } = request;
    setPending(action === "generate" ? "Writing the review…" : "Checking the period…");
    try {
      if (action === "preview") {
        const { policy } = await api.load(signal);
        const data = await api.preview({ feature: "range-review", expectedRevision: policy.policyRevision,
          basis: scope.basis, period: scope.period });
        if (!signal.aborted) setPreview(data);
        return;
      }
      const data = action === "generate" && preview ? await api.generateNarrative({ ...scope, approval: {
        previewId: preview.previewId, packetHash: preview.packetHash, remember: preview.rememberedApprovalActive,
      } }, signal) : await api.readNarrative(scope, signal);
      if (signal.aborted) return;
      setResult(data);
      if (data.error) setError(`${data.error.message} ${data.error.guidance}`);
    } catch (cause) {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the review.");
    } finally {
      if (!signal.aborted) {
        if (action === "generate") setPreview(undefined);
        setPending("");
      }
    }
  }
  return <details id="narrative" className={css.panel} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className={css.reviewToggle}>Narrative review</summary>
    <div className={form.panel}>
      <p>{scope.period.startDate} to {scope.period.endDate} · {scope.basis} · {demo ? "Demo provider" : "Your CLI may use a hosted model."}</p>
      {pending && <p role="status">{pending}</p>}
      {error && <div className={buttons.errorBanner} role="alert">{error}</div>}
      {result?.stale && <strong role="status">Out of date</strong>}
      {preview && <PayloadInspector preview={preview} busy={!!pending} onRemember={(value) => setPreview({ ...preview, rememberedApprovalActive: value })} />}
      {result && !result.enabled && <p>Enable a provider in Settings → AI & MCP to generate a review.</p>}
      <div className={buttons.actionGroup}>
        {pending ? <button type="button" className={buttons.secondaryButton} onClick={() => {
          active.current?.abort(); setPending(""); setPreview(undefined); setError("Cancelled.");
        }}>Cancel</button> : result?.enabled ? <button className={buttons.primaryButton} type="button"
          onClick={() => void run(preview ? "generate" : "preview")}>
          {preview ? "Generate review" : result.artifact ? "Regenerate" : "Preview period"}</button>
          : !result && error && <button type="button" className={buttons.secondaryButton} onClick={() => void run("read")}>Retry</button>}
      </div>
      {result?.artifact && <ReviewText key={result.artifact.runId} artifact={result.artifact} stale={result.stale} onOpen={onOpen} />}
    </div>
  </details>;
}
