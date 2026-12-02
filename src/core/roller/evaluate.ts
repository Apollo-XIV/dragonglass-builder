/**
 * Rolling a parsed `RollExpression`. Variables come from a resolver and dice from
 * an `rng`, both parameters, so a test rolls known numbers against a known
 * character.
 */

import { defaultRng, rollDie, type DieRoll, type Rng } from "../dice";
import type { RollExpression } from "./parse";

/** Looks a variable up by its lower-case name; undefined when there is none. */
export interface VariableResolver {
  get(name: string): number | undefined;
  /** Every name it answers to, aliases included: for autocomplete, one day. */
  names(): string[];
}

export type RolledTerm =
  | { type: "dice"; sign: 1 | -1; count: number; sides: number; dice: DieRoll[]; subtotal: number }
  | { type: "number"; sign: 1 | -1; value: number }
  | { type: "variable"; sign: 1 | -1; name: string; value: number };

export interface RolledExpression {
  source: string;
  mode?: RollExpression["mode"];
  terms: RolledTerm[];
  total: number;
  /** The kept face of the roll's only single d20, for the natural 20 and 1 tags. */
  natural?: number;
}

export type EvaluateResult = { ok: true; roll: RolledExpression } | { ok: false; message: string };

const NO_VARIABLES: VariableResolver = { get: () => undefined, names: () => [] };

export function evaluateRoll(
  expr: RollExpression,
  { variables = NO_VARIABLES, rng = defaultRng }: { variables?: VariableResolver; rng?: Rng } = {},
): EvaluateResult {
  // Variables are checked before a die is rolled, so a typo costs nothing.
  for (const term of expr.terms)
    if (term.type === "variable" && variables.get(term.name) === undefined)
      return { ok: false, message: `There is no @${term.name}` };

  const firstD20 = expr.terms.findIndex((t) => t.type === "dice" && t.sides === 20);
  const terms = expr.terms.map((term, index): RolledTerm => {
    if (term.type === "number") return term;
    if (term.type === "variable") return { ...term, value: variables.get(term.name)! };
    const dice: DieRoll[] = [];
    for (let i = 0; i < term.count; i++) dice.push({ sides: term.sides, value: rollDie(term.sides, rng) });
    if (expr.mode && index === firstD20) {
      // The parser has made sure this is a single d20.
      const [first] = dice;
      const second: DieRoll = { sides: 20, value: rollDie(20, rng) };
      const keepSecond = expr.mode === "advantage" ? second.value > first.value : second.value < first.value;
      if (keepSecond) first.dropped = true;
      else second.dropped = true;
      dice.push(second);
    }
    const subtotal = dice.reduce((sum, d) => (d.dropped ? sum : sum + d.value), 0);
    return { ...term, dice, subtotal };
  });

  const total = terms.reduce(
    (sum, t) => sum + t.sign * (t.type === "dice" ? t.subtotal : t.value),
    0,
  );
  const single = terms.filter((t) => t.type === "dice" && t.sides === 20);
  const natural =
    single.length === 1 && single[0].type === "dice" && single[0].count === 1
      ? single[0].dice.find((d) => !d.dropped)?.value
      : undefined;

  return { ok: true, roll: { source: expr.source, mode: expr.mode, terms, total, natural } };
}

/**
 * "(3) 19 + 2 @prof − 1", for the toast's detail line: each die, the loser of an
 * advantage pair in brackets, and each variable's value beside its name.
 */
export function describeRolled(roll: RolledExpression): string {
  return roll.terms
    .map((term, index) => {
      const body =
        term.type === "dice"
          ? term.dice.map((d) => (d.dropped ? `(${d.value})` : String(d.value))).join(" ")
          : term.type === "variable"
            ? `${term.value} @${term.name}`
            : String(term.value);
      if (index === 0) return term.sign < 0 ? `−${body}` : body;
      return `${term.sign < 0 ? "−" : "+"} ${body}`;
    })
    .join(" ");
}
