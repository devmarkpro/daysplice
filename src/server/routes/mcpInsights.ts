import type { FastifyReply } from "fastify";
import { CONTRACT_VERSION, MCP_MAX_RANGE_MS, timelineHttpQueryV1Schema, type McpPrivacyNoticeV1, type TimelineQueryV1 } from "../../contracts/index.ts";
import { insightInputs, insightResponses, type Insight, type InsightInput } from "../../contracts/mcpInsights.ts";
import { collapseSubSecondFlickers, computeFocusAnalysis, getLocalCustomRange, getLocalDayRange, isWatcherSeam,
  previousPeriod, reviewSessions, type ReviewMember } from "../../domain/index.ts";
import { narrativeMarkdown, narrativeLines } from "../../domain/aiNarrative.ts";
import { renderAiText } from "../../domain/aiGrounding.ts";
import { readWatcherHints } from "./watcherHints.ts";
import { projectTimelinePacket } from "../../shared/aiTimeline.ts";
import type { VerifiedMcpPrincipal } from "../auth/index.ts";
import type { AiPolicyRouteOptions } from "./aiPolicy.ts";
import { rebuildNarrative } from "./aiNarrative.ts";
import { readRollupForQuery } from "./reports.ts";
import { readEditedTimelineForQuery, readReportSummaryForQuery, sendInvalidRequest } from "./routeHelpers.ts";

const filter = (input: { projectId?: string | undefined; categoryId?: string | undefined }) => ({
  projectId: input.projectId ?? null, categoryId: input.categoryId ?? null,
});
function sourceText(members: readonly ReviewMember[], key: "title" | "url", allowed: boolean) {
  if (!allowed) return [];
  const result = new Set<string>();
  for (const { span } of members) {
    if (span.kind !== "active" || span.privateBrowsing) continue;
    for (const source of span.sources) {
      const text = source[key];
      if (text) result.add(text.slice(0, key === "title" ? 256 : 512));
      if (result.size === 4) return [...result];
    }
  }
  return [...result];
}

async function readFocus(input: InsightInput<"focus">, reply: FastifyReply, options: AiPolicyRouteOptions) {
  const { deviceId, basis = "edited", date, start, end } = input;
  const parsed = timelineHttpQueryV1Schema.safeParse(date ? { deviceId, date } : { deviceId, start, end });
  if (!parsed.success) return sendInvalidRequest(reply, "Choose a day or a bounded focus range.");
  const read = async (query: TimelineQueryV1) => {
    const result = await readReportSummaryForQuery(query, { basis, filter: filter(input) }, reply,
      { ...options, maxRangeMs: Math.min(MCP_MAX_RANGE_MS, options.maxRangeMs) });
    if (!result.ok) return null;
    const { report, deviceState, evidence } = result;
    const focus = computeFocusAnalysis({ ...report, rangeStart: report.range.start, rangeEnd: report.range.end,
      categories: deviceState.categories, projects: deviceState.projects, incompleteRanges: evidence.incompleteRanges, binMinutes: 30 });
    return { report, focus, revision: deviceState.revision, truncated: evidence.truncated };
  };
  const current = await read(parsed.data);
  if (!current) return reply;
  const { report, focus, revision, truncated } = current;
  const drivers = new Map<string, { from: string; to: string; count: number }>();
  for (const { fromContextLabel: from, toContextLabel: to } of focus.transitions) {
    const key = JSON.stringify([from, to]);
    drivers.set(key, { from, to, count: (drivers.get(key)?.count ?? 0) + 1 });
  }
  const hours = new Map<number, number>();
  for (const cell of focus.populatedCells) {
    const hour = Math.floor(cell.slotIndex / 2);
    if (cell.activeMs) hours.set(hour, (hours.get(hour) ?? 0) + cell.activeMs);
  }
  let comparison = null;
  const first = report.byDay[0]?.localDate;
  if (input.compare && first) {
    const { range } = previousPeriod(first, report.byDay.length, deviceId, options.reportingTimeZone);
    if (!range.ok) return sendInvalidRequest(reply, range.message);
    const previous = await read(range.query);
    if (!previous) return reply;
    if (previous.revision !== revision) return sendInvalidRequest(reply, "Edits changed during comparison. Retry the report.");
    const recorded = (period: typeof report) => period.totals.totalActiveMs > 0 || period.totals.idleMs > 0;
    if (recorded(report) && recorded(previous.report)) comparison = { start: previous.report.range.start, end: previous.report.range.end,
      focusDelta: focus.overallFocusScore === null || previous.focus.overallFocusScore === null ? null : focus.overallFocusScore - previous.focus.overallFocusScore,
      contextChangesDelta: focus.totalContextChanges - previous.focus.totalContextChanges,
      distractionsDelta: focus.totalDistractions - previous.focus.totalDistractions, unknownMs: previous.focus.totalUnknownMs };
  }
  return { deviceId, basis, revision, truncated, reportingTimeZone: options.reportingTimeZone, start: report.range.start, end: report.range.end,
    overallFocusScore: focus.overallFocusScore, totalContextChanges: focus.totalContextChanges, totalDistractions: focus.totalDistractions,
    unknownMs: focus.totalUnknownMs, comparison, daily: focus.daily.map(({ localDate, observationState, activeMs, idleMs, unknownMs,
      focusScore, contextChanges, distractions, longestRunMs }) => ({ localDate, observationState, activeMs, idleMs, unknownMs,
      focusScore, contextChanges, distractions, longestRunMs })),
    topDrivers: [...drivers.values()].sort((a, b) => b.count - a.count).slice(0, 10),
    peakHours: [...hours].map(([hour, activeMs]) => ({ hour, activeMs })).sort((a, b) => b.activeMs - a.activeMs).slice(0, 5) };
}

async function readArtifacts(input: InsightInput<"artifacts">, principal: VerifiedMcpPrincipal, reply: FastifyReply, options: AiPolicyRouteOptions) {
  const repo = options.getRepositoryForRead();
  const { deviceId, date, basis = "edited" } = input;
  const empty = { artifacts: [], withheld: false };
  if (!repo) return empty;
  const policy = repo.getAiPolicy();
  const reportingTimeZone = options.reportingTimeZone;
  if (date) {
    const day = getLocalDayRange(date, reportingTimeZone);
    const artifact = repo.getBrief({ deviceId, rangeStart: new Date(day.startMs).toISOString(), rangeEnd: new Date(day.endMs).toISOString() });
    if (!artifact) return empty;
    // Generated prose can repeat any disclosed field. Withhold the entire Brief if the
    // token lacks a matching grant. A missing historical receipt is not evidence of an empty packet.
    const fields = artifact.disclosedFields ?? repo.listAiRuns().runs.find((r) => r.id === artifact.runId)?.disclosedFields;
    if (fields?.includes("watcherContext")) return { ...empty, withheld: true };
    const sensitive = [["privateNotes", "read:notes"], ["windowTitles", "read:titles"],
      ["minimizedUrlPaths", "read:urls"], ["rulePatterns", "read:rule-patterns"]] as const;
    if (sensitive.some(([field, grant]) => (!fields || fields.includes(field)) && !principal.scopeSet.has(grant))) {
      return { ...empty, withheld: true };
    }
    const read = await readEditedTimelineForQuery({ deviceId, kind: "local-day", localDate: date }, reply, options);
    if (!read.ok) return reply;
    const source = await projectTimelinePacket({ ...read.deviceState, edited: read.edited, reportingTimeZone, rules: repo.listRules().rules,
      hiddenStrings: [...options.aiHiddenStrings, deviceId, read.evidence.device.hostname], query: { feature: "daily-brief", date, deviceId, expectedRevision: policy.policyRevision },
      policy, providerId: null, model: null, now: options.now().getTime() });
    const { brief, facts } = artifact;
    const lines = [...brief.highlights, ...brief.distractions, ...brief.nextFocus];
    const used = new Set(lines.flatMap((line) => line.citations));
    return { withheld: false, artifacts: [{ kind: "daily-brief", createdAt: artifact.createdAt, stale: source.evidenceFingerprint !== artifact.evidenceFingerprint,
      text: lines.map((line) => `${renderAiText(line.text, facts)} [${line.citations.join(", ")}]`).join("\n"),
      citations: artifact.citations.filter((c) => used.has(c.handle)).map((c) => ({ ...c, date, target: "session" })) }] };
  }
  if (!input.startDate || !input.endDate) return sendInvalidRequest(reply, "Choose up to 366 days.");
  const period = { startDate: input.startDate, endDate: input.endDate, ...filter(input) };
  const range = getLocalCustomRange(period.startDate, period.endDate, reportingTimeZone);
  const artifact = repo.getNarrative({ deviceId, basis, rangeStart: range.start, rangeEnd: range.end });
  if (!artifact) return empty;
  const source = await rebuildNarrative({ deviceId, basis, period }, policy.policyRevision, reply, options);
  if (!source) return reply;
  return { withheld: false, artifacts: [{ kind: "range-review", createdAt: artifact.createdAt,
    stale: artifact.fingerprint !== source.evidenceFingerprint, text: narrativeMarkdown(artifact),
    citations: narrativeLines(artifact).flatMap((section) => section.rows.map(({ target: { handle, target, date, categoryId } }) =>
      ({ handle, target, date, categoryId }))) }] };
}

export async function readInsight(kind: Insight, raw: Record<string, unknown>, principal: VerifiedMcpPrincipal,
  privacyNotice: McpPrivacyNoticeV1, reply: FastifyReply, options: AiPolicyRouteOptions) {
  const envelope = { contractVersion: CONTRACT_VERSION, privacyNotice };
  const invalid = () => sendInvalidRequest(reply, "Invalid MCP query. Check the device, date range, filters and limits.");
  const query = { ...raw };
  for (const key of ["offset", "limit"]) {
    const value = query[key];
    if (typeof value === "string" && /^(?:0|[1-9]\d{0,6})$/.test(value)) query[key] = Number(value);
  }
  if (query["compare"] === "true" || query["compare"] === "false") query["compare"] = query["compare"] === "true";
  const { allowTitles, allowUrls, allowNotes } = principal.redactionPolicy;
  if (kind === "watchers") {
    const parsed = insightInputs.watchers.safeParse(query);
    if (!parsed.success) return invalid();
    const result = await readWatcherHints(parsed.data, principal, reply, options);
    return result ? insightResponses.watchers.parse({ ...envelope, ...result }) : reply;
  }
  if (kind === "rollup") {
    const result = await readRollupForQuery(query, reply, options);
    if (!("byDay" in result)) return result;
    const { device, reportingTimeZone, revision, range, basis, totals, coverage, byDay, byCategory, byProject } = result;
    return insightResponses.rollup.parse({ ...envelope, deviceId: device.deviceId, reportingTimeZone, revision, range, basis, totals, coverage,
      truncated: result.truncated || byCategory.length > 40 || byProject.length > 40,
      byCategory: byCategory.slice(0, 40), byProject: byProject.slice(0, 40),
      byDay: byDay.map(({ localDate, coverageState, incomplete, webIncomplete, totalActiveMs, filteredActiveMs, observedActiveMs,
        manualEntryMs, idleMs, hiddenMs, unknownMs }) => ({ localDate, coverageState, incomplete, webIncomplete, totalActiveMs,
        filteredActiveMs, observedActiveMs, manualEntryMs, idleMs, hiddenMs, unknownMs })) });
  }
  if (kind === "focus") {
    const parsed = insightInputs.focus.safeParse(query);
    if (!parsed.success) return invalid();
    const result = await readFocus(parsed.data, reply, options);
    return reply.sent || !result ? reply : insightResponses.focus.parse({ ...envelope, ...result });
  }
  if (kind === "artifacts") {
    const parsed = insightInputs.artifacts.safeParse(query);
    if (!parsed.success) return invalid();
    const result = await readArtifacts(parsed.data, principal, reply, options);
    return reply.sent || !result ? reply : insightResponses.artifacts.parse({ ...envelope, ...result });
  }
  if (kind === "runs") {
    const parsed = insightInputs.runs.safeParse(query);
    if (!parsed.success) return invalid();
    const { deviceId, limit = 20, offset = 0 } = parsed.data;
    const recent = (options.getRepositoryForRead()?.autopilotRuns() ?? []).filter((r) => !deviceId || deviceId === r.deviceId);
    const runs = recent.slice(offset, offset + limit).map(({ id, date, trigger, status, startedAt, reason, calls, bytes, labels, assignments,
      rules, rejected, revision, rollbackRevision }) => ({ id, date, trigger, status, startedAt, reason, calls, bytes, labels, assignments,
      rules, rejected, revision, rollbackRevision }));
    return insightResponses.runs.parse({ ...envelope, totalCount: recent.length, offset, runs });
  }
  const parsed = insightInputs.sessions.safeParse(query);
  if (!parsed.success) return invalid();
  const { deviceId, date, basis = "edited", limit = 40, offset = 0 } = parsed.data;
  const read = await readEditedTimelineForQuery({ deviceId, kind: "local-day", localDate: date }, reply, options);
  if (!read.ok) return read.reply;
  const { observed, edited, deviceState, evidence } = read;
  const chapters = reviewSessions(basis === "edited" ? edited.spans : observed.spans, date, filter(parsed.data), {
    workBlocks: basis === "edited" ? deviceState.workBlocks : [], observedSpans: observed.spans,
    rangeStartMs: Date.parse(observed.rangeStart), rangeEndMs: Date.parse(observed.rangeEnd) });
  const sessions = chapters.slice(offset, offset + limit).map(({ block, members, continuesBefore, continuesAfter, totals, captures, driftStatus }) => ({
    start: members[0]?.span.start ?? block?.start, end: members.at(-1)?.span.end ?? block?.end,
    blockId: block?.id ?? null, label: block?.label ?? null, note: allowNotes ? block?.note ?? null : null,
    drift: driftStatus, continuesBefore, continuesAfter, activeMs: totals.active, idleMs: totals.idle, unknownMs: totals.unknown,
    hiddenMs: totals.hidden, matchingMs: totals.matching, captures,
    collapsedFlickers: collapseSubSecondFlickers(members.filter((m) => !isWatcherSeam(m.span)))
      .reduce((n, row) => n + (row.kind === "flicker-group" ? row.members.length : 0), 0),
    titles: sourceText(members, "title", allowTitles), urls: sourceText(members, "url", allowUrls),
  }));
  return insightResponses.sessions.parse({ ...envelope, deviceId, basis, date, reportingTimeZone: options.reportingTimeZone,
    revision: deviceState.revision, truncated: evidence.truncated || offset + sessions.length < chapters.length, totalCount: chapters.length, offset, sessions });
}
