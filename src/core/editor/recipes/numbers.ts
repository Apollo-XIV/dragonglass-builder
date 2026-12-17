/** The Numbers recipes: a bonus to a number, and advantage or disadvantage on a roll. */

import type { Expr } from "../../types";
import { modifierOf, modifierRest } from "./proficiencies";
import type { Recipe } from "./types";
import { plain, signedWords, targetWords } from "./words";

/** Stat paths that hold a set, not a number: an `add` there is a Custom modifier. */
export function isSetTarget(target: string): boolean {
  return ["languages", "resistances", "immunities", "vulnerabilities", "conditionImmunities"].includes(target) || target.startsWith("proficiencies.");
}

export interface BonusForm {
  target: string;
  value: Expr;
  /** Bonuses sharing this don't stack; the largest applies. */
  stackKey?: string;
  rest: Record<string, unknown>;
}

export const bonus: Recipe<BonusForm> = {
  key: "bonus",
  label: "Bonus",
  icon: "plus-circle",
  group: "Numbers",
  description: "+N to AC, a save, a check, an attack",
  blank: () => ({ target: "ac", value: 1, rest: {} }),
  match(ref) {
    const m = modifierOf(ref);
    if (!m || m.op !== "add" || isSetTarget(m.target) || (typeof m.value !== "number" && typeof m.value !== "string")) return undefined;
    const { stackKey, ...rest } = modifierRest(m);
    return { target: m.target, value: m.value, ...(typeof stackKey === "string" ? { stackKey } : {}), rest: stackKey !== undefined && typeof stackKey !== "string" ? { ...rest, stackKey } : rest };
  },
  write: (form) => [{ array: "modifiers", part: { ...form.rest, target: form.target, op: "add", value: form.value, ...(form.stackKey !== undefined ? { stackKey: form.stackKey } : {}) } }],
  summary(form, ctx) {
    const sentence = `**${signedWords(form.value)}** to ${targetWords(form.target, ctx)}`;
    return { sentence, short: plain(sentence) };
  },
  upgrade: {
    identity: (form) => `${form.target}:add:${form.stackKey ?? ""}`,
    value: (form) => form.value,
    withValue: (form, value) => ({ ...form, value }),
    change: (from, to) => `${signedWords(from)} → ${signedWords(to)}`,
  },
  saves: (form) => `Saved as an add modifier on ${form.target}${form.stackKey ? `, not stacking with ${form.stackKey}` : ""}`,
};

export interface AdvantageForm {
  which: "advantage" | "disadvantage";
  target: string;
  rest: Record<string, unknown>;
}

export const advantage: Recipe<AdvantageForm> = {
  key: "advantage",
  label: "Advantage",
  icon: "chevrons-up",
  group: "Numbers",
  description: "Or disadvantage, with an optional condition",
  blank: () => ({ which: "advantage", target: "saves.all", rest: {} }),
  match(ref) {
    const m = modifierOf(ref);
    if (!m || (m.op !== "advantage" && m.op !== "disadvantage")) return undefined;
    // A value an advantage never reads is kept with the rest.
    const rest = modifierRest(m);
    return { which: m.op, target: m.target, rest: m.value !== undefined ? { ...rest, value: m.value } : rest };
  },
  write: (form) => [{ array: "modifiers", part: { ...form.rest, target: form.target, op: form.which } }],
  summary(form, ctx) {
    const sentence = `${form.which === "advantage" ? "Advantage" : "Disadvantage"} on ${targetWords(form.target, ctx)}`;
    return { sentence, short: sentence };
  },
  saves: (form) => `Saved as ${form.which === "advantage" ? "an advantage" : "a disadvantage"} modifier on ${form.target}`,
};
