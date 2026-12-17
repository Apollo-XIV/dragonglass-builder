/**
 * What the content browser's pages show, read from the catalog in the vault's scope: the
 * category tiles and the kind list with their counts, what a results page lists and filters
 * by, and the search groups. No React and nothing from Obsidian, so it is tested against a
 * catalog built in memory.
 */

import { ALL_KINDS_TILE, BROWSE_CATEGORIES, browseCategory, categoryOf, kindsInCategory, listedKinds, type BrowseCategoryDef } from "../../../core/content/browse-categories";
import type { Catalog, CatalogQuery, EntitySummary, Page } from "../../../core/content/catalog";
import { sourceKey as sourcebookKey } from "../../../core/content/source-filter";
import { ownerLine } from "../../../core/browser/feature-owner";
import { groupSearchResults } from "../../../core/browser/search-groups";
import type { ResultsRoute, Route } from "../../../core/browser/route";
import type { KindElement, SourceKey } from "../../../core/types";

export const RESULTS_PAGE_SIZE = 50;
export const SEARCH_LIMIT = 100;
/** Rows a search group shows before "Show all in …". */
export const SEARCH_GROUP_ROWS = 5;
/** The filter box and the search box wait this long after the last keystroke. */
export const TYPING_DEBOUNCE_MS = 150;

export interface CategoryTile {
  category: BrowseCategoryDef;
  kinds: string[];
  count: number;
  /** "18 + 28 subspecies": the kinds that have entities, with their counts; the first is unlabelled when it is the tile's own. */
  detail: string;
}

export interface KindRow {
  kind: string;
  /** The plural label: "Spells". */
  label: string;
  count: number;
}

export interface Landing {
  /** Entities across every listed kind. */
  total: number;
  tiles: CategoryTile[];
  /** The All kinds tile: how many listed kinds have entities, and the first few with no category. */
  allKinds: { count: number; detail: string };
  /** No listed kind has anything (or the index isn't built yet). */
  empty: boolean;
}

export function pluralLabel(def: KindElement | undefined, kind: string): string {
  return def ? (def.plural ?? `${def.label}s`) : kind;
}

function count(catalog: Catalog, kind: string[]): number {
  return kind.length ? catalog.query({ kind, limit: 1 }, "vault").total : 0;
}

/** Every listed kind (browsable or categorised) that has at least one entity, in `order`: the "All kinds" list. */
export function kindRows(catalog: Catalog): KindRow[] {
  return listedKinds(catalog.kinds("vault"))
    .map((def) => ({ kind: def.key, label: pluralLabel(def, def.key), count: count(catalog, [def.key]) }))
    .filter((row) => row.count > 0);
}

/** How many of the first `limit` uncategorised kinds' names to list before "…". */
const ALL_KINDS_NAMED = 3;

export function landing(catalog: Catalog): Landing {
  const defs = catalog.kinds("vault");
  const rows = kindRows(catalog);
  const countOf = new Map(rows.map((r) => [r.kind, r.count]));
  const tiles = BROWSE_CATEGORIES.map((category) => {
    const kinds = kindsInCategory(defs, category.key);
    const shown = kinds.filter((k) => countOf.has(k));
    const detail = shown
      .map((k, i) => {
        const n = countOf.get(k)!.toLocaleString("en-US");
        const label = pluralLabel(defs.find((d) => d.key === k), k).toLowerCase();
        // The tile already says what its first kind is: "18 + 28 subspecies" on Species.
        return i === 0 && shown.length > 1 && label === category.label.toLowerCase() ? n : `${n} ${label}`;
      })
      .join(" + ");
    return { category, kinds, count: count(catalog, kinds), detail };
  });
  const loose = rows.filter((r) => !categoryOf(defs.find((d) => d.key === r.kind)));
  const named = loose.slice(0, ALL_KINDS_NAMED).map((r) => r.label);
  return {
    total: count(catalog, rows.map((r) => r.kind)),
    tiles,
    allKinds: { count: rows.length, detail: named.length ? `${named.join(", ")}${loose.length > named.length ? "…" : ""}` : "" },
    empty: rows.length === 0,
  };
}

/** What the bar shows for a route: its category, or the neutral "All kinds" look for the kinds list, a search and a kind no category holds. */
export interface BarTarget {
  /** The category a chip or peek tile is current for; absent for the neutral look. */
  category?: BrowseCategoryDef;
  label: string;
  tint: string;
  icon: string;
}

export function barTarget(catalog: Catalog, route: Route): BarTarget {
  const neutral = { label: ALL_KINDS_TILE.label, tint: ALL_KINDS_TILE.tint, icon: ALL_KINDS_TILE.icon };
  if (route.type === "search") return { ...neutral, label: "Search", icon: "search" };
  if (route.type !== "results") return neutral;
  const key = "category" in route.target ? route.target.category : categoryOf(catalog.kinds("vault").find((d) => d.key === (route.target as { kind: string }).kind));
  const category = key ? browseCategory(key) : undefined;
  return category ? { category, label: category.label, tint: category.tint, icon: category.icon } : neutral;
}

// -- a results page -----------------------------------------------------------------------

export interface ResultsModel {
  title: string;
  /** The kinds the page is about: a category's, or the one. */
  kinds: string[];
  /** A category page's chips: its kinds that have entities, when there is more than one. */
  chips: KindRow[];
  /** "All sources" plus these: the vault's enabled sources. */
  sources: { key: SourceKey; name: string }[];
  /** The sourcebook a caller narrowed to, by name. */
  sourcebook?: { id: string; name: string };
}

export function resultsModel(catalog: Catalog, route: ResultsRoute): ResultsModel {
  const defs = catalog.kinds("vault");
  const def = (kind: string) => defs.find((d) => d.key === kind);
  const category = "category" in route.target ? browseCategory(route.target.category) : undefined;
  const kinds = "category" in route.target ? kindsInCategory(defs, route.target.category) : [route.target.kind];
  const title = category ? category.label : pluralLabel(def(kinds[0]!), kinds[0]!);
  const withEntities = kinds.map((kind) => ({ kind, label: pluralLabel(def(kind), kind), count: count(catalog, [kind]) })).filter((r) => r.count > 0);
  const book = route.sourcebook ? catalog.sourcebook(route.sourcebook, "vault") : undefined;
  return {
    title,
    kinds,
    chips: category && withEntities.length > 1 ? withEntities : [],
    sources: catalog
      .sources("vault")
      .filter((s) => s.enabled)
      .map((s) => ({ key: s.key, name: s.name })),
    ...(route.sourcebook ? { sourcebook: { id: route.sourcebook, name: book?.name ?? route.sourcebook } } : {}),
  };
}

/** The catalog query a results page makes, less its paging. */
export function resultsQuery(model: ResultsModel, route: ResultsRoute): CatalogQuery {
  const text = route.text.trim();
  return {
    kind: route.kind && model.kinds.includes(route.kind) ? [route.kind] : model.kinds,
    ...(route.source ? { source: route.source } : {}),
    ...(route.sourcebook ? { filter: { [sourcebookKey(route.sourcebook)]: "include" } } : {}),
    ...(text ? { text } : {}),
  };
}

/** Whether anything narrows the page, so its empty state offers to clear it. */
export function hasFilters(route: ResultsRoute): boolean {
  return !!(route.kind || route.source || route.sourcebook || route.text.trim());
}

/** The route with every filter cleared. */
export function clearFilters(route: ResultsRoute): ResultsRoute {
  const { kind: _kind, source: _source, sourcebook: _book, ...rest } = route;
  return { ...rest, text: "" };
}

/** The first `shown` rows (a page of 50, or as many as had been loaded before), and where the rest start. */
export function firstPage(catalog: Catalog, query: CatalogQuery, shown = RESULTS_PAGE_SIZE): Page<EntitySummary> {
  return catalog.query({ ...query, limit: Math.max(RESULTS_PAGE_SIZE, shown) }, "vault");
}

export function nextPage(catalog: Catalog, query: CatalogQuery, cursor: string): Page<EntitySummary> {
  return catalog.query({ ...query, limit: RESULTS_PAGE_SIZE, cursor }, "vault");
}

/** A row's second line: the kind when more than one is showing, a feature's owner and level, and where it is from. */
export function rowDetail(entity: EntitySummary, showKind: boolean): string {
  const from = entity.abbreviation ?? entity.sourceName ?? entity.sourcebook;
  return [showKind ? entity.kindLabel : undefined, entity.owner ? ownerLine(entity.owner) : undefined, from].filter(Boolean).join(" · ");
}

// -- search -------------------------------------------------------------------------------

export interface SearchGroupView {
  kind: string;
  /** The plural label, for the group's head and its "Show all in …". */
  label: string;
  /** How many of it the query loaded. */
  loaded: number;
  rows: EntitySummary[];
  /** More loaded than shown. */
  more: boolean;
}

export interface SearchModel {
  groups: SearchGroupView[];
  total: number;
  /** The query stopped at `SEARCH_LIMIT`. */
  truncated: boolean;
}

export function search(catalog: Catalog, text: string): SearchModel {
  const page = catalog.query({ text: text.trim(), limit: SEARCH_LIMIT }, "vault");
  const defs = new Map(catalog.kinds("vault").map((d) => [d.key, d]));
  const groups = groupSearchResults(page.items, text, (kind) => defs.get(kind)?.order).map((g) => ({
    kind: g.kind,
    label: pluralLabel(defs.get(g.kind), g.kind),
    loaded: g.items.length,
    rows: g.items.slice(0, SEARCH_GROUP_ROWS),
    more: g.items.length > SEARCH_GROUP_ROWS,
  }));
  return { groups, total: page.total, truncated: page.total > SEARCH_LIMIT };
}

/** "1,204 entries", "1 entry", "Nothing yet". */
export function entriesLabel(n: number, zero = "Nothing yet"): string {
  if (n === 0) return zero;
  return `${n.toLocaleString("en-US")} ${n === 1 ? "entry" : "entries"}`;
}
