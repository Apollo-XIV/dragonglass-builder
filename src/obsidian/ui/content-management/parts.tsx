/**
 * Pieces the content manager's screens share: a header badge, a tri-state checkbox, a switch,
 * a tag, a row that switches or is reordered, a status card, a group that folds, a menu
 * anchored under its button, and a transient card over the screen (a sheet on a phone, a
 * popover beside the row on a wider screen).
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { useShell } from "../narrow/platform";
import type { TriState } from "./sourcebooks";

/** Re-renders when anything the catalog reads changes: a reload, a source's progress, an update check. */
export function useCatalogVersion(): number {
  const { plugin } = usePlugin();
  const version = useRef(0);
  return useSyncExternalStore(
    (onChange) => {
      const bump = () => {
        version.current++;
        onChange();
      };
      const stops = [plugin.onContentReloaded(bump), plugin.onUpdates(bump), plugin.sources?.onProgress(bump)];
      return () => stops.forEach((stop) => stop?.());
    },
    () => version.current,
    () => version.current,
  );
}

/**
 * A small count in a header: a state's icon and colour, and a label a screen reader hears in
 * place of the number. With `onClick` it is a button (the Sourcebooks screen's "1 new" marks
 * everything seen).
 */
export function Badge({ state, icon, count, label, text, onClick }: { state: string; icon: string; count: number; label: string; text?: string; onClick?: () => void }): ReactNode {
  const body = (
    <>
      <Icon name={icon} tooltip={onClick ? undefined : label} />
      <span aria-hidden="true">{text ?? count}</span>
      <span className="dg-sr-only">{label}</span>
    </>
  );
  return onClick ? (
    <button className="dg-cm-badge dg-cm-badge-button" data-state={state} onClick={onClick}>
      {body}
    </button>
  ) : (
    <span className="dg-cm-badge" data-state={state}>
      {body}
    </span>
  );
}

/** A checkbox with a third state for "some": a real button, so it is reached and pressed like one. */
export function TriStateCheckbox({ state, label, disabled, onToggle }: { state: TriState; label: string; disabled?: boolean; onToggle: () => void }): ReactNode {
  return (
    <button
      className="dg-cm-check dg-cm-tri"
      role="checkbox"
      aria-checked={state === "mixed" ? "mixed" : state === "checked"}
      aria-label={label}
      data-state={state}
      disabled={disabled}
      onClick={onToggle}
    >
      <CheckMark state={state} />
    </button>
  );
}

/** The box a checkbox draws: empty, ticked or a dash. Decorative; its control says what it is. */
export function CheckMark({ state }: { state: TriState }): ReactNode {
  return (
    <span className="dg-cm-checkbox" data-state={state} aria-hidden="true">
      {state === "checked" && <Icon name="check" />}
      {state === "mixed" && <Icon name="minus" />}
    </span>
  );
}

/** The accent dot before a row that differs from the vault. */
export function OverrideDot(): ReactNode {
  return (
    <span className="dg-cm-dot">
      <span className="dg-sr-only">Differs from the vault</span>
    </span>
  );
}

/** The lock on a patch that is read-only. */
export function ReadOnlyLock(): ReactNode {
  return (
    <span className="dg-cm-lock">
      <Icon name="dg-read-only" tooltip="Read-only" />
      <span className="dg-sr-only">Read-only</span>
    </span>
  );
}

/** An on/off switch: a 40×24 track in a 44px hit area. The label says what pressing it does. */
export function Switch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }): ReactNode {
  return (
    <button className="dg-cm-switch dg-cm-icon-button" aria-pressed={on} aria-label={label} disabled={disabled} onClick={onToggle}>
      <span className="dg-cm-switch-track" aria-hidden="true">
        <span className="dg-cm-switch-thumb" />
      </span>
    </button>
  );
}

/** A setting in a detail screen's panel: what it is, a line on what it does now, and its switch. */
export function SettingRow({ label, hint, on, disabled, onToggle }: { label: string; hint: string; on: boolean; disabled?: boolean; onToggle: () => void }): ReactNode {
  return (
    <li className="dg-cm-setting" data-disabled={disabled || undefined}>
      <span className="dg-cm-book-text">
        <span className="dg-cm-book-name">{label}</span>
        <span className="dg-cm-book-meta">{hint}</span>
      </span>
      <Switch on={on} label={label} disabled={disabled} onToggle={onToggle} />
    </li>
  );
}

/** A small inline pill: "Default for edits", "2 stale". `shared` is the neutral one. */
export function Tag({ state, children }: { state: "accent" | "stale" | "orphan" | "error" | "missing" | "new" | "shared"; children: ReactNode }): ReactNode {
  return (
    <span className="dg-cm-marker" data-state={state}>
      {children}
    </span>
  );
}

/** `items` with the one at `from` moved to `to`, the rest closing up behind it. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  if (from < 0 || from >= next.length || to < 0 || to >= next.length) return next;
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** How near the scroller's edge a held row starts it scrolling, and how fast it goes at the edge itself, in px a frame. */
const DRAG_SCROLL_EDGE = 48;
const DRAG_SCROLL_SPEED = 16;

/** The nearest ancestor that scrolls vertically, or the document's own scroller. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if ((overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") && at.scrollHeight > at.clientHeight) return at;
  }
  return (el.ownerDocument.scrollingElement as HTMLElement | null) ?? el.ownerDocument.documentElement;
}

/**
 * Dragging a list's rows by their grips: the held row follows the pointer within the list, the
 * rows it passes step aside, and the drop reports where it went. Held near the top or bottom of
 * whatever scrolls the list, that scrolls, faster nearer the edge. The handler finds its row as
 * the `<li>` around the grip and the list as that row's parent, and the drag is drawn straight
 * onto them, so nothing re-renders until it lands.
 */
export function useDragOrder(onDrop: (from: number, to: number) => void): (e: ReactPointerEvent<HTMLElement>) => void {
  const drop = useRef(onDrop);
  drop.current = onDrop;
  return (e) => {
    const grip = e.currentTarget;
    const item = grip.closest("li");
    const list = item?.parentElement;
    if (!e.isPrimary || e.button !== 0 || !item || !list) return;
    e.preventDefault();
    const items = Array.from(list.children) as HTMLElement[];
    const rects = items.map((el) => el.getBoundingClientRect());
    const from = items.indexOf(item);
    const own = rects[from];
    const lowest = rects[0].top - own.top;
    const highest = rects[rects.length - 1].bottom - own.bottom;
    const scroller = scrollerOf(list);
    const scrolledFrom = scroller.scrollTop;
    const win = grip.ownerDocument.defaultView ?? window;
    let pointerY = e.clientY;
    let to = from;
    grip.setPointerCapture(e.pointerId);
    item.dataset.dragging = "";
    for (const el of items) if (el !== item) el.style.transition = "transform 150ms ease";
    // Everything is measured in the list's own terms as it was at the start: how far the pointer
    // has moved, plus how far the list has scrolled under it.
    const draw = () => {
      const moved = pointerY - e.clientY + scroller.scrollTop - scrolledFrom;
      // The row stops at the list's ends, but where it lands is read from the pointer: held at
      // an end, the row's centre sits exactly on the end row's and would never pass it.
      const dy = Math.min(highest, Math.max(lowest, moved));
      const centre = (own.top + own.bottom) / 2 + moved;
      to = rects.filter((r, i) => i !== from && (r.top + r.bottom) / 2 < centre).length;
      item.style.transform = `translateY(${dy}px)`;
      items.forEach((el, i) => {
        if (i === from) return;
        const shift = i > from && i <= to ? -own.height : i < from && i >= to ? own.height : 0;
        el.style.transform = shift ? `translateY(${shift}px)` : "";
      });
    };
    let frame = 0;
    const scroll = () => {
      const box = scroller === scroller.ownerDocument.scrollingElement ? { top: 0, bottom: win.innerHeight } : scroller.getBoundingClientRect();
      const top = Math.max(box.top, 0);
      const bottom = Math.min(box.bottom, win.innerHeight);
      const speed = (near: number) => Math.ceil(DRAG_SCROLL_SPEED * Math.min(1, 1 - near / DRAG_SCROLL_EDGE));
      const step = pointerY < top + DRAG_SCROLL_EDGE ? -speed(pointerY - top) : pointerY > bottom - DRAG_SCROLL_EDGE ? speed(bottom - pointerY) : 0;
      if (step) {
        const before = scroller.scrollTop;
        scroller.scrollTop += step;
        if (scroller.scrollTop !== before) draw();
      }
      frame = win.requestAnimationFrame(scroll);
    };
    frame = win.requestAnimationFrame(scroll);
    const move = (ev: PointerEvent) => {
      pointerY = ev.clientY;
      draw();
    };
    // Losing the capture ends a drag however it stopped, so one that missed its release never
    // holds the row or keeps scrolling; only a release drops it.
    let ended = false;
    const end = (ev: PointerEvent) => {
      if (ended) return;
      ended = true;
      win.cancelAnimationFrame(frame);
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", end);
      grip.removeEventListener("pointercancel", end);
      grip.removeEventListener("lostpointercapture", end);
      for (const el of items) el.style.transform = el.style.transition = "";
      delete item.dataset.dragging;
      if (ev.type === "pointerup" && to !== from) drop.current(from, to);
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", end);
    grip.addEventListener("pointercancel", end);
    grip.addEventListener("lostpointercapture", end);
  };
}

/**
 * A row in a list that is switched on and off and put in order: a switch, then the row's text
 * as a button that opens it; in reorder mode a grip in the switch's place and up and down
 * buttons in the chevron's. The Patches and Sources screens' rows are both this.
 */
export function ReorderableRow({
  name,
  enabled,
  reordering,
  canUp,
  canDown,
  className,
  onToggle,
  onOpen,
  onMove,
  onGripDown,
  children,
}: {
  /** For the switch's and the move buttons' labels. */
  name: string;
  enabled: boolean;
  reordering: boolean;
  canUp: boolean;
  canDown: boolean;
  /** An extra class for the row, beside `dg-cm-patch`. */
  className?: string;
  onToggle: () => void;
  onOpen: () => void;
  onMove: (delta: -1 | 1) => void;
  /** Starts dragging the row by its grip: `useDragOrder`'s handler. */
  onGripDown?: (e: ReactPointerEvent<HTMLElement>) => void;
  /** The row's text. */
  children: ReactNode;
}): ReactNode {
  const cls = className ? `dg-cm-patch ${className}` : "dg-cm-patch";
  if (reordering)
    return (
      <div className={cls} data-enabled={enabled} data-reordering>
        <span className="dg-cm-grip" aria-hidden="true" onPointerDown={onGripDown}>
          <Icon name="grip-vertical" />
        </span>
        {children}
        <button className="dg-cm-move dg-cm-icon-button" aria-label={`Move ${name} up`} disabled={!canUp} onClick={() => onMove(-1)}>
          <Icon name="chevron-up" />
        </button>
        <button className="dg-cm-move dg-cm-icon-button" aria-label={`Move ${name} down`} disabled={!canDown} onClick={() => onMove(1)}>
          <Icon name="chevron-down" />
        </button>
      </div>
    );
  return (
    <div className={cls} data-enabled={enabled}>
      <Switch on={enabled} label={`${enabled ? "Turn off" : "Turn on"} ${name}`} onToggle={onToggle} />
      <button className="dg-cm-patch-open dg-cm-icon-button" onClick={onOpen}>
        {children}
        <Icon name="chevron-right" />
      </button>
    </div>
  );
}

/**
 * A card that says something about the thing a detail screen shows, in a state's colour: an
 * error, missing, new, entries shared with another source, stale edits. A title with the
 * state's icon, what to know, and whatever the caller puts under it (an action, chips).
 */
export function StatusCard({ state, icon, title, children }: { state: string; icon: string; title: ReactNode; children?: ReactNode }): ReactNode {
  return (
    <section className="dg-cm-notice" data-state={state}>
      <h3 className="dg-cm-notice-title">
        <Icon name={icon} />
        {title}
      </h3>
      {children}
    </section>
  );
}

/**
 * A menu in a box under its button, over the page. A tap outside or Escape closes it; both are
 * listened for on the screen's own document, since Obsidian can open settings, and the content
 * manager with them, in a window of their own.
 */
export function AnchoredMenu({ open, onOpenChange, button, children }: { open: boolean; onOpenChange: (open: boolean) => void; button: ReactNode; children: ReactNode }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const change = useRef(onOpenChange);
  change.current = onOpenChange;
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) change.current(false);
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      change.current(false);
    };
    const doc = ref.current?.ownerDocument ?? document;
    doc.addEventListener("pointerdown", away, true);
    doc.addEventListener("keydown", escape, true);
    return () => {
      doc.removeEventListener("pointerdown", away, true);
      doc.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  return (
    <div className="dg-cm-menu-anchor" ref={ref}>
      {button}
      {open && (
        <div className="dg-cm-menu" role="menu">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * A group with a header that folds it (the chevron, the name, a count and an icon slot) and a
 * checkbox on the right that acts on the whole group. The body is the caller's.
 */
export function CollapsibleGroup({
  label,
  count,
  icons,
  open,
  onOpenChange,
  check,
  anchor,
  children,
}: {
  label: string;
  count?: string;
  icons?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The group's own checkbox, drawn at the right of the header. */
  check?: ReactNode;
  /** What finds the group to scroll it into view (`data-anchor`). */
  anchor?: string;
  children: ReactNode;
}): ReactNode {
  return (
    <section className="dg-cm-group" data-open={open} data-anchor={anchor}>
      <header className="dg-cm-group-head">
        <button className="dg-cm-group-toggle dg-cm-icon-button" aria-expanded={open} onClick={() => onOpenChange(!open)}>
          <Icon name="chevron-right" className="dg-cm-chevron" />
          <span className="dg-cm-group-name">{label}</span>
          {count && <span className="dg-cm-group-count">{count}</span>}
          {icons}
        </button>
        {check}
      </header>
      {open && <div className="dg-cm-group-body">{children}</div>}
    </section>
  );
}

/**
 * A card that comes and goes over a screen. `sheet` rises from the bottom of `host` over a
 * scrim and is dragged down to close; `popover` is portalled to the body (every box here is a
 * scroll container that would clip it) and placed beside `anchor`. Either closes on a tap
 * outside, on Escape, and on a phone's back.
 *
 * `doc` is the document the screen is drawn in, which isn't always the plugin's: Obsidian can
 * open its settings, and so the content manager, in a window of their own.
 */
export function Transient({
  mode,
  anchor,
  doc,
  labelledBy,
  onClose,
  children,
}: {
  mode: "sheet" | "popover";
  anchor?: DOMRect;
  doc: Document;
  labelledBy?: string;
  onClose: () => void;
  children: ReactNode;
}): ReactNode {
  const shell = useShell();
  const close = useRef(onClose);
  close.current = onClose;
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => shell.claimBack(() => close.current()), [shell]);
  useEffect(() => {
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      e.preventDefault();
      close.current();
    };
    doc.addEventListener("keydown", escape, true);
    return () => doc.removeEventListener("keydown", escape, true);
  }, [doc]);
  useEffect(() => panel.current?.focus({ preventScroll: true }), []);

  if (mode === "popover") return createPortal(<Popover anchor={anchor} panel={panel} labelledBy={labelledBy} onClose={() => close.current()}>{children}</Popover>, doc.body);
  return (
    <div className="dg-cm-transient">
      <div className="dg-cm-scrim" onClick={() => close.current()} />
      <DraggableSheet panel={panel} labelledBy={labelledBy} onClose={() => close.current()}>
        {children}
      </DraggableSheet>
    </div>
  );
}

/** How far a sheet is dragged down before letting go closes it. */
const DISMISS_DRAG = 80;

function DraggableSheet({ panel, labelledBy, onClose, children }: { panel: RefObject<HTMLDivElement | null>; labelledBy?: string; onClose: () => void; children: ReactNode }): ReactNode {
  const [drag, setDrag] = useState(0);
  const start = useRef<number | undefined>(undefined);
  const style: CSSProperties | undefined = drag ? { transform: `translateY(${drag}px)`, transition: "none" } : undefined;
  return (
    <div className="dg-cm-sheet" role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1} ref={panel} style={style}>
      <div
        className="dg-cm-sheet-grip"
        onPointerDown={(e) => {
          start.current = e.clientY;
          e.currentTarget.setPointerCapture?.(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (start.current !== undefined) setDrag(Math.max(0, e.clientY - start.current));
        }}
        onPointerUp={() => {
          start.current = undefined;
          if (drag > DISMISS_DRAG) onClose();
          else setDrag(0);
        }}
        onPointerCancel={() => {
          start.current = undefined;
          setDrag(0);
        }}
      >
        <span className="dg-cm-sheet-handle" />
      </div>
      {children}
    </div>
  );
}

/** The gap kept between a popover and the window's edge. */
const EDGE = 8;

function Popover({ anchor, panel, labelledBy, onClose, children }: { anchor?: DOMRect; panel: RefObject<HTMLDivElement | null>; labelledBy?: string; onClose: () => void; children: ReactNode }): ReactNode {
  const [place, setPlace] = useState<{ top: number; left: number }>();
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const { width, height } = el.getBoundingClientRect();
    const win = el.ownerDocument.defaultView ?? window;
    const vw = win.innerWidth;
    const vh = win.innerHeight;
    const a = anchor ?? new DOMRect(vw / 2, vh / 2, 0, 0);
    // Under the row if it fits, over it if not, and inside the window either way.
    const below = a.bottom + EDGE;
    const top = below + height <= vh - EDGE ? below : Math.max(EDGE, a.top - EDGE - height);
    const left = Math.min(Math.max(EDGE, a.left + a.width / 2 - width / 2), vw - EDGE - width);
    setPlace({ top, left });
  }, [anchor, panel]);
  return (
    <div className="dragonglass dg-cm-portal">
      <div className="dg-cm-popover-catcher" onPointerDown={onClose} />
      <div
        className="dg-cm-popover"
        role="dialog"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        ref={panel}
        style={place ? { top: place.top, left: place.left } : { visibility: "hidden" }}
      >
        {children}
      </div>
    </div>
  );
}

/** Whether the element is at least `width` wide, followed as it resizes. False in a static render. */
export function useWiderThan(ref: RefObject<HTMLElement | null>, width: number): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, width]);
  return wide;
}
