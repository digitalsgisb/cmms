import { LockKeyhole, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import { NavLink, useLocation, useNavigate } from "react-router-dom";
import type { BarPresence } from "../hooks/useScrollCollapse";

export interface MobileTabItem {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Route to open. Omit and pass `onSelect` for a tab that is a button (e.g. "More"). */
  to?: string;
  active: boolean;
  locked?: boolean;
  ariaLabel?: string;
  ariaExpanded?: boolean;
  onSelect?: () => void;
}

interface MobileTabBarProps {
  items: MobileTabItem[];
  label: string;
  /** Scroll-driven state, shared with the header (see useScrollCollapse). */
  presence: BarPresence;
  onExpand: () => void;
  /** Extra classes, e.g. the legacy desktop sidebar class for the technician shell. */
  className?: string;
  tabClassName?: string;
}

/**
 * Floating liquid-glass tab bar. A glass lens slides to the selected tab,
 * and the bar shrinks to icons while the page scrolls down. It never leaves
 * the screen.
 */
export function MobileTabBar({ items, label, presence, onExpand: expand, className = "", tabClassName = "" }: MobileTabBarProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const activeIndex = items.findIndex((item) => item.active);
  const previousIndex = useRef(activeIndex);
  // The tab just tapped, shown as selected before its page has rendered.
  const [pendingIndex, setPendingIndex] = useState<number | null>(null);

  // With no tab active, the (hidden) lens stays where it last was.
  useEffect(() => {
    if (activeIndex >= 0) previousIndex.current = activeIndex;
    setPendingIndex(null);
  }, [activeIndex, location.key]);

  const selectedIndex = pendingIndex ?? activeIndex;
  const indicatorIndex = selectedIndex >= 0 ? selectedIndex : Math.max(previousIndex.current, 0);

  // Rendering the next page blocks the main thread, and a transition cannot
  // start until a frame is painted. So move the lens first, let one frame
  // paint (handing its slide to the compositor, which keeps it smooth while
  // the page renders), and only then navigate. The timeout caps the wait.
  function openTab(event: MouseEvent<HTMLAnchorElement>, index: number, to: string, onSelect?: () => void) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onSelect?.();
    setPendingIndex(index);
    const replace = location.pathname === to;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      navigate(to, { replace });
    };
    requestAnimationFrame(() => window.setTimeout(go, 0));
    window.setTimeout(go, 60);
  }
  const style = { "--tab-count": items.length, "--tab-index": indicatorIndex } as CSSProperties;

  return (
    <nav
      className={`glass-tabbar ${className}`}
      aria-label={label}
      data-presence={presence}
      style={style}
      // Tapping the shrunk bar grows it (and the tapped tab still opens).
      onPointerDown={expand}
      // Keyboard focus grows it too. A tap leaves focus on the link, but not
      // :focus-visible, so it no longer pins the bar open.
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) expand();
      }}
    >
      <span className={`glass-tabbar-indicator ${selectedIndex >= 0 ? "" : "is-idle"}`} aria-hidden="true" />
      {items.map((item, index) => {
        const Icon = item.icon;
        const classes = `glass-tab ${tabClassName} ${index === selectedIndex ? "active" : ""}`;
        const content = (
          <>
            <Icon className="glass-tab-icon" size={20} aria-hidden="true" />
            <span className="glass-tab-label">{item.label}</span>
          </>
        );

        if (item.locked) {
          return (
            <span key={item.key} className={`${classes} locked`} aria-disabled="true" title="Feature in development">
              {content}
              <LockKeyhole className="nav-lock" size={11} aria-hidden="true" />
            </span>
          );
        }

        if (!item.to) {
          return (
            <button
              key={item.key}
              type="button"
              className={classes}
              aria-label={item.ariaLabel}
              aria-expanded={item.ariaExpanded}
              onClick={item.onSelect}
            >
              {content}
            </button>
          );
        }

        return (
          <NavLink
            key={item.key}
            to={item.to}
            end={item.to === "/"}
            // A function stops NavLink adding its own prefix-matched "active" class.
            className={() => classes}
            aria-label={item.ariaLabel}
            aria-current={item.active ? "page" : undefined}
            onClick={(event) => openTab(event, index, item.to!, item.onSelect)}
          >
            {content}
          </NavLink>
        );
      })}
    </nav>
  );
}
