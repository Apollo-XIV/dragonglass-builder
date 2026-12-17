/**
 * What the content browser's pages share: how they move (`BrowserNav`), the catalog they read,
 * a debounced text box, and a list row.
 */

import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import type { Route } from "../../../core/browser/route";
import type { EntitySummary } from "../../../core/content/catalog";
import type { LayoutMode } from "../narrow/layout-mode";
import { usePlugin } from "../context";
import { useCatalogVersion } from "../content-management/parts";
import { rowDetail, TYPING_DEBOUNCE_MS } from "./model";

export interface BrowserNav {
  /** Something over the current page, remembering how far this one was scrolled. */
  go: (route: Route) => void;
  /** The current page changed in place, or another category was chosen from the bar. */
  replace: (route: Route) => void;
  /** One step back; absent on the landing. */
  back?: () => void;
  /** The row the reader shows, or none. */
  select: (id: string | undefined) => void;
  /** Text in a search box: the first search pushes, later ones replace, empty goes back. */
  search: (text: string) => void;
  /** The ids a list shows, in order, for Up and Down. */
  setVisible: (ids: readonly string[]) => void;
  layout: LayoutMode;
  /** Where something drawn over the page goes: the phone's category list, which the bar's clipping would cut off. */
  overlay: HTMLElement | null;
}

export const BrowserNavContext = createContext<BrowserNav | undefined>(undefined);

export function useBrowserNav(): BrowserNav {
  const nav = useContext(BrowserNavContext);
  if (!nav) throw new Error("BrowserNavContext is missing");
  return nav;
}

/** The catalog, and a token that changes whenever what it reads does: a reload, a source loading. */
export function useVaultCatalog() {
  const { plugin } = usePlugin();
  const version = useCatalogVersion();
  const index = plugin.vaultIndex;
  // A new object whenever the index or anything else the catalog reads has moved on.
  const token = useMemo(() => ({ index, version }), [index, version]);
  return { catalog: plugin.catalog, token };
}

/** `value` handed to `onSettle` once it has stopped changing for the debounce. */
export function useDebounced(value: string, settled: string, onSettle: (value: string) => void): void {
  const callback = useRef(onSettle);
  callback.current = onSettle;
  useEffect(() => {
    if (value === settled) return;
    const timer = window.setTimeout(() => callback.current(value), TYPING_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [value, settled]);
}

/** A list's ids, handed to the nav for Up and Down whenever they change. */
export function useVisibleIds(ids: readonly string[]): void {
  const nav = useBrowserNav();
  const key = ids.join("\n");
  useEffect(() => nav.setVisible(ids), [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function EntityRow({ entity, showKind, selected, onSelect }: { entity: EntitySummary; showKind: boolean; selected: boolean; onSelect: () => void }): ReactNode {
  return (
    <button
      className={selected ? "dg-browser-row dg-browser-entity-row is-selected" : "dg-browser-row dg-browser-entity-row"}
      aria-current={selected ? "true" : undefined}
      data-id={entity.id}
      onClick={onSelect}
    >
      <span className="dg-browser-row-text">
        <span className="dg-browser-row-name">{entity.name}</span>
        <span className="dg-browser-row-detail">{rowDetail(entity, showKind)}</span>
      </span>
      {entity.patched ? <span className="dg-browser-badge">Patched</span> : null}
    </button>
  );
}

/** A list page's title and count. */
export function ListHead({ title, count }: { title: string; count: string }): ReactNode {
  return (
    <div className="dg-browser-list-head">
      <h2 className="dg-browser-list-title">{title}</h2>
      <span className="dg-browser-list-count">{count}</span>
    </div>
  );
}
