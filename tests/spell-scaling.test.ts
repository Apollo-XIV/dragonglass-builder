/**
 * Spells at higher levels: `scaling.level` replaces an action's fields from a character level
 * on (a cantrip's tiers), `scaling.slot` adds a step per slot level above the spell's own, and
 * an innate grant's `castAt` reads the action at that slot. See docs/specs/spell-scaling-spec.md.
 */

import { describe, expect, it } from "vitest";
import { addDice } from "../src/core/dice";
import { validateElement } from "../src/core/content/validate";
import { resolve } from "../src/core/resolver/resolve";
import { actionAt } from "../src/core/resolver/scaling";
import type { ActionDef, Element, SpellEntry } from "../src/core/types";
import { build, scores, TEST_BOOK, testIndex } from "./helpers";

describe("addDice", () => {
  it("merges dice of the same size", () => {
    expect(addDice("8d6", "1d6", 2)).toBe("10d6");
    expect(addDice("1d8 + 3", "1d8", 1)).toBe("2d8 + 3");
  });

  it("appends a die size the base does not have", () => {
    expect(addDice("2d8", "1d6", 1)).toBe("2d8 + 1d6");
    expect(addDice("2d8", "1d6", 3)).toBe("2d8 + 3d6");
  });

  it("adds flat numbers", () => {
    expect(addDice("70", "10", 3)).toBe("100");
    expect(addDice("1d4 - 1", "2", 1)).toBe("1d4 + 1");
    expect(addDice("1d4", "2", 2)).toBe("1d4 + 4");
  });

  it("leaves the base alone for times of 0", () => {
    expect(addDice("8d6", "1d6", 0)).toBe("8d6");
  });

  it("keeps text it can't read where it was", () => {
    expect(addDice("1d8 + @spent", "1d8", 1)).toBe("2d8 + @spent");
  });
});

const spell = (n: string, spellLevel: number, actions: ActionDef[]): Element =>
  ({ id: `test:spell:${n}`, kind: "spell", name: n, source: "test", spellLevel, tags: ["wizard-spell"], actions }) as Element;

const wizard: Element = {
  id: "test:class:wizard", kind: "class", name: "Wizardish", source: "test", key: "wizard", hitDie: "d6",
  spellcasting: { ability: "int", progression: "full", type: "spellbook", list: "wizard-spell", prepared: 20, spellbook: 40, cantrips: 6 },
} as Element;

const act = (id: string, extra: Partial<ActionDef>): ActionDef => ({ id, activation: "action", ...extra });

const spells = [
  spell("fire-bolt", 0, [
    act("cast", { damage: "1d10", damageType: "fire", attack: { type: "ranged-spell" },
      scaling: { level: { "5": { damage: "2d10" }, "11": { damage: "3d10" }, "17": { damage: "4d10" } } } }),
  ]),
  spell("true-strike", 0, [
    act("extra", { damageType: "radiant", scaling: { level: { "5": { damage: "1d6" }, "11": { damage: "2d6" } } } }),
  ]),
  spell("eldritch-blast", 0, [
    act("beam", { damage: "1d10", damageType: "force", count: 1, countNoun: "beam",
      scaling: { level: { "5": { count: 2 }, "11": { count: 3 }, "17": { count: 4 } } } }),
  ]),
  spell("fireball", 3, [act("cast", { damage: "8d6", damageType: "fire", save: { ability: "dex" }, scaling: { slot: { damage: "1d6" } } })]),
  spell("spiritual-weapon", 2, [
    act("attack", { damage: "1d8 + @spellcasting.mod", damageType: "force", scaling: { slot: { damage: "1d8", every: 2 } } }),
  ]),
  spell("magic-missile", 1, [act("dart", { damage: "1d4 + 1", damageType: "force", count: 3, countNoun: "dart", scaling: { slot: { count: 1 } } })]),
  spell("hold-person", 2, [act("cast", { save: { ability: "wis" }, targets: 1, scaling: { slot: { targets: 1 } } })]),
  spell("cure-wounds", 1, [act("cast", { heal: "1d8 + @spellcasting.mod", targets: 1, scaling: { slot: { heal: "1d8" } } })]),
  spell("hellish-rebuke", 1, [act("cast", { activation: "reaction", damage: "2d10", damageType: "fire", save: { ability: "dex" }, scaling: { slot: { damage: "1d10" } } })]),
];

function character(level: number, picks: string[], over: { wis?: number; species?: Element } = {}) {
  const entries: SpellEntry[] = picks.map((n) => ({ id: `test:spell:${n}`, class: "test:class:wizard", prepared: true }));
  return resolve({
    content: testIndex([TEST_BOOK, wizard, ...spells, ...(over.species ? [over.species] : [])]),
    build: build({
      abilities: { method: "manual", base: scores({ int: 16, wis: over.wis ?? 10 }) },
      species: over.species?.id,
      levels: Array.from({ length: level }, () => ({ class: "test:class:wizard", hp: "average" as const, choices: {} })),
    }),
    spells: { kind: "spells", schemaVersion: 1, spells: entries },
  });
}

const actionOf = (c: ReturnType<typeof character>, n: string) => c.spellcasting!.spells.find((s) => s.id === `test:spell:${n}`)!.actions![0]!;

describe("scaling by character level", () => {
  it("lays the tier for the character's level over the action's own fields", () => {
    expect(actionOf(character(4, ["fire-bolt"]), "fire-bolt").damageResolved).toBe("1d10");
    expect(actionOf(character(5, ["fire-bolt"]), "fire-bolt").damageResolved).toBe("2d10");
    expect(actionOf(character(17, ["fire-bolt"]), "fire-bolt").damageResolved).toBe("4d10");
  });

  it("keeps the action's own fields below the lowest tier", () => {
    expect(actionOf(character(4, ["true-strike"]), "true-strike").damageResolved).toBeUndefined();
    expect(actionOf(character(5, ["true-strike"]), "true-strike").damageResolved).toBe("1d6");
  });

  it("scales count, and lists the tiers for the reading", () => {
    const beam = actionOf(character(11, ["eldritch-blast"]), "eldritch-blast");
    expect(beam).toMatchObject({ count: 3, countNoun: "beam", damageResolved: "1d10" });
    expect(beam.levelTiers?.map((t) => t.count)).toEqual([2, 3, 4]);
    expect(beam.atSlot).toBeUndefined();
  });
});

describe("scaling by slot", () => {
  it("adds the step for every slot level above the spell's own", () => {
    const fireball = actionOf(character(9, ["fireball"]), "fireball");
    expect(fireball.atSlot?.map((s) => [s.level, s.damage])).toEqual([
      [3, "8d6"], [4, "9d6"], [5, "10d6"], [6, "11d6"], [7, "12d6"], [8, "13d6"], [9, "14d6"],
    ]);
  });

  it("adds once per `every` levels", () => {
    const weapon = actionOf(character(5, ["spiritual-weapon"]), "spiritual-weapon");
    expect(weapon.atSlot?.slice(0, 3).map((s) => s.damage)).toEqual(["1d8 + 3", "1d8 + 3", "2d8 + 3"]);
  });

  it("scales count and targets", () => {
    const missile = actionOf(character(5, ["magic-missile"]), "magic-missile");
    expect(missile.count).toBe(3);
    expect(missile.atSlot?.find((s) => s.level === 3)).toMatchObject({ count: 5, damage: "1d4 + 1" });
    expect(actionOf(character(5, ["hold-person"]), "hold-person").atSlot?.find((s) => s.level === 4)?.targets).toBe(3);
  });

  it("scales healing with the casting modifier already in it", () => {
    const cure = actionOf(character(3, ["cure-wounds"]), "cure-wounds");
    expect(cure.healResolved).toBe("1d8 + 3");
    expect(cure.atSlot?.find((s) => s.level === 2)?.heal).toBe("2d8 + 3");
  });

  it("reads one slot level back onto the action", () => {
    const fireball = actionOf(character(9, ["fireball"]), "fireball");
    expect(actionAt(fireball, 5).damageResolved).toBe("10d6");
    expect(actionAt(fireball, undefined)).toBe(fireball);
  });
});

describe("castAt on an innate spell", () => {
  const species = (castAt: number, n = "hellish-rebuke"): Element =>
    ({
      id: "test:species:tiefling", kind: "species", name: "Tieflingish", source: "test",
      innateSpells: [{ spell: `test:spell:${n}`, ability: "cha", uses: 1, recharge: [{ on: "long-rest", amount: "all" }], castAt }],
    }) as Element;

  it("casts at the grant's level", () => {
    const c = character(3, [], { species: species(2) });
    const rebuke = c.spellcasting!.spells.find((s) => s.id === "test:spell:hellish-rebuke")!;
    expect(rebuke.innate[0]!.castAt).toBe(2);
    expect(actionAt(rebuke.actions![0]!, rebuke.innate[0]!.castAt).damageResolved).toBe("3d10");
  });

  it("ignores, with a warning, a level below the spell's own", () => {
    const c = character(3, [], { species: species(1, "spiritual-weapon") });
    const weapon = c.spellcasting!.spells.find((s) => s.id === "test:spell:spiritual-weapon")!;
    expect(weapon.innate[0]!.castAt).toBeUndefined();
    expect(c.diagnostics.some((d) => /below its own level/.test(d.message))).toBe(true);
  });
});

describe("validation", () => {
  const codes = (el: object) => validateElement(el).diagnostics.map((d) => `${d.code}: ${d.message}`);
  const base = { id: "test:spell:x", kind: "spell", name: "X", source: "test", spellLevel: 1 };

  it("warns about a slot named in a spell action's cost", () => {
    expect(codes({ ...base, actions: [act("cast", { cost: { "slots.1": 1 }, damage: "1d6" })] }).some((c) => c.startsWith("spell-action-slot-cost"))).toBe(true);
  });

  it("accepts the section's examples", () => {
    for (const el of spells) expect(validateElement(el).diagnostics).toEqual([]);
  });

  it("warns about slot scaling off a spell or on a cantrip", () => {
    const feature = { id: "test:feature:x", kind: "class-feature", name: "X", source: "test", actions: [act("a", { damage: "1d6", scaling: { slot: { damage: "1d6" } } })] };
    expect(codes(feature).some((c) => /only on a spell/.test(c))).toBe(true);
    expect(codes({ ...base, spellLevel: 0, actions: [act("a", { damage: "1d6", scaling: { slot: { damage: "1d6" } } })] }).some((c) => /cantrip/.test(c))).toBe(true);
  });

  it("warns about bad counts, levels, steps and fields the action lacks", () => {
    const out = codes({
      ...base,
      actions: [act("a", { count: 0, targets: 1.5, damage: "1d6", scaling: { slot: { heal: "1d8", every: 0 }, level: { "25": { damage: "two dice" } } } })],
    });
    expect(out.filter((c) => /count must|targets must/.test(c))).toHaveLength(2);
    expect(out.some((c) => /every must/.test(c))).toBe(true);
    expect(out.some((c) => /not a character level/.test(c))).toBe(true);
    expect(out.some((c) => /not dice notation/.test(c))).toBe(true);
    expect(out.some((c) => /scales heal, which the action does not have/.test(c))).toBe(true);
  });

  it("warns about a castAt that is not a slot level", () => {
    expect(codes({ id: "test:species:x", kind: "species", name: "X", source: "test", innateSpells: [{ spell: "test:spell:x", castAt: 10 }] }).some((c) => /castAt/.test(c))).toBe(true);
  });
});
