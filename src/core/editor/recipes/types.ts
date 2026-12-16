/**
 * Recipes (docs/specs/mechanics-foldout-spec.md, "Recipes"): a mechanic in player terms, as a
 * pure two-way mapping between a form and the parts it stands for. `match` reads a part into a
 * form, `write` turns a form back into parts, and `summary` says it in a sentence. A form keeps
 * every field it doesn't edit in a `rest` it hands back, so `write(match(p))` is `p`.
 *
 * Nothing here knows about React or the draft: the foldout draws what `compactRows` makes of an
 * element, and the editor applies what `write` returns with `core/editor/parts.ts`.
 */

import type { Element, Expr } from "../../types";

/** The arrays a part lives in, on an element or in a `levels.<n>` entry. */
export const PART_ARRAYS = ["grants", "choices", "modifiers", "resources", "actions", "effects", "innateSpells", "spellListAdditions", "equipment"] as const;
export type PartArray = (typeof PART_ARRAYS)[number];

/** The arrays a level entry can hold: every part but equipment. */
export const LEVEL_ARRAYS = ["grants", "choices", "modifiers", "resources", "actions", "effects", "innateSpells", "spellListAdditions"] as const;

/** Where a part sits: its array and index, the level entry it is in (absent for Always), and for an effect's own modifier, that effect's index. */
export interface PartLoc {
  array: PartArray;
  index: number;
  level?: number;
  /** An effect's modifier: the index of the effect in `effects` at the same level; `array` is then "modifiers". */
  effect?: number;
}

export interface PartRef extends PartLoc {
  part: unknown;
}

/** One part a form writes. `level` is set only on a linked upgrade's copy; the rest go where the form's When says. */
export interface PartWrite {
  array: PartArray;
  part: unknown;
  level?: number;
}

export const RECIPE_KEYS = [
  "feature",
  "grant",
  "choice",
  "classTable",
  "proficiency",
  "language",
  "expertise",
  "resistance",
  "speed",
  "sense",
  "bonus",
  "advantage",
  "resource",
  "action",
  "effect",
  "innateSpell",
  "customModifier",
  "custom",
] as const;
export type RecipeKey = (typeof RECIPE_KEYS)[number];

/** The picker's headings, in order. */
export const RECIPE_GROUPS = ["Structure", "Proficiencies", "Defences, movement, senses", "Numbers", "Things you use", "Advanced"] as const;
export type RecipeGroup = (typeof RECIPE_GROUPS)[number];

/** What a recipe may ask of the content: names, kinds, and the lists its pickers offer. */
export interface RecipeCtx {
  /** The section's element as it is now. */
  element: Element;
  nameOf(id: string): string | undefined;
  kindOf(id: string): string | undefined;
  /** Whether `id` is a section of this page: a feature it owns. */
  isChild(id: string): boolean;
  kindLabel(kind: string, plural?: boolean): string;
  /** A declared skill's name by its key ("insight" → "Insight"). */
  skillName(key: string): string | undefined;
}

/**
 * How a row reads. `sentence` may mark names `**bold**`; `short` is the ladder's and a chip's
 * plain words.
 */
export interface Summary {
  sentence: string;
  meta?: string;
  short: string;
}

/**
 * A recipe whose mechanic improves at higher levels by writing itself again at that level, so
 * the bigger one wins (the spec's "Linked upgrades").
 */
export interface UpgradeRule<F> {
  /** What a copy must share with the original: a resource's id; a modifier's target, op and stack key. */
  identity(form: F): string;
  /** The improving field. */
  value(form: F): Expr | undefined;
  withValue(form: F, value: Expr): F;
  /** "1 → 2 uses", "30 → 60 ft". */
  change(from: Expr | undefined, to: Expr): string;
}

export interface Recipe<F = unknown> {
  key: RecipeKey;
  label: string;
  /** A Lucide icon name. */
  icon: string;
  group: RecipeGroup;
  description: string;
  /** A blank form, for Add. */
  blank(ctx: RecipeCtx): F;
  match(ref: PartRef, ctx: RecipeCtx): F | undefined;
  write(form: F, ctx: RecipeCtx): PartWrite[];
  summary(form: F, ctx: RecipeCtx): Summary;
  /** Parts whose forms share this key become one row. */
  mergeKey?(form: F): string | undefined;
  /** Several forms with one merge key as one. */
  merge?(forms: F[]): F;
  /** "Saved as a choice of 1 from the Language kind": what Add or Save will write. */
  saves?(form: F, ctx: RecipeCtx): string;
  upgrade?: UpgradeRule<F>;
}

/** A recipe with its form type forgotten, as the registry holds them. */
export type AnyRecipe = Recipe<any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Every field of `part` but `keys`: what a form hands back untouched. */
export function restOf(part: unknown, keys: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!part || typeof part !== "object") return out;
  for (const [k, v] of Object.entries(part)) if (!keys.includes(k)) out[k] = v;
  return out;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
