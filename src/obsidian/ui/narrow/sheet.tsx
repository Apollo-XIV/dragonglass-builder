/**
 * The bottom sheet (spec 3.3). One component, several content types: a roll
 * breakdown, a feature's text, a resource menu, a choice list. Callers supply the
 * body; the host owns the scrim, the rise, the swipe-down and the height cap.
 *
 * The body is a render function rather than an element so that a sheet left open
 * — the resource menu, which deliberately stays up while you spend uses — redraws
 * from the store along with the screen behind it.
 *
 * Sheets stack. One opened from inside a sheet (holding a picker's option to
 * read it) goes on top of that sheet, and dismissing it goes back to the one
 * below, which stayed mounted and kept its selection, search and scroll. One
 * opened from the page replaces the whole stack. `close` closes the sheet its
 * own `useSheet` opened, with whatever is on top of it, so a picker that closes
 * itself after a pick never takes the confirmation that pick opened with it.
 *
 * Each open layer claims the phone's back gesture, so back closes the top sheet
 * and goes back to the one below rather than leaving the app.
 *
 * A host can be `docked` instead: it keeps the same stack, but draws nothing over
 * the page, and a `useDockedSheets` reader — the desktop sheet's side panel —
 * shows the top layer beside it, with a way back to the one below. Callers can't
 * tell the difference; `useSheet` is the same either way.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { UI } from "./constants";
import { useShell } from "./platform";
import { closeLayer, pushLayer, type Layer } from "./sheet-stack";

export interface SheetSpec {
  title: ReactNode;
  /** Small line under the title: roll kind, "Wizard 1 · Class feature", "2 of 4 chosen". */
  subtitle?: ReactNode;
  body: () => ReactNode;
  /** Buttons pinned below the body: Roll / Advantage, Use one / Restore all, Done. */
  actions?: () => ReactNode;
  /**
   * A picker or a form: opens at a fixed, nearly full height, so the sheet has room for a list
   * and does not jump as a search narrows it. A reading stays the height of what it says.
   */
  tall?: boolean;
  /**
   * A decision to make before going on — a confirmation. Where sheets open in a panel
   * beside the page (`SheetHost docked`), this one is still a dialog over it, so the
   * page can't be changed under it. Elsewhere it changes nothing.
   */
  modal?: boolean;
  /** Called when the sheet goes away by any route: a button, the scrim, Escape, a swipe. */
  onClose?: () => void;
}

interface SheetController {
  open: (spec: SheetSpec) => void;
  close: () => void;
}

/**
 * Where a sheet is opened from. Sheets stack on the layer they are opened from; a docked
 * host keeps two stacks, so a dialog opened from a docked layer leaves that layer be.
 */
type Where = "page" | "layer" | "dock" | "modal";

interface HostContext {
  where: Where;
  /** The layer this context sits in: -1 on the page, 0 inside the bottom sheet. */
  depth: number;
  push: (where: Where, depth: number, spec: SheetSpec) => number;
  close: (id: number) => void;
}

const SheetContext = createContext<HostContext>({ where: "page", depth: -1, push: () => 0, close: () => {} });

/** Whether this is drawn in a docked host's panel, which has its own close and its own way back. */
export function useInDock(): boolean {
  return useContext(SheetContext).where === "dock";
}

export interface DockedSheets {
  layers: Layer<SheetSpec>[];
  close: HostContext["close"];
}

const DockContext = createContext<DockedSheets>({ layers: [], close: () => {} });

/** The stack a docked host holds, for whatever draws it. */
export function useDockedSheets(): DockedSheets {
  return useContext(DockContext);
}

const PushContext = createContext<HostContext["push"]>(() => 0);

/** Inside a docked layer: the host context that layer's own `useSheet` calls push from. */
export function DockedLayerContext({ depth, children }: { depth: number; children: ReactNode }): ReactNode {
  const push = useContext(PushContext);
  const { close } = useContext(DockContext);
  const context = useMemo<HostContext>(() => ({ where: "dock", depth, push, close }), [depth, push, close]);
  return <SheetContext.Provider value={context}>{children}</SheetContext.Provider>;
}

/** Opens a sheet, and closes the one it opened. Each call has its own. */
export function useSheet(): SheetController {
  const host = useContext(SheetContext);
  const mine = useRef<number | undefined>(undefined);
  return useMemo<SheetController>(
    () => ({
      open: (spec) => {
        mine.current = host.push(host.where, host.depth, spec);
      },
      close: () => {
        if (mine.current !== undefined) host.close(mine.current);
      },
    }),
    [host],
  );
}

/** Dragged this far down, a release dismisses rather than springing back. */
const DISMISS_DISTANCE = 80;

/** One stack of layers: a ref that is the truth, and the state that draws it. */
function useStack(): {
  ref: { current: Layer<SheetSpec>[] };
  layers: Layer<SheetSpec>[];
  settle: (next: Layer<SheetSpec>[], removed: Layer<SheetSpec>[]) => void;
} {
  // The ref is read and written synchronously: one tap can open a confirmation
  // and close the picker it came from before React renders.
  const ref = useRef<Layer<SheetSpec>[]>([]);
  const [layers, setLayers] = useState<Layer<SheetSpec>[]>([]);
  const settle = useCallback((next: Layer<SheetSpec>[], removed: Layer<SheetSpec>[]): void => {
    ref.current = next;
    setLayers(next);
    for (const layer of removed) layer.spec.onClose?.();
  }, []);
  return { ref, layers, settle };
}

/**
 * `docked`: sheets are drawn in a panel beside the page by a `SheetDock`, and only the
 * ones marked `modal` — a decision to make before going on — are dialogs over it. Those
 * keep a stack of their own, so a confirmation never takes the panel's layers with it.
 */
export function SheetHost({ children, docked = false }: { children: ReactNode; docked?: boolean }): ReactNode {
  const main = useStack();
  const modals = useStack();
  const nextId = useRef(1);

  const push = useCallback(
    (where: Where, depth: number, spec: SheetSpec): number => {
      const id = nextId.current++;
      // Undocked, everything is one stack of sheets, wherever it was opened from.
      const target = docked && spec.modal ? modals : main;
      const from = !docked ? depth : target === modals ? (where === "modal" ? depth : -1) : where === "dock" ? depth : -1;
      const { next, removed } = pushLayer(target.ref.current, from, { id, spec });
      target.settle(next, removed);
      return id;
    },
    [docked, main.settle, modals.settle], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const close = useCallback(
    (id: number): void => {
      for (const target of [modals, main]) {
        const { next, removed } = closeLayer(target.ref.current, id);
        if (removed.length) target.settle(next, removed);
      }
    },
    [main.settle, modals.settle], // eslint-disable-line react-hooks/exhaustive-deps
  );

  // Escape closes the top sheet, on desktop and with an attached keyboard: a dialog
  // before anything in the panel under it. One already handled closed it through the
  // layer's back claim.
  const open = main.layers.length + modals.layers.length > 0;
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent): void => {
      const top = modals.ref.current[modals.ref.current.length - 1] ?? main.ref.current[main.ref.current.length - 1];
      if (event.key === "Escape" && !event.defaultPrevented && top) close(top.id);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]); // eslint-disable-line react-hooks/exhaustive-deps

  const page = useMemo<HostContext>(() => ({ where: "page", depth: -1, push, close }), [push, close]);
  const dock = useMemo<DockedSheets>(() => ({ layers: main.layers, close }), [main.layers, close]);

  if (docked)
    return (
      <SheetContext.Provider value={page}>
        <PushContext.Provider value={push}>
          <DockContext.Provider value={dock}>{children}</DockContext.Provider>
        </PushContext.Provider>
        {modals.layers.map((layer, depth) => (
          <SheetLayer key={layer.id} layer={layer} where="modal" depth={depth} push={push} close={close} />
        ))}
      </SheetContext.Provider>
    );

  return (
    <SheetContext.Provider value={page}>
      {children}
      {main.layers.map((layer, depth) => (
        <SheetLayer key={layer.id} layer={layer} where="layer" depth={depth} push={push} close={close} />
      ))}
    </SheetContext.Provider>
  );
}

function SheetLayer({
  layer,
  where,
  depth,
  push,
  close,
}: {
  layer: Layer<SheetSpec>;
  where: Where;
  depth: number;
  push: HostContext["push"];
  close: HostContext["close"];
}): ReactNode {
  const spec = layer.spec;
  const [drag, setDrag] = useState(0);
  const pointer = useRef<{ id: number; y: number } | undefined>(undefined);
  // Whether the press now ending began on the scrim. Only such a press dismisses:
  // a hold that opened a shorter sheet over this one is released over the scrim,
  // and that release is not a request to close.
  const scrimPressed = useRef(false);
  const dismiss = (): void => close(layer.id);
  const shell = useShell();
  const layerRef = useRef<HTMLDivElement>(null);
  const [typing, setTyping] = useState(false);
  // Layers mount bottom first, so the claims stack in the same order as the sheets.
  // The claim is a hidden modal on a phone, and a field cannot keep focus while it is
  // open: it is let go while one is being typed in, and the keyboard's own back closes
  // the keyboard first, so nothing is lost. It is taken again once focus leaves.
  useEffect(() => {
    const el = layerRef.current;
    let release: (() => void) | undefined = shell.claimBack(() => close(layer.id));
    let retake: ReturnType<typeof setTimeout> | undefined;
    const isField = (t: EventTarget | null): t is HTMLElement =>
      t instanceof HTMLElement && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    const onIn = (event: FocusEvent): void => {
      if (!isField(event.target)) return;
      clearTimeout(retake);
      setTyping(true);
      if (!release) return;
      const field = event.target;
      release();
      release = undefined;
      // Closing the modal can take focus with it.
      requestAnimationFrame(() => {
        if (field.isConnected && field.ownerDocument.activeElement !== field) field.focus({ preventScroll: true });
      });
    };
    const onOut = (event: FocusEvent): void => {
      if (!isField(event.target) || isField(event.relatedTarget)) return;
      setTyping(false);
      clearTimeout(retake);
      retake = setTimeout(() => {
        release ??= shell.claimBack(() => close(layer.id));
      }, 0);
    };
    el?.addEventListener("focusin", onIn);
    el?.addEventListener("focusout", onOut);
    return () => {
      clearTimeout(retake);
      el?.removeEventListener("focusin", onIn);
      el?.removeEventListener("focusout", onOut);
      release?.();
    };
  }, [shell, close, layer.id]);
  const context = useMemo<HostContext>(() => ({ where, depth, push, close }), [where, depth, push, close]);

  return (
    <SheetContext.Provider value={context}>
      {/* `data-ignore-swipe`, as on the rail: swiping the sheet down to close it
          must not also pull down Obsidian's command palette. */}
      <div
        ref={layerRef}
        className={typing ? "dg-sheet-layer is-typing" : "dg-sheet-layer"}
        data-ignore-swipe="true"
      >
        {/* Closes on the click, the tap's last event, not on the press: a scrim
            gone at `pointerdown` leaves the release and the click to land on
            whatever is under it, and a tap meant to dismiss opens something. */}
        <div
          className="dg-sheet-scrim"
          onPointerDown={() => {
            scrimPressed.current = true;
          }}
          onClick={() => {
            const pressed = scrimPressed.current;
            scrimPressed.current = false;
            if (pressed) dismiss();
          }}
        />
        <div
          className={spec.tall ? "dg-bottom-sheet is-tall" : "dg-bottom-sheet"}
          role="dialog"
          aria-modal="true"
          style={{
            // A tall sheet's height is the stylesheet's, so a desktop dialog can size its own.
            maxHeight: spec.tall ? undefined : `${UI.sheetMaxHeightPercent}%`,
            transform: drag ? `translateY(${drag}px)` : undefined,
            transition: pointer.current ? "none" : undefined,
          }}
        >
          <div
            className="dg-sheet-grip"
            onPointerDown={(event) => {
              pointer.current = { id: event.pointerId, y: event.clientY };
            }}
            onPointerMove={(event) => {
              if (pointer.current?.id !== event.pointerId) return;
              // Upward drags do nothing: the sheet has no expanded state.
              setDrag(Math.max(0, event.clientY - pointer.current.y));
            }}
            onPointerUp={() => {
              const dragged = drag;
              pointer.current = undefined;
              if (dragged > DISMISS_DISTANCE) dismiss();
              else setDrag(0);
            }}
            onPointerCancel={() => {
              pointer.current = undefined;
              setDrag(0);
            }}
          >
            <span className="dg-sheet-handle" />
          </div>
          <header className="dg-sheet-head">
            <h3>{spec.title}</h3>
            {spec.subtitle ? <p className="dg-sheet-subtitle">{spec.subtitle}</p> : null}
          </header>
          <div className="dg-sheet-body">{spec.body()}</div>
          {spec.actions ? <footer className="dg-sheet-actions">{spec.actions()}</footer> : null}
        </div>
      </div>
    </SheetContext.Provider>
  );
}
