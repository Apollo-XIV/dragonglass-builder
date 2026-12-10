/**
 * Browsing and editing one source's elements: filterable by kind (from
 * `index.allKindDefs()`, never a hand-written list) and by text, with the add/edit/
 * remove actions a writable source gets and a read-only source doesn't.
 *
 * It reads through the catalog (`Catalog.query`, `Catalog.entity`), a page at a time, never
 * the index's whole list. Its sourcebook filter starts as the scope's allow-list, which the
 * reader can lift: here it is a default, not a wall (spec §5).
 *
 * It edits the source itself, so what it hands the wizard is always the source's own element
 * (`editSeed`), never the patched one the scope uses: saving that would bake every enabled
 * patch into the source's file. For the same reason it lists what a patch deleted, too.
 */

import { useMemo, useState, type ReactNode } from "react";
import { Notice } from "obsidian";
import type { ContentIndex } from "../../core/content";
import type { Catalog, CatalogScope } from "../../core/content/catalog";
import { activeCount, type SourceFilter } from "../../core/content/source-filter";
import type { Element } from "../../core/types";
import type { SourceTarget } from "../sources";
import { isWritableSource } from "../sources";
import { removeElement } from "../content-editor";
import { usePlugin } from "./context";
import { Empty, Pill, Section } from "./components";
import { ContentWizard } from "./content-wizard";

type Target = { mode: "new" } | { mode: "edit"; element: Element; file?: string };

/** How many rows a page adds. */
const PAGE = 100;

/**
 * What editing an id in its source starts from: the winning source's element before any patch,
 * and the file it lives in. Undefined for an id only a patch supplies, which no source holds.
 */
export function editSeed(catalog: Catalog, index: ContentIndex, id: string, scope: CatalogScope = "vault"): { element: Element; file?: string } | undefined {
  const element = catalog.entity(id, scope)?.unpatched;
  if (!element) return undefined;
  const file = index.sourceOrigin(id)?.file;
  return { element, ...(file ? { file } : {}) };
}

export function SourceBrowser({
  index,
  scope = "vault",
  source,
  startNew,
  allowList,
  onClose,
}: {
  index: ContentIndex;
  /** Whose view of the content: the vault's, or a character's. */
  scope?: CatalogScope;
  source: SourceTarget;
  /** Opens straight into "new entry", for a source just created from scratch. */
  startNew?: boolean;
  /** The scope's allow-list, which the browser's filter starts as. */
  allowList?: SourceFilter;
  onClose: () => void;
}): ReactNode {
  const { plugin } = usePlugin();
  const writable = isWritableSource(source.location);
  const [kindFilter, setKindFilter] = useState("");
  const [text, setText] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [allowed, setAllowed] = useState(activeCount(allowList ?? {}) > 0);
  const [target, setTarget] = useState<Target | undefined>(startNew ? { mode: "new" } : undefined);

  const catalog = plugin.catalog;
  const kinds = useMemo(() => index.allKindDefs().map((k) => k.key), [index]);
  const all = catalog.query({ source: source.key, limit: 1 }, scope).total;
  const page = catalog.query(
    {
      source: source.key,
      ...(kindFilter ? { kind: kindFilter } : {}),
      ...(text.trim() ? { text: text.trim() } : {}),
      ...(allowed && allowList ? { filter: allowList } : {}),
      deleted: true,
      limit,
    },
    scope,
  );
  const edit = (id: string): void => {
    const seed = editSeed(catalog, index, id, scope);
    if (seed) setTarget({ mode: "edit", ...seed });
  };

  if (target)
    return (
      <ContentWizard
        index={index}
        target={source}
        initial={target.mode === "edit" ? target.element : undefined}
        originFile={target.mode === "edit" ? target.file : undefined}
        onSaved={() => setTarget(undefined)}
        onCancel={() => setTarget(undefined)}
      />
    );

  const remove = async (id: string): Promise<void> => {
    const seed = editSeed(catalog, index, id, scope);
    if (!seed) return;
    const { element, file } = seed;
    if (!file) {
      new Notice(`Can't find which file "${element.id}" lives in.`);
      return;
    }
    await removeElement(plugin.sources, source, element.id, file);
    await plugin.reloadSources();
    new Notice(`Removed "${element.name}"`);
  };

  return (
    <Section
      title={`Browse ${source.name}`}
      action={
        <button className="dg-button is-quiet" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="dg-filters">
        <select className="dg-select is-inline" value={kindFilter} onChange={(e) => setKindFilter(e.currentTarget.value)}>
          <option value="">Every kind</option>
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {index.kindLabel(kind, true)}
            </option>
          ))}
        </select>
        <input
          type="text"
          placeholder="Filter by name or id"
          value={text}
          onChange={(e) => {
            setText(e.currentTarget.value);
            setLimit(PAGE);
          }}
        />
        {activeCount(allowList ?? {}) > 0 ? (
          <label className="dg-field">
            <input type="checkbox" checked={allowed} onChange={(e) => setAllowed(e.currentTarget.checked)} />
            <span>Only the allow-list's books</span>
          </label>
        ) : null}
        {writable ? (
          <button className="dg-button is-cta" onClick={() => setTarget({ mode: "new" })}>
            Add entry
          </button>
        ) : (
          <Pill tone="info">read-only</Pill>
        )}
      </div>

      {page.items.length === 0 ? (
        <Empty>{all === 0 ? "This source has no elements loaded yet." : "Nothing matches that filter."}</Empty>
      ) : (
        <ul className="dg-source-list">
          {page.items.map((row) => (
            <li key={row.id}>
              <div className="dg-element-head">
                <strong>{row.name}</strong>
                <Pill>{row.kindLabel}</Pill>
                {row.abbreviation ? <Pill>{row.abbreviation}</Pill> : null}
                {row.sourceName ? <span className="dg-muted">{row.sourceName}</span> : null}
                {row.patched ? <Pill tone="warn">patched</Pill> : null}
                {row.deleted ? <Pill tone="warn">deleted by a patch</Pill> : null}
                {writable ? (
                  <>
                    <button className="dg-button is-quiet" onClick={() => edit(row.id)}>
                      Edit
                    </button>
                    <button className="dg-button is-quiet is-damage" onClick={() => void remove(row.id)}>
                      Remove
                    </button>
                  </>
                ) : (
                  <button
                    className="dg-button is-quiet"
                    onClick={() => edit(row.id)}
                    title="Read-only sources can be viewed but not saved"
                  >
                    View
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {page.next ? (
        <button className="dg-button is-quiet" onClick={() => setLimit((n) => n + PAGE)}>
          Show more ({page.total - page.items.length} left)
        </button>
      ) : null}
    </Section>
  );
}
