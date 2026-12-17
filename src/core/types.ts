/**
 * The content model. Every piece of rules content is an `Element`: an id, a kind,
 * a source, rules text, and optional parts. See the design spec, "Rules content format".
 *
 * Nothing in src/core imports from "obsidian" — it all runs in unit tests and the CLI.
 */

import type { SourceFilter } from "./content/source-filter";
import type { TableProfile } from "./profile/types";

export const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"] as const;
export type Ability = (typeof ABILITIES)[number];

/** An expression: a number, or a string in the expression language ("@prof + 2"). */
export type Expr = number | string;

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

/**
 * What a granted spell is to the character. See docs/schema.md, "Granted and innate spells".
 * - `always-prepared`: prepared, free, never in the spells file. The default.
 * - `learned`: added to the spells known or the spellbook; whether it fills a slot in the
 *   class's limits is the grant's `counts`.
 */
export const SPELL_GRANT_MODES = ["always-prepared", "learned"] as const;
export type SpellGrantMode = (typeof SPELL_GRANT_MODES)[number];

/** A grant is an element id, or an id with authored commentary attached. */
export type Grant =
  | string
  | {
      id: string;
      text?: string;
      notes?: string;
      /** For a spell: how the character has it. Defaults to `always-prepared`. */
      mode?: SpellGrantMode;
      /** For `mode: "learned"`: whether it counts against the class's limits. Defaults to true. */
      counts?: boolean;
    };

export interface Filter {
  /** One kind or several. An element matches if its kind is in the list. */
  kind?: string | string[];
  /** Element must carry at least one of these tags. */
  tags?: string[];
  /** Element must carry all of these tags. */
  allTags?: string[];
  /**
   * Explicit ids, ANDed with the rest like every other criterion: they narrow
   * the candidates the other criteria then filter, they do not union in
   * alongside them. `{ kind: "feat", ids: ["srd:feature:asi"] }` matches
   * nothing, because that element is not a feat.
   */
  ids?: string[];
  /** Ids to exclude from whatever the rest of the filter matched. */
  exclude?: string[];
  /**
   * Alternatives: an element matches if it matches any one of these filters. A filter
   * with `anyOf` carries nothing else. "A gaming set or thieves' tools" is
   * `{ anyOf: [{ kind: "tool", tags: ["gaming-set"] }, { ids: ["srd:tool:thieves-tools"] }] }`,
   * open to a homebrew gaming set where a list of ids would not be.
   */
  anyOf?: Filter[];
}

export interface ChoiceDef {
  id: string;
  name?: string;
  count: number;
  from: Filter;
  /** Gate on the choice as a whole. */
  requires?: Requirement;
  /** May the same option be picked twice? Defaults to false. */
  repeatable?: boolean;
  /**
   * The most times any one option may be taken. Only meaningful alongside
   * `repeatable`, and defaults to `count` — that is, no cap beyond the budget.
   *
   * This is what makes "either +2 to one or +1 to two" a budget of points
   * rather than a list of outcomes: three points among three abilities with
   * `maxPer: 2` is exactly the 2024 background rule.
   */
  maxPer?: number;
  /**
   * For a choice of spells: how the picks are held. `"learned"` adds each to the spells
   * known or the spellbook, as a learned grant does; the default is the granted behaviour
   * (always prepared, free). Applies to the picks themselves, not to what they grant.
   */
  mode?: SpellGrantMode;
  /** With `mode: "learned"`: whether a pick fills a slot in the class's limits. Default true. */
  counts?: boolean;
  /**
   * Where a pick goes. `"inventory"`: each picked item is added to `inventory.5e`,
   * tagged with this choice as its `origin`, instead of only being referenced.
   */
  to?: "inventory";
  text?: string;
  notes?: string;
  provenance?: PartProvenance;
}

/**
 * One line of starting equipment: a fixed item, some currency, or a gold alternative.
 * Exactly one of `item`, `currency` and `gold` is set.
 */
export interface EquipmentEntry {
  /**
   * What a patch calls this line: the `item` id, `item#name` with a `name`, else `currency` or
   * `gold`, suffixed `.2`, `.3` on a repeat. Derived by `content/part-keys.ts`, never from
   * `quantity` or the amounts. Content must carry it (the validator says so); it is optional here
   * because content that lacks it still loads, and the engine never reads it.
   */
  key?: string;
  /** An item element id. */
  item?: string;
  quantity?: number;
  /**
   * What the source calls this one ("prayer book" for a Book). The entry is an instance of
   * `item` under this name, so it keeps the item's stats and tags. Only with `item`.
   */
  name?: string;
  /** Currency the option adds, by denomination. */
  currency?: { cp?: number; sp?: number; ep?: number; gp?: number; pp?: number };
  /**
   * Starting gold rolled or typed by the player: X is the dice's result and the
   * amount is `X × multiplier` gp. With no `dice`, the amount is `multiplier` as given.
   */
  gold?: { dice?: string; multiplier?: number };
}

/** An item packed inside another when starting equipment hands the holder out. */
export interface PackedItem {
  /** An item element id. */
  item: string;
  quantity?: number;
}

export const MODIFIER_OPS = [
  "add",
  "multiply",
  "set",
  "min",
  "max",
  "advantage",
  "disadvantage",
  "include",
  "proficiency",
  "base",
] as const;
export type ModifierOp = (typeof MODIFIER_OPS)[number];

export const PROFICIENCY_LEVELS = ["none", "half", "proficient", "expertise"] as const;
export type ProficiencyLevel = (typeof PROFICIENCY_LEVELS)[number];

/** A modifier that only applies in some circumstance. Never folded into a value. */
export interface When {
  /** What the tooltip shows: "against poison", "while impersonating someone". */
  text: string;
  /**
   * Optional id shared by modifiers that apply together, so the sheet can later
   * offer one toggle that folds them all in. The builder only preserves it.
   */
  context?: string;
}

/**
 * Where a part came from and whether anyone has checked it. Optional on every part; a
 * source that does not track this leaves it off. It describes the part and never changes
 * what it does: a part still applies when its review is not "reviewed".
 */
export interface PartProvenance {
  /**
   * "hand": written by a person from the book. "approved-match": a loose table match a
   * person approved. "prose": read from the feature's text by an extractor.
   * "pack:<tag>": derived from the Foundry dnd5e system's data at that release.
   * Other values are kept and shown as written.
   */
  source: string;
  /** "reviewed", "unreviewed" (checked by no one), or "auto" (derived by a tool, read by no one). */
  review: string;
}

export interface Modifier {
  /**
   * What a patch calls this modifier: `${target}.${op}`, suffixed `.2`, `.3` on a repeat within
   * its array. Derived by `content/part-keys.ts`, never from `value` or `text`. Content must carry
   * it (the validator says so); it is optional here because content that lacks it still loads,
   * modifiers made at runtime (armour's AC) are never patched, and the engine never reads it.
   */
  key?: string;
  /** A stat path: "saves.str", "ac", "skills.stealth", "resistances". */
  target: string;
  op: ModifierOp;
  /** Number or expression for arithmetic ops; string[] for `include`; a
   *  ProficiencyLevel for `proficiency`. Unused by advantage/disadvantage. */
  value?: Expr | string[] | ProficiencyLevel;
  when?: When;
  /** Modifiers sharing a stackKey don't stack; the largest applies. */
  stackKey?: string;
  text?: string;
  notes?: string;
  provenance?: PartProvenance;
}

export const RECHARGES = [
  "short-rest",
  "long-rest",
  "dawn",
  "dusk",
  "turn",
  "round",
  "never",
  "manual",
] as const;
export type Recharge = (typeof RECHARGES)[number];

/**
 * What a resource can recharge on. Rests are applied by the sheet's rest buttons: a long
 * rest also matches `dawn`, `dusk` and `midnight`. `special` is a trigger no rest applies
 * ("when you take a short rest in the Feywild"), described by the rule's `text` and
 * restored by hand.
 */
export const RECHARGE_TRIGGERS = ["short-rest", "long-rest", "dawn", "dusk", "midnight", "turn", "round", "special"] as const;
export type RechargeOn = (typeof RECHARGE_TRIGGERS)[number];

/**
 * One way a resource gets uses back. A resource carries a list of them, so "one use
 * on a short rest, all on a long rest" is two rules. When several match a rest, the
 * largest amount wins: they are alternatives, not a sum.
 */
export interface RechargeRule {
  on: RechargeOn;
  /** "all" restores the whole pool; an expression restores that many uses. */
  amount: "all" | Expr;
  /** The rule in the book's words, shown with the pool. Expected on `special`, which has no other description. */
  text?: string;
}

export interface ResourceDef {
  /** Local ("rages") or namespaced ("srd:paladin:lay-on-hands"). */
  id: string;
  name: string;
  max: Expr;
  /** Empty means the resource never comes back by itself. */
  recharge: RechargeRule[];
  /** Unit label for pools counted in points, e.g. "hit points" for Lay on Hands. */
  unit?: string;
  /** The die this resource is spent as, where it has one: Bardic Inspiration's d6. */
  die?: string;
  /** How much this resource wants a pinned slot on the sheet. Higher wins. */
  pin?: number;
  text?: string;
  notes?: string;
  provenance?: PartProvenance;
}

/**
 * "Whatever the player picked in this choice." `choice` is the id of a `ChoiceDef` on
 * the same element, or in the same level entry, as the part holding the reference. An
 * unanswered choice leaves the part inert, and answering it revives it.
 */
export interface ChoiceRef {
  choice: string;
}

/**
 * Spells added to a class's list as *options*: the class can learn or prepare them as
 * though they were on it, and nothing is granted. Domain-style "expanded" lists and
 * Magical Secrets are this.
 */
export interface SpellListAddition {
  /**
   * The class whose list grows. Defaults to the class that owns the part. `"any"` grows
   * the list of every class the character casts with (a dragonmark's spells), and nothing
   * for a character who casts with none.
   */
  class?: string;
  /** Spell element ids added one by one. */
  spells?: string[];
  /** Class element ids whose entire spell list is added. */
  fromClasses?: string[];
  provenance?: PartProvenance;
}

/** An innate spell once its choices are read: what the resolver and the export see. */
export type InnateSpell = Omit<InnateSpellDef, "spell" | "ability"> & { spell: string; ability?: Ability };

/**
 * A spell the character casts without preparing it or spending a slot: a species'
 * Misty Step, an invocation's Armor of Shadows. With `uses` it has a pool of its own,
 * recharged by the same rules as any resource; without, it is cast at will.
 */
export interface InnateSpellDef {
  /** The spell element's id, or the choice (declared beside this part) whose answer is it. */
  spell: string | ChoiceRef;
  /**
   * Casting ability for its save DC and attack: fixed, or the choice (declared beside
   * this part) whose answer is an element carrying an `ability`. Defaults to the
   * owning class's.
   */
  ability?: Ability | ChoiceRef;
  /** Casts before it recharges. Omitted means at will. */
  uses?: Expr;
  /** How the uses come back; empty or omitted means they do not. */
  recharge?: RechargeRule[];
  /**
   * Cast by spending another pool ("spend 2 ki points to cast Burning Hands"): the same
   * shape and resolution as an action's `cost`. Exclusive with `uses`, which gives the
   * spell a pool of its own; with `cost` no `innate-<spell>` resource is made.
   */
  cost?: Cost;
  /**
   * The slot level the spell is cast at, where the grant fixes one: Hellish Rebuke "as a
   * 2nd-level spell". Omitted means the spell's own level. Scales the spell's actions as a
   * slot of that level would.
   */
  castAt?: number;
  text?: string;
  notes?: string;
  provenance?: PartProvenance;
}

/**
 * What one pool costs: a fixed amount, or an amount the player chooses when using the
 * action. `min` is the least that can be spent; `max` is a cap, and the most that can
 * be spent is the lesser of it and what the pool has left (no `max` means the pool's
 * remainder). Both are expressions, read at the character's level. The amount chosen
 * is `@spent` in the action's `damage`, `heal` and `duration`.
 */
export type CostAmount = number | { min: Expr; max?: Expr };

/** A cost is a pool key mapped to an amount. */
export type Cost = Record<string, CostAmount>;

export const ACTIVATIONS = [
  "action",
  "bonus-action",
  "reaction",
  "free",
  "special",
  "minute",
  "hour",
  "passive",
] as const;
export type Activation = string;

export interface ActionDef {
  id: string;
  name?: string;
  activation: Activation;
  /** e.g. { "rages": 1 } or { "slots.1": 1 }. Keys resolve locally then globally. */
  cost?: Cost;
  /** Effect id this action turns on. */
  applies?: string;
  range?: string;
  target?: string;
  /** Dice notation, may contain expressions: "2d6 + @abilities.str.mod". */
  damage?: string;
  damageType?: string;
  /** Hit points restored, in the same notation as `damage`: "@spent" for Lay on Hands. */
  heal?: string;
  /** Free text, such as "@spent minutes". `@spent` is the amount a chosen-amount cost was paid. */
  duration?: string;
  /** "dex" plus the spell save DC, or an explicit expression. */
  save?: { ability: Ability; dc?: Expr };
  /** The attack roll this action makes, where it makes one. See `ActionAttack`. */
  attack?: ActionAttack;
  recharge?: Recharge;
  /**
   * How many times the action's roll is applied by one use: Magic Missile's three darts,
   * Scorching Ray's three rays, Eldritch Blast's beams. Omitted means once. Each is the
   * same roll made again — a separate attack, a separate damage roll — not more creatures
   * caught in one roll's area.
   */
  count?: number;
  /** What one of `count` is called, singular: "dart", "ray", "beam", "meteor". */
  countNoun?: string;
  /**
   * How many creatures one use can affect, where the rules give a number: Hold Person's
   * one humanoid, Bane's three creatures. Display only. `target` stays the free-text
   * description ("a creature you can see within range").
   */
  targets?: number;
  /** How the fields above, and `damage` and `heal`, grow. See `ActionScaling`. */
  scaling?: ActionScaling;
  text?: string;
  notes?: string;
  provenance?: PartProvenance;
}

/** The fields a step of scaling may change. */
export interface ScaledFields {
  damage?: string;
  heal?: string;
  count?: number;
  targets?: number;
}

export const SCALED_FIELDS = ["damage", "heal", "count", "targets"] as const;

export interface ActionScaling {
  /**
   * Cast with a higher slot: these are **added** once for every `every` slot levels above
   * the spell's own level (default 1). Fireball: `{ damage: "1d6" }`. Spiritual Weapon:
   * `{ damage: "1d8", every: 2 }`. Magic Missile: `{ count: 1 }`. Read only on a spell's action.
   */
  slot?: ScaledFields & { every?: number };
  /**
   * By character level: each key is a character level, and from it on its fields
   * **replace** the action's own. Fire Bolt: `{ "5": { damage: "2d10" }, "11": ... }`.
   * Below the lowest key the action's own fields apply.
   */
  level?: Record<string, ScaledFields>;
}

/** Which bonus an action's attack roll uses. */
export const ATTACK_TYPES = ["melee-weapon", "ranged-weapon", "melee-spell", "ranged-spell"] as const;
export type AttackType = (typeof ATTACK_TYPES)[number];

/**
 * What the attack roll is, where an action makes one: a thrown flask, a wand's ray, a
 * feature's own spell attack. Weapons in hand are not this; the resolver assembles those
 * from the inventory. The damage on the action is the damage on a hit.
 */
export interface ActionAttack {
  type: AttackType;
  /**
   * The ability the attack and damage use. Defaults: `str` for melee-weapon, `dex` for
   * ranged-weapon, the owning class's casting ability for the spell types (the same rule
   * `save.dc` follows), with `attacks.*` modifiers applied as for a weapon.
   */
  ability?: Ability;
  /** Proficient by default: a feature's own attack always is. `false` for an improvised weapon. */
  proficient?: boolean;
  /** A flat bonus on top, an expression: a +1 weapon's "+1". */
  bonus?: Expr;
}

export interface EffectDef {
  id: string;
  name: string;
  /** Free text: "1 minute", "until you finish a long rest". */
  duration?: string;
  concentration?: boolean;
  modifiers?: Modifier[];
  text?: string;
  notes?: string;
  provenance?: PartProvenance;
}

// ---------------------------------------------------------------------------
// Requirements
// ---------------------------------------------------------------------------

export type Predicate =
  | { type: "class-level"; class: string; min: number }
  | { type: "level"; min: number }
  | { type: "ability"; ability: Ability; min: number }
  | { type: "has"; id: string }
  /**
   * The character has at least one element carrying `tag`, optionally of `kind`:
   * "a Dragonmark feat". The element being judged as an option never counts, so a feat
   * may say `not: [{ type: "has-tag", tag: "dragonmark-feat" }]` and still carry the tag.
   * `text` is how the predicate reads ("a Dragonmark feat"); without it the tag is named.
   */
  | { type: "has-tag"; tag: string; kind?: string; text?: string }
  | { type: "proficiency"; proficiency: string; of?: string }
  | { type: "spellcaster" }
  | Requirement;

export interface Requirement {
  all?: Predicate[];
  any?: Predicate[];
  not?: Predicate[];
  /** Shown instead of a generated description when present. */
  text?: string;
}

// ---------------------------------------------------------------------------
// Elements
// ---------------------------------------------------------------------------

export interface Element {
  id: string;
  /** Open string; must resolve to a kind definition. */
  kind: string;
  name: string;
  /** Must reference a loaded sourcebook element. */
  source: string;
  text?: string;
  /**
   * Setting and flavour, as markdown: what the thing is in the world, not what it
   * does. Optional enhancement — a source may leave it out entirely (a published
   * build can strip it), so nothing may depend on it being there. Never rules text.
   */
  fluff?: string;
  tags?: string[];
  requires?: Requirement;
  page?: number | string;

  /**
   * Parts keyed by level, for anything that gains things as it goes. Classes and
   * subclasses read it against their own class level; anything else must set
   * `levelsBy: "character"` to be read at all.
   */
  levels?: Record<string, LevelEntry>;
  /** What `levels` counts. Defaults to `class`. */
  levelsBy?: LevelBasis;

  grants?: Grant[];
  choices?: ChoiceDef[];
  modifiers?: Modifier[];
  resources?: ResourceDef[];
  actions?: ActionDef[];
  effects?: EffectDef[];
  innateSpells?: InnateSpellDef[];
  spellListAdditions?: SpellListAddition[];
  /** Starting equipment this element adds when it is chosen. See docs/schema.md. */
  equipment?: EquipmentEntry[];
  /**
   * On an item: what it holds when starting equipment hands it out (a pack's contents). Each is
   * put inside the item, one level deep. Ignored when the player adds the item themselves.
   */
  contents?: PackedItem[];

  /** Kind-specific fields and `x-` extensions. */
  [key: string]: unknown;
}

/** A weapon mastery pick. See docs/schema.md, "Weapon mastery". */
export interface WeaponMasteryElement extends Element {
  kind: "weapon-mastery";
  /** The `mastery-property` element this weapon's mastery is. */
  mastery: string;
  /** The item element the pick stands for. Reference only: never added to the inventory. */
  weapon?: string;
}

/** A mastery property definition: text only. */
export interface MasteryPropertyElement extends Element {
  kind: "mastery-property";
  /** Short key used in `mastery:<key>` tags, e.g. "sap". */
  key: string;
}

export interface SourcebookElement extends Element {
  kind: "sourcebook";
  abbreviation: string;
  /** Which edition of the rules this book belongs to: "2014", "2024". Picker filters group by it. */
  ruleset?: string;
  version?: string;
  license?: string;
  attribution?: string;
  url?: string;
  /** One line for someone who has never heard of the book. */
  description?: string;
  /** What sort of book it is. Setting and playtest books are flagged as "ask your DM". */
  category?: SourcebookCategory;
}

export const SOURCEBOOK_CATEGORIES = ["core", "supplement", "setting", "adventure", "playtest", "homebrew"] as const;
export type SourcebookCategory = (typeof SOURCEBOOK_CATEGORIES)[number];

/** The content browser's categories, after 5e.tools; their labels and order are `BROWSE_CATEGORIES`. */
export const BROWSE_CATEGORY_KEYS = ["species", "classes", "feats", "options", "backgrounds", "items", "spells"] as const;
export type BrowseCategory = (typeof BROWSE_CATEGORY_KEYS)[number];

export interface KindElement extends Element {
  kind: "kind";
  /** The kind key this element defines, e.g. "species-trait". */
  key: string;
  label: string;
  plural?: string;
  /** Sheet/builder tab this kind lives on. null means it isn't tabbed. */
  tab?: string | null;
  display?: "list" | "card" | "table";
  /** Legacy kind strings translated to `key` on load, e.g. "race" -> "species". */
  aliases?: string[];
  /** Appears in the content browser. */
  browsable?: boolean;
  /** The browser's category tile it is listed under, browsable or not. None: only "All kinds", and only if browsable. */
  category?: BrowseCategory;
  order?: number;
  /** What the editor suggests for an element of this kind. Advisory: validation never reads it. */
  template?: KindTemplate;
}

/**
 * The fields, parts and child kinds the editor suggests for an element of a kind
 * (`src/core/content/kind-template.ts`). Nothing in it is required.
 */
export interface KindTemplate {
  /** Scalar fields on the element itself, in the order the field editor lists them. */
  fields?: SuggestedField[];
  /** Part names the Mechanics bar offers first, in order. Absent: every part, in schema order. */
  parts?: PartName[];
  /** Kinds the page offers to add beneath an element of this kind. */
  children?: ChildSlot[];
}

export type SuggestedFieldType = "string" | "number" | "boolean" | "ref" | "tags";

export interface SuggestedField {
  /** Property name on the element, e.g. "school". */
  key: string;
  /** Default: the key, sentence-cased. */
  label?: string;
  type: SuggestedFieldType;
  /** string only: suggested values. Shown as a picker that still accepts free text. */
  options?: string[];
  /** number only. */
  min?: number;
  max?: number;
  /** ref only: the kind the id must point at. */
  refKind?: string;
  /** One line shown under the field. */
  hint?: string;
}

export interface ChildSlot {
  kind: string;
  /** Levels offered as quick "+ Lv N" buttons. Any level 1 to 20 stays reachable. */
  suggestedLevels?: number[];
}

export type PartName = "grants" | "choices" | "modifiers" | "resources" | "actions" | "effects" | "innateSpells" | "equipment";

/**
 * Whether an element's `levels` map is keyed by the level of the class that
 * governs it, or by the character's total level.
 *
 * Defaults to `class`, which is every 2014 element: a subclass catches up to
 * the class that offered it. A 2024 species stages its traits against total
 * character level instead, and says so.
 */
export type LevelBasis = "class" | "character";

/** A level entry in a class or subclass progression. */
export interface LevelEntry {
  grants?: Grant[];
  choices?: ChoiceDef[];
  modifiers?: Modifier[];
  resources?: ResourceDef[];
  actions?: ActionDef[];
  effects?: EffectDef[];
  innateSpells?: InnateSpellDef[];
  spellListAdditions?: SpellListAddition[];
  text?: string;
}

export type ProgressionKind = "full" | "half" | "third" | "pact" | "none";
export type PreparationKind = "prepared" | "known" | "spellbook";

/** A spell pick granted by a class level that the known/prepared counts do not cover. */
export interface ExtraSpellPick {
  /** Class level that grants it. */
  level: number;
  /** How many spells. */
  choose: number;
  /** Spell levels allowed. Absent means any the character can cast. */
  spellLevels?: number[];
  /** Whether the spell may come from any class's list, not only this one's. */
  anyClass?: boolean;
}

/**
 * What a class may replace, and when. A known caster swaps a spell on a level-up; a
 * prepared caster changes its whole list on a long rest, which is no limit on what it
 * can come to hold.
 */
export interface SpellSwap {
  on: "level-up" | "long-rest";
  /** Leveled spells that may be replaced at each class level after the first. Absent is 0. */
  spells?: number;
  /** The same for cantrips. Guidance only: cantrips have no level to reach. */
  cantrips?: number;
}

export interface Spellcasting {
  ability: Ability;
  progression: ProgressionKind;
  type: PreparationKind;
  /** Tag identifying this class's spell list, e.g. "paladin-spell". */
  list: string;
  /** First class level with spell slots. Defaults to 1. */
  startsAt?: number;
  /** Expression for how many cantrips are known at the current level. */
  cantrips?: Expr;
  /** Spells known, for `type: "known"`. Counts non-cantrip spells chosen. */
  known?: Expr;
  /** Spells prepared each day, for `type: "prepared"` and `"spellbook"`. */
  prepared?: Expr;
  /** How many spells the book holds, for `type: "spellbook"`. Advisory: scrolls add more. */
  spellbook?: Expr;
  /** Highest spell level that may be learned. Defaults to the highest slot level held. */
  maxSpellLevel?: Expr;
  /** Picks that sit outside the progression above: Mystic Arcanum, Magical Secrets. */
  extra?: ExtraSpellPick[];
  /** What may be replaced, and when. Absent means nothing is. */
  swap?: SpellSwap;
  /** Ritual casting, focus, etc. — carried through for display. */
  notes?: string;
}

/**
 * A table cell the book prints as "Unlimited" (Rages at level 20). It reads as Infinity,
 * so a resource whose max is one has no cap. Matched case-insensitively; "∞" also works.
 */
export const UNLIMITED = "unlimited";

export function isUnlimitedCell(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const v = raw.trim().toLowerCase();
  return v === UNLIMITED || v === "∞";
}

/** Class tables: named columns read by @table(class, column), indexed by level. */
export type ClassTables = Record<string, (number | string | null)[] | Record<string, number | string | null>>;

export interface ClassElement extends Element {
  kind: "class";
  hitDie: string;
  /** Short reference used by @level(x) and @table(x, col). Defaults to the id's last segment. */
  key?: string;
  primaryAbility?: Ability[];
  spellcasting?: Spellcasting;
  levels?: Record<string, LevelEntry>;
  tables?: ClassTables;
  /** Requirement to take this class as a second or later class. */
  multiclassRequires?: Requirement;
}

export interface SubclassElement extends Element {
  kind: "subclass";
  /** Class id this subclass belongs to. */
  class?: string;
  spellcasting?: Spellcasting;
  levels?: Record<string, LevelEntry>;
  tables?: ClassTables;
}

export interface SpellElement extends Element {
  kind: "spell";
  spellLevel: number;
  school?: string;
  castingTime?: string;
  range?: string;
  components?: string;
  duration?: string;
  concentration?: boolean;
  ritual?: boolean;
  higherLevels?: string;
}

export interface ItemElement extends Element {
  kind: "item";
  /**
   * An inline item only: the id of the item this one is an instance of. The resolver
   * reads that element and lays this item's own fields over it; a field present here
   * replaces the base's. See docs/schema.md.
   */
  base?: string;
  itemType?: string;
  /** Weight in pounds. */
  weight?: number;
  /** Cost in copper pieces, so currencies compare. */
  value?: number;
  rarity?: string;
  attunement?: boolean;
  armor?: { base: Expr; dexMax?: number | null; category?: string; stealthDisadvantage?: boolean };
  weapon?: { damage: string; damageType?: string; properties?: string[]; category?: string; range?: string };
  /** Modifiers only apply while equipped. Defaults true for armour and weapons. */
  requiresEquipped?: boolean;
  charges?: ResourceDef;
}

// ---------------------------------------------------------------------------
// Character files
// ---------------------------------------------------------------------------

export type FileKind =
  | "sheet"
  | "build"
  | "state"
  | "details"
  | "spells"
  | "inventory"
  | "sources"
  | "layout"
  | "gallery";

export interface CharacterFile {
  kind: FileKind;
  schemaVersion: number;
}

/**
 * The narrow layout's preferences. They are declared here rather than with the
 * plugin's settings because `layout.5e` can carry them per character, and both
 * layers have to agree on the shape. Styling and layout resolve in the order
 * the design spec gives: `layout.5e`, then plugin settings, then defaults.
 */
export interface NarrowPrefs {
  /** Auto follows the view's own width; the others force one layout. */
  layout: "auto" | "narrow" | "desktop";
  /** Also require width >= height for the desktop layout. */
  desktopNeedsLandscape: boolean;
  railSide: "left" | "right";
  railHeight: "middle" | "low";
  railTap: "glide" | "jump";
  scrollTicks: boolean;
  /** How long to hold before details open. */
  holdMs: number;
  haptics: boolean;
  infoButtons: boolean;
  holdHint: boolean;
  /** Rail section order, by section id. */
  sheetSections: string[];
  builderSections: string[];
}

/**
 * Per-character styling and layout. Everything is optional: whatever a
 * character does not state follows the plugin's settings, and whatever the
 * plugin does not state follows the theme.
 */
export interface LayoutFile extends CharacterFile {
  kind: "layout";
  /** CSS colour; overrides the plugin's accent for this character. */
  accent?: string;
  /** Vault path or URL, for a character with its own backdrop. */
  background?: string;
  /** Gallery image ids to show on the sheet. */
  images?: string[];
  /** Per-character narrow-layout overrides. */
  narrow?: Partial<NarrowPrefs>;
  /**
   * Resources pinned to the sheet's stat cluster, most wanted first. Pool keys,
   * bare resource ids, or a slot target ("slots.3", "pact"). The most specific
   * of the three pin layers.
   */
  pins?: string[];
}

export type AbilityMethod = "point-buy" | "standard-array" | "rolled" | "manual";

/**
 * A row of six rolled values, any of which can be assigned to any ability. A slot is
 * empty or holds a value; two equal values are two chips, told apart by their slot.
 */
export interface AbilityPool {
  id: string;
  /** How the values are rolled, a roll method id ("4d6-drop-lowest"). */
  method: string;
  values: (number | null)[];
}

export interface BuildAbilities {
  method: AbilityMethod;
  /**
   * The starting scores, before any bonus. The resolver reads only these. In a pool method
   * an ability with no value assigned is absent, and the resolver treats it as 10.
   */
  base: Partial<Record<Ability, number>>;
  /** Rolled pools. Kept when the method changes, so switching away and back loses no rolls. */
  pools?: AbilityPool[];
  /**
   * Which chip each ability's base came from, as `pool:slot` ("p1:3", or "standard:0" for
   * the standard array, which is never stored as a pool). Kept through a non-pool method, so
   * switching back to rolled finds each score's chip again.
   */
  assigned?: Partial<Record<Ability, string>>;
}

export type HpChoice = "max" | "average" | number;

export interface BuildLevel {
  class: string;
  /** Subclass is recorded as a choice, not here, so the choice id stays authoritative. */
  hp: HpChoice;
  choices?: Record<string, string[]>;
}

/**
 * A level in the planned queue: picks made for a class level the character hasn't
 * reached. The array is ordered, and that order is the plan.
 */
export interface PlannedLevel {
  class: string;
  classLevel: number;
  choices: Record<string, string[]>;
  /** Hit points, carried so that dragging a level below the divider and back loses nothing. */
  hp?: HpChoice;
  /**
   * A place in the queue held on purpose, even with no picks in it. Without it an
   * empty entry is indistinguishable from one that was never made, and clearing
   * its last pick would drop the level back to the end of the queue.
   */
  queued?: boolean;
}

export interface BuildFile extends CharacterFile {
  kind: "build";
  name?: string;
  xp?: number;
  level: number;
  species?: string;
  background?: string;
  abilities: BuildAbilities;
  levels: BuildLevel[];
  /** Choices not tied to a class level: species, background, feats. */
  choices?: Record<string, string[]>;
  /**
   * The origins (a species or background id) whose ability score increases the player
   * has reassigned under the optional rule. Their points are then the answer to a
   * choice of their own, `<origin>:reassigned-abilities`, in `choices`. See
   * `core/resolver/origin-asi.ts`.
   */
  reassignedAbilities?: string[];
  /**
   * Picks for class levels not yet taken, applied on level-up (spec 7.6). Keyed
   * by class and class level, never by character level, so taking a level of one
   * class leaves the other classes' plans where they were. An ordered plan across
   * classes, if it ever arrives, is an extra list rather than a change here.
   */
  planned?: PlannedLevel[];
  /**
   * What starting equipment has put in the inventory so far, so a change adds and removes
   * only the difference and never re-adds something the player took out. See
   * `core/starting-equipment.ts`.
   */
  starting?: StartingState;
  /** Free-form notes the builder never touches. */
  notes?: string;
}

export interface StartingState {
  /** The sources (class, background) whose equipment the player has chosen to add; nothing is added until then. */
  claimed?: string[];
  /** What each group has added to the inventory, by `element|choice`. */
  items: Record<string, { id: string; quantity?: number; in?: string; name?: string }[]>;
  /** The X typed or rolled for an option's starting gold, by option element id. */
  gold: Record<string, { x: number }>;
  /** What each element has added to the purse, by element id. */
  currency: Record<string, { cp?: number; sp?: number; ep?: number; gp?: number; pp?: number }>;
}

export interface TempMaxHpEffect {
  id: string;
  amount: number;
  source?: string;
  /** Free text; expiry is manual in the MVP. */
  duration?: string;
}

export interface ActiveEffect {
  /** Effect definition id. */
  effect: string;
  /** When it started, for display. */
  since?: string;
  /** Element that applied it, when several could. */
  source?: string;
}

export interface Checkpoint {
  damage: number;
  tempHp: number;
  tempMaxHp: TempMaxHpEffect[];
  spent: {
    slots?: Record<string, number>;
    hitDice?: Record<string, number>;
    resources?: Record<string, number>;
  };
  effects: ActiveEffect[];
  conditions?: string[];
  exhaustion?: number;
  deathSaves?: { successes: number; failures: number };
  concentration?: { on: string; since?: string } | null;
  inspiration?: boolean;
  /** Each account's change in coins since it opened, by account id: the `coins` events folded. */
  coins?: Record<string, Record<string, number>>;
  /** When this checkpoint was taken. */
  t?: string;
}

export type StateEvent =
  | { t: string; type: "damage"; amount: number; note?: string }
  | { t: string; type: "heal"; amount: number; note?: string }
  /** Sets the damage counter outright: what the sheet's "=35" entry commits. */
  | { t: string; type: "hp.set"; damage: number; note?: string }
  | { t: string; type: "temp-hp"; amount: number }
  | { t: string; type: "temp-max-hp.add"; effect: TempMaxHpEffect }
  | { t: string; type: "temp-max-hp.remove"; id: string }
  | { t: string; type: "spend"; target: string; amount: number }
  | { t: string; type: "regain"; target: string; amount: number }
  | { t: string; type: "effect.start"; effect: string; source?: string }
  | { t: string; type: "effect.end"; effect: string }
  | { t: string; type: "condition.add"; condition: string }
  | { t: string; type: "condition.remove"; condition: string }
  | { t: string; type: "exhaustion"; level: number }
  | { t: string; type: "death-save"; result: "success" | "failure" | "reset" }
  | { t: string; type: "concentration.start"; on: string }
  | { t: string; type: "concentration.end" }
  | { t: string; type: "inspiration"; value: boolean }
  /**
   * A short rest: the hit dice spent during it and the HP they healed (CON included), then
   * the short-rest recharges. Without `hitDice` it is a rest where no dice were spent.
   */
  | { t: string; type: "rest.short"; hitDice?: Record<string, number>; heal?: number; record?: RestRecord }
  /**
   * A long rest. `hitDice` is how many of each die come back, the player's choice within the
   * allowance; without it the fold regains the allowance largest die first.
   */
  | { t: string; type: "rest.long"; hitDice?: Record<string, number>; record?: RestRecord }
  /**
   * Coins moving in or out of an account: a transaction typed in the transaction field, or an
   * adjustment made by editing a coin field. `change` is signed, by denomination key, as
   * actually applied after change was made; `typed` is the amounts as the player wrote them,
   * so the log can say "−7S" while the purse lost a gold piece and gained three silver.
   */
  | {
      t: string;
      type: "coins";
      id: string;
      account: string;
      change: Record<string, number>;
      kind: "transaction" | "adjustment";
      typed?: string;
      note?: string;
      /**
       * A move between accounts: `change` leaves `account` (so it is negative there) and its
       * negation arrives here, in the one event, so one undo puts both back.
       */
      to?: string;
      /**
       * What arrives in `to`, when it isn't `change`'s negation: a transfer pays from `account`
       * with change made there, and `to` receives the amounts as typed.
       */
      received?: Record<string, number>;
      /** The history's category key (`core/currency/categories.ts`), decided when it was made. */
      category?: string;
      /** Where it came from: typed in a field, a purchase, a move between accounts, or bookkeeping. */
      origin?: "typed" | "shop" | "transfer" | "system";
      /** The item a purchase was for, by element id. */
      item?: string;
    };

/**
 * What a rest did, written when it was taken, for the log. It is a record, not an input:
 * the fold never reads it, so it stays true to what was shown even if the content changes.
 */
export interface RestRecord {
  hp: { before: number; after: number };
  /** The HP entered: rolled (with the roll's parts) or typed (without). */
  heal?: { amount: number; roll?: string };
  /** The preview's lines, as shown when the rest was taken. */
  regained: { label: string; before?: number; after?: number; note?: string }[];
}

export type StateEventType = StateEvent["type"];

export interface StateFile extends CharacterFile {
  kind: "state";
  checkpoint: Checkpoint;
  events: StateEvent[];
  /** Archived pre-checkpoint event runs, newest last. Doubles as a session recap. */
  archive?: {
    until: string;
    events: StateEvent[];
    /** The checkpoint these events were folded onto: what undoing the rest that closed the run goes back to. */
    before?: Checkpoint;
  }[];
}

export interface SpellEntry {
  id: string;
  /** Build class id this spell belongs to, for multiclass bookkeeping. */
  class?: string;
  prepared?: boolean;
  /** Always available without preparation (oath spells, domain spells). */
  alwaysPrepared?: boolean;
  /** In the spellbook but not scribed/known yet. */
  known?: boolean;
  /**
   * Learned outside the class's own progression (a scroll, a feat, an item). Never
   * counts toward cantrips, known, prepared or the spellbook.
   */
  extra?: boolean;
  notes?: string;
}

export interface SpellsFile extends CharacterFile {
  kind: "spells";
  spells: SpellEntry[];
}

export interface InventoryEntry {
  /**
   * This entry's own id, given when it is added; stable for the life of the entry and
   * unique within the file. `container` points at it. Required.
   */
  uid: string;
  /** Reference to source content. Mutually exclusive with `item`. */
  id?: string;
  /** An inline custom item, same element format as source content. */
  item?: Partial<ItemElement>;
  quantity?: number;
  equipped?: boolean;
  attuned?: boolean;
  /** The `uid` of the entry that holds this one (a bag, a chest). Not an element id. */
  container?: string;
  notes?: string;
  /**
   * What added this entry, when it was not the player: starting equipment names the
   * element and choice. Removed when the player takes the entry into use, so it is
   * never swept by a later change.
   */
  origin?: { element: string; choice: string; option?: string };
}

export interface InventoryFile extends CharacterFile {
  kind: "inventory";
  items: InventoryEntry[];
  /**
   * What the on-hand account opened with: starting gold. Every change since is a `coins`
   * event in state.5e, so this is not the purse; see `core/currency/ledger.ts`.
   */
  currency?: { cp?: number; sp?: number; ep?: number; gp?: number; pp?: number };
  /** Accounts other than the coins on the character's person, each with what it opened with. */
  accounts?: InventoryAccount[];
}

export interface InventoryAccount {
  id: string;
  name: string;
  /** Its icon's role (`dg-account-${icon}`): `bank`, `pouch`. */
  icon?: string;
  currency?: Record<string, number>;
  /**
   * Deleted. Kept in the file, so the log's changes still have the account to land in: undoing
   * the move that emptied it puts its coins back under its own name, and it shows again.
   */
  closed?: boolean;
}

/**
 * How a source proves it may be read. Only ever a *reference*: a `LocationRef` lives in
 * plugin settings and in a character's `sources.5e`, both of which sync and get shared,
 * so the credential itself goes in Obsidian's secret storage and this names it.
 * `token` is a personal access token for one repo, named by its secret. `oauth` is the
 * plugin-wide GitHub login: it names no secret because there is only one, so a shared
 * `sources.5e` stays portable and each device signs in for itself.
 */
export type SourceAuth = { type: "token"; secret: string } | { type: "oauth" };

/*
 * Locations and sources (docs/specs/sources-rework-spec.md §4): a *location* is where bytes come from, and discovery finds the *sources* in it, each a
 * folder holding a `dragonglass.json`. The pure rules for them are `core/sources/`.
 *
 * Priority, once for every list below: **the first source wins.** `sources` is load order,
 * and where two sources supply the same entity id the earlier one's element is the one
 * kept, exactly as the content index has always done. Patches apply after every source,
 * in their own order, the later one landing on top.
 */

export type LocationType = "github" | "vault" | "path" | "url" | "zip";

export interface LocationRef {
  type: LocationType;
  /** owner/repo for github; a vault path (vault, or a zip in the vault); a local path (path, or a zip outside the vault); a URL. */
  location: string;
  /** github only: a tag or commit SHA, one pin for every source in the location. */
  pin?: string;
  /** Credentials for a private GitHub repo, absent for a public one. Never exported or written to a table profile. */
  auth?: SourceAuth;
}

/**
 * `${type}:${normalised location}#${manifest id}`, stable across vaults and devices. The pin
 * is not part of it, so moving a pin keeps every toggle. Built by `sourceKey` in
 * `core/sources/source-key.ts`, which says how each type's location is normalised.
 */
export type SourceKey = string;

export interface SourceEntry {
  source: SourceKey;
  enabled: boolean;
  /** Shipped-patch toggles that differ from the manifest's defaults, by manifest `file`. */
  patches?: Record<string, boolean>;
  /**
   * Set by discovery, a cache of the last read: the folder the manifest was found in ("" for
   * the location's root), its name, and whether it was first seen on that read (`isNew`) or
   * not seen at all (`missing`). The source's identity is its key, never `dir`.
   */
  found?: { dir: string; name?: string; isNew?: boolean; missing?: boolean };
}

/** A vault path to a `.5epatch` file, applied after every source's shipped patches. */
export interface LocalPatchEntry {
  path: string;
  enabled: boolean;
  /**
   * Not to be edited in place: a patch that arrived from elsewhere (found dropped into the
   * vault, or written by a profile import) rather than made here. Absent means editable.
   * The person can switch it either way.
   */
  readOnly?: boolean;
}

/** The vault's own sources configuration: what plugin settings hold. */
export interface SourcesConfig {
  locations: LocationRef[];
  /** Load order: the first source wins. */
  sources: SourceEntry[];
  /** Apply order: a later patch lands on top of an earlier one. */
  localPatches: LocalPatchEntry[];
  sourcebookFilter: SourceFilter;
  /**
   * The sourcebooks someone has made a choice about here, by id. A book in scope that isn't
   * listed is new: it arrived with a source and is marked until it is ticked, unticked or seen.
   * Absent until the first list is taken, when everything already loaded counts as seen.
   */
  seenSourcebooks?: string[];
  /**
   * The local patch new edits to read-only content are saved into, by vault path: at most one,
   * vault-wide, never a read-only patch. Absent, the editor asks or starts one.
   */
  defaultPatch?: string;
  /** The table profile this configuration was last imported from. */
  importedProfile?: ImportedProfile;
}

/**
 * A table profile as it was imported, kept so the content manager can say which one is in use
 * and whether the settings have moved on from it (`sameConfiguration` in `core/profile`).
 */
export interface ImportedProfile {
  /** The `.5etable` file's name. */
  file: string;
  profile: TableProfile;
}

/**
 * `sources.5e`: the same pieces as the vault's `SourcesConfig`, at character scope, each
 * layered over the vault's by `effectiveSources` (`core/sources/scope.ts`).
 */
export interface SourcesFile extends CharacterFile {
  kind: "sources";
  /** Locations this character adds. */
  locations?: LocationRef[];
  /** Sources this character adds, in priority order, ahead of the vault's. */
  sources?: SourceEntry[];
  /** Vault sources this character switches off. */
  disabled?: SourceKey[];
  /** Overrides for the vault's patches: key = a local patch's vault path, or `${SourceKey}/${file}` for a shipped one. */
  patchToggles?: Record<string, boolean>;
  /** Character-only local patches, applied after the vault's. */
  localPatches?: LocalPatchEntry[];
  /**
   * The character's own apply order for local patches (the vault's and its own), by vault path;
   * a path it doesn't name keeps its place after the ones it does (`inLocalPatchOrder`).
   */
  localPatchOrder?: string[];
  /** When present, replaces the vault's filter wholesale (spec §5, Q3). */
  sourcebookFilter?: SourceFilter;
  /** The sourcebooks this character's allow-list has made a choice about; absent, the vault's (`SourcesConfig.seenSourcebooks`). */
  seenSourcebooks?: string[];
  /** The table profile this character's configuration was last imported from. */
  importedProfile?: ImportedProfile;
}

export interface SheetFile extends CharacterFile {
  kind: "sheet";
  /** A UUID, made when the character is created, that names it whatever its folder is called. Required. */
  id: string;
  name?: string;
  /** Data type -> file path, relative to the manifest. Absent entries use defaults. */
  files?: Partial<Record<Exclude<FileKind, "sheet">, string>>;
  /** Override a referenced file's kind when the file itself declares none. */
  kinds?: Record<string, FileKind>;
}

export interface DetailsFrontmatter {
  kind: "details";
  schemaVersion: number;
  avatar?: string;
  /** Any other scalar keys the file carried, kept so a write doesn't drop them. */
  extra?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Diagnostics
// ---------------------------------------------------------------------------

export type DiagnosticSeverity = "error" | "warning" | "info";

export type DiagnosticCode =
  | "unknown-kind"
  | "unknown-part"
  | "unknown-op"
  | "unknown-stat-path"
  | "unknown-activation"
  | "unresolved-reference"
  | "missing-source"
  | "expression-error"
  | "expression-cycle"
  | "unmet-requirement"
  | "invalid-element"
  | "overridden"
  | "spell-mismatch"
  | "spells-over-limit"
  | "spell-level-too-high"
  | "spell-reach-exceeded"
  | "choice-invalid"
  | "ability-pool-invalid"
  | "spell-action-slot-cost"
  | "duplicate-id"
  /** A part key a patch path can't address: a modifier or equipment line's `key` missing, malformed or repeated, or an object key with `.` or `[`. */
  | "invalid-key"
  /** A patch file or op that can't be read or applied, or whose result failed validation (the unpatched element is used). */
  | "invalid-patch"
  /** A patch op whose `base` no longer matches what is below it. Applied anyway, flagged for review. */
  | "stale-op"
  /** A patch op whose entity, or a keyed element on its path, isn't there. Kept, not applied; it revives if the entity returns. */
  | "orphan-op"
  /** Something a character holds from a sourcebook its allow-list leaves out. Kept; the builder just won't offer it again. */
  | "outside-allow-list";

export interface Diagnostic {
  severity: DiagnosticSeverity;
  code: DiagnosticCode;
  message: string;
  /** Element id, or the source id when the element is too broken to have one. */
  subject?: string;
  /** Dotted path inside the element, for the validator. */
  path?: string;
  /** Source-relative file the element was read from, when known. */
  file?: string;
  /** Source the problem belongs to, by manifest id: for display. Two sources may share one. */
  source?: string;
  /** The same source by its unique key, for filtering by source in the UI and CLI. */
  sourceKey?: SourceKey;
  /** A patch problem: the layer (`local:<path>`, or `<sourceKey>/<file>` for a shipped patch). */
  layer?: string;
  /** A patch problem: the op's index in its layer's `ops`. */
  opIndex?: number;
}

/**
 * An action the rules define: Dash, Dodge, Help, Grapple.
 *
 * The distinction worth holding on to: an element of this kind *is* an action, so
 * what it costs is a property of the element. An element that *grants* an action —
 * Rage, Second Wind — carries an `actions` part instead, and the cost belongs to
 * the part. A spell is the precedent for the descriptive half: it carries
 * `castingTime` at element level and an `actions` part for the castable thing.
 *
 * `activation` is open like `ActionDef`'s, so an unknown value degrades to a
 * warning with the text still displayed. "special" is what a cost that varies
 * converts to.
 */
export interface ActionElement extends Element {
  kind: "action";
  activation: Activation;
}

/**
 * A skill, and the ability its checks use.
 *
 * `skills.*` is an open family: core declares the stat path, content declares its
 * members. The engine therefore carries no list of skills — which ability
 * Acrobatics uses is a rule, and rules live in content.
 *
 * `key` is what a modifier targets (`skills.animal-handling`) and defaults to the
 * id's last segment, the same rule a class's `key` follows.
 */
export interface SkillElement extends Element {
  kind: "skill";
  key?: string;
  ability: Ability;
}

/**
 * Stat paths are data too, so a source can add its own. `key` may contain `*`
 * wildcards for families: "speed.*", "spellcasting.*.dc".
 */
export interface StatPathElement extends Element {
  kind: "stat-path";
  key: string;
  valueType: "number" | "set";
  /** Starting value before modifiers. */
  base?: Expr;
  label?: string;
  /** Lowest value the stat can take after modifiers, e.g. 0 for speed. */
  floor?: number;
  /**
   * The value this stat is not *expected* to exceed: 20 for an ability score.
   *
   * Advisory, and deliberately not enforced by the engine — a Tome of Clear
   * Thought legitimately takes a score past 20, and a table may houserule the
   * cap anywhere. The builder asks for confirmation when a change would cross
   * it; nothing clamps.
   */
  softMax?: number;
}
