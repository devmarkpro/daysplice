import { createContext, useContext } from "react";
import { z } from "zod";
import { relativeLuminance } from "../styles/contrast.ts";
import { readCssToken } from "../styles/readCssToken.ts";

export const appearanceSchema = z.object({
  mode: z.enum(["system", "light", "dark"]),
  accent: z.string().regex(/^#[0-9a-f]{6}$/i),
  surface: z.enum(["cool", "neutral", "warm"]).default("cool"),
  colorBy: z.enum(["tool", "category"]).default("tool"),
  density: z.enum(["comfortable", "compact"]),
});
export type Appearance = z.infer<typeof appearanceSchema>;
export const defaultAppearance: Appearance = {
  mode: "system",
  accent: "#ff501c",
  surface: "cool",
  density: "comfortable",
  colorBy: "tool",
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
  const channels = [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16));
  for (let step = 0; step <= 100; step++) {
    const rgb = channels.map((value) => Math.round(value + ((dark ? 255 : 0) - value) * step / 100));
    const brightness = relativeLuminance(rgb);
    if (dark ? brightness >= 0.5 : brightness <= 0.105) {
      return `#${rgb.map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return dark ? "#ffffff" : "#000000";
}

export const AppearanceContext = createContext({
  preference: defaultAppearance,
  dark: false,
  update: (_next: Appearance): void => { throw new Error("Missing AppearanceProvider"); },
  palette: "",
});

export function useChartPalette() {
  return useContext(AppearanceContext).palette;
}

// Resolve preset values from CSS tokens so stored preferences persist literal colors.
export function readAccentPresets(): Readonly<Record<string, string>> {
  return {
    Glow: defaultAppearance.accent,
    Lagoon: readCssToken("--ds-preset-lagoon") || "#008575",
    Cobalt: readCssToken("--ds-preset-cobalt") || "#3467df",
    Iris: readCssToken("--ds-preset-iris") || "#8653df",
    Berry: readCssToken("--ds-preset-berry") || "#d14474",
    Clay: readCssToken("--ds-preset-clay") || "#dd6633",
    Moss: readCssToken("--ds-preset-moss") || "#648f32",
  };
}
