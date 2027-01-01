import { useEffect, useState } from "react";
import type { AiRunsListResponseV1 } from "../../contracts/index.ts";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import { featureLabels, fieldLabels } from "./PayloadInspector.tsx";
import styles from "../settings/SettingsView.module.css";
import css from "./AiData.module.css";

export function AiHistoryTab({ api }: { api: AiDataApi }) {
  const [history, setHistory] = useState<AiRunsListResponseV1>();
  const [error, setError] = useState(false);
  const [reload, setReload] = useState(0);
  const [action, setAction] = useState<"idle" | "confirm" | "clearing">("idle");
  useEffect(() => {
    const controller = new AbortController();
    void api.history(controller.signal).then((data) => {
      if (!controller.signal.aborted) setHistory(data);
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [api, reload]);
  async function forget() {
    setAction("clearing");
    setError(false);
    try {
      await api.forget();
      setHistory(undefined);
      setReload((value) => value + 1);
    } catch { setError(true); }
    finally { setAction("idle"); }
  }
  return <div className={css.panel}>
    <h3>AI run history</h3>
    <p>Daysplice keeps run details on this device. The history excludes prompts and responses.</p>
    {error && <div role="alert" className={styles.errorBanner}>Could not {history ? "clear" : "load"} history.
      {!history && <button className={styles.secondaryButton} onClick={() => { setError(false); setReload((v) => v + 1); }}>Retry</button>}</div>}
    {!history && !error && <p role="status">Loading history…</p>}
    {history && (history.totalCount === 0 ? <p role="status">No AI runs yet.</p> : <>
      <div>{history.runs.length < history.totalCount && <p>Latest {history.runs.length} of {history.totalCount} runs</p>}
        {history.runs.map((run) => <details key={run.id}>
          <summary>{featureLabels[run.feature]} · {run.providerId} · {run.errorCode ?? run.status}</summary>
          <p>{new Date(run.createdAt).toLocaleString()} · {run.model} · {run.latencyMs} ms</p>
          <p>{run.packetBytes} bytes · {run.disclosedFields.map((field) => fieldLabels[field]).join(", ")}</p>
          <p>Policy {run.policyRevision} · {run.promptVersion} · {run.providerVersion}</p>
        </details>)}
      </div>
      {action === "idle" ? <div><button type="button" className={styles.secondaryButton} onClick={() => setAction("confirm")}>Forget AI history</button></div> :
        <div className={styles.noticeBanner}>Permanently clear all {history.totalCount} run records?
          <button type="button" className={styles.secondaryButton} disabled={action === "clearing"} onClick={() => setAction("idle")}>Keep history</button>
          <button type="button" className={styles.primaryButton} disabled={action === "clearing"} onClick={() => void forget()}>{action === "clearing" ? "Clearing…" : "Clear history"}</button>
        </div>}
    </>)}
  </div>;
}
