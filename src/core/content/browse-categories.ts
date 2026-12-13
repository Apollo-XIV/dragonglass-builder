/**
 * The content browser's categories (docs/specs/content-browser-landing-spec.md): seven tiles
 * after 5e.tools. The list is code; which kinds sit in each is data, the `category` a kind
 * element carries. Only a browsable kind is ever in one, and an unknown value (which the
 * validator warns about) leaves the kind uncategorised, reached through "Browse any kind".
 */

import { BROWSE_CATEGORY_KEYS, type BrowseCategory, type KindElement } from "../types";

export interface BrowseCategoryDef {
  key: BrowseCategory;
  label: string;
}

/** In tile order. */
export const BROWSE_CATEGORIES: readonly BrowseCategoryDef[] = [
  { key: "species", label: "Species" },
  { key: "classes", label: "Classes" },
  { key: "feats", label: "Feats" },
  { key: "options", label: "Options & Features" },
  { key: "backgrounds", label: "Backgrounds" },
  { key: "items", label: "Items" },
  { key: "spells", label: "Spells" },
];

export function isBrowseCategory(value: unknown): value is BrowseCategory {
  return (BROWSE_CATEGORY_KEYS as readonly unknown[]).includes(value);
}

export function browseCategory(key: string): BrowseCategoryDef | undefined {
  return BROWSE_CATEGORIES.find((c) => c.key === key);
}

/** The category a kind is listed under: none unless it is browsable and names a known one. */
export function categoryOf(def: KindElement | undefined): BrowseCategory | undefined {
  return def?.browsable === true && isBrowseCategory(def.category) ? def.category : undefined;
}

/** The keys of the kinds in a category, in `order` (then key), given every kind definition. */
export function kindsInCategory(defs: readonly KindElement[], category: BrowseCategory): string[] {
  return byOrder(defs.filter((d) => categoryOf(d) === category)).map((d) => d.key);
}

/** Every browsable kind, in `order` (then key). */
export function browsableKinds(defs: readonly KindElement[]): KindElement[] {
  return byOrder(defs.filter((d) => d.browsable === true));
}

function byOrder(defs: KindElement[]): KindElement[] {
  return [...defs].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
