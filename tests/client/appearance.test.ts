import { describe, expect, it } from "vitest";
import { appearanceSchema, readableAccent } from "../../src/client/appearance/appearance.ts";

function luminance(hex: string) {
  const linear = (offset: number) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

describe("local appearance", () => {
  it("keeps custom actions readable even for extreme accent choices", () => {
    for (const choice of ["#ffffff", "#000000", "#00ff00", "#ff00ff", "#123456", "#778899"]) {
      const light = luminance(readableAccent(choice, false));
      const dark = luminance(readableAccent(choice, true));
      expect((luminance("#fffdf9") + 0.05) / (light + 0.05)).toBeGreaterThanOrEqual(4.5);
      expect((dark + 0.05) / (luminance("#26221f") + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("rejects invalid stored CSS values before applying them", () => {
    expect(appearanceSchema.safeParse({
      accent: "var(--unrelated)", mode: "dark", density: "compact", surface: "neutral",
    }).success).toBe(false);
  });
});
