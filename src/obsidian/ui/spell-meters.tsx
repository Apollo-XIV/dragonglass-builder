/**
 * Counts as a player reads them: a pip for each spell up to a dozen, the number beside it.
 * The builder's class card, the spell picker's header and the sheet's Prepared button all
 * draw these, so "3 of 4" looks the same wherever it is counted.
 */

import type { ReactNode } from "react";

/** Past this many a row of pips is harder to count than the number, so it becomes a bar. */
const MAX_PIPS = 12;

export function Pips({ used, cap }: { used: number; cap: number }): ReactNode {
  if (cap > MAX_PIPS) {
    const fill = cap > 0 ? Math.min(1, used / cap) : 0;
    return (
      <span className="dg-pips is-bar" aria-hidden="true">
        <span className="dg-pips-fill" style={{ width: `${fill * 100}%` }} />
      </span>
    );
  }
  return (
    <span className="dg-pips" aria-hidden="true">
      {Array.from({ length: Math.max(cap, used) }, (_, i) => (
        <span key={i} className={i >= cap ? "dg-pip is-over" : i < used ? "dg-pip is-on" : "dg-pip"} />
      ))}
    </span>
  );
}

/** "Cantrips ●●●○ 3 of 4". With no cap there is nothing to fill, so it is the count alone. */
export function Meter({ label, used, cap }: { label: string; used: number; cap?: number }): ReactNode {
  const over = cap !== undefined && used > cap;
  return (
    <span className={over ? "dg-meter is-over" : "dg-meter"}>
      <span className="dg-meter-label">{label}</span>
      {cap !== undefined ? <Pips used={used} cap={cap} /> : null}
      <span className="dg-meter-count">
        {cap !== undefined ? `${used} of ${cap}` : used}
        {over ? <span className="dg-meter-over"> · {used - cap} over</span> : null}
      </span>
    </span>
  );
}
