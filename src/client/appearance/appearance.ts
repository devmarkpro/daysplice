import { createContext, useContext } from "react";
import { z } from "zod";

export const appearanceSchema = z.object({
  mode: z.enum(["system", "light", "dark"]),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i),
  surface: z.enum(["cool", "neutral", "warm"]).default("cool"),
  density: z.enum(["comfortable", "compact"]),
});
export type Appearance = z.infer<typeof appearanceSchema>;
export const defaultAppearance: Appearance = {
  mode: "system",
  accent: "#008575",
  surface: "cool",
  density: "comfortable",
};
export const storageKey = "daysplice.appearance.v1";

export function readAppearance(): Appearance {
  try {
    return appearanceSchema.parse(JSON.parse(localStorage.getItem(storageKey) ?? "null"));
  } catch {
    return defaultAppearance;
  }
}

// Keep the chosen hue, but constrain its luminance on the lightest or darkest
// category fills too. Always derive from the original, not a previous adjustment.
export function readableAccent(hex: string, dark: boolean): string {
  const channels = [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16));
  for (let step = 0; step <= 100; step++) {
    const rgb = channels.map((value) => Math.round(value + ((dark ? 255 : 0) - value) * step / 100));
    const brightness = rgb.reduce((sum, value, index) => {
      const channel = value / 255;
      const linear = channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
      return sum + linear * ([0.2126, 0.7152, 0.0722][index] ?? 0);
    }, 0);
    if (dark ? brightness >= 0.5 : brightness <= 0.105) {
      return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return dark ? "#ffffff" : "#000000";
}

export const AppearanceContext = createContext({
  preference: defaultAppearance,
  update: (_next: Appearance): void => { throw new Error("Missing AppearanceProvider"); },
  palette: "",
});

export function useChartPalette() {
  return useContext(AppearanceContext).palette;
}
