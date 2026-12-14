/**
 * The "All kinds" list: every browsable kind that has an entity, in `order`, categorised or
 * not, so no kind is out of reach. A row opens that kind's list; there is no reader here.
 */

import { useMemo, type ReactNode } from "react";
import { Icon } from "../components";
import { kindRows } from "./model";
import { ListHead, useBrowserNav, useVaultCatalog } from "./parts";

export function KindsList(): ReactNode {
  const nav = useBrowserNav();
  const { catalog, token } = useVaultCatalog();
  const rows = useMemo(() => kindRows(catalog), [catalog, token]);
  return (
    <div className="dg-browser-page">
      <ListHead title="All kinds" count={`${rows.length} ${rows.length === 1 ? "kind" : "kinds"}`} />
      <div className="dg-browser-list">
        {rows.map((row) => (
          <button key={row.kind} className="dg-browser-row dg-browser-kind-row" onClick={() => nav.go({ type: "results", target: { kind: row.kind }, text: "" })}>
            <span className="dg-browser-row-name">{row.label}</span>
            <span className="dg-browser-row-count">{row.count.toLocaleString("en-US")}</span>
            <Icon name="chevron-right" className="dg-browser-row-chevron" />
          </button>
        ))}
      </div>
    </div>
  );
}
