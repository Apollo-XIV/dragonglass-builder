/**
 * Toasts (spec 3.5). They slide in from the top, below Obsidian's title bar: a
 * bottom toast would collide with the floating toolbar and with an open sheet.
 *
 * No action buttons. Undo for a spent resource lives in the resource menu
 * instead, where the number itself can be put back.
 *
 * Every toast is also recorded in the character's log, and while the message log
 * is open a toast arrives there instead of up here (`ui/message-log.tsx`).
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
import { StoreContext } from "../context";
import { UI } from "./constants";

export interface ToastSpec {
  /** Small line: "Athletics check", "Rage". */
  label: ReactNode;
  /** The dice themselves: "d20 17 + 5", or both dice under advantage. */
  detail?: ReactNode;
  /** Shown large on the right. */
  total?: ReactNode;
  /** A natural 20 or natural 1 gets a coloured tag. */
  tag?: { text: string; tone: "crit" | "fumble" | "warn" };
}

interface ToastController {
  show: (spec: ToastSpec) => void;
}

const ToastContext = createContext<ToastController>({ show: () => {} });

export function useToast(): ToastController {
  return useContext(ToastContext);
}

/** Whether the message log is open: UI state only, never saved. */
export interface MessageLogState {
  open: boolean;
  setOpen: (open: boolean) => void;
}

const MessageLogContext = createContext<MessageLogState>({ open: false, setOpen: () => {} });

export function useMessageLog(): MessageLogState {
  return useContext(MessageLogContext);
}

/** A toast's text, tag and total: the live toast and a log entry are both drawn by this. */
export function ToastBody({ spec }: { spec: ToastSpec }): ReactNode {
  return (
    <>
      <span className="dg-toast-text">
        <span className="dg-toast-label">{spec.label}</span>
        {spec.detail ? <span className="dg-toast-detail">{spec.detail}</span> : null}
      </span>
      {spec.tag ? <span className={`dg-toast-tag is-${spec.tag.tone}`}>{spec.tag.text}</span> : null}
      {spec.total !== undefined ? <span className="dg-toast-total">{spec.total}</span> : null}
    </>
  );
}

export function ToastHost({ children }: { children: ReactNode }): ReactNode {
  const [toast, setToast] = useState<{ spec: ToastSpec; key: number } | undefined>();
  const timer = useRef(0);
  // Optional, so a host outside a character still shows toasts; it just keeps no history.
  const store = useContext(StoreContext);
  const [logOpen, setLogOpen] = useState(false);
  // Read by `show`, which is memoised and must not change identity when the log opens.
  const logOpenRef = useRef(false);
  logOpenRef.current = logOpen;

  const dismiss = useCallback((): void => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = 0;
    setToast(undefined);
  }, []);

  const controller = useMemo<ToastController>(
    () => ({
      show: (spec) => {
        store?.toasts.record(spec);
        // The open log is where it lands, as its newest entry.
        if (logOpenRef.current && store) return;
        if (timer.current) window.clearTimeout(timer.current);
        // A new key restarts the slide-in, so a second roll reads as a new toast
        // rather than a number changing in place.
        setToast({ spec, key: Date.now() });
        timer.current = window.setTimeout(() => setToast(undefined), UI.toastDuration);
      },
    }),
    [store],
  );

  const setOpen = useCallback(
    (open: boolean): void => {
      // A toast still up when the log opens would be in two places at once.
      if (open) dismiss();
      setLogOpen(open);
    },
    [dismiss],
  );
  const log = useMemo<MessageLogState>(() => ({ open: logOpen, setOpen }), [logOpen, setOpen]);

  useEffect(() => () => void (timer.current && window.clearTimeout(timer.current)), []);

  return (
    <ToastContext.Provider value={controller}>
      <MessageLogContext.Provider value={log}>
        {children}
        {toast ? (
          <div className="dg-toast-layer">
            <button key={toast.key} className="dg-toast" onClick={dismiss} aria-live="polite">
              <ToastBody spec={toast.spec} />
            </button>
          </div>
        ) : null}
      </MessageLogContext.Provider>
    </ToastContext.Provider>
  );
}
