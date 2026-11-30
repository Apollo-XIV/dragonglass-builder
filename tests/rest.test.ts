import { describe, expect, it } from "vitest";
import type { ResolvedCharacter } from "../src/core/resolver/resolved";
import { emptyState, foldState, takeCheckpoint, type FoldRules } from "../src/core/state/fold";
import {
  commitRest,
  describeHealRoll,
  healExpression,
  initialRegain,
  previewRest,
  rollHeal,
  tapPip,
  tapRegainPip,
} from "../src/core/state/rest";
import type { StateEvent, StateFile } from "../src/core/types";

/** A Wizard 4 / Sorcerer 2 with a CON of +1. */
const rules: FoldRules = {
  maxHp: 30,
  hitDice: [{ die: "d6", max: 6 }],
  pools: [
    { key: "resources.arcane-recovery", max: 1, recharge: [{ on: "long-rest", amount: "all" }] },
    { key: "resources.sorcery-points", max: 2, recharge: [{ on: "long-rest", amount: "all" }] },
    { key: "resources.second-wind", max: 1, recharge: [{ on: "short-rest", amount: "all" }] },
    { key: "resources.rages", max: Infinity, recharge: [{ on: "long-rest", amount: "all" }], unlimited: true },
    { key: "slots.2", max: 3, recharge: [{ on: "long-rest", amount: "all" }] },
    { key: "slots.1", max: 4, recharge: [{ on: "long-rest", amount: "all" }] },
    { key: "slots.pact", max: 1, recharge: [{ on: "short-rest", amount: "all" }] },
  ],
};

const multiRules: FoldRules = {
  ...rules,
  hitDice: [
    { die: "d8", max: 2 },
    { die: "d6", max: 4 },
  ],
};

function character(hitDice: FoldRules["hitDice"], spent: Record<string, number> = {}): ResolvedCharacter {
  return {
    resources: [
      { key: "second-wind", name: "Second Wind" },
      { key: "sorcery-points", name: "Sorcery Points" },
      { key: "arcane-recovery", name: "Arcane Recovery" },
    ],
    hp: {
      hitDice: hitDice.map((h) => ({
        die: h.die,
        max: h.max,
        spent: spent[h.die] ?? 0,
        remaining: h.max - (spent[h.die] ?? 0),
        classes: [],
      })),
    },
  } as unknown as ResolvedCharacter;
}

function state(...events: Record<string, unknown>[]): StateFile {
  return { ...emptyState(), events: events.map((e, i) => ({ t: `t${i}`, ...e }) as unknown as StateEvent) };
}

describe("pips", () => {
  it("selects up to a tapped pip and lets go from a tapped selected one", () => {
    expect(tapPip(0, 2)).toBe(3);
    expect(tapPip(3, 0)).toBe(0);
    expect(tapPip(3, 1)).toBe(1);
    expect(tapPip(1, 1)).toBe(2);
  });

  it("holds a long rest's selection to the allowance across rows", () => {
    expect(tapRegainPip({ d8: 2, d6: 0 }, "d6", 2, 3)).toBe(1);
    expect(tapRegainPip({ d8: 2, d6: 1 }, "d6", 0, 3)).toBe(0);
    expect(tapRegainPip({ d8: 3 }, "d6", 0, 3)).toBe(0);
  });

  it("starts a long rest with the allowance, largest die first", () => {
    expect(initialRegain(character(multiRules.hitDice, { d8: 2, d6: 3 }))).toEqual({ d8: 2, d6: 1 });
    // One die in all still comes back: the allowance is never below one.
    expect(initialRegain(character([{ die: "d12", max: 1 }], { d12: 1 }))).toEqual({ d12: 1 });
  });
});

describe("healing", () => {
  it("writes the expression with CON once per die", () => {
    expect(healExpression({ d8: 1, d6: 1 }, ["d8", "d6"], 2)).toBe("1d8+1d6+4");
    expect(healExpression({ d6: 2 }, ["d8", "d6"], -1)).toBe("2d6−2");
    expect(healExpression({ d6: 2 }, ["d6"], 0)).toBe("2d6");
  });

  it("rolls each size into its own subtotal and never totals below 0", () => {
    const max = rollHeal({ d8: 1, d6: 2 }, ["d8", "d6"], 1, () => 0.999);
    expect(max.parts.map((p) => p.total)).toEqual([8, 12]);
    expect(max.total).toBe(23);
    expect(describeHealRoll(max)).toBe("8 (1d8) + 12 (2d6) + 3 = 23");
    expect(rollHeal({ d6: 1 }, ["d6"], -3, () => 0).total).toBe(0);
  });
});

describe("previewing a short rest", () => {
  const hurt = state(
    { type: "damage", amount: 20 },
    { type: "spend", target: "resources.second-wind", amount: 1 },
    { type: "spend", target: "slots.pact", amount: 1 },
    { type: "spend", target: "slots.1", amount: 2 },
  );

  it("lists what comes back, in order, and leaves out what a short rest doesn't touch", () => {
    const preview = previewRest(hurt, rules, character(rules.hitDice), { rest: "short", hitDice: { d6: 2 }, heal: 9 });
    expect(preview.lines).toEqual([
      { key: "hp", label: "HP", before: 10, after: 19 },
      { key: "slots.pact", label: "Pact slots", before: 0, after: 1 },
      { key: "resources.second-wind", label: "Second Wind", before: 0, after: 1 },
    ]);
  });

  it("says the dice change nothing without a value, and leaves HP out with no dice", () => {
    const c = character(rules.hitDice);
    expect(previewRest(hurt, rules, c, { rest: "short", hitDice: { d6: 1 } }).lines[0]).toEqual({
      key: "hp",
      label: "HP",
      note: "No HP change",
    });
    expect(previewRest(hurt, rules, c, { rest: "short", hitDice: {}, heal: 5 }).lines.map((l) => l.key)).not.toContain("hp");
  });

  it("caps healing at max and says so when already full", () => {
    const c = character(rules.hitDice);
    expect(previewRest(hurt, rules, c, { rest: "short", hitDice: { d6: 1 }, heal: 99 }).lines[0]).toMatchObject({ after: 30 });
    expect(previewRest(state(), rules, c, { rest: "short", hitDice: { d6: 1 }, heal: 4 }).lines).toEqual([
      { key: "hp", label: "HP", note: "Already full", muted: true },
    ]);
  });

  it("has nothing to say for a rested character", () => {
    expect(previewRest(state(), rules, character(rules.hitDice), { rest: "short", hitDice: {} }).lines).toEqual([]);
  });

  it("spends the dice and heals when committed, which is what it previewed", () => {
    const selection = { rest: "short" as const, hitDice: { d6: 2 }, heal: 9 };
    const preview = previewRest(hurt, rules, character(rules.hitDice), selection);
    const event = commitRest(preview, { amount: 9, roll: "4 (1d6) + 3 (1d6) + 2 = 9" });
    const after = foldState({ ...hurt, events: [...hurt.events, event] }, rules);
    expect(after.damage).toBe(11);
    expect(after.spent.hitDice).toEqual({ d6: 2 });
    expect(after.spent.resources["second-wind"]).toBeUndefined();
    expect(after.spent.slots).toEqual({ "1": 2 });
    expect(event).toMatchObject({
      type: "rest.short",
      record: { hp: { before: 10, after: 19 }, heal: { amount: 9 } },
    });
  });

  it("spends the dice with an empty field and leaves HP alone", () => {
    const preview = previewRest(hurt, rules, character(rules.hitDice), { rest: "short", hitDice: { d6: 1 } });
    const after = foldState({ ...hurt, events: [...hurt.events, commitRest(preview)] }, rules);
    expect(after.damage).toBe(20);
    expect(after.spent.hitDice).toEqual({ d6: 1 });
  });
});

describe("previewing a long rest", () => {
  const worn = state(
    { type: "damage", amount: 26 },
    { type: "temp-hp", amount: 5 },
    { type: "spend", target: "hitDice.d8", amount: 2 },
    { type: "spend", target: "hitDice.d6", amount: 3 },
    { type: "spend", target: "slots.2", amount: 1 },
    { type: "spend", target: "slots.1", amount: 3 },
    { type: "spend", target: "resources.sorcery-points", amount: 2 },
    { type: "spend", target: "resources.rages", amount: 1 },
    { type: "exhaustion", level: 2 },
    { type: "death-save", result: "failure" },
  );

  it("lists HP, hit dice, slots by level, features and what it clears", () => {
    const c = character(multiRules.hitDice, { d8: 2, d6: 3 });
    const preview = previewRest(worn, multiRules, c, { rest: "long", hitDice: initialRegain(c) });
    expect(preview.lines.map((l) => [l.label, l.before, l.after, l.note])).toEqual([
      ["HP", 4, 30, undefined],
      ["d8 hit dice", 0, 2, undefined],
      ["d6 hit dice", 1, 2, undefined],
      ["1st-level slots", 1, 4, undefined],
      ["2nd-level slots", 2, 3, undefined],
      ["Sorcery Points", 0, 2, undefined],
      ["Exhaustion", 2, 1, undefined],
      ["Death saves", undefined, undefined, "Reset"],
      ["Temp HP", 5, 0, undefined],
    ]);
  });

  it("gives back the dice the player chose, not the default", () => {
    const c = character(multiRules.hitDice, { d8: 2, d6: 3 });
    const preview = previewRest(worn, multiRules, c, { rest: "long", hitDice: { d6: 3 } });
    const after = foldState({ ...worn, events: [...worn.events, commitRest(preview)] }, multiRules);
    expect(after.spent.hitDice).toEqual({ d8: 2 });
  });

  it("still regains largest first for a rest event without a choice", () => {
    const after = foldState({ ...worn, events: [...worn.events, { t: "x", type: "rest.long" }] }, multiRules);
    expect(after.spent.hitDice).toEqual({ d6: 2 });
  });

  it("keeps the checkpoint the run began from in the archive", () => {
    const archived = takeCheckpoint({ ...worn, events: [...worn.events, { t: "x", type: "rest.long" }] }, multiRules, "now");
    expect(archived.archive?.[0].before).toEqual(worn.checkpoint);
  });
});
