/**
 * The recipe registry: every recipe in recipe order, which is the order the foldout's rows,
 * chips and picker follow. Matching tries the specific recipes before Choice and the two Custom
 * ones, so a choice from the Language kind reads as a Language row.
 */

import { custom, customModifier } from "./advanced";
import { resistance, sense, speed } from "./defences";
import { advantage, bonus } from "./numbers";
import { expertise, language, proficiency } from "./proficiencies";
import { choice, classTable, feature, grant } from "./structure";
import type { AnyRecipe, PartRef, RecipeCtx, RecipeKey } from "./types";
import { action, effect, innateSpell, resource } from "./use";

export * from "./types";
export { plain } from "./words";

export const RECIPES: readonly AnyRecipe[] = [
  feature,
  grant,
  choice,
  classTable,
  proficiency,
  language,
  expertise,
  resistance,
  speed,
  sense,
  bonus,
  advantage,
  resource,
  action,
  effect,
  innateSpell,
  customModifier,
  custom,
];

const FALLBACKS: readonly RecipeKey[] = ["choice", "customModifier", "custom"];
const MATCH_ORDER: readonly AnyRecipe[] = [...RECIPES.filter((r) => !FALLBACKS.includes(r.key)), choice, customModifier, custom];

/** The recipes an author picks from: all but the JSON escape hatch, which View JSON opens. */
export const PICKABLE: readonly AnyRecipe[] = RECIPES.filter((r) => r.key !== "custom");

/** The recipes an effect's own mechanics list can hold: those that write a modifier. */
export const MODIFIER_RECIPES: readonly RecipeKey[] = ["proficiency", "expertise", "language", "resistance", "speed", "sense", "bonus", "advantage", "customModifier"];

export function recipe(key: RecipeKey): AnyRecipe {
  return RECIPES.find((r) => r.key === key)!;
}

/** The recipe that claims a part, and its form. Custom claims anything, so there is always one. */
export function matchPart(ref: PartRef, ctx: RecipeCtx): { recipe: AnyRecipe; form: unknown } {
  for (const r of MATCH_ORDER) {
    const form = r.match(ref, ctx);
    if (form !== undefined) return { recipe: r, form };
  }
  return { recipe: custom, form: custom.match(ref, ctx) };
}

/** Recipe order, for sorting rows and chips. */
export function recipeOrder(key: RecipeKey): number {
  return RECIPES.findIndex((r) => r.key === key);
}
