import type { AutopilotPreferences, AutopilotRun, AutopilotSettings, OrganizeOutput } from "../contracts/autopilot.ts";
import type { AiDisclosurePolicyV1, AiPacketV1 } from "../contracts/aiPolicy.ts";
import { DEFAULT_AI_PASSWORD_MANAGER_EXCLUSIONS_V1 } from "../contracts/aiPolicy.ts";
import { groundedText } from "./aiGrounding.ts";
import { compileAssignmentRuleset, evaluateCompiledRuleset } from "./assignmentRules.ts";
import { addCalendarDays, formatLocalDateInTimeZone, listLocalDateTimeInstants } from "./timeZone.ts";

export const COMPLETED_WORK_DELAY_MS = 20 * 60_000;

export function defaultAutopilot(): AutopilotSettings {
  return { revision: 0, policyRevision: 1, state: "off", preferences: null, firstRun: true, consentHash: null, updatedAt: "1970-01-01T00:00:00.000Z" };
}
export function standardPreferences(deviceId: string, providerId: AutopilotPreferences["providerId"], full = false): AutopilotPreferences {
  return { deviceId, providerId, actions: { titles: true, assignments: true, rules: full, brief: full, weekly: full },
    watcherContext: true, fullContext: full, privateNotes: false, onOpen: full, nightly: full, at: "03:00", periodicMinutes: 0,
    callsPerDay: 8, bytesPerDay: 524288 };
}
export function createsCatalog(prefs: AutopilotPreferences) {
  return prefs.actions.assignments && !!(prefs.createProjects || prefs.createCategories);
}

export function approvedPolicy(policy: AiDisclosurePolicyV1, prefs: AutopilotPreferences): AiDisclosurePolicyV1 {
  const fields = { ...policy.fields, ...policy.featureOverrides.autopilot, windowTitles: prefs.fullContext,
    minimizedUrlPaths: prefs.fullContext, privateNotes: prefs.privateNotes, rulePatterns: false, workBlockLabels: false };
  // Scheduled briefs run under standing Autopilot consent, not the interactive Brief's overrides.
  const watcherChoices = policy.watcherChoices?.filter((rule) => rule.feature === undefined || rule.feature === "autopilot")
    .flatMap((rule) => rule.feature ? [rule, { ...rule, feature: "daily-brief" as const }] : [rule]);
  const naming = { ...policy.fields, ...policy.featureOverrides["name-catalog"] };
  naming.windowTitles = naming.windowTitles && fields.windowTitles;
  naming.projects = naming.projects && fields.projects;
  naming.categories = naming.categories && fields.categories;
  naming.siteDomains = naming.siteDomains && fields.siteDomains;
  naming.appNames = naming.appNames && fields.appNames;
  return { ...policy, watcherChoices, watcherContext: prefs.watcherContext === true && policy.watcherContext !== false, featureOverrides: { "name-catalog": naming, autopilot: fields, "daily-brief": fields, "range-review": fields },
    exclusions: [...policy.exclusions, ...DEFAULT_AI_PASSWORD_MANAGER_EXCLUSIONS_V1], privateBrowsingMode: "omit" };
}
export function nextNightly(now: number, zone: string, at: string) {
  const today = formatLocalDateInTimeZone(now, zone);
  const [hour, minute] = at.split(":").map(Number);
  for (const day of [today, addCalendarDays(today, 1), addCalendarDays(today, 2)]) {
    // Use the first occurrence on fall-back days and advance across a spring gap.
    for (let m = (hour ?? 0) * 60 + (minute ?? 0); m < 1440; m++) {
      const time = `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      const instant = listLocalDateTimeInstants(day, time, zone)[0];
      if (!instant) continue;
      if (Date.parse(instant) > now) return Date.parse(instant);
      break;
    }
  }
  throw new RangeError("Invalid schedule.");
}

export function budgetBlock(prefs: AutopilotPreferences, history: readonly AutopilotRun[], now: number, zone: string,
  date: string, trigger: AutopilotRun["trigger"], bytes: number) {
  const today = formatLocalDateInTimeZone(now, zone);
  const recent = history.filter((r) => formatLocalDateInTimeZone(Date.parse(r.startedAt), zone) === today);
  const manual = (t: AutopilotRun["trigger"]) => t === "manual" || t === "cli";
  if (recent.reduce((n, r) => n + r.calls, 0) >= prefs.callsPerDay ||
      recent.reduce((n, r) => n + r.bytes, bytes) > prefs.bytesPerDay) return "budget";
  if (manual(trigger)) return recent.filter((r) => manual(r.trigger) && r.calls).length >= 20 ? "budget" : null;
  const attempts = history.filter((r) => !manual(r.trigger) && r.deviceId === prefs.deviceId && r.date === date && r.calls);
  if (attempts.length >= 2) return "budget";
  const [last, before] = history.filter((r) => r.calls > 0);
  if (last?.status === "failed" && now - Date.parse(last.startedAt) < (before?.status === "failed" ? 60 : 15) * 60_000) return "backoff";
  return null;
}

export function mustPause(history: readonly AutopilotRun[]) {
  const attempts = history.filter((r) => r.calls > 0);
  return attempts[0]?.status === "quarantined" || (attempts.length >= 3 && attempts.slice(0, 3).every((r) => r.status === "failed")) ||
    (attempts.length >= 2 && attempts.slice(0, 2).every((r) => r.reason === "rate-limited"));
}

export function supportedRule(rule: OrganizeOutput["rules"][number], evidence: readonly AiPacketV1[],
  metrics: { explicitMs: number; correctMs: number; conflicts: number; matches: number; affectedMs: number; totalMs: number }) {
  if ((rule.field === "title" || rule.field === "url") && rule.pattern.length < 4) return false;
  if (!metrics.totalMs || !metrics.matches || metrics.conflicts / metrics.matches > 0.1 || metrics.affectedMs / metrics.totalMs > 0.35 ||
    (metrics.explicitMs >= 3600000 && metrics.correctMs / metrics.explicitMs < 0.8)) return false;
  const days = new Set<string>();
  const matcher = compileAssignmentRuleset([{ id: "candidate", name: "Candidate", enabled: true, priority: 0,
    projectId: rule.choice, categoryId: null, matchMode: "all", conditions: [{ field: rule.field, operator: rule.operator, value: rule.pattern }] }]);
  let matches = 0;
  for (const packet of evidence) for (const session of packet.sessions) {
    const values = rule.field === "title" ? session.sanitizedTitles : rule.field === "url" ? session.minimizedUrls :
      session.tools.filter((t) => t.kind === rule.field).map((t) => t.name);
    if (!values?.some((v) => v.includes(rule.pattern) && evaluateCompiledRuleset(matcher, { app: "", title: "", [rule.field]: v }).projectRuleId === "candidate")) continue;
    matches++;
    if (packet.range.localDates[0]) days.add(packet.range.localDates[0]);
  }
  return days.size >= 2 && matches >= 3;
}

export function filterActions(output: OrganizeOutput, packet: AiPacketV1, prefs: AutopilotPreferences,
  historicalShare: ReadonlyMap<string, number>, supported: ReadonlySet<number>) {
  const sessions = new Map(packet.sessions.map((s) => [s.handle, s]));
  const catalog = new Set(packet.catalog?.map((c) => c.id));
  const seen = new Set<string>();
  const titles = output.titles.filter(({ handle, title }) => {
    const s = sessions.get(handle);
    if (!prefs.actions.titles || !s || s.canTitle === false || s.kind === "manual-entry" || seen.has(handle) ||
      !groundedText(title, [...s.tools.map((t) => t.name), ...(s.sanitizedTitles ?? [])], new Set())) return false;
    seen.add(handle);
    return true;
  });
  const counts = new Map<string, number>();
  const assignments = output.assignments.filter(({ handle, choice }) => {
    const field = choice.startsWith("p") ? "project" : "category";
    const key = `${handle}:${field}`;
    if (!prefs.actions.assignments || !catalog.has(choice) || !sessions.get(handle)?.unassigned?.includes(field) || seen.has(key)) return false;
    seen.add(key);
    counts.set(choice, (counts.get(choice) ?? 0) + 1);
    return true;
  });
  const rules = output.rules.filter((rule, i) => prefs.actions.rules && catalog.has(rule.choice) && supported.has(i));
  const requested = output.titles.length + output.assignments.length + output.rules.length;
  const rejected = requested - titles.length - assignments.length - rules.length;
  // Plausible rules lacking historical support need a human review, not a provider failure.
  const deferred = output.rules.filter((rule, i) => prefs.actions.rules && catalog.has(rule.choice) && !supported.has(i)).length;
  const quarantine = (requested > deferred && (rejected - deferred) / (requested - deferred) > 0.3) || [...counts].some(([choice, count]) =>
    count / assignments.length > 0.6 && (historicalShare.get(choice) ?? 0) < 0.1);
  return { titles, assignments, rules, rejected, quarantine };
}
