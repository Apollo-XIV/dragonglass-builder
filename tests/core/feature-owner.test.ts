/** Who a feature belongs to: the element in its source that grants it, and the lowest level it does. */

import { describe, expect, it } from "vitest";
import { featureOwners, ownerLine } from "../../src/core/browser/feature-owner";
import type { Element } from "../../src/core/types";

const el = (id: string, kind: string, name: string, extra: Partial<Element> = {}): Element => ({ id, kind, name, source: "srd", ...extra });

const elements: Element[] = [
  el("srd:class:bard", "class", "Bard", { levels: { "1": { grants: ["srd:bard:bardic-inspiration", { id: "srd:bard:spellcasting" }] }, "5": { grants: ["srd:bard:font"] }, "2": { grants: ["srd:bard:font"] } } }),
  el("srd:subclass:devotion", "subclass", "Oath of Devotion", { levels: { "7": { grants: ["srd:devotion:aura-of-devotion"] } } }),
  el("srd:species:elf", "species", "Elf", { grants: ["srd:elf:darkvision", "srd:shared:keen"] }),
  el("srd:species:dwarf", "species", "Dwarf", { grants: ["srd:shared:keen"] }),
  el("srd:species:aasimar", "species", "Aasimar", { grants: ["srd:shared:keen"], levels: { "3": { grants: ["srd:shared:keen"] } } }),
  // Another source granting it is not its owner.
  { ...el("hb:class:skald", "class", "Skald", { levels: { "1": { grants: ["srd:bard:bardic-inspiration"] } } }), source: "hb" },
  el("srd:bard:bardic-inspiration", "class-feature", "Bardic Inspiration"),
  el("srd:bard:spellcasting", "class-feature", "Spellcasting"),
  el("srd:bard:font", "class-feature", "Font of Inspiration"),
  el("srd:devotion:aura-of-devotion", "subclass-feature", "Aura of Devotion"),
  el("srd:elf:darkvision", "species-trait", "Darkvision"),
  el("srd:shared:keen", "species-trait", "Keen Senses"),
  el("srd:bard:orphan", "class-feature", "Orphaned Feature"),
];
const owners = featureOwners(elements);

describe("feature owners", () => {
  it("names a class feature's class and the level that grants it", () => {
    expect(owners("srd:bard:bardic-inspiration")).toEqual({ name: "Bard", level: 1, more: 0 });
    expect(ownerLine(owners("srd:bard:bardic-inspiration")!)).toBe("Bard · Lv 1");
    expect(owners("srd:bard:spellcasting")).toMatchObject({ name: "Bard", level: 1 });
  });

  it("takes the lowest level when several levels grant it", () => {
    expect(ownerLine(owners("srd:bard:font")!)).toBe("Bard · Lv 2");
  });

  it("names a subclass feature's subclass", () => {
    expect(ownerLine(owners("srd:devotion:aura-of-devotion")!)).toBe("Oath of Devotion · Lv 7");
  });

  it("leaves the level out of an unlevelled grant", () => {
    expect(owners("srd:elf:darkvision")).toEqual({ name: "Elf", more: 0 });
    expect(ownerLine(owners("srd:elf:darkvision")!)).toBe("Elf");
  });

  it("names the first owner by name and counts the rest", () => {
    expect(owners("srd:shared:keen")).toEqual({ name: "Aasimar", more: 2 });
    expect(ownerLine(owners("srd:shared:keen")!)).toBe("Aasimar +2");
  });

  it("finds no owner for a feature nothing grants, or something that isn't a feature", () => {
    expect(owners("srd:bard:orphan")).toBeUndefined();
    expect(owners("srd:class:bard")).toBeUndefined();
    expect(owners("nowhere")).toBeUndefined();
  });
});
