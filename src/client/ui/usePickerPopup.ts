import { useLayoutEffect, useRef } from "react";

// A top-layer popup stays inside the owning modal without being clipped by a scrolling card.
function placePopup(input: HTMLInputElement, popup: HTMLElement) {
  const bounds = input.getBoundingClientRect();
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const left = viewport?.offsetLeft ?? 0;
  const height = viewport?.height ?? window.innerHeight;
  const width = viewport?.width ?? document.documentElement.clientWidth;
  const gap = 6;
  const below = top + height - bounds.bottom;
  const above = bounds.top - top;
  const flip = below < Math.min(260, popup.scrollHeight + gap * 2) && above > below;
  const popupWidth = Math.min(Math.max(bounds.width, 264), width - gap * 2);
  popup.style.width = `${popupWidth}px`;
  popup.style.maxHeight = `${Math.min(320, Math.max(0, (flip ? above : below) - gap * 2))}px`;
  popup.style.left = `${Math.max(left + gap, Math.min(bounds.left, left + width - popupWidth - gap))}px`;
  popup.style.top = `${flip ? bounds.top - popup.offsetHeight - gap : bounds.bottom + gap}px`;
}

export function usePickerPopup(open: boolean, activeId: string | undefined) {
  const input = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const anchor = input.current;
    const list = popup.current;
    if (!open || !anchor || !list) return;
    if (typeof list.showPopover === "function") {
      list.popover = "manual";
      list.showPopover();
    }
    const place = () => placePopup(anchor, list);
    // Retain combobox focus for content and padding without cancelling a native scrollbar drag.
    const keepInputFocus = (event: MouseEvent) => {
      if (event.target !== list || event.offsetX < list.clientWidth) event.preventDefault();
    };
    list.addEventListener("mousedown", keepInputFocus);
    place();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(anchor);
    observer?.observe(list);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.visualViewport?.addEventListener("scroll", place);
    return () => {
      list.removeEventListener("mousedown", keepInputFocus);
      observer?.disconnect();
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("scroll", place);
      list.hidePopover?.();
    };
  }, [open]);

  useLayoutEffect(() => {
    const list = popup.current;
    if (!list || !activeId) return;
    const option = document.getElementById(activeId);
    if (!option) return;
    const start = option.offsetTop;
    const end = start + option.offsetHeight;
    if (start < list.scrollTop) list.scrollTop = start;
    else if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight;
  }, [activeId]);
  return { input, popup };
}
