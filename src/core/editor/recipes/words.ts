/**
 * The words recipes read parts in: stat paths, expressions, recharges and activations in a
 * player's terms. Shared by every recipe's `summary` and by the target picker.
 */

import { ABILITIES, type Ability, type Expr, type RechargeRule } from "../../types";
import type { RecipeCtx } from "./types";

export const ABILITY_NAMES: Record<Ability, string> = {
  str: "Strength",
  dex: "Dexterity",
  con: "Constitution",
  int: "Intelligence",
  wis: "Wisdom",
  cha: "Charisma",
};

export function isAbility(value: unknown): value is Ability {
  return typeof value === "string" && (ABILITIES as readonly string[]).includes(value);
}

/** "Wis", for a save in a meta line. */
export function abilityAbbr(ability: string): string {
  return ability.charAt(0).toUpperCase() + ability.slice(1, 3);
}

/** "Insight", "Insight and Religion", "Insight, Religion and Stealth". */
export function joinWords(words: readonly string[], conjunction = "and"): string {
  if (words.length <= 1) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} ${conjunction} ${words[words.length - 1]}`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

export function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The text without its `**bold**` marks. */
export function plain(text: string): string {
  return text.replace(/\*\*/g, "");
}

/** A skill key's name, or the key made readable. */
export function skillWords(key: string, ctx: Pick<RecipeCtx, "skillName">): string {
  return ctx.skillName(key) ?? capitalise(key.replace(/-/g, " "));
}

/**
 * A stat path in plain words, as it finishes "+1 to …" or "Advantage on …". Paths it doesn't
 * know are shown as written.
 */
export function targetWords(target: string, ctx: Pick<RecipeCtx, "skillName" | "nameOf">): string {
  const parts = target.split(".");
  const [head, second, third] = parts;
  switch (head) {
    case "ac":
      return "AC";
    case "initiative":
      return "initiative";
    case "proficiencyBonus":
      return "proficiency bonus";
    case "hp":
      return second === "max" ? "hit point maximum" : target;
    case "abilities":
      if (third !== "score") return target;
      return second === "all" ? "all ability scores" : isAbility(second) ? `${ABILITY_NAMES[second]} score` : target;
    case "saves":
      return second === "all" ? "saving throws" : isAbility(second) ? `${ABILITY_NAMES[second]} saving throws` : target;
    case "checks":
      return second === "all" ? "ability checks" : isAbility(second) ? `${ABILITY_NAMES[second]} checks` : target;
    case "skills":
      return second === "all" ? "all skill checks" : second ? `${skillWords(second, ctx)} checks` : target;
    case "speed":
      return second ? `${speedWords(second)} speed` : "speed";
    case "senses":
      return second ? senseWords(second) : target;
    case "attacks":
      if (second === "all") return "attack rolls";
      if (second === "weapon") return "weapon attack rolls";
      if (second === "melee" || second === "ranged") return `${second} attack rolls`;
      return second ? `attack rolls with ${ctx.nameOf(parts.slice(1).join(".")) ?? parts.slice(1).join(".")}` : target;
    case "damage":
      if (second === "all") return "damage rolls";
      if (second === "weapon") return "weapon damage rolls";
      if (second === "melee" || second === "ranged") return `${second} damage rolls`;
      return second ? `${parts.slice(1).join(" ")} damage rolls` : target;
    case "spellcasting": {
      const what = third === "dc" ? "spell save DC" : third === "attack" ? "spell attack rolls" : undefined;
      if (!what) return target;
      return second === "all" ? what : `${capitalise(ctx.nameOf(second ?? "") ?? second ?? "")} ${what}`;
    }
    case "languages":
      return "languages";
    case "resistances":
    case "immunities":
    case "vulnerabilities":
      return head;
    case "conditionImmunities":
      return "condition immunities";
    case "proficiencies":
      return second ? `${second} proficiencies` : target;
    default:
      return target;
  }
}

/** "walk" reads "walking"; the rest read as themselves. */
export function speedWords(mode: string): string {
  return mode === "walk" ? "walking" : mode;
}

export function senseWords(sense: string): string {
  return capitalise(sense.replace(/-/g, " "));
}

/**
 * An expression in a player's words, where it is one of the few shapes content uses: a number,
 * an ability modifier, the proficiency bonus, a level, or `max(1, …)` around one of them.
 * Anything else is shown as written.
 */
export function exprWords(value: Expr | undefined): string {
  if (value === undefined) return "";
  if (typeof value === "number") return String(value);
  const text = value.trim();
  const min = /^max\(\s*1\s*,\s*(.+)\)$/.exec(text);
  if (min) return `${exprWords(min[1])} (min 1)`;
  const mod = /^@abilities\.(\w+)\.mod$/.exec(text);
  if (mod && isAbility(mod[1])) return `${abilityAbbr(mod[1])} modifier`;
  if (text === "@prof" || text === "@proficiencyBonus") return "proficiency bonus";
  const level = /^@classes\.([\w-]+)\.level$/.exec(text);
  if (level) return `${level[1]} level`;
  if (text === "@level") return "character level";
  return text;
}

/** "+1", "+Cha modifier", "+1d6", "-2". */
export function signedWords(value: Expr | undefined): string {
  if (typeof value === "number") return value < 0 ? String(value) : `+${value}`;
  const words = exprWords(value);
  return words.startsWith("-") ? words : `+${words}`;
}

const TRIGGER_WORDS: Record<string, string> = {
  "short-rest": "a short rest",
  "long-rest": "a long rest",
  dawn: "dawn",
  dusk: "dusk",
  midnight: "midnight",
  turn: "the start of your turn",
  round: "each round",
};

/** "regains all on a short rest", "regains 1 on a short rest, all on a long rest". Empty for no rules. */
export function rechargeWords(rules: readonly RechargeRule[] | undefined, { all = true }: { all?: boolean } = {}): string {
  if (!rules?.length) return "";
  const phrases = rules.map((rule) => {
    if (rule.on === "special") return rule.text ?? "special";
    const when = TRIGGER_WORDS[rule.on] ?? rule.on;
    const amount = rule.amount === "all" ? (all ? "all " : "") : `${exprWords(rule.amount)} `;
    return `${amount}on ${when}`;
  });
  return `regains ${phrases.join(", ")}`;
}

const ACTIVATION_WORDS: Record<string, string> = {
  action: "Action",
  "bonus-action": "Bonus action",
  reaction: "Reaction",
  free: "Free",
  special: "Special",
  minute: "1 minute",
  hour: "1 hour",
  passive: "Passive",
};

export function activationWords(activation: string | undefined): string {
  if (!activation) return "";
  return ACTIVATION_WORDS[activation] ?? capitalise(activation.replace(/-/g, " "));
}
