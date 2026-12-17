/**
 * The escape hatches: any modifier as a target, op and value, and any part at all as JSON.
 * Whatever no other recipe claims lands here, so nothing an element carries goes unshown.
 */

import type { Modifier, ModifierOp } from "../../types";
import { modifierOf, modifierRest } from "./proficiencies";
import { isRecord, type PartArray, type Recipe } from "./types";

export interface CustomModifierForm {
  target: string;
  op: ModifierOp;
  value?: Modifier["value"];
  rest: Record<string, unknown>;
}

function valueWords(value: unknown): string {
  if (value === undefined) return "";
  if (Array.isArray(value)) return value.join(", ");
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export const customModifier: Recipe<CustomModifierForm> = {
  key: "customModifier",
  label: "Custom modifier",
  icon: "braces",
  group: "Advanced",
  description: "Any target and operation",
  blank: () => ({ target: "", op: "add", value: 1, rest: {} }),
  match(ref) {
    const m = modifierOf(ref);
    return m ? { target: m.target, op: m.op, ...(m.value !== undefined ? { value: m.value } : {}), rest: modifierRest(m) } : undefined;
  },
  write: (form) => [{ array: "modifiers", part: { ...form.rest, target: form.target, op: form.op, ...(form.value !== undefined ? { value: form.value } : {}) } }],
  summary(form) {
    const sentence = [form.target, form.op, valueWords(form.value)].filter(Boolean).join(" ");
    return { sentence, short: sentence };
  },
  saves: (form) => `Saved as a ${form.op} modifier on ${form.target || "…"}`,
};

export interface CustomForm {
  array: PartArray;
  part: unknown;
}

/** A part's one-line name, the prototype's summary: its name, spell or id. */
export function partLabel(part: unknown): string {
  if (typeof part === "string") return part;
  if (!isRecord(part)) return String(part);
  const named = part.name ?? part.spell ?? part.item ?? part.class ?? part.id ?? part.key;
  if (typeof named === "string") return named;
  return JSON.stringify(part).slice(0, 60);
}

const ARRAY_WORDS: Record<PartArray, string> = {
  grants: "Grant",
  choices: "Choice",
  modifiers: "Modifier",
  resources: "Resource",
  actions: "Action",
  effects: "Effect",
  innateSpells: "Innate spell",
  spellListAdditions: "Spell list addition",
  equipment: "Equipment",
};

export const custom: Recipe<CustomForm> = {
  key: "custom",
  label: "Custom",
  icon: "file-json",
  group: "Advanced",
  description: "Any part, as JSON",
  blank: () => ({ array: "modifiers", part: {} }),
  match: (ref) => ({ array: ref.array, part: structuredClone(ref.part) }),
  write: (form) => [{ array: form.array, part: form.part }],
  summary(form, ctx) {
    const label = partLabel(form.part);
    const named = ctx.nameOf(label) ?? label;
    return { sentence: `${ARRAY_WORDS[form.array]}: ${named}`, short: named };
  },
  saves: (form) => `Saved as JSON in ${form.array}`,
};
