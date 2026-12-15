/** The Defences, movement and senses recipes: resistances and immunities, speeds, senses. */

import type { Expr } from "../../types";
import { modifierOf, modifierRest } from "./proficiencies";
import type { Recipe, UpgradeRule } from "./types";
import { capitalise, exprWords, joinWords, plain, senseWords, speedWords } from "./words";

// -- resistance or immunity -----------------------------------------------------------------

export type DefenceKind = "resistance" | "immunity" | "vulnerability";

export interface ResistanceForm {
  defence: DefenceKind;
  /** Damage types, or conditions (which are only ever immunities). */
  what: "damage" | "condition";
  values: string[];
  rest: Record<string, unknown>;
}

const DEFENCE_TARGETS: Record<string, { defence: DefenceKind; what: ResistanceForm["what"] }> = {
  resistances: { defence: "resistance", what: "damage" },
  immunities: { defence: "immunity", what: "damage" },
  vulnerabilities: { defence: "vulnerability", what: "damage" },
  conditionImmunities: { defence: "immunity", what: "condition" },
};

export function defenceTarget(form: Pick<ResistanceForm, "defence" | "what">): string {
  if (form.what === "condition") return "conditionImmunities";
  return form.defence === "resistance" ? "resistances" : form.defence === "immunity" ? "immunities" : "vulnerabilities";
}

const DEFENCE_WORDS: Record<DefenceKind, string> = { resistance: "Resistant", immunity: "Immune", vulnerability: "Vulnerable" };

export const resistance: Recipe<ResistanceForm> = {
  key: "resistance",
  label: "Resistance or immunity",
  icon: "shield",
  group: "Defences, movement, senses",
  description: "Damage types and conditions",
  blank: () => ({ defence: "resistance", what: "damage", values: [], rest: {} }),
  match(ref) {
    const m = modifierOf(ref);
    const target = m && DEFENCE_TARGETS[m.target];
    if (!m || !target || m.op !== "include" || !Array.isArray(m.value) || !m.value.every((v) => typeof v === "string")) return undefined;
    return { ...target, values: m.value, rest: modifierRest(m) };
  },
  write: (form) => [{ array: "modifiers", part: { ...form.rest, target: defenceTarget(form), op: "include", value: form.values } }],
  summary(form) {
    const sentence = `${DEFENCE_WORDS[form.defence]}: ${joinWords(form.values)}`;
    return { sentence, short: sentence };
  },
  saves: (form) => `Saved as an include on ${defenceTarget(form)}`,
};

// -- speed and sense ------------------------------------------------------------------------

/** A speed or sense: one stat path, an op and a value. Only `base` and `add` read as words; other ops are kept and shown plainly. */
export interface MovementForm {
  /** The mode ("fly") or sense ("darkvision"). */
  name: string;
  op: string;
  value?: Expr;
  rest: Record<string, unknown>;
}

function movementUpgrade(family: "speed" | "senses"): UpgradeRule<MovementForm> {
  return {
    identity: (form) => (form.op === "base" ? `${family}.${form.name}:base:${String(form.rest.stackKey ?? "")}` : ""),
    value: (form) => form.value,
    withValue: (form, value) => ({ ...form, value }),
    change: (from, to) => `${exprWords(from)} → ${exprWords(to)} ft`,
  };
}

function movementRecipe(family: "speed" | "senses"): Pick<Recipe<MovementForm>, "match" | "write"> {
  return {
    match(ref) {
      const m = modifierOf(ref);
      if (!m) return undefined;
      const [head, name, ...more] = m.target.split(".");
      if (head !== family || !name || more.length || name === "all") return undefined;
      if (m.value !== undefined && typeof m.value !== "number" && typeof m.value !== "string") return undefined;
      return { name, op: m.op, ...(m.value !== undefined ? { value: m.value as Expr } : {}), rest: modifierRest(m) };
    },
    write: (form) => [{ array: "modifiers", part: { ...form.rest, target: `${family}.${form.name}`, op: form.op, ...(form.value !== undefined ? { value: form.value } : {}) } }],
  };
}

function feet(value: Expr | undefined): string {
  const words = exprWords(value);
  return typeof value === "number" ? `${words} ft` : words;
}

export const speed: Recipe<MovementForm> = {
  key: "speed",
  label: "Speed",
  icon: "footprints",
  group: "Defences, movement, senses",
  description: "Walk, fly, swim, climb, burrow",
  blank: () => ({ name: "walk", op: "base", value: 30, rest: {} }),
  ...movementRecipe("speed"),
  summary(form) {
    const mode = speedWords(form.name);
    let sentence: string;
    if (form.op === "base") sentence = `${capitalise(mode)} speed **${feet(form.value)}**`;
    else if (form.op === "add") sentence = `**+${feet(form.value)}** ${mode} speed`;
    else if (form.op === "multiply") sentence = `${capitalise(mode)} speed **×${exprWords(form.value)}**`;
    else sentence = `${capitalise(mode)} speed ${form.op} ${exprWords(form.value)}`.trim();
    return { sentence, short: plain(sentence) };
  },
  upgrade: movementUpgrade("speed"),
  saves: (form) => `Saved as a ${form.op} modifier on speed.${form.name}`,
};

export const sense: Recipe<MovementForm> = {
  key: "sense",
  label: "Sense",
  icon: "eye",
  group: "Defences, movement, senses",
  description: "Darkvision, blindsight and the rest",
  blank: () => ({ name: "darkvision", op: "base", value: 60, rest: {} }),
  ...movementRecipe("senses"),
  summary(form) {
    const name = senseWords(form.name);
    let sentence: string;
    if (form.op === "base") sentence = `${name} **${feet(form.value)}**`;
    else if (form.op === "add") sentence = `**+${feet(form.value)}** ${name.toLowerCase()}`;
    else sentence = `${name} ${form.op} ${exprWords(form.value)}`.trim();
    return { sentence, short: plain(sentence) };
  },
  upgrade: movementUpgrade("senses"),
  saves: (form) => `Saved as a ${form.op} modifier on senses.${form.name}`,
};
