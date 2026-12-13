/**
 * Spells at higher levels over the real SRD slice: a cantrip's tiers by character level, a
 * leveled spell's damage and healing by slot, and the counts and targets that grow with it.
 * The numbers are the SRD's, written out.
 */

import { describe, expect, it } from "vitest";
import { ContentIndex } from "../../src/core/content";
import { resolve } from "../../src/core/resolver/resolve";
import { actionAt } from "../../src/core/resolver/scaling";
import type { Element } from "../../src/core/types";
import { build, scores, srdIndex } from "../helpers";

/** A feature granting the cantrips innately, so a paladin has something to cast at 5th level. */
const KNACK: Element = {
  id: "test:feature:knack", kind: "species", name: "Knack", source: "srd",
  innateSpells: [
    { spell: "srd:spell:fire-bolt", ability: "cha" },
    { spell: "srd:spell:eldritch-blast", ability: "cha" },
  ],
} as Element;

const content = ContentIndex.build([{ key: "srd", id: "srd", name: "SRD", elements: [...srdIndex().all(), KNACK] }]);

function paladin(level: number, spells: string[] = []) {
  return resolve({
    content,
    build: build({
      species: KNACK.id,
      abilities: { method: "manual", base: scores({ str: 16, cha: 16 }) },
      levels: Array.from({ length: level }, () => ({ class: "srd:class:paladin", hp: "average" as const, choices: {} })),
    }),
    spells: { kind: "spells", schemaVersion: 1, spells: spells.map((id) => ({ id: `srd:spell:${id}`, class: "srd:class:paladin", prepared: true })) },
  });
}

const action = (c: ReturnType<typeof paladin>, id: string) => c.spellcasting!.spells.find((s) => s.id === `srd:spell:${id}`)!.actions![0]!;

describe("cantrips by character level", () => {
  it("rolls Fire Bolt's 1d10 at 4th level and 2d10 from 5th", () => {
    expect(action(paladin(4), "fire-bolt").damageResolved).toBe("1d10");
    expect(action(paladin(5), "fire-bolt").damageResolved).toBe("2d10");
    expect(action(paladin(11), "fire-bolt").damageResolved).toBe("3d10");
  });

  it("fires two Eldritch Blast beams from 5th level", () => {
    expect(action(paladin(4), "eldritch-blast")).toMatchObject({ count: 1, countNoun: "beam", damageResolved: "1d10" });
    expect(action(paladin(5), "eldritch-blast").count).toBe(2);
  });
});

describe("leveled spells by slot", () => {
  it("heals 1d8 + 3 with Cure Wounds, and 2d8 + 3 from a 2nd-level slot", () => {
    const cure = action(paladin(5, ["cure-wounds"]), "cure-wounds");
    expect(cure.healResolved).toBe("1d8 + 3");
    expect(actionAt(cure, 2).healResolved).toBe("2d8 + 3");
  });

  it("brands for 2d6, and 3d6 from a 3rd-level slot", () => {
    const smite = action(paladin(9, ["branding-smite"]), "branding-smite");
    expect(smite.damageResolved).toBe("2d6");
    expect(actionAt(smite, 3).damageResolved).toBe("3d6");
  });

  it("holds one humanoid, and two from a 3rd-level slot", () => {
    const hold = action(paladin(9, ["hold-person"]), "hold-person");
    expect(hold.targets).toBe(1);
    expect(actionAt(hold, 3).targets).toBe(2);
  });

  it("no longer names a slot in any spell's action", () => {
    const costs = content
      .all()
      .filter((e) => e.kind === "spell")
      .flatMap((e) => (e.actions ?? []).flatMap((a) => Object.keys(a.cost ?? {})));
    expect(costs.filter((k) => k.startsWith("slots."))).toEqual([]);
  });

  it("scales Fireball from 8d6 to 14d6 and Magic Missile from three darts", () => {
    const fireball = content.get("srd:spell:fireball")!.actions![0]!;
    expect(fireball.scaling).toEqual({ slot: { damage: "1d6" } });
    expect(content.get("srd:spell:magic-missile")!.actions![0]).toMatchObject({ count: 3, scaling: { slot: { count: 1 } } });
  });
});
