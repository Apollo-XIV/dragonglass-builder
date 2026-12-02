/**
 * Typed dice: what the message log's field understands. A deliberately small
 * grammar, kept behind the `DiceParser` interface so a fuller one (keep/drop,
 * exploding dice, labels) can replace it by emitting the same AST.
 *
 *   roll     = sum [ keyword ]
 *   sum      = term { ( "+" | "-" ) term }
 *   term     = dice | integer | variable
 *   dice     = [ N ] "d" M
 *   variable = "@" name
 *   keyword  = "adv" | "dis"
 *
 * Case-insensitive, whitespace ignored. The parser's other job is telling a note
 * from a typo: text made only of the grammar's own pieces is a roll, right or
 * wrong, and anything else is `not-a-roll`.
 */

export type RollTerm =
  | { type: "dice"; sign: 1 | -1; count: number; sides: number }
  | { type: "number"; sign: 1 | -1; value: number }
  | { type: "variable"; sign: 1 | -1; name: string };

export interface RollExpression {
  /** The input as typed, trimmed: what the toast is labelled with. */
  source: string;
  terms: RollTerm[];
  /** Applies to the first d20 term, which is then rolled twice. */
  mode?: "advantage" | "disadvantage";
}

export type ParseResult =
  | { ok: true; expr: RollExpression }
  | { ok: false; kind: "not-a-roll" }
  | { ok: false; kind: "invalid-roll"; message: string; at?: number };

export interface DiceParser {
  parse(input: string): ParseResult;
}

export const DICE_LIMITS = { count: { min: 1, max: 100 }, sides: { min: 2, max: 1000 } };

type Token =
  | { type: "int"; value: number; at: number }
  | { type: "d" | "+" | "-" | "@"; at: number }
  | { type: "name"; value: string; at: number }
  | { type: "keyword"; value: "adv" | "dis"; at: number };

/**
 * Splits the input into the grammar's pieces, or returns undefined at the first
 * character that is none of them — which is what makes the text a note. A keyword
 * is tried before `d`, so "dis" is never a die followed by "is".
 */
function tokenise(input: string): Token[] | undefined {
  const tokens: Token[] = [];
  const text = input.toLowerCase();
  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);
    const space = /^\s+/.exec(rest);
    if (space) {
      i += space[0].length;
      continue;
    }
    const keyword = /^(adv|dis)(?![a-z0-9_])/.exec(rest);
    const int = /^\d+/.exec(rest);
    if (keyword) {
      tokens.push({ type: "keyword", value: keyword[1] as "adv" | "dis", at: i });
      i += 3;
    } else if (int) {
      tokens.push({ type: "int", value: Number(int[0]), at: i });
      i += int[0].length;
    } else if (rest[0] === "@") {
      tokens.push({ type: "@", at: i });
      i += 1;
      const name = /^[a-z_][a-z0-9_]*/.exec(text.slice(i));
      if (name) {
        tokens.push({ type: "name", value: name[0], at: i });
        i += name[0].length;
      }
    } else if (rest[0] === "d" || rest[0] === "+" || rest[0] === "-") {
      tokens.push({ type: rest[0], at: i });
      i += 1;
    } else if (rest[0] === "−") {
      // A typographic minus, as a phone's keyboard sometimes offers.
      tokens.push({ type: "-", at: i });
      i += 1;
    } else return undefined;
  }
  return tokens;
}

class Invalid extends Error {
  constructor(
    message: string,
    readonly at?: number,
  ) {
    super(message);
  }
}

function within(value: number, range: { min: number; max: number }): boolean {
  return value >= range.min && value <= range.max;
}

function parseTokens(tokens: Token[], end: number): Omit<RollExpression, "source"> {
  let pos = 0;
  const peek = (): Token | undefined => tokens[pos];
  const terms: RollTerm[] = [];

  const term = (sign: 1 | -1): RollTerm => {
    const token = peek();
    if (!token || token.type === "keyword") throw new Invalid("Expected a die, a number or a @variable", token?.at ?? end);
    if (token.type === "@") {
      pos++;
      const name = peek();
      if (name?.type !== "name") throw new Invalid("Expected a variable name after @", token.at);
      pos++;
      return { type: "variable", sign, name: name.value };
    }
    let count: number | undefined;
    if (token.type === "int") {
      pos++;
      if (peek()?.type !== "d") return { type: "number", sign, value: token.value };
      count = token.value;
    }
    const d = peek();
    if (d?.type !== "d") throw new Invalid("Expected a die, a number or a @variable", d?.at ?? end);
    pos++;
    const sides = peek();
    if (sides?.type !== "int") throw new Invalid("A die needs a number of sides, as in d6", d.at);
    pos++;
    count ??= 1;
    if (!within(count, DICE_LIMITS.count))
      throw new Invalid(`Roll between ${DICE_LIMITS.count.min} and ${DICE_LIMITS.count.max} dice at once`, token.at);
    if (!within(sides.value, DICE_LIMITS.sides))
      throw new Invalid(`A die has between ${DICE_LIMITS.sides.min} and ${DICE_LIMITS.sides.max} sides`, sides.at);
    return { type: "dice", sign, count, sides: sides.value };
  };

  terms.push(term(1));
  for (;;) {
    const op = peek();
    if (op?.type !== "+" && op?.type !== "-") break;
    pos++;
    terms.push(term(op.type === "+" ? 1 : -1));
  }

  let mode: RollExpression["mode"];
  const keyword = peek();
  if (keyword?.type === "keyword") {
    pos++;
    mode = keyword.value === "adv" ? "advantage" : "disadvantage";
    const d20 = terms.find((t) => t.type === "dice" && t.sides === 20);
    if (!d20) throw new Invalid(`${keyword.value} needs a d20 to roll twice`, keyword.at);
    if (d20.type === "dice" && d20.count !== 1) throw new Invalid(`${keyword.value} rolls a single d20 twice, not ${d20.count}d20`, keyword.at);
  }

  const extra = peek();
  if (extra) throw new Invalid(extra.type === "keyword" ? "adv or dis goes at the end" : "Expected + or - between terms", extra.at);
  return { terms, mode };
}

export const simpleDiceParser: DiceParser = {
  parse(input) {
    const source = input.trim();
    const tokens = tokenise(source);
    if (!tokens || !tokens.length) return { ok: false, kind: "not-a-roll" };
    try {
      return { ok: true, expr: { source, ...parseTokens(tokens, source.length) } };
    } catch (error) {
      if (!(error instanceof Invalid)) throw error;
      return { ok: false, kind: "invalid-roll", message: error.message, at: error.at };
    }
  },
};
