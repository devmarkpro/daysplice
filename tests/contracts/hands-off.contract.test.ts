import sample from "../../fixtures/contracts/autopilot-run.v1.json" with { type: "json" };
import { expect, it } from "vitest";
import prefs from "../../fixtures/contracts/hands-off.v1.json" with { type: "json" };
import { autopilotRunSchema, autopilotPreferences } from "../../src/contracts/autopilot.ts";

it("binds creation to assignment permission and prevents scheduled suggestions", () => {
  expect(autopilotPreferences.parse(prefs)).toEqual(prefs);
  expect(autopilotPreferences.safeParse({ ...prefs, suggestOnly: true }).success).toBe(false);
  expect(autopilotPreferences.safeParse({ ...prefs, actions: { ...prefs.actions, assignments: false } }).success).toBe(false);
});

it("keeps receipt metadata bounded and free from raw patterns", () => {
  expect(autopilotRunSchema.parse(sample)).toMatchObject({ createdProjects: 1, flags: ["unused-rule", "rule-conflict"] });
  expect(autopilotRunSchema.safeParse({ ...sample, reviewedPatterns: ["Studio"] }).success).toBe(false);
});
