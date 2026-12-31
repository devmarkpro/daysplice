import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import {
  AppearanceContext, appearanceSchema, readableAccent, readAppearance, storageKey, type Appearance,
} from "./appearance.ts";

function subscribe(listener: () => void) {
  const media = window.matchMedia?.("(prefers-color-scheme: dark)");
  media?.addEventListener("change", listener);
  return () => media?.removeEventListener("change", listener);
}

function prefersDark() {
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

export function AppearanceProvider({ children }: { readonly children: ReactNode }) {
  const [preference, setPreference] = useState(readAppearance);
  const systemDark = useSyncExternalStore(subscribe, prefersDark, () => false);
  const dark = preference.mode === "system" ? systemDark : preference.mode === "dark";
  const mode = dark ? "dark" : "light";
  const accent = readableAccent(preference.accent, dark);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset["appearance"] = mode;
    root.dataset["density"] = preference.density;
    root.dataset["surface"] = preference.surface;
    root.style.setProperty("--ds-accent-apricot", accent);
    return () => {
      delete root.dataset["appearance"];
      delete root.dataset["density"];
      delete root.dataset["surface"];
      root.style.removeProperty("--ds-accent-apricot");
    };
  }, [mode, accent, preference.density, preference.surface]);

  function update(next: Appearance) {
    if (!appearanceSchema.safeParse(next).success) return;
    setPreference(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
    } catch {
      // Private browsing can disallow storage. Keep the in-memory choice usable.
    }
  }

  return (
    <AppearanceContext.Provider value={{ preference, dark, update, palette: mode + accent + preference.surface }}>
      {children}
    </AppearanceContext.Provider>
  );
}
