/**
 * The purse's timings, as plain functions so they are tested without a view. The CSS plays
 * the field's grow and shrink; these say how long each number rolls, and when the closing
 * field's edge uncovers each coin pill so that pill can stop just after.
 */

/** The field growing over the coin pills, and shrinking back. Matches `--dg-purse-grow`. */
export const GROW_MS = 220;
/** The field's fill darkening once it is open, and returning before it shrinks. Matches `--dg-purse-fill`. */
export const FILL_MS = 140;
/** How long a pill keeps rolling after the closing edge has uncovered it. */
export const SETTLE_MS = 150;
/** The RESULT value rolling back to ON HAND's after a cancel. */
export const CANCEL_ROLL_MS = 250;
/** The RESULT value following what is typed. */
export const TYPING_ROLL_MS = 160;

/**
 * How long a number rolls for a change of `change` in the smallest coin: longer for more, but
 * by its logarithm, so 10,000G takes noticeably longer than 100G and not a hundred times as long.
 */
export function reelDuration(change: number): number {
  const size = Math.abs(change);
  if (!size) return 0;
  return Math.min(2500, Math.max(500, 500 + 350 * Math.log10(size)));
}

/** The grow and shrink's easing, ease-out cubic: `cubic-bezier(0.33, 1, 0.68, 1)` in the CSS. */
export function easeOut(t: number): number {
  return 1 - (1 - t) ** 3;
}

/** The time, as a fraction of the shrink, at which the eased edge has covered `distance` of its travel. */
export function easeOutInverse(distance: number): number {
  const d = Math.min(1, Math.max(0, distance));
  return 1 - Math.cbrt(1 - d);
}

/** A roll's own easing: quick to start and slow to settle, so the last digits are read landing. */
export function rollEase(t: number): number {
  return 1 - (1 - t) ** 4;
}

/**
 * When the closing field's left edge passes a pill's right edge, so the pill is wholly in view.
 * `pillRight` is measured from the field's left; `travel` is how far the edge moves, from the
 * field's left to the transaction button's. The fill returns first, then the edge moves.
 */
export function edgePassesAt(pillRight: number, travel: number): number {
  if (travel <= 0) return FILL_MS;
  return FILL_MS + GROW_MS * easeOutInverse(pillRight / travel);
}

/**
 * Each coin pill's roll after a confirm: its own duration, but never stopping before the edge
 * has uncovered it. The totals then finish with the last pill.
 */
export function confirmPlan(
  pills: { key: string; change: number; right: number }[],
  travel: number,
  totalsChange: number,
): { pills: Record<string, number>; totals: number } {
  const out: Record<string, number> = {};
  let last = 0;
  for (const pill of pills) {
    if (!pill.change) continue;
    out[pill.key] = Math.max(reelDuration(pill.change), edgePassesAt(pill.right, travel) + SETTLE_MS);
    last = Math.max(last, out[pill.key]);
  }
  return { pills: out, totals: Math.max(reelDuration(totalsChange), last) };
}
