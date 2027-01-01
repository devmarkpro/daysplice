import { expect, it } from "vitest";
import { ORGANIZATION_COLORS, suggestOrganizationColor } from "../../src/domain/index.ts";

it("suggests a stable palette color for normalized names, including non-ASCII names", () => {
  expect(suggestOrganizationColor("  CAFE\u0301  ")).toBe(suggestOrganizationColor("café"));
  const colors = Array.from({ length: 100 }, (_, i) => suggestOrganizationColor(`設計 ${i}`));
  expect(new Set(colors)).toEqual(new Set(ORGANIZATION_COLORS));
});
