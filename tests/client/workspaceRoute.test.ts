import { expect, it } from "vitest";
import { parseWorkspaceRoute, workspaceUrl } from "../../src/client/day-review/workspaceRoute.ts";

const parse = (path: string) => parseWorkspaceRoute(new URL(path, "http://localhost"));
it.each([
  ["/", "/day"],
  ["/?view=organize", "/organize/autopilot"],
  ["/organize", "/organize/autopilot"],
  ["/demo/organize/autopilot?basis=observed&project=atlas", "/demo/organize/autopilot?basis=observed&project=atlas"],
  ["/demo?view=week&date=2026-03-09&device=mac.local", "/demo/week/2026-03-09?device=mac.local"],
  ["/?mode=demo&view=reports&reportPreset=day", "/demo/reports/day"],
  ["/demo/week/not-a-date?mode=live&view=reports", "/demo/week"],
  [
    "/reports/custom/2026-03-02/2026-03-08?basis=observed",
    "/reports/custom/2026-03-02/2026-03-08?basis=observed",
  ],
  ["/day/2026-02-30?device=%2F&category=__unassigned__", "/day?device=%2F&category=__unassigned__"],
  // Extended horizon canonical paths & legacy query normalization (#64)
  ["/month/2026-03?basis=observed&project=proj-atlas", "/month/2026-03?basis=observed&project=proj-atlas"],
  ["/demo/month/2026-03-14?category=cat-development", "/demo/month/2026-03?category=cat-development"],
  ["/demo?view=month&date=2026-03-09", "/demo/month/2026-03"],
  ["/quarter/2026-Q1?device=workstation-alpha", "/quarter/2026-Q1?device=workstation-alpha"],
  ["/demo/quarter/2026-05-12", "/demo/quarter/2026-Q2"],
  ["/?view=quarter&quarter=2026-Q4&basis=observed", "/quarter/2026-Q4?basis=observed"],
  ["/year/2026?project=__unassigned__", "/year/2026?project=__unassigned__"],
  ["/demo/year/2024-02-29", "/demo/year/2024"],
  ["/demo/custom/2026-01-01/2026-03-31?basis=observed", "/demo/custom/2026-01-01/2026-03-31?basis=observed"],
  ["/?mode=demo&view=custom&start=2026-02-01&end=2026-03-15", "/demo/custom/2026-02-01/2026-03-15"],
  ["/month/2026-13", "/month"],
  ["/quarter/2026-Q9", "/quarter"],
  ["/year/26", "/year"],
  // Settings canonical paths & legacy normalization (#115)
  ["/settings", "/settings"],
  ["/demo/settings", "/demo/settings"],
  ["/?view=settings&device=workstation-alpha&basis=observed&project=proj-atlas", "/settings?device=workstation-alpha&basis=observed&project=proj-atlas"],
  ["/demo?view=settings&category=cat-development", "/demo/settings?category=cat-development"],
  ["/settings/2026-03-09", "/settings"],
])("normalizes %s and reloads without drift", (source, target) => {
  expect(workspaceUrl(parse(source))).toBe(target);
  expect(workspaceUrl(parse(target))).toBe(target);
});

it("keeps the selected day as the legacy default custom range", () => {
  const old = parse("/demo?view=reports&date=2026-03-12&reportPreset=custom");
  expect(workspaceUrl(old)).toBe("/demo/reports/custom/2026-03-12/2026-03-12");
});

it("round-trips valid device names and filters across all horizons without path drift", () => {
  for (const device of ["studio@lab", "Studio Mac", "Long".repeat(64), "Studio & Laptop", "机房 A"]) {
    for (const base of ["/week", "/month/2026-03", "/quarter/2026-Q1", "/year/2026", "/custom/2026-03-01/2026-03-31"]) {
      const route = { ...parse(base), device, projectFilter: "proj-atlas", categoryFilter: "cat-development" };
      expect(parse(workspaceUrl(route))).toEqual(route);
    }
  }
  expect(parse(`/week?device=${"a".repeat(257)}`).device).toBeNull();
});
