/**
 * A category's or a kind's list (docs/specs/content-browser-landing-spec.md): its title and
 * count, the kind chips, source dropdown and filter box, and the rows, fifty at a time. A row
 * selects; the reader beside or over the list shows the selection.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ResultsRoute } from "../../../core/browser/route";
import type { EntitySummary } from "../../../core/content/catalog";
import { Icon } from "../components";
import { clearFilters, entriesLabel, firstPage, hasFilters, nextPage, resultsModel, resultsQuery } from "./model";
import { EntityRow, ListHead, useBrowserNav, useDebounced, useVaultCatalog, useVisibleIds } from "./parts";

export function Results({ route }: { route: ResultsRoute }): ReactNode {
  const nav = useBrowserNav();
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
  useVisibleIds(items.map((e) => e.id));

  // Every change below keeps the selection: the reader stays on what it was showing.
  const update = (change: Partial<ResultsRoute>) => {
    shownOnArrival.current = undefined;
    const { shown: _shown, ...rest } = route;
    nav.replace({ ...rest, ...change });
  };
  const showMore = () => {
    if (!next) return;
    const page = nextPage(catalog, query, next);
    setMore({ for: first, items: [...(extra?.items ?? []), ...page.items], ...(page.next ? { next: page.next } : {}) });
    nav.replace({ ...route, shown: items.length + page.items.length });
  };

  const [text, setText] = useState(route.text);
  // What the box last sent, so a filter set from elsewhere (`openContentBrowser`, "Show all in …")
  // is written into it, never one that has since been typed past.
  const sent = useRef(route.text);
  useDebounced(text, route.text, (value) => {
    sent.current = value;
    update({ text: value });
  });
  useEffect(() => {
    if (route.text !== sent.current) setText((sent.current = route.text));
  }, [route.text]);

  // The kind is worth a mention only while more than one is showing.
  const showKind = !route.kind && model.chips.length > 1;

  return (
    <div className="dg-browser-page">
      <ListHead title={model.title} count={entriesLabel(first.total, "0 entries")} />
      <div className="dg-browser-controls">
        {model.chips.length ? (
          <div className="dg-browser-chips" role="radiogroup" aria-label="Kind">
            {[{ kind: undefined as string | undefined, label: "All" }, ...model.chips].map((chip) => (
              <button
                key={chip.kind ?? ""}
                role="radio"
                aria-checked={route.kind === chip.kind}
                className={route.kind === chip.kind ? "dg-browser-chip is-active" : "dg-browser-chip"}
                onClick={() => update({ kind: chip.kind })}
              >
                {chip.label}
              </button>
            ))}
          </div>
        ) : null}
        <select className="dropdown dg-browser-source" aria-label="Source" value={route.source ?? ""} onChange={(e) => update({ source: e.target.value || undefined })}>
          <option value="">All sources</option>
          {model.sources.map((s) => (
            <option key={s.key} value={s.key}>
              {s.name}
            </option>
          ))}
        </select>
        <input type="search" className="dg-browser-filter" placeholder="Filter by name or id" aria-label="Filter" value={text} onChange={(e) => setText(e.target.value)} />
        {model.sourcebook ? (
          <button className="dg-browser-chip is-active" onClick={() => update({ sourcebook: undefined })}>
            {model.sourcebook.name}
            <Icon name="x" />
            <span className="dg-sr-only">Show every sourcebook</span>
          </button>
        ) : null}
      </div>
      {items.length === 0 ? (
        hasFilters(route) ? (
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
            <EntityRow key={entity.id} entity={entity} showKind={showKind} selected={route.selected === entity.id} onSelect={() => nav.select(entity.id)} />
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
    </div>
  );
}
