/**
 * Search (docs/specs/content-browser-landing-spec.md): one catalog query across every kind,
 * grouped by kind on the client, prefix matches first. A result selects into the reader, as a
 * list row does; "Show all in …" opens that kind's list with the text in its filter.
 */

import { useMemo, type ReactNode } from "react";
import type { SearchRoute } from "../../../core/browser/route";
import { search, SEARCH_LIMIT } from "./model";
import { EntityRow, useBrowserNav, useVaultCatalog, useVisibleIds } from "./parts";

export function Search({ route }: { route: SearchRoute }): ReactNode {
  const nav = useBrowserNav();
  const { catalog, token } = useVaultCatalog();
  const results = useMemo(() => search(catalog, route.text), [catalog, token, route.text]);
  useVisibleIds(results.groups.flatMap((g) => g.rows.map((r) => r.id)));
  const text = route.text.trim();

  return (
    <div className="dg-browser-page">
      {results.truncated ? (
        <p className="dg-browser-note">
          Showing the first {SEARCH_LIMIT} of {results.total.toLocaleString("en-US")} matches. Keep typing to narrow.
        </p>
      ) : null}
      {results.groups.length === 0 ? (
        <div className="dg-browser-empty">
          <p className="dg-browser-empty-title">No matches for “{text}”</p>
        </div>
      ) : (
        results.groups.map((group) => (
          <section key={group.kind} className="dg-browser-section">
            <h2 className="dg-browser-heading">
              {group.label} <span className="dg-browser-heading-count">{group.loaded}</span>
            </h2>
            <div className="dg-browser-list">
              {group.rows.map((entity) => (
                <EntityRow key={entity.id} entity={entity} showKind={false} selected={route.selected === entity.id} onSelect={() => nav.select(entity.id)} />
              ))}
              {group.more ? (
                <button className="dg-browser-row dg-browser-more" onClick={() => nav.go({ type: "results", target: { kind: group.kind }, text })}>
                  Show all in {group.label}
                </button>
              ) : null}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
