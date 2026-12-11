/**
 * Pieces the content manager's screens share: a header badge, a tri-state checkbox, a group
 * that folds, and a transient card over the screen (a sheet on a phone, a popover beside the
 * row on a wider screen).
 */

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../components";
import { useShell } from "../narrow/platform";
import type { TriState } from "./sourcebooks";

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
  children,
}: {
  label: string;
  count?: string;
  icons?: ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The group's own checkbox, drawn at the right of the header. */
  check?: ReactNode;
  children: ReactNode;
}): ReactNode {
  return (
    <section className="dg-cm-group" data-open={open}>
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
