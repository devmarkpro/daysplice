import { expect, it } from "vitest";
import { parseWorkspaceRoute, workspaceUrl } from "../../src/client/day-review/workspaceRoute.ts";

const parse = (path: string) => parseWorkspaceRoute(new URL(path, "http://localhost"));
it.each([
  ["/", "/day"],
  ["/demo?view=week&date=2026-03-09&device=mac.local", "/demo/week/2026-03-09?device=mac.local"],
  ["/?mode=demo&view=reports&reportPreset=day", "/demo/reports/day"],
  ["/demo/week/not-a-date?mode=live&view=reports", "/demo/week"],
  [
    "/reports/custom/2026-03-02/2026-03-08?basis=observed",
    "/reports/custom/2026-03-02/2026-03-08?basis=observed",
  ],
  ["/day/2026-02-30?device=%2F&category=__unassigned__", "/day?device=%2F&category=__unassigned__"],
])("normalizes %s and reloads without drift", (source, target) => {
  expect(workspaceUrl(parse(source))).toBe(target);
  expect(workspaceUrl(parse(target))).toBe(target);
});

it("keeps the selected day as the legacy default custom range", () => {
  const old = parse("/demo?view=reports&date=2026-03-12&reportPreset=custom");
  expect(workspaceUrl(old)).toBe("/demo/reports/custom/2026-03-12/2026-03-12");
});

it("round-trips valid device names without interpreting them as paths or extra filters", () => {
  for (const device of ["studio@lab", "Studio Mac", "Long".repeat(64), "Studio & Laptop", "机房 A"]) {
    const route = { ...parse("/week"), device };
    expect(parse(workspaceUrl(route))).toEqual(route);
  }
  expect(parse(`/week?device=${"a".repeat(257)}`).device).toBeNull();
});
