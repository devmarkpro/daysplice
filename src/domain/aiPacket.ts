import {
  AI_MAX_CATALOG_GROUPS,
  type AiDisclosureFieldKeyV1, type AiDisclosureFieldsV1, type AiDisclosurePolicyV1, type AiFeatureIdV1,
  type AiPacketFactV1, type AiPacketGroupV1, type AiPacketManifestV1, type AiPacketSessionV1, type AiPacketV1,
} from "../contracts/aiPolicy.ts";
import { sanitizeWebUrl } from "./browserAttribution.ts";
import { computeEditedTimelineTotals, type EditedTimelineSpan } from "./editedTimeline.ts";
import { formatExactLocalTimeInTimeZone } from "./format.ts";
import { compareLexicographically } from "./isoInstant.ts";
import { organizeUnassignedTime, type GroupInterval, type OrganizeCondition, type OrganizeGroup } from "./organizeTime.ts";
import { EMPTY_ORGANIZATION_FILTER, matchesOrganizationFilter, type TimelineOrganizationFilter } from "./organization.ts";
import { reviewSessions } from "./reviewSessions.ts";
import { addCalendarDays, formatLocalDateInTimeZone, getLocalDayRange } from "./timeZone.ts";
import { clipEditedSpanToDay } from "./weeklyTimeline.ts";
import type { CapturedWorkBlock } from "./workBlocks.ts";

type Active = Extract<EditedTimelineSpan, { kind: "active" | "manual-entry" }>;
type Catalog = readonly { id: string; name: string; archivedAt?: string | null }[];
export interface AiPacketInput {
  policy: AiDisclosurePolicyV1;
  feature: AiFeatureIdV1;
  basis: "observed" | "edited";
  rangeStart: string;
  rangeEnd: string;
  reportingTimeZone: string;
  spans: readonly EditedTimelineSpan[];
  workBlocks: readonly CapturedWorkBlock[];
  projects: Catalog;
  categories: Catalog;
  hiddenStrings: readonly string[];
  distractionStarts?: ReadonlySet<string>;
  titleTargets?: ReadonlyMap<string, { end: string; activeMs: number; workBlockId: string | null }>;
  /** The report filter whose unassigned groups `name-catalog` names. */
  organizeFilter?: TimelineOrganizationFilter;
  registrableDomain: (host: string) => string | null;
  byteLength: (serialized: string) => number;
}

export function disclosureFor(policy: AiDisclosurePolicyV1, feature: AiFeatureIdV1): AiDisclosureFieldsV1 {
  const fields: AiDisclosureFieldsV1 = { ...policy.fields };
  const overrides = policy.featureOverrides[feature];
  for (const key of Object.keys(fields) as (keyof AiDisclosureFieldsV1)[]) {
    fields[key] = overrides?.[key] ?? fields[key];
  }
  return {
    ...fields,
    workBlockLabels: feature !== "autopilot" && fields.workBlockLabels,
    privateNotes: policy.featureOverrides[feature]?.privateNotes === true,
    minimizedUrlPaths: fields.siteDomains && fields.minimizedUrlPaths,
    rulePatterns: feature === "classify-rules" && fields.rulePatterns,
  };
}

// Custom MCP secrets may use any printable ASCII, including punctuation. This
// covers hash-only registrations too, without giving the builder credentials.
const tokenRun = /[!-~]{32}/;

// Filter before truncating so the front of a long credential cannot survive the limit.
function cleanText(text: string, limit: number): string {
  return text.normalize("NFKC").split(/\s+/u).filter((word) =>
    !word.includes("@") && !word.includes("/") && !word.includes("?") &&
    !tokenRun.test(word) && !/(?:\bsk-|gh[pousr]_|github_pat_|xox[a-z]-|dsp_mcp_|eyJ[\w-]+\.|[a-f0-9]{24})/i.test(word)
  ).join(" ").trim().slice(0, limit).toWellFormed();
}

export function sanitizeAiTitle(text: string): string {
  return cleanText(text, 120);
}

function normalized(value: string) {
  return value.normalize("NFKC").trim().toLowerCase();
}

function appKey(value: string) {
  return normalized(value).replace(/\.(?:exe|app)$/, "").replace(/[ _-]/g, "");
}

function hostOf(site: string) {
  return normalized(site).split(":")[0]?.replace(/\.$/, "") ?? "";
}

export function projection(input: AiPacketInput, fields: AiDisclosureFieldsV1) {
  const names = (items: Catalog) => new Map(items.map(({ id, name }) => [id, name]));
  const projects = names(input.projects);
  const categories = names(input.categories);
  const rules = input.policy.exclusions.map((r) => ({ ...r, pattern: normalized(r.pattern) }));
  const hidden = new Set([...input.hiddenStrings.map(normalized), ...rules.map((r) => r.pattern)].filter(Boolean));
  for (const { targetKind, pattern } of rules) {
    if (targetKind !== "project" && targetKind !== "category") continue;
    const catalog = targetKind === "project" ? projects : categories;
    for (const [id, name] of catalog) if (normalized(id) === pattern) hidden.add(normalized(name));
  }
  const excludedSources = new Set<string>();
  const excludedBlocks = new Set<string>();
  function mode(span: Active) {
    const project = projects.get(span.projectId ?? "") ?? "";
    const category = categories.get(span.categoryId ?? "") ?? "";
    const host = span.kind === "active" ? hostOf(span.site ?? "") : "";
    let result = span.kind === "active" && span.privateBrowsing ? input.policy.privateBrowsingMode : null;
    for (const { targetKind, pattern, mode } of rules) {
      const matches = targetKind === "domain" ? host === pattern || host.endsWith(`.${pattern}`)
        : targetKind === "app" ? span.kind === "active" && appKey(span.app) === appKey(pattern)
        : targetKind === "project" ? normalized(project) === pattern || normalized(span.projectId ?? "") === pattern
        : normalized(category) === pattern || normalized(span.categoryId ?? "") === pattern;
      if (!matches) continue;
      if (result !== "omit") result = mode;
    }
    return result;
  }
  const sourceKey = (source: { bucketId: string; eventId: string }) => `${source.bucketId}\0${source.eventId}`;
  const modes = new Map<Active, ReturnType<typeof mode>>();
  // A single window capture can straddle a private tab, an override and a public tab.
  // Suppress its title everywhere even when the surrounding time is still included.
  for (const span of input.spans) {
    if (span.kind !== "active" && span.kind !== "manual-entry") continue;
    const exclusion = mode(span);
    modes.set(span, exclusion);
    if (span.kind !== "active") continue;
    if (!fields.appNames) hidden.add(normalized(span.app));
    if (!fields.siteDomains && span.site) hidden.add(hostOf(span.site));
    if (exclusion) {
      for (const source of span.sources) excludedSources.add(sourceKey(source));
      if (span.workBlockId) excludedBlocks.add(span.workBlockId);
    }
  }
  const denied = [...hidden].filter(Boolean);
  function blocked(text: string) {
    const key = normalized(text);
    return denied.some((word) => key.includes(word));
  }
  function safe(text: string, limit: number, sanitize = cleanText) {
    if (blocked(text)) return "";
    const value = sanitize(text, limit);
    return blocked(value) ? "" : value;
  }
  function url(raw: string) {
    const parsed = sanitizeWebUrl(raw);
    if (!parsed || blocked(parsed.url)) return "";
    const domain = input.registrableDomain(hostOf(parsed.site));
    const path = parsed.url.slice(parsed.url.indexOf("/", parsed.url.indexOf("://") + 3));
    if (!domain || safe(domain, 253) !== domain || !path.startsWith("/")) return "";
    try {
      const decoded = decodeURIComponent(path);
      if (blocked(decoded) || decoded.includes("#") || tokenRun.test(path) || tokenRun.test(decoded) ||
          decoded.split("/").some((part) => cleanText(part, 512) !== part)) return "";
    } catch { return ""; }
    return `${parsed.url.split(":")[0]}://${domain}${path}`.slice(0, 512).toWellFormed();
  }
  return { projects, categories, modes, excludedBlocks, safe, url, blocked,
    mayShareTitle: (source: Parameters<typeof sourceKey>[0]) => !excludedSources.has(sourceKey(source)) };
}

interface Capture { startMs: number; endMs: number }
interface Chapter {
  captures: Capture[];
  canTitle: boolean;
  unassigned: ("project" | "category")[];
  manualExample: boolean;
  distractions: number;
  start: string;
  end: string;
  ms: number;
  kind: AiPacketSessionV1["kind"];
  project: string | null;
  category: string | null;
  label: string;
  note: string;
  titles: Set<string>;
  urls: Set<string>;
  patterns: Set<string>;
  tools: Map<string, { kind: "app" | "site"; name: string; ms: number }>;
}

function chapterFor(spans: Active[], block: CapturedWorkBlock | undefined, fields: AiDisclosureFieldsV1,
  filter: ReturnType<typeof projection>, domain: AiPacketInput["registrableDomain"]): Chapter | null {
  const first = spans[0];
  if (!first) return null;
  const metadata = block ?? (first.kind === "manual-entry" ? first : undefined);
  const common = (key: "projectId" | "categoryId", names: Map<string, string>) => {
    const id = first[key];
    return id && spans.every((span) => span[key] === id) ? filter.safe(names.get(id) ?? "", 120) || null : null;
  };
  const chapter: Chapter = {
    captures: spans.flatMap((s) => s.kind === "active" ? [{ startMs: Date.parse(s.start), endMs: Date.parse(s.end) }] : []),
    canTitle: !block?.label.trim() && first.kind !== "manual-entry",
    unassigned: [], manualExample: false,
    distractions: 0,
    kind: block ? "work-block" : first.kind === "manual-entry" ? "manual-entry" : "session",
    start: first.start, end: spans.at(-1)?.end ?? first.end, ms: 0,
    label: fields.workBlockLabels ? filter.safe(metadata?.label ?? "", 200) : "",
    note: fields.privateNotes ? filter.safe(metadata?.note ?? "", 500) : "",
    project: fields.projects ? common("projectId", filter.projects) : null,
    category: fields.categories ? common("categoryId", filter.categories) : null,
    titles: new Set(), urls: new Set(), tools: new Map(), patterns: new Set(),
  };
  for (const span of spans) {
    chapter.ms += span.durationMs;
    if (span.kind !== "active") continue;
    if (fields.projects && !span.projectId && span.projectSource !== "manual" && !chapter.unassigned.includes("project")) chapter.unassigned.push("project");
    if (fields.categories && !span.categoryId && span.categorySource !== "manual" && !chapter.unassigned.includes("category")) chapter.unassigned.push("category");
    if ((span.projectSource === "manual" && chapter.project) || (span.categorySource === "manual" && chapter.category)) chapter.manualExample = true;
    const site = fields.siteDomains && span.site ? domain(hostOf(span.site)) : null;
    const name = filter.safe(site ?? (fields.appNames ? span.app : ""), 200);
    if (name) {
      const kind = site ? "site" : "app";
      const key = `${kind}:${name}`;
      chapter.tools.set(key, { kind, name, ms: (chapter.tools.get(key)?.ms ?? 0) + span.durationMs });
    }
    for (const source of span.sources) {
      if (fields.windowTitles && filter.mayShareTitle(source)) {
        const title = filter.safe(source.title, 120, sanitizeAiTitle);
        if (title) chapter.titles.add(title);
      }
      if (fields.minimizedUrlPaths && source.url) {
        const url = filter.url(source.url);
        if (url) chapter.urls.add(url);
      }
    }
    if (fields.rulePatterns && span.assignmentExplanation) {
      for (const match of Object.values(span.assignmentExplanation)) {
        for (const { field, pattern } of match.matchedConditions) {
          let value = "";
          if (field === "app" && fields.appNames) value = filter.safe(pattern, 256);
          if (field === "title" && fields.windowTitles && span.sources.every(filter.mayShareTitle)) value = filter.safe(pattern, 120);
          if (field === "site" && site && site === pattern) value = filter.safe(site, 200);
          if (field === "url" && fields.minimizedUrlPaths) value = filter.url(pattern).slice(0, 256);
          if (value) chapter.patterns.add(value);
        }
      }
    }
  }
  return chapter;
}

type Projection = ReturnType<typeof projection>;

/** Leaves out excluded and private activity, and counts what was left out for the manifest. */
function includedSpans(input: AiPacketInput, filter: Projection) {
  const counts = { excludedSpanCount: 0, includedSpanCount: 0, excludedDurationMs: 0,
    omittedDurationMs: 0, privateActivityDurationMs: 0, privateBrowsingDurationMs: 0 };
  const visible: EditedTimelineSpan[] = [];
  for (const span of input.spans) {
    if (span.kind === "active" || span.kind === "manual-entry") {
      const mode = filter.modes.get(span);
      if (mode) {
        counts.excludedSpanCount++;
        counts.excludedDurationMs += span.durationMs;
        if (mode === "omit") counts.omittedDurationMs += span.durationMs;
        else if (span.kind === "active" && span.privateBrowsing) counts.privateBrowsingDurationMs += span.durationMs;
        else counts.privateActivityDurationMs += span.durationMs;
        continue;
      }
      counts.includedSpanCount++;
    }
    visible.push(span);
  }
  return { visible, counts };
}

function localDatesOf(input: AiPacketInput) {
  const zone = input.reportingTimeZone;
  const last = formatLocalDateInTimeZone(Date.parse(input.rangeEnd) - 1, zone);
  const dates: string[] = [];
  for (let date = formatLocalDateInTimeZone(Date.parse(input.rangeStart), zone); date <= last; date = addCalendarDays(date, 1)) {
    dates.push(date);
  }
  return dates;
}

/** Active catalog names the policy shares, as short handles; archived and changed names stay local. */
function catalogChoices(input: AiPacketInput, fields: AiDisclosureFieldsV1, filter: Projection) {
  const catalog: { id: string; name: string; localId: string }[] = [];
  for (const [items, prefix] of [[fields.projects ? input.projects : [], "p"], [fields.categories ? input.categories : [], "c"]] as const) {
    let i = 0;
    for (const item of items) {
      if (item.archivedAt || i >= 32) continue;
      const name = filter.safe(item.name, 120);
      if (!name || name !== item.name) continue;
      catalog.push({ id: `${prefix}${++i}`, name, localId: item.id });
    }
  }
  return catalog;
}

/** Keeps catalog names within a quarter of the packet, so they never crowd out the activity. */
function visibleCatalogOf(catalog: readonly { id: string; name: string }[], input: AiPacketInput) {
  const visible: { id: string; name: string }[] = [];
  let bytes = 0;
  for (const { id, name } of catalog) {
    const size = input.byteLength(JSON.stringify({ id, name })) + 1;
    if (bytes + size <= input.policy.maxPacketBytes / 4) {
      visible.push({ id, name });
      bytes += size;
    }
  }
  return visible;
}

function collectChapters(input: AiPacketInput, fields: AiDisclosureFieldsV1) {
  const filter = projection(input, fields);
  const { visible, counts } = includedSpans(input, filter);
  const chapters: Chapter[] = [];
  const localDates = localDatesOf(input);
  const zone = input.reportingTimeZone;
  const blocks = input.basis === "edited" ? input.workBlocks.filter((b) => !b.hidden && !filter.excludedBlocks.has(b.id)) : [];
  for (const date of localDates) {
    const day = getLocalDayRange(date, zone);
    const pieces = visible.flatMap((span) => clipEditedSpanToDay(span, day)?.span ?? []);
    for (const group of reviewSessions(pieces, date, EMPTY_ORGANIZATION_FILTER, { workBlocks: blocks })) {
      const active = group.members.map((m) => m.span).filter((s): s is Active => s.kind === "active" || s.kind === "manual-entry");
      const chapter = chapterFor(active, group.block, fields, filter, input.registrableDomain);
      if (chapter) {
        if (input.titleTargets) {
          const target = input.titleTargets.get(chapter.start);
          if (!target || target.end !== chapter.end || target.activeMs !== chapter.ms ||
              target.workBlockId !== (group.block?.id ?? null) || chapter.kind === "manual-entry") continue;
        }
        chapter.distractions = active.filter((s) => input.distractionStarts?.has(s.start)).length;
        chapters.push(chapter);
      }
    }
  }
  const catalog = input.feature === "classify-rules" || input.feature === "autopilot" ? catalogChoices(input, fields, filter) : [];
  return { chapters, localDates, counts, catalog, visible };
}

/** What a `name-catalog` group handle stands for on this device; none of it enters the packet. */
export interface CatalogGroupTarget {
  readonly intervals?: readonly GroupInterval[];
  readonly key: string;
  readonly kind: OrganizeGroup["kind"];
  readonly condition: OrganizeCondition;
}

/** Groups measured before dropping those whose label the policy can't share. */
const CATALOG_CANDIDATE_GROUPS = 24;
const CATALOG_SAMPLE_TITLES = 3;

function sharedLabel(value: string, filter: Projection) {
  // A label the cleaning would change names something else, so it isn't sent at all.
  const label = filter.safe(value, 200);
  return label === value ? label : "";
}

function catalogLabel(group: OrganizeGroup, fields: AiDisclosureFieldsV1, filter: Projection, domain: AiPacketInput["registrableDomain"]) {
  if (group.kind === "app") return fields.appNames ? sharedLabel(group.label, filter) : "";
  if (group.kind === "title") return fields.windowTitles ? sharedLabel(group.label, filter) : "";
  if (!fields.siteDomains) return "";
  // Like session tools, a website is named by its registrable domain, never a private subdomain.
  const registrable = domain(hostOf(group.label));
  return registrable ? sharedLabel(registrable, filter) : "";
}

/**
 * The largest unassigned Organize groups whose labels the policy lets us send, limited to groups
 * Organize itself lists so every suggestion lands on a card the person can see.
 */
function catalogGroups(input: AiPacketInput, fields: AiDisclosureFieldsV1, filter: Projection, visible: readonly EditedTimelineSpan[]) {
  const scope = input.organizeFilter ?? EMPTY_ORGANIZATION_FILTER;
  const listed = new Set(organizeUnassignedTime(input.spans.filter((span) => matchesOrganizationFilter(span, scope)))
    .groups.map((group) => group.key));
  // Each title is cleaned before grouping, because a word split out of an address or a path would
  // otherwise pass the cleaning on its own. Titles the policy can't share are blanked entirely.
  const spans = visible.filter((span) => matchesOrganizationFilter(span, scope)).map((span): EditedTimelineSpan =>
    span.kind !== "active" ? span : {
      ...span,
      sources: span.sources.map((source) => ({
        ...source,
        title: fields.windowTitles && filter.mayShareTitle(source) ? filter.safe(source.title, 120, sanitizeAiTitle) : "",
      })),
    });
  const entries: { label: string; titles: string[]; unassigned: AiPacketGroupV1["unassigned"]; target: CatalogGroupTarget }[] = [];
  const labels = new Set<string>();
  const members = new Map<string, readonly GroupInterval[]>();
  const measured = organizeUnassignedTime(spans, { maxGroups: CATALOG_CANDIDATE_GROUPS,
    onGroup: (key, intervals) => members.set(key, intervals) });
  for (const group of measured.groups) {
    if (entries.length >= AI_MAX_CATALOG_GROUPS) break;
    const label = catalogLabel(group, fields, filter, input.registrableDomain);
    // Like the assignment packet, a field is asked for only when the policy shares that kind of item.
    const unassigned: AiPacketGroupV1["unassigned"] = [
      ...(fields.projects && group.missingProjectMs > 0 ? ["project" as const] : []),
      ...(fields.categories && group.missingCategoryMs > 0 ? ["category" as const] : []),
    ];
    // Two websites under one registrable domain would go out with the same label, so only the larger one does.
    const labelKey = `${group.kind}:${label.toLowerCase()}`;
    if (!label || unassigned.length === 0 || !listed.has(group.key) || labels.has(labelKey)) continue;
    labels.add(labelKey);
    const titles = [...new Set(group.samples.map((sample) => sample.title).filter(Boolean))].slice(0, CATALOG_SAMPLE_TITLES);
    entries.push({ label, titles, unassigned, target: { key: group.key, kind: group.kind, condition: group.condition, intervals: members.get(group.key) ?? [] } });
  }
  return entries;
}

/** The `name-catalog` packet: groups to name and the shared catalog to avoid, with no sessions, facts or durations. */
function buildCatalogPacket(input: AiPacketInput, fields: AiDisclosureFieldsV1) {
  const { policy, feature, basis, reportingTimeZone, rangeStart, rangeEnd } = input;
  const filter = projection(input, fields);
  const { visible, counts } = includedSpans(input, filter);
  const groups = catalogGroups(input, fields, filter, visible);
  const visibleCatalog = visibleCatalogOf(catalogChoices(input, fields, filter), input);
  const localDates = localDatesOf(input);
  const steps: AiPacketManifestV1["compactionSteps"] = [];

  function render(keep: number, withTitles: boolean) {
    const disclosed = new Set<AiDisclosureFieldKeyV1>();
    const packetGroups: AiPacketGroupV1[] = [];
    const targets = new Map<string, CatalogGroupTarget>();
    for (const { label, titles, unassigned, target } of groups.slice(0, keep)) {
      const handle = `g${packetGroups.length + 1}`;
      disclosed.add(target.kind === "app" ? "appNames" : target.kind === "site" ? "siteDomains" : "windowTitles");
      const shared = withTitles ? titles : [];
      if (shared.length) disclosed.add("windowTitles");
      packetGroups.push({ handle, kind: target.kind, label, ...(shared.length ? { titles: shared } : {}), unassigned });
      targets.set(handle, target);
    }
    for (const item of visibleCatalog) disclosed.add(item.id.startsWith("p") ? "projects" : "categories");
    // The range bounds are the only clock times a naming packet carries.
    if (fields.clockTimes) disclosed.add("clockTimes");
    const packet: AiPacketV1 = { schemaVersion: 1, feature, deviceLabel: "Device A", basis, reportingTimeZone,
      range: { ...(fields.clockTimes ? { start: rangeStart, end: rangeEnd } : {}), localDates },
      facts: [], sessions: [], catalog: visibleCatalog, groups: packetGroups };
    const utf8Bytes = input.byteLength(JSON.stringify(packet));
    const manifest: AiPacketManifestV1 = { policyRevision: policy.policyRevision, disclosedFields: [...disclosed],
      ...counts, includedSessionCount: 0, compactedSessionCount: 0,
      utf8Bytes, approxTokens: Math.ceil(utf8Bytes / 4), maxPacketBytes: policy.maxPacketBytes, compactionSteps: [...steps] };
    return { packet, manifest, targets };
  }

  let keep = groups.length;
  let result = render(keep, true);
  if (result.manifest.utf8Bytes > policy.maxPacketBytes && groups.some((g) => g.titles.length)) {
    steps.push("dropped-titles");
    result = render(keep, false);
  }
  while (result.manifest.utf8Bytes > policy.maxPacketBytes && keep > 0) {
    if (!steps.includes("limited-groups")) steps.push("limited-groups");
    result = render(--keep, false);
  }
  if (result.manifest.utf8Bytes > policy.maxPacketBytes) throw new RangeError("Choose a shorter preview range.");
  return result;
}

export function buildAiPacket(input: AiPacketInput): {
  packet: AiPacketV1; manifest: AiPacketManifestV1; anchors: { handle: string; start: string }[];
  captures: Map<string, Capture[]>;
  classificationBounds: Map<string, { start: string; end: string }>;
  classificationSpans: readonly EditedTimelineSpan[];
  choices: Map<string, string>;
  catalogGroups: Map<string, CatalogGroupTarget>;
} {
  const { policy, feature, basis, reportingTimeZone, rangeStart, rangeEnd } = input;
  const fields = disclosureFor(policy, feature);
  if (feature === "name-catalog") {
    const { packet, manifest, targets } = buildCatalogPacket(input, fields);
    return { packet, manifest, anchors: [], captures: new Map(), classificationBounds: new Map(), classificationSpans: [], choices: new Map(),
      catalogGroups: targets };
  }
  const { chapters, localDates, counts, catalog, visible } = collectChapters(input, fields);
  const classify = feature === "classify-rules" || feature === "autopilot";
  const choices = new Map(catalog.map((c) => [c.id, c.localId]));
  const visibleCatalog = visibleCatalogOf(catalog, input);
  const totals = computeEditedTimelineTotals(input.spans);
  const steps: AiPacketManifestV1["compactionSteps"] = [];
  const max = policy.maxPacketBytes;
  const small = (c: Chapter) => c.ms < 60_000 && c.kind === "session";
  const ranked = [...chapters].sort((a, b) => Number(small(a)) - Number(small(b)) ||
    b.ms - a.ms || compareLexicographically(a.start, b.start));

  function render(keep: number, toolCap: number, detailed: boolean) {
    const facts: AiPacketFactV1[] = [];
    const disclosed = new Set<AiDisclosureFieldKeyV1>();
    function fact(label: string, value: number | string) {
      const id = `f${facts.length + 1}`;
      facts.push(typeof value === "number" ? { id, kind: "duration", label, durationMs: value }
        : { id, kind: "clock-time", label, localTime: formatExactLocalTimeInTimeZone(value, reportingTimeZone, { milliseconds: true }) });
      return id;
    }
    fact("Total active time", totals.activeMs);
    fact("Idle", totals.idleMs);
    fact("Unknown", totals.unknownMs);
    fact("Hidden", totals.hiddenMs);
    fact("Omitted activity", counts.omittedDurationMs);
    fact("Private activity", counts.privateActivityDurationMs);
    fact("Private browsing", counts.privateBrowsingDurationMs);
    if (keep < ranked.length) fact("Other sessions", ranked.slice(keep).reduce((a, c) => a + c.ms, 0));
    if (fields.clockTimes) disclosed.add("clockTimes");
    const sessions: AiPacketSessionV1[] = [];
    // Local navigation metadata, deliberately outside the serialized projection.
    const anchors: { handle: string; start: string }[] = [];
    const captures = new Map<string, Capture[]>();
    const classificationBounds = new Map<string, { start: string; end: string }>();
    for (const item of visibleCatalog) disclosed.add(item.id.startsWith("p") ? "projects" : "categories");
    const selected = new Set(ranked.slice(0, keep));
    for (const chapter of chapters) {
      if (!selected.has(chapter)) continue;
      const { kind, label, note, project, category, start, end, ms, titles, urls, patterns } = chapter;
      const handle = `${kind === "work-block" ? "b" : kind === "manual-entry" ? "m" : "s"}${sessions.length + 1}`;
      captures.set(handle, chapter.captures);
      anchors.push({ handle, start });
      if (classify) classificationBounds.set(handle, { start, end });
      if (chapter.distractions) facts.push({ id: `f${facts.length + 1}`, kind: "count",
        label: `${handle} distractions`, count: chapter.distractions });
      if (label) disclosed.add("workBlockLabels");
      if (project) disclosed.add("projects");
      if (category) disclosed.add("categories");
      if (note) disclosed.add("privateNotes");
      if (detailed && titles.size) disclosed.add("windowTitles");
      if (detailed && urls.size) disclosed.add("minimizedUrlPaths");
      if (detailed && patterns.size) disclosed.add("rulePatterns");
      const tools = [...chapter.tools.values()].sort((a, b) => b.ms - a.ms || compareLexicographically(a.name, b.name));
      sessions.push({
        handle, kind,
        ...(fields.clockTimes ? { startFactId: fact(`${handle} start`, start), endFactId: fact(`${handle} end`, end) } : {}),
        durationFactId: fact(`${handle} active`, ms), ...(label ? { label } : {}), project, category,
        tools: tools.slice(0, toolCap).map((tool) => {
          disclosed.add(tool.kind === "site" ? "siteDomains" : "appNames");
          return { kind: tool.kind, name: tool.name, durationFactId: fact(`${handle} tool`, tool.ms) };
        }),
        ...(detailed && titles.size ? { sanitizedTitles: [...titles] } : {}),
        ...(detailed && urls.size ? { minimizedUrls: [...urls] } : {}),
        ...(note ? { note } : {}),
        ...(detailed && patterns.size ? { rulePatterns: [...patterns] } : {}),
        ...(classify ? { unassigned: chapter.unassigned, manualExample: chapter.manualExample } : {}),
        ...(feature === "autopilot" ? { canTitle: chapter.canTitle } : {}),
      });
    }
    const packet: AiPacketV1 = { schemaVersion: 1, feature, deviceLabel: "Device A", basis, reportingTimeZone,
      range: { ...(fields.clockTimes ? { start: rangeStart, end: rangeEnd } : {}), localDates }, facts, sessions,
      ...(classify ? { catalog: visibleCatalog } : {}) };
    const utf8Bytes = input.byteLength(JSON.stringify(packet));
    return { packet, anchors, captures, classificationBounds, classificationSpans: classify ? visible : [], choices,
      catalogGroups: new Map<string, CatalogGroupTarget>(), manifest: { policyRevision: policy.policyRevision, disclosedFields: [...disclosed],
      ...counts, includedSessionCount: sessions.length, compactedSessionCount: chapters.length - sessions.length,
      utf8Bytes, approxTokens: Math.ceil(utf8Bytes / 4), maxPacketBytes: max, compactionSteps: steps } };
  }
  let result = render(chapters.length, Infinity, true);
  if (result.manifest.utf8Bytes <= max) return result;
  if (chapters.some((c) => c.titles.size || c.urls.size || c.patterns.size)) {
    steps.push("dropped-titles");
    result = render(chapters.length, Infinity, false);
    if (result.manifest.utf8Bytes <= max) return result;
  }
  let keep = Math.min(ranked.length, Math.max(1, ranked.filter((c) => !small(c)).length));
  if (keep < chapters.length) {
    steps.push("merged-small-sessions");
    result = render(keep, Infinity, false);
    if (result.manifest.utf8Bytes <= max) return result;
  }
  for (const cap of [5, 3, 1]) {
    if (!ranked.slice(0, keep).some((c) => c.tools.size > cap)) continue;
    if (!steps.includes("capped-top-tools")) steps.push("capped-top-tools");
    result = render(keep, cap, false);
    if (result.manifest.utf8Bytes <= max) return result;
  }
  if (!steps.includes("merged-small-sessions")) steps.splice(steps.includes("dropped-titles") ? 1 : 0, 0, "merged-small-sessions");
  let low = 0;
  while (low < keep) {
    const mid = Math.ceil((low + keep) / 2);
    if (render(mid, 1, false).manifest.utf8Bytes <= max) low = mid;
    else keep = mid - 1;
  }
  result = render(low, 1, false);
  if (result.manifest.utf8Bytes > max) throw new RangeError("Choose a shorter preview range.");
  return result;
}
