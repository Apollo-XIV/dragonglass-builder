/**
 * What a caster could have come to hold, over the published SRD sources, longhand.
 *
 * The figures are the class tables written out: spells known (or the book's size) by class
 * level, and the slot level each level opens. Skipped where the source checkouts are absent.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { resolve } from "../../src/core/resolver/resolve";
import { indexFromDisk } from "../../src/node/load-source";
import type { SpellEntry } from "../../src/core/types";
import { build, CONTENT_ROOT, scores } from "../helpers";

const SRD_51 = join(CONTENT_ROOT, "..", "..", "dragonglass-source-5e-srd-5.1");
const SRD_52 = join(CONTENT_ROOT, "..", "..", "dragonglass-source-5e-srd-5.2");
const has51 = existsSync(SRD_51);
const has52 = existsSync(SRD_52);

function caster(source: string | string[], prefix: string) {
  const content = indexFromDisk(...[source].flat(), join(CONTENT_ROOT, "core"));
  return (levels: [string, number][], spells: SpellEntry[] = []) => {
    const taken = levels.flatMap(([cls, n]) =>
      Array.from({ length: n }, () => ({ class: `${prefix}:class:${cls}`, hp: "average" as const, choices: {} })),
    );
    const c = resolve({
      content,
      build: build({ abilities: { method: "manual", base: scores({ int: 16, wis: 16, cha: 16 }) }, levels: taken }),
      spells: { kind: "spells", schemaVersion: 1, spells },
    });
    const limit = (cls: string) => c.spellcasting!.limits.find((l) => l.class === `${prefix}:class:${cls}`)!;
    return { c, limit };
  };
}

describe.skipIf(!has51)("reach over SRD 5.1", () => {
  const cast = has51 ? caster(SRD_51, "srd") : undefined!;

  it("lets a Bard 5 hold 8 spells, 6 of 2nd level or higher, 2 of 3rd", () => {
    const plan = cast([["bard", 5]]).limit("bard").plan!;
    expect(plan.reach.slice(0, 4)).toEqual([8, 6, 2, 0]);
    expect(plan).toMatchObject({ gain: 1, swap: 1, ceiling: 3 });
  });

  it("gives a Sorcerer 3, who has known 2, 3, 4 and opened 2nd level at 3, room for 2 of 2nd", () => {
    expect(cast([["sorcerer", 3]]).limit("sorcerer").plan!.reach.slice(0, 3)).toEqual([4, 2, 0]);
  });

  it("gives a Wizard 5 a book of 14, 6 of them 2nd or higher, 2 of 3rd, and no swaps", () => {
    const plan = cast([["wizard", 5]]).limit("wizard").plan!;
    expect(plan.reach.slice(0, 4)).toEqual([14, 6, 2, 0]);
    expect(plan.swap).toBe(0);
  });

  it("follows a Warlock's pact level", () => {
    const plan = cast([["warlock", 5]]).limit("warlock").plan!;
    expect(plan.ceiling).toBe(3);
    expect(plan.reach.slice(0, 4)).toEqual([6, 6, 2, 0]);
  });

  it("has no reach for a class that prepares from its whole list", () => {
    expect(cast([["cleric", 5]]).limit("cleric").plan).toBeUndefined();
  });

  it("warns when a Bard 5 holds three 3rd-level spells", () => {
    const bard = "srd:class:bard";
    const spells = ["fear", "hypnotic-pattern", "major-image"].map((s) => ({ id: `srd:spell:${s}`, class: bard }));
    const { c } = cast([["bard", 5]], spells);
    const warning = c.diagnostics.find((d) => d.code === "spell-reach-exceeded");
    expect(warning?.message).toBe("Bard 5 holds 3 spells of level 3 or higher; at most 2 are possible");
  });

  describe("multiclass ceilings", () => {
    it("reads each class's own table, not the shared one", () => {
      // Caster level 8 gives 4th-level slots, but Wizard 3 learns to 2nd and Cleric 5 to 3rd.
      const { c, limit } = cast([["wizard", 3], ["cleric", 5]]);
      expect(c.spellcasting!.slots.filter((s) => s.max > 0).length).toBe(4);
      expect(limit("wizard").maxSpellLevel).toBe(2);
      expect(limit("cleric").maxSpellLevel).toBe(3);
    });

    it("rounds a half caster up on its own table", () => {
      // Paladin 2 has 1st-level slots on its own table, whatever it adds to a shared one.
      const { limit } = cast([["paladin", 2], ["wizard", 1]]);
      expect(limit("paladin").maxSpellLevel).toBe(1);
    });

    it("keeps a Warlock on its pact level beside another caster", () => {
      const { limit } = cast([["warlock", 3], ["sorcerer", 1]]);
      expect(limit("warlock").maxSpellLevel).toBe(2);
      expect(limit("sorcerer").maxSpellLevel).toBe(1);
    });
  });
});

describe.skipIf(!has52)("SRD 5.2 casters who swap on a level-up", () => {
  const cast = has52 ? caster(SRD_52, "srd24") : undefined!;

  it("are known casters with a reach", () => {
    for (const cls of ["bard", "sorcerer", "warlock"]) {
      const l = cast([[cls, 5]]).limit(cls);
      expect(l.leveled.label).toBe("spells known");
      expect(l.plan?.swap).toBe(1);
    }
  });

  it("leaves a Cleric, Druid, Ranger and Wizard preparing", () => {
    for (const cls of ["cleric", "druid", "ranger"]) expect(cast([[cls, 5]]).limit(cls).plan).toBeUndefined();
    expect(cast([["wizard", 5]]).limit("wizard").leveled.label).toBe("spells in the book");
  });
});


describe.skipIf(!has51 || !has52)("both SRDs loaded together", () => {
  // Each source has a Cleric whose tables are read as `@table(cleric, ...)`, a short key the two share.
  const cast = has51 && has52 ? caster([SRD_51, SRD_52], "srd24") : undefined!;

  it("reads a 2024 Cleric's own table, not the 2014 one loaded first", () => {
    const l = cast([["cleric", 1]]).limit("cleric");
    expect(l.cantrips.cap).toBe(3);
    expect(l.prepared.cap).toBe(4);
  });
});
