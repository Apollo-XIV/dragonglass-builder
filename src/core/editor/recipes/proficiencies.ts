/**
 * The Proficiencies recipes. Each reads two shapes: a fixed grant (modifiers) and the player's
 * choice of some (a choice from the skill, language or expertise kind), so "Choose 1 language"
 * is a Language row and not a Choice row.
 */

import type { ChoiceDef, Modifier } from "../../types";
import { choiceForm, writeChoice, type ChoiceForm } from "./structure";
import { isRecord, restOf, type PartRef, type PartWrite, type Recipe, type RecipeCtx } from "./types";
import { ABILITY_NAMES, isAbility, joinWords, plain, skillWords } from "./words";

export function modifierOf(ref: PartRef): Modifier | undefined {
  if (ref.array !== "modifiers" || !isRecord(ref.part)) return undefined;
  const m = ref.part as unknown as Modifier;
  return typeof m.target === "string" && typeof m.op === "string" ? m : undefined;
}

/** A modifier's own fields go in the form; the rest (key, when, notes…) ride along. */
export function modifierRest(m: Modifier): Record<string, unknown> {
  return restOf(m, ["target", "op", "value"]);
}

const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** A choice of `count` from `kind`, optionally narrowed to `ids` (or `tags`, where allowed): the form, or undefined. */
function kindChoice(ref: PartRef, kind: string, tags = false): ChoiceForm | undefined {
  const form = choiceForm(ref);
  if (!form || form.from.kind !== kind || (!tags && form.from.tags)) return undefined;
  return form;
}

function chooseWrite(kind: string, form: { count: number; ids?: string[]; tags?: string[]; rest: Record<string, unknown> }): PartWrite {
  const from = { kind, ...(form.ids ? { ids: form.ids } : {}), ...(form.tags ? { tags: form.tags } : {}) };
  return { array: "choices", part: writeChoice({ count: form.count, from, rest: form.rest }) as ChoiceDef };
}

// -- proficiency ----------------------------------------------------------------------------

/** "skill", "save", or the `proficiencies.<type>` it includes into: "armor", "weapon", "tool"… */
export type ProficiencyType = string;

export interface ProficiencyForm {
  type: ProficiencyType;
  how: "set" | "choose";
  /** Skill keys, abilities, or the values included. */
  values: string[];
  level: "proficient" | "half";
  /** Choose: how many, and from which skills (all of them when absent). */
  count: number;
  ids?: string[];
  /** A skill or save's own part's other fields, by value. */
  restBy: Record<string, Record<string, unknown>>;
  /** The include's or the choice's other fields. */
  rest: Record<string, unknown>;
}

const PROFICIENCY_LEVELS = ["proficient", "half"];
const isExpertiseType = (type: string) => type.endsWith("-expertise");

function proficiencyTarget(target: string): { type: "skill" | "save"; value: string } | undefined {
  const [head, value, ...more] = target.split(".");
  if (more.length || !value) return undefined;
  if (head === "skills") return { type: "skill", value };
  if (head === "saves" && (isAbility(value) || value === "all")) return { type: "save", value };
  return undefined;
}

export const proficiency: Recipe<ProficiencyForm> = {
  key: "proficiency",
  label: "Proficiency",
  icon: "graduation-cap",
  group: "Proficiencies",
  description: "Skills, saves, armour, weapons, tools",
  blank: () => ({ type: "skill", how: "set", values: [], level: "proficient", count: 1, restBy: {}, rest: {} }),
  match(ref) {
    const chosen = kindChoice(ref, "skill");
    if (chosen) return { type: "skill", how: "choose", values: [], level: "proficient", count: chosen.count, ...(chosen.from.ids ? { ids: chosen.from.ids } : {}), restBy: {}, rest: chosen.rest };
    const m = modifierOf(ref);
    if (!m) return undefined;
    if (m.op === "proficiency" && typeof m.value === "string" && PROFICIENCY_LEVELS.includes(m.value)) {
      const t = proficiencyTarget(m.target);
      if (!t) return undefined;
      return { type: t.type, how: "set", values: [t.value], level: m.value as ProficiencyForm["level"], count: 1, restBy: { [t.value]: modifierRest(m) }, rest: {} };
    }
    const [head, type, ...more] = m.target.split(".");
    if (m.op === "include" && head === "proficiencies" && type && !more.length && !isExpertiseType(type) && strings(m.value))
      return { type, how: "set", values: m.value, level: "proficient", count: 1, restBy: {}, rest: modifierRest(m) };
    return undefined;
  },
  write(form) {
    if (form.how === "choose") return [chooseWrite("skill", form)];
    if (form.type === "skill" || form.type === "save") {
      const prefix = form.type === "skill" ? "skills" : "saves";
      return form.values.map((v) => ({ array: "modifiers", part: { ...(form.restBy[v] ?? {}), target: `${prefix}.${v}`, op: "proficiency", value: form.level } }));
    }
    return [{ array: "modifiers", part: { ...form.rest, target: `proficiencies.${form.type}`, op: "include", value: form.values } }];
  },
  mergeKey: (form) => (form.how === "set" && (form.type === "skill" || form.type === "save") && !hasWhen(form) ? `${form.type}:${form.level}` : undefined),
  merge: (forms) => ({ ...forms[0]!, values: forms.flatMap((f) => f.values), restBy: Object.assign({}, ...forms.map((f) => f.restBy)) }),
  summary(form, ctx) {
    if (form.how === "choose") {
      const what = `${form.count} ${form.count === 1 ? "skill" : "skills"}`;
      const meta = form.ids ? `from ${joinWords(form.ids.map((id) => ctx.nameOf(id) ?? id), "or")}` : "from any skill";
      return { sentence: `Choose **${what}**`, meta, short: `Choose ${what}` };
    }
    const lead = form.level === "half" ? "Half proficiency" : "Proficiency";
    const names = form.values.map((v) => proficiencyValueWords(form.type, v, ctx));
    const bold = joinWords(names.map((n) => `**${n}**`));
    const sentence =
      form.type === "skill"
        ? `${lead} in ${bold}`
        : form.type === "save"
          ? `${lead} in ${bold} saving throws`
          : `${lead} with ${bold}`;
    return { sentence: names.length ? sentence : `${lead}`, short: plain(sentence) };
  },
  saves(form) {
    if (form.how === "choose") return `Saved as a choice of ${form.count} from the Skill kind`;
    if (form.type === "skill" || form.type === "save") return `Saved as ${form.values.length === 1 ? "a proficiency modifier" : `${form.values.length} proficiency modifiers`}`;
    return `Saved as an include on proficiencies.${form.type}`;
  },
};

function hasWhen(form: { restBy: Record<string, Record<string, unknown>> }): boolean {
  return Object.values(form.restBy).some((r) => r.when !== undefined);
}

/** A proficiency value in words: "Insight", "Wisdom", "light armor", "Thieves' Tools". */
export function proficiencyValueWords(type: string, value: string, ctx: RecipeCtx): string {
  if (type === "skill") return value === "all" ? "all skills" : skillWords(value, ctx);
  if (type === "save") return value === "all" ? "all" : isAbility(value) ? ABILITY_NAMES[value] : value;
  const named = ctx.nameOf(value);
  if (named) return named;
  if (type === "armor") return value === "shields" ? "shields" : `${value} armor`;
  if (type === "weapon") return `${value} weapons`;
  return value;
}

// -- language -------------------------------------------------------------------------------

export interface LanguageForm {
  how: "set" | "choose";
  /** Set: the languages, by name, as `languages` holds them. */
  values: string[];
  count: number;
  /** Choose: from these language elements; any language when absent. */
  ids?: string[];
  rest: Record<string, unknown>;
}

export const language: Recipe<LanguageForm> = {
  key: "language",
  label: "Language",
  icon: "languages",
  group: "Proficiencies",
  description: "Fixed languages, or a choice of some",
  blank: () => ({ how: "set", values: [], count: 1, rest: {} }),
  match(ref) {
    const chosen = kindChoice(ref, "language");
    if (chosen) return { how: "choose", values: [], count: chosen.count, ...(chosen.from.ids ? { ids: chosen.from.ids } : {}), rest: chosen.rest };
    const m = modifierOf(ref);
    if (!m || m.target !== "languages" || m.op !== "include" || !strings(m.value)) return undefined;
    return { how: "set", values: m.value, count: 1, rest: modifierRest(m) };
  },
  write(form) {
    if (form.how === "choose") return [chooseWrite("language", form)];
    return [{ array: "modifiers", part: { ...form.rest, target: "languages", op: "include", value: form.values } }];
  },
  summary(form, ctx) {
    if (form.how === "choose") {
      const what = `${form.count} ${form.count === 1 ? "language" : "languages"}`;
      const meta = form.ids ? `from ${joinWords(form.ids.map((id) => ctx.nameOf(id) ?? id), "or")}` : "from any language";
      return { sentence: `Choose **${what}**`, meta, short: `Choose ${what}` };
    }
    const sentence = `${form.values.length === 1 ? "Language" : "Languages"}: ${joinWords(form.values.map((v) => `**${v}**`))}`;
    return { sentence, short: plain(sentence) };
  },
  saves: (form) => (form.how === "choose" ? `Saved as a choice of ${form.count} from the Language kind` : "Saved as an include on languages"),
};

// -- expertise ------------------------------------------------------------------------------

export interface ExpertiseForm {
  how: "set" | "choose";
  /** "skill": skill keys, one modifier each. "tool": tool ids, one include on proficiencies.tool-expertise. */
  type: "skill" | "tool";
  values: string[];
  count: number;
  /** Choose: narrowed to these tags ("expertise-skill"). */
  tags?: string[];
  restBy: Record<string, Record<string, unknown>>;
  rest: Record<string, unknown>;
}

export const expertise: Recipe<ExpertiseForm> = {
  key: "expertise",
  label: "Expertise",
  icon: "star",
  group: "Proficiencies",
  description: "Double proficiency in a skill or tool",
  blank: () => ({ how: "set", type: "skill", values: [], count: 1, restBy: {}, rest: {} }),
  match(ref) {
    const chosen = kindChoice(ref, "expertise", true);
    if (chosen) return { how: "choose", type: "skill", values: [], count: chosen.count, ...(chosen.from.tags ? { tags: chosen.from.tags } : {}), restBy: {}, rest: chosen.rest };
    const m = modifierOf(ref);
    if (!m) return undefined;
    if (m.op === "proficiency" && m.value === "expertise") {
      const [head, key, ...more] = m.target.split(".");
      if (head !== "skills" || !key || more.length) return undefined;
      return { how: "set", type: "skill", values: [key], count: 1, restBy: { [key]: modifierRest(m) }, rest: {} };
    }
    if (m.op === "include" && m.target === "proficiencies.tool-expertise" && strings(m.value))
      return { how: "set", type: "tool", values: m.value, count: 1, restBy: {}, rest: modifierRest(m) };
    return undefined;
  },
  write(form) {
    if (form.how === "choose") return [chooseWrite("expertise", form)];
    if (form.type === "skill")
      return form.values.map((v) => ({ array: "modifiers", part: { ...(form.restBy[v] ?? {}), target: `skills.${v}`, op: "proficiency", value: "expertise" } }));
    return [{ array: "modifiers", part: { ...form.rest, target: "proficiencies.tool-expertise", op: "include", value: form.values } }];
  },
  mergeKey: (form) => (form.how === "set" && form.type === "skill" && !hasWhen(form) ? "skill" : undefined),
  merge: (forms) => ({ ...forms[0]!, values: forms.flatMap((f) => f.values), restBy: Object.assign({}, ...forms.map((f) => f.restBy)) }),
  summary(form, ctx) {
    if (form.how === "choose") {
      const what = `${form.count} ${form.count === 1 ? "expertise" : "expertises"}`;
      return { sentence: `Choose **${what}**`, ...(form.tags ? { meta: `tagged ${form.tags.join(", ")}` } : {}), short: `Choose ${what}` };
    }
    const names = form.values.map((v) => (form.type === "skill" ? skillWords(v, ctx) : (ctx.nameOf(v) ?? v)));
    const sentence = `Expertise in ${joinWords(names.map((n) => `**${n}**`))}`;
    return { sentence, short: plain(sentence) };
  },
  saves: (form) => (form.how === "choose" ? `Saved as a choice of ${form.count} from the Expertise kind` : "Saved as expertise modifiers"),
};
