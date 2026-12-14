/**
 * The content browser's categories (docs/specs/content-browser-landing-spec.md): seven tiles
 * after 5e.tools, each with its tint and icon. The list is code; which kinds sit in each is
 * data, the `category` a kind element carries. A kind with one is in it whether or not it is
 * `browsable`, so the features classes and species grant are under Options & Features. An
 * unknown value (which the validator warns about) leaves the kind uncategorised.
 *
 * The browser lists a kind (in "All kinds", the ninth tile) when it is browsable or has a
 * category. `browsable` means nothing else to the browser, and nothing outside it reads it.
 */

import { BROWSE_CATEGORY_KEYS, type BrowseCategory, type KindElement } from "../types";

export interface BrowseCategoryDef {
  key: BrowseCategory;
  label: string;
  /** The tile's colour, mixed with the theme's background for fills and borders. */
  tint: string;
  /** An Obsidian (Lucide) icon. */
  icon: string;
}

/** In tile order. */
export const BROWSE_CATEGORIES: readonly BrowseCategoryDef[] = [
  { key: "species", label: "Species", tint: "#62b58a", icon: "user" },
  { key: "classes", label: "Classes", tint: "#e07f72", icon: "shield" },
  { key: "feats", label: "Feats", tint: "#dcb55a", icon: "award" },
  { key: "options", label: "Options & Features", tint: "#5fb0dc", icon: "sliders-horizontal" },
  { key: "backgrounds", label: "Backgrounds", tint: "#b693de", icon: "book-open" },
  { key: "items", label: "Items", tint: "#cf9f70", icon: "backpack" },
  { key: "spells", label: "Spells", tint: "#8794f0", icon: "sparkles" },
];

/** The ninth tile, after the categories and Bestiary: not a category, but every listed kind as a list. */
export const ALL_KINDS_TILE = { label: "All kinds", tint: "#a8a8a8", icon: "layout-grid" } as const;

export interface PlaceholderTileDef {
  key: string;
  label: string;
  tint: string;
  icon: string;
  detail: string;
}

/**
 * Tiles for what is not built yet, drawn on the landing and nowhere else: no category, no
 * route, not in the bar, the phone's category list or search. Bestiary is the eighth tile,
 * Create New the tenth.
 */
export const BESTIARY_TILE: PlaceholderTileDef = { key: "bestiary", label: "Bestiary", tint: "#d9826a", icon: "skull", detail: "Monsters" };
export const CREATE_NEW_TILE: PlaceholderTileDef = { key: "create-new", label: "Create New", tint: "#c9c9c9", icon: "plus", detail: "Start from scratch" };

export function isBrowseCategory(value: unknown): value is BrowseCategory {
  return (BROWSE_CATEGORY_KEYS as readonly unknown[]).includes(value);
}

export function browseCategory(key: string): BrowseCategoryDef | undefined {
  return BROWSE_CATEGORIES.find((c) => c.key === key);
}

/** The category a kind is listed under, browsable or not: none unless it names a known one. */
export function categoryOf(def: KindElement | undefined): BrowseCategory | undefined {
  return isBrowseCategory(def?.category) ? def.category : undefined;
}

/** Whether the browser lists a kind at all: browsable, or in a category. */
export function isListed(def: KindElement | undefined): boolean {
  return def?.browsable === true || categoryOf(def) !== undefined;
}

/** The keys of the kinds in a category, in `order` (then key), given every kind definition. */
export function kindsInCategory(defs: readonly KindElement[], category: BrowseCategory): string[] {
  return byOrder(defs.filter((d) => categoryOf(d) === category)).map((d) => d.key);
}

/** Every kind the browser lists, browsable or categorised, in `order` (then key): the "All kinds" list. */
export function listedKinds(defs: readonly KindElement[]): KindElement[] {
  return byOrder(defs.filter(isListed));
}

function byOrder(defs: KindElement[]): KindElement[] {
  return [...defs].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
