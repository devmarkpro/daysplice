import { describe, expect, it } from "vitest";
import {
  findSharedOrganizationColors,
  ORGANIZATION_COLORS,
  suggestOrganizationColor,
  type OrganizationColor,
} from "../../src/domain/index.ts";

it("suggests a stable palette color for normalized names, including non-ASCII names", () => {
  expect(suggestOrganizationColor("  CAFE\u0301  ")).toBe(suggestOrganizationColor("café"));
  const colors = Array.from({ length: 100 }, (_, i) => suggestOrganizationColor(`設計 ${i}`));
  expect(new Set(colors)).toEqual(new Set(ORGANIZATION_COLORS));
});

describe("distinct color suggestions (#136)", () => {
  it("keeps the hashed color when nothing uses it and skips colors in use", () => {
    const hashed = suggestOrganizationColor("Planning");
    expect(suggestOrganizationColor("Planning", [])).toBe(hashed);

    const others = ORGANIZATION_COLORS.filter((color) => color !== hashed).slice(0, 3);
    expect(suggestOrganizationColor("Planning", others)).toBe(hashed);

    const withHashedTaken = suggestOrganizationColor("Planning", [hashed]);
    expect(withHashedTaken).not.toBe(hashed);
    const hashedIndex = ORGANIZATION_COLORS.indexOf(hashed);
    expect(withHashedTaken).toBe(ORGANIZATION_COLORS[(hashedIndex + 1) % ORGANIZATION_COLORS.length]);
  });

  it("picks the least used color once every color is taken, and stays stable for the same catalog", () => {
    const allButViolet = ORGANIZATION_COLORS.filter((color) => color !== "violet");
    const full = [...ORGANIZATION_COLORS, ...allButViolet];
    expect(suggestOrganizationColor("Anything", full)).toBe("violet");
    expect(suggestOrganizationColor("Anything", full)).toBe(suggestOrganizationColor(" anything ", full));
  });
});

describe("shared colors in the catalog (#136)", () => {
  const item = (id: string, name: string, color: OrganizationColor, archivedAt: string | null = null) => ({
    id,
    name,
    color,
    archivedAt,
  });

  it("marks active items that share a color and offers an unused replacement", () => {
    const shared = findSharedOrganizationColors([
      item("meeting", "Meeting", "rose"),
      item("planning", "Planning", "rose"),
      item("study", "Study", "gold"),
      item("old", "Old", "gold", "2026-03-01T00:00:00.000Z"),
    ]);
    expect([...shared.keys()]).toEqual(["meeting", "planning"]);
    expect(shared.get("meeting")?.sharedWith).toEqual(["Planning"]);
    expect(shared.get("planning")?.sharedWith).toEqual(["Meeting"]);
    const replacement = shared.get("planning")?.replacement;
    expect(replacement).not.toBeNull();
    expect(["rose", "gold"]).not.toContain(replacement);
  });

  it("offers no replacement when every color is in use", () => {
    const items = [...ORGANIZATION_COLORS, "rose" as const].map((color, index) => item(String(index), `Item ${String(index)}`, color));
    const shared = findSharedOrganizationColors(items);
    expect(shared.size).toBe(2);
    for (const entry of shared.values()) {
      expect(entry.replacement).toBeNull();
    }
  });
});
