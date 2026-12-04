/**
 * The shell boundary (spec 8.7). The narrow UI needs a few things only the host
 * app can do — vibrate, set the view title, know whether it is on a phone — and
 * none of them should put an `obsidian` import in a component. They arrive
 * through this interface instead, which also keeps the UI renderable in tests.
 */

import { createContext, useContext, useEffect, useRef, useState, type RefObject } from "react";
import { NO_DRAFTS, type DraftStore } from "../builder/drafts";

export interface Haptics {
  /** Milliseconds. A no-op where the platform has no vibration API. */
  buzz(ms: number): void;
}

/**
 * Small per-device preferences the UI remembers for itself: a side panel's width and
 * whether it is tucked away. Not settings — nobody chooses them in a tab, and a laptop
 * and a big monitor want different answers — so they never reach the synced data file.
 */
export interface Prefs {
  get<T>(key: string): T | undefined;
  set(key: string, value: unknown): void;
}

/** Remembers for as long as the plugin is loaded, which is what tests and a shell-less render get. */
export function memoryPrefs(): Prefs {
  const values = new Map<string, unknown>();
  return {
    get: <T>(key: string) => values.get(key) as T | undefined,
    set: (key, value) => void values.set(key, value),
  };
}

export interface Shell {
  haptics: Haptics;
  prefs: Prefs;
  /** Where builder drafts are kept, outside the character's files (spec 7.9). */
  drafts: DraftStore;
  /** Updates the view's title, which carries the HUD (spec 2.2). */
  setTitle(text: string): void;
  /** Opens this character's sheet, which is where Finish goes (spec 7.10). */
  openSheet(): void;
  /** Lets the shell adjust the container the layout lives in: the narrow layout
   * owns its own scrolling, so the view's element must stop scrolling. */
  setLayout(mode: "narrow" | "desktop"): void;
  /** Makes the platform's back gesture call `onBack` instead of leaving, until
   * the returned release is called. Claims stack, the latest taken first. */
  claimBack(onBack: () => void): () => void;
  /** Puts an item in the view's own ⋮ menu, until the returned release is called. */
  addMenuItem(item: MenuItem): () => void;
}

export interface MenuItem {
  title: string;
  icon: string;
  run: () => void;
}

/** `navigator.vibrate` is Android-only; everywhere else this does nothing. */
export function createHaptics(enabled: () => boolean): Haptics {
  const vibrate = typeof navigator !== "undefined" ? navigator.vibrate?.bind(navigator) : undefined;
  return {
    buzz(ms: number): void {
      // Every haptic in the UI has a visual counterpart, so dropping it silently
      // here costs nothing but the feel.
      if (!vibrate || !enabled()) return;
      try {
        vibrate(ms);
      } catch {
        // Some Android webviews throw if vibration is blocked by policy.
      }
    },
  };
}

export const NO_HAPTICS: Haptics = { buzz: () => {} };

export const ShellContext = createContext<Shell>({
  haptics: NO_HAPTICS,
  prefs: memoryPrefs(),
  drafts: NO_DRAFTS,
  setTitle: () => {},
  setLayout: () => {},
  openSheet: () => {},
  claimBack: () => () => {},
  addMenuItem: () => () => {},
});

export function useShell(): Shell {
  return useContext(ShellContext);
}

export function useHaptics(): Haptics {
  return useContext(ShellContext).haptics;
}

/**
 * Keeps an item in the view's ⋮ menu for as long as the component is mounted. `run`
 * is read when the item is picked, so it may close over anything.
 */
export function useMenuItem(title: string, icon: string, run: () => void): void {
  const shell = useShell();
  const latest = useRef(run);
  latest.current = run;
  useEffect(() => shell.addMenuItem({ title, icon, run: () => latest.current() }), [shell, title, icon]);
}

/**
 * Claims the back gesture (`Shell.claimBack`) for as long as the component is
 * mounted, and returns whether a field inside `ref` is being typed in. The claim
 * is a hidden modal on a phone, and a field cannot keep focus while it is open:
 * it is let go while one is being typed in, and the keyboard's own back closes
 * the keyboard first, so nothing is lost. It is taken again once focus leaves.
 */
export function useBackClaim(ref: RefObject<HTMLElement | null>, onBack: () => void): boolean {
  const shell = useShell();
  const [typing, setTyping] = useState(false);
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    const el = ref.current;
    const claim = (): (() => void) => shell.claimBack(() => back.current());
    let release: (() => void) | undefined = claim();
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
        release ??= claim();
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
  }, [shell, ref]);
  return typing;
}
