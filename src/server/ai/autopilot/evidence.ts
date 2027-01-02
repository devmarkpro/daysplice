import { CONTRACT_VERSION, parseRollupSummaryResponseV1, type AiPacketV1 } from "../../../contracts/index.ts";
import type { AutopilotPreferences, OrganizeOutput } from "../../../contracts/autopilot.ts";
import { addCalendarDays, assembleLongRangeRollup, computeActivityReport, computeFocusAnalysis, EMPTY_ORGANIZATION_FILTER,
  extractDailyRollupFactsFromChunk, getLocalCustomRange, getLocalWeekDates, previewAssignmentRuleset,
  reconstructEditedTimeline, reconstructObservedTimeline, type AssignmentRule } from "../../../domain/index.ts";
import { approvedPolicy, supportedRule } from "../../../domain/autopilot.ts";
import { projectTimelinePacket, type PacketProjection } from "../../../shared/aiTimeline.ts";
import { projectNarrative } from "../../../shared/narrative.ts";
import type { AiPolicyRouteOptions } from "../../routes/aiPolicy.ts";
import type { TimelineStorageRepository } from "../../storage/index.ts";

export type EvidenceOptions = Pick<AiPolicyRouteOptions, "now" | "activityWatchAdapter" | "aiService" | "reportingTimeZone" | "aiHiddenStrings">;
export function autoEvidence(options: EvidenceOptions, repo: TimelineStorageRepository,
  prefs: AutopilotPreferences, signal: AbortSignal) {
  const { reportingTimeZone } = options;
  const { deviceId, providerId } = prefs;
  if (providerId === "demo") throw new RangeError("Choose a live provider.");
  const model = options.aiService.getAiConfig().settings.providers[providerId].model;
  const policy = approvedPolicy(repo.getAiPolicy(), prefs);
  async function capture(first: string, last = first) {
    const bounds = getLocalCustomRange(first, last, reportingTimeZone);
    const start = new Date(bounds.startMs).toISOString();
    const end = new Date(bounds.endMs).toISOString();
    const result = await options.activityWatchAdapter.readDeviceEvidence({ deviceId, start, end }, signal);
    if (!result.found) throw new RangeError("Selected device unavailable.");
    const e = result.evidence;
    const state = repo.listDeviceState(deviceId, { start, end });
    const rules = repo.listRules().rules;
    const query = { kind: "half-open-range" as const, deviceId, start, end, reportingTimeZone };
    const input = { query, windowEvents: e.windowEvents, idleEvents: e.idleEvents, webEvents: e.webEvents ?? [],
      uncertainIdleRanges: e.incompleteRanges.filter((r) => r.watcher === "afk") };
    const observed = reconstructObservedTimeline({ ...input, rules });
    const edited = reconstructEditedTimeline({ ...state, deviceId, observed });
    const report = computeActivityReport({ ...state, basis: "edited", observed, edited, rangeStart: start, rangeEnd: end,
      rangeDurationMs: edited.rangeDurationMs, reportingTimeZone, filter: EMPTY_ORGANIZATION_FILTER });
    const incomplete = [...e.incompleteRanges, ...(e.webIncompleteRanges ?? [])];
    const hiddenStrings = [...options.aiHiddenStrings, deviceId, e.device.hostname];
    const project = (date: string, feature: "autopilot" | "daily-brief", original = false, historical = false) => projectTimelinePacket({
      readWatchers: historical ? undefined : options.activityWatchAdapter.readWatcherEvidence, signal,
      ...state, edited, rules, reportingTimeZone, incomplete, hiddenStrings, providerId, model, now: options.now().getTime(),
      query: { deviceId, date, feature, expectedRevision: policy.policyRevision }, policy: original ? repo.getAiPolicy() : policy,
    });
    const names = () => projectTimelinePacket({ ...state, edited, rules, reportingTimeZone, incomplete, hiddenStrings,
      providerId, model, now: options.now().getTime(), policy,
      query: { deviceId, start, end, feature: "name-catalog", basis: "edited", expectedRevision: policy.policyRevision } });
    return { edited, observed, state, e, input, rules, bounds, report, project, names, incomplete };
  }
  async function weekly(date: string) {
    const days = getLocalWeekDates(date);
    let focus: ReturnType<typeof computeFocusAnalysis> | null = null;
    const period = { startDate: days[0], endDate: days[6], categoryId: null, projectId: null };
    return projectNarrative({ deviceId, basis: "edited", period }, policy, { id: providerId, model, now: options.now().getTime(), hidden: [...options.aiHiddenStrings] },
      async ({ startDate, endDate }) => {
        const { e, state, observed, edited, bounds, report } = await capture(startDate, endDate);
        const dailyFacts = extractDailyRollupFactsFromChunk({ dates: bounds.dates, reportingTimeZone, watcherState: e.state,
          observed, edited, incompleteRanges: e.incompleteRanges, webIncompleteRanges: e.webIncompleteRanges ?? [] });
        const details = assembleLongRangeRollup({ ...state, reportingTimeZone, basis: "edited", bounds, dailyFacts,
          deviceWindowWatcher: e.device.watchers.window, filter: EMPTY_ORGANIZATION_FILTER });
        if (startDate === period.startDate && !e.truncated && details.totals.filteredActiveMs === report.totals.filteredActiveMs) focus = computeFocusAnalysis({ ...report, projects: state.projects, categories: state.categories,
          rangeStart: report.range.start, rangeEnd: report.range.end, binMinutes: 30 });
        return parseRollupSummaryResponseV1({ ...details, contractVersion: CONTRACT_VERSION, revision: state.revision,
          device: e.device, projects: state.projects, categories: state.categories, query: { horizon: "custom", startDate, endDate } });
      }, () => Promise.resolve(focus));
  }
  async function audit(source: PacketProjection, date: string, output: OrganizeOutput) {
    const historicalShare = new Map<string, number>();
    const supported = new Map<number, AssignmentRule>();
    if (!output.assignments.length && !output.rules.length) return { supported, historicalShare };
    const seen: AiPacketV1[] = [];
    const metrics = output.rules.map(() => ({ explicitMs: 0, correctMs: 0, conflicts: 0, matches: 0, affectedMs: 0, totalMs: 0 }));
    const now = options.now().toISOString();
    const priority = Math.max(-1, ...source.rules.map((r) => r.priority));
    const candidates = output.rules.map((proposal, index): AssignmentRule | null => {
      const value = source.choices.get(proposal.choice);
      if (!value || !source.preview.packet.catalog?.some((c) => c.id === proposal.choice)) return null;
      const project = proposal.choice.startsWith("p");
      return { id: `rule-${crypto.randomUUID()}`, name: `Automatic ${proposal.field} rule`, enabled: true, priority: priority + index + 1,
        matchMode: "all", conditions: [{ field: proposal.field, operator: proposal.operator, value: proposal.pattern }],
        projectId: project ? value : null, categoryId: project ? null : value, createdAt: now, updatedAt: now };
    });
    const explicit = new Map<string, number>();
    const totals = { p: 0, c: 0 };
    const horizon = output.rules.length ? 30 : 7;
    for (let i = 0; i < horizon; i++) {
      const day = addCalendarDays(date, -i);
      const { state, input, edited, project, e } = await capture(day);
      if (e.truncated) continue;
      if (output.rules.length) seen.push((await project(day, "autopilot", false, true)).preview.packet);
      for (const s of edited.spans) {
        if (s.kind !== "active" || s.privateBrowsing) continue;
        for (const [field, id, origin] of [["p", s.projectId, s.projectSource], ["c", s.categoryId, s.categorySource]] as const) {
          if (origin === "manual" && id) {
            totals[field] += s.durationMs;
            explicit.set(id, (explicit.get(id) ?? 0) + s.durationMs);
          }
        }
      }
      for (const [index, rule] of candidates.entries()) {
        const m = metrics[index];
        if (!rule || !m) continue;
        const result = previewAssignmentRuleset({ ...input, ...state, currentRules: source.rules,
          candidateRules: [...source.rules, rule], maxExamples: 50 });
        if (!result.validation.valid) { candidates[index] = null; continue; }
        // Count the candidate alone, including matches masked by explicit assignments.
        // The UI's limited preview examples aren't a representative precision sample.
        const observed = reconstructObservedTimeline({ ...input, rules: [...source.rules, rule] });
        m.totalMs += edited.totals.activeMs;
        const field = rule.projectId ? "project" : "category";
        let cursor = 0;
        for (const match of observed.spans) {
          if (match.kind !== "active" || match[`${field}RuleId`] !== rule.id) continue;
          while (cursor < edited.spans.length && (edited.spans[cursor]?.end ?? "") <= match.start) cursor++;
          for (let j = cursor; j < edited.spans.length; j++) {
            const span = edited.spans[j];
            if (!span || span.start >= match.end) break;
            if (span.kind !== "active") continue;
            const ms = Math.min(Date.parse(span.end), Date.parse(match.end)) - Math.max(Date.parse(span.start), Date.parse(match.start));
            m.matches++;
            if (span[`${field}Source`] !== "manual") { m.affectedMs += ms; continue; }
            m.explicitMs += ms;
            if (span[`${field}Id`] === rule[`${field}Id`]) m.correctMs += ms;
            else m.conflicts++;
          }
        }
      }
    }
    for (const [handle, id] of source.choices) historicalShare.set(handle, (explicit.get(id) ?? 0) / Math.max(1, handle.startsWith("p") ? totals.p : totals.c));
    for (const [i, rule] of candidates.entries()) {
      const proposal = output.rules[i];
      const metric = metrics[i];
      if (rule && proposal && metric && supportedRule(proposal, seen, metric)) supported.set(i, rule);
    }
    return { supported, historicalShare };
  }
  return { capture, weekly, audit };
}
