import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import type { SavedTimelineEntryV1, SourceAnchorV1 } from "../../contracts/index.ts";
import {
  computeTimelineGesturePreview,
  DEFAULT_GESTURE_SNAP_MS,
  FINE_GESTURE_SNAP_MS,
  pointerDeltaPxToRawMs,
  type TimelineGestureKind,
  type TimelineGesturePreview,
} from "../../domain/index.ts";

export type TimelineGestureTarget =
  | {
      readonly targetKind: "saved-entry";
      readonly spanKey: string;
      readonly entry: SavedTimelineEntryV1;
      readonly label: string;
      readonly originalStart: string;
      readonly originalEnd: string;
      readonly isExpanded: boolean;
    }
  | {
      readonly targetKind: "captured-active";
      readonly spanKey: string;
      readonly app: string;
      readonly label: string;
      readonly originalStart: string;
      readonly originalEnd: string;
      readonly projectId?: string | null;
      readonly categoryId?: string | null;
      readonly sourceAnchors: readonly SourceAnchorV1[];
    };

export interface ActiveTimelineGesture {
  readonly inputMode: "pointer" | "keyboard";
  readonly dockEdge: "top" | "bottom";
  readonly target: TimelineGestureTarget;
  readonly preview: TimelineGesturePreview;
}

type AutoScrollDirection = -1 | 0 | 1;

interface PointerSession {
  readonly pointerId: number;
  readonly captureElement: HTMLElement;
  readonly target: TimelineGestureTarget;
  readonly kind: TimelineGestureKind;
  readonly dockEdge: "top" | "bottom";
  readonly startClientY: number;
  readonly lastClientY: number;
  readonly startViewportScrollTop: number;
  readonly startWindowScrollY: number;
  readonly shiftKey: boolean;
  readonly activated: boolean;
  readonly autoScrollDirection: AutoScrollDirection;
  readonly preview: TimelineGesturePreview;
}

export interface UseTimelineGestureOptions {
  readonly deviceId: string;
  readonly dayRangeStartIso: string;
  readonly dayRangeEndIso: string;
  readonly savedEntries: readonly SavedTimelineEntryV1[];
  readonly disabled: boolean;
  readonly viewportRef: RefObject<HTMLDivElement | null>;
  readonly onCommit: (target: TimelineGestureTarget, preview: TimelineGesturePreview) => void;
}

const MOVE_DRAG_THRESHOLD_PX = 4;
const AUTO_SCROLL_EDGE_PX = 28;
const AUTO_SCROLL_STEP_PX = 12;

export function safeReleasePointerCapture(element: HTMLElement, pointerId: number): void {
  try {
    if (
      typeof element.hasPointerCapture === "function" &&
      element.hasPointerCapture(pointerId)
    ) {
      element.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore when the element is already detached or capture was already lost
  }
}

export function chooseDockEdge(anchorClientY: number): "top" | "bottom" {
  const viewportHeight = window.innerHeight || 900;
  return anchorClientY > viewportHeight / 2 ? "top" : "bottom";
}

function computeAutoScrollDirection(
  viewport: HTMLDivElement | null,
  clientY: number,
  lastClientY: number,
  previousDirection: AutoScrollDirection,
): AutoScrollDirection {
  const movingUp = clientY < lastClientY;
  const movingDown = clientY > lastClientY;

  if (viewport !== null && viewport.scrollHeight > viewport.clientHeight) {
    const rect = viewport.getBoundingClientRect();
    if (clientY < rect.top + AUTO_SCROLL_EDGE_PX && (movingUp || previousDirection === -1)) {
      return viewport.scrollTop > 0 ? -1 : 0;
    }
    if (clientY > rect.bottom - AUTO_SCROLL_EDGE_PX && (movingDown || previousDirection === 1)) {
      return viewport.scrollTop < viewport.scrollHeight - viewport.clientHeight ? 1 : 0;
    }
    return 0;
  }

  const doc = document.documentElement;
  if (doc.scrollHeight > window.innerHeight) {
    if (clientY < AUTO_SCROLL_EDGE_PX && (movingUp || previousDirection === -1)) {
      return window.scrollY > 0 ? -1 : 0;
    }
    if (
      clientY > window.innerHeight - AUTO_SCROLL_EDGE_PX &&
      (movingDown || previousDirection === 1)
    ) {
      return window.scrollY + window.innerHeight < doc.scrollHeight ? 1 : 0;
    }
  }
  return 0;
}

function stepEdgeScroll(viewport: HTMLDivElement | null, direction: -1 | 1): boolean {
  const step = direction * AUTO_SCROLL_STEP_PX;
  if (viewport !== null && viewport.scrollHeight > viewport.clientHeight) {
    const before = viewport.scrollTop;
    viewport.scrollTop = Math.max(
      0,
      Math.min(viewport.scrollHeight - viewport.clientHeight, before + step),
    );
    return viewport.scrollTop !== before;
  }
  if (typeof window.scrollBy === "function") {
    const before = window.scrollY;
    window.scrollBy(0, step);
    return window.scrollY !== before;
  }
  return false;
}

export function useTimelineGesture(options: UseTimelineGestureOptions) {
  const {
    deviceId,
    dayRangeStartIso,
    dayRangeEndIso,
    savedEntries,
    disabled,
    viewportRef,
    onCommit,
  } = options;

  const [activeGesture, setActiveGesture] = useState<ActiveTimelineGesture | null>(null);
  const pointerSessionRef = useRef<PointerSession | null>(null);
  const autoScrollRafRef = useRef<number | null>(null);
  const keyboardDeltaRef = useRef<{
    readonly spanKey: string;
    readonly kind: TimelineGestureKind;
    readonly accumulatedDeltaMs: number;
    readonly target: TimelineGestureTarget;
  } | null>(null);
  const suppressClickSpanKeyRef = useRef<string | null>(null);

  const stopAutoScrollLoop = useCallback(() => {
    if (autoScrollRafRef.current !== null && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(autoScrollRafRef.current);
      autoScrollRafRef.current = null;
    }
  }, []);

  const computeForTarget = useCallback(
    (
      target: TimelineGestureTarget,
      kind: TimelineGestureKind,
      rawDeltaMs: number,
      snapMs: number,
    ): TimelineGesturePreview =>
      computeTimelineGesturePreview({
        kind,
        originalStartIso: target.originalStart,
        originalEndIso: target.originalEnd,
        rawDeltaMs,
        snapMs,
        dayRangeStartIso,
        dayRangeEndIso,
        deviceId,
        savedEntries,
        ...(target.targetKind === "saved-entry" ? { excludeEntryId: target.entry.id } : {}),
      }),
    [dayRangeStartIso, dayRangeEndIso, deviceId, savedEntries],
  );

  const cancelGesture = useCallback(() => {
    stopAutoScrollLoop();
    const pointerSession = pointerSessionRef.current;
    if (pointerSession !== null) {
      if (pointerSession.activated && pointerSession.kind === "move") {
        // Suppress the trailing click if the person pressed Escape mid-drag and then releases over the card
        suppressClickSpanKeyRef.current = pointerSession.target.spanKey;
      }
      safeReleasePointerCapture(pointerSession.captureElement, pointerSession.pointerId);
      pointerSessionRef.current = null;
    }
    keyboardDeltaRef.current = null;
    setActiveGesture(null);
  }, [stopAutoScrollLoop]);

  // Cancel any in-progress gesture if editing becomes disabled (e.g. Undo/Refresh started),
  // and release pointer capture + stop auto-scroll on unmount.
  useEffect(() => {
    if (disabled && (activeGesture !== null || pointerSessionRef.current !== null)) {
      cancelGesture();
    }
  }, [disabled, activeGesture, cancelGesture]);

  useEffect(
    () => () => {
      stopAutoScrollLoop();
      const pointerSession = pointerSessionRef.current;
      if (pointerSession !== null) {
        safeReleasePointerCapture(pointerSession.captureElement, pointerSession.pointerId);
        pointerSessionRef.current = null;
      }
    },
    [stopAutoScrollLoop],
  );

  const commitKeyboardGesture = useCallback(() => {
    if (activeGesture === null || activeGesture.inputMode !== "keyboard") {
      return;
    }
    const { target, preview } = activeGesture;
    keyboardDeltaRef.current = null;
    setActiveGesture(null);
    if (preview.changed) {
      onCommit(target, preview);
    }
  }, [activeGesture, onCommit]);

  const updatePointerPreviewFromScroll = useCallback(() => {
    const session = pointerSessionRef.current;
    if (session === null || !session.activated) {
      return;
    }
    const viewportScrollTop = viewportRef.current?.scrollTop ?? 0;
    const totalDeltaPx =
      session.lastClientY -
      session.startClientY +
      (viewportScrollTop - session.startViewportScrollTop) +
      (window.scrollY - session.startWindowScrollY);
    const snapMs = session.shiftKey ? FINE_GESTURE_SNAP_MS : DEFAULT_GESTURE_SNAP_MS;
    const nextPreview = computeForTarget(
      session.target,
      session.kind,
      pointerDeltaPxToRawMs(totalDeltaPx),
      snapMs,
    );
    pointerSessionRef.current = { ...session, preview: nextPreview };
    setActiveGesture({
      inputMode: "pointer",
      dockEdge: session.dockEdge,
      target: session.target,
      preview: nextPreview,
    });
  }, [computeForTarget, viewportRef]);

  const ensureAutoScrollLoop = useCallback(() => {
    if (autoScrollRafRef.current !== null || typeof window.requestAnimationFrame !== "function") {
      return;
    }
    const tick = (): void => {
      autoScrollRafRef.current = null;
      const session = pointerSessionRef.current;
      if (session === null || !session.activated || session.autoScrollDirection === 0) {
        return;
      }
      const moved = stepEdgeScroll(viewportRef.current, session.autoScrollDirection);
      if (!moved) {
        pointerSessionRef.current = { ...session, autoScrollDirection: 0 };
        return;
      }
      updatePointerPreviewFromScroll();
      autoScrollRafRef.current = window.requestAnimationFrame(tick);
    };
    autoScrollRafRef.current = window.requestAnimationFrame(tick);
  }, [updatePointerPreviewFromScroll, viewportRef]);

  // Listen for Escape (cancels both pre-threshold pointer drags and active pointer/keyboard previews)
  // and keep pointer drag previews synchronized with window scrolling.
  useEffect(() => {
    // A possible drag is not visible yet. Reading its ref avoids rendering on every press and release.

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && (activeGesture !== null || pointerSessionRef.current !== null)) {
        event.preventDefault();
        cancelGesture();
      }
    };

    const onWindowScroll = (): void => {
      updatePointerPreviewFromScroll();
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("scroll", onWindowScroll, { passive: true });
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("scroll", onWindowScroll);
    };
  }, [activeGesture, cancelGesture, updatePointerPreviewFromScroll]);

  const startPointerGesture = useCallback(
    (
      event: ReactPointerEvent<HTMLElement>,
      target: TimelineGestureTarget,
      kind: TimelineGestureKind,
    ) => {
      // Preserve an active drag if a second pointer touches the screen mid-gesture
      if (disabled || pointerSessionRef.current !== null) {
        return;
      }
      if (event.pointerType === "mouse" && event.button !== 0) {
        return;
      }
      if (kind !== "move") {
        event.preventDefault();
        event.stopPropagation();
      }

      keyboardDeltaRef.current = null;
      const captureElement = event.currentTarget;
      try {
        captureElement.setPointerCapture?.(event.pointerId);
      } catch {
        // Ignore in synthetic environments without active pointer registration
      }

      const snapMs = event.shiftKey ? FINE_GESTURE_SNAP_MS : DEFAULT_GESTURE_SNAP_MS;
      const initialPreview = computeForTarget(target, kind, 0, snapMs);
      const activated = kind !== "move";
      const dockEdge = chooseDockEdge(event.clientY);

      pointerSessionRef.current = {
        pointerId: event.pointerId,
        captureElement,
        target,
        kind,
        dockEdge,
        startClientY: event.clientY,
        lastClientY: event.clientY,
        startViewportScrollTop: viewportRef.current?.scrollTop ?? 0,
        startWindowScrollY: window.scrollY,
        shiftKey: event.shiftKey,
        activated,
        autoScrollDirection: 0,
        preview: initialPreview,
      };

      if (activated) {
        setActiveGesture({
          inputMode: "pointer",
          dockEdge,
          target,
          preview: initialPreview,
        });
      }
    },
    [computeForTarget, disabled, viewportRef],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = pointerSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) {
        return;
      }

      const viewport = viewportRef.current;
      let nextDirection: AutoScrollDirection = 0;
      if (session.activated) {
        nextDirection = computeAutoScrollDirection(
          viewport,
          event.clientY,
          session.lastClientY,
          session.autoScrollDirection,
        );
        if (nextDirection !== 0) {
          stepEdgeScroll(viewport, nextDirection);
        }
      }

      const viewportScrollTop = viewport?.scrollTop ?? 0;
      const totalDeltaPx =
        event.clientY -
        session.startClientY +
        (viewportScrollTop - session.startViewportScrollTop) +
        (window.scrollY - session.startWindowScrollY);

      const activated = session.activated || Math.abs(totalDeltaPx) >= MOVE_DRAG_THRESHOLD_PX;
      if (!activated) {
        pointerSessionRef.current = { ...session, lastClientY: event.clientY };
        return;
      }

      event.preventDefault();
      const snapMs = event.shiftKey ? FINE_GESTURE_SNAP_MS : DEFAULT_GESTURE_SNAP_MS;
      const nextPreview = computeForTarget(
        session.target,
        session.kind,
        pointerDeltaPxToRawMs(totalDeltaPx),
        snapMs,
      );

      pointerSessionRef.current = {
        ...session,
        lastClientY: event.clientY,
        shiftKey: event.shiftKey,
        activated: true,
        autoScrollDirection: nextDirection,
        preview: nextPreview,
      };
      if (nextDirection !== 0) {
        ensureAutoScrollLoop();
      } else {
        stopAutoScrollLoop();
      }

      setActiveGesture({
        inputMode: "pointer",
        dockEdge: session.dockEdge,
        target: session.target,
        preview: nextPreview,
      });
    },
    [computeForTarget, ensureAutoScrollLoop, stopAutoScrollLoop, viewportRef],
  );

  const handlePointerUp = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = pointerSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) {
        return;
      }

      stopAutoScrollLoop();
      safeReleasePointerCapture(session.captureElement, session.pointerId);
      pointerSessionRef.current = null;
      setActiveGesture(null);

      if (session.activated) {
        if (session.kind === "move") {
          suppressClickSpanKeyRef.current = session.target.spanKey;
        }
        if (session.preview.changed) {
          onCommit(session.target, session.preview);
        }
      }
    },
    [onCommit, stopAutoScrollLoop],
  );

  const handlePointerCancel = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = pointerSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) {
        return;
      }
      stopAutoScrollLoop();
      safeReleasePointerCapture(session.captureElement, session.pointerId);
      pointerSessionRef.current = null;
      setActiveGesture(null);
    },
    [stopAutoScrollLoop],
  );

  const handleLostPointerCapture = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const session = pointerSessionRef.current;
      if (session === null || session.pointerId !== event.pointerId) {
        return;
      }
      stopAutoScrollLoop();
      pointerSessionRef.current = null;
      setActiveGesture(null);
    },
    [stopAutoScrollLoop],
  );

  const consumeSuppressedClick = useCallback((spanKey: string): boolean => {
    if (suppressClickSpanKeyRef.current === spanKey) {
      suppressClickSpanKeyRef.current = null;
      return true;
    }
    return false;
  }, []);

  const nudgeByKeyboard = useCallback(
    (target: TimelineGestureTarget, kind: TimelineGestureKind, stepMs: number) => {
      if (disabled) {
        return;
      }
      stopAutoScrollLoop();
      const pointerSession = pointerSessionRef.current;
      if (pointerSession !== null) {
        safeReleasePointerCapture(pointerSession.captureElement, pointerSession.pointerId);
        pointerSessionRef.current = null;
      }

      const existing = keyboardDeltaRef.current;
      const nextDeltaMs =
        existing !== null && existing.spanKey === target.spanKey && existing.kind === kind
          ? existing.accumulatedDeltaMs + stepMs
          : stepMs;

      const snapMs =
        Math.abs(stepMs) < DEFAULT_GESTURE_SNAP_MS
          ? FINE_GESTURE_SNAP_MS
          : DEFAULT_GESTURE_SNAP_MS;
      const preview = computeForTarget(target, kind, nextDeltaMs, snapMs);

      const activeRect =
        document.activeElement instanceof HTMLElement
          ? document.activeElement.getBoundingClientRect()
          : null;
      const dockEdge =
        activeRect !== null && activeRect.height > 0
          ? chooseDockEdge(activeRect.top + activeRect.height / 2)
          : "bottom";

      keyboardDeltaRef.current = {
        spanKey: target.spanKey,
        kind,
        accumulatedDeltaMs: preview.deltaMs,
        target,
      };
      setActiveGesture({ inputMode: "keyboard", dockEdge, target, preview });
    },
    [computeForTarget, disabled, stopAutoScrollLoop],
  );

  return useMemo(() => ({
    activeGesture,
    startPointerGesture,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleLostPointerCapture,
    handleViewportScroll: updatePointerPreviewFromScroll,
    consumeSuppressedClick,
    nudgeByKeyboard,
    commitKeyboardGesture,
    cancelGesture,
  }), [
    activeGesture, startPointerGesture, handlePointerMove, handlePointerUp, handlePointerCancel,
    handleLostPointerCapture, updatePointerPreviewFromScroll, consumeSuppressedClick, nudgeByKeyboard,
    commitKeyboardGesture, cancelGesture,
  ]);
}
