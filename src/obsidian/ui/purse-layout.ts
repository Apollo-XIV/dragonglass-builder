/**
 * How the coin pills share the purse's controls row, as a plain function so it is tested
 * without a view. The pills are laid out in the width left of the transaction and details
 * buttons, which take no part in it.
 *
 * Everything on one row if it fits. If not, empty pills give way, least missed first, until
 * the rest fit; a pill holding coins never does, and a pill given way comes back as soon as it
 * holds some. If what is left still doesn't fit, it wraps into rows of as even a count as will
 * fit, so a row is never one pill stretched under a full one. Rows are contiguous slices of
 * the denominations' order, whatever has given way.
 */

/** Which empty pill gives way first, by denomination key: the rare coins, then copper, then silver. */
export const DROP_ORDER = ["ep", "pp", "cp", "sp", "gp"];

export interface PillSize {
  key: string;
  /** Its natural width, before a row shares out its spare room. */
  width: number;
  empty: boolean;
}

/** A pill's natural width from its fixed part (padding, coin, border) and the characters it shows. */
export function pillWidth(chars: number, base: number, perChar: number): number {
  return base + Math.max(1, chars) * perChar;
}

/**
 * The rows of pill keys to show, in order, in `available` width with `gap` between pills. A
 * pill left out of every row has given way. An `available` too small for even one pill a row
 * gets one pill a row, which the CSS then squeezes.
 */
export function layoutPills(items: PillSize[], available: number, gap: number): string[][] {
  if (items.length === 0) return [];
  let kept = items;
  for (const key of DROP_ORDER) {
    if (fits(kept, available, gap)) break;
    // The last pill always stays, so an empty purse still has a field to type into.
    if (kept.length === 1) break;
    if (kept.some((p) => p.key === key && p.empty)) kept = kept.filter((p) => p.key !== key);
  }
  return wrap(kept, available, gap).map((row) => row.map((p) => p.key));
}

function rowWidth(row: PillSize[], gap: number): number {
  return row.reduce((sum, p) => sum + p.width, 0) + gap * Math.max(0, row.length - 1);
}

function fits(row: PillSize[], available: number, gap: number): boolean {
  // Half a pixel of slack, for widths measured to a fraction.
  return rowWidth(row, gap) <= available + 0.5;
}

/**
 * The fewest rows that fit. Among the splits into that many, the most even count of pills a
 * row wins, then the narrowest widest row, then the one with more on top.
 */
function wrap(pills: PillSize[], available: number, gap: number): PillSize[][] {
  for (let count = 1; count <= pills.length; count++) {
    let best: { rows: PillSize[][]; spread: number; widest: number } | undefined;
    for (const sizes of splits(pills.length, count)) {
      const rows: PillSize[][] = [];
      let at = 0;
      for (const size of sizes) rows.push(pills.slice(at, (at += size)));
      if (!rows.every((row) => fits(row, available, gap))) continue;
      const spread = Math.max(...sizes) - Math.min(...sizes);
      const widest = Math.max(...rows.map((row) => rowWidth(row, gap)));
      // `splits` yields the top-heavy splits first, so a tie keeps the one found first.
      if (!best || spread < best.spread || (spread === best.spread && widest < best.widest - 0.5)) {
        best = { rows, spread, widest };
      }
    }
    if (best) return best.rows;
  }
  return pills.map((p) => [p]);
}

/** Every way to write `n` as `count` positive row sizes in order, the largest first row first. */
function* splits(n: number, count: number): Generator<number[]> {
  if (count === 1) {
    yield [n];
    return;
  }
  for (let first = n - count + 1; first >= 1; first--) {
    for (const rest of splits(n - first, count - 1)) yield [first, ...rest];
  }
}
