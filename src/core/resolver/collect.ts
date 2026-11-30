/**
 * Phase 1 and 2 of the resolver: walk the content graph from the build's selections,
 * following grants recursively and declaring every choice the content asks for.
 *
 * Nothing here computes a number. It produces the element set and the part lists
 * that the stat engine then folds together.
 */

import { ABILITIES } from "../types";
import type {
  Ability,
  ChoiceRef,
  ActionDef,
  BuildFile,
  ChoiceDef,
  Diagnostic,
  EffectDef,
  Element,
  Grant,
  InnateSpell,
  InnateSpellDef,
  InventoryEntry,
  InventoryFile,
  ItemElement,
  LevelEntry,
  Modifier,
  ResourceDef,
  SpellGrantMode,
  SpellListAddition,
} from "../types";
import type { ContentIndex } from "../content";
import {
  ABILITY_POINT_KIND,
  ORIGIN_ASI_KINDS,
  abilityOf,
  isAbilityPointChoice,
  maxPerOf,
  reassignChoice,
  reassignChoiceId,
  reassignOptions,
  scoreIncrease,
  type OriginAsi,
} from "./origin-asi";

/** Where a part came from, for attribution in breakdowns. */
export interface PartSource {
  element: Element;
  /** Class level the part was gained at. */
  level?: number;
  /** Class element id, when the part came from a class or subclass progression. */
  class?: string;
  /** Inventory entry index, when the part came from an item. */
  itemIndex?: number;
  /**
   * The pick this part arrived through (`occurrenceFor`), absent for anything reached
   * directly from the build. Lets a choice tell what it supplied from what it did not.
   */
  occurrence?: string;
  /** The elements it was reached through, outermost first. Absent on an inventory entry. */
  origin?: string[];
}

export interface CollectedElement extends PartSource {
  origin: string[];
  /** Where an answer to this element's choices is written. */
  scope: "build" | "level";
  levelIndex?: number;
  /** How the grant that brought a spell here asked for it to be held. */
  spellGrant?: { mode: SpellGrantMode; counts: boolean };
}

export interface DeclaredChoice {
  definition: ChoiceDef;
  owner: Element;
  /** The elements the owner was reached through, outermost first. */
  origin: string[];
  scope: "build" | "level";
  levelIndex?: number;
  level?: number;
  class?: string;
  /** Answers read from the build. */
  chosen: string[];
}

export interface Part<T> {
  def: T;
  from: PartSource;
}

export interface CollectResult {
  elements: CollectedElement[];
  byId: Map<string, CollectedElement>;
  modifiers: Part<Modifier>[];
  resources: Part<ResourceDef>[];
  actions: Part<ActionDef>[];
  effects: Part<EffectDef>[];
  /** Spells cast without preparing or slots. Their uses pools are already in `resources`. */
  innate: Part<InnateSpell>[];
  /** Options added to a class's spell list. Grants nothing. */
  listAdditions: Part<SpellListAddition>[];
  choices: DeclaredChoice[];
  /**
   * Choices that are declared but set aside, their picks kept and followed nowhere: the
   * reading of an origin's ability increases that is not in use (`origin-asi.ts`). They
   * count as live, so switching between the two readings costs neither its picks.
   */
  parked: DeclaredChoice[];
  /** Each origin's ability score increases, for the builder to show and reassign. */
  originAsi: OriginAsi[];
  /** Class element id -> level taken, in build order. */
  classLevels: { element: Element; id: string; level: number; subclasses: Element[] }[];
  /** Equipped and attuned items whose parts applied. */
  items: { entry: InventoryEntry; index: number; element: Element; applies: boolean }[];
  diagnostics: Diagnostic[];
}

const LEVEL_PART_KEYS = ["modifiers", "resources", "actions", "effects", "innateSpells", "spellListAdditions"] as const;

/** The local id of the pool behind an innate spell's uses. */
export function innatePoolId(def: InnateSpell): string {
  return `innate-${def.spell.slice(def.spell.lastIndexOf(":") + 1)}`;
}

export function grantId(grant: Grant): string {
  return typeof grant === "string" ? grant : grant.id;
}

/** The prefix every occurrence key of one choice's picks shares. */
export function occurrencePrefix(choiceId: string, scope: "build" | "level", levelIndex?: number): string {
  return `${choiceId}@${scope}:${levelIndex ?? "build"}#`;
}

/** Reads a choice's answer, preferring the level it was declared at. */
export function answerFor(
  build: BuildFile,
  choiceId: string,
  scope: "build" | "level",
  levelIndex?: number,
): string[] {
  if (scope === "level" && levelIndex !== undefined) {
    const atLevel = build.levels?.[levelIndex]?.choices?.[choiceId];
    if (atLevel) return atLevel;
  }
  const global = build.choices?.[choiceId];
  if (global) return global;
  // A choice may have been answered at a different level by an earlier edit; honour it
  // rather than silently losing the pick.
  for (const lvl of build.levels ?? []) {
    const found = lvl.choices?.[choiceId];
    if (found) return found;
  }
  return [];
}

export function collect(index: ContentIndex, build: BuildFile, inventory?: InventoryFile): CollectResult {
  const result: CollectResult = {
    elements: [],
    byId: new Map(),
    modifiers: [],
    resources: [],
    actions: [],
    effects: [],
    innate: [],
    listAdditions: [],
    choices: [],
    parked: [],
    originAsi: [],
    classLevels: [],
    items: [],
    diagnostics: [],
  };

  /**
   * Keyed by occurrence, not by element id. An element can legitimately appear in
   * a character more than once — the same Ability Score Improvement taken at
   * class levels 4, 8 and 12, or one `repeatable` option answered twice — and
   * each appearance owns its own subtree. Keying on the id alone swallowed every
   * appearance after the first, which is why an ASI at level 8 used to go
   * missing entirely. Within one occurrence the graph is still walked once, so a
   * grant cycle terminates. See docs/schema.md, "Occurrences".
   */
  const visited = new Set<string>();
  /** Class element id -> build level index for each class level, 1-based. */
  const levelIndexOf = new Map<string, number[]>();
  /** Elements with their own `levels` map, grouped by the class that governs them. */
  const progressionsByClass = new Map<string, Element[]>();
  /**
   * Elements whose `levels` map is keyed by total character level: a 2024
   * species staging its traits. Gathered as they are met and walked afterwards,
   * because total level is only known once the build's levels have been counted.
   */
  const characterProgressions: Element[] = [];

  interface Ctx {
    origin: string[];
    scope: "build" | "level";
    levelIndex?: number;
    level?: number;
    class?: string;
    /**
     * Which appearance of an element this is. Empty for anything reached
     * directly from the build — a species, a background, a class — and one per
     * pick for anything reached through a choice. Grants inherit it, so an
     * occurrence's whole subtree shares one key.
     */
    occurrence?: string;
    /** The grant that is being followed, when it said how to hold a spell. */
    spellGrant?: CollectedElement["spellGrant"];
    /** The increases of the origin being walked, tallied as its elements are met. */
    asi?: OriginAsi;
  }

  /** The mode a grant or a spell choice asks for, for the element that is reached next. */
  function spellGrantOf(grant: Grant | ChoiceDef): Ctx["spellGrant"] {
    if (typeof grant === "string" || grant.mode !== "learned") return undefined;
    return { mode: "learned", counts: grant.counts !== false };
  }

  /** One pick's occurrence key: which choice, answered where, and which pick. */
  function occurrenceFor(def: ChoiceDef, ctx: Ctx, pick: number): string {
    return occurrencePrefix(def.id, ctx.scope, ctx.levelIndex) + pick;
  }

  function missing(id: string, where: string): void {
    result.diagnostics.push({
      severity: "warning",
      code: "unresolved-reference",
      message: `"${id}" is not in any loaded source (referenced by ${where})`,
      subject: id,
    });
  }

  function addParts(el: Element, from: PartSource, ctx: Ctx): void {
    const asi = ctx.asi && ORIGIN_ASI_KINDS.has(el.kind) ? ctx.asi : undefined;
    for (const m of el.modifiers ?? []) {
      const increase = asi && scoreIncrease(m);
      if (asi && increase) {
        asi.fixed.push({ ...increase, from: el.id });
        asi.points += increase.amount;
        asi.maxPer = Math.max(asi.maxPer, increase.amount);
        for (let i = 0; i < increase.amount; i++) asi.seed.push(increase.ability);
        // Reassigned, the points are the reassigning choice's to place.
        if (asi.reassigned) continue;
      }
      result.modifiers.push({ def: m, from });
    }
    for (const r of el.resources ?? []) result.resources.push({ def: r, from });
    for (const a of el.actions ?? []) result.actions.push({ def: a, from });
    for (const e of el.effects ?? []) result.effects.push({ def: e, from });
    for (const s of el.innateSpells ?? []) addInnate(s, from, ctx, el.choices);
    for (const a of el.spellListAdditions ?? []) result.listAdditions.push({ def: a, from });
  }

  /**
   * The answer to a choice a part refers to. The reference reaches anywhere in the owning
   * element, so this looks where the choice is declared: beside the part first, then on the
   * element itself, then in its level entries in order. The first declaration that has an
   * answer wins; a choice declared nowhere reads like one beside the part (the build's
   * flat answers still honour a hand-edited file).
   */
  function answerOf(ref: ChoiceRef, owner: Element, ctx: Ctx, here: ChoiceDef[] | undefined): string[] {
    const declares = (list: ChoiceDef[] | undefined): boolean => !!list?.some((c) => c.id === ref.choice);
    const sites: { scope: "build" | "level"; levelIndex?: number }[] = [];
    if (declares(here)) sites.push({ scope: ctx.scope, levelIndex: ctx.levelIndex });
    if (declares(owner.choices)) sites.push({ scope: "build" });
    const entries = (owner.levels ?? {}) as Record<string, LevelEntry>;
    for (const key of Object.keys(entries).sort((a, b) => Number(a) - Number(b))) {
      if (!declares(entries[key]?.choices)) continue;
      const levelIndex = ctx.class ? levelIndexOf.get(ctx.class)?.[Number(key) - 1] : Number(key) - 1;
      if (levelIndex !== undefined) sites.push({ scope: "level", levelIndex });
    }
    for (const site of sites) {
      const picks = answerFor(build, ref.choice, site.scope, site.levelIndex);
      if (picks.length) return picks;
    }
    return answerFor(build, ref.choice, ctx.scope, ctx.levelIndex);
  }

  /** The elements a choice a part refers to was answered with, one per pick. */
  function answered(ref: string | ChoiceRef | undefined, owner: Element, ctx: Ctx, here: ChoiceDef[] | undefined): Element[] {
    if (typeof ref !== "object") return [];
    return answerOf(ref, owner, ctx, here).flatMap((id) => index.get(id) ?? []);
  }

  /**
   * An innate spell with uses owns a pool, so rests, spending and pins treat it like
   * any other. A spell or ability that comes from a choice is read here, so everything
   * after collection sees a plain one; until the choice is answered the part is inert.
   * A spell choice with several picks applies the part to each of them, every pick with
   * a pool of its own. An ability choice is one decision: its first pick is the ability.
   */
  function addInnate(raw: InnateSpellDef, from: PartSource, ctx: Ctx, here: ChoiceDef[] | undefined): void {
    const spells = typeof raw.spell === "string" ? [raw.spell] : answered(raw.spell, from.element, ctx, here).map((e) => e.id);
    let ability: Ability | undefined;
    if (typeof raw.ability === "string") ability = raw.ability;
    else if (raw.ability) {
      const picked = answered(raw.ability, from.element, ctx, here)[0]?.ability;
      if (ABILITIES.includes(picked as Ability)) ability = picked as Ability;
    }
    for (const spell of spells) {
      const def: InnateSpell = { ...raw, spell, ability };
      result.innate.push({ def, from });
      // A spell cast from another pool has no pool of its own.
      if (def.uses === undefined || def.cost !== undefined) continue;
      result.resources.push({
        def: {
          id: innatePoolId(def),
          name: index.get(spell)?.name ?? spell,
          max: def.uses,
          recharge: def.recharge ?? [],
        },
        from,
      });
    }
  }

  function declareChoices(el: Element, ctx: Ctx): void {
    const asi = ctx.asi && ORIGIN_ASI_KINDS.has(el.kind) ? ctx.asi : undefined;
    for (const def of el.choices ?? []) {
      const chosen = answerFor(build, def.id, ctx.scope, ctx.levelIndex);
      const declared: DeclaredChoice = {
        definition: def,
        owner: el,
        origin: ctx.origin,
        scope: ctx.scope,
        levelIndex: ctx.levelIndex,
        level: ctx.level,
        class: ctx.class,
        chosen,
      };
      if (asi && isAbilityPointChoice(def, (id) => index.get(id))) {
        asi.choices.push(def.id);
        asi.points += def.count;
        asi.maxPer = Math.max(asi.maxPer, maxPerOf(def));
        for (const id of chosen.slice(0, def.count)) {
          const ability = abilityOf(index.get(id));
          if (ability) asi.seed.push(ability);
        }
        if (asi.reassigned) {
          result.parked.push(declared);
          continue;
        }
      }
      result.choices.push(declared);
      chosen.forEach((id, pick) =>
        visit(id, {
          ...ctx,
          origin: [...ctx.origin, el.id],
          spellGrant: spellGrantOf(def),
          occurrence: occurrenceFor(def, ctx, pick),
        }),
      );
    }
  }

  function visit(id: string, ctx: Ctx): void {
    const key = `${ctx.occurrence ?? ""}\u0000${id}`;
    if (visited.has(key)) return;
    visited.add(key);
    const el = index.get(id);
    if (!el) {
      missing(id, ctx.origin.length ? ctx.origin[ctx.origin.length - 1] : "the build");
      return;
    }
    const collected: CollectedElement = {
      element: el,
      origin: ctx.origin,
      scope: ctx.scope,
      levelIndex: ctx.levelIndex,
      level: ctx.level,
      class: ctx.class,
      spellGrant: ctx.spellGrant,
      occurrence: ctx.occurrence,
    };
    result.elements.push(collected);
    result.byId.set(id, collected);
    addParts(el, collected, ctx);
    declareChoices(el, ctx);

    for (const grant of el.grants ?? [])
      visit(grantId(grant), { ...ctx, origin: [...ctx.origin, id], spellGrant: spellGrantOf(grant) });

    if (el.levels && el.kind !== "class") {
      if (el.levelsBy === "character") {
        // Staged against total character level, which isn't known yet.
        if (!characterProgressions.some((e) => e.id === el.id)) characterProgressions.push(el);
      } else if (ctx.class) {
        // A chosen element with its own level progression (a subclass) rides along
        // with the class that offered it, catching up to that class's current level.
        const list = progressionsByClass.get(ctx.class) ?? [];
        if (!list.some((e) => e.id === el.id)) list.push(el);
        progressionsByClass.set(ctx.class, list);
        const upTo = ctx.level ?? 0;
        for (let l = 1; l <= upTo; l++) applyLevelEntry(el, l, ctx.class);
      } else {
        // A `levels` map keyed by class level on something no class governs: it
        // would be read by nothing at all. Saying so is the whole point — this
        // used to be silent, and a converter would never find out.
        result.diagnostics.push({
          severity: "warning",
          code: "unknown-part",
          message: `"${el.id}" declares levels that nothing reads. Add \`levelsBy: "character"\` to stage it against character level.`,
          subject: el.id,
        });
      }
    }
  }

  /**
   * One level's worth of an element's progression. `classId` is omitted when the
   * element stages against total character level, in which case the level and
   * the build level index are the same thing — total level *is* how many build
   * levels there are, so a species trait gained at level 5 belongs to the fifth
   * one, and rides along with it when that level is removed.
   */
  function applyLevelEntry(owner: Element, level: number, classId?: string): void {
    const entry = (owner.levels as Record<string, LevelEntry> | undefined)?.[String(level)];
    if (!entry) return;
    const levelIndex = classId ? levelIndexOf.get(classId)?.[level - 1] : level - 1;
    const from: PartSource = { element: owner, level, class: classId };

    // The owner's whole path, as its own grants carry: a patron's features hang
    // under the patron, and the patron under the warlock level that chose it.
    const ownerOrigin = result.byId.get(owner.id)?.origin ?? [];
    const levelCtx: Ctx = { origin: [...ownerOrigin, owner.id], scope: "level", levelIndex, level, class: classId };
    for (const key of LEVEL_PART_KEYS) {
      const list = entry[key];
      if (!list) continue;
      for (const def of list) {
        if (key === "modifiers") result.modifiers.push({ def: def as Modifier, from });
        else if (key === "resources") result.resources.push({ def: def as ResourceDef, from });
        else if (key === "actions") result.actions.push({ def: def as ActionDef, from });
        else if (key === "innateSpells") addInnate(def as InnateSpellDef, from, levelCtx, entry.choices);
        else if (key === "spellListAdditions") result.listAdditions.push({ def: def as SpellListAddition, from });
        else result.effects.push({ def: def as EffectDef, from });
      }
    }

    const ctx = levelCtx;
    for (const grant of entry.grants ?? []) visit(grantId(grant), { ...ctx, spellGrant: spellGrantOf(grant) });
    for (const def of entry.choices ?? []) {
      const chosen = answerFor(build, def.id, "level", levelIndex);
      result.choices.push({
        definition: def,
        owner,
        origin: ownerOrigin,
        scope: "level",
        levelIndex,
        level,
        class: classId,
        chosen,
      });
      chosen.forEach((id, pick) =>
        visit(id, { ...ctx, spellGrant: spellGrantOf(def), occurrence: occurrenceFor(def, ctx, pick) }),
      );
    }
  }

  // --- species and background ----------------------------------------------

  /**
   * An origin, walked with a tally of its ability increases, then the reading of them
   * not in the content: the same points among any abilities. Whichever of the two is
   * not in use is parked.
   */
  function visitOrigin(id: string): void {
    const asi: OriginAsi = {
      owner: id,
      reassigned: (build.reassignedAbilities ?? []).includes(id),
      fixed: [],
      choices: [],
      points: 0,
      maxPer: 0,
      choice: reassignChoiceId(id),
      seed: [],
    };
    const ctx: Ctx = { origin: [], scope: "build", asi };
    visit(id, ctx);
    const owner = index.get(id);
    if (!owner || asi.points === 0) return;

    const options = reassignOptions(index.byKind(ABILITY_POINT_KIND), owner);
    const def = reassignChoice(owner, asi.points, asi.maxPer, options);
    const chosen = answerFor(build, def.id, "build");
    const declared: DeclaredChoice = { definition: def, owner, origin: [], scope: "build", chosen };
    const pointFor = new Map(options.map((option) => [abilityOf(index.get(option)), option]));
    asi.seed = asi.reassigned ? [] : asi.seed.flatMap((ability) => pointFor.get(ability as Ability) ?? []);
    result.originAsi.push(asi);
    if (!asi.reassigned) {
      result.parked.push(declared);
      return;
    }
    result.choices.push(declared);
    chosen.forEach((pick, i) =>
      visit(pick, { ...ctx, asi: undefined, origin: [id], occurrence: occurrencePrefix(def.id, "build") + i }),
    );
  }

  if (build.species) visitOrigin(build.species);
  if (build.background) visitOrigin(build.background);

  // --- class levels, in build order ----------------------------------------

  const counts = new Map<string, number>();
  (build.levels ?? []).forEach((lvl, i) => {
    if (!lvl?.class) {
      result.diagnostics.push({
        severity: "error",
        code: "invalid-element",
        message: `Level ${i + 1} has no class`,
        subject: "build",
      });
      return;
    }
    const cls = index.get(lvl.class);
    const level = (counts.get(lvl.class) ?? 0) + 1;
    counts.set(lvl.class, level);
    const indices = levelIndexOf.get(lvl.class) ?? [];
    indices[level - 1] = i;
    levelIndexOf.set(lvl.class, indices);

    if (!cls) {
      missing(lvl.class, `level ${i + 1}`);
      return;
    }
    if (level === 1) visit(cls.id, { origin: [], scope: "build", class: cls.id, level: 1 });
    // Only subclasses chosen at an earlier level ride along here. One chosen by this level's
    // own entry has already been caught up to this level by `visit`.
    const earlier = [...(progressionsByClass.get(cls.id) ?? [])];
    applyLevelEntry(cls, level, cls.id);
    for (const prog of earlier) applyLevelEntry(prog, level, cls.id);
  });

  // --- elements staged against total character level ------------------------

  // A worklist, because a staged entry can grant something that stages too.
  const totalLevel = Math.max(build.levels?.length ?? 0, 0) || build.level || 0;
  for (let i = 0; i < characterProgressions.length; i++) {
    const owner = characterProgressions[i];
    for (let level = 1; level <= totalLevel; level++) applyLevelEntry(owner, level);
  }

  for (const [id, level] of counts) {
    const element = index.get(id);
    if (!element) continue;
    result.classLevels.push({
      element,
      id,
      level,
      subclasses: (progressionsByClass.get(id) ?? []).filter((e) => e.kind === "subclass"),
    });
  }

  // --- inventory -----------------------------------------------------------

  (inventory?.items ?? []).forEach((entry, i) => {
    const element = resolveItem(index, entry, i, result.diagnostics);
    if (!element) return;
    const item = element as ItemElement;
    const needsEquip = item.requiresEquipped ?? true;
    const applies = (!needsEquip || entry.equipped === true) && (!item.attunement || entry.attuned === true);
    result.items.push({ entry, index: i, element, applies });
    if (!applies) return;

    const from: PartSource = { element, itemIndex: i };
    const collected: CollectedElement = { ...from, origin: ["inventory"], scope: "build" };
    if (!result.byId.has(element.id)) {
      result.elements.push(collected);
      result.byId.set(element.id, collected);
    }
    addParts(element, from, { origin: ["inventory"], scope: "build" });
    for (const mod of armorModifiers(item)) result.modifiers.push({ def: mod, from });
    if (item.charges) result.resources.push({ def: item.charges, from });
    declareChoices(element, { origin: ["inventory"], scope: "build" });
    for (const grant of element.grants ?? [])
      visit(grantId(grant), { origin: ["inventory", element.id], scope: "build", spellGrant: spellGrantOf(grant) });
  });

  return result;
}

/** An inventory entry is either a reference to content or an inline custom item. */
export function resolveItem(
  index: ContentIndex,
  entry: InventoryEntry,
  i: number,
  diagnostics: Diagnostic[],
): Element | undefined {
  if (entry.item) {
    const inline = entry.item;
    // Linked to a base: the base's fields, then this item's own on top. A base that is
    // gone leaves the overrides to stand alone, and says so.
    let base: Element | undefined;
    if (inline.base) {
      base = index.get(inline.base);
      if (!base)
        diagnostics.push({
          severity: "warning",
          code: "unresolved-reference",
          message: `Custom item "${inline.name ?? `#${i + 1}`}" is based on "${inline.base}", which is not in any loaded source`,
          subject: inline.base,
        });
    }
    return {
      ...(base ?? {}),
      id: inline.id ?? `custom:item:${i}`,
      kind: inline.kind ?? "item",
      name: inline.name ?? base?.name ?? "Custom item",
      source: inline.source ?? "custom",
      ...inline,
    } as Element;
  }
  if (!entry.id) {
    diagnostics.push({
      severity: "error",
      code: "invalid-element",
      message: `Inventory entry ${i + 1} has neither an id nor an inline item`,
      subject: "inventory",
    });
    return undefined;
  }
  const el = index.get(entry.id);
  if (!el) {
    diagnostics.push({
      severity: "warning",
      code: "unresolved-reference",
      message: `Inventory item "${entry.id}" is not in any loaded source`,
      subject: entry.id,
    });
    return undefined;
  }
  return el;
}

/**
 * Armour is typed sugar over a `base` AC candidate, so content authors (and the
 * conversion skill) don't have to hand-write the dex formula every time. Written
 * modifiers still work and compete in the same `base` race.
 */
export function armorModifiers(item: ItemElement): Modifier[] {
  const armor = item.armor;
  if (!armor) return [];
  const dexPart =
    armor.dexMax === null
      ? ""
      : armor.dexMax === undefined
        ? " + @abilities.dex.mod"
        : ` + min(${armor.dexMax}, @abilities.dex.mod)`;
  const base = typeof armor.base === "number" ? String(armor.base) : `(${armor.base})`;
  const mods: Modifier[] = [{ target: "ac", op: "base", value: `${base}${dexPart}` }];
  if (armor.stealthDisadvantage)
    mods.push({ target: "skills.stealth", op: "disadvantage", stackKey: `armor:${item.id}` });
  return mods;
}
