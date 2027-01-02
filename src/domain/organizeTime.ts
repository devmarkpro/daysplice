import {
  compileAssignmentRuleset,
  evaluateCompiledRuleset,
  normalizeRuleCandidateValue,
  validateAssignmentRuleset,
  type AssignmentRuleDraftInput,
  type RuleEvaluationCandidate,
} from "./assignmentRules.ts";
import type { EditedTimelineSpan } from "./editedTimeline.ts";
import { parseIsoInstantMs } from "./isoInstant.ts";

/** What a group's rule matches: the same fields and operators as the rule builder. */
export interface OrganizeCondition {
  readonly field: "site" | "app" | "title";
  readonly operator: "domain-matches" | "equals" | "contains";
  readonly value: string;
}

export interface OrganizeSample {
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly app: string;
  readonly site?: string;
  readonly title: string;
}

export interface OrganizeGroup {
  readonly key: string;
  readonly kind: OrganizeCondition["field"];
  readonly label: string;
  readonly condition: OrganizeCondition;
  /** Time a rule with this condition could still assign: each capture counts once. */
  readonly durationMs: number;
  readonly captureCount: number;
  readonly missingProjectMs: number;
  readonly missingCategoryMs: number;
  readonly samples: readonly OrganizeSample[];
}

export interface OrganizeCoverage {
  /** Active and saved-entry time, the same total Reports uses. */
  readonly activeMs: number;
  /** Time with both a project and a category. */
  readonly organizedMs: number;
  /** Time missing a project or a category, the same as the Reports Unassigned total. */
  readonly unassignedMs: number;
  /** The part of the unassigned time that a rule can still change. */
  readonly ruleReadyMs: number;
}

export interface OrganizeResult {
  readonly coverage: OrganizeCoverage;
  readonly groups: readonly OrganizeGroup[];
}

export type GroupInterval = Pick<Piece, "start" | "end" | "missingProject" | "missingCategory">;

export interface OrganizeOptions {
  readonly onGroup?: (key: string, intervals: readonly GroupInterval[]) => void;
  readonly maxGroups?: number;
  readonly minGroupMs?: number;
}

const DEFAULT_MAX_GROUPS = 12;
const DEFAULT_MIN_GROUP_MS = 60_000;
const MAX_SAMPLES = 3;
/**
 * A word in nearly every distinct title, such as a browser profile name, sorts nothing.
 * Counting titles rather than time keeps the one project someone spent a whole day on.
 */
const GENERIC_TITLE_SHARE = 0.95;
const GENERIC_MIN_TITLES = 10;
/** A title word names a group only when it repeats across different titles. */
const MIN_DISTINCT_TITLES = 2;
/**
 * How many of each kind get an exact rule check, largest first. A busy fortnight can hold hundreds
 * of websites, and measuring every one would block the page for the small ones at the bottom.
 */
const CANDIDATES_PER_KIND = 24;
/**
 * A title word found almost only next to a larger title word, such as a page name inside one
 * project's titles, would assign time the larger group already covers.
 */
const OVERLAP_SHARE = 0.9;
/**
 * "Title contains" also matches inside longer words. A label must name what the rule mostly
 * matches, so at least this share of a title group's time needs the word on its own.
 */
const MIN_WHOLE_WORD_SHARE = 0.5;
const PROBE_RULE_ID = "organize-probe";

// Words that show up in window titles without naming any work.
const STOPWORDS = new Set([
  "and", "the", "for", "with", "from", "into", "your", "you", "our", "are", "was", "this", "that", "not",
  "new", "tab", "tabs", "untitled", "window", "windows", "file", "files", "edit", "view", "home", "page",
  "inbox", "draft", "drafts", "settings", "preferences", "search", "results", "loading", "welcome", "start",
  "open", "recent", "main", "index", "document", "documents", "folder", "desktop", "downloads", "notes",
  "google", "chrome", "safari", "firefox", "edge", "browser", "mozilla", "private", "incognito",
  "synthetic", "http", "https", "www", "com", "org", "net", "html", "localhost",
  "src", "lib", "dist", "build", "test", "tests", "spec", "docs", "readme", "config", "json", "yaml", "yml",
  "tsx", "jsx", "css", "txt", "pdf", "png", "jpg", "svg", "csv", "log", "api", "app",
  "pull", "request", "requests", "issue", "issues", "commit", "commits", "branch", "merge", "review",
  "item", "items", "message", "messages", "channel", "thread", "threads", "unread", "notifications", "chat",
]);

interface Piece {
  readonly start: string;
  readonly end: string;
  readonly durationMs: number;
  readonly candidate: RuleEvaluationCandidate;
  readonly missingProject: boolean;
  readonly missingCategory: boolean;
}

function missingFields(span: EditedTimelineSpan) {
  if (span.kind !== "active" || span.privateBrowsing === true) return null;
  // A manual clear is an explicit choice, so a rule must never fill it.
  const missingProject = (span.projectId ?? null) === null && span.projectSource !== "manual";
  const missingCategory = (span.categoryId ?? null) === null && span.categorySource !== "manual";
  return missingProject || missingCategory ? { missingProject, missingCategory } : null;
}

function piecesOf(spans: readonly EditedTimelineSpan[]): Piece[] {
  const pieces: Piece[] = [];
  for (const span of spans) {
    const missing = missingFields(span);
    if (missing === null || span.kind !== "active") continue;
    const site = span.site;
    const piece = (start: string, end: string, durationMs: number, title: string, url: string | undefined): Piece => ({
      start,
      end,
      durationMs,
      candidate: { app: span.app, title, ...(site !== undefined ? { site } : {}), ...(url !== undefined ? { url } : {}) },
      ...missing,
    });
    if (span.sources.length === 0) {
      pieces.push(piece(span.start, span.end, span.durationMs, "", span.url));
      continue;
    }
    // Slices with different window titles merge into one span, and a rule sees each title separately.
    // An edit can trim the span without trimming its sources, so each source is clipped to the span.
    const spanStartMs = parseIsoInstantMs(span.start);
    const spanEndMs = parseIsoInstantMs(span.end);
    for (const source of span.sources) {
      const startMs = Math.max(spanStartMs, parseIsoInstantMs(source.start));
      const endMs = Math.min(spanEndMs, parseIsoInstantMs(source.end));
      if (endMs <= startMs) continue;
      pieces.push(piece(new Date(startMs).toISOString(), new Date(endMs).toISOString(), endMs - startMs, source.title, source.url ?? span.url));
    }
  }
  return pieces;
}

function coverageOf(spans: readonly EditedTimelineSpan[]): OrganizeCoverage {
  let activeMs = 0;
  let unassignedMs = 0;
  let ruleReadyMs = 0;
  for (const span of spans) {
    if (span.kind !== "active" && span.kind !== "manual-entry") continue;
    activeMs += span.durationMs;
    if ((span.projectId ?? null) === null || (span.categoryId ?? null) === null) unassignedMs += span.durationMs;
    if (missingFields(span) !== null) ruleReadyMs += span.durationMs;
  }
  return { activeMs, organizedMs: activeMs - unassignedMs, unassignedMs, ruleReadyMs };
}

function words(text: string): string[] {
  return text.match(/[\p{L}\p{N}][\p{L}\p{N}_-]*[\p{L}\p{N}]/gu) ?? [];
}

function isUsefulWord(word: string, exclude: ReadonlySet<string>) {
  const lower = word.toLowerCase();
  return lower.length >= 3 && !/^\d+$/.test(lower) && !STOPWORDS.has(lower) && !exclude.has(lower);
}

interface Candidate {
  readonly kind: OrganizeCondition["field"];
  readonly value: string;
  readonly label: string;
  readonly roughMs: number;
}

interface RuleValueTotal {
  /** The spelling with the most time. */
  readonly label: string;
  readonly ms: number;
  /** Time without a website, which tells a desktop app from a browser. */
  readonly withoutSiteMs: number;
}

/** Adds up time by the value a rule compares, which ignores case, so "Notebook" and "notebook" form one group. */
function totalsByRuleValue(pieces: readonly Piece[], field: "app" | "site"): RuleValueTotal[] {
  const byKey = new Map<string, { ms: number; withoutSiteMs: number; spellings: Map<string, number> }>();
  for (const piece of pieces) {
    const value = field === "app" ? piece.candidate.app : piece.candidate.site;
    const key = normalizeRuleCandidateValue(value, field, { caseSensitive: false, mode: "prefix" });
    if (value === undefined || key === null) continue;
    const entry = byKey.get(key) ?? { ms: 0, withoutSiteMs: 0, spellings: new Map<string, number>() };
    entry.ms += piece.durationMs;
    if (piece.candidate.site === undefined) entry.withoutSiteMs += piece.durationMs;
    entry.spellings.set(value, (entry.spellings.get(value) ?? 0) + piece.durationMs);
    byKey.set(key, entry);
  }
  return [...byKey.values()].map((entry) => ({
    label: [...entry.spellings].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? "",
    ms: entry.ms,
    withoutSiteMs: entry.withoutSiteMs,
  }));
}

function appCandidates(pieces: readonly Piece[]): Candidate[] {
  // A browser spends most of its time on websites, and those already form their own groups.
  return totalsByRuleValue(pieces, "app")
    .filter((total) => total.withoutSiteMs * 2 >= total.ms)
    .map((total) => ({ kind: "app", value: total.label, label: total.label, roughMs: total.ms }));
}

function siteCandidates(pieces: readonly Piece[]): Candidate[] {
  return totalsByRuleValue(pieces, "site")
    .map((total) => ({ kind: "site", value: total.label, label: total.label, roughMs: total.ms }));
}

function titleCandidates(pieces: readonly Piece[]): Candidate[] {
  const byWord = new Map<string, { ms: number; spellings: Map<string, number>; titles: Set<string> }>();
  const allTitles = new Set<string>();
  for (const piece of pieces) {
    const title = piece.candidate.title.toLowerCase();
    if (title.length > 0) allTitles.add(title);
    // The app and website already name their own groups, so their words would only repeat them.
    const exclude = new Set(words(`${piece.candidate.app} ${piece.candidate.site ?? ""}`).map((w) => w.toLowerCase()));
    const seen = new Set<string>();
    for (const word of words(piece.candidate.title)) {
      if (!isUsefulWord(word, exclude)) continue;
      const lower = word.toLowerCase();
      const entry = byWord.get(lower) ?? { ms: 0, spellings: new Map<string, number>(), titles: new Set<string>() };
      entry.spellings.set(word, (entry.spellings.get(word) ?? 0) + piece.durationMs);
      entry.titles.add(title);
      if (!seen.has(lower)) entry.ms += piece.durationMs;
      seen.add(lower);
      byWord.set(lower, entry);
    }
  }
  const generic = (count: number) =>
    allTitles.size >= GENERIC_MIN_TITLES && count >= allTitles.size * GENERIC_TITLE_SHARE;
  return [...byWord]
    .filter(([, entry]) => entry.titles.size >= MIN_DISTINCT_TITLES && !generic(entry.titles.size))
    .sort((a, b) => b[1].ms - a[1].ms || a[0].localeCompare(b[0]))
    .slice(0, CANDIDATES_PER_KIND)
    .map(([lower, entry]) => {
      const label = [...entry.spellings].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? lower;
      return { kind: "title", value: label, label, roughMs: entry.ms };
    });
}

function probeRule(condition: OrganizeCondition): AssignmentRuleDraftInput {
  return {
    id: PROBE_RULE_ID,
    name: "Organize probe",
    enabled: true,
    priority: 0,
    matchMode: "all",
    conditions: [condition],
    projectId: PROBE_RULE_ID,
    categoryId: null,
  };
}

function conditionFor(candidate: Candidate): OrganizeCondition {
  if (candidate.kind === "app") return { field: "app", operator: "equals", value: candidate.value };
  if (candidate.kind === "title") return { field: "title", operator: "contains", value: candidate.value };
  const domain: OrganizeCondition = { field: "site", operator: "domain-matches", value: candidate.value };
  // A site with a port or an IPv6 address isn't a bare hostname, so only an exact match can name it.
  return validateAssignmentRuleset([probeRule(domain)]).valid
    ? domain
    : { field: "site", operator: "equals", value: candidate.value };
}

interface Measured {
  readonly group: OrganizeGroup;
  readonly matched: ReadonlySet<Piece>;
}

/** Captures that look the same to a rule, evaluated once: a busy range repeats the same title many times. */
interface SameCapture {
  readonly candidate: RuleEvaluationCandidate;
  readonly pieces: readonly Piece[];
  readonly titleWords: ReadonlySet<string>;
}

function sameCaptures(pieces: readonly Piece[]): SameCapture[] {
  const byKey = new Map<string, Piece[]>();
  for (const piece of pieces) {
    const { app, title, site, url } = piece.candidate;
    const key = JSON.stringify([app, title, site ?? null, url ?? null]);
    const list = byKey.get(key);
    if (list === undefined) byKey.set(key, [piece]);
    else list.push(piece);
  }
  return [...byKey.values()].map((list) => {
    const candidate = (list[0] as Piece).candidate;
    return { candidate, pieces: list, titleWords: new Set(words(candidate.title).map((word) => word.toLowerCase())) };
  });
}

/** Measures a group with the rule engine itself, so its total matches what the dry run will show. */
function measure(candidate: Candidate, captures: readonly SameCapture[]): Measured | null {
  const condition = conditionFor(candidate);
  const ruleset = compileAssignmentRuleset([probeRule(condition)]);
  const lower = candidate.value.toLowerCase();
  const matched: Piece[] = [];
  let durationMs = 0;
  let wholeWordMs = 0;
  let missingProjectMs = 0;
  let missingCategoryMs = 0;
  for (const capture of captures) {
    if (evaluateCompiledRuleset(ruleset, capture.candidate).projectRuleId !== PROBE_RULE_ID) continue;
    const wholeWord = capture.titleWords.has(lower);
    for (const piece of capture.pieces) {
      matched.push(piece);
      durationMs += piece.durationMs;
      if (wholeWord) wholeWordMs += piece.durationMs;
      if (piece.missingProject) missingProjectMs += piece.durationMs;
      if (piece.missingCategory) missingCategoryMs += piece.durationMs;
    }
  }
  if (matched.length === 0) return null;
  if (condition.field === "title" && wholeWordMs < durationMs * MIN_WHOLE_WORD_SHARE) return null;
  const samples = [...matched]
    .sort((a, b) => b.durationMs - a.durationMs || a.start.localeCompare(b.start))
    .slice(0, MAX_SAMPLES)
    .map((piece) => ({
      start: piece.start,
      end: piece.end,
      durationMs: piece.durationMs,
      app: piece.candidate.app,
      ...(piece.candidate.site !== undefined ? { site: piece.candidate.site } : {}),
      title: piece.candidate.title,
    }));
  return {
    group: {
      key: `${condition.field}:${condition.value.toLowerCase()}`,
      kind: condition.field,
      label: candidate.label,
      condition,
      durationMs,
      captureCount: matched.length,
      missingProjectMs,
      missingCategoryMs,
      samples,
    },
    matched: new Set(matched),
  };
}

function sharedMs(a: Measured, b: Measured) {
  let ms = 0;
  for (const piece of a.matched) if (b.matched.has(piece)) ms += piece.durationMs;
  return ms;
}

/**
 * Drops a title word whose captures sit inside a larger title word's captures. An app or website
 * group stays even when a title word matches the same time: an app rule usually sets a category
 * and a title word usually names a project, so each can be the better rule.
 */
function withoutRepeatedTitleWords(ranked: readonly Measured[], maxGroups: number): Measured[] {
  const kept: Measured[] = [];
  for (const candidate of ranked) {
    if (kept.length >= maxGroups) break;
    const repeats = candidate.group.kind === "title" && kept.some((larger) =>
      larger.group.kind === "title" && sharedMs(candidate, larger) >= candidate.group.durationMs * OVERLAP_SHARE);
    if (!repeats) kept.push(candidate);
  }
  return kept;
}

/**
 * Shows how much time is organized and ranks the unassigned time a rule could still assign by
 * website, app and repeated title word. A capture can appear in an app group and a title group,
 * but never twice in one group. Titles stay in memory; nothing here leaves the device.
 */
export function organizeUnassignedTime(
  spans: readonly EditedTimelineSpan[],
  options: OrganizeOptions = {},
): OrganizeResult {
  const pieces = piecesOf(spans);
  const coverage = coverageOf(spans);
  const maxGroups = options.maxGroups ?? DEFAULT_MAX_GROUPS;
  const minGroupMs = options.minGroupMs ?? DEFAULT_MIN_GROUP_MS;
  const largest = (list: Candidate[]) =>
    list.sort((a, b) => b.roughMs - a.roughMs || a.value.localeCompare(b.value)).slice(0, CANDIDATES_PER_KIND);
  const candidates = [
    ...largest(siteCandidates(pieces)),
    ...largest(appCandidates(pieces)),
    ...titleCandidates(pieces),
  ].filter((candidate) => candidate.roughMs >= minGroupMs);
  const captures = sameCaptures(pieces);
  const measured = new Map<string, Measured>();
  for (const candidate of candidates) {
    const result = measure(candidate, captures);
    if (result === null || result.group.durationMs < minGroupMs || measured.has(result.group.key)) continue;
    measured.set(result.group.key, result);
  }
  const ranked = [...measured.values()].sort(
    (a, b) => b.group.durationMs - a.group.durationMs || a.group.key.localeCompare(b.group.key),
  );
  const selected = withoutRepeatedTitleWords(ranked, maxGroups);
  if (options.onGroup) {
    for (const { group, matched } of selected) {
      options.onGroup(group.key, [...matched].map(({ start, end, missingProject, missingCategory }) =>
        ({ start, end, missingProject, missingCategory })));
    }
  }
  return { coverage, groups: selected.map((entry) => entry.group) };
}
