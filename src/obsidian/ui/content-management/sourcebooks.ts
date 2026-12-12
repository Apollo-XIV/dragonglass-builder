/**
 * What the Sourcebooks screen shows and what each of its controls writes (the sourcebooks
 * screen spec), read from the catalog. Pure, so the rules are tested without a view.
 *
 * The allow-list is a `SourceFilter`, read in two independent facets:
 *
 * - **A book's tick** is the `source:` facet alone (`passesSourcebook`). Once anything has been
 *   ticked or unticked here, every book in scope is written down, `include` or `exclude`, so a
 *   book that arrives later is mentioned by neither and the includes keep it out: the list is a
 *   wall that doesn't quietly grow. An empty filter is no allow-list at all, and lets everything in.
 * - **A ruleset's switch** is the `ruleset:` facet alone (`passesRuleset`): off is an `exclude`,
 *   on is no entry. Switching one never touches a tick, so switching it back restores the picks.
 *
 * A book is allowed when both say so, which is `matchesFilter`, the rule the builder walls by.
 */

import type { Catalog, CatalogScope, SourcebookView } from "../../../core/content/catalog";
import { matchesFilter, passesRuleset, passesSourcebook, rulesetKey, sourceKey, type SourceFilter, type SourcebookRef } from "../../../core/content/source-filter";
import type { SourcebookCategory, SourcesConfig, SourcesFile } from "../../../core/types";

/** A group's category; `other` holds the books that name none. */
export type GroupId = SourcebookCategory | "other";

/** The groups' fixed order. */
export const GROUP_ORDER: readonly GroupId[] = ["core", "supplement", "setting", "adventure", "playtest", "homebrew", "other"];

export const GROUP_LABELS: Record<GroupId, string> = {
  core: "Core",
  supplement: "Supplement",
  setting: "Setting",
  adventure: "Adventure",
  playtest: "Playtest",
  homebrew: "Homebrew",
  other: "Uncategorised",
};

/** Groups that start folded away: the long lists few tables want by default. */
export const FOLDED_BY_DEFAULT: ReadonlySet<GroupId> = new Set(["adventure", "playtest"]);

export interface BookEntry {
  id: string;
  name: string;
  abbreviation?: string;
  category?: SourcebookCategory;
  ruleset?: string;
  /** Its own tick, whatever its ruleset says. */
  ticked: boolean;
  /** Its ruleset is switched on, or it names none. */
  rulesetOn: boolean;
  /** In force: ticked, and its ruleset on. */
  allowed: boolean;
  isNew: boolean;
  /** At a character's scope: allowed here and not in the vault, or the other way round. */
  differs: boolean;
  /** At a character's scope, when it is hidden: how many things the character already has from it. */
  inUse?: number;
}

export interface RulesetEntry {
  ruleset: string;
  on: boolean;
  /** How many books in scope belong to it. */
  books: number;
  differs: boolean;
}

export type TriState = "checked" | "mixed" | "unchecked";

export interface BookGroup {
  id: GroupId;
  label: string;
  books: BookEntry[];
  /** Allowed books, of the ones whose ruleset is on. */
  allowed: number;
  /** The books whose ruleset is on: the only ones the group's checkbox acts on, or that count. */
  total: number;
  state: TriState;
  hasNew: boolean;
  /** Some book in it is hidden and still in use. */
  inUse: boolean;
}

export interface SourcebooksView {
  rulesets: RulesetEntry[];
  groups: BookGroup[];
  allowed: number;
  total: number;
  /** Ids of the books not yet seen. */
  fresh: string[];
  /** How many hidden books the character still uses. */
  inUse: number;
}

export interface SourcebooksInput {
  /** The scope's allow-list in force. */
  filter: SourceFilter;
  /** At a character's scope: the vault's, for the override dots. */
  vaultFilter?: SourceFilter;
  /** Ids already seen here; absent, nothing counts as new. */
  seen?: readonly string[];
  /** At a character's scope: how many things it holds from each book. */
  usage?: ReadonlyMap<string, number>;
}

/**
 * The books in scope: every book an enabled source supplies, in load order and each once, as
 * the scope's index has it. The plugin's own core book is never one.
 */
export function booksInScope(catalog: Catalog, scope: CatalogScope): { id: string; book?: SourcebookView }[] {
  const out: { id: string; book?: SourcebookView }[] = [];
  const seen = new Set<string>(["core"]);
  for (const source of catalog.sources(scope)) {
    if (!source.enabled || source.missing) continue;
    for (const id of source.sourcebooks) {
      if (seen.has(id)) continue;
      seen.add(id);
      const book = catalog.sourcebook(id, scope);
      out.push({ id, ...(book ? { book } : {}) });
    }
  }
  return out;
}

const refOf = (id: string, book?: SourcebookView): SourcebookRef => ({
  id,
  label: book?.abbreviation ?? id,
  name: book?.name ?? id,
  ...(book?.ruleset ? { ruleset: book.ruleset } : {}),
});

export function sourcebooksView(books: readonly { id: string; book?: SourcebookView }[], input: SourcebooksInput): SourcebooksView {
  const { filter, vaultFilter, seen, usage } = input;
  const seenSet = seen ? new Set(seen) : undefined;
  const entries: BookEntry[] = books.map(({ id, book }) => {
    const ruleset = book?.ruleset;
    const ticked = passesSourcebook(filter, id);
    const rulesetOn = passesRuleset(filter, ruleset);
    const allowed = ticked && rulesetOn;
    const used = usage?.get(id) ?? 0;
    return {
      id,
      name: book?.name ?? id,
      ...(book?.abbreviation ? { abbreviation: book.abbreviation } : {}),
      ...(book?.category ? { category: book.category } : {}),
      ...(ruleset ? { ruleset } : {}),
      ticked,
      rulesetOn,
      allowed,
      isNew: !!seenSet && !seenSet.has(id),
      differs: vaultFilter !== undefined && matchesFilter(vaultFilter, refOf(id, book)) !== allowed,
      ...(!allowed && used > 0 ? { inUse: used } : {}),
    };
  });

  const rulesets = [...new Set(entries.map((b) => b.ruleset).filter((r): r is string => !!r))].sort().map(
    (ruleset): RulesetEntry => ({
      ruleset,
      on: passesRuleset(filter, ruleset),
      books: entries.filter((b) => b.ruleset === ruleset).length,
      differs: vaultFilter !== undefined && passesRuleset(vaultFilter, ruleset) !== passesRuleset(filter, ruleset),
    }),
  );

  const groups = GROUP_ORDER.map((id): BookGroup => {
    const members = entries.filter((b) => (b.category ?? "other") === id);
    const live = members.filter((b) => b.rulesetOn);
    const allowed = live.filter((b) => b.allowed).length;
    return {
      id,
      label: GROUP_LABELS[id],
      books: members,
      allowed,
      total: live.length,
      state: allowed === 0 ? "unchecked" : allowed === live.length ? "checked" : "mixed",
      hasNew: members.some((b) => b.isNew),
      inUse: members.some((b) => b.inUse),
    };
  }).filter((g) => g.books.length > 0);

  return {
    rulesets,
    groups,
    allowed: entries.filter((b) => b.allowed).length,
    total: entries.filter((b) => b.rulesetOn).length,
    fresh: entries.filter((b) => b.isNew).map((b) => b.id),
    inUse: entries.filter((b) => b.inUse).length,
  };
}

/** Matches a book's name or abbreviation, ignoring case. An empty query matches everything. */
export function matchesQuery(book: Pick<BookEntry, "name" | "abbreviation">, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return book.name.toLowerCase().includes(q) || (book.abbreviation?.toLowerCase().includes(q) ?? false);
}

// -- writing --------------------------------------------------------------------

/**
 * The filter with some books ticked or unticked. Every book in scope is written down, its
 * tick as it reads now unless `ticks` changes it, so the list stops letting in what it never
 * mentioned. Entries for books out of scope (a character's own source, a source switched off)
 * are kept as they are.
 */
export function setTicks(filter: SourceFilter, inScope: readonly string[], ticks: ReadonlyMap<string, boolean>): SourceFilter {
  const next: SourceFilter = { ...filter };
  for (const id of inScope) next[sourceKey(id)] = (ticks.get(id) ?? passesSourcebook(filter, id)) ? "include" : "exclude";
  return next;
}

/**
 * The filter with one ruleset switched. Each ruleset in scope is written as it reads now — off
 * an `exclude`, on no entry — so an old `include` for one ruleset, which kept every other out,
 * is replaced by excludes that say the same and can be switched one at a time. A stray
 * `exclude` for a ruleset no book here has is kept.
 */
export function setRuleset(filter: SourceFilter, rulesets: readonly string[], ruleset: string, on: boolean): SourceFilter {
  const state = new Map(rulesets.map((r) => [r, passesRuleset(filter, r)]));
  state.set(ruleset, on);
  const next = Object.fromEntries(Object.entries(filter).filter(([key, mode]) => !key.startsWith("ruleset:") || (mode === "exclude" && !state.has(key.slice(8)))));
  for (const [r, isOn] of state) if (!isOn) next[rulesetKey(r)] = "exclude";
  return next;
}

/**
 * What tapping a group's checkbox does: allow all its books whose ruleset is on, unless they
 * all are, when it hides them. A book whose ruleset is off is left as it is.
 */
export function groupTicks(group: BookGroup): Map<string, boolean> {
  const allow = group.state !== "checked";
  return new Map(group.books.filter((b) => b.rulesetOn).map((b) => [b.id, allow]));
}

/** The seen list with some more ids in it, in order, each once. */
export function withSeen(seen: readonly string[] | undefined, ids: Iterable<string>): string[] {
  const out = [...(seen ?? [])];
  const has = new Set(out);
  for (const id of ids) if (!has.has(id)) (has.add(id), out.push(id));
  return out;
}

/** A character's seen list, or the vault's when it has none. */
export function seenFor(vault: Pick<SourcesConfig, "seenSourcebooks">, character?: Partial<SourcesFile>): readonly string[] | undefined {
  return character?.seenSourcebooks ?? vault.seenSourcebooks;
}

/** "2014 rules". */
export const rulesetLabel = (ruleset: string): string => `${ruleset} rules`;
