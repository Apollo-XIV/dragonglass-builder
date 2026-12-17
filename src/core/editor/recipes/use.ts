/**
 * The Things you use recipes: resources, actions, effects and innate spells. Each form is the
 * part itself, which the form edits field by field, so everything it doesn't show is kept.
 */

import type { ActionDef, Cost, EffectDef, InnateSpellDef, ResourceDef } from "../../types";
import { isRecord, type PartRef, type Recipe, type RecipeCtx } from "./types";
import { abilityAbbr, exprWords, plural, rechargeWords } from "./words";

function partOf<T>(ref: PartRef, array: PartRef["array"], ok: (p: Record<string, unknown>) => boolean): T | undefined {
  if (ref.array !== array || !isRecord(ref.part) || !ok(ref.part)) return undefined;
  return structuredClone(ref.part) as T;
}

// -- resource -------------------------------------------------------------------------------

export interface ResourceForm {
  resource: ResourceDef;
}

/** "1 use", "2 uses", "5 × paladin level hit points". */
export function maxWords(resource: Pick<ResourceDef, "max" | "unit" | "die">): string {
  const unit = resource.unit ?? "use";
  const n = typeof resource.max === "number" ? resource.max : /^\s*\d+\s*$/.test(resource.max) ? Number(resource.max) : undefined;
  const count = n !== undefined ? plural(n, unit, resource.unit ? unit : "uses") : `${exprWords(resource.max)} ${resource.unit ?? "uses"}`;
  return resource.die ? `${count} (${resource.die})` : count;
}

export function resourceMeta(resource: ResourceDef, { all = true }: { all?: boolean } = {}): string {
  return [maxWords(resource), rechargeWords(resource.recharge, { all })].filter(Boolean).join(all ? " · " : ", ");
}

export const resource: Recipe<ResourceForm> = {
  key: "resource",
  label: "Resource",
  icon: "battery-medium",
  group: "Things you use",
  description: "Uses that recharge on a rest",
  blank: () => ({ resource: { id: "", name: "", max: 1, recharge: [{ on: "long-rest", amount: "all" }] } }),
  match(ref) {
    const r = partOf<ResourceDef>(ref, "resources", (p) => typeof p.id === "string" && typeof p.name === "string" && p.max !== undefined);
    return r ? { resource: r } : undefined;
  },
  write: (form) => [{ array: "resources", part: form.resource }],
  summary(form) {
    const r = form.resource;
    return { sentence: `**${r.name}**`, meta: resourceMeta(r), short: `${r.name} · ${maxWords(r)}` };
  },
  upgrade: {
    identity: (form) => `resource:${form.resource.id}`,
    value: (form) => form.resource.max,
    withValue: (form, max) => ({ resource: { ...form.resource, max } }),
    change: (from, to) => `${exprWords(from)} → ${typeof to === "number" ? plural(to, "use") : exprWords(to)}`,
  },
  saves: (form) => `Saved as a resource${form.resource.id ? ` with the id ${form.resource.id}` : ""}`,
};

// -- action ---------------------------------------------------------------------------------

export interface ActionForm {
  action: ActionDef;
}

function costWords(cost: Cost | undefined): string | undefined {
  const amounts = Object.values(cost ?? {});
  if (!amounts.length) return undefined;
  return `spends ${amounts.map((a) => (typeof a === "number" ? String(a) : `${exprWords(a.min)}${a.max !== undefined ? `–${exprWords(a.max)}` : "+"}`)).join(" + ")}`;
}

/** Damage or healing that grows by character level, as "2d8, 3d8 at 11". */
function tierWords(action: ActionDef): string | undefined {
  const tiers = Object.entries(action.scaling?.level ?? {})
    .map(([level, fields]) => [Number(level), fields.damage ?? fields.heal] as const)
    .filter(([level, value]) => Number.isFinite(level) && value)
    .sort((a, b) => a[0] - b[0]);
  if (!tiers.length) return undefined;
  const first = action.damage ?? action.heal;
  return [first, ...tiers.map(([level, value]) => `${value} at ${level}`)].filter(Boolean).join(", ");
}

/**
 * An action's meta line: "Action · spends 1 · 30 feet · Wis save". A resource folded into it
 * reads in the cost's place: "1 use, regains on a long rest".
 */
export function actionMeta(action: ActionDef, folded?: ResourceDef): string {
  const tiers = tierWords(action);
  const damage = tiers ?? action.damage;
  const parts = [
    action.activation ? activation(action.activation) : undefined,
    folded ? resourceMeta(folded, { all: false }) : costWords(action.cost),
    action.range,
    damage && !action.heal ? `${damage}${action.damageType ? ` ${action.damageType}` : ""}` : undefined,
    action.heal ? `heals ${tiers ?? action.heal}` : undefined,
    action.save ? `${abilityAbbr(action.save.ability)} save` : undefined,
    action.duration,
  ];
  return parts.filter(Boolean).join(" · ");
}

function activation(a: string): string {
  return a === "bonus-action" ? "Bonus action" : a.charAt(0).toUpperCase() + a.slice(1).replace(/-/g, " ");
}

export function actionName(action: ActionDef, ctx: Pick<RecipeCtx, "element">): string {
  return action.name || ctx.element.name || action.id;
}

export const action: Recipe<ActionForm> = {
  key: "action",
  label: "Action",
  icon: "zap",
  group: "Things you use",
  description: "Something you do, with an optional cost",
  blank: () => ({ action: { id: "", name: "", activation: "action" } }),
  match(ref) {
    const a = partOf<ActionDef>(ref, "actions", (p) => typeof p.id === "string" && typeof p.activation === "string");
    return a ? { action: a } : undefined;
  },
  write: (form) => [{ array: "actions", part: form.action }],
  summary(form, ctx) {
    const name = actionName(form.action, ctx);
    const meta = actionMeta(form.action);
    return { sentence: name, ...(meta ? { meta } : {}), short: name };
  },
  saves: () => "Saved as an action",
};

// -- effect ---------------------------------------------------------------------------------

export interface EffectForm {
  effect: EffectDef;
}

export function effectMeta(effect: EffectDef): string {
  return [effect.duration, effect.concentration ? "concentration" : undefined].filter(Boolean).join(" · ");
}

export const effect: Recipe<EffectForm> = {
  key: "effect",
  label: "Effect",
  icon: "toggle-right",
  group: "Things you use",
  description: "A toggle that turns modifiers on",
  blank: () => ({ effect: { id: "", name: "" } }),
  match(ref) {
    const e = partOf<EffectDef>(ref, "effects", (p) => typeof p.id === "string" && typeof p.name === "string" && (p.modifiers === undefined || Array.isArray(p.modifiers)));
    return e ? { effect: e } : undefined;
  },
  write: (form) => [{ array: "effects", part: form.effect }],
  summary(form) {
    const meta = effectMeta(form.effect);
    return { sentence: `Turns on **${form.effect.name}**`, ...(meta ? { meta } : {}), short: form.effect.name };
  },
  saves: (form) => `Saved as an effect with ${plural(form.effect.modifiers?.length ?? 0, "modifier")}`,
};

// -- innate spell ---------------------------------------------------------------------------

export interface InnateSpellForm {
  innate: InnateSpellDef;
}

function innateSpellName(innate: InnateSpellDef, ctx: RecipeCtx): string {
  if (typeof innate.spell === "string") return ctx.nameOf(innate.spell) ?? innate.spell;
  return "the spell chosen";
}

export function innateMeta(innate: InnateSpellDef): string {
  const parts: string[] = [];
  if (innate.cost) parts.push(costWords(innate.cost) ?? "");
  else if (innate.uses !== undefined) {
    const uses = typeof innate.uses === "number" ? plural(innate.uses, "use") : `${exprWords(innate.uses)} uses`;
    const recharge = (innate.recharge ?? []).map((r) => (r.on === "long-rest" ? "long rest" : r.on === "short-rest" ? "short rest" : r.on)).join(" or ");
    parts.push(recharge ? `${uses}, ${recharge}` : uses);
  } else parts.push("at will");
  if (innate.castAt) parts.push(`as level ${innate.castAt}`);
  if (typeof innate.ability === "string") parts.push(abilityAbbr(innate.ability));
  return parts.filter(Boolean).join(" · ");
}

export const innateSpell: Recipe<InnateSpellForm> = {
  key: "innateSpell",
  label: "Innate spell",
  icon: "wand-sparkles",
  group: "Things you use",
  description: "Cast without a slot, at will or with uses",
  blank: () => ({ innate: { spell: "" } }),
  match(ref) {
    const i = partOf<InnateSpellDef>(ref, "innateSpells", (p) => typeof p.spell === "string" || isRecord(p.spell));
    return i ? { innate: i } : undefined;
  },
  write: (form) => [{ array: "innateSpells", part: form.innate }],
  summary(form, ctx) {
    const name = innateSpellName(form.innate, ctx);
    return { sentence: `**${name}**`, meta: innateMeta(form.innate), short: name };
  },
  saves: () => "Saved as an innate spell",
};
