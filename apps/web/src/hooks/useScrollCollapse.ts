import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/**
 * Bottom-bar presence driven by scroll direction. The bar never leaves the screen.
 *  - expanded: icons + labels (top of page, any upward scroll, or a tap on the bar)
 *  - compact:  icons only, narrower capsule (once the page scrolls down 6px)
 */
export type BarPresence = "expanded" | "compact";

const COMPACT_AFTER = 6;
const REVEAL_AFTER = 8;
const SETTLE_MS = 350;

export function useScrollCollapse(scrollRef: RefObject<HTMLElement>, resetKey: string): [BarPresence, () => void] {
  const [presence, setPresence] = useState<BarPresence>("expanded");
  const state = useRef({ down: 0, up: 0, ignoreUntil: 0, positions: new WeakMap<EventTarget, number>() });

  const expand = useCallback(() => {
    state.current.down = 0;
    setPresence("expanded");
  }, []);

  // A new route starts with the bar fully visible; ignore the programmatic
  // scroll that scroll-restoration performs right after navigation.
  useEffect(() => {
    setPresence("expanded");
    const s = state.current;
    s.down = 0;
    s.up = 0;
    s.ignoreUntil = performance.now() + SETTLE_MS;
  }, [resetKey]);

  useEffect(() => {
    const s = state.current;
    const readY = (target: EventTarget) =>
      target === document || target === window ? window.scrollY : (target as HTMLElement).scrollTop;

    // Capture-phase listener on the document hears every vertical scroller:
    // the shell's <main>, the window, and pages that scroll an inner panel.
    const onScroll = (event: Event) => {
      const target = event.target;
      if (!target || (target instanceof HTMLElement && target.closest(".glass-tabbar, .sidebar, .search-select-menu, .notification-panel"))) return;
      const y = readY(target);
      // A scroller seen for the first time started at the top, so a single
      // fast flick on a freshly loaded page still counts as scrolling down.
      const last = s.positions.get(target) ?? 0;
      s.positions.set(target, y);
      const delta = y - last;
      if (performance.now() < s.ignoreUntil || Math.abs(delta) < 1) return;

      const isPage = target === document || target === window || target === scrollRef.current;
      if (isPage && y <= 0) {
        s.down = 0;
        s.up = 0;
        setPresence("expanded");
        return;
      }
      if (delta > 0) {
        s.up = 0;
        s.down += delta;
        if (s.down >= COMPACT_AFTER) setPresence("compact");
      } else {
        s.down = 0;
        s.up -= delta;
        if (s.up >= REVEAL_AFTER) setPresence("expanded");
      }
    };

    document.addEventListener("scroll", onScroll, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", onScroll, { capture: true });
  }, [scrollRef]);

  return [presence, expand];
}
