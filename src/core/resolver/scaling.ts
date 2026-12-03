/**
 * How an action grows: by character level (a cantrip's tiers, which replace its fields) and
 * by the slot a spell is cast with (steps added per slot level). The resolver lays the tier
 * over the definition before substituting anything, then builds the action at every slot
 * level from what that gives; the sheet reads one of those back with `actionAt`.
 */

import { addDice } from "../dice";
import type { ActionDef, ScaledFields } from "../types";
import type { ResolvedAction, ResolvedScaled } from "./resolved";

/** The tier of `scaling.level` in force at a character level: the highest key at or below it. */
export function levelTier(def: ActionDef, level: number): ScaledFields | undefined {
  let best: { at: number; fields: ScaledFields } | undefined;
  for (const [key, fields] of Object.entries(def.scaling?.level ?? {})) {
    const at = Number(key);
    if (!Number.isInteger(at) || at > level || !fields || typeof fields !== "object") continue;
    if (!best || at > best.at) best = { at, fields };
  }
  return best?.fields;
}

/** The level tiers, lowest first, each with its notation resolved. */
export function levelTiers(def: ActionDef, resolve: (notation: string) => string): ResolvedScaled[] | undefined {
  const tiers = Object.entries(def.scaling?.level ?? {})
    .map(([key, fields]) => ({ level: Number(key), fields }))
    .filter((t) => Number.isInteger(t.level) && t.fields && typeof t.fields === "object")
    .sort((a, b) => a.level - b.level)
    .map(({ level, fields }) => scaled(level, fields, resolve));
  return tiers.length ? tiers : undefined;
}

const scaled = (level: number, fields: ScaledFields, resolve: (notation: string) => string): ResolvedScaled => ({
  level,
  ...(typeof fields.damage === "string" ? { damage: resolve(fields.damage) } : {}),
  ...(typeof fields.heal === "string" ? { heal: resolve(fields.heal) } : {}),
  ...(typeof fields.count === "number" ? { count: fields.count } : {}),
  ...(typeof fields.targets === "number" ? { targets: fields.targets } : {}),
});

/**
 * The action at each slot level from `spellLevel` to 9th: `base` (already tiered and
 * substituted) plus the slot step once for every `every` levels above the spell's own. A step
 * for a field the action does not have is applied to nothing.
 */
export function slotLevels(
  base: Omit<ResolvedScaled, "level">,
  step: ScaledFields & { every?: number },
  spellLevel: number,
  resolve: (notation: string) => string,
): ResolvedScaled[] {
  const every = Number.isInteger(step.every) && step.every! > 0 ? step.every! : 1;
  const damage = typeof step.damage === "string" ? resolve(step.damage) : undefined;
  const heal = typeof step.heal === "string" ? resolve(step.heal) : undefined;
  const out: ResolvedScaled[] = [];
  for (let level = spellLevel; level <= 9; level++) {
    const times = Math.floor((level - spellLevel) / every);
    const at: ResolvedScaled = { level };
    if (base.damage !== undefined) at.damage = damage ? addDice(base.damage, damage, times) : base.damage;
    if (base.heal !== undefined) at.heal = heal ? addDice(base.heal, heal, times) : base.heal;
    if (base.count !== undefined) at.count = base.count + (typeof step.count === "number" ? step.count * times : 0);
    if (base.targets !== undefined) at.targets = base.targets + (typeof step.targets === "number" ? step.targets * times : 0);
    out.push(at);
  }
  return out;
}

/**
 * The action as cast with a slot of `slotLevel`: its damage, healing, count and targets read
 * from `atSlot`. Unchanged when the action does not scale by slot or no level is given.
 */
export function actionAt(action: ResolvedAction, slotLevel: number | undefined): ResolvedAction {
  const at = slotLevel === undefined ? undefined : action.atSlot?.find((s) => s.level === slotLevel);
  if (!at) return action;
  return {
    ...action,
    ...(at.damage !== undefined ? { damageResolved: at.damage } : {}),
    ...(at.heal !== undefined ? { healResolved: at.heal } : {}),
    ...(at.count !== undefined ? { count: at.count } : {}),
    ...(at.targets !== undefined ? { targets: at.targets } : {}),
  };
}

const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? "" : "s"}`;

/**
 * What an action does, in a few words, for a toast or a stepper: "9d6 fire", "2d8 + 3
 * healing", "5 darts", "3 creatures". Read from the action as given, so pass it through
 * `actionAt` first for a slot level.
 */
export function scaledSummary(action: Pick<ResolvedAction, "damageResolved" | "damageType" | "healResolved" | "count" | "countNoun" | "targets">): string {
  const parts: string[] = [];
  if (action.count !== undefined && (action.count > 1 || action.countNoun))
    parts.push(action.countNoun ? plural(action.count, action.countNoun) : `×${action.count}`);
  if (action.damageResolved) parts.push(action.damageType ? `${action.damageResolved} ${action.damageType}` : action.damageResolved);
  if (action.healResolved) parts.push(`${action.healResolved} healing`);
  if (action.targets !== undefined) parts.push(plural(action.targets, "creature"));
  return parts.join(" · ");
}
