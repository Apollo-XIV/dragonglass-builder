import { describe, expect, it } from "vitest";
import { itemGlance } from "../src/core/item-glance";
import type { ItemElement } from "../src/core/types";

const item = (rest: Partial<ItemElement>): ItemElement => ({ id: "t:item:x", kind: "item", name: "X", source: "t", ...rest });

describe("itemGlance", () => {
  it("reads a weapon's damage, category and properties, keeping a versatile die", () => {
    const longsword = item({
      itemType: "weapon",
      weapon: { damage: "1d8", damageType: "slashing", category: "martial-melee", properties: ["versatile (1d10)"] },
    });
    expect(itemGlance(longsword)).toEqual({
      stat: { kind: "damage", text: "1d8 slashing", damageType: "slashing" },
      category: "Martial melee",
      notes: ["Versatile 1d10"],
    });
    const dagger = item({
      itemType: "weapon",
      weapon: { damage: "1d4", damageType: "piercing", category: "simple-melee", properties: ["finesse", "light", "thrown (range 20/60)"] },
    });
    expect(itemGlance(dagger).notes).toEqual(["Finesse, light, thrown"]);
  });

  it("reads armour's AC with its Dex rule", () => {
    expect(itemGlance(item({ itemType: "armor", armor: { base: 16, category: "heavy", dexMax: null, stealthDisadvantage: true } }))).toEqual({
      stat: { kind: "armor", text: "AC 16" },
      category: "Heavy armour",
      notes: ["Stealth disadvantage"],
    });
    expect(itemGlance(item({ itemType: "armor", armor: { base: 11, category: "light" } })).stat?.text).toBe("AC 11 + Dex");
    expect(itemGlance(item({ itemType: "armor", armor: { base: 14, category: "medium", dexMax: 2 } })).stat?.text).toBe("AC 14 + Dex (max 2)");
  });

  it("reads a shield's bonus from its AC modifier", () => {
    const shield = item({ itemType: "shield", modifiers: [{ target: "ac", op: "add", value: 2, stackKey: "shield" }] });
    expect(itemGlance(shield)).toEqual({ stat: { kind: "shield", text: "+2 AC" }, category: undefined, notes: [] });
  });

  it("reads what a potion heals, with its rarity leading the category", () => {
    const potion = item({
      itemType: "potion",
      rarity: "common",
      tags: ["potion", "magic-item"],
      actions: [{ id: "drink", name: "Drink", activation: "action", damage: "2d4 + 2", damageType: "healing", heal: "2d4 + 2" }],
    });
    expect(itemGlance(potion)).toEqual({ stat: { kind: "heal", text: "2d4 + 2" }, category: "Common potion", notes: [] });
  });

  it("notes attunement, charges and a pack's contents", () => {
    const wand = item({ itemType: "wand", rarity: "rare", attunement: true, charges: { id: "c", name: "Charges", max: 7, recharge: [] } });
    expect(itemGlance(wand)).toEqual({ category: "Rare wand", notes: ["Attunement", "7 charges"] });
    const pack = item({ itemType: "gear", contents: [{ item: "a" }, { item: "b", quantity: 10 }] });
    // Gear is what most things are, so it goes unsaid.
    expect(itemGlance(pack)).toEqual({ category: undefined, notes: ["2 items"] });
  });
});

describe("itemGlance rarity", () => {
  it("leaves out a rarity that is not one", () => {
    const potion = item({ itemType: "potion", rarity: "varies", tags: ["magic-item"] });
    expect(itemGlance(potion).category).toBe("Potion");
  });
});
