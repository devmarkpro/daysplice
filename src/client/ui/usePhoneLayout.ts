import { useSyncExternalStore } from "react";

const phoneQuery = "(max-width: 760px)";

function subscribe(notify: () => void) {
  const media = window.matchMedia?.(phoneQuery);
  media?.addEventListener("change", notify);
  return () => media?.removeEventListener("change", notify);
}

export function usePhoneLayout() {
  return useSyncExternalStore(subscribe, () => window.matchMedia?.(phoneQuery).matches ?? false);
}
