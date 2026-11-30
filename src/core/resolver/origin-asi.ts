/**
 * An origin's ability score increases, and the optional rule that moves them.
 *
 * A 2014 species raises fixed scores (a Dwarf's Constitution +2, a Hill Dwarf's Wisdom
 * +1) through plain modifiers; a 2024 background asks for three ability points among
 * three named abilities. Either way the increases are a budget of points with a cap per
 * score, which is what lets the optional rule (Tasha's "customising your origin", and
 * its common reading for 2024 backgrounds) be one more choice: the same points, the same
 * cap, any ability.
 *
 * The collector declares both readings of every origin that has increases and parks
 * whichever is not in use (`CollectResult.parked`), so switching the rule on or off
 * orphans nothing and switching back finds each set of picks where it was left.
 */

import { ABILITIES } from "../types";
import type { Ability, ChoiceDef, Element, Modifier } from "../types";

/** The kinds whose ability increases belong to the origin, rather than to a feat it brings. */
export const ORIGIN_ASI_KINDS: ReadonlySet<string> = new Set(["species", "subspecies", "background"]);

/** The kind of the content's one-point options: "Strength +1". */
export const ABILITY_POINT_KIND = "ability-point";

export const ABILITY_NAMES: Record<Ability, string> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

export interface FixedIncrease {
  ability: Ability;
  amount: number;
  /** The element that names it: the species, or the subspecies under it. */
  from: string;
}

/** One origin's increases, as the collector tallied them. */
export interface OriginAsi {
  /** The species or background id: the rule is switched on per origin. */
  owner: string;
  reassigned: boolean;
  /** Increases the content names outright, whether or not they currently apply. */
  fixed: FixedIncrease[];
  /** The content's own ability-point choices, by id; parked while reassigned. */
  choices: string[];
  /** The budget the increases add up to, and the most any one score may take. */
  points: number;
  maxPer: number;
  /** The reassigning choice's id; parked while not reassigned. */
  choice: string;
  /**
   * The points as they stand, one ability-point id per point, for starting the
   * reassigning choice from: switching the rule on should move nothing until the
   * player moves it. Empty while reassigned.
   */
  seed: string[];
}

/** An ability score raised by a plain number: a 2014 species' increase. */
export function scoreIncrease(modifier: Modifier): { ability: Ability; amount: number } | undefined {
  if (modifier.op !== "add" || modifier.when || typeof modifier.value !== "number" || modifier.value <= 0)
    return undefined;
  const match = /^abilities\.([a-z]{3})\.score$/.exec(modifier.target);
  const ability = match?.[1] as Ability | undefined;
  return ability && ABILITIES.includes(ability) ? { ability, amount: modifier.value } : undefined;
}

/** A choice whose every option is one ability point. */
export function isAbilityPointChoice(def: ChoiceDef, get: (id: string) => Element | undefined): boolean {
  const { kind, ids } = def.from;
  if (kind !== undefined) return (Array.isArray(kind) ? kind : [kind]).every((k) => k === ABILITY_POINT_KIND);
  return !!ids?.length && ids.every((id) => get(id)?.kind === ABILITY_POINT_KIND);
}

/** The most points a choice lets one ability take. */
export function maxPerOf(def: ChoiceDef): number {
  if (!def.repeatable) return 1;
  return Math.min(def.maxPer ?? def.count, def.count);
}

const REASSIGN_SUFFIX = ":reassigned-abilities";

export function reassignChoiceId(owner: string): string {
  return owner + REASSIGN_SUFFIX;
}

/** The origin a reassigning choice id belongs to, or nothing for any other id. */
export function reassignOwnerOf(choiceId: string): string | undefined {
  return choiceId.endsWith(REASSIGN_SUFFIX) ? choiceId.slice(0, -REASSIGN_SUFFIX.length) : undefined;
}

export const REASSIGN_CHOICE_NAME = "Ability Score Increase";

/**
 * One ability point per ability, from the owner's own source where it has them, so a
 * 2014 species reassigns into 2014 points. Any loaded source's will do otherwise.
 */
export function reassignOptions(points: readonly Element[], owner: Element): string[] {
  const of = (ability: Ability): Element | undefined => {
    const all = points.filter((p) => abilityOf(p) === ability);
    return all.find((p) => p.source === owner.source) ?? all[0];
  };
  return ABILITIES.flatMap((ability) => of(ability)?.id ?? []);
}

/** The reassigning choice itself: the budget, the cap, every ability. */
export function reassignChoice(owner: Element, points: number, maxPer: number, options: string[]): ChoiceDef {
  return {
    id: reassignChoiceId(owner.id),
    name: REASSIGN_CHOICE_NAME,
    count: points,
    repeatable: true,
    maxPer,
    from: { ids: options },
  };
}

/** The ability an ability-point element raises: its `ability`, or else what its modifier raises. */
export function abilityOf(element: Element | undefined): Ability | undefined {
  const ability = element?.ability;
  if (typeof ability === "string" && ABILITIES.includes(ability as Ability)) return ability as Ability;
  const raised = (element?.modifiers ?? []).flatMap((m) => scoreIncrease(m)?.ability ?? []);
  return raised.length === 1 ? raised[0] : undefined;
}

/** Points per ability, the largest first and otherwise in the usual order, leaving out the ones with none. */
export function tally(increases: readonly { ability: Ability; amount: number }[]): [Ability, number][] {
  const by = new Map<Ability, number>();
  for (const { ability, amount } of increases) by.set(ability, (by.get(ability) ?? 0) + amount);
  return ABILITIES.flatMap((a): [Ability, number][] => (by.get(a) ? [[a, by.get(a)!]] : [])).sort(
    ([, a], [, b]) => b - a,
  );
}

/** "WIS +2, INT +1": a spread of points the way the score tiles write them. */
export function describeSpread(increases: readonly { ability: Ability; amount: number }[]): string {
  return tally(increases)
    .map(([ability, amount]) => `${ability.toUpperCase()} +${amount}`)
    .join(", ");
}
