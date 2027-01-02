import type { LearnedMatch } from "../contracts/corrections.ts";
import type { EditedTimelineSpan } from "./editedTimeline.ts";
import type { SpanFieldOverride } from "./organization.ts";
import { addCalendarDays, formatLocalDateInTimeZone } from "./timeZone.ts";
import { COMPLETED_WORK_DELAY_MS } from "./autopilot.ts";

type Field = LearnedMatch["field"];
type Active = Extract<EditedTimelineSpan, { kind: "active" }>;
export interface DirectChoice { id: string; field: Field }
const fields = ["project", "category"] as const;
export function sameSignal(a: LearnedMatch, b: LearnedMatch) {
  return a.app === b.app && a.site === b.site && a.field === b.field;
}

// A manual change to one field can carry an AI assignment through on the other field.
export function directChoices(override: SpanFieldOverride | null, project: boolean, category: boolean) {
  if (!override) return [];
  return fields.filter((field) => field === "project" ? project : category).map((field) => ({ id: override.id, field }));
}

function usable(span: EditedTimelineSpan, now: number): span is Active {
  return span.kind === "active" && !span.privateBrowsing && !span.workBlockId && !!span.app && span.app.length <= 160 &&
    (!span.site || span.site.length <= 255) && Date.parse(span.end) <= now - COMPLETED_WORK_DELAY_MS;
}

export function learnCorrections(spans: readonly EditedTimelineSpan[], overrides: readonly SpanFieldOverride[],
  direct: readonly DirectChoice[], zone: string, now: number, allowed: ReadonlySet<string>) {
  const seen = new Map<string, { match: LearnedMatch; days: Set<string> }>();
  const blocked = new Set<string>();
  const startsOn = addCalendarDays(formatLocalDateInTimeZone(now, zone), 1);
  const byId = new Map(overrides.map((item) => [item.id, item]));
  for (const { id, field } of direct) {
    const edit = byId.get(id);
    if (!edit || !edit[`${field}Overridden`]) continue;
    const targetId = edit[`${field}Id`];
    const covered = spans.filter((span) => span.start < edit.end && span.end > edit.start && usable(span, now));
    const first = covered[0];
    if (!first || first.kind !== "active" || covered.some((s) => s.kind !== "active" || s.app !== first.app || s.site !== first.site)) continue;
    const site = first.site ?? null;
    const key = JSON.stringify([first.app, site, field]);
    const prior = seen.get(key);
    if (!targetId || !allowed.has(targetId) || (prior && prior.match.targetId !== targetId)) {
      blocked.add(key);
      continue;
    }
    const item = prior ?? { match: { app: first.app, site, field, targetId, startsOn, evidenceDays: 2 }, days: new Set<string>() };
    item.days.add(formatLocalDateInTimeZone(Date.parse(edit.start), zone));
    seen.set(key, item);
  }
  return [...seen].flatMap(([key, item]) => !blocked.has(key) && item.days.size >= 2 ? [{ ...item.match, evidenceDays: item.days.size }] : []).slice(0, 20);
}

export function learnedTargets(spans: readonly EditedTimelineSpan[], matches: readonly LearnedMatch[],
  overrides: readonly SpanFieldOverride[], allowed: ReadonlySet<string>, zone: string, now: number) {
  const targets: { start: string; end: string; field: Field; value: string }[] = [];
  for (const span of spans) {
    if (!usable(span, now) || overrides.some((o) => o.start < span.end && span.start < o.end)) continue;
    const matching = matches.filter((m) => span.app === m.app && (span.site ?? null) === m.site && allowed.has(m.targetId));
    if (!matching.length) continue;
    const date = formatLocalDateInTimeZone(Date.parse(span.start), zone);
    for (const field of fields) {
      if (span[`${field}Id`] || span[`${field}Source`] === "manual") continue;
      const candidates = matching.filter((m) => m.field === field && date >= m.startsOn);
      const target = candidates[0];
      if (target && candidates.length === 1) targets.push({ start: span.start, end: span.end, field, value: target.targetId });
    }
  }
  return targets;
}
