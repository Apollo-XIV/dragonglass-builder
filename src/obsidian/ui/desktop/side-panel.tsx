/**
 * A side panel beside a main column: dragged wider or narrower by its inner edge,
 * tucked away into a tall rail by a button, and remembered per device at the size it
 * was left. The desktop builder reads in one; the sheet can open things in one instead
 * of a modal.
 *
 * It docks while there is room for both it and the main column at the width that
 * column wants (`mainMin`). Past that it floats over the main column instead of
 * squeezing it, and the main column keeps the rail's width free, so tucking the panel
 * away never moves the page under it.
 *
 * Dragging it below half its minimum tucks it away; letting go there keeps the width
 * it had when the drag began, so opening it again gives back the size that was chosen.
 * The width is clamped to the frame as it renders, never as it is stored, so a narrow
 * window doesn't overwrite the size a wide one was given.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useId,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { Icon } from "../components";
import { useShell } from "../narrow/platform";

/** The tucked-away rail, in px. Matches `--dg-pane-rail` in styles.css. */
const RAIL = 36;
/** The least of the main column an open panel may cover, in px, so the frame can always be grabbed back. */
const MAIN_SLIVER = 96;
/** One arrow-key step on the handle, and one with Shift. */
const STEP = 16;
const STEP_BIG = 64;

interface Stored {
  width: number;
  open: boolean;
}

/** One step of the way into what the panel shows. The last is where it is; the rest go back. */
export interface Crumb {
  label: ReactNode;
  go?: () => void;
}

/** What the panel has open, in place of its label: the way in, and how to put it all away. */
export interface Trail {
  crumbs: Crumb[];
  close: () => void;
}

export interface SidePanelControl {
  open: boolean;
  /** Floating over the main column rather than beside it. */
  overlay: boolean;
  expand(): void;
  collapse(): void;
  toggle(): void;
  /** Name what is open, across the head and down the rail; nothing puts the label back. */
  setTrail(trail: Trail | undefined): void;
}

const ControlContext = createContext<SidePanelControl | undefined>(undefined);

/** The panel this is rendered in, if any: what's inside uses it to open the panel when it
 * has something new to show. */
export function useSidePanel(): SidePanelControl | undefined {
  return useContext(ControlContext);
}

export interface SidePanelProps {
  /** What the panel's size and state are remembered under. One per place it appears. */
  id: string;
  /** Read down the rail when tucked away, and across the top of the panel when open. */
  label: string;
  icon?: string;
  side?: "left" | "right";
  defaultWidth?: number;
  minWidth?: number;
  maxWidth?: number;
  /** How wide the main column wants to be, in px, gutter included. Narrower than this and
   * the panel floats over it. */
  mainMin: number;
  defaultOpen?: boolean;
  /** Beside the collapse button in the panel's header. */
  actions?: ReactNode;
  main: ReactNode;
  children: ReactNode;
  className?: string;
}

export function SidePanel({
  id,
  label,
  icon,
  side = "right",
  defaultWidth = 336,
  minWidth = 256,
  maxWidth = 720,
  mainMin,
  defaultOpen = true,
  actions,
  main,
  children,
  className,
}: SidePanelProps): ReactNode {
  const { prefs } = useShell();
  const ids = useId();
  const key = `pane:${id}`;
  const [stored, setStored] = useState<Stored>(() => {
    const saved = prefs.get<Partial<Stored>>(key);
    return {
      width: typeof saved?.width === "number" ? saved.width : defaultWidth,
      open: typeof saved?.open === "boolean" ? saved.open : defaultOpen,
    };
  });
  const remember = useCallback(
    (next: Stored) => {
      setStored(next);
      prefs.set(key, next);
    },
    [prefs, key],
  );

  // The frame's own width, which is what decides docking. Zero until measured, and docked
  // until then: a static render has no width to measure.
  const frame = useRef<HTMLDivElement>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    setFrameWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setFrameWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // While dragging: the width under the pointer, and whether it has gone past tucking away.
  const [drag, setDrag] = useState<{ width: number; tucked: boolean } | undefined>();
  const dragStart = useRef<{ x: number; width: number } | undefined>(undefined);

  const ceiling = frameWidth
    ? Math.max(minWidth, Math.min(maxWidth, frameWidth - RAIL - MAIN_SLIVER))
    : maxWidth;
  const clamp = (w: number): number => Math.round(Math.min(ceiling, Math.max(minWidth, w)));
  const open = drag ? !drag.tucked : stored.open;
  const width = clamp(drag?.width ?? stored.width);
  const overlay = open && frameWidth > 0 && frameWidth < width + mainMin;

  const expand = useCallback(() => remember({ ...stored, open: true }), [remember, stored]);
  const collapse = useCallback(() => remember({ ...stored, open: false }), [remember, stored]);
  const toggle = useCallback(() => remember({ ...stored, open: !stored.open }), [remember, stored]);
  const [trail, setTrail] = useState<Trail | undefined>();
  const control = useMemo<SidePanelControl>(
    () => ({ open, overlay, expand, collapse, toggle, setTrail }),
    [open, overlay, expand, collapse, toggle],
  );

  // The cursor stays a resize cursor wherever the pointer wanders mid-drag.
  const dragging = drag !== undefined;
  useEffect(() => {
    if (!dragging) return;
    const body = document.body;
    body.classList.add("dg-pane-resizing");
    return () => body.classList.remove("dg-pane-resizing");
  }, [dragging]);

  const outward = side === "right" ? -1 : 1;

  const onPointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = { x: event.clientX, width };
    setDrag({ width, tucked: false });
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const start = dragStart.current;
    if (!start) return;
    const raw = start.width + outward * (event.clientX - start.x);
    setDrag({ width: raw, tucked: raw < minWidth / 2 });
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    const start = dragStart.current;
    if (!start) return;
    dragStart.current = undefined;
    const raw = start.width + outward * (event.clientX - start.x);
    setDrag(undefined);
    if (raw < minWidth / 2) remember({ width: start.width, open: false });
    else remember({ width: clamp(raw), open: true });
  };
  const onPointerCancel = (): void => {
    dragStart.current = undefined;
    setDrag(undefined);
  };

  const onHandleKey = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = event.shiftKey ? STEP_BIG : STEP;
    const grow = side === "right" ? "ArrowLeft" : "ArrowRight";
    const shrink = side === "right" ? "ArrowRight" : "ArrowLeft";
    let next: number | undefined;
    if (event.key === grow) next = width + step;
    else if (event.key === shrink) next = width - step;
    else if (event.key === "Home") next = minWidth;
    else if (event.key === "End") next = ceiling;
    else if (event.key === "Enter") {
      event.preventDefault();
      collapse();
      return;
    }
    if (next === undefined) return;
    event.preventDefault();
    remember({ width: clamp(next), open: true });
  };

  // Escape tucks a floating panel away, the way it closes anything else that covers the page.
  const onPanelKey = (event: KeyboardEvent<HTMLElement>): void => {
    if (event.key !== "Escape" || !overlay || event.defaultPrevented) return;
    event.stopPropagation();
    collapse();
  };

  const classes = [
    "dg-pane-frame",
    `is-${side}`,
    open ? "is-open" : "is-collapsed",
    overlay ? "is-overlay" : undefined,
    dragging ? "is-dragging" : undefined,
    className,
  ]
    .filter(Boolean)
    .join(" ");
  const style = { "--dg-pane-w": `${width}px` } as CSSProperties;
  const collapseIcon = side === "right" ? "dg-pane-close-right" : "dg-pane-close-left";
  const expandIcon = side === "right" ? "dg-pane-open-right" : "dg-pane-open-left";

  return (
    <ControlContext.Provider value={control}>
      <div className={classes} style={style} ref={frame}>
        <div className="dg-pane-main">{main}</div>
        {/* Labelled by reference, never `aria-label`: Obsidian shows a tooltip of its own for
            anything carrying one, and the panel and its handle would be hovered constantly. */}
        <aside className="dg-pane" aria-labelledby={`${ids}-title`} onKeyDown={onPanelKey}>
          <span className="dg-sr-only" id={`${ids}-title`}>
            {label}
          </span>
          <span className="dg-sr-only" id={`${ids}-resize`}>
            Resize {label.toLowerCase()}
          </span>
          <button
            type="button"
            className="dg-pane-rail"
            onClick={expand}
            aria-expanded={false}
            inert={open}
            tabIndex={open ? -1 : 0}
          >
            <Icon name={expandIcon} className="dg-pane-rail-toggle" />
            {icon && !trail ? <Icon name={icon} className="dg-pane-rail-icon" /> : null}
            <span className={trail ? "dg-pane-rail-label is-trail" : "dg-pane-rail-label"}>
              {trail
                ? trail.crumbs.map((crumb, i) => (
                    <span key={i} className="dg-pane-rail-crumb">
                      {i > 0 ? <span className="dg-pane-crumb-sep">›</span> : null}
                      {crumb.label}
                    </span>
                  ))
                : label}
            </span>
            <span className="dg-sr-only">Show</span>
          </button>
          {/* Never inert mid-drag: the handle holds the pointer even while the drag shows it tucked. */}
          <div className="dg-pane-sheet" inert={!open && !dragging}>
            <div
              className="dg-pane-handle"
              role="separator"
              aria-orientation="vertical"
              aria-labelledby={`${ids}-resize`}
              aria-valuemin={minWidth}
              aria-valuemax={ceiling}
              aria-valuenow={width}
              tabIndex={0}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerCancel}
              onLostPointerCapture={onPointerCancel}
              onDoubleClick={() => remember({ width: clamp(defaultWidth), open: true })}
              onKeyDown={onHandleKey}
            >
              <span className="dg-pane-grip" />
            </div>
            <div className={trail ? "dg-pane-head has-trail" : "dg-pane-head"}>
              {trail ? (
                <TrailCrumbs crumbs={trail.crumbs} />
              ) : (
                <>
                  {icon ? <Icon name={icon} className="dg-pane-head-icon" /> : null}
                  <span className="dg-pane-title">{label}</span>
                </>
              )}
              <span className="dg-pane-actions">{actions}</span>
              {trail ? (
                <button type="button" className="dg-pane-collapse dg-pane-close" onClick={trail.close}>
                  <Icon name="x" />
                  <span className="dg-sr-only">Close</span>
                </button>
              ) : null}
              <button type="button" className="dg-pane-collapse" onClick={collapse} aria-expanded>
                <Icon name={collapseIcon} />
                <span className="dg-sr-only">Hide {label.toLowerCase()}</span>
              </button>
            </div>
            <div className="dg-pane-body">{children}</div>
          </div>
        </aside>
      </div>
    </ControlContext.Provider>
  );
}

/** The trail across the head: every step but the last a button back to it. */
function TrailCrumbs({ crumbs }: { crumbs: Crumb[] }): ReactNode {
  return (
    <nav className="dg-pane-crumbs">
      <ol>
        {crumbs.map((crumb, i) => {
          const last = i === crumbs.length - 1;
          return (
            <li key={i} className={last ? "dg-pane-crumb is-current" : "dg-pane-crumb"}>
              {i > 0 ? <Icon name="chevron-right" className="dg-pane-crumb-sep" /> : null}
              {crumb.go && !last ? (
                <button type="button" className="dg-pane-crumb-link" onClick={crumb.go}>
                  {crumb.label}
                </button>
              ) : (
                <span className="dg-pane-crumb-text" aria-current={last ? "location" : undefined}>
                  {crumb.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
