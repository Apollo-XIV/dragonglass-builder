/**
 * How many spells of each level a class could have come to hold.
 *
 * A total and a ceiling are not enough. A Bard 5 knows eight spells and has 3rd-level slots,
 * but cannot know eight 3rd-level spells: 3rd level only opened at Bard 5, where the Bard
 * gained one spell and could swap one. So for each spell level `n` the bound is a **reach**:
 * the spells gained or swapped at the class levels where `n` was already learnable, summed.
 *
 *   reach(n) = min(cap, Σ over class levels l with ceiling(l) ≥ n of gain(l) + swap(l))
 *
 * It needs no history of which spell was learned when. The class levels in the build are the
 * history, so a character built straight to level 5 gets the same answer as one levelled up a
 * level at a time, and a hand-edited spells file is checked the same way as any other.
 */

/** One class level's figures: the repertoire's size and the highest spell level learnable. */
export interface LearnStep {
  total: number;
  ceiling: number;
}

export interface SpellReach {
  /** The repertoire's size at the current class level. */
  cap: number;
  /** Highest spell level learnable now. */
  ceiling: number;
  /** For spell levels 1..9 (index 0 is level 1): the most that may be of that level or higher. */
  reach: number[];
  /** Held spells of that level or higher, same indexing. */
  held: number[];
  /**
   * How many more spells of that level may still be added, same indexing. Adding a level-n
   * spell raises the count at every level up to n, so this is the least room among them.
   */
  room: number[];
  /** Spells gained and spells that may be swapped at the current class level. */
  gain: number;
  swap: number;
  /**
   * The highest learnable spell level whose reach is exceeded, when one is. Level 1 is the total
   * and a level above the ceiling is the spell's own fault; both are reported elsewhere.
   */
  exceeded?: { level: number; held: number; reach: number };
}

/** Reach at spell levels 1..9 for a class with these steps, `steps[0]` being class level 1. */
export function reachOf(steps: LearnStep[], swapSpells: number): number[] {
  const cap = steps.length ? steps[steps.length - 1]!.total : 0;
  return Array.from({ length: 9 }, (_, i) => {
    const n = i + 1;
    let sum = 0;
    steps.forEach((step, l) => {
      if (step.ceiling < n) return;
      const gain = Math.max(0, step.total - (l === 0 ? 0 : steps[l - 1]!.total));
      // Nothing to replace at the first level.
      sum += gain + (l === 0 ? 0 : swapSpells);
    });
    return Math.max(0, Math.min(cap, sum));
  });
}

/**
 * The reach worked out for a class, against the spell levels it holds (only spells that
 * count: not extras, grants or free picks).
 */
export function learnPlan(steps: LearnStep[], swapSpells: number, heldLevels: number[]): SpellReach {
  const last = steps[steps.length - 1];
  const cap = last?.total ?? 0;
  const reach = reachOf(steps, swapSpells);
  const held = reach.map((_, i) => heldLevels.filter((lv) => lv >= i + 1).length);
  const room: number[] = [];
  let least = Infinity;
  for (let i = 0; i < 9; i++) {
    least = Math.min(least, reach[i]! - held[i]!);
    room.push(Math.max(0, least));
  }
  let exceeded: SpellReach["exceeded"];
  // Above the ceiling the reach is nothing, and a spell there is a level too high, which is
  // said of the spell itself (`spell-level-too-high`); this is only for levels it can learn.
  const top = Math.min(9, last?.ceiling ?? 0);
  for (let i = top - 1; i >= 1; i--)
    if (held[i]! > reach[i]!) {
      exceeded = { level: i + 1, held: held[i]!, reach: reach[i]! };
      break;
    }
  const prev = steps.length > 1 ? steps[steps.length - 2]!.total : 0;
  return {
    cap,
    ceiling: last?.ceiling ?? 0,
    reach,
    held,
    room,
    gain: Math.max(0, cap - prev),
    swap: steps.length > 1 ? swapSpells : 0,
    ...(exceeded ? { exceeded } : {}),
  };
}

/**
 * Swaps still open in an edit session: what the levels gained since the save earned, less the
 * saved spells that are gone. A character with no save (being made) swaps nothing, because it
 * has nothing to swap from: every pick is new.
 */
export function swapsLeft(
  swapSpells: number,
  levelsNow: number,
  levelsSaved: number,
  savedIds: readonly string[],
  nowIds: ReadonlySet<string>,
): { earned: number; used: number; left: number } {
  // A class first taken in this session has nothing to swap at its first level either.
  const earned = Math.max(0, levelsNow - Math.max(levelsSaved, 1)) * swapSpells;
  const used = savedIds.filter((id) => !nowIds.has(id)).length;
  return { earned, used, left: earned - used };
}
