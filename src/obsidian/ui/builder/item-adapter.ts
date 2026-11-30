/**
 * What is specific to items in the facet picker: the row, and the facets an item has.
 * Spells will bring their own adapter and share everything else.
 */

import { itemDisplayName } from "../../../core/display";
import type { ContentIndex } from "../../../core/content";
import type { Element, ItemElement } from "../../../core/types";
import { rulesetKey, sourceKey, type SourceRef } from "./source-filter";
import { sourceRefOf } from "./model";
import type { Facet } from "./facets";
import type { DetailSpec } from "./detail";
import { factsOf } from "../../../core/content/facts";

export interface ItemRow {
  id: string;
  name: string;
  element: ItemElement;
  tags: string[];
  /** The book it comes from, for the ruleset and source facets. */
  source?: SourceRef;
  tag?: string;
  weight?: number;
  /** Cost in copper. */
  value?: number;
}

export function itemRows(index: ContentIndex): ItemRow[] {
  return index.byKind("item").map((el: Element) => {
    const item = el as ItemElement;
    return {
      id: item.id,
      name: itemDisplayName(item.name),
      element: item,
      tags: item.tags ?? [],
      source: sourceRefOf(index, item.source),
      tag: index.abbreviation(item.source),
      weight: item.weight,
      value: item.value,
    };
  });
}

const titled = (value: string): string => value.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
const one = (value: string | undefined): string[] => (value ? [value] : []);

/** The facets an item list is filtered by. A facet no row has a value for simply has no chip. */
export const ITEM_FACETS: Facet<ItemRow>[] = [
  { key: "type", label: "Type", values: (r) => one(r.element.itemType), format: titled },
  { key: "category", label: "Category", values: (r) => one(r.element.weapon?.category ?? r.element.armor?.category), format: titled },
  { key: "damage", label: "Damage", values: (r) => one(r.element.weapon?.damageType), format: titled },
  { key: "property", label: "Properties", values: (r) => r.element.weapon?.properties ?? [], format: titled },
  {
    key: "rarity",
    label: "Rarity",
    // An item with no rarity is mundane, which is a value to filter by like any other. Sources
    // write "very rare" and "very-rare" both, so they are one value here.
    values: (r) => [r.element.rarity?.trim().toLowerCase().replace(/\s+/g, "-") || "mundane"],
    format: titled,
    order: ["mundane", "common", "uncommon", "rare", "very-rare", "legendary", "artifact", "varies"],
  },
  { key: "attunement", label: "Attunement", values: (r) => [r.element.attunement ? "required" : "none"], format: titled },
  { key: "ruleset", label: "Ruleset", values: (r) => one(r.source?.ruleset) },
  { key: "source", label: "Source", values: (r) => one(r.source?.id), format: (v) => v.toUpperCase() },
];

// The ruleset and source keys are the ones `source-filter.ts` writes.
export { rulesetKey, sourceKey };

/** The cost as a player reads it: the largest whole denomination. */
export function costText(copper: number | undefined): string {
  if (copper === undefined) return "";
  if (copper >= 100 && copper % 100 === 0) return `${copper / 100} gp`;
  if (copper >= 10 && copper % 10 === 0) return `${copper / 10} sp`;
  return `${copper} cp`;
}

export const weightText = (weight: number | undefined): string => (weight === undefined ? "" : `${weight} lb`);

const ITEM_ICONS = new Set([
  "weapon", "armor", "shield", "ammunition", "tool", "gear", "pack", "potion", "light-source", "container",
  "scroll", "wand", "rod", "focus", "treasure", "food",
]);

/** The `dg-item-` icon for an item's category, by its type, or its kind of gear when it has none. */
export function itemIcon(item: ItemElement): string {
  const type = item.itemType ?? (item.weapon ? "weapon" : item.armor ? "armor" : undefined);
  if (item.contents?.length) return "dg-item-pack";
  if (type && ITEM_ICONS.has(type)) return `dg-item-${type}`;
  return item.rarity && item.rarity !== "common" ? "dg-item-magic" : "dg-item-gear";
}

/** What reading an item shows: its text, then what it holds if it is a pack. */
export function itemReading(index: ContentIndex, element: Element, tag?: string): DetailSpec {
  const contents = (element as ItemElement).contents ?? [];
  const holds = contents.map((c) => {
    const name = itemDisplayName(index.get(c.item)?.name ?? c.item);
    return c.quantity && c.quantity > 1 ? `${c.quantity} × ${name}` : name;
  });
  const text = [typeof element.text === "string" ? element.text : undefined, holds.length ? `**Contains:** ${holds.join(", ")}` : undefined]
    .filter(Boolean)
    .join("\n\n");
  return { title: itemDisplayName(element.name), tag, text: text || undefined, facts: factsOf(element) };
}
