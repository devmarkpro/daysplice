import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_ICON_SETTINGS_V1, type IconSettingsV1 } from "../../contracts/index.ts";

export interface IconsContextValue {
  readonly mode: "live" | "demo";
  readonly settings: IconSettingsV1;
  readonly cacheVersion: number;
  readonly loaded: boolean;
}

const DEFAULT_ICONS_CONTEXT: IconsContextValue = {
  mode: "demo",
  settings: { ...DEFAULT_ICON_SETTINGS_V1 },
  cacheVersion: 0,
  loaded: true,
};

const IconsContext = createContext<IconsContextValue>(DEFAULT_ICONS_CONTEXT);

export function IconsProvider({
  value,
  children,
}: {
  readonly value: IconsContextValue;
  readonly children: ReactNode;
}) {
  return <IconsContext.Provider value={value}>{children}</IconsContext.Provider>;
}

export function useIconsContext(): IconsContextValue {
  return useContext(IconsContext);
}
