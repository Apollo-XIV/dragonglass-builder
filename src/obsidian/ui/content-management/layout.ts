/**
 * How the content manager's three section cards share the height below its title (the main
 * screen spec's layout rules). Pure, so the rule is tested without a DOM: the screen measures
 * each card and hands the numbers in.
 */

export interface SectionNeed {
  /** The card's height with every row showing: header and body together. */
  natural: number;
  /** Its header and its first row: never shown shorter than this. */
  min: number;
}

/**
 * Each card starts with an equal share of `available`. One that needs no more than its share
 * takes what it needs, and one whose floor is above its share takes its floor; either way it
 * is settled, and the rest share what is left. That repeats until a round settles nothing,
 * when the cards still open take an equal share each and scroll inside it. So space a short
 * card leaves goes to the long ones, and when every card fits, the leftover stays empty below
 * them rather than stretching any.
 */
export function shareHeights(available: number, needs: readonly SectionNeed[]): number[] {
  const out = needs.map(() => 0);
  let open = needs.map((_, i) => i);
  let pool = Math.max(0, available);
  while (open.length) {
    const share = pool / open.length;
    const settled = open.filter((i) => needs[i].natural <= share || floor(needs[i]) >= share);
    if (!settled.length) {
      for (const i of open) out[i] = share;
      break;
    }
    for (const i of settled) {
      out[i] = needs[i].natural <= share ? needs[i].natural : floor(needs[i]);
      pool -= out[i];
    }
    open = open.filter((i) => !settled.includes(i));
  }
  return out;
}

/** A card's floor never asks for more than its whole content. */
function floor(need: SectionNeed): number {
  return Math.min(need.min, need.natural);
}
