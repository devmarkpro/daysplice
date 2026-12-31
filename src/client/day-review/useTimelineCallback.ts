import { useCallback, useLayoutEffect, useRef } from "react";

// Memoized rows need stable event handlers that still see the latest committed workspace.
export function useTimelineCallback<Args extends unknown[]>(listener: ((...args: Args) => void) | undefined) {
  const current = useRef(listener);
  useLayoutEffect(() => {
    current.current = listener;
  }, [listener]);
  return useCallback((...args: Args) => current.current?.(...args), []);
}
