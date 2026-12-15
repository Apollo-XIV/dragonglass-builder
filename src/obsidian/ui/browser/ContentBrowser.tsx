/**
 * The content browser (docs/specs/content-browser-landing-spec.md): the shutter header over
 * the page, and the reader. Where it is is a stack of routes (`core/browser/route.ts`) the
 * view owns and saves; this draws the top one and hands back the next stack.
 *
 * The layout comes from `useLayoutMode`, which measures the view's own width, so a narrow tab
 * on a desktop gets the phone's. The reader reuses the builder's sheet system: on a desktop
 * the docked host's base pane in the sheet and builder's own side panel beside the list
 * (resized, tucked away and remembered the same way), its header carrying Open in new tab and
 * Edit; on a phone a bottom sheet from `useSheet`.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { canPop, pop, push, replace, select, selectedOf, setSearch, top, withScroll, type Route, type RouteStack } from "../../../core/browser/route";
import { usePlugin } from "../context";
import { SheetDock } from "../desktop/sheet-dock";
import { SidePanel, useSidePanel } from "../desktop/side-panel";
import { useLayoutMode, type LayoutMode } from "../narrow/layout-mode";
import { useBackClaim } from "../narrow/platform";
import { SheetHost } from "../narrow/sheet";
import { KindsList } from "./KindsList";
import { tint, type TileTarget } from "./Landing";
import { barTarget, landing } from "./model";
import { BrowserNavContext, useVaultCatalog, type BrowserNav } from "./parts";
import { ReaderActions, ReaderPane, ReaderSheet } from "./reader";
import { Results } from "./Results";
import { Search } from "./Search";
import { ShutterHeader } from "./ShutterHeader";

/** How wide the list wants to be beside the reader, in px; narrower and the reader floats over it. */
const BROWSER_MAIN_MIN = 480;

export interface ContentBrowserProps {
  stack: RouteStack;
  navigate: (stack: RouteStack) => void;
  /** Focus the landing's search box: on a desktop, never on a phone. */
  autoFocus: boolean;
  openContentManagement: () => void;
}

export function ContentBrowser(props: ContentBrowserProps): ReactNode {
  const { plugin } = usePlugin();
  const root = useRef<HTMLDivElement>(null);
  const mode = useLayoutMode(root, plugin.settings.narrow);
  return (
    <div className="dg-layout dg-browser-root" data-layout={mode} ref={root}>
      <SheetHost docked={mode === "desktop"}>
        <Browser {...props} mode={mode} root={root} />
      </SheetHost>
    </div>
  );
}

function Browser({
  stack,
  navigate,
  autoFocus,
  openContentManagement,
  mode,
  root,
}: ContentBrowserProps & { mode: LayoutMode; root: RefObject<HTMLDivElement | null> }): ReactNode {
  const { catalog, token } = useVaultCatalog();
  const route = top(stack);
  const scroller = useRef<HTMLDivElement>(null);
  const visible = useRef<readonly string[]>([]);
  const [overlay, setOverlay] = useState<HTMLElement | null>(null);
  // Read through a ref, so a debounced callback sees the stack as it is when it fires.
  const latest = useRef(stack);
  latest.current = stack;
  const poppable = canPop(stack);

  const nav = useMemo<BrowserNav>(() => {
    const scrolled = () => withScroll(latest.current, scroller.current?.scrollTop ?? 0);
    return {
      go: (next) => navigate(push(scrolled(), next)),
      replace: (next) => navigate(replace(latest.current, next)),
      ...(poppable ? { back: () => navigate(pop(latest.current)) } : {}),
      select: (id) => navigate(select(latest.current, id)),
      search: (text) => navigate(setSearch(top(latest.current).type === "search" ? latest.current : scrolled(), text)),
      setVisible: (ids) => {
        visible.current = ids;
      },
      layout: mode,
      overlay,
    };
  }, [navigate, poppable, mode, overlay]);

  // A page arrived (pushed, popped or restored): put it back where it was left.
  const depth = stack.length;
  useLayoutEffect(() => {
    // Only on arriving, not on every change to the page in place.
    if (scroller.current) scroller.current.scrollTop = route.scroll ?? 0;
  }, [depth, route.type]);

  const model = useMemo(() => landing(catalog), [catalog, token]);
  const bar = barTarget(catalog, route);
  const selected = selectedOf(route);
  const reads = route.type === "results" || route.type === "search";

  const onPick = (target: TileTarget, from: "landing" | "bar") => {
    const next: Route = target === "kinds" ? { type: "kinds" } : { type: "results", target, text: "" };
    if (from === "landing") nav.go(next);
    else nav.replace(next);
  };

  // Up and Down move the selection on a desktop, and the reader follows.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (mode !== "desktop" || !reads || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    const target = e.target as HTMLElement;
    if (target.closest("input, select, textarea, .dg-pane")) return;
    const ids = visible.current;
    if (!ids.length) return;
    e.preventDefault();
    const at = selected ? ids.indexOf(selected) : -1;
    const next = ids[Math.max(0, Math.min(ids.length - 1, at < 0 ? 0 : at + (e.key === "ArrowDown" ? 1 : -1)))]!;
    nav.select(next);
    requestAnimationFrame(() => {
      const row = scroller.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(next)}"]`);
      row?.focus({ preventScroll: true });
      row?.scrollIntoView({ block: "nearest" });
    });
  };

  let page: ReactNode = null;
  if (route.type === "results") page = <Results key={`results:${depth}:${JSON.stringify(route.target)}`} route={route} />;
  else if (route.type === "kinds") page = <KindsList key={`kinds:${depth}`} />;
  else if (route.type === "search") page = <Search key="search" route={route} />;
  const list = page ? (
    <div className="dg-browser-scroll" ref={scroller}>
      {page}
    </div>
  ) : null;

  return (
    <BrowserNavContext.Provider value={nav}>
      <div className="dg-browser-frame dg-browser-tinted" style={tint(bar.tint)} onKeyDown={onKeyDown}>
        <ShutterHeader route={route} model={model} bar={bar} autoFocus={autoFocus && mode === "desktop"} openContentManagement={openContentManagement} onPick={onPick} />
        <div className="dg-browser-main">
          {mode === "desktop" && reads ? (
            <SidePanel
              id="browser-reader"
              className="dg-browser-split"
              label="Reader"
              icon="book-open"
              mainMin={BROWSER_MAIN_MIN}
              defaultWidth={380}
              actions={<ReaderActions catalog={catalog} selected={selected} className="dg-pane-collapse" />}
              main={list}
            >
              <ExpandOnSelect selected={selected} />
              <SheetDock base={<ReaderPane catalog={catalog} selected={selected} />} />
            </SidePanel>
          ) : (
            list
          )}
        </div>
      </div>
      {mode !== "desktop" && reads ? <ReaderSheet catalog={catalog} selected={selected} onClose={() => nav.select(undefined)} /> : null}
      {mode !== "desktop" && poppable ? <BackClaim root={root} onBack={() => navigate(pop(latest.current))} /> : null}
      <div className="dg-browser-overlay" ref={setOverlay} />
    </BrowserNavContext.Provider>
  );
}

/** Selecting a row opens a tucked-away reader to show it; a selection restored with the page doesn't. */
function ExpandOnSelect({ selected }: { selected: string | undefined }): null {
  const side = useSidePanel();
  const last = useRef(selected);
  useEffect(() => {
    if (selected === last.current) return;
    last.current = selected;
    if (selected && side && !side.open) side.expand();
  }, [selected]);
  return null;
}

/** On a phone, back pops a route once any sheet over it has taken its own back. */
function BackClaim({ root, onBack }: { root: RefObject<HTMLDivElement | null>; onBack: () => void }): null {
  useBackClaim(root, onBack);
  return null;
}
