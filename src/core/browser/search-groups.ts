/**
 * The content browser's search results, grouped by kind on the client
 * (docs/specs/content-browser-landing-spec.md). One catalog query fetches the first page of
 * matches across every kind; this sets them out: a group per kind in the kinds' `order`, those
 * with none last, and within a group the names that start with the text first, then the rest,
 * each by name.
 */

export interface Searchable {
  id: string;
  name: string;
  kind: string;
}

export interface SearchGroup<T extends Searchable> {
  kind: string;
  items: T[];
}

/** By name, case-insensitively, then by id: the order the catalog pages in. */
export function compareByName(a: Searchable, b: Searchable): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: "accent" }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** `orderOf` is the kind's `order`, undefined for a kind that has none (or no definition). */
export function groupSearchResults<T extends Searchable>(items: readonly T[], text: string, orderOf: (kind: string) => number | undefined): SearchGroup<T>[] {
  const needle = text.trim().toLowerCase();
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const list = groups.get(item.kind);
    if (list) list.push(item);
    else groups.set(item.kind, [item]);
  }
  const startsWith = (item: T) => needle !== "" && item.name.toLowerCase().startsWith(needle);
  const rank = (kind: string) => orderOf(kind) ?? Number.POSITIVE_INFINITY;
  return [...groups]
    .sort(([a], [b]) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
    .map(([kind, list]) => ({
      kind,
      items: [...list].sort((a, b) => Number(startsWith(b)) - Number(startsWith(a)) || compareByName(a, b)),
    }));
}
