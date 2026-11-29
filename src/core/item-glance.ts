/**
 * What an item is at a glance, for a row in a list: the one number that matters for it
 * (a weapon's damage, armour's AC, a shield's bonus, what a potion heals), what kind of
 * thing it is, and a few notes worth seeing before opening it. Weight and whether it is
 * equipped belong to the entry, not the item, so the row adds those itself.
 */

import type { Element, ItemElement } from "./types";

export interface ItemGlance {
  stat?: {
    kind: "damage" | "armor" | "shield" | "heal";
    text: string;
    /** For damage: the content's damage type, which names its icon. */
    damageType?: string;
  };
  /** "Martial melee", "Heavy armour", "Uncommon wondrous item". */
  category?: string;
  /** "Versatile 1d10", "Stealth disadvantage", "Attunement", "3 charges", "9 items". */
  notes: string[];
}

/**
 * Item types as a reader names them. One missing here is shown as its id, de-hyphenated;
 * an empty name says nothing, for the kind most things are, where saying it is only noise.
 */
const TYPE_NAMES: Record<string, string> = {
  armor: "armour",
  gear: "",
  focus: "spellcasting focus",
  wondrous: "wondrous item",
  "trade-good": "trade good",
};

const RARITY_WORDS = new Set(["common", "uncommon", "rare", "very-rare", "legendary", "artifact"]);

const sentence = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
const words = (id: string): string => id.replace(/-/g, " ");

export function itemGlance(
  element: Element,
  /** Leave out what a pack comes with, where the list shows what it actually holds instead. */
  options: { contents?: boolean } = {},
): ItemGlance {
  const item = element as ItemElement;
  const notes: string[] = [];
  let stat: ItemGlance["stat"];
  let category: string | undefined;

  if (item.weapon) {
    stat = {
      kind: "damage",
      text: [item.weapon.damage, item.weapon.damageType].filter(Boolean).join(" "),
      damageType: item.weapon.damageType,
    };
    if (item.weapon.category) category = sentence(words(item.weapon.category));
    const properties = (item.weapon.properties ?? []).map(property);
    if (properties.length) notes.push(sentence(properties.join(", ")));
  } else if (item.armor) {
    stat = { kind: "armor", text: armourClass(item.armor) };
    category = item.armor.category ? `${sentence(item.armor.category)} armour` : "Armour";
    if (item.armor.stealthDisadvantage) notes.push("Stealth disadvantage");
  } else if (item.itemType === "shield") {
    const bonus = (item.modifiers ?? [])
      .filter((m) => m.target === "ac" && m.op === "add" && typeof m.value === "number" && !m.when)
      .reduce((sum, m) => sum + (m.value as number), 0);
    if (bonus) stat = { kind: "shield", text: `+${bonus} AC` };
    // The name and the icon already say it is a shield.
    category = "";
  } else {
    const action = (item.actions ?? []).find((a) => a.heal || a.damage);
    if (action?.heal) stat = { kind: "heal", text: action.heal };
    else if (action?.damage)
      stat = {
        kind: "damage",
        text: [action.damage, action.damageType].filter(Boolean).join(" "),
        damageType: action.damageType,
      };
  }

  if (category === undefined && item.itemType) category = sentence(TYPE_NAMES[item.itemType] ?? words(item.itemType)) || undefined;
  category ||= undefined;
  // Rarity says most about a magic item, so it leads; "common" only where it is magic at all.
  // Only a real rarity: "varies" and the like say nothing in a list.
  if (item.rarity && RARITY_WORDS.has(item.rarity) && (item.rarity !== "common" || item.tags?.includes("magic-item"))) {
    const rarity = sentence(words(item.rarity));
    category = category ? `${rarity} ${category.charAt(0).toLowerCase()}${category.slice(1)}` : rarity;
  }

  if (item.attunement) notes.push("Attunement");
  if (item.charges && typeof item.charges.max === "number") notes.push(`${item.charges.max} charges`);
  if (item.contents?.length && options.contents !== false) notes.push(`${item.contents.length} items`);

  return { stat, category, notes };
}

/** "AC 16", "AC 11 + Dex", "AC 14 + Dex (max 2)". An expression base is shown as written. */
function armourClass(armor: NonNullable<ItemElement["armor"]>): string {
  const base = `AC ${armor.base}`;
  if (armor.dexMax === null) return base;
  return armor.dexMax === undefined ? `${base} + Dex` : `${base} + Dex (max ${armor.dexMax})`;
}

/** A weapon property for a list: "versatile (1d10)" keeps its die, a range is left to the detail. */
function property(text: string): string {
  const versatile = /^versatile\s*\(([^)]+)\)/i.exec(text);
  if (versatile) return `versatile ${versatile[1]}`;
  return text.replace(/\s*\(.*\)\s*$/, "");
}
