import { describe, expect, it } from "vitest";
import {
  characterVariables,
  describeRolled,
  evaluateRoll,
  simpleDiceParser,
  type ParseResult,
  type VariableResolver,
} from "../src/core/roller";
import type { ResolvedCharacter } from "../src/core/resolver/resolved";

const parse = (input: string): ParseResult => simpleDiceParser.parse(input);

/** An rng that lands on these faces in turn, whatever the die. */
function faces(sides: number, ...values: number[]): () => number {
  let i = 0;
  return () => (values[i++ % values.length] - 0.5) / sides;
}

function expr(input: string) {
  const result = parse(input);
  if (!result.ok) throw new Error(`${input} did not parse: ${JSON.stringify(result)}`);
  return result.expr;
}

const vars = (values: Record<string, number>): VariableResolver => ({
  get: (name) => values[name],
  names: () => Object.keys(values),
});

describe("parsing typed dice", () => {
  it("reads dice, numbers and variables with their signs", () => {
    expect(expr("2d6+3").terms).toEqual([
      { type: "dice", sign: 1, count: 2, sides: 6 },
      { type: "number", sign: 1, value: 3 },
    ]);
    expect(expr(" d20 - @Prof ").terms).toEqual([
      { type: "dice", sign: 1, count: 1, sides: 20 },
      { type: "variable", sign: -1, name: "prof" },
    ]);
    expect(expr("D8 + 1D4").terms.map((t) => t.type === "dice" && t.count)).toEqual([1, 1]);
  });

  it("keeps the source as typed, trimmed", () => {
    expect(expr("  d20+@wis adv ").source).toBe("d20+@wis adv");
  });

  it("takes adv and dis at the end, onto the first d20", () => {
    expect(expr("d20+@wis adv").mode).toBe("advantage");
    expect(expr("1d20 dis").mode).toBe("disadvantage");
    expect(expr("d20adv").mode).toBe("advantage");
  });

  it("calls text a note when it is not made of the grammar's pieces", () => {
    for (const text of ["ate the cake", "dad", "3 goblins", "hello d20", "d20 * 2"])
      expect(parse(text), text).toEqual({ ok: false, kind: "not-a-roll" });
    expect(parse("   ")).toEqual({ ok: false, kind: "not-a-roll" });
  });

  it("calls a roll with a mistake in it invalid, with a message", () => {
    for (const text of ["2d", "d0", "d1", "0d6", "101d6", "d1001", "d20+", "@", "d20 d6", "adv", "2d6 adv", "2d20 adv", "d20 adv + 2"]) {
      const result = parse(text);
      expect(result.ok, text).toBe(false);
      expect(!result.ok && result.kind, text).toBe("invalid-roll");
    }
  });

  it("allows the edges of the size limits", () => {
    expect(parse("100d1000").ok).toBe(true);
    expect(parse("1d2").ok).toBe(true);
  });
});

describe("rolling typed dice", () => {
  it("adds the dice, the modifiers and the variables", () => {
    const result = evaluateRoll(expr("2d6+3-@prof"), { rng: faces(6, 4, 5), variables: vars({ prof: 2 }) });
    expect(result.ok && result.roll.total).toBe(4 + 5 + 3 - 2);
    expect(result.ok && describeRolled(result.roll)).toBe("4 5 + 3 − 2 @prof");
  });

  it("keeps the higher d20 under advantage and the lower under disadvantage", () => {
    const adv = evaluateRoll(expr("d20+5 adv"), { rng: faces(20, 3, 19) });
    expect(adv.ok && adv.roll.total).toBe(24);
    expect(adv.ok && describeRolled(adv.roll)).toBe("(3) 19 + 5");
    expect(adv.ok && adv.roll.natural).toBe(19);

    const dis = evaluateRoll(expr("d20+5 dis"), { rng: faces(20, 3, 19) });
    expect(dis.ok && dis.roll.total).toBe(8);
    expect(dis.ok && describeRolled(dis.roll)).toBe("3 (19) + 5");
  });

  it("only rolls the first d20 twice", () => {
    const result = evaluateRoll(expr("d4 + d20 + d20 adv"), { rng: faces(20, 1, 2, 3, 4) });
    const counts = result.ok ? result.roll.terms.map((t) => (t.type === "dice" ? t.dice.length : 0)) : [];
    expect(counts).toEqual([1, 2, 1]);
  });

  it("reports a natural only for a single d20", () => {
    const one = evaluateRoll(expr("d20 + 1d4"), { rng: () => 0.99 });
    expect(one.ok && one.roll.natural).toBe(20);
    const two = evaluateRoll(expr("2d20"), { rng: () => 0.99 });
    expect(two.ok && two.roll.natural).toBeUndefined();
  });

  it("refuses an unknown variable, naming it, before rolling", () => {
    let rolled = 0;
    const result = evaluateRoll(expr("d20+@nope"), { rng: () => (rolled++, 0.5), variables: vars({}) });
    expect(result).toEqual({ ok: false, message: "There is no @nope" });
    expect(rolled).toBe(0);
  });

  it("puts a leading minus on a negative first term", () => {
    const result = evaluateRoll(expr("@str + d4"), { rng: faces(4, 2), variables: vars({ str: -1 }) });
    expect(result.ok && describeRolled(result.roll)).toBe("-1 @str + 2");
  });
});

describe("character variables", () => {
  const character = {
    level: 5,
    proficiencyBonus: { value: 3 },
    abilities: { str: { mod: 4 }, dex: { mod: 1 }, con: { mod: 2 }, int: { mod: -1 }, wis: { mod: 0 }, cha: { mod: 3 } },
  } as unknown as ResolvedCharacter;

  it("reads proficiency, level and the ability modifiers, case-insensitively", () => {
    const v = characterVariables(character);
    expect([v.get("proficiency"), v.get("prof"), v.get("PROF"), v.get("level"), v.get("str"), v.get("int")]).toEqual([3, 3, 3, 5, 4, -1]);
    expect(v.get("nope")).toBeUndefined();
    expect(v.names()).toEqual(expect.arrayContaining(["proficiency", "prof", "level", "str", "dex", "con", "int", "wis", "cha"]));
  });

  it("resolves nothing without a character", () => {
    expect(characterVariables(undefined).get("prof")).toBeUndefined();
  });
});
