/**
 * Rolling dice. The notation arriving here has already had its expressions
 * substituted by the resolver ("2d6 + 3"), so this only has to understand dice.
 *
 * The random source is a parameter so tests can roll known numbers, and so a
 * future shared-dice-server or seeded-replay feature has somewhere to plug in.
 */

export type Rng = () => number;

export interface DieRoll {
  sides: number;
  value: number;
  /** Rolled but not counted: the loser of an advantage pair. */
  dropped?: boolean;
}

export interface RollResult {
  /** The notation as rolled, after any critical doubling. */
  notation: string;
  dice: DieRoll[];
  /** The flat part, summed. */
  modifier: number;
  total: number;
  /** The face of a single d20, for the natural 20 and natural 1 tags. */
  natural?: number;
}

export interface RollOptions {
  advantage?: boolean;
  disadvantage?: boolean;
  /** Doubles the dice, not the modifier. */
  critical?: boolean;
}

const TERM = /([+-]?)\s*(?:(\d*)d(\d+)|(\d+))/gi;

export function defaultRng(): number {
  return Math.random();
}

export function rollDie(sides: number, rng: Rng = defaultRng): number {
  return Math.floor(rng() * sides) + 1;
}

/**
 * Rolls a notation like "1d20 + 5", "2d6+3" or a bare "+4" (treated as a flat
 * bonus with no dice). Unparseable notation yields a zero result rather than
 * throwing: a weapon with odd damage text should still be readable on the sheet.
 */
export function rollNotation(notation: string, rng: Rng = defaultRng, options: RollOptions = {}): RollResult {
  const dice: DieRoll[] = [];
  let modifier = 0;

  for (const match of notation.matchAll(TERM)) {
    const sign = match[1] === "-" ? -1 : 1;
    if (match[3]) {
      const count = (match[2] ? Number(match[2]) : 1) * (options.critical ? 2 : 1);
      const sides = Number(match[3]);
      for (let i = 0; i < count; i++) dice.push({ sides, value: sign * rollDie(sides, rng) });
    } else if (match[4]) modifier += sign * Number(match[4]);
  }

  // Advantage and disadvantage apply to the single d20 of a check, never to
  // damage dice, so the pair is only rolled when there is exactly one d20.
  const d20s = dice.filter((d) => d.sides === 20);
  if ((options.advantage || options.disadvantage) && d20s.length === 1) {
    const first = d20s[0];
    const second: DieRoll = { sides: 20, value: rollDie(20, rng) };
    const keepSecond = options.advantage ? second.value > first.value : second.value < first.value;
    if (keepSecond) first.dropped = true;
    else second.dropped = true;
    dice.splice(dice.indexOf(first) + 1, 0, second);
  }

  const total = dice.reduce((sum, d) => (d.dropped ? sum : sum + d.value), modifier);
  const kept = dice.filter((d) => !d.dropped);
  const naturalDie = kept.length === 1 && kept[0].sides === 20 ? kept[0] : undefined;

  return {
    notation: options.critical ? `${notation} (critical)` : notation,
    dice,
    modifier,
    total,
    natural: naturalDie ? Math.abs(naturalDie.value) : undefined,
  };
}

/** The lowest and highest total a notation can roll; unparseable notation is 0 to 0. */
export function diceRange(notation: string): { min: number; max: number } {
  let min = 0;
  let max = 0;
  for (const match of notation.matchAll(TERM)) {
    const sign = match[1] === "-" ? -1 : 1;
    if (match[3]) {
      const count = match[2] ? Number(match[2]) : 1;
      const sides = Number(match[3]);
      min += sign > 0 ? count : -count * sides;
      max += sign > 0 ? count * sides : -count;
    } else if (match[4]) {
      min += sign * Number(match[4]);
      max += sign * Number(match[4]);
    }
  }
  return { min, max };
}

/** "d20 17 (9 dropped) + 5", for the toast's detail line. */
export function describeRoll(result: RollResult): string {
  const parts = result.dice.map((d) =>
    d.dropped ? `(${Math.abs(d.value)})` : String(Math.abs(d.value)),
  );
  const diceText = parts.length ? `${parts.join(" ")}` : "";
  const mod = result.modifier === 0 ? "" : result.modifier > 0 ? ` + ${result.modifier}` : ` − ${-result.modifier}`;
  return `${diceText}${mod}`.trim();
}

/** One `+`/`-` separated term of notation: dice of one size, a flat number, or text kept as written. */
type Term = { sign: 1 | -1; count: number; sides: number } | { sign: 1 | -1; flat: number } | { sign: 1 | -1; text: string };

function termsOf(notation: string): Term[] {
  const terms: Term[] = [];
  for (const raw of notation.trim().split(/\s*(?=[+-])/)) {
    const m = raw.match(/^([+-]?)\s*(.*)$/)!;
    const sign = m[1] === "-" ? -1 : 1;
    const body = m[2].trim();
    if (!body) continue;
    const dice = body.match(/^(\d*)d(\d+)$/i);
    if (dice) terms.push({ sign, count: dice[1] ? Number(dice[1]) : 1, sides: Number(dice[2]) });
    else if (/^\d+$/.test(body)) terms.push({ sign, flat: Number(body) });
    else terms.push({ sign, text: body });
  }
  return terms;
}

/**
 * `base` plus `step` taken `times` times, like terms merged: ("8d6", "1d6", 2) → "10d6".
 * Works on resolved notation: dice of a size the base has join it, flat numbers join its
 * flat number, and anything else is appended in order. Text that is not a die or a number
 * (an `@spent` the sheet fills in later) is kept where it was.
 */
export function addDice(base: string, step: string, times: number): string {
  if (times <= 0 || !step.trim()) return base;
  const terms = termsOf(base);
  for (const add of termsOf(step)) {
    if ("count" in add) {
      const same = terms.find((t): t is Extract<Term, { count: number }> => "count" in t && t.sides === add.sides && t.sign === add.sign);
      if (same) same.count += add.count * times;
      else terms.push({ ...add, count: add.count * times });
    } else if ("flat" in add) {
      const flat = terms.find((t): t is Extract<Term, { flat: number }> => "flat" in t);
      const value = (flat ? flat.sign * flat.flat : 0) + add.sign * add.flat * times;
      if (flat) Object.assign(flat, { sign: value < 0 ? -1 : 1, flat: Math.abs(value) });
      else terms.push({ sign: value < 0 ? -1 : 1, flat: Math.abs(value) });
    } else for (let i = 0; i < times; i++) terms.push(add);
  }
  return terms
    .map((t, i) => {
      const body = "count" in t ? `${t.count}d${t.sides}` : "flat" in t ? String(t.flat) : t.text;
      if (i === 0) return t.sign < 0 ? `-${body}` : body;
      return `${t.sign < 0 ? "-" : "+"} ${body}`;
    })
    .join(" ");
}
