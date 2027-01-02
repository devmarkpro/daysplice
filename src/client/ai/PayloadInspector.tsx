import { useState } from "react";
import { DEFAULT_AI_PROVIDER_CATALOG_V1, type AiDisclosureFieldKeyV1, type AiFeatureIdV1, type AiPacketPreviewResponseV1 } from "../../contracts/index.ts";
import { formatDurationMs } from "../../domain/index.ts";
import styles from "../settings/SettingsView.module.css";
import css from "./AiData.module.css";

export const fieldLabels: Record<AiDisclosureFieldKeyV1, string> = {
  watcherContext: "Watcher context", appNames: "App names", siteDomains: "Site domains", workBlockLabels: "Block and entry labels",
  projects: "Projects", categories: "Categories", clockTimes: "Clock times", windowTitles: "Cleaned window titles",
  minimizedUrlPaths: "URL paths", privateNotes: "Private notes", rulePatterns: "Matched rule patterns",
};
export const featureLabels: Record<AiFeatureIdV1, string> = {
  "daily-brief": "Daily brief", "session-titles": "Session titles", "classify-rules": "Assignments and rules",
  "range-review": "Range review", autopilot: "Autopilot", "name-catalog": "New project and category names",
};
const steps = {
  "dropped-titles": "Removed titles, URLs and patterns",
  "merged-small-sessions": "Grouped smaller sessions into a total",
  "capped-top-tools": "Kept the top tools",
  "limited-aggregates": "Kept the largest aggregates and complete period totals",
  "limited-groups": "Kept the largest groups",
};

export function PayloadInspector({ preview, busy, onRemember }: {
  preview: AiPacketPreviewResponseV1;
  busy: boolean;
  onRemember: (remember: boolean) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const { packet, providerId, model, manifest, rememberedApprovalActive } = preview;
  const provider = providerId === "demo" ? "Demo provider" : providerId ? DEFAULT_AI_PROVIDER_CATALOG_V1[providerId].label : "No provider selected";
  // A naming packet carries groups and names only, so it never claims to include durations.
  const included = [...(packet.groups ? [] : ["durations"]), ...manifest.disclosedFields.map((key) => fieldLabels[key].toLowerCase())];
  return <section aria-label="Packet preview" className={css.preview}>
    <h4>{featureLabels[packet.feature]} · {provider}{model ? ` / ${model === "default" ? "CLI default" : model}` : ""}</h4>
    <strong>{manifest.utf8Bytes.toLocaleString()} bytes · about {manifest.approxTokens.toLocaleString()} tokens</strong>
    {packet.evidence ? <p>{packet.evidence.length} aggregate groups. No titles, URLs, labels or notes.</p>
      : packet.groups ? <p>{packet.groups.length} unassigned {packet.groups.length === 1 ? "group" : "groups"} to name.
        {" "}No durations, sessions or activity times. {manifest.excludedSpanCount} intervals excluded ({formatDurationMs(manifest.excludedDurationMs)}).</p>
      : <p>{manifest.includedSessionCount} sessions from {manifest.includedSpanCount} included intervals.
        {" "}{manifest.excludedSpanCount} excluded ({formatDurationMs(manifest.excludedDurationMs)}).</p>}
    {manifest.watcherLimited && <p role="status">Some watcher details were unavailable or shortened to fit this preview.</p>}
    <p>Includes: {included.length ? included.join(", ") : "group handles only"}.</p>
    {packet.catalog && (packet.groups
      ? <p>{packet.catalog.length} existing names to avoid.</p>
      : <p>{packet.catalog.length} active catalog choices and {packet.sessions.filter((s) => s.manualExample).length} assignment examples from this day.</p>)}
    {manifest.excludedSpanCount > 0 && <p>Omitted: {formatDurationMs(manifest.omittedDurationMs)} · Private activity: {formatDurationMs(manifest.privateActivityDurationMs)} · Private browsing: {formatDurationMs(manifest.privateBrowsingDurationMs)}</p>}
    {manifest.compactionSteps.length > 0 && <p>To fit the limit: {manifest.compactionSteps.map((step) => steps[step]).join(". ")}. {manifest.compactedSessionCount} sessions grouped.</p>}
    <details onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>View packet JSON</summary>
      {expanded && <><pre className={styles.commandBox}>{JSON.stringify(packet)}</pre><p>SHA-256: {preview.packetHash}</p></>}
    </details>
    {providerId && packet.feature !== "autopilot" && <label className={css.check}>
      <input type="checkbox" checked={rememberedApprovalActive} disabled={busy}
        onChange={(event) => onRemember(event.currentTarget.checked)} />
      Remember my approval for {featureLabels[packet.feature]} with {provider} until data settings change
    </label>}
  </section>;
}
