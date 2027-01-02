import type { CorrectionRequest, CorrectionResult } from "../contracts/corrections.ts";
import { learnCorrections, sameSignal, type DirectChoice } from "../domain/corrections.ts";
import { standardPreferences } from "../domain/autopilot.ts";
import { addCalendarDays, getLocalDayRange, formatLocalDateInTimeZone } from "../domain/timeZone.ts";
import { getLocalWeekDates } from "../domain/weeklyTimeline.ts";
import type { SpanFieldOverride } from "../domain/organization.ts";
import type { PacketProjection } from "./aiTimeline.ts";
import { newRun, planAutomaticChanges } from "./autopilot.ts";
import { AiPolicyConflict } from "./aiPolicy.ts";
import { digestJson } from "./watcherContext.ts";

export function correctionQuery(input: CorrectionRequest, zone: string, now: number) {
  const today = formatLocalDateInTimeZone(now, zone);
  return { deviceId: input.deviceId, feature: "classify-rules" as const, basis: "edited" as const,
    start: getLocalDayRange(addCalendarDays(today, -6), zone).start, end: getLocalDayRange(today, zone).end,
    expectedRevision: input.expectedRevision };
}

export async function previewCorrections(input: CorrectionRequest, source: PacketProjection, revision: number,
  direct: readonly DirectChoice[], fieldOverrides: readonly SpanFieldOverride[], now: Date) {
  const { selection, deviceId, confirm } = input;
  const { packet, providerId, model } = source.preview;
  const zone = packet.reportingTimeZone;
  if (source.incomplete?.length) throw new AiPolicyConflict("packet-changed");
  const allowed = new Set(source.choices.values());
  const suggestions = learnCorrections(source.spans, fieldOverrides, direct, zone, now.getTime(), allowed);
  const result: CorrectionResult = { suggestions, hash: null, applied: false, count: 0, durationMs: 0 };
  if (!selection) return { result, plan: null };
  const catalog = selection.field === "project" ? source.projects : source.categories;
  if (!providerId || !suggestions.some((s) => sameSignal(s, selection) && s.startsOn === selection.startsOn) ||
      !allowed.has(selection.targetId) || !catalog.some((c) => c.id === selection.targetId && !c.archivedAt)) {
    throw new AiPolicyConflict("packet-changed");
  }
  const today = formatLocalDateInTimeZone(now.getTime(), zone);
  const prefs = standardPreferences(deviceId, providerId);
  prefs.learned = [{ ...selection, startsOn: getLocalWeekDates(today)[0] }];
  const run = newRun(prefs, "manual", today, source.preview.packetHash, now.toISOString());
  const plan = await planAutomaticChanges(source, prefs, { assignments: [], titles: [], rules: [] }, run, [],
    { workBlocks: [], fieldOverrides }, new Map(), new Map(), now.toISOString());
  const targets = plan.changes.overrides.map(({ start, end, projectId, categoryId }) => ({ start, end, projectId, categoryId }));
  result.hash = await digestJson([deviceId, selection, today, input.expectedRevision, providerId, model, revision, targets]);
  result.count = targets.length;
  result.durationMs = targets.reduce((sum, item) => sum + Date.parse(item.end) - Date.parse(item.start), 0);
  if (confirm && (confirm !== result.hash || !targets.length)) throw new AiPolicyConflict("packet-changed");
  result.applied = !!confirm;
  return { result, plan: confirm ? plan : null };
}
