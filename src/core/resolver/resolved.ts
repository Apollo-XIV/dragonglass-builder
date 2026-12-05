/** The resolver's output. Every view and exporter reads this and nothing else. */

import type { Account } from "../currency/ledger";
import type { ClassSpellLimits } from "./spell-limits";
import type { LearnStep } from "./spell-reach";
import type {
  Ability,
  ActionDef,
  Activation,
  AttackType,
  ChoiceDef,
  Cost,
  Diagnostic,
  EffectDef,
  Element,
  ExtraSpellPick,
  InventoryEntry,
  Modifier,
  PartProvenance,
  ModifierOp,
  PreparationKind,
  ProficiencyLevel,
  ProgressionKind,
  SpellEntry,
  SpellSwap,
  When,
} from "../types";
import type { ResolvedRecharge } from "../state/recharge";
import type { HpLevel } from "./hit-points";
import type { AttackPart } from "./attacks";
import type { OriginAsi } from "./origin-asi";

export type { HpLevel } from "./hit-points";

/** Where an element came from, innermost last: ["srd:class:paladin", "srd:paladin:spellcasting"]. */
export type Origin = string[];

export interface ResolvedElement {
  id: string;
  kind: string;
  name: string;
  source: string;
  /** Sourcebook abbreviation, for the "PHB 48" badge. */
  abbreviation?: string;
  page?: number | string;
  text?: string;
  fluff?: string;
  tags: string[];
  /** Class level this came from, when it came from a class progression. */
  level?: number;
  /** Class id, when it came from a class or subclass progression. */
  class?: string;
  origin: Origin;
  element: Element;
}

export interface Contribution {
  /** Element id the modifier came from, or a pseudo-source like "base" or "species". */
  source: string;
  sourceName: string;
  op: ModifierOp;
  /** The evaluated value, or the raw value for non-numeric ops. */
  value: number | string | string[] | ProficiencyLevel;
  /** False when another modifier beat it (lost a `base` race, or shares a stackKey). */
  applied: boolean;
  /** Why it didn't apply. */
  suppressedBy?: string;
  stackKey?: string;
  /** True when the contribution comes from an active effect rather than the build. */
  fromEffect?: boolean;
}

export interface Annotation {
  when: When;
  op: ModifierOp;
  value?: number | string | string[] | ProficiencyLevel;
  source: string;
  sourceName: string;
}

export type AdvantageState = "none" | "advantage" | "disadvantage" | "both";

export interface NumericStat {
  path: string;
  value: number;
  /** The value before modifiers, for the breakdown's first row. */
  base: number;
  breakdown: Contribution[];
  annotations: Annotation[];
  advantage: AdvantageState;
  proficiency?: ProficiencyLevel;
}

export interface SetStat {
  path: string;
  values: string[];
  breakdown: Contribution[];
  annotations: Annotation[];
}

export interface AbilityBlock {
  ability: Ability;
  score: NumericStat;
  mod: number;
  save: NumericStat;
  check: NumericStat;
}

export interface SkillBlock {
  key: string;
  name: string;
  ability: Ability;
  stat: NumericStat;
  passive: number;
}

export interface HitDicePool {
  die: string;
  max: number;
  spent: number;
  remaining: number;
  /** The classes whose levels give these dice, in build order. Spending is by die, not by class. */
  classes: string[];
}

export interface ResolvedHp {
  max: NumericStat;
  /** Live state only; equals max in level state. */
  current: number;
  damage: number;
  temp: number;
  tempMax: number;
  hitDice: HitDicePool[];
  /** What each level contributed before CON, in build order. */
  levels: HpLevel[];
}

export interface ResolvedResource {
  /** Globally unique pool key. */
  key: string;
  /** The id as authored. */
  id: string;
  name: string;
  /** Infinity when `unlimited`. */
  max: number;
  /** The max is unlimited (Rages at level 20): shown as ∞, never blocks spending, skipped by rests. */
  unlimited: boolean;
  spent: number;
  remaining: number;
  recharge: ResolvedRecharge[];
  unit?: string;
  /** The die it is spent as, where the content gives one. */
  die?: string;
  /** The content's own pin weight, the first of the three pin layers. */
  pin?: number;
  source: string;
  sourceName: string;
  notes?: string;
  /** The rules text of the element the pool belongs to, which its own `notes` only supplement. */
  rulesText?: string;
  provenance?: PartProvenance;
}

/**
 * One pool an action spends. A chosen amount arrives as `{ min, max }`, where `max` is
 * already the lesser of the content's cap and `remaining`: the sheet needs no more than
 * this to ask for an amount and refuse one that cannot be paid.
 */
export interface ResolvedCostLine {
  key: string;
  amount: number | { min: number; max: number };
  label: string;
  /** On a chosen amount: what the pool has left. Absent for an unlimited pool. */
  remaining?: number;
  /** On a chosen amount: the content's own cap, before the pool's remainder is applied. Absent when it has none. */
  cap?: number;
}

export interface ResolvedAttack {
  type: AttackType;
  /** Absent only for a spell attack with no class or ability behind it. */
  ability?: Ability;
  proficient: boolean;
  attackBonus: number;
  attackParts: AttackPart[];
}

export interface ResolvedAction {
  key: string;
  id: string;
  name: string;
  activation: Activation;
  cost?: Cost;
  /** Pool keys the cost resolved to, so the sheet can spend without re-resolving. */
  resolvedCost?: ResolvedCostLine[];
  applies?: string;
  range?: string;
  target?: string;
  damage?: string;
  /** Dice notation with expressions already substituted: "2d6 + 3". */
  damageResolved?: string;
  damageType?: string;
  heal?: string;
  /** `heal` with expressions substituted; `@spent` stays for the sheet to fill. */
  healResolved?: string;
  /** `duration` with expressions substituted; `@spent` stays for the sheet to fill. */
  durationResolved?: string;
  save?: { ability: Ability; dc: number };
  /** The attack roll, assembled as a weapon's is, when the action makes one. */
  attack?: ResolvedAttack;
  /** `count`, `countNoun` and `targets` at the character's level and the spell's own slot. */
  count?: number;
  countNoun?: string;
  targets?: number;
  /**
   * The action at each slot level it can be cast with, from the spell's own up to 9th, for
   * a spell action that has `scaling.slot`. Each entry is the whole action's scaled fields,
   * resolved: `{ level: 4, damage: "9d6" }`. Absent otherwise. The sheet shows only the levels
   * the character has slots for; the reading shows the step.
   */
  atSlot?: ResolvedScaled[];
  /** The `level` tiers, resolved, for the reading's progression. */
  levelTiers?: ResolvedScaled[];
  text?: string;
  notes?: string;
  /** The rules text of the element the action belongs to, which its own `text` only supplements. */
  rulesText?: string;
  source: string;
  sourceName: string;
  /** False when a cost can't be paid right now (live state only). */
  available: boolean;
  unavailableReason?: string;
  definition: ActionDef;
}

/** An action's scaled fields at one level, substituted. */
export interface ResolvedScaled {
  /** Slot level for `atSlot`, character level for `levelTiers`. */
  level: number;
  damage?: string;
  heal?: string;
  count?: number;
  targets?: number;
}

export interface ResolvedEffect {
  id: string;
  name: string;
  duration?: string;
  concentration?: boolean;
  active: boolean;
  modifiers: Modifier[];
  text?: string;
  notes?: string;
  source: string;
  sourceName: string;
  since?: string;
  definition: EffectDef;
}

export interface ChoiceOption {
  id: string;
  name: string;
  kind: string;
  source: string;
  abbreviation?: string;
  page?: number | string;
  text?: string;
  fluff?: string;
  tags: string[];
  /** False when `requires` isn't met. With enforcement off this is a warning only. */
  allowed: boolean;
  warnings: string[];
  /**
   * Where the character already has everything this option would give, for a language,
   * skill or tool: the species or background it is from. The option stays listed, so the
   * picker can show it and say why it cannot be taken.
   */
  heldBy?: string;
  element: Element;
}

export interface PendingChoice {
  /** The content's choice id. */
  id: string;
  name: string;
  count: number;
  chosen: string[];
  /** Picks that are no longer valid options, kept rather than dropped. */
  invalid: string[];
  options: ChoiceOption[];
  definition: ChoiceDef;
  /** Element that declared the choice. */
  source: string;
  sourceName: string;
  /** The elements `source` was reached through, outermost first, as on `ResolvedElement`. */
  origin: Origin;
  /** Where the answer is written. */
  scope: "build" | "level";
  /** 0-based index into build.levels when scope is "level". */
  levelIndex?: number;
  level?: number;
  class?: string;
  /** True when count is satisfied. */
  complete: boolean;
  /** The choice's own requirement isn't met. */
  blocked: boolean;
  blockedReason?: string;
}

export interface ResolvedSpellcastingClass {
  class: string;
  name: string;
  ability: Ability;
  progression: ProgressionKind;
  type: PreparationKind;
  list: string;
  /** Class level. */
  level: number;
  /** Level counted toward the multiclass slot table. */
  slotLevel: number;
  dc: NumericStat;
  attack: NumericStat;
  /** Spells prepared each day, when the class states a count. */
  prepared?: number;
  /** Spells known, when the class states a count. */
  known?: number;
  /** Spells the book holds, when the class states a count. */
  spellbook?: number;
  cantrips?: number;
  /** Highest spell level that may be learned: the class's own table, not the multiclass one. */
  maxSpellLevel: number;
  /** The class's repertoire size and ceiling at each class level so far (index 0 is level 1). */
  steps: LearnStep[];
  /** What the class may replace, and when. */
  swap?: SpellSwap;
  /** Every pick the class can ever unlock outside its counts; filter by `level`. */
  extraPicks: ExtraSpellPick[];
  /** What has been added to the class's list beyond the spells tagged with `list`. */
  listAdditions: { spells: string[]; lists: string[] };
}

export interface ResolvedInnate {
  /** The element that gives the cast. */
  source: string;
  sourceName: string;
  /** Absent when neither the grant nor the owning class names one. */
  ability?: Ability;
  /** True when the grant names its own ability (a feat, a lineage), rather than borrowing its class's. */
  ownAbility?: boolean;
  /** The casting class the grant belongs to, when it came with one. */
  class?: string;
  dc?: number;
  attack?: number;
  /** Key of the uses pool; absent when the spell is cast at will or from another pool. */
  resource?: string;
  /** What casting spends from another pool, as authored. */
  cost?: Cost;
  /** The slot level the grant casts the spell at, when it fixes one above the spell's own. */
  castAt?: number;
  /** The cost resolved to pool keys, exactly as an action's is. */
  resolvedCost?: ResolvedCostLine[];
  /** False when the cost can't be paid right now (live state only). */
  available?: boolean;
  unavailableReason?: string;
  text?: string;
  notes?: string;
}

export interface ResolvedSpell {
  id: string;
  name: string;
  spellLevel: number;
  school?: string;
  castingTime?: string;
  range?: string;
  components?: string;
  duration?: string;
  concentration?: boolean;
  ritual?: boolean;
  text?: string;
  higherLevels?: string;
  /**
   * What casting it rolls: the spell's own `actions`, resolved as the class it is cast as
   * (or the ability an innate grant chose) would resolve them. Absent for a spell with
   * nothing to roll. Not part of `ResolvedCharacter.actions`.
   */
  actions?: ResolvedAction[];
  prepared: boolean;
  alwaysPrepared: boolean;
  /** Learned outside the class's progression; counts toward no limit. */
  extra: boolean;
  /** Granted as learned (`mode: "learned"`): known or in the book, and not removable. */
  learned: boolean;
  /** A learned spell that takes no room against the class's limits (`counts: false`). */
  free: boolean;
  /** Every way the character casts this without a slot. Empty for an ordinary spell. */
  innate: ResolvedInnate[];
  /** Here only because something grants it innately: not prepared, picked or counted. */
  innateOnly: boolean;
  class?: string;
  /** Other casting classes that also have it, when something else got it onto the sheet first. */
  alsoClasses?: string[];
  source: string;
  abbreviation?: string;
  page?: number | string;
  entry: SpellEntry;
  element: Element;
}

export interface SlotPool {
  level: number;
  max: number;
  spent: number;
  remaining: number;
}

export interface ResolvedSpellcasting {
  classes: ResolvedSpellcastingClass[];
  slots: SlotPool[];
  /** Warlock pact magic, tracked separately from the shared multiclass table. */
  pact?: { level: number; max: number; spent: number; remaining: number };
  spells: ResolvedSpell[];
  /** Spells that no longer fit the build, flagged for review. */
  orphaned: ResolvedSpell[];
  /** What each class may learn and how much of it is used. */
  limits: ClassSpellLimits[];
}

export interface ResolvedItem {
  entry: InventoryEntry;
  /** Index in inventory.items, so the UI can write back. */
  index: number;
  element: Element;
  name: string;
  /** What the name said in brackets when it was a phrase, not a name: "A gift to you when...". */
  aside?: string;
  quantity: number;
  equipped: boolean;
  attuned: boolean;
  weight: number;
  value: number;
  /** False when the referenced id isn't in any loaded source. */
  resolvedRef: boolean;
}

export interface ResolvedClass {
  /** Class element id. */
  id: string;
  name: string;
  level: number;
  hitDie: string;
  subclass?: { id: string; name: string };
  /** The class's own level entries up to the current level, for display. */
  element: Element;
}

export interface LiveStatus {
  conditions: string[];
  exhaustion: number;
  deathSaves: { successes: number; failures: number };
  concentration: { on: string; name?: string; since?: string } | null;
  inspiration: boolean;
  tempMaxHpEffects: { id: string; amount: number; source?: string; duration?: string }[];
}

export interface ResolvedCharacter {
  name: string;
  /** A vault path from details.5e. The engine never reads it; the view does. */
  avatar?: string;
  level: number;
  xp?: number;
  /** True when state.5e was folded in. */
  live: boolean;
  species?: ResolvedElement;
  background?: ResolvedElement;
  classes: ResolvedClass[];
  proficiencyBonus: NumericStat;
  abilities: Record<Ability, AbilityBlock>;
  skills: SkillBlock[];
  /** Every numeric stat by path, including the ones surfaced above. */
  stats: Record<string, NumericStat>;
  /** Set-valued stats: resistances, languages, proficiencies.*, senses by name. */
  sets: Record<string, SetStat>;
  hp: ResolvedHp;
  ac: NumericStat;
  initiative: NumericStat;
  speed: Record<string, NumericStat>;
  senses: Record<string, NumericStat>;
  resources: ResolvedResource[];
  actions: ResolvedAction[];
  effects: ResolvedEffect[];
  spellcasting?: ResolvedSpellcasting;
  inventory: ResolvedItem[];
  /** The on-hand account's coins, by denomination key: the purse on the character's person. */
  currency: Record<string, number>;
  /** Every account, the on-hand one first. See `core/currency/ledger.ts`. */
  accounts: Account[];
  /** Encumbrance-relevant totals. */
  carried: { weight: number; capacity: number };
  /** Everything collected, grouped by kind for data-driven tabs. */
  features: Record<string, ResolvedElement[]>;
  /** Flat list in collection order. */
  elements: ResolvedElement[];
  pendingChoices: PendingChoice[];
  /** The species' and background's ability score increases, and whether each is reassigned. */
  originAsi: OriginAsi[];
  status: LiveStatus;
  diagnostics: Diagnostic[];
}

/**
 * What a sheet shows when a resource or an action is read: the part's own text and notes,
 * which say what the parts don't mechanise, then the rules text of the element it came from.
 * A part rarely carries text of its own, so without the last the reading would be empty.
 */
export function readingText(part: { text?: string; notes?: string; rulesText?: string }): string | undefined {
  const parts = [part.text, part.notes, part.rulesText].filter((t): t is string => !!t && t.trim() !== "");
  return parts.length ? [...new Set(parts)].join("\n\n") : undefined;
}
