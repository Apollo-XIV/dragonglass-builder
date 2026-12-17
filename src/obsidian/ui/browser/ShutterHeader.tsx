/**
 * The shutter header (docs/specs/content-browser-landing-spec.md): the landing and the bar on
 * every other page are one component in different states, so going between pages moves one
 * object rather than loading a page.
 *
 * - **Open**, on the landing: the title, the search box and the tiles, in the page flow.
 * - **Bar**, everywhere else: one 56px bar tinted for the current category. On a desktop it
 *   carries every category as a chip and a compact search field; on a phone, the current
 *   category, a search button and a chevron.
 * - **Peek**, a phone's chevron pressed: the category list hangs from the bar over a dimmed
 *   page, never moving the list beneath it. It is the bar's own state, not the route's.
 *
 * Open rolls up into Bar (and back) by animating the two regions' heights together, which
 * reveals the page underneath as the header rolls up. Reduced motion swaps them instantly
 * (styles.css).
 */

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { Route } from "../../../core/browser/route";
import { createPortal } from "react-dom";
import { Icon } from "../components";
import { CompactTile, LandingContent, tilesOf, tint, type TileTarget } from "./Landing";
import type { BarTarget, Landing } from "./model";
import { useBrowserNav, useDebounced } from "./parts";

export function ShutterHeader({
  route,
  model,
  bar,
  autoFocus,
  openContentManagement,
  onPick,
}: {
  route: Route;
  model: Landing;
  bar: BarTarget;
  autoFocus: boolean;
  openContentManagement: () => void;
  /** A tile or chip chosen: pushed from the landing, replacing the list from the bar. */
  onPick: (target: TileTarget, from: "landing" | "bar") => void;
}): ReactNode {
  const nav = useBrowserNav();
  const open = route.type === "landing";

  // The open region's height, so it can roll to and from nothing.
  const inner = useRef<HTMLDivElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const measure = () => setHeight(el.scrollHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  // A rolled-up region is out of reach, by keyboard and screen reader alike.
  useEffect(() => {
    if (region.current) region.current.inert = !open;
  }, [open]);

  return (
    <>
      <div className="dg-browser-bar-wrap dg-browser-tinted" style={tint(bar.tint)} data-open={open ? undefined : "true"} aria-hidden={open ? "true" : undefined}>
        {open ? null : nav.layout === "desktop" ? <DesktopBar route={route} bar={bar} model={model} onPick={(t) => onPick(t, "bar")} /> : <PhoneBar route={route} bar={bar} model={model} onPick={(t) => onPick(t, "bar")} />}
      </div>
      <div
        ref={region}
        className="dg-browser-open"
        data-open={open ? "true" : undefined}
        style={{ maxHeight: open ? (height === undefined ? "none" : `${height}px`) : 0 }}
      >
        <div ref={inner}>
          <LandingContent model={model} onPick={(t) => onPick(t, "landing")} autoFocus={autoFocus && open} openContentManagement={openContentManagement} />
        </div>
      </div>
    </>
  );
}

function isCurrent(tile: TileTarget, route: Route, bar: BarTarget): boolean {
  if (tile === "kinds") return route.type === "kinds" || (route.type === "results" && !bar.category);
  return bar.category?.key === tile.category;
}

function BackButton(): ReactNode {
  const nav = useBrowserNav();
  return (
    <button className="dg-browser-icon-button" onClick={nav.back} disabled={!nav.back}>
      <Icon name="chevron-left" />
      <span className="dg-sr-only">Back</span>
    </button>
  );
}

/** The bar's search box: its text is the search route's, typed changes settle after the debounce. */
function BarSearch({ route, autoFocus, onCancel }: { route: Route; autoFocus: boolean; onCancel?: () => void }): ReactNode {
  const nav = useBrowserNav();
  const text = route.type === "search" ? route.text : "";
  const [value, setValue] = useState(text);
  const sent = useRef(text);
  const input = useRef<HTMLInputElement>(null);
  const send = (next: string) => {
    sent.current = next;
    nav.search(next);
  };
  useDebounced(value, text, send);
  // A search set from elsewhere (the landing's box, `openContentBrowser`, back) shows here.
  useEffect(() => {
    if (text !== sent.current) setValue((sent.current = text));
  }, [text]);
  useEffect(() => {
    if (autoFocus) {
      const el = input.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    }
  }, [autoFocus]);

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    setValue("");
    if (route.type === "search") send("");
    onCancel?.();
  };

  return (
    <label className="dg-browser-bar-search">
      <Icon name="search" className="dg-browser-search-icon" />
      <input
        ref={input}
        type="search"
        placeholder="Search everything"
        aria-label="Search everything"
        value={value}
        enterKeyHint="search"
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={onKeyDown}
      />
    </label>
  );
}

function DesktopBar({ route, bar, model, onPick }: { route: Route; bar: BarTarget; model: Landing; onPick: (t: TileTarget) => void }): ReactNode {
  return (
    <div className="dg-browser-bar">
      <BackButton />
      <div className="dg-browser-bar-chips" role="list">
        {tilesOf(model).map((tile) => {
          const current = isCurrent(tile.target, route, bar);
          return (
            <button
              key={tile.key}
              role="listitem"
              className={current ? "dg-browser-bar-chip dg-browser-tinted is-current" : "dg-browser-bar-chip dg-browser-tinted"}
              style={tint(tile.tint)}
              aria-current={current ? "true" : undefined}
              onClick={() => onPick(tile.target)}
            >
              <Icon name={tile.icon} />
              {tile.label}
            </button>
          );
        })}
      </div>
      <BarSearch route={route} autoFocus={route.type === "search"} />
    </div>
  );
}

function PhoneBar({ route, bar, model, onPick }: { route: Route; bar: BarTarget; model: Landing; onPick: (t: TileTarget) => void }): ReactNode {
  const nav = useBrowserNav();
  const [searching, setSearching] = useState(false);
  const [peek, setPeek] = useState(false);
  const chevron = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const inSearch = route.type === "search" || searching;

  // Choosing something, or opening the reader, closes the list; so does starting a search.
  const selected = route.type === "results" || route.type === "search" ? route.selected : undefined;
  const routeKey = JSON.stringify([route.type, route.type === "results" ? route.target : null]);
  useEffect(() => setPeek(false), [routeKey, selected, inSearch]);
  useEffect(() => {
    if (route.type !== "search") return;
    setSearching(false);
  }, [route.type]);

  // Focus goes into the list as it opens and back to the chevron as it closes.
  const wasOpen = useRef(false);
  useEffect(() => {
    // Closed, the list is out of reach while it rolls away.
    if (list.current) list.current.inert = !peek;
    // Without scrolling: focusing a tile in a list still opening would scroll the clip to it.
    if (peek) list.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    else if (wasOpen.current) chevron.current?.focus();
    wasOpen.current = peek;
  }, [peek]);
  useEffect(() => {
    if (!peek) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setPeek(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [peek]);

  if (inSearch)
    return (
      <div className="dg-browser-bar">
        <BackButton />
        <BarSearch route={route} autoFocus onCancel={() => setSearching(false)} />
        <button
          className="dg-browser-text-button"
          onClick={() => {
            setSearching(false);
            if (route.type === "search") nav.search("");
          }}
        >
          Cancel
        </button>
      </div>
    );

  return (
    <>
      <div className="dg-browser-bar">
        <BackButton />
        <span className="dg-browser-bar-current">
          <span className="dg-browser-bar-icon">
            <Icon name={bar.icon} />
          </span>
          <span className="dg-browser-bar-label">{bar.label}</span>
        </span>
        <button className="dg-browser-icon-button" onClick={() => setSearching(true)}>
          <Icon name="search" />
          <span className="dg-sr-only">Search</span>
        </button>
        <button ref={chevron} className={peek ? "dg-browser-icon-button dg-browser-chevron is-open" : "dg-browser-icon-button dg-browser-chevron"} aria-expanded={peek} onClick={() => setPeek(!peek)}>
          <Icon name="chevron-down" />
          <span className="dg-sr-only">Switch category</span>
        </button>
      </div>
      {nav.overlay
        ? createPortal(
            <>
              <div className={peek ? "dg-browser-peek-scrim is-open" : "dg-browser-peek-scrim"} onClick={() => setPeek(false)} />
              <div ref={list} className={peek ? "dg-browser-peek dg-browser-tinted is-open" : "dg-browser-peek dg-browser-tinted"} style={tint(bar.tint)}>
                <div className="dg-browser-peek-clip">
                  <div className="dg-browser-peek-tiles">
                    {tilesOf(model).map((tile) => (
                      <CompactTile
                        key={tile.key}
                        tile={tile}
                        current={isCurrent(tile.target, route, bar)}
                        onPick={() => {
                          setPeek(false);
                          onPick(tile.target);
                        }}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </>,
            nav.overlay,
          )
        : null}
    </>
  );
}
