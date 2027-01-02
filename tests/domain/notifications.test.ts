import { expect, it } from "vitest";
import fixture from "../../fixtures/contracts/autopilot-run.v1.json" with { type: "json" };
import { autopilotRunSchema } from "../../src/contracts/autopilot.ts";
import { defaultNotifications, nextNotification, runEvents, selectedRun, startDelivery } from "../../src/domain/notifications.ts";

const run = autopilotRunSchema.parse(fixture);
const every = { ...defaultNotifications, mode: "every" as const };
const zone = "Europe/Amsterdam";
const now = Date.parse("2026-03-10T11:00:00Z");
const cursor = startDelivery(0);

it("notifies only for requested outcomes and omits previews and empty results", () => {
  expect(selectedRun(defaultNotifications, run)).toBe(false);
  expect(selectedRun({ ...every, mode: "selected", selected: ["projects"] }, run)).toBe(true);
  expect(selectedRun({ ...every, mode: "selected", selected: ["categories"] }, run)).toBe(false);
  expect(selectedRun({ ...every, mode: "exceptions" }, { ...run, status: "quarantined" })).toBe(true);
  expect(runEvents({ ...run, createdProjects: 0, labels: 0 })).toEqual([]);
  for (const status of ["preview", "running", "queued", "cancelled", "undone", "unchanged"] as const) {
    expect(selectedRun(every, { ...run, status })).toBe(false);
  }
  expect(nextNotification(every, startDelivery(now), [run], now, zone)).toBeNull();
});

it("holds quiet results, never repeats a receipt and uses the reporting timezone through DST", () => {
  expect(nextNotification(every, cursor, [run], Date.parse("2026-03-28T22:00:00Z"), zone)).toBeNull();
  expect(nextNotification(every, cursor, [run], Date.parse("2026-03-29T05:59:00Z"), zone)).toBeNull();
  const result = nextNotification(every, cursor, [run], Date.parse("2026-03-29T06:00:00Z"), zone);
  expect(result?.runId).toBe(run.id);
  expect(nextNotification(every, result?.cursor ?? cursor, [run], now, zone)).toBeNull();
  const digest = { ...every, mode: "digest" as const, digestTime: "02:00", quietStart: "00:00", quietEnd: "00:00" };
  const second = { ...run, id: crypto.randomUUID() };
  const first = nextNotification(digest, cursor, [run, second], Date.parse("2026-10-25T00:15:00Z"), zone);
  expect(first?.count).toBe(2);
  expect(nextNotification(digest, first?.cursor ?? cursor, [{ ...run, id: crypto.randomUUID() }], Date.parse("2026-10-25T01:15:00Z"), zone)).toBeNull();
});

it("delivers yesterday's late digest once after overnight quiet hours, without including today's work early", () => {
  const policy = { ...every, mode: "digest" as const, digestTime: "23:00" };
  const later = { ...run, id: crypto.randomUUID(), startedAt: "2026-03-11T06:00:00Z" };
  const morning = Date.parse("2026-03-11T07:00:00Z");
  expect(nextNotification(policy, cursor, [run], Date.parse("2026-03-10T22:00:00Z"), zone)).toBeNull();
  const due = nextNotification(policy, cursor, [later, run], morning, zone);
  expect(due?.runId).toBe(run.id);
  expect(due?.count).toBe(1);
  expect(nextNotification(policy, due?.cursor ?? cursor, [later, run], morning, zone)).toBeNull();
});

it("includes partially successful runs in exceptions and bounds a replayed history", () => {
  const policy = { ...every, mode: "exceptions" as const };
  expect(selectedRun(policy, { ...run, rejected: 1 })).toBe(true);
  expect(selectedRun(policy, { ...run, reason: "budget" })).toBe(true);
  expect(selectedRun(policy, { ...run, status: "unchanged", flags: ["high-share"] })).toBe(true);
  const runs = Array.from({ length: 101 }, () => ({ ...run, id: crypto.randomUUID() }));
  let next = cursor;
  const seen = new Set<string>();
  for (let i = 0; i < 102; i++) {
    const notice = nextNotification(every, next, runs, now, zone);
    if (!notice) break;
    expect(seen.has(notice.runId)).toBe(false);
    seen.add(notice.runId);
    next = notice.cursor;
  }
  expect(seen.size).toBe(30);
});
