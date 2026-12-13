/**
 * The screens a content manager screen pushes over itself: a section's Edit screen, a source's
 * detail, a location's versions. Each screen keeps its own record of what is pushed, as before;
 * `Pushed` decides where that is drawn.
 *
 * In place (the modal over the settings, a character's `sources.5e`), the top screen is drawn
 * instead of the one that pushed it, and each pushed screen is one step back on a phone.
 *
 * In sheets (the builder's Sources tab, `inSheets` on the overview), each pushed screen is a
 * sheet layer opened from the one that pushed it, so on the desktop they stack in the sidebar
 * and the panel's trail is their breadcrumbs. A pushed screen opened from inside a layer goes
 * on top of that layer; one opened from the page replaces whatever the sidebar had open.
 *
 * A layer's body is drawn by the sheet host, not by the screen that pushed it, so it can't
 * take that screen's props: what each layer draws is read from a `LiveValue` the pusher writes
 * on every render, and the layer redraws from it then.
 */

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useShell } from "../narrow/platform";
import { useInLayer, useSheet } from "../narrow/sheet";

export interface PushedScreen {
  /** Which screen this is: a new key in the same place is a new screen, not this one redrawn. */
  key: string;
  /** Its name in the sidebar's trail. */
  title: string;
  render: () => ReactNode;
}

/** On the page: whether the overview's pushed screens open in sheets. Inside a layer they always do. */
export const InSheetsContext = createContext(false);

interface Pushing {
  screens: readonly PushedScreen[];
  /** Keep the first `depth` screens and close the rest. */
  pop: (depth: number) => void;
}

export function Pushed({ screens, onPop, children }: { screens: readonly PushedScreen[]; onPop: (depth: number) => void; children: ReactNode }): ReactNode {
  const inLayer = useInLayer();
  const inSheets = useContext(InSheetsContext) || inLayer;
  const live = useLive<Pushing>({ screens, pop: onPop });
  const shell = useShell();
  const depth = inSheets ? 0 : screens.length;

  // In place, each pushed screen is one step back, on a phone's back button as well as its arrow.
  // A sheet layer claims back for itself.
  useEffect(() => (depth ? shell.claimBack(() => live.get().pop(depth - 1)) : undefined), [depth, shell, live]);

  if (!inSheets) return screens.length ? screens[screens.length - 1].render() : children;
  return (
    <>
      {children}
      <Layer live={live} at={0} />
    </>
  );
}

/**
 * Keeps the sheet for `screens[at]` open, opened from wherever this is drawn: the page, or the
 * layer under it. The layer for the screen above is drawn inside this one's body, so it opens
 * on top of it.
 */
function Layer({ live, at }: { live: LiveValue<Pushing>; at: number }): ReactNode {
  const { screens } = useLiveValue(live);
  const sheet = useSheet();
  const key = screens[at]?.key;
  const shown = useRef<string | undefined>(undefined);
  // Set while this closes its own sheet, so the close isn't taken for the reader going back.
  const closing = useRef(false);

  const close = (): void => {
    closing.current = true;
    sheet.close();
    closing.current = false;
  };

  useEffect(() => {
    if (key === shown.current) return;
    if (shown.current !== undefined) close();
    shown.current = key;
    const screen = live.get().screens[at];
    if (!screen) return;
    sheet.open({
      title: <LiveTitle live={live} at={at} fallback={screen.title} />,
      body: () => <LayerBody live={live} at={at} />,
      tall: true,
      headless: true,
      onClose: () => {
        if (closing.current) return;
        shown.current = undefined;
        live.get().pop(at);
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  // Whatever pushed it has gone, so the screen has nothing to draw from.
  useEffect(
    () => () => {
      close();
      shown.current = undefined;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  return null;
}

function LayerBody({ live, at }: { live: LiveValue<Pushing>; at: number }): ReactNode {
  const { screens } = useLiveValue(live);
  const screen = screens[at];
  if (!screen) return null;
  return (
    <>
      {screen.render()}
      <Layer live={live} at={at + 1} />
    </>
  );
}

/** A screen's title as it is now: a patch renamed in its detail is renamed in the trail. */
function LiveTitle({ live, at, fallback }: { live: LiveValue<Pushing>; at: number; fallback: string }): ReactNode {
  return useLiveValue(live).screens[at]?.title ?? fallback;
}

// -- a value written on every render, read from elsewhere in the tree -------------

class LiveValue<T> {
  private listeners = new Set<() => void>();
  constructor(private value: T) {}
  get = (): T => this.value;
  set(value: T): void {
    this.value = value;
    for (const listener of this.listeners) listener();
  }
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

/** A handle that always holds what this component last rendered with. */
function useLive<T>(value: T): LiveValue<T> {
  const [live] = useState(() => new LiveValue(value));
  useLayoutEffect(() => live.set(value));
  return live;
}

function useLiveValue<T>(live: LiveValue<T>): T {
  return useSyncExternalStore(live.subscribe, live.get, live.get);
}
