import { compareLexicographically } from "./isoInstant.ts";
import type { AiPacketSessionV1 } from "../contracts/aiPolicy.ts";
import type { WatcherHint, WatcherMode } from "../contracts/watcherContext.ts";
import type { WatcherEventV1 } from "../contracts/watcherEvidence.ts";
import { disclosureFor, projection, type AiPacketInput, type buildAiPacket } from "./aiPacket.ts";
import { sanitizeWebUrl } from "./browserAttribution.ts";
import { eventIntersects, watcherModeFor, watcherSamples, type FieldSample } from "./watcherFields.ts";

export interface WatcherSource {
  key: string;
  client: string;
  type: string;
  events: readonly WatcherEventV1[];
}
export interface WatcherInput { sources: WatcherSource[]; limited: boolean }

type Filter = ReturnType<typeof projection>;
type Flags = ReturnType<typeof disclosureFor>;
type Packet = ReturnType<typeof buildAiPacket>;

function permitted(path: string, flags: Flags) {
  const fields = path.toLowerCase().replaceAll("[]", "").replaceAll(/[-_]/g, "").split(".");
  return fields.every((key) => {
    if (/^(?:app|application|appname)$/.test(key)) return flags.appNames;
    if (/^(?:title|windowtitle|tabtitle|pagetitle)$/.test(key)) return flags.windowTitles;
    if (/^(?:project|projectname)$/.test(key)) return flags.projects;
    if (key === "category") return flags.categories;
    if (/note|pattern|clipboard|keystroke|password|cookie|prompt|commandline|authorization/.test(key)) return false;
    if (/(?:url|uri|domain|href|site|link|canonical)$/.test(key)) return flags.siteDomains;
    return !/(?:timestamp|time|start|end)$/.test(key) || flags.clockTimes;
  });
}

function transform(sample: FieldSample, mode: WatcherMode, filter: Filter, flags: Flags, input: AiPacketInput) {
  const { path, value } = sample;
  if (mode === "off" || !permitted(path, flags) || !filter.safe(path, 192, (v) => v)) return null;
  if (typeof value !== "string") return value;
  if (filter.blocked(value) || /(?:password|secret|token|api[_-]?key|bearer)\s*[:= ]/i.test(value)) return null;
  const url = sanitizeWebUrl(value);
  if (url || mode === "domain") {
    if (!flags.siteDomains || !url) return null;
    if (flags.minimizedUrlPaths && mode === "auto") return filter.url(url.url).slice(0, 120).toWellFormed() || null;
    const domain = input.registrableDomain(url.site.split(":")[0] ?? "");
    return domain && domain.length <= 120 ? filter.safe(domain, 120) || null : null;
  }
  if (value.includes("://")) return null;
  const parts = value.replaceAll("\\", "/").split("/").filter(Boolean);
  let text = value;
  if (mode === "directory") text = parts.at(-2) ?? "";
  else if (mode === "name" || value.includes("\\") || value.startsWith("/") || /(?:file|path|cwd|directory)$/i.test(path)) {
    text = parts.at(-1) ?? "";
  }
  if (/^(?:\.\.?|~)$/.test(text)) return null;
  return filter.safe(text, mode === "short" ? 48 : 120) || null;
}

function makeHint(source: WatcherSource, event: WatcherEventV1, input: AiPacketInput, filter: Filter, flags: Flags) {
  const choices = input.policy.watcherChoices ?? [];
  const fields: WatcherHint["fields"] = {};
  for (const sample of watcherSamples(event.data)) {
    const mode = watcherModeFor(choices, source.key, input.feature, sample.path);
    const value = transform(sample, mode, filter, flags, input);
    if (value === null) continue;
    if (!Object.hasOwn(fields, sample.path)) fields[sample.path] = value;
    if (Object.keys(fields).length >= 24) break;
  }
  if (!Object.keys(fields).length) return null;
  return { watcher: filter.safe(source.client, 80) || "Watcher", type: filter.safe(source.type, 80) || "activity",
    relation: event.role, fields } satisfies WatcherHint;
}

function candidates(watchers: WatcherInput, input: AiPacketInput, compacted: boolean) {
  const flags = disclosureFor(input.policy, input.feature);
  if (compacted) {
    flags.windowTitles = false;
    flags.minimizedUrlPaths = false;
  }
  const filter = projection(input, flags);
  const denied = input.spans.filter((span) => span.kind === "hidden" ||
    ((span.kind === "active" || span.kind === "manual-entry") && filter.modes.get(span)));
  const rows: { source: string; event: WatcherEventV1; hint: WatcherHint }[] = [];
  for (const source of watchers.sources) {
    if (watcherModeFor(input.policy.watcherChoices ?? [], source.key, input.feature) === "off") continue;
    for (const event of source.events) {
      if (denied.some((s) => eventIntersects(event, Date.parse(s.start), Date.parse(s.end)))) continue;
      if ([event.data.app, event.data.url, event.data.project, event.data.category].some((v) => typeof v === "string" && filter.blocked(v))) continue;
      const hint = makeHint(source, event, input, filter, flags);
      if (hint) rows.push({ source: source.key, event, hint });
    }
  }
  return rows;
}

function addHint(session: AiPacketSessionV1, hint: WatcherHint, remaining: number, length: AiPacketInput["byteLength"]) {
  const size = length(JSON.stringify(hint)) + (session.watcherContext ? 1 : length(',"watcherContext":[]'));
  if (size > remaining || (session.watcherContext?.length ?? 0) >= 12) return 0;
  (session.watcherContext ??= []).push(hint);
  return size;
}

// Enrich only after normal compaction. A verbose plugin must not displace a session or its facts.
export function enrichPacket(result: Packet, input: AiPacketInput, watchers: WatcherInput) {
  const { packet, manifest, captures } = result;
  if (input.policy.watcherContext === false || watcherModeFor(input.policy.watcherChoices ?? [], "all", input.feature) === "off") return [];
  const rows = candidates(watchers, input, manifest.compactionSteps.length > 0);
  const scope = new Set<string>();
  let limited = watchers.limited;
  let remaining = manifest.maxPacketBytes - manifest.utf8Bytes;
  for (const session of packet.sessions) {
    const spans = captures.get(session.handle) ?? [];
    const seen = new Set<string>();
    for (const { source, event, hint } of rows) {
      if (!spans.some((s) => eventIntersects(event, s.startMs, s.endMs))) continue;
      const key = JSON.stringify([source, hint]);
      if (seen.has(key)) continue;
      seen.add(key);
      const added = addHint(session, hint, remaining, input.byteLength);
      if (!added) { limited = true; continue; }
      remaining -= added;
      for (const path of Object.keys(hint.fields)) scope.add(`${source}:${path}`);
    }
  }
  if (limited) manifest.watcherLimited = true;
  if (scope.size) manifest.disclosedFields.push("watcherContext");
  manifest.utf8Bytes = input.byteLength(JSON.stringify(packet));
  manifest.approxTokens = Math.ceil(manifest.utf8Bytes / 4);
  return [...scope].sort(compareLexicographically);
}
