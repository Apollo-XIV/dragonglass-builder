/**
 * "What it changes": a patch's ops grouped by the entity they touch, one row each, with a sign
 * (adds, removes, changes), the entity's name and kind, and a few words. A row opens the entity
 * in the content browser. The grouping and the words are core's (`changesOf`); this resolves
 * names against the scope and draws the list.
 */

import { useState, type ReactNode } from "react";
import type { Catalog, CatalogScope } from "../../../core/content/catalog";
import { changesOf, type EntityChange, type LayerReport, type Patch } from "../../../core/patch";
import { Icon } from "../components";

export interface ChangeRow extends EntityChange {
  /** Absent for an orphan: nothing in scope has the id. */
  name?: string;
  kind?: string;
}

/** The rows for a patch in a scope: names from the scope, or from the patch's own `put` for an entry the scope doesn't have. */
export function changeRows(catalog: Catalog, scope: CatalogScope, patch: Pick<Patch, "ops">, report?: LayerReport): ChangeRow[] {
  const entities = new Map<string, ReturnType<Catalog["entity"]>>();
  const entity = (id: string) => {
    if (!entities.has(id)) entities.set(id, catalog.entity(id, scope));
    return entities.get(id);
  };
  const changes = changesOf(patch.ops, {
    ...(report ? { stale: report.stale.map((s) => s.index), orphans: report.orphans.map((o) => o.index) } : {}),
    exists: (id) => !!entity(id)?.unpatched,
  });
  return changes.map((c) => {
    const found = entity(c.id);
    const el = found?.element ?? found?.unpatched;
    const put = c.ops.map((i) => patch.ops[i]).find((op) => op.op === "put");
    const name = el?.name ?? (put?.op === "put" ? put.value.name : undefined);
    const kind = found ? found.kindLabel : put?.op === "put" ? put.value.kind : undefined;
    // Not in scope and nothing here makes it: an orphan, whether or not the overlay has said so.
    return { ...c, orphan: c.orphan || (!found && !put), ...(name ? { name } : {}), ...(kind ? { kind } : {}) };
  });
}

/** How many rows show before "Show all". */
const FIRST_ROWS = 5;

const CHIP: Record<EntityChange["sign"], { glyph: string; label: string }> = {
  add: { glyph: "+", label: "Adds" },
  remove: { glyph: "−", label: "Removes" },
  change: { glyph: "~", label: "Changes" },
};

export function PatchChangeList({ rows, onOpen }: { rows: readonly ChangeRow[]; onOpen: (id: string) => void }): ReactNode {
  const [all, setAll] = useState(false);
  if (!rows.length) return <p className="dg-cm-empty">No edits yet.</p>;
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  return (
    <div className="dg-cm-panel">
      <ul className="dg-cm-changes">
        {shown.map((row) => (
          <li key={row.id}>
            <button className="dg-cm-change dg-cm-icon-button" onClick={() => onOpen(row.id)}>
              <span className="dg-cm-chip" data-sign={row.sign} data-stale={row.stale || undefined} aria-hidden="true">
                {CHIP[row.sign].glyph}
              </span>
              <span className="dg-cm-change-text">
                <span className="dg-cm-change-name">
                  <span className="dg-sr-only">{CHIP[row.sign].label}: </span>
                  {row.name ?? <em>{row.id}</em>}
                  {row.kind && <span className="dg-cm-change-kind">{row.kind}</span>}
                </span>
                <span className="dg-cm-change-summary">
                  {row.orphan ? "Not found" : row.summary}
                  {row.stale && <span className="dg-cm-change-stale"> · out of date</span>}
                </span>
              </span>
              <Icon name="chevron-right" />
            </button>
          </li>
        ))}
      </ul>
      {!all && rows.length > FIRST_ROWS && (
        <button className="dg-cm-show-all dg-cm-icon-button" onClick={() => setAll(true)}>
          Show all {rows.length} entries
        </button>
      )}
    </div>
  );
}
