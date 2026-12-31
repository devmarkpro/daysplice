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
  ["/day/2026-02-30?device=%2F&category=__unassigned__", "/day?category=__unassigned__"],
])("normalizes %s and reloads without drift", (source, target) => {
  expect(workspaceUrl(parse(source))).toBe(target);
  expect(workspaceUrl(parse(target))).toBe(target);
});
