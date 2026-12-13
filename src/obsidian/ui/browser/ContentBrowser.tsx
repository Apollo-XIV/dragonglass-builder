/**
 * The content browser's pages (docs/specs/content-browser-landing-spec.md): the landing (a
 * search box, the category tiles, every browsable kind), a search in its place while the box
 * has text, a category's or a kind's results, and a bare entity page the reader-editor will
 * replace. Where it is is a stack of routes (`core/browser/route.ts`) the view owns and saves;
 * this draws the top one and hands back the next stack.
 */

import { Notice } from "obsidian";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { canPop, pop, push, replaceTop, setSearch, top, withScroll, type ResultsRoute, type Route, type RouteStack } from "../../../core/browser/route";
import type { EntitySummary } from "../../../core/content/catalog";
import { Icon, Markdown } from "../components";
import { usePlugin } from "../context";
import { useCatalogVersion } from "../content-management/parts";
import {
  TYPING_DEBOUNCE_MS,
  clearFilters,
  entriesLabel,
  firstPage,
  hasFilters,
  landing,
  nextPage,
  resultsModel,
  resultsQuery,
  rowDetail,
  search,
  SEARCH_LIMIT,
} from "./model";

export interface ContentBrowserProps {
  stack: RouteStack;
  navigate: (stack: RouteStack) => void;
  /** Focus the search box when the landing opens: on a desktop, never on a phone. */
  autoFocus: boolean;
  openContentManagement: () => void;
}

interface Nav {
  /** Something over the current page, remembering how far this one was scrolled. */
  go: (route: Route) => void;
  /** The current page changed in place. */
  replace: (route: Route) => void;
  back?: () => void;
}

export function ContentBrowser({ stack, navigate, autoFocus, openContentManagement }: ContentBrowserProps): ReactNode {
  const scroller = useRef<HTMLDivElement>(null);
  const route = top(stack);
  // Read through a ref, so a debounced callback sees the stack as it is when it fires.
  const latest = useRef(stack);
  latest.current = stack;

  const nav: Nav = {
    go: (next) => navigate(push(withScroll(latest.current, scroller.current?.scrollTop ?? 0), next)),
    replace: (next) => navigate(replaceTop(latest.current, next)),
    ...(canPop(stack) ? { back: () => navigate(pop(latest.current)) } : {}),
  };

  // A page arrived (pushed, popped or restored): put it back where it was left.
  const depth = stack.length;
  useLayoutEffect(() => {
    // Only on arriving, not on every change to the page in place.
    if (scroller.current) scroller.current.scrollTop = route.scroll ?? 0;
  }, [depth, route.type]);

  let page: ReactNode;
  switch (route.type) {
    case "landing":
    case "search":
      page = (
        <Home
          key="home"
          text={route.type === "search" ? route.text : ""}
          onSearch={(text) => navigate(setSearch(latest.current, text))}
          nav={nav}
          autoFocus={autoFocus}
          openContentManagement={openContentManagement}
        />
      );
      break;
    case "results":
      page = <Results key={`results:${depth}`} route={route} nav={nav} />;
      break;
    case "entity":
      page = <EntityPage key={`entity:${depth}:${route.id}`} id={route.id} nav={nav} />;
      break;
  }

  return (
    <div className="dg-browser-scroll" ref={scroller}>
      <div className="dg-browser">{page}</div>
    </div>
  );
}

/** The catalog, and a token that changes whenever what it reads does: a reload, a source loading. */
function useVaultCatalog() {
  const { plugin } = usePlugin();
  const version = useCatalogVersion();
  const index = plugin.vaultIndex;
  // A new object whenever the index or anything else the catalog reads has moved on.
  const token = useMemo(() => ({ index, version }), [index, version]);
  return { catalog: plugin.catalog, token };
}

/** `value` handed to `onSettle` once it has stopped changing for the debounce. */
function useDebounced(value: string, settled: string, onSettle: (value: string) => void): void {
  const callback = useRef(onSettle);
  callback.current = onSettle;
  useEffect(() => {
    if (value === settled) return;
    const timer = window.setTimeout(() => callback.current(value), TYPING_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [value, settled]);
}

// -- the landing and search -----------------------------------------------------------------

function Home({
  text,
  onSearch,
  nav,
  autoFocus,
  openContentManagement,
}: {
  text: string;
  onSearch: (text: string) => void;
  nav: Nav;
  autoFocus: boolean;
  openContentManagement: () => void;
}): ReactNode {
  const [value, setValue] = useState(text);
  const input = useRef<HTMLInputElement>(null);
  // What the box last sent, so only a search set from outside (`openContentBrowser({ text })`)
  // is written back into it, never one that has since been typed past.
  const sent = useRef(text);
  const send = (next: string) => {
    sent.current = next;
    onSearch(next);
  };
  useDebounced(value, text, send);
  useEffect(() => {
    if (text !== sent.current) setValue((sent.current = text));
  }, [text]);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);

  const clear = () => {
    setValue("");
    send("");
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && value) {
      e.preventDefault();
      e.stopPropagation();
      clear();
    }
  };

  const { catalog, token } = useVaultCatalog();
  const results = useMemo(() => (text ? search(catalog, text) : undefined), [catalog, token, text]);

  return (
    <>
      <div className="dg-browser-search">
        <Icon name="search" className="dg-browser-search-icon" />
        <input
          ref={input}
          type="search"
          className="dg-browser-search-input"
          placeholder="Search everything"
          value={value}
          enterKeyHint="search"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {value ? (
          <button className="dg-browser-clear clickable-icon" onClick={clear}>
            <Icon name="x" />
            <span className="dg-sr-only">Clear search</span>
          </button>
        ) : null}
      </div>
      {results ? (
        <SearchResults text={text} results={results} nav={nav} />
      ) : (
        <LandingContent nav={nav} openContentManagement={openContentManagement} />
      )}
    </>
  );
}

function LandingContent({ nav, openContentManagement }: { nav: Nav; openContentManagement: () => void }): ReactNode {
  const { catalog, token } = useVaultCatalog();
  const model = useMemo(() => landing(catalog), [catalog, token]);

  if (model.empty)
    return (
      <div className="dg-browser-empty">
        <p className="dg-browser-empty-title">No content yet</p>
        <p>Add a source to browse its species, classes, spells and the rest here.</p>
        <button className="mod-cta" onClick={openContentManagement}>
          Manage content
        </button>
      </div>
    );

  return (
    <>
      <section className="dg-browser-section" aria-labelledby="dg-browser-categories">
        <h2 id="dg-browser-categories" className="dg-browser-heading">
          Categories
        </h2>
        <div className="dg-browser-tiles">
          {model.tiles.map((tile) => (
            <button
              key={tile.category.key}
              className={tile.count ? "dg-browser-tile" : "dg-browser-tile is-muted"}
              onClick={() => nav.go({ type: "results", target: { category: tile.category.key }, text: "" })}
            >
              <span className="dg-browser-tile-label">{tile.category.label}</span>
              <span className="dg-browser-tile-count">{entriesLabel(tile.count)}</span>
            </button>
          ))}
        </div>
      </section>
      <section className="dg-browser-section" aria-labelledby="dg-browser-kinds">
        <h2 id="dg-browser-kinds" className="dg-browser-heading">
          Browse any kind
        </h2>
        <div className="dg-browser-list">
          {model.kinds.map((row) => (
            <button key={row.kind} className="dg-browser-row dg-browser-kind-row" onClick={() => nav.go({ type: "results", target: { kind: row.kind }, text: "" })}>
              <span className="dg-browser-row-name">{row.label}</span>
              <span className="dg-browser-row-count">{row.count.toLocaleString("en-US")}</span>
              <Icon name="chevron-right" className="dg-browser-row-chevron" />
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

function SearchResults({ text, results, nav }: { text: string; results: ReturnType<typeof search>; nav: Nav }): ReactNode {
  return (
    <>
      {results.truncated ? (
        <p className="dg-browser-note">
          Showing the first {SEARCH_LIMIT} of {results.total.toLocaleString("en-US")} matches. Keep typing to narrow.
        </p>
      ) : null}
      {results.groups.length === 0 ? (
        <div className="dg-browser-empty">
          <p className="dg-browser-empty-title">No matches for “{text.trim()}”</p>
        </div>
      ) : (
        results.groups.map((group) => (
          <section key={group.kind} className="dg-browser-section">
            <h2 className="dg-browser-heading">
              {group.label} <span className="dg-browser-heading-count">{group.loaded}</span>
            </h2>
            <div className="dg-browser-list">
              {group.rows.map((entity) => (
                <EntityRow key={entity.id} entity={entity} showKind={false} onOpen={() => nav.go({ type: "entity", id: entity.id })} />
              ))}
              {group.more ? (
                <button className="dg-browser-row dg-browser-more" onClick={() => nav.go({ type: "results", target: { kind: group.kind }, text: text.trim() })}>
                  Show all in {group.label}
                </button>
              ) : null}
            </div>
          </section>
        ))
      )}
    </>
  );
}

// -- a category's or a kind's results ---------------------------------------------------------

function Results({ route, nav }: { route: ResultsRoute; nav: Nav }): ReactNode {
  const { catalog, token } = useVaultCatalog();
  const model = useMemo(() => resultsModel(catalog, route), [catalog, token, JSON.stringify(route.target), route.sourcebook]);
  const query = resultsQuery(model, route);
  const queryKey = JSON.stringify(query);

  // As many rows as were loaded when the page was left, so coming back finds them again.
  const shownOnArrival = useRef(route.shown);
  const first = useMemo(() => firstPage(catalog, query, shownOnArrival.current), [catalog, token, queryKey]);
  // Pages "Show more" fetched, for this query and catalog only.
  const [more, setMore] = useState<{ for: typeof first; items: EntitySummary[]; next?: string }>();
  const extra = more?.for === first ? more : undefined;
  const items = extra ? [...first.items, ...extra.items] : first.items;
  const next = extra ? extra.next : first.next;

  const showMore = () => {
    if (!next) return;
    const page = nextPage(catalog, query, next);
    setMore({ for: first, items: [...(extra?.items ?? []), ...page.items], ...(page.next ? { next: page.next } : {}) });
    nav.replace({ ...route, shown: items.length + page.items.length });
  };

  const [text, setText] = useState(route.text);
  useDebounced(text, route.text, (value) => {
    shownOnArrival.current = undefined;
    const { shown: _shown, ...rest } = route;
    nav.replace({ ...rest, text: value });
  });
  const update = (change: Partial<ResultsRoute>) => {
    shownOnArrival.current = undefined;
    const { shown: _shown, ...rest } = route;
    nav.replace({ ...rest, ...change });
  };

  // The kind is worth a mention only while more than one is showing.
  const showKind = !route.kind && model.chips.length > 1;
  const filtered = hasFilters(route);

  return (
    <>
      <PageHead title={model.title} subtitle={entriesLabel(first.total, "0 entries")} nav={nav} />
      <div className="dg-browser-controls">
        {model.chips.length ? (
          <div className="dg-browser-chips" role="radiogroup" aria-label="Kind">
            {[{ kind: undefined as string | undefined, label: "All" }, ...model.chips].map((chip) => (
              <button
                key={chip.kind ?? ""}
                role="radio"
                aria-checked={route.kind === chip.kind}
                className={route.kind === chip.kind ? "dg-browser-chip is-active" : "dg-browser-chip"}
                onClick={() => update(chip.kind ? { kind: chip.kind } : { kind: undefined })}
              >
                {chip.label}
              </button>
            ))}
          </div>
        ) : null}
        <select
          className="dropdown dg-browser-source"
          aria-label="Source"
          value={route.source ?? ""}
          onChange={(e) => update({ source: e.target.value || undefined })}
        >
          <option value="">All sources</option>
          {model.sources.map((s) => (
            <option key={s.key} value={s.key}>
              {s.name}
            </option>
          ))}
        </select>
        <input
          type="search"
          className="dg-browser-filter"
          placeholder="Filter by name or id"
          aria-label="Filter"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        {model.sourcebook ? (
          <button className="dg-browser-chip is-active" onClick={() => update({ sourcebook: undefined })}>
            {model.sourcebook.name}
            <Icon name="x" />
            <span className="dg-sr-only">Show every sourcebook</span>
          </button>
        ) : null}
      </div>
      {items.length === 0 ? (
        filtered ? (
          <div className="dg-browser-empty">
            <p className="dg-browser-empty-title">Nothing matches</p>
            <button
              onClick={() => {
                setText("");
                shownOnArrival.current = undefined;
                nav.replace(clearFilters(route));
              }}
            >
              Clear filters
            </button>
          </div>
        ) : (
          <div className="dg-browser-empty">
            <p className="dg-browser-empty-title">Nothing here yet</p>
            <p>None of the vault's sources supplies any {model.title.toLowerCase()}. Add a source that does, or switch one on.</p>
          </div>
        )
      ) : (
        <div className="dg-browser-list">
          {items.map((entity) => (
            <EntityRow key={entity.id} entity={entity} showKind={showKind} onOpen={() => nav.go({ type: "entity", id: entity.id })} />
          ))}
          {next ? (
            <button className="dg-browser-row dg-browser-more" onClick={showMore}>
              Show more
              <span className="dg-browser-row-count">
                {items.length} of {first.total.toLocaleString("en-US")}
              </span>
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}

function EntityRow({ entity, showKind, onOpen }: { entity: EntitySummary; showKind: boolean; onOpen: () => void }): ReactNode {
  return (
    <button className="dg-browser-row dg-browser-entity-row" onClick={onOpen}>
      <span className="dg-browser-row-text">
        <span className="dg-browser-row-name">{entity.name}</span>
        <span className="dg-browser-row-detail">{rowDetail(entity, showKind)}</span>
      </span>
      {entity.patched ? <span className="dg-browser-badge">Patched</span> : null}
    </button>
  );
}

function PageHead({ title, subtitle, nav }: { title: string; subtitle?: string; nav: Nav }): ReactNode {
  return (
    <div className="dg-browser-head">
      {nav.back ? (
        <button className="dg-browser-back clickable-icon" onClick={nav.back}>
          <Icon name="chevron-left" />
          <span className="dg-sr-only">Back</span>
        </button>
      ) : null}
      <div className="dg-browser-head-text">
        <h1 className="dg-browser-title">{title}</h1>
        {subtitle ? <div className="dg-browser-subtitle">{subtitle}</div> : null}
      </div>
    </div>
  );
}

// -- an entity ------------------------------------------------------------------------------

function EntityPage({ id, nav }: { id: string; nav: Nav }): ReactNode {
  const { catalog, token } = useVaultCatalog();
  const view = useMemo(() => catalog.entity(id, "vault"), [catalog, token, id]);
  const element = view?.element ?? view?.unpatched;

  if (!view || !element)
    return (
      <>
        <PageHead title={id} nav={nav} />
        <div className="dg-browser-empty">
          <p className="dg-browser-empty-title">This element is no longer available.</p>
        </div>
      </>
    );

  const source = view.origin?.sourceName ?? view.suppliers[0]?.name;
  const copy = () => {
    void navigator.clipboard.writeText(id).then(
      () => new Notice("Id copied"),
      () => new Notice("Couldn't copy the id"),
    );
  };

  return (
    <>
      <PageHead title={element.name} subtitle={[view.kindLabel, source].filter(Boolean).join(" · ")} nav={nav} />
      {view.deleted ? (
        <div className="dg-browser-banner">Deleted by a patch. This is the element as its source has it.</div>
      ) : view.patched ? (
        <div className="dg-browser-badges">
          <span className="dg-browser-badge">Patched</span>
        </div>
      ) : null}
      <div className="dg-browser-entity-text">
        {element.text ? <Markdown source={element.text} /> : <p className="dg-browser-muted">This element has no text.</p>}
      </div>
      <dl className="dg-browser-facts">
        <dt>Id</dt>
        <dd>
          <code>{id}</code>
          <button className="dg-browser-copy clickable-icon" onClick={copy}>
            <Icon name="copy" />
            <span className="dg-sr-only">Copy id</span>
          </button>
        </dd>
        {element.tags?.length ? (
          <>
            <dt>Tags</dt>
            <dd className="dg-browser-tags">
              {element.tags.map((tag) => (
                <span key={tag} className="dg-browser-tag">
                  {tag}
                </span>
              ))}
            </dd>
          </>
        ) : null}
      </dl>
    </>
  );
}
