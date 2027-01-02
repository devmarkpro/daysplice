import { useEffect, useRef, useState } from "react";
import type { AiPacketPreviewResponseV1 } from "../../contracts/index.ts";
import type { StarterRequest, StarterResult } from "../../contracts/aiCatalog.ts";
import { getOrganizationToneVar } from "../day-review/organizationColors.ts";
import day from "../day-review/DayReview.module.css";
import { EMPTY_ORGANIZATION_FILTER, formatDurationMs, ORGANIZATION_COLOR_LABELS } from "../../domain/index.ts";
import { addCalendarDays } from "../../domain/timeZone.ts";
import { starterWeek } from "../../domain/starter.ts";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import { PayloadInspector } from "./PayloadInspector.tsx";
import styles from "../settings/SettingsView.module.css";
import css from "./AiData.module.css";

export interface StarterScope { deviceId: string; today: string; zone: string }
type Choice = StarterRequest["choices"][number];

export function StarterPanel({ api, scope, onDirty }: { api: AiDataApi; scope: StarterScope; onDirty: (dirty: boolean) => void }) {
  const { deviceId, today, zone } = scope;
  const bounds = starterWeek(api.demo ? addCalendarDays(today, 7) : today, zone);
  const [preview, setPreview] = useState<AiPacketPreviewResponseV1>();
  const [choices, setChoices] = useState<Choice[]>();
  const [result, setResult] = useState<StarterResult>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => { request.current?.abort(); onDirty(false); }, [onDirty]);

  function reset() {
    setChoices(undefined);
    setResult(undefined);
    setPreview(undefined);
    setError("");
    onDirty(false);
  }

  async function run(action: (signal: AbortSignal) => Promise<void>) {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    setMessage("");
    try { await action(controller.signal); }
    catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Preview the week again.");
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  async function inspect(signal: AbortSignal) {
    const { policy } = await api.load(signal);
    signal.throwIfAborted();
    const packet = await api.preview({ feature: "name-catalog", basis: "edited", ...bounds,
      expectedRevision: policy.policyRevision, filter: EMPTY_ORGANIZATION_FILTER });
    signal.throwIfAborted();
    setPreview(packet);
    if (!packet.packet.groups?.length) setMessage("No eligible unassigned groups this week. Nothing was sent.");
  }

  async function send(signal: AbortSignal) {
    if (!preview) return;
    const { previewId, packetHash, rememberedApprovalActive: remember } = preview;
    const data = await api.generateCatalog({ deviceId, ...bounds, filter: EMPTY_ORGANIZATION_FILTER,
      approval: { previewId, packetHash, remember } }, signal);
    signal.throwIfAborted();
    if (data.error) throw new Error(data.error.message);
    const proposed = (preview.packet.groups ?? []).flatMap((group) => group.unassigned.map((field) => {
      const suggestion = data.items.find((row) => row.handle === group.handle && row.field === field && row.providerId === preview.providerId);
      const existing = preview.packet.catalog?.find((item) => item.id.startsWith(field === "project" ? "p" : "c") &&
        item.name.toLowerCase() === group.label.toLowerCase());
      return { group: group.handle, field, name: existing?.name ?? suggestion?.name ?? "" };
    }));
    setChoices(proposed);
    onDirty(true);
  }

  const selected = choices?.filter((row) => row.name.trim()) ?? [];
  async function review(signal: AbortSignal) {
    if (!preview) return;
    const next = await api.starter({ deviceId, ...bounds, expectedRevision: preview.manifest.policyRevision,
      packetHash: preview.packetHash, choices: selected, ...(result ? { confirm: result.hash } : {}) }, signal);
    signal.throwIfAborted();
    if (next.applied) {
      reset();
      setMessage(`Organized ${next.counts} intervals. Undo this batch in Run history.`);
    } else setResult(next);
  }

  const groupLabel = (id: string) => preview?.packet.groups?.find((g) => g.handle === id)?.label;
  return <fieldset className={css.panel} disabled={busy} aria-label="First week">
    {!preview && <div><button className={styles.secondaryButton} onClick={() => void run(inspect)}>Organize my first week</button></div>}
    {preview && <section className={css.preview}>
      <h3>Last seven completed days · {deviceId}</h3>
      <p>{preview.packet.range.localDates[0]} to {preview.packet.range.localDates.at(-1)} · {zone}</p>
      {!choices && <>
        <PayloadInspector preview={preview} busy={busy} onRemember={(remember) => setPreview({ ...preview, rememberedApprovalActive: remember })} />
        <p>Your CLI may forward these groups to a hosted model. The matching intervals stay on this device.</p>

      </>}
      {choices && !result && <>
        <p>Keep a suggestion, type an existing name to reuse it or leave the field blank to skip it.</p>
        <div className={css.grid}>{choices.map((choice) => <label key={`${choice.group}:${choice.field}`}>
          {groupLabel(choice.group)} · {choice.field}
          <input value={choice.name} maxLength={60} list={`starter-${choice.field}`} onChange={(e) => setChoices(choices.map((row) =>
            row === choice ? { ...row, name: e.target.value } : row))} />
        </label>)}</div>
        {(["project", "category"] as const).map((field) => <datalist key={field} id={`starter-${field}`}>
          {preview.packet.catalog?.filter((item) => item.id.startsWith(field === "project" ? "p" : "c"))
            .map((item) => <option key={item.id} value={item.name} />)}
        </datalist>)}

      </>}
      {result && <>
        <p>New project coverage: {formatDurationMs(result.projectMs)}. New category coverage: {formatDurationMs(result.categoryMs)}.</p>
        <p>{result.counts} eligible intervals (up to 60). Conflicting matches and manual choices stay untouched. New names need repeated evidence.</p>
        {result.changes.map((c) => <p key={`${c.group}:${c.field}`}>{groupLabel(c.group)}: {c.create ? "Create" : "Reuse"} {c.field} {c.name} · {formatDurationMs(c.durationMs)}
          {c.color && <span className={day.orgItemIdentity}>
            <span className={day.orgSwatch} aria-hidden="true" style={{ background: getOrganizationToneVar(c.color) }} />
            {ORGANIZATION_COLOR_LABELS[c.color]}
          </span>}
        </p>)}
      </>}
      <div className={css.line}>
        {!choices && <button className={styles.primaryButton} disabled={!preview.providerId || !preview.packet.groups?.length} onClick={() => void run(send)}>Send groups for naming</button>}
        {choices && !result && <button className={styles.primaryButton} disabled={!selected.length} onClick={() => void run(review)}>Preview assignments</button>}
        {result && <>
        <button className={styles.primaryButton} disabled={!result.counts} onClick={() => void run(review)}>Apply reviewed week</button>
        <button className={styles.secondaryButton} onClick={() => setResult(undefined)}>Adjust names</button>
      </>}
        <button className={styles.secondaryButton} onClick={reset}>Cancel week setup</button>
      </div>
    </section>}
    {(busy || message) && <p role="status">{busy ? "Working…" : message}</p>}
    {error && <p role="alert">{error} Start a new preview to retry.</p>}
  </fieldset>;
}
