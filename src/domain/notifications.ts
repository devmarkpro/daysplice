import type { AutopilotRun } from "../contracts/autopilot.ts";
import type { NotificationCursor, NotificationEvent, NotificationPolicy } from "../contracts/notifications.ts";
import { addCalendarDays, getZonedDateTimeParts } from "./timeZone.ts";

export const defaultNotifications: NotificationPolicy = {
  mode: "off", selected: ["exceptions"], quietStart: "22:00", quietEnd: "08:00", digestTime: "09:00",
};
export function runEvents(run: AutopilotRun) {
  const events: NotificationEvent[] = [];
  if (run.status === "failed" || run.status === "quarantined" ||
      (run.status === "applied" && (run.rejected > 0 || run.reason !== null)) ||
      (run.status === "unchanged" && (run.flags?.includes("high-share") || run.reason === "needs-review"))) events.push("exceptions");
  if (run.status !== "applied") return events;
  if (run.createdProjects) events.push("projects");
  if (run.createdCategories) events.push("categories");
  if (run.labels) events.push("titles");
  if (run.assignments) events.push("assignments");
  if (run.rules) events.push("rules");
  if (run.artifacts.length) events.push("reports");
  return events;
}
export function selectedRun(policy: NotificationPolicy, run: AutopilotRun) {
  const events = runEvents(run);
  if (!events.length || policy.mode === "off") return false;
  if (policy.mode === "exceptions") return events.includes("exceptions");
  if (policy.mode === "selected") return events.some((event) => policy.selected.includes(event));
  return true;
}
export function startDelivery(now: number): NotificationCursor {
  return { since: now, seen: [], digestDate: null };
}
export function nextNotification(policy: NotificationPolicy, cursor: NotificationCursor, runs: readonly AutopilotRun[], now: number, zone: string) {
  const { hour, minute, isoDate } = getZonedDateTimeParts(now, zone);
  const clock = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const { quietStart, quietEnd } = policy;
  const quiet = quietStart <= quietEnd ? clock >= quietStart && clock < quietEnd : clock >= quietStart || clock < quietEnd;
  const digest = policy.mode === "digest";
  // A digest due during quiet hours belongs to the scheduled date, even after midnight.
  const scheduled = clock >= policy.digestTime ? isoDate : addCalendarDays(isoDate, -1);
  if (quiet || policy.mode === "off" || (digest && cursor.digestDate && cursor.digestDate >= scheduled)) return null;
  const [hourDue, minuteDue] = policy.digestTime.split(":").map(Number);
  // The status endpoint exposes the newest 30 runs. Keep that bound below cursor capacity.
  const waiting = runs.slice(0, 30).filter((r) => {
    const started = Date.parse(r.startedAt);
    if (started < cursor.since || cursor.seen.includes(r.id) || !selectedRun(policy, r)) return false;
    if (!digest) return true;
    const local = getZonedDateTimeParts(started, zone);
    return local.isoDate < scheduled || (local.isoDate === scheduled && local.hour * 60 + local.minute <= (hourDue ?? 0) * 60 + (minuteDue ?? 0));
  });
  const target = waiting[0];
  if (!target) return null;
  const ids = digest ? waiting.map((r) => r.id) : [target.id];
  return { runId: target.id, digest, count: ids.length, cursor: { ...cursor, seen: [...new Set([...ids, ...cursor.seen])].slice(0, 100),
    digestDate: digest ? scheduled : cursor.digestDate } };
}
