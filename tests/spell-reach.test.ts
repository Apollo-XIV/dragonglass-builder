import { describe, expect, it } from "vitest";
import { learnPlan, reachOf, swapsLeft, type LearnStep } from "../src/core/resolver/spell-reach";

/** Steps from a table of totals and a table of ceilings, class level 1 first. */
const steps = (totals: number[], ceilings: number[]): LearnStep[] =>
  totals.map((total, i) => ({ total, ceiling: ceilings[i]! }));

// The PHB Bard to 5th: spells known 4..8, slot ceilings 1, 1, 2, 2, 3.
const BARD_5 = steps([4, 5, 6, 7, 8], [1, 1, 2, 2, 3]);

describe("reach", () => {
  it("works the spec's Bard 5 through: 8 in all, 6 of 2nd or higher, 2 of 3rd", () => {
    expect(reachOf(BARD_5, 1).slice(0, 4)).toEqual([8, 6, 2, 0]);
  });

  it("without swaps is only the spells gained where the level was open", () => {
    expect(reachOf(BARD_5, 0).slice(0, 3)).toEqual([8, 3, 1]);
  });

  it("gives a Wizard two new spells a level, which may be of the new level", () => {
    // Book: 6 at 1st, then 2 a level; 2nd-level spells open at Wizard 3.
    const wizard = steps([6, 8, 10], [1, 1, 2]);
    expect(reachOf(wizard, 0).slice(0, 3)).toEqual([10, 2, 0]);
  });

  it("follows a pact caster's slot level", () => {
    // PHB Warlock to 5th: known 2, 3, 4, 5, 6; pact level 1, 1, 2, 2, 3.
    const warlock = steps([2, 3, 4, 5, 6], [1, 1, 2, 2, 3]);
    // 2nd and higher: levels 3, 4 and 5 bring a spell and a swap each, which is the whole list.
    expect(reachOf(warlock, 1).slice(0, 3)).toEqual([6, 6, 2]);
  });

  it("never exceeds the repertoire", () => {
    expect(reachOf(steps([2, 2, 2], [1, 1, 1]), 5)[0]).toBe(2);
  });
});

describe("learnPlan", () => {
  it("counts room as the least room at or below a level", () => {
    // Six 2nd-level spells held: no room for anything of 2nd or 3rd, two 1st-level spells left.
    const plan = learnPlan(BARD_5, 1, [2, 2, 2, 2, 2, 2]);
    expect(plan.room.slice(0, 3)).toEqual([2, 0, 0]);
    expect(plan.exceeded).toBeUndefined();
  });

  it("finds the highest spell level whose reach is exceeded", () => {
    const plan = learnPlan(BARD_5, 1, [3, 3, 3, 1, 1]);
    expect(plan.exceeded).toEqual({ level: 3, held: 3, reach: 2 });
  });

  it("says what the current level brought", () => {
    expect(learnPlan(BARD_5, 1, [])).toMatchObject({ cap: 8, ceiling: 3, gain: 1, swap: 1 });
    expect(learnPlan(BARD_5.slice(0, 1), 1, [])).toMatchObject({ cap: 4, gain: 4, swap: 0 });
  });
});

describe("swapsLeft", () => {
  const now = new Set(["a", "b", "new"]);

  it("earns one per level gained since the save", () => {
    expect(swapsLeft(1, 5, 4, ["a", "b"], now)).toEqual({ earned: 1, used: 0, left: 1 });
  });

  it("is spent by a saved spell that is gone", () => {
    expect(swapsLeft(1, 5, 4, ["a", "b", "c"], now)).toEqual({ earned: 1, used: 1, left: 0 });
  });

  it("earns nothing at a class's first level, saved or not", () => {
    expect(swapsLeft(1, 1, 0, [], now).earned).toBe(0);
    expect(swapsLeft(1, 3, 0, [], now).earned).toBe(2);
  });

  it("earns nothing without a level-up", () => {
    expect(swapsLeft(1, 4, 4, ["a", "c"], now)).toEqual({ earned: 0, used: 1, left: -1 });
  });
});

describe("what the reach leaves to other checks", () => {
  it("says nothing of a spell above the ceiling, which is the spell's own problem", () => {
    // Warlock 2: pact level 1. A level 2 spell is too high, not past the reach.
    expect(learnPlan(steps([2, 3], [1, 1]), 1, [2]).exceeded).toBeUndefined();
  });
});
