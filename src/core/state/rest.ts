/**
 * Taking a rest: what the rest pane lets the player choose, and what it would do.
 *
 * A rest is one event carrying its choices — the hit dice spent on a short rest and the HP
 * they healed, or the dice a long rest gives back — and the fold applies it. The preview is
 * that same event folded onto the current state and compared with it, never a second
 * account of the rules, so the pane's "you will regain" and what Take rest does cannot
 * disagree. Nothing here writes.
 */

import { ordinal } from "../content/facts";
import { rollDie, type Rng } from "../dice";
import type { ResolvedCharacter } from "../resolver/resolved";
import type { RestRecord, StateEvent, StateFile } from "../types";
import { applyEvent, bucketOf, defaultRegain, foldState, nowIso, regainAllowance, type FoldRules, type LiveState } from "./fold";

export type RestKind = "short" | "long";

/** The event a rest is: what Take rest appends and the preview folds. */
export type RestEvent = Extract<StateEvent, { type: "rest.short" | "rest.long" }>;

/** Hit dice by die size: spent on a short rest, regained on a long one. */
export type DiceSelection = Record<string, number>;

export interface RestSelection {
  rest: RestKind;
  hitDice: DiceSelection;
  /** HP entered for a short rest, CON included. Undefined is "no HP change". */
  heal?: number;
}

// ---------------------------------------------------------------------------
// Pips
// ---------------------------------------------------------------------------

/**
 * A tap on the `index`th selectable pip of a row, where `selected` of them are selected now:
 * a selected pip lets go of itself and everything after it, an unselected one takes itself
 * and everything before it. Selection always runs from the divider outwards.
 */
export function tapPip(selected: number, index: number): number {
  return index < selected ? index : index + 1;
}

/**
 * A long rest's tap, held to the allowance: what the row can still take with the other rows'
 * picks counted. A tap that would go past it takes as many as fit.
 */
export function tapRegainPip(selection: DiceSelection, die: string, index: number, allowance: number): number {
  const wanted = tapPip(selection[die] ?? 0, index);
  const others = Object.entries(selection).reduce((n, [d, count]) => (d === die ? n : n + count), 0);
  return Math.max(0, Math.min(wanted, allowance - others));
}

/** The dice a long rest starts with selected: the allowance, largest die first. */
export function initialRegain(character: ResolvedCharacter): DiceSelection {
  const spent = Object.fromEntries(character.hp.hitDice.map((h) => [h.die, h.spent]));
  return defaultRegain(character.hp.hitDice, spent);
}

export function longRestAllowance(character: ResolvedCharacter): number {
  return regainAllowance(character.hp.hitDice);
}

export function countDice(selection: DiceSelection): number {
  return Object.values(selection).reduce((n, count) => n + count, 0);
}

// ---------------------------------------------------------------------------
// Healing
// ---------------------------------------------------------------------------

/** One die size's part of a heal: its dice, and what they came to once rolled. */
export interface HealPart {
  die: string;
  count: number;
  sides: number;
  total?: number;
}

export interface HealRoll {
  parts: HealPart[];
  /** CON modifier times the dice spent. */
  bonus: number;
  /** Never below 0, however low CON is. */
  total: number;
}

/** The selected dice in `order` (the pools' own), each size once. */
export function healParts(selection: DiceSelection, order: readonly string[]): HealPart[] {
  return order
    .filter((die) => (selection[die] ?? 0) > 0)
    .map((die) => ({ die, count: selection[die], sides: Number(die.replace(/^d/i, "")) || 0 }));
}

export function healBonus(selection: DiceSelection, conMod: number): number {
  return countDice(selection) * conMod;
}

/** "1d8+1d6+4": what the heal field shows before anything is entered. */
export function healExpression(selection: DiceSelection, order: readonly string[], conMod: number): string {
  const dice = healParts(selection, order).map((p) => `${p.count}${p.die}`).join("+");
  const bonus = healBonus(selection, conMod);
  return bonus > 0 ? `${dice}+${bonus}` : bonus < 0 ? `${dice}−${-bonus}` : dice;
}

/** Rolls each size's dice into its own subtotal, so each has its own slot to land in. */
export function rollHeal(selection: DiceSelection, order: readonly string[], conMod: number, rng?: Rng): HealRoll {
  const parts = healParts(selection, order).map((p) => {
    let total = 0;
    for (let i = 0; i < p.count; i++) total += rollDie(p.sides, rng);
    return { ...p, total };
  });
  const bonus = healBonus(selection, conMod);
  const total = Math.max(0, parts.reduce((n, p) => n + (p.total ?? 0), bonus));
  return { parts, bonus, total };
}

/** "5 + 3 + 4 = 12", for the log. */
export function describeHealRoll(roll: HealRoll): string {
  const terms = roll.parts.map((p) => `${p.total} (${p.count}${p.die})`);
  const bonus = roll.bonus > 0 ? ` + ${roll.bonus}` : roll.bonus < 0 ? ` − ${-roll.bonus}` : "";
  return `${terms.join(" + ")}${bonus} = ${roll.total}`;
}

// ---------------------------------------------------------------------------
// The preview
// ---------------------------------------------------------------------------

export interface RestLine {
  key: string;
  label: string;
  before?: number;
  after?: number;
  /** In place of the numbers: "No HP change", "Reset". */
  note?: string;
  /** Said for completeness, not something the rest does: "HP already full". */
  muted?: boolean;
}

export interface RestPreview {
  /** The event Take rest appends, as the preview folded it. */
  event: RestEvent;
  lines: RestLine[];
  hp: { before: number; after: number; max: number };
}

/** The event a selection makes. A short rest's heal only counts with dice spent. */
export function restEvent(selection: RestSelection, record?: RestRecord, t = nowIso()): RestEvent {
  const hitDice = Object.fromEntries(Object.entries(selection.hitDice).filter(([, n]) => n > 0));
  if (selection.rest === "long") return { t, type: "rest.long", hitDice, ...(record ? { record } : {}) };
  const spent = countDice(hitDice) > 0;
  return {
    t,
    type: "rest.short",
    ...(spent ? { hitDice } : {}),
    ...(spent && selection.heal !== undefined ? { heal: selection.heal } : {}),
    ...(record ? { record } : {}),
  };
}

/**
 * What a rest would change, as the lines the pane lists: HP, then hit dice (a long rest's),
 * spell slots by level, the features' uses, and last what a long rest clears. Only what
 * actually changes is listed, so the list never promises what the rest won't do.
 */
export function previewRest(
  state: StateFile | undefined,
  rules: FoldRules,
  character: ResolvedCharacter,
  selection: RestSelection,
): RestPreview {
  const before = foldState(state, rules);
  const after = structuredClone(before);
  const event = restEvent(selection);
  applyEvent(after, event, rules);

  const max = effectiveMax(before, rules);
  const hp = { before: hpOf(before, rules), after: hpOf(after, rules), max };
  const lines: RestLine[] = [];

  const diceSpent = countDice(selection.hitDice) > 0;
  if (selection.rest === "short") {
    if (diceSpent && selection.heal === undefined) lines.push({ key: "hp", label: "HP", note: "No HP change" });
    else if (diceSpent && hp.before >= max) lines.push({ key: "hp", label: "HP", note: "Already full", muted: true });
    else if (diceSpent && hp.after === hp.before) lines.push({ key: "hp", label: "HP", note: "No HP change" });
    else if (diceSpent) lines.push({ key: "hp", label: "HP", before: hp.before, after: hp.after });
  } else if (hp.after !== hp.before) {
    lines.push({ key: "hp", label: "HP", before: hp.before, after: hp.after });
  }

  if (selection.rest === "long") {
    for (const pool of rules.hitDice) {
      const was = pool.max - (before.spent.hitDice[pool.die] ?? 0);
      const now = pool.max - (after.spent.hitDice[pool.die] ?? 0);
      if (now !== was) lines.push({ key: `hitDice.${pool.die}`, label: `${pool.die} hit dice`, before: was, after: now });
    }
  }

  const pools = rules.pools.filter((p) => !p.unlimited);
  const slotPools = pools
    .filter((p) => p.key.startsWith("slots."))
    .sort((a, b) => slotOrder(a.key) - slotOrder(b.key));
  const resourcePools = pools
    .filter((p) => !p.key.startsWith("slots."))
    .sort((a, b) => resourceOrder(character, a.key) - resourceOrder(character, b.key));
  for (const pool of [...slotPools, ...resourcePools]) {
    const { bucket, key } = bucketOf(pool.key);
    const was = pool.max - (before.spent[bucket][key] ?? 0);
    const now = pool.max - (after.spent[bucket][key] ?? 0);
    if (now !== was) lines.push({ key: pool.key, label: poolLabel(character, bucket, key), before: was, after: now });
  }

  if (after.exhaustion !== before.exhaustion)
    lines.push({ key: "exhaustion", label: "Exhaustion", before: before.exhaustion, after: after.exhaustion });
  const saves = before.deathSaves.successes + before.deathSaves.failures;
  if (saves && !(after.deathSaves.successes + after.deathSaves.failures))
    lines.push({ key: "deathSaves", label: "Death saves", note: "Reset" });
  if (after.tempHp !== before.tempHp) lines.push({ key: "tempHp", label: "Temp HP", before: before.tempHp, after: after.tempHp });

  return { event, lines, hp };
}

/** The event Take rest appends: the preview's own, stamped now and carrying its record for the log. */
export function commitRest(preview: RestPreview, heal?: { amount: number; roll?: string }): RestEvent {
  const record: RestRecord = {
    hp: { before: preview.hp.before, after: preview.hp.after },
    ...(heal ? { heal } : {}),
    regained: preview.lines.map(({ label, before, after, note }) => ({
      label,
      ...(before !== undefined ? { before } : {}),
      ...(after !== undefined ? { after } : {}),
      ...(note ? { note } : {}),
    })),
  };
  return { ...preview.event, t: nowIso(), record };
}

function effectiveMax(live: LiveState, rules: FoldRules): number {
  return Math.max(0, rules.maxHp + live.tempMaxHp.reduce((n, e) => n + (e.amount ?? 0), 0));
}

function hpOf(live: LiveState, rules: FoldRules): number {
  return Math.max(0, effectiveMax(live, rules) - live.damage);
}

/** Slots by level, pact slots after them. */
function slotOrder(key: string): number {
  const level = Number(key.slice("slots.".length));
  return Number.isFinite(level) ? level : 100;
}

function resourceOrder(character: ResolvedCharacter, key: string): number {
  const at = character.resources.findIndex((r) => `resources.${r.key}` === key);
  return at < 0 ? Infinity : at;
}

function poolLabel(character: ResolvedCharacter, bucket: string, key: string): string {
  if (bucket === "slots") return key === "pact" ? "Pact slots" : `${ordinal(Number(key))}-level slots`;
  return character.resources.find((r) => r.key === key)?.name ?? key;
}
