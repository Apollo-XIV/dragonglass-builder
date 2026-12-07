/**
 * What a transaction was for. Every coins event stores one category key, decided when it is
 * made, so the history, the summary and a later edit of the keyword table never disagree about
 * an old entry. The order of assignment is: a known source (a purchase's item type, a move
 * between accounts), then the guesser over the note's words, then the sign.
 *
 * The guesser doesn't need to be right every time: it is quick, and holding a row in the
 * history lets the player correct it. Its keywords are data (`category-keywords.json`), not code.
 * Each category's picture is `dg-category-${key}`, in `obsidian/icons.ts`.
 */

import keywords from "./category-keywords.json";

export interface Category {
  key: string;
  name: string;
}

export const CATEGORIES: Category[] = [
  { key: "income", name: "Income" },
  { key: "weapons", name: "Weapons" },
  { key: "armour", name: "Armour" },
  { key: "gear", name: "Gear" },
  { key: "food", name: "Food and drink" },
  { key: "lodging", name: "Lodging" },
  { key: "travel", name: "Travel" },
  { key: "services", name: "Services" },
  { key: "transfer", name: "Transfer" },
  { key: "misc", name: "Misc" },
];

const BY_KEY = new Map(CATEGORIES.map((c) => [c.key, c]));

/** A category by key; an unknown key is Misc, so an entry from a newer table still reads. */
export function categoryOf(key: string | undefined): Category {
  return (key && BY_KEY.get(key)) || BY_KEY.get("misc")!;
}

const WORDS: Map<string, string> = new Map(
  Object.entries(keywords as Record<string, string[] | string>).flatMap(([key, list]) =>
    Array.isArray(list) && BY_KEY.has(key) ? list.map((word) => [word.toLowerCase(), key] as const) : [],
  ),
);

/**
 * A typed transaction's category: the first whole word of the note the keyword table knows,
 * or, failing that, Income for money in and Misc for money out. `net` is the value it moves.
 */
export function guessCategory(note: string | undefined, net: number): string {
  for (const word of (note ?? "").toLowerCase().split(/[^\p{L}\p{N}']+/u)) {
    const key = word && WORDS.get(word);
    if (key) return key;
  }
  return net > 0 ? "income" : "misc";
}

/** A purchase's category, from what was bought: weapons, armour (shields too), and gear for the rest. */
export function itemCategory(item: { itemType?: string; weapon?: unknown; armor?: unknown } | undefined): string {
  if (!item) return "gear";
  if (item.weapon || item.itemType === "weapon" || item.itemType === "ammunition") return "weapons";
  if (item.armor || item.itemType === "armor" || item.itemType === "shield") return "armour";
  return "gear";
}
