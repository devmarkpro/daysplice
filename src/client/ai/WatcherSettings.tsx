import { useEffect, useRef, useState } from "react";
import type { AiDisclosurePolicyV1, AiFeatureIdV1 } from "../../contracts/aiPolicy.ts";
import { WATCHER_FEATURES, type WatcherChoice, type WatcherMode } from "../../contracts/watcherContext.ts";
import { watcherModeFor } from "../../domain/watcherFields.ts";
import type { WatcherCatalog } from "../../shared/watcherContext.ts";
import type { AiDataApi } from "./AiSettingsTabs.tsx";
import { featureLabels } from "./PayloadInspector.tsx";
import buttons from "../settings/SettingsView.module.css";
import css from "./AiData.module.css";

interface Props {
  discover: AiDataApi["watchers"];
  day: string;
  policy: AiDisclosurePolicyV1;
  feature: AiFeatureIdV1;
  custom: boolean;
  change: (patch: Partial<AiDisclosurePolicyV1>) => void;
}
const labels: Record<WatcherMode, string> = {
  auto: "Automatic", off: "Off", name: "File or folder name", directory: "Parent folder", domain: "Domain only", short: "Short text",
};

function Sources({ discover, day, policy, feature, change }: Omit<Props, "custom" | "feature"> & { feature?: WatcherChoice["feature"] }) {
  const [catalog, setCatalog] = useState<WatcherCatalog>();
  const [state, setState] = useState<"ready" | "loading" | "failed">("ready");
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  async function scan() {
    const controller = new AbortController();
    active.current = controller;
    setState("loading");
    setCatalog(undefined);
    try {
      const next = await discover(day, controller.signal);
      if (controller.signal.aborted) return;
      setCatalog(next);
      setState("ready");
    } catch {
      if (!controller.signal.aborted) setState("failed");
    }
  }
  const choices = policy.watcherChoices ?? [];
  function set(source: string, mode: WatcherMode, field?: string) {
    const rest = choices.filter((c) => c.source !== source || c.field !== field || c.feature !== feature);
    const inherited = feature ? watcherModeFor(rest, source, undefined, field) : "auto";
    if (mode !== inherited) rest.push({ source, field, feature, mode });
    change({ watcherChoices: rest });
  }
  return <div className={css.panel}>
    <div className={css.line}>
      <span>Fields recorded on {day || "the selected day"}</span>
      <button type="button" className={buttons.secondaryButton} disabled={!day || state === "loading"}
        onClick={() => void scan()}>{state === "failed" ? "Retry" : "Discover fields"}</button>
    </div>
    {state === "loading" && <p role="status">Reading local watchers…</p>}
    {state === "failed" && <div className={buttons.errorBanner} role="alert">Could not read this day. Check the device and try again.</div>}
    {catalog?.limited && <p role="status">Some streams were incomplete. Only discovered fields are listed.</p>}
    {catalog?.sources.length === 0 && <p>No watchers on this device.</p>}
    {catalog?.sources.map(({ key, client, type, fields }) => {
      const enabled = watcherModeFor(choices, key, feature) !== "off";
      return <details className={css.watcher} key={key}>
        <summary>{client} · {type} · {enabled ? `${fields.length} fields` : "Off"}</summary>
        <label className={css.check}><input type="checkbox" checked={enabled}
          onChange={(e) => set(key, e.currentTarget.checked ? "auto" : "off")} />Include this watcher</label>
        {!fields.length && <p>No eligible fields found for this day.</p>}
        {fields.map((field) => <label key={field} className={css.watcherField}>
          <bdi>{field}</bdi>
          <select disabled={!enabled} value={watcherModeFor(choices, key, feature, field)}
            onChange={(e) => set(key, e.currentTarget.value as WatcherMode, field)}>
            {Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>)}
      </details>;
    })}
  </div>;
}

export function WatcherSettings(props: Props) {
  const { policy, feature, custom, change } = props;
  const scoped = WATCHER_FEATURES.find((id) => custom && id === feature);
  if (custom && !scoped) return <p>This feature uses aggregate or catalog data only.</p>;
  const choices = policy.watcherChoices ?? [];
  const global = policy.watcherContext !== false;
  const enabled = global && (!scoped || watcherModeFor(choices, "all", scoped) !== "off");
  function toggle(checked: boolean) {
    if (!scoped) return change({ watcherContext: checked });
    const next = choices.filter((c) => c.source !== "all" || c.feature !== scoped);
    if (!checked) next.push({ source: "all", feature: scoped, mode: "off" });
    change({ watcherChoices: next });
  }
  return <section className={css.panel} aria-label="Watcher context">
    <label className={css.check}><input type="checkbox" checked={enabled} disabled={custom && !global}
      onChange={(e) => toggle(e.currentTarget.checked)} />Watcher context{scoped && ` for ${featureLabels[scoped]}`}</label>
    <p>Include eligible fields from current and new watchers. Paths use the last name by default. Private activity and other exclusions still apply.</p>
    {custom && !global && <p>Turn on Watcher context under All features first.</p>}
    {enabled && <details><summary>Choose watcher fields</summary>
      <p>Discovery stays local. Turn off fields or shorten values, then check Preview data before sending.</p>
      <Sources {...props} key={props.day} feature={scoped} />
    </details>}
    {global && !custom && <details>
      <summary>External agents (MCP)</summary>
      <p>Only tokens with read:watchers can read context. These field choices override the defaults for MCP, not for AI providers.</p>
      <Sources {...props} key={`mcp:${props.day}`} feature="mcp" />
    </details>}
  </section>;
}
