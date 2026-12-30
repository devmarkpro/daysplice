import { expect, test } from "vitest";
import fixture from "../../fixtures/synthetic/dense-week.v1.json";
import { device, week, zone } from "../../src/client/design/examples.ts";

test("the display slices reference the selected synthetic device and only count active time", () => {
  expect(fixture.reportingTimeZone).toBe(zone);
  expect(fixture.devices.find(d => d.displayName === device)?.deviceId).toBe("workstation-alpha");
  const events = [
    ...fixture.windowEventsByBucket["aw-watcher-window_workstation-alpha"],
    ...fixture.afkEventsByBucket["aw-watcher-afk_workstation-alpha"],
  ];
  for (const day of week) {
    for (const block of day.blocks) {
      expect(block.minutes).toBeGreaterThan(0);
      expect(block.sources.length).toBeGreaterThan(0);
      const instant = (time: string) => Date.parse(`2026-03-${String(day.date).padStart(2, "0")}T${time}:00-04:00`);
      const overlaps = (event: typeof events[number]) =>
        Date.parse(event.timestamp) < instant(block.end) &&
        Date.parse(event.timestamp) + event.durationSeconds * 1000 > instant(block.start);
      for (const id of block.sources) {
        expect(events.some(event => event.id === id && overlaps(event)), String(id)).toBe(true);
      }
      const covering = events.filter(overlaps);
      const statuses = covering.flatMap(e => "status" in e.data ? [e.data.status] : []);
      const hasWindow = covering.some(e => "app" in e.data);
      if (block.kind === "idle") expect(statuses).toContain("afk");
      else if (block.kind === "unknown") expect(hasWindow && statuses.includes("not-afk")).toBe(false);
      else {
        expect(hasWindow).toBe(true);
        expect(statuses, block.label).toEqual(["not-afk"]);
      }
    }
  }
  expect(week.map(day => day.observed)).toEqual([380, 355, 300, 195, 185, 45, 0]);
  expect(week.flatMap(day => day.blocks).filter(b => b.sources.includes(2013))
    .map(b => [b.start, b.end, b.minutes])).toEqual([["23:55", "24:00", 5], ["00:00", "00:10", 10]]);
});
