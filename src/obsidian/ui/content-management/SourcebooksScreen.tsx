/**
 * The Sourcebooks screen (the sourcebooks screen spec): the Edit screen behind the main
 * screen's Enabled Sourcebooks card, where the scope's allow-list is ticked. Ruleset switches,
 * a search, then the books in their categories, each tapped to allow or hide it and held to
 * read what it is. Every change is written at once; there is no save.
 *
 * What it reads and writes is `sourcebooks.ts`; the scope's storage is `AllowListAccess`, which
 * the host supplies (the plugin settings for the vault, `sources.5e` for a character).
 */

import { useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import type { Catalog, CatalogScope } from "../../../core/content/catalog";
import type { SourceFilter } from "../../../core/content/source-filter";
import { Icon } from "../components";
import { usePlugin } from "../context";
import { useHold } from "../narrow/hold";
import { useShell } from "../narrow/platform";
import { openContentBrowser } from "../browser/open-content-browser";
import { SourcebookCard, type SourcebookStatus } from "../sourcebook-card";
import { Badge, CheckMark, CollapsibleGroup, Transient, TriStateCheckbox } from "./parts";
import {
  FOLDED_BY_DEFAULT,
  booksInScope,
  groupTicks,
  matchesQuery,
  rulesetLabel,
  setRuleset,
  setTicks,
  sourcebooksView,
  withSeen,
  type BookEntry,
  type BookGroup,
  type GroupId,
  type RulesetEntry,
} from "./sourcebooks";

/** The scope's allow-list as stored, and how to change it. */
export interface AllowListAccess {
  /** The allow-list in force for the scope. */
  filter: SourceFilter;
  /** At a character's scope: the vault's, which a row's dot is measured against. */
  vaultFilter?: SourceFilter;
  seen?: readonly string[];
  write(next: { filter?: SourceFilter; seen?: string[] }): void;
}

export interface SourcebooksScreenProps {
  scope: CatalogScope;
  /** "Vault-Wide", or the character's name. */
  subtitle: string;
  access: AllowListAccess;
  /** At a character's scope. */
  character?: {
    name: string;
    /** How many things the character holds from each book, by book id; absent while unknown. */
    usage?: ReadonlyMap<string, number>;
  };
  onBack: () => void;
  /** Shown when the character overrides the vault's allow-list. */
  onReset?: () => void;
}

/** Where the open and folded groups are remembered, per vault. */
const FOLD_PREF = "cm-sourcebook-groups";

/** At this width and above, a held row's card is a popover beside it rather than a sheet. */
const POPOVER_WIDTH = 600;

export function SourcebooksScreen({ scope, subtitle, access, character, onBack, onReset }: SourcebooksScreenProps): ReactNode {
  const { plugin, app } = usePlugin();
  const shell = useShell();
  const [query, setQuery] = useState("");
  const [folds, setFolds] = useState<Partial<Record<GroupId, boolean>>>(() => shell.prefs.get(FOLD_PREF) ?? {});
  const [held, setHeld] = useState<{ id: string; anchor?: DOMRect }>();
  const root = useRef<HTMLDivElement>(null);
  const wide = useWiderThan(root, POPOVER_WIDTH);

  const books = useSteadyBooks(plugin.catalog, scope);
  const view = sourcebooksView(books, { filter: access.filter, vaultFilter: access.vaultFilter, seen: access.seen, usage: character?.usage });
  const ids = books.map((b) => b.id);

  const tick = (changes: Map<string, boolean>) => access.write({ filter: setTicks(access.filter, ids, changes), seen: withSeen(access.seen ?? ids, changes.keys()) });
  const toggleBook = (book: BookEntry) => {
    if (book.rulesetOn) tick(new Map([[book.id, !book.ticked]]));
  };
  const toggleRuleset = (r: RulesetEntry) =>
    access.write({ filter: setRuleset(access.filter, view.rulesets.map((x) => x.ruleset), r.ruleset, !r.on) });
  const markSeen = () => access.write({ seen: withSeen(access.seen ?? ids, view.fresh) });

  const searching = query.trim().length > 0;
  const isOpen = (g: BookGroup) => searching || (folds[g.id] ?? !FOLDED_BY_DEFAULT.has(g.id));
  const setOpen = (g: BookGroup, open: boolean) => {
    const next = { ...folds, [g.id]: open };
    setFolds(next);
    shell.prefs.set(FOLD_PREF, next);
  };

  const heldBook = held && view.groups.flatMap((g) => g.books).find((b) => b.id === held.id);

  return (
    <div className="dg-cm dg-cm-books" data-screen="sourcebooks" ref={root}>
      <header className="dg-cm-head">
        <button className="dg-cm-back dg-cm-icon-button" aria-label="Back to Content Management" onClick={onBack}>
          <Icon name="chevron-left" />
        </button>
        <div className="dg-cm-titles">
          <h2 className="dg-cm-title">Sourcebooks</h2>
          <p className="dg-cm-subtitle dg-cm-books-sub">
            <em>{subtitle}</em> · {view.allowed} of {view.total} allowed
          </p>
        </div>
        <div className="dg-cm-card-tools">
          {view.fresh.length > 0 && (
            <Badge
              state="new"
              icon="dg-status-new"
              count={view.fresh.length}
              text={`${view.fresh.length} new`}
              label={`${view.fresh.length} new: mark all as seen`}
              onClick={markSeen}
            />
          )}
          {character && view.inUse > 0 && (
            <Badge state="warning" icon="dg-status-warning" count={view.inUse} label={`${view.inUse} hidden ${view.inUse === 1 ? "book is" : "books are"} still in use`} />
          )}
          {onReset && (
            <button className="dg-cm-reset dg-cm-icon-button" aria-label="Reset sourcebooks to the vault's settings" onClick={onReset}>
              <Icon name="dg-reset-to-vault" />
            </button>
          )}
        </div>
      </header>

      <div className="dg-cm-edit-body dg-cm-books-body">
        <p className="dg-cm-explainer">
          {character ? (
            <>
              Changes here apply to {character.name} only. Rows marked <span className="dg-cm-dot" aria-hidden="true" />
              <span className="dg-sr-only">with a dot</span> differ from the vault.
            </>
          ) : (
            "Pick the books this table plays with. Unticked books are hidden in the builder and filtered out of the browser. Characters keep anything they already use."
          )}
        </p>

        {view.rulesets.length > 0 && (
          <div className="dg-cm-rulesets">
            {view.rulesets.map((r) => (
              <RulesetToggle key={r.ruleset} ruleset={r} marked={!!character && r.differs} onToggle={() => toggleRuleset(r)} />
            ))}
          </div>
        )}

        <label className="dg-cm-search">
          <Icon name="search" />
          <input type="search" placeholder="Search sourcebooks" aria-label="Search sourcebooks" value={query} onChange={(e) => setQuery(e.currentTarget.value)} />
        </label>

        {view.groups.length === 0 ? (
          <p className="dg-cm-empty">No sourcebooks yet. A source's books show up here once it has loaded.</p>
        ) : (
          view.groups.map((group) => {
            const shown = group.books.filter((b) => matchesQuery(b, query));
            if (searching && !shown.length) return null;
            const allow = group.state !== "checked";
            return (
              <CollapsibleGroup
                key={group.id}
                label={group.label}
                count={`${group.allowed} of ${group.total}`}
                open={isOpen(group)}
                onOpenChange={(open) => setOpen(group, open)}
                icons={
                  <>
                    {group.hasNew && (
                      <span className="dg-cm-row-badge" data-state="new">
                        <Icon name="dg-status-new" tooltip="Has new books" />
                        <span className="dg-sr-only">Has new books</span>
                      </span>
                    )}
                    {character && group.inUse && (
                      <span className="dg-cm-row-badge" data-state="warning">
                        <Icon name="dg-status-warning" tooltip="A hidden book is still in use" />
                        <span className="dg-sr-only">A hidden book is still in use</span>
                      </span>
                    )}
                  </>
                }
                check={
                  <TriStateCheckbox
                    state={group.state}
                    label={`${allow ? "Allow" : "Hide"} all ${group.label} books`}
                    disabled={group.total === 0}
                    onToggle={() => {
                      const changes = groupTicks(group);
                      access.write({
                        filter: setTicks(access.filter, ids, changes),
                        seen: withSeen(access.seen ?? ids, group.books.map((b) => b.id)),
                      });
                    }}
                  />
                }
              >
                <ul className="dg-cm-book-list">
                  {shown.map((book) => (
                    <li key={book.id}>
                      <SourcebookRow
                        book={book}
                        marked={!!character && book.differs}
                        characterName={character?.name}
                        onToggle={() => toggleBook(book)}
                        onHold={(anchor) => setHeld({ id: book.id, ...(anchor ? { anchor } : {}) })}
                      />
                    </li>
                  ))}
                </ul>
              </CollapsibleGroup>
            );
          })
        )}

        <p className="dg-cm-hint">Tap to allow or hide · hold a book to see what it is</p>
      </div>

      {heldBook && (
        <HeldCard
          catalog={plugin.catalog}
          scope={scope}
          book={heldBook}
          mode={wide ? "popover" : "sheet"}
          anchor={held?.anchor}
          doc={root.current?.ownerDocument ?? document}
          character={character}
          onBrowse={() => {
            setHeld(undefined);
            openContentBrowser(app, { sourcebook: heldBook.id });
          }}
          onToggle={heldBook.rulesetOn ? () => toggleBook(heldBook) : undefined}
          onClose={() => setHeld(undefined)}
        />
      )}
    </div>
  );
}

function RulesetToggle({ ruleset, marked, onToggle }: { ruleset: RulesetEntry; marked: boolean; onToggle: () => void }): ReactNode {
  const books = `${ruleset.books} ${ruleset.books === 1 ? "book" : "books"}`;
  return (
    <button className="dg-cm-ruleset dg-cm-tile" aria-pressed={ruleset.on} onClick={onToggle}>
      <span className="dg-cm-ruleset-label">
        {marked && <OverrideDot />}
        {rulesetLabel(ruleset.ruleset)}
        {ruleset.on && <Icon name="check" className="dg-cm-ruleset-check" />}
      </span>
      <span className="dg-cm-ruleset-sub">{ruleset.on ? books : `${books} · hidden`}</span>
    </button>
  );
}

function OverrideDot(): ReactNode {
  return (
    <span className="dg-cm-dot">
      <span className="dg-sr-only">Differs from the vault</span>
    </span>
  );
}

function SourcebookRow({
  book,
  marked,
  characterName,
  onToggle,
  onHold,
}: {
  book: BookEntry;
  marked: boolean;
  characterName?: string;
  onToggle: () => void;
  onHold: (anchor?: DOMRect) => void;
}): ReactNode {
  const ref = useRef<HTMLButtonElement>(null);
  const open = () => onHold(ref.current?.getBoundingClientRect());
  const { handlers } = useHold({ onHold: open, onTap: onToggle, className: "dg-cm-book dg-cm-tile" });
  const inert = !book.rulesetOn;
  return (
    <button
      {...handlers}
      ref={ref}
      role="checkbox"
      aria-checked={book.allowed}
      aria-disabled={inert || undefined}
      data-inert={inert || undefined}
      onContextMenu={(e) => {
        e.preventDefault();
        open();
      }}
    >
      <span className="dg-cm-book-text">
        <span className="dg-cm-book-name">
          {marked && <OverrideDot />}
          {book.name}
        </span>
        <span className="dg-cm-book-meta">
          {book.abbreviation && <em>{book.abbreviation}</em>}
          {book.ruleset && <span className="dg-cm-tag">{book.ruleset}</span>}
          {book.isNew && (
            <span className="dg-cm-marker" data-state="new">
              <Icon name="dg-status-new" />
              New
            </span>
          )}
          {inert && <span className="dg-cm-marker">ruleset off</span>}
        </span>
        {book.inUse !== undefined && characterName && (
          <span className="dg-cm-book-note" data-state="warning">
            {characterName} already uses {book.inUse} {book.inUse === 1 ? "option" : "options"} from this book. They stay, but can't be picked again.
          </span>
        )}
      </span>
      <CheckMark state={book.ticked ? "checked" : "unchecked"} />
    </button>
  );
}

function HeldCard({
  catalog,
  scope,
  book,
  mode,
  anchor,
  doc,
  character,
  onBrowse,
  onToggle,
  onClose,
}: {
  catalog: Catalog;
  scope: CatalogScope;
  book: BookEntry;
  mode: "sheet" | "popover";
  anchor?: DOMRect;
  doc: Document;
  character?: SourcebooksScreenProps["character"];
  onBrowse: () => void;
  onToggle?: () => void;
  onClose: () => void;
}): ReactNode {
  const headingId = useId();
  const view = catalog.sourcebook(book.id, scope);
  const suppliers = catalog.entity(book.id, scope)?.suppliers.map((s) => s.name) ?? (view?.source ? [view.source.name] : []);
  const status: SourcebookStatus = !book.rulesetOn ? "hidden-by-ruleset" : book.allowed ? "allowed" : "hidden";
  const used = character?.usage ? (character.usage.get(book.id) ?? 0) : undefined;
  const usedBy = character && used !== undefined ? `${character.name} uses ${used} ${used === 1 ? "option" : "options"}` : undefined;
  return (
    <Transient mode={mode} anchor={anchor} doc={doc} labelledBy={headingId} onClose={onClose}>
      <SourcebookCard
        book={{
          id: book.id,
          name: book.name,
          ...(book.abbreviation ? { abbreviation: book.abbreviation } : {}),
          ...(book.category ? { category: book.category } : {}),
          ...(book.ruleset ? { ruleset: book.ruleset } : {}),
          ...(view?.description ? { description: view.description } : {}),
          ...(view?.license ? { license: view.license } : {}),
        }}
        status={status}
        suppliers={suppliers}
        {...(usedBy ? { usedBy } : {})}
        onBrowse={onBrowse}
        {...(onToggle ? { onToggle } : {})}
        headingId={headingId}
      />
    </Transient>
  );
}

/**
 * The books in scope, held over a moment when the scope's index is being rebuilt (a write to
 * the vault's allow-list looks every index up again), so the list doesn't blink empty.
 */
function useSteadyBooks(catalog: Catalog, scope: CatalogScope): ReturnType<typeof booksInScope> {
  const last = useRef<ReturnType<typeof booksInScope>>([]);
  const books = booksInScope(catalog, scope);
  const loaded = books.some((b) => b.book);
  if (loaded || !books.length) last.current = books;
  return loaded || !last.current.length ? books : last.current;
}

/** Whether the element is at least `width` wide, followed as it resizes. False in a static render. */
function useWiderThan(ref: RefObject<HTMLElement | null>, width: number): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWide(el.clientWidth >= width);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, width]);
  return wide;
}
