import { LockKeyhole, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { NavLink, useLocation } from "react-router-dom";
import { useScrollCollapse } from "../hooks/useScrollCollapse";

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
  scrollRef: RefObject<HTMLElement>;
  /** Extra classes, e.g. the legacy desktop sidebar class for the technician shell. */
  className?: string;
  tabClassName?: string;
}

/**
 * Floating liquid-glass tab bar. A glass lens glides to the selected tab
 * (its leading edge moves first so it stretches slightly), and the bar
 * shrinks to icons while the page scrolls down. It never leaves the screen.
 */
export function MobileTabBar({ items, label, scrollRef, className = "", tabClassName = "" }: MobileTabBarProps) {
  const location = useLocation();
  const [presence, expand] = useScrollCollapse(scrollRef, location.pathname);
  const activeIndex = items.findIndex((item) => item.active);
  const previousIndex = useRef(activeIndex);
  const [direction, setDirection] = useState<"left" | "right">("right");

  useEffect(() => {
    if (activeIndex >= 0 && previousIndex.current >= 0 && activeIndex !== previousIndex.current) {
      setDirection(activeIndex > previousIndex.current ? "right" : "left");
    }
    if (activeIndex >= 0) previousIndex.current = activeIndex;
  }, [activeIndex]);

  const indicatorIndex = activeIndex >= 0 ? activeIndex : Math.max(previousIndex.current, 0);
  const style = { "--tab-count": items.length, "--tab-index": indicatorIndex } as CSSProperties;

  return (
    <nav
      className={`glass-tabbar ${className}`}
      aria-label={label}
      data-presence={presence}
      data-direction={direction}
      style={style}
      // Tapping the shrunk bar grows it (and the tapped tab still opens).
      onPointerDown={expand}
      // Keyboard focus grows it too. A tap leaves focus on the link, but not
      // :focus-visible, so it no longer pins the bar open.
      onFocus={(event) => {
        if (event.target.matches(":focus-visible")) expand();
      }}
    >
      <span className={`glass-tabbar-indicator ${activeIndex >= 0 ? "" : "is-idle"}`} aria-hidden="true" />
      {items.map((item) => {
        const Icon = item.icon;
        const classes = `glass-tab ${tabClassName} ${item.active ? "active" : ""}`;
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
            onClick={item.onSelect}
          >
            {content}
          </NavLink>
        );
      })}
    </nav>
  );
}
