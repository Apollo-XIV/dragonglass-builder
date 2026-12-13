/**
 * What the content browser's pages show, read from the catalog in the vault's scope: the
 * category tiles and the kind list with their counts, what a results page lists and filters
 * by, and the search groups. No React and nothing from Obsidian, so it is tested against a
 * catalog built in memory.
 */

import { BROWSE_CATEGORIES, browsableKinds, browseCategory, kindsInCategory, type BrowseCategoryDef } from "../../../core/content/browse-categories";
import type { Catalog, CatalogQuery, EntitySummary, Page } from "../../../core/content/catalog";
import { sourceKey as sourcebookKey } from "../../../core/content/source-filter";
import { groupSearchResults } from "../../../core/browser/search-groups";
import type { ResultsRoute } from "../../../core/browser/route";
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
}

export interface KindRow {
  kind: string;
  /** The plural label: "Spells". */
  label: string;
  count: number;
}

export interface Landing {
  tiles: CategoryTile[];
  /** Every browsable kind with at least one entity, in `order`. */
  kinds: KindRow[];
  /** No browsable kind has anything (or the index isn't built yet). */
  empty: boolean;
}

export function pluralLabel(def: KindElement | undefined, kind: string): string {
  return def ? (def.plural ?? `${def.label}s`) : kind;
}

function count(catalog: Catalog, kind: string[]): number {
  return kind.length ? catalog.query({ kind, limit: 1 }, "vault").total : 0;
}

export function landing(catalog: Catalog): Landing {
  const defs = catalog.kinds("vault");
  const tiles = BROWSE_CATEGORIES.map((category) => {
    const kinds = kindsInCategory(defs, category.key);
    return { category, kinds, count: count(catalog, kinds) };
  });
  const kinds = browsableKinds(defs)
    .map((def) => ({ kind: def.key, label: pluralLabel(def, def.key), count: count(catalog, [def.key]) }))
    .filter((row) => row.count > 0);
  return { tiles, kinds, empty: kinds.length === 0 };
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

/** A row's second line: the kind when more than one is showing, and where it is from. */
export function rowDetail(entity: EntitySummary, showKind: boolean): string {
  const from = entity.abbreviation ?? entity.sourceName ?? entity.sourcebook;
  return [showKind ? entity.kindLabel : undefined, from].filter(Boolean).join(" · ");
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
