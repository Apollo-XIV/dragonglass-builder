/**
 * The resolver: a pure function from loaded content plus a character's files to a
 * resolved character. The sheet, the builder and every exporter read its output,
 * and none of them compute rules themselves.
 *
 * Order of operations, per the spec:
 *   1. Collect elements, following grants recursively.
 *   2. Check choices.
 *   3. Compute stats (base, modifiers, `base` races, stackKey rules).
 *   4. Attach situational modifiers as annotations.
 *   5. Overlay live state, when state.5e is supplied.
 *
 * Stats are computed twice when state is supplied: once to learn the resource maxes
 * and recharge rules the event log needs to fold, then again with the active effects'
 * modifiers included. Both passes are cheap and pure.
 */

import { itemDisplayName, nameAside } from "../display";
import {
  ABILITIES,
  RECHARGE_TRIGGERS,
  type Ability,
  type ActionDef,
  type BuildFile,
  type ClassElement,
  type Cost,
  type CostAmount,
  type Diagnostic,
  type EffectDef,
  type Expr,
  type Element,
  type InventoryFile,
  type ItemElement,
  type ProficiencyLevel,
  type ResourceDef,
  type SpellElement,
  type SpellsFile,
  type Spellcasting,
  type StateFile,
  type SubclassElement,
  isUnlimitedCell,
} from "../types";
import type { ContentIndex } from "../content";
import { textOf } from "../content/mastery";
import type { ResolvedRecharge } from "../state/recharge";
import { checkRequirement, describeRequirement, type RequirementContext } from "../content/requirements";
import { mentionsSpent, resolveDice, SPENT_REF, tryEvaluate } from "../expr/evaluate";
import type { ExprContext } from "../expr/evaluate";
import { accountsOf } from "../currency/ledger";
import {
  canonicalPoolKey,
  foldState,
  tempMaxHpTotal,
  type FoldRules,
  type LiveState,
  type PoolRule,
} from "../state/fold";
import { hitPointLevels } from "./hit-points";
import { attackRollParts, sumParts } from "./attacks";
import { onClassList } from "./spell-list";
import { heldElsewhere } from "./held";
import { choiceOptions, givesEquipment } from "../starting-equipment";
import { EXPERTISE_KIND, isProficient, settleExpertise } from "./expertise";
import { collect, innatePoolId, occurrencePrefix, type CollectResult, type DeclaredChoice, type Part, type PartSource } from "./collect";
import {
  casterLevel,
  maxForDie,
  pactSlots,
  proficiencyBonusFor,
  slotsForCasterLevel,
} from "./spellslots";
import { abilityPoolDiagnostics } from "./ability-pools";
import { limitDiagnostics, spellLimits } from "./spell-limits";
import type { LearnStep } from "./spell-reach";
import { StatEngine, proficiencyMultiplier, type StatInput } from "./stats";
import { levelTier, levelTiers, slotLevels } from "./scaling";
import type {
  AbilityBlock,
  Annotation,
  ChoiceOption,
  Contribution,
  LiveStatus,
  NumericStat,
  PendingChoice,
  ResolvedAction,
  ResolvedAttack,
  ResolvedCostLine,
  ResolvedCharacter,
  ResolvedClass,
  ResolvedEffect,
  ResolvedElement,
  ResolvedItem,
  ResolvedResource,
  ResolvedSpell,
  ResolvedSpellcasting,
  ResolvedSpellcastingClass,
  SetStat,
  SkillBlock,
  SlotPool,
} from "./resolved";

export interface ResolveOptions {
  /** Hide options whose prerequisites aren't met, rather than warning on them. */
  enforceRequirements?: boolean;
}

export interface ResolveInput {
  content: ContentIndex;
  build: BuildFile;
  inventory?: InventoryFile;
  spells?: SpellsFile;
  /** Omit for level state; supply for live state. */
  state?: StateFile;
  /** Display extras read from details.5e. */
  details?: { name?: string; avatar?: string };
  options?: ResolveOptions;
}

const SET_PATHS = ["resistances", "immunities", "vulnerabilities", "languages", "conditionImmunities"];

export function resolve(input: ResolveInput): ResolvedCharacter {
  const { content, build, inventory, spells, state, options } = input;
  const diagnostics: Diagnostic[] = [];

  const collected = collect(content, build, inventory);
  diagnostics.push(...collected.diagnostics);
  diagnostics.push(...abilityPoolDiagnostics(build.abilities));

  const totalLevel = Math.max(build.levels?.length ?? 0, 0) || build.level || 0;
  const inertPicks = settleExpertise(content, collected, totalLevel);
  // A short ref ("cleric") is the character's own class where two sources share the name.
  const held = (id: string): boolean => collected.classLevels.some((c) => c.id === id);
  const classOf = (ref: string): Element | undefined => content.classByRef(ref, held);
  const classLevelOf = (ref: string): number => {
    const cls = classOf(ref);
    const id = cls?.id ?? ref;
    return collected.classLevels.find((c) => c.id === id)?.level ?? 0;
  };

  // A class table column at a class level: the character's own, or (for working out what a
  // class could learn at an earlier level) one it passed through.
  const tableAt = (ref: string, column: string, at?: number): number | undefined => {
    const cls = classOf(ref);
    if (!cls) return undefined;
    const level = at ?? classLevelOf(cls.id);
    if (!level) return undefined;
    // A subclass may extend or override its class's tables.
    const sources: Element[] = [
      ...(collected.classLevels.find((c) => c.id === cls.id)?.subclasses ?? []),
      cls,
    ];
    for (const owner of sources) {
      const tables = (owner as ClassElement).tables;
      const col = tables?.[column];
      if (!col) continue;
      const raw = Array.isArray(col) ? col[level - 1] : col[String(level)];
      if (raw === undefined || raw === null) continue;
      if (isUnlimitedCell(raw)) return Infinity;
      const n = typeof raw === "number" ? raw : Number(raw);
      if (Number.isFinite(n)) return n;
      return undefined;
    }
    return undefined;
  };
  const tableLookup = (ref: string, column: string): number | undefined => tableAt(ref, column);

  const baseModifiers: StatInput[] = collected.modifiers.map(({ def, from }) => ({ mod: def, from }));

  // Slot counts depend only on class levels, so the plan is available before any
  // stat is computed — which is what lets spell slots be poolRules for the fold,
  // and what lets "spellcasting.all.dc" know which classes to fan out over.
  const plan = spellPlan(collected);
  const spellcastingKeys = plan.casting.map(({ cls }) => shortKey(cls));

  // Every engine built during resolution, so lazily-produced diagnostics from both
  // passes are collected once all the reads are done.
  const engines: StatEngine[] = [];
  const makeEngine = (extra: StatInput[]): StatEngine => {
    const built = new StatEngine({
      index: content,
      modifiers: [...baseModifiers, ...extra],
      totalLevel,
      classLevel: classLevelOf,
      table: tableLookup,
      base: (path, info) => baseFor(path, info.proficiency, info.engine, build, collected, totalLevel, content),
      spellcastingKeys,
    });
    engines.push(built);
    return built;
  };

  // --- pass A: level state, which is all the fold rules need -----------------
  let engine = makeEngine([]);
  let resources = resolveResources(collected, engine, {}, content);
  let hitDice = resolveHitDice(collected, {});
  let maxHp = engine.get("hp.max").value;

  // --- phase 5: overlay live state ------------------------------------------
  let live: LiveState | undefined;
  const effectDefs = collectEffects(collected);
  if (state) {
    const rules: FoldRules = {
      maxHp,
      hitDice: hitDice.map((h) => ({ die: h.die, max: h.max })),
      pools: poolRules(resources, plan),
    };
    live = foldState(state, rules);
    const activeIds = new Set(live.effects.map((e) => e.effect));
    const effectModifiers: StatInput[] = [];
    for (const { def, from } of effectDefs) {
      if (!activeIds.has(def.id)) continue;
      for (const mod of def.modifiers ?? []) effectModifiers.push({ mod, from, fromEffect: true });
    }
    engine = makeEngine(effectModifiers);
    const tempMax = tempMaxHpTotal(live);
    maxHp = engine.get("hp.max").value + tempMax;
    resources = resolveResources(collected, engine, live.spent.resources, content);
    hitDice = resolveHitDice(collected, live.spent.hitDice);
  }

  // The purse: what each account opened with in the inventory file, plus the log's changes.
  const accounts = accountsOf(inventory, live?.coins);

  // --- stats ----------------------------------------------------------------
  const proficiencyBonus = engine.get("proficiencyBonus");
  const abilities = {} as Record<Ability, AbilityBlock>;
  for (const ability of ABILITIES) {
    abilities[ability] = {
      ability,
      score: engine.get(`abilities.${ability}.score`),
      mod: engine.abilityMod(ability),
      save: engine.get(`saves.${ability}`),
      check: engine.get(`checks.${ability}`),
    };
  }

  // Which skills exist, and what each one rolls, comes from content. A vault with
  // no source declaring skills has an empty skill list, which is correct rather
  // than a gap: there is nothing to roll.
  const skills: SkillBlock[] = content.skillKeys().map((key) => {
    const stat = engine.get(`skills.${key}`);
    const ability = content.skillAbility(key)!;
    return {
      key,
      name: content.skill(key)?.name ?? titleCase(key),
      ability,
      stat,
      passive: 10 + stat.value,
    };
  });

  const ac = engine.get("ac");
  const initiative = engine.get("initiative");
  const hpMax = engine.get("hp.max");

  const speed: Record<string, NumericStat> = {};
  const senses: Record<string, NumericStat> = {};
  const stats: Record<string, NumericStat> = {};
  const sets: Record<string, SetStat> = {};

  for (const path of engine.paths()) {
    if (engine.isSetPath(path)) {
      sets[path] = engine.getSet(path);
      continue;
    }
    const stat = engine.get(path);
    stats[path] = stat;
    if (path.startsWith("speed.")) speed[path.slice("speed.".length)] = stat;
    if (path.startsWith("senses.")) senses[path.slice("senses.".length)] = stat;
  }
  for (const path of SET_PATHS) if (!sets[path]) sets[path] = engine.getSet(path);
  for (const ability of ABILITIES) {
    stats[`abilities.${ability}.score`] = abilities[ability].score;
    stats[`saves.${ability}`] = abilities[ability].save;
    stats[`checks.${ability}`] = abilities[ability].check;
  }
  for (const skill of skills) stats[`skills.${skill.key}`] = skill.stat;
  stats["ac"] = ac;
  stats["initiative"] = initiative;
  stats["hp.max"] = hpMax;
  stats["proficiencyBonus"] = proficiencyBonus;
  if (!speed.walk) speed.walk = engine.get("speed.walk");

  // --- choices --------------------------------------------------------------
  const requirementContext = makeRequirementContext(content, engine, collected, totalLevel, classLevelOf, sets);
  const pendingChoices = resolveChoices(collected, content, requirementContext, options, diagnostics, inertPicks);

  // --- actions, effects, spells, inventory ----------------------------------
  const spellcasting = resolveSpellcasting(plan, collected, engine, content, spells, live, diagnostics, tableAt);
  const hitDicePools = resolveHitDice(collected, live?.spent.hitDice ?? {});
  if (spellcasting) resolveInnateCosts(spellcasting, collected, engine, resources, hitDicePools, live, diagnostics);
  const actions = resolveActions(collected, engine, resources, spellcasting, hitDicePools, live, content, diagnostics);
  if (spellcasting) resolveSpellActions(spellcasting, engine, resources, hitDicePools, live, content, diagnostics);
  const effects = resolveEffects(effectDefs, live);
  const items = resolveInventory(collected, content);

  // --- features by kind -----------------------------------------------------
  const elements: ResolvedElement[] = collected.elements.map((c) => toResolved(c.element, content, c));
  // A starting equipment option that was picked is the inventory's business, not a feature:
  // what it gave is listed there, and the builder's Equipment section is where it is chosen.
  const get = (id: string): Element | undefined => content.get(id);
  const equipmentPicks = new Set(
    collected.choices.flatMap((d) => d.chosen.filter((id) => d.definition.to !== "inventory" && givesEquipment(get, get(id)))),
  );
  const features: Record<string, ResolvedElement[]> = {};
  for (const el of elements) if (!equipmentPicks.has(el.id)) (features[el.kind] ??= []).push(el);

  const classes: ResolvedClass[] = collected.classLevels.map((c) => ({
    id: c.id,
    name: c.element.name,
    level: c.level,
    hitDie: String((c.element as ClassElement).hitDie ?? "d8"),
    subclass: c.subclasses[0] ? { id: c.subclasses[0].id, name: c.subclasses[0].name } : undefined,
    element: c.element,
  }));

  const strScore = abilities.str.score.value;
  const carriedWeight = items.reduce((n, i) => n + i.weight * i.quantity, 0);

  const status: LiveStatus = {
    conditions: live?.conditions ?? [],
    exhaustion: live?.exhaustion ?? 0,
    deathSaves: live?.deathSaves ?? { successes: 0, failures: 0 },
    concentration: live?.concentration
      ? { ...live.concentration, name: content.get(live.concentration.on)?.name }
      : null,
    inspiration: live?.inspiration ?? false,
    tempMaxHpEffects: live?.tempMaxHp ?? [],
  };

  const tempMax = live ? tempMaxHpTotal(live) : 0;
  const effectiveMax = hpMax.value + tempMax;

  for (const built of engines) diagnostics.push(...built.diagnostics);
  dedupeDiagnostics(diagnostics);

  return {
    name: input.details?.name ?? build.name ?? "Unnamed",
    avatar: input.details?.avatar,
    level: totalLevel,
    xp: build.xp,
    live: Boolean(state),
    species: collected.byId.get(build.species ?? "")
      ? toResolved(content.get(build.species!)!, content, collected.byId.get(build.species!))
      : undefined,
    background: build.background && collected.byId.get(build.background)
      ? toResolved(content.get(build.background)!, content, collected.byId.get(build.background))
      : undefined,
    classes,
    proficiencyBonus,
    abilities,
    skills,
    stats,
    sets,
    hp: {
      max: hpMax,
      current: Math.max(0, effectiveMax - (live?.damage ?? 0)),
      damage: live?.damage ?? 0,
      temp: live?.tempHp ?? 0,
      tempMax,
      hitDice,
      levels: hitPointLevels(build, dieForClass(collected)),
    },
    ac,
    initiative,
    speed,
    senses,
    resources,
    actions,
    effects,
    spellcasting,
    inventory: items,
    currency: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0, ...accounts.find((a) => a.default)!.coins } as Record<string, number>,
    accounts,
    carried: { weight: round2(carriedWeight), capacity: strScore * 15 },
    features,
    elements,
    pendingChoices,
    originAsi: collected.originAsi,
    status,
    diagnostics,
  };
}

// ---------------------------------------------------------------------------
// Base values for computed stat paths
// ---------------------------------------------------------------------------

function row(source: string, sourceName: string, value: number | string, op: Contribution["op"] = "base"): Contribution {
  return { source, sourceName, op, value, applied: true };
}

function baseFor(
  path: string,
  proficiency: ProficiencyLevel,
  engine: StatEngine,
  build: BuildFile,
  collected: CollectResult,
  totalLevel: number,
  content: ContentIndex,
): { value: number; rows: Contribution[] } | undefined {
  if (path === "proficiencyBonus") {
    const value = proficiencyBonusFor(totalLevel);
    return { value, rows: [row("rules", `Level ${totalLevel || 1}`, value)] };
  }

  const score = path.match(/^abilities\.(str|dex|con|int|wis|cha)\.score$/);
  if (score) {
    const ability = score[1] as Ability;
    const value = build.abilities?.base?.[ability] ?? 10;
    return { value, rows: [row("build", methodLabel(build), value)] };
  }

  const saveOrCheck = path.match(/^(saves|checks)\.(str|dex|con|int|wis|cha)$/);
  if (saveOrCheck) {
    const ability = saveOrCheck[2] as Ability;
    return abilityWithProficiency(engine, ability, proficiency, `${ability.toUpperCase()} modifier`);
  }

  if (path.startsWith("skills.")) {
    const key = path.slice("skills.".length);
    const ability = content.skillAbility(key);
    if (!ability) return undefined;
    return abilityWithProficiency(engine, ability, proficiency, `${ability.toUpperCase()} modifier`);
  }

  if (path === "initiative") {
    return abilityWithProficiency(engine, "dex", proficiency, "DEX modifier");
  }

  if (path === "ac") {
    // Unarmoured: 10 + DEX. Armour and Unarmored Defense add `base` candidates that
    // compete with this one, which is why it goes in as a base rather than an add.
    const dex = engine.abilityMod("dex");
    return {
      value: 10 + dex,
      rows: [row("rules", "Unarmoured", 10), row("rules", "DEX modifier", dex, "add")],
    };
  }

  if (path === "hp.max") return hitPointBase(build, collected, engine);

  const spellcasting = path.match(/^spellcasting\.(.+)\.(dc|attack)$/);
  if (spellcasting) {
    const [, classRef, which] = spellcasting;
    const cls = content.classByRef(classRef, (id) => collected.classLevels.some((c) => c.id === id));
    const sc = (cls as ClassElement | undefined)?.spellcasting;
    if (!cls || !sc) return undefined;
    const mod = engine.abilityMod(sc.ability);
    const prof = engine.get("proficiencyBonus").value;
    const rows = [
      row("rules", which === "dc" ? "Base DC" : "Proficiency bonus", which === "dc" ? 8 : prof),
      row(cls.id, `${sc.ability.toUpperCase()} modifier`, mod, "add"),
    ];
    if (which === "dc") rows.push(row("rules", "Proficiency bonus", prof, "add"));
    return { value: (which === "dc" ? 8 + prof : prof) + mod, rows };
  }

  return undefined;
}

function abilityWithProficiency(
  engine: StatEngine,
  ability: Ability,
  proficiency: ProficiencyLevel,
  label: string,
): { value: number; rows: Contribution[] } {
  const mod = engine.abilityMod(ability);
  const rows = [row("rules", label, mod)];
  let value = mod;
  if (proficiency !== "none") {
    const prof = Math.floor(engine.get("proficiencyBonus").value * proficiencyMultiplier(proficiency));
    value += prof;
    rows.push(row("rules", proficiencyLabel(proficiency), prof, "add"));
  }
  return { value, rows };
}

function proficiencyLabel(level: ProficiencyLevel): string {
  switch (level) {
    case "half":
      return "Half proficiency";
    case "expertise":
      return "Expertise";
    default:
      return "Proficiency bonus";
  }
}

function methodLabel(build: BuildFile): string {
  switch (build.abilities?.method) {
    case "point-buy":
      return "Point buy";
    case "standard-array":
      return "Standard array";
    case "rolled":
      return "Rolled";
    default:
      return "Base score";
  }
}

/**
 * Hit points: the die's maximum at first level, then each level's recorded choice,
 * plus the CON modifier per level. Never less than one per level.
 */
function hitPointBase(
  build: BuildFile,
  collected: CollectResult,
  engine: StatEngine,
): { value: number; rows: Contribution[] } {
  const con = engine.abilityMod("con");
  const dieOf = dieForClass(collected);
  const rows: Contribution[] = [];
  const perClass = new Map<string, { name: string; total: number; levels: number }>();
  let total = 0;

  hitPointLevels(build, dieOf).forEach((level) => {
    const cls = collected.classLevels.find((c) => c.id === level.class)?.element as ClassElement | undefined;
    const gained = Math.max(1, level.value + con);
    total += gained;
    const bucket = perClass.get(level.class ?? "?") ?? {
      name: cls?.name ?? level.class ?? "Unknown class",
      total: 0,
      levels: 0,
    };
    bucket.total += gained;
    bucket.levels += 1;
    perClass.set(level.class ?? "?", bucket);
  });

  for (const [id, bucket] of perClass)
    rows.push(
      row(
        id,
        `${bucket.name} ${bucket.levels === 1 ? "level 1" : `levels 1-${bucket.levels}`} (CON ${signed(con)})`,
        bucket.total,
      ),
    );

  return { value: total, rows };
}

function dieForClass(collected: CollectResult): (classId: string) => string {
  return (classId) => {
    const cls = collected.classLevels.find((c) => c.id === classId)?.element as ClassElement | undefined;
    return String(cls?.hitDie ?? "d8");
  };
}

// ---------------------------------------------------------------------------
// Resources, actions, effects
// ---------------------------------------------------------------------------

/** Resource keys are namespaced by their owning element unless already namespaced. */
export function resourceKey(def: ResourceDef, from: PartSource): string {
  return def.id.includes(":") ? def.id : `${from.element.id}:${def.id}`;
}

function resolveResources(
  collected: CollectResult,
  engine: StatEngine,
  spent: Record<string, number>,
  content: ContentIndex,
): ResolvedResource[] {
  const byKey = new Map<string, ResolvedResource>();
  for (const { def, from } of collected.resources) {
    const key = resourceKey(def, from);
    const { value, error } = tryEvaluate(def.max, engine.ctx, 0);
    if (error)
      engine.diagnostics.push({
        severity: "warning",
        code: "expression-error",
        message: `resource "${def.name || def.id}" max: ${error}`,
        subject: from.element.id,
      });
    // An unlimited max (a table cell that says so) has no cap to spend against; anything
    // else that does not come out as a number is the expression error reported above.
    const unlimited = value === Infinity;
    const max = unlimited ? Infinity : Number.isNaN(value) ? 0 : Math.max(0, Math.floor(value));
    // Spent amounts above a new max are clamped, so a level-down can't leave a
    // resource reading -2 remaining. An unlimited resource is never spent.
    const used = unlimited ? 0 : Math.min(spent[key] ?? 0, max);
    // Unknown triggers were already reported by the validator; the rule is dropped.
    const recharge: ResolvedRecharge[] = (Array.isArray(def.recharge) ? def.recharge : [])
      .filter((rule) => (RECHARGE_TRIGGERS as readonly string[]).includes(rule.on))
      .map((rule) => ({
        on: rule.on,
        amount: rule.amount === "all" ? "all" : Math.max(0, Math.floor(tryEvaluate(rule.amount, engine.ctx, max).value)),
        ...(typeof rule.text === "string" ? { text: rule.text } : {}),
      }));
    const existing = byKey.get(key);
    if (existing && existing.max >= max) continue;
    byKey.set(key, {
      key,
      id: def.id,
      name: def.name || content.get(from.element.id)?.name || def.id,
      max,
      unlimited,
      spent: used,
      remaining: unlimited ? Infinity : Math.max(0, max - used),
      recharge,
      unit: def.unit,
      die: def.die,
      pin: def.pin,
      source: from.element.id,
      sourceName: from.element.name,
      notes: def.notes,
      rulesText: textOf(content, from.element),
      ...(def.provenance ? { provenance: def.provenance } : {}),
    });
  }
  return [...byKey.values()];
}

function resolveHitDice(
  collected: CollectResult,
  spent: Record<string, number>,
): ResolvedCharacter["hp"]["hitDice"] {
  const byDie = new Map<string, { max: number; classes: string[] }>();
  for (const cls of collected.classLevels) {
    const die = String((cls.element as ClassElement).hitDie ?? "d8");
    const pool = byDie.get(die) ?? { max: 0, classes: [] };
    pool.max += cls.level;
    pool.classes.push(cls.element.name);
    byDie.set(die, pool);
  }
  return [...byDie.entries()]
    .sort((a, b) => maxForDie(b[0]) - maxForDie(a[0]))
    .map(([die, { max, classes }]) => {
      const used = Math.min(spent[die] ?? 0, max);
      return { die, max, spent: used, remaining: max - used, classes };
    });
}

function poolRules(resources: ResolvedResource[], plan: SpellPlan): PoolRule[] {
  const pools: PoolRule[] = resources.map((r) => ({
    key: canonicalPoolKey(r.key),
    max: r.max,
    recharge: r.recharge,
    unlimited: r.unlimited,
  }));
  // Spell slots are pools like any other: they recharge on a long rest, and pact
  // magic slots come back on a short one.
  plan.slotMaxes.forEach((max, i) => pools.push({ key: `slots.${i + 1}`, max, recharge: [{ on: "long-rest", amount: "all" }] }));
  if (plan.pact) pools.push({ key: "slots.pact", max: plan.pact.count, recharge: [{ on: "short-rest", amount: "all" }] });
  return pools;
}

function collectEffects(collected: CollectResult): { def: EffectDef; from: PartSource }[] {
  const seen = new Set<string>();
  const out: { def: EffectDef; from: PartSource }[] = [];
  for (const { def, from } of collected.effects) {
    if (seen.has(def.id)) continue;
    seen.add(def.id);
    out.push({ def, from });
  }
  return out;
}

function resolveEffects(defs: { def: EffectDef; from: PartSource }[], live?: LiveState): ResolvedEffect[] {
  const active = new Map((live?.effects ?? []).map((e) => [e.effect, e]));
  return defs.map(({ def, from }) => ({
    id: def.id,
    name: def.name,
    duration: def.duration,
    concentration: def.concentration,
    active: active.has(def.id),
    since: active.get(def.id)?.since,
    modifiers: def.modifiers ?? [],
    text: def.text,
    notes: def.notes,
    source: from.element.id,
    sourceName: from.element.name,
    definition: def,
  }));
}

function resolveActions(
  collected: CollectResult,
  engine: StatEngine,
  resources: ResolvedResource[],
  spellcasting: ResolvedSpellcasting | undefined,
  hitDicePools: ResolvedCharacter["hp"]["hitDice"],
  live: LiveState | undefined,
  content: ContentIndex,
  diagnostics: Diagnostic[],
): ResolvedAction[] {
  const out = resolveActionParts(collected.actions, engine, resources, spellcasting, hitDicePools, live, content, diagnostics);
  return withoutBarePoolButtons(out, resources);
}

/**
 * What a spell does when it is cast, for the spells panel: each spell's own `actions`
 * part resolved against the class it is cast as, so its save DC, attack bonus and healing
 * are that class's. These are not in the character's action list, which is for what a
 * feature grants; a spell is cast from the spell list.
 */
function resolveSpellActions(
  spellcasting: ResolvedSpellcasting,
  engine: StatEngine,
  resources: ResolvedResource[],
  hitDicePools: ResolvedCharacter["hp"]["hitDice"],
  live: LiveState | undefined,
  content: ContentIndex,
  diagnostics: Diagnostic[],
): void {
  for (const spell of spellcasting.spells) {
    const defs = (spell.element.actions ?? []) as ActionDef[];
    if (!defs.length) continue;
    const from: PartSource = { element: spell.element, class: spell.class };
    spell.actions = resolveActionParts(
      defs.map((def) => ({ def, from })), engine, resources, spellcasting, hitDicePools, live, content, diagnostics,
    );
  }
}

/**
 * The expressions an action's dice and bonuses read. `@spellcasting.mod` is the modifier
 * of the ability the action casts with, which is the class's for a spell and the ability
 * an innate grant chose for one the character has no class for: "1d8 + @spellcasting.mod"
 * is Cure Wounds for whoever is casting it.
 */
function actionContext(
  engine: StatEngine,
  from: PartSource,
  content: ContentIndex,
  spellcasting: ResolvedSpellcasting | undefined,
): ExprContext {
  const ability = castingClassOf(from, content, spellcasting)?.ability;
  if (!ability) return engine.ctx;
  return { ...engine.ctx, lookup: (path) => (path === "spellcasting.mod" ? engine.abilityMod(ability) : engine.ctx.lookup(path)) };
}

function resolveActionParts(
  parts: Part<ActionDef>[],
  engine: StatEngine,
  resources: ResolvedResource[],
  spellcasting: ResolvedSpellcasting | undefined,
  hitDicePools: ResolvedCharacter["hp"]["hitDice"],
  live: LiveState | undefined,
  content: ContentIndex,
  diagnostics: Diagnostic[],
): ResolvedAction[] {
  const out: ResolvedAction[] = [];
  for (const { def, from } of parts) {
    const ctx = actionContext(engine, from, content, spellcasting);
    const key = def.id.includes(":") ? def.id : `${from.element.id}:${def.id}`;
    const { resolvedCost, available, unavailableReason, deferred } = resolveCostLines(
      def.cost, def.name ?? def.id, from, engine, resources, spellcasting, hitDicePools, live, diagnostics,
    );

    const dice = (notation: string | undefined, what: string): { text: string } | undefined => {
      if (!notation) return undefined;
      const out = resolveDice(notation, ctx, deferred);
      if (out.error)
        diagnostics.push({
          severity: "warning",
          code: "expression-error",
          message: `action "${def.name ?? def.id}" ${what}: ${out.error}`,
          subject: from.element.id,
        });
      return out;
    };
    // The character-level tier replaces the action's own fields before anything is
    // substituted, so everything below reads the right ones.
    const tier = levelTier(def, engine.ctx.lookup("level") ?? 0);
    const fields = { damage: def.damage, heal: def.heal, count: def.count, targets: def.targets, ...tier };
    const damage = dice(fields.damage, "damage");
    const heal = dice(fields.heal, "heal");
    const duration = dice(def.duration, "duration");
    const resolveStep = (notation: string): string => dice(notation, "scaling")?.text ?? notation;
    const spellLevel = from.element.kind === "spell" && typeof from.element.spellLevel === "number" ? from.element.spellLevel : 0;
    const atSlot =
      def.scaling?.slot && spellLevel > 0
        ? slotLevels(
            { damage: damage?.text, heal: heal?.text, count: fields.count, targets: fields.targets },
            def.scaling.slot,
            spellLevel,
            resolveStep,
          )
        : undefined;
    const tiers = def.scaling?.level ? levelTiers(def, resolveStep) : undefined;
    if (!deferred.size)
      for (const field of ["damage", "heal", "duration"] as const)
        if (mentionsSpent(def[field]))
          diagnostics.push({
            severity: "warning",
            code: "expression-error",
            message: `action "${def.name ?? def.id}" ${field} uses @spent, but no cost of it is a chosen amount`,
            subject: from.element.id,
          });

    let save: ResolvedAction["save"];
    if (def.save) {
      const dc =
        def.save.dc !== undefined
          ? tryEvaluate(def.save.dc, engine.ctx, 0).value
          : defaultSaveDc(from, engine, content, spellcasting);
      save = { ability: def.save.ability, dc };
    }
    const attack = def.attack ? resolveAttack(def, from, engine, content, spellcasting, diagnostics) : undefined;

    out.push({
      key,
      id: def.id,
      name: def.name ?? from.element.name,
      activation: def.activation,
      cost: def.cost,
      resolvedCost,
      applies: def.applies,
      range: def.range,
      target: def.target,
      damage: fields.damage,
      damageResolved: damage?.text,
      damageType: def.damageType,
      heal: fields.heal,
      healResolved: heal?.text,
      durationResolved: duration?.text,
      save,
      attack,
      ...(fields.count !== undefined ? { count: fields.count } : {}),
      ...(def.countNoun !== undefined ? { countNoun: def.countNoun } : {}),
      ...(fields.targets !== undefined ? { targets: fields.targets } : {}),
      ...(atSlot ? { atSlot } : {}),
      ...(tiers ? { levelTiers: tiers } : {}),
      text: def.text,
      notes: def.notes,
      rulesText: textOf(content, from.element),
      source: from.element.id,
      sourceName: from.element.name,
      available,
      unavailableReason,
      definition: def satisfies ActionDef,
    });
  }
  return out;
}

/**
 * A feature that owns a pool often carries an action of its own that does nothing but
 * spend a use: 2014 Channel Divinity's "Use" beside Turn Undead and Preserve Life, which
 * are what the use is actually spent on. Where other actions spend that pool the bare one
 * is only a way to spend it without doing anything, so it is left out (it is named for
 * the feature, not for something done). With no other
 * spender it stays, and so does any action that does something of its own (Rage applies
 * an effect).
 */
function withoutBarePoolButtons(actions: ResolvedAction[], resources: ResolvedResource[]): ResolvedAction[] {
  const spenders = new Map<string, Set<string>>();
  for (const a of actions)
    for (const c of a.resolvedCost ?? []) {
      const set = spenders.get(c.key) ?? new Set<string>();
      set.add(a.key);
      spenders.set(c.key, set);
    }
  const bare = (a: ResolvedAction): boolean => {
    const d = a.definition;
    if (a.resolvedCost?.length !== 1 || typeof a.resolvedCost[0].amount !== "number") return false;
    if (d.applies || d.damage || d.heal || d.save || d.attack || d.duration || d.range || d.target || d.text) return false;
    const pool = resources.find((r) => r.key === a.resolvedCost![0].key);
    // The pool is its own feature's and the action is named for the feature rather than
    // for something it does, so it is that feature's button for the pool.
    return pool?.source === a.source && a.name === a.sourceName && Object.keys(d.cost ?? {}).length === 1;
  };
  return actions.filter((a) => {
    if (!bare(a)) return true;
    const others = [...(spenders.get(a.resolvedCost![0].key) ?? [])].filter((k) => k !== a.key);
    return others.length === 0;
  });
}

/**
 * An innate cast that spends another pool ("2 ki points to cast Burning Hands") resolves
 * its cost once the pools exist, exactly as an action does, so the sheet's cast button
 * spends through the same path.
 */
function resolveInnateCosts(
  spellcasting: ResolvedSpellcasting,
  collected: CollectResult,
  engine: StatEngine,
  resources: ResolvedResource[],
  hitDicePools: ResolvedCharacter["hp"]["hitDice"],
  live: LiveState | undefined,
  diagnostics: Diagnostic[],
): void {
  for (const spell of spellcasting.spells)
    for (const cast of spell.innate) {
      if (!cast.cost) continue;
      const from = collected.innate.find((i) => i.from.element.id === cast.source && i.def.spell === spell.id)?.from;
      if (!from) continue;
      const { resolvedCost, available, unavailableReason } = resolveCostLines(
        cast.cost, spell.name, from, engine, resources, spellcasting, hitDicePools, live, diagnostics,
      );
      cast.resolvedCost = resolvedCost;
      cast.available = available;
      if (unavailableReason) cast.unavailableReason = unavailableReason;
    }
}

/**
 * A cost resolved to pool keys: what an action or an innate cast spends, each line with the
 * pool's label and, for a chosen amount, its range. Unknown pools are a diagnostic and are
 * left out; with live state, a pool that cannot cover the line makes the thing unavailable.
 */
function resolveCostLines(
  cost: Cost | undefined,
  label: string,
  from: PartSource,
  engine: StatEngine,
  resources: ResolvedResource[],
  spellcasting: ResolvedSpellcasting | undefined,
  hitDicePools: ResolvedCharacter["hp"]["hitDice"],
  live: LiveState | undefined,
  diagnostics: Diagnostic[],
): { resolvedCost?: ResolvedCostLine[]; available: boolean; unavailableReason?: string; deferred: Set<string> } {
  const resolvedCost: ResolvedCostLine[] = [];
  let available = true;
  let unavailableReason: string | undefined;
  const deferred = new Set<string>();
  for (const [costKey, amount] of Object.entries(cost ?? {})) {
    const pool = resolvePoolKey(costKey, from, resources, spellcasting, hitDicePools);
    if (!pool) {
      diagnostics.push({
        severity: "warning",
        code: "unresolved-reference",
        message: `"${label}" costs "${costKey}", which is not a pool this character has`,
        subject: from.element.id,
      });
      continue;
    }
    const counted = pool.remaining !== undefined && Number.isFinite(pool.remaining);
    const range = typeof amount === "number" ? undefined : chosenRange(amount as Exclude<CostAmount, number>, pool.remaining, engine, label, from, diagnostics);
    const line: ResolvedCostLine = {
      key: pool.key,
      amount: range ? { min: range.min, max: range.max } : (amount as number),
      label: pool.label,
      ...(range && counted ? { remaining: pool.remaining } : {}),
      ...(range?.cap !== undefined ? { cap: range.cap } : {}),
    };
    if (typeof amount !== "number") deferred.add(SPENT_REF);
    resolvedCost.push(line);
    const need = typeof line.amount === "number" ? line.amount : line.amount.min;
    if (live && pool.remaining !== undefined && pool.remaining < need) {
      available = false;
      unavailableReason = `Not enough ${pool.label}`;
    }
  }
  return { resolvedCost: resolvedCost.length ? resolvedCost : undefined, available, unavailableReason, deferred };
}

/**
 * A chosen amount's range: `min`, up to the lesser of the content's cap and what the pool
 * has left. With no cap the pool's remainder is the whole limit, and an uncounted pool
 * (unlimited, or one the character cannot see) with no cap offers `min` alone.
 */
function chosenRange(
  amount: { min: Expr; max?: Expr },
  remaining: number | undefined,
  engine: StatEngine,
  label: string,
  from: PartSource,
  diagnostics: Diagnostic[],
): { min: number; max: number; cap?: number } {
  const read = (expr: Expr, what: string): number => {
    const out = tryEvaluate(expr, engine.ctx, 0);
    if (out.error)
      diagnostics.push({
        severity: "warning",
        code: "expression-error",
        message: `"${label}" cost ${what}: ${out.error}`,
        subject: from.element.id,
      });
    return Math.max(0, Math.floor(out.value));
  };
  const min = read(amount.min, "min");
  const cap = amount.max === undefined ? undefined : read(amount.max, "max");
  const left = remaining !== undefined && Number.isFinite(remaining) ? remaining : undefined;
  const max = cap !== undefined && left !== undefined ? Math.min(cap, left) : cap ?? left ?? min;
  return { min, max, ...(cap !== undefined ? { cap } : {}) };
}

/**
 * An action's own attack roll, assembled as a weapon's is. A weapon type takes Strength
 * or Dexterity unless the content says otherwise; a spell type takes the casting ability
 * the action's save would use, and the class's `spellcasting.<key>.attack` bonuses too.
 */
function resolveAttack(
  def: ActionDef,
  from: PartSource,
  engine: StatEngine,
  content: ContentIndex,
  spellcasting: ResolvedSpellcasting | undefined,
  diagnostics: Diagnostic[],
): ResolvedAttack {
  const type = def.attack!.type;
  const ranged = type.startsWith("ranged");
  const spell = type.endsWith("spell");
  const owner = spell ? castingClassOf(from, content, spellcasting) : undefined;
  const ability = def.attack!.ability ?? (spell ? owner?.ability : ranged ? "dex" : "str");
  const proficient = def.attack!.proficient ?? true;
  const extraPaths = [`attacks.${from.element.id}`];
  if (owner?.key) extraPaths.push(`spellcasting.${owner.key}.attack`);
  const stat = (path: string) => {
    const s = engine.get(path);
    // The class's spell attack stat has the modifier and proficiency as its base; only
    // what content adds on top is a part of its own here.
    return path.startsWith("spellcasting.") ? { ...s, value: s.value - s.base } : s;
  };
  const parts = ability
    ? attackRollParts({ ability, mod: engine.abilityMod(ability), proficient, proficiencyBonus: engine.get("proficiencyBonus").value, ranged, extraPaths, stat })
    : attackRollParts({ ability: "str", mod: 0, proficient, proficiencyBonus: engine.get("proficiencyBonus").value, ranged, extraPaths, stat }).slice(1);
  if (def.attack!.bonus !== undefined) {
    const out = tryEvaluate(def.attack!.bonus, engine.ctx, 0);
    if (out.error)
      diagnostics.push({
        severity: "warning",
        code: "expression-error",
        message: `action "${def.name ?? def.id}" attack bonus: ${out.error}`,
        subject: from.element.id,
      });
    if (out.value !== 0) parts.push({ label: "Bonus", amount: out.value });
  }
  return { type, ...(ability ? { ability } : {}), proficient, attackBonus: sumParts(parts), attackParts: parts };
}

/** The casting ability behind a part: its class's, or the ability an innate grant chose. */
function castingClassOf(
  from: PartSource,
  content: ContentIndex,
  spellcasting?: ResolvedSpellcasting,
): { ability: Ability; key?: string } | undefined {
  if (!from.class) {
    const innate = spellcasting?.spells.find((s) => s.id === from.element.id)?.innate.find((i) => i.ability !== undefined);
    return innate?.ability ? { ability: innate.ability } : undefined;
  }
  const cls = content.get(from.class);
  const sc = (cls as ClassElement | undefined)?.spellcasting;
  return cls && sc ? { ability: sc.ability, key: shortKey(cls) } : undefined;
}

/** The spell save DC of the class the action's element came from, when there is one. */
function defaultSaveDc(
  from: PartSource,
  engine: StatEngine,
  content: ContentIndex,
  spellcasting?: ResolvedSpellcasting,
): number {
  // A spell cast innately, with no class behind it, uses the ability that grant chose.
  const innate = from.class ? undefined : spellcasting?.spells.find((s) => s.id === from.element.id)?.innate.find((i) => i.dc !== undefined);
  if (innate?.dc !== undefined) return innate.dc;
  const classId = from.class;
  const cls = classId ? content.get(classId) : undefined;
  const sc = (cls as ClassElement | undefined)?.spellcasting;
  if (!cls || !sc) return 8 + engine.get("proficiencyBonus").value;
  return engine.get(`spellcasting.${shortKey(cls)}.dc`).value;
}

function resolvePoolKey(
  costKey: string,
  from: PartSource,
  resources: ResolvedResource[],
  spellcasting: ResolvedSpellcasting | undefined,
  hitDice: ResolvedCharacter["hp"]["hitDice"],
): { key: string; label: string; remaining?: number } | undefined {
  if (costKey === "pact" || costKey === "slots.pact")
    return { key: "pact", label: "pact slots", remaining: spellcasting?.pact?.remaining };
  if (costKey.startsWith("slots.")) {
    const level = Number(costKey.slice("slots.".length));
    const pool = spellcasting?.slots.find((s) => s.level === level);
    // A slot level the character can't reach is not a pool it has; the action is
    // listed but unaffordable rather than silently free.
    return { key: costKey, label: `level ${level} slots`, remaining: pool?.remaining ?? 0 };
  }
  if (costKey.startsWith("hitDice.")) {
    const die = costKey.slice("hitDice.".length);
    return {
      key: costKey,
      label: `${die} hit dice`,
      remaining: hitDice.find((h) => h.die === die)?.remaining,
    };
  }

  // Local ids resolve against the element that declared the cost first.
  const local = `${from.element.id}:${costKey}`;
  const match =
    resources.find((r) => r.key === local) ??
    resources.find((r) => r.key === costKey) ??
    resources.find((r) => r.key.endsWith(`:${costKey}`)) ??
    resources.find((r) => r.id === costKey);
  if (!match) return undefined;
  return { key: match.key, label: match.name, remaining: match.remaining };
}

// ---------------------------------------------------------------------------
// Choices
// ---------------------------------------------------------------------------

function makeRequirementContext(
  content: ContentIndex,
  engine: StatEngine,
  collected: CollectResult,
  totalLevel: number,
  classLevelOf: (ref: string) => number,
  sets: Record<string, SetStat>,
): RequirementContext {
  const proficiencies = new Set<string>();
  for (const [path, stat] of Object.entries(sets))
    if (path.startsWith("proficiencies")) for (const v of stat.values) proficiencies.add(v);
  for (const key of content.skillKeys())
    if (isProficient(engine.proficiencyFor(`skills.${key}`))) proficiencies.add(key);

  const anySpellcasting = collected.classLevels.some(
    (c) => (c.element as ClassElement).spellcasting && (c.element as ClassElement).spellcasting!.progression !== "none",
  );

  return {
    totalLevel,
    classLevel: classLevelOf,
    abilityScore: (ability) => engine.get(`abilities.${ability}.score`).value,
    has: (id) => collected.byId.has(id),
    hasTag: (tag, kind, except) =>
      [...collected.byId.values()].some(
        (c) => c.element.id !== except && (kind === undefined || c.element.kind === kind) && (c.element.tags ?? []).includes(tag),
      ),
    hasProficiency: (proficiency) => proficiencies.has(proficiency),
    isSpellcaster: anySpellcasting,
    nameOf: (id) => content.get(id)?.name,
  };
}

function resolveChoices(
  collected: CollectResult,
  content: ContentIndex,
  requirements: RequirementContext,
  options: ResolveOptions | undefined,
  diagnostics: Diagnostic[],
  inertPicks: ReadonlySet<string>,
): PendingChoice[] {
  const out: PendingChoice[] = [];
  for (const declared of collected.choices) {
    const { definition, owner } = declared;
    const matches = choiceOptions(content, definition);
    for (const missing of content.unresolvedIn(definition.from))
      diagnostics.push({
        severity: "warning",
        code: "unresolved-reference",
        message: `choice "${definition.id}" lists "${missing}", which is not loaded`,
        subject: owner.id,
      });

    const heldBy = heldElsewhere(collected, content, declared);
    const optionList: ChoiceOption[] = matches.map((element) => {
      const check = checkRequirement(element.requires, { ...requirements, candidate: element.id });
      return {
        id: element.id,
        name: element.name,
        kind: element.kind,
        source: element.source,
        abbreviation: content.abbreviation(element.source),
        page: element.page,
        text: textOf(content, element),
        fluff: typeof element.fluff === "string" ? element.fluff : undefined,
        tags: element.tags ?? [],
        allowed: check.met,
        warnings: check.reasons,
        heldBy: heldBy(element),
        element,
      };
    });

    // Expertise is a list of what the character can double, so an option it cannot back is
    // absent whatever the setting says. Options already doubled elsewhere stay, marked.
    const visible = optionList.filter(
      (o) => o.allowed || !(options?.enforceRequirements || o.kind === EXPERTISE_KIND),
    );
    const valid = new Set(visible.map((o) => o.id));
    const prefix = occurrencePrefix(definition.id, declared.scope, declared.levelIndex);
    const invalid = declared.chosen.filter((id, pick) => !valid.has(id) || inertPicks.has(prefix + pick));
    const gate = checkRequirement(definition.requires, requirements);

    for (const id of invalid)
      diagnostics.push({
        severity: "warning",
        code: "choice-invalid",
        message: `"${content.get(id)?.name ?? id}" is no longer a valid pick for ${definition.name ?? definition.id}`,
        subject: owner.id,
      });

    // Too many of one option. The picks are kept and the excess reported, like
    // any other pick that no longer fits: a hand-edited file is told what is
    // wrong with it rather than quietly obeyed or quietly rewritten.
    for (const [id, taken] of overCap(declared.chosen, definition)) {
      const cap = definition.maxPer as number;
      for (let i = cap; i < taken; i++) invalid.push(id);
      diagnostics.push({
        severity: "warning",
        code: "choice-invalid",
        message: `${definition.name ?? definition.id} takes "${
          content.get(id)?.name ?? id
        }" ${taken} times, and allows at most ${cap}`,
        subject: owner.id,
      });
    }

    out.push({
      id: definition.id,
      name: definition.name ?? defaultChoiceName(definition, content),
      count: definition.count,
      chosen: declared.chosen,
      invalid,
      options: visible,
      definition,
      source: owner.id,
      sourceName: owner.name,
      origin: declared.origin,
      scope: declared.scope,
      levelIndex: declared.levelIndex,
      level: declared.level,
      class: declared.class,
      complete: declared.chosen.length >= definition.count && invalid.length === 0,
      blocked: !gate.met,
      blockedReason: gate.met ? undefined : describeRequirement(definition.requires, requirements) || gate.reasons.join(", "),
    });
  }
  return out;
}

/**
 * Options taken more often than `maxPer` allows, with how many times each was
 * taken. Empty unless the choice declares a cap.
 */
function overCap(chosen: string[], definition: DeclaredChoice["definition"]): [string, number][] {
  if (typeof definition.maxPer !== "number") return [];
  const counts = new Map<string, number>();
  for (const id of chosen) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts].filter(([, taken]) => taken > definition.maxPer!);
}

function defaultChoiceName(definition: DeclaredChoice["definition"], content: ContentIndex): string {
  const kind = Array.isArray(definition.from.kind) ? definition.from.kind[0] : definition.from.kind;
  if (kind) return `Choose ${definition.count} ${content.kindLabel(kind, definition.count > 1).toLowerCase()}`;
  return `Choose ${definition.count}`;
}

// ---------------------------------------------------------------------------
// Spellcasting
// ---------------------------------------------------------------------------

function shortKey(cls: Element): string {
  return typeof cls.key === "string" ? cls.key : cls.id.split(":").pop() ?? cls.id;
}

/** Everything about spellcasting that depends on class levels alone. */
export interface SpellPlan {
  casting: { cls: Element; sc: Spellcasting; level: number; slotLevel: number }[];
  /** True when more than one class feeds the shared slot table (the multiclass rule). */
  shared: boolean;
  sharedLevel: number;
  /** Slot maxima for spell levels 1..9. */
  slotMaxes: number[];
  pact?: { level: number; count: number };
}

export function spellPlan(collected: CollectResult): SpellPlan {
  const found: { cls: Element; sc: Spellcasting; level: number }[] = [];
  for (const entry of collected.classLevels) {
    // A subclass can grant spellcasting its class doesn't have.
    const fromSubclass = entry.subclasses.find((s) => (s as SubclassElement).spellcasting);
    const sc =
      ((entry.element as ClassElement).spellcasting ??
        (fromSubclass as SubclassElement | undefined)?.spellcasting) || undefined;
    if (!sc || sc.progression === "none") continue;
    if (entry.level < (sc.startsAt ?? 1)) continue;
    found.push({ cls: entry.element, sc, level: entry.level });
  }

  const shared = found.filter((c) => c.sc.progression !== "pact").length > 1;
  let sharedLevel = 0;
  const casting = found.map((entry) => {
    const slotLevel = casterLevel(entry.sc.progression, entry.level, shared);
    if (entry.sc.progression !== "pact") sharedLevel += slotLevel;
    return { ...entry, slotLevel };
  });

  const warlock = casting.find((c) => c.sc.progression === "pact");
  return {
    casting,
    shared,
    sharedLevel,
    slotMaxes: slotsForCasterLevel(sharedLevel),
    pact: warlock ? pactSlots(warlock.level) : undefined,
  };
}

/**
 * The class's own figures at each class level it has passed through: the repertoire's size and
 * the highest spell level learnable, which is what `spell-reach.ts` works the reach out from.
 * The class's expressions are read as if the character were that level in the class, so a
 * `@table(bard, spells-known)` gives the table's earlier rows.
 *
 * The ceiling is the class's own slot table, never the multiclass one: a Wizard 3 / Cleric 5
 * casts from 4th-level slots but learns Wizard spells to 2nd level. A pact caster's is its pact
 * slot level. `maxSpellLevel` in the content overrides both.
 */
function learnSteps(
  cls: Element,
  sc: Spellcasting,
  level: number,
  ctx: ExprContext,
  content: ContentIndex,
  tableAt: (ref: string, column: string, level: number) => number | undefined,
): LearnStep[] {
  const total = sc.type === "known" ? sc.known : sc.type === "spellbook" ? sc.spellbook : undefined;
  // The class whose steps these are is a class the character has, so it is the preferred one.
  const mine = (ref: string): boolean => (content.classByRef(ref, (id) => id === cls.id)?.id ?? ref) === cls.id;
  return Array.from({ length: level }, (_, i) => {
    const l = i + 1;
    const at: ExprContext = {
      lookup: (path) => ctx.lookup(path),
      classLevel: (ref) => (mine(ref) ? l : ctx.classLevel(ref)),
      table: (ref, column) => (mine(ref) ? tableAt(ref, column, l) : ctx.table(ref, column)),
    };
    const read = (expr: Spellcasting["known"]): number | undefined =>
      expr === undefined ? undefined : tryEvaluate(expr, at, 0).value;
    const slotTop = (): number => {
      if (l < (sc.startsAt ?? 1)) return 0;
      if (sc.progression === "pact") return pactSlots(l)?.level ?? 0;
      return slotsForCasterLevel(casterLevel(sc.progression, l, false)).length;
    };
    return { total: read(total) ?? 0, ceiling: read(sc.maxSpellLevel) ?? slotTop() };
  });
}

function resolveSpellcasting(
  plan: SpellPlan,
  collected: CollectResult,
  engine: StatEngine,
  content: ContentIndex,
  spellsFile: SpellsFile | undefined,
  live: LiveState | undefined,
  diagnostics: Diagnostic[],
  tableAt: (ref: string, column: string, level: number) => number | undefined,
): ResolvedSpellcasting | undefined {
  const grantedSpells = collected.elements.filter((c) => c.element.kind === "spell");
  if (!plan.casting.length && !grantedSpells.length && !collected.innate.length && !spellsFile?.spells?.length)
    return undefined;

  const count = (expr: Spellcasting["prepared"]): number | undefined =>
    expr === undefined ? undefined : tryEvaluate(expr, engine.ctx, 0).value;
  const listAdditions = readListAdditions(collected, plan.casting.map((c) => c.cls.id), content, diagnostics);
  const classes: ResolvedSpellcastingClass[] = plan.casting.map(({ cls, sc, level, slotLevel }) => {
    const key = shortKey(cls);
    const steps = learnSteps(cls, sc, level, engine.ctx, content, tableAt);
    return {
      class: cls.id,
      name: cls.name,
      ability: sc.ability,
      progression: sc.progression,
      type: sc.type,
      list: sc.list,
      level,
      slotLevel,
      dc: engine.get(`spellcasting.${key}.dc`),
      attack: engine.get(`spellcasting.${key}.attack`),
      prepared: count(sc.prepared),
      known: count(sc.known),
      spellbook: count(sc.spellbook),
      cantrips: count(sc.cantrips),
      maxSpellLevel: steps[level - 1]?.ceiling ?? 0,
      steps,
      ...(sc.swap ? { swap: sc.swap } : {}),
      extraPicks: sc.extra ?? [],
      listAdditions: listAdditions.get(cls.id) ?? { spells: [], lists: [] },
    };
  });

  const slots: SlotPool[] = plan.slotMaxes.map((max, i) => {
    const level = i + 1;
    const spent = Math.min(live?.spent.slots?.[String(level)] ?? 0, max);
    return { level, max, spent, remaining: max - spent };
  });

  const pactInfo = plan.pact;
  const pact = pactInfo
    ? {
        level: pactInfo.level,
        max: pactInfo.count,
        spent: Math.min(live?.spent.slots?.["pact"] ?? 0, pactInfo.count),
        remaining: Math.max(0, pactInfo.count - Math.min(live?.spent.slots?.["pact"] ?? 0, pactInfo.count)),
      }
    : undefined;

  // Spells come from the spellbook plus anything the build granted outright.
  const spells: ResolvedSpell[] = [];
  const orphaned: ResolvedSpell[] = [];
  const classIds = new Set(classes.map((c) => c.class));
  const castingClasses = new Map(classes.map((c) => [c.class, c]));
  const seen = new Set<string>();

  const push = (
    element: Element,
    entry: ResolvedSpell["entry"],
    alwaysPrepared: boolean,
    classId?: string,
    innateOnly = false,
    learned?: { counts: boolean },
  ): void => {
    if (seen.has(element.id)) {
      // Already here, as a grant or another class's pick. The first stays the spell, and
      // its limits are unchanged, but this class casts it too.
      const first = [...spells, ...orphaned].find((s) => s.id === element.id);
      if (first && classId && first.class !== classId && classIds.has(classId) && !first.alsoClasses?.includes(classId))
        first.alsoClasses = [...(first.alsoClasses ?? []), classId];
      return;
    }
    seen.add(element.id);
    const spell = element as SpellElement;
    const resolved: ResolvedSpell = {
      id: element.id,
      name: element.name,
      spellLevel: typeof spell.spellLevel === "number" ? spell.spellLevel : 0,
      school: spell.school,
      castingTime: spell.castingTime,
      range: spell.range,
      components: spell.components,
      duration: spell.duration,
      concentration: spell.concentration,
      ritual: spell.ritual,
      text: typeof element.text === "string" ? element.text : undefined,
      higherLevels: spell.higherLevels,
      prepared: alwaysPrepared || entry.prepared === true,
      alwaysPrepared,
      extra: entry.extra === true,
      learned: learned !== undefined,
      free: learned !== undefined && !learned.counts,
      innate: [],
      innateOnly,
      class: classId,
      source: element.source,
      abbreviation: content.abbreviation(element.source),
      page: element.page,
      entry,
      element,
    };
    const fits = !classId || classIds.has(classId);
    if (!fits) orphaned.push(resolved);
    else spells.push(resolved);

    // Neither an extra spell nor a granted one was picked from the class's list, so the
    // list says nothing about it: oath, domain and circle spells are rarely on it, and
    // Magical Secrets exists to learn spells that are not.
    if (fits && classId && !resolved.extra && !alwaysPrepared && !innateOnly && !learned) {
      const cls = castingClasses.get(classId);
      if (cls && !onClassList(cls, element))
        diagnostics.push({
          severity: "warning",
          code: "spell-mismatch",
          message: `"${element.name}" is not on the ${content.get(classId)?.name ?? classId} spell list`,
          subject: element.id,
        });
    }
  };

  // A learned grant is a spell the character knows; whether it is prepared is still theirs
  // to say, so the spells file's entry for it, if any, is the one the resolved spell keeps.
  const filed = new Map((spellsFile?.spells ?? []).map((e) => [e.id, e]));
  for (const granted of grantedSpells) {
    const { element, spellGrant } = granted;
    if (spellGrant?.mode === "learned") {
      const entry = filed.get(element.id) ?? { id: element.id };
      push(element, entry, false, granted.class ?? entry.class, false, { counts: spellGrant.counts });
    } else push(element, { id: element.id, alwaysPrepared: true }, true, granted.class);
  }

  for (const entry of spellsFile?.spells ?? []) {
    const element = content.get(entry.id);
    if (!element) {
      diagnostics.push({
        severity: "warning",
        code: "unresolved-reference",
        message: `spell "${entry.id}" is not in any loaded source`,
        subject: entry.id,
      });
      continue;
    }
    push(element, entry, entry.alwaysPrepared === true, entry.class);
  }

  // Innate casts attach to the spell wherever it already is, or stand on their own.
  for (const { def, from } of collected.innate) {
    const element = content.get(def.spell);
    if (!element || element.kind !== "spell") {
      diagnostics.push({
        severity: "warning",
        code: "unresolved-reference",
        message: `innate spell "${def.spell}" is not a spell in any loaded source (given by ${from.element.name})`,
        subject: from.element.id,
      });
      continue;
    }
    // An innate cast belongs to no class's list, so a feature of a class that does not
    // cast (a monk's elemental discipline) still puts the spell on the sheet.
    push(element, { id: element.id }, false, from.class && classIds.has(from.class) ? from.class : undefined, true);
    const spell = [...spells, ...orphaned].find((s) => s.id === element.id);
    if (!spell) continue;
    const owner = classes.find((c) => c.class === from.class);
    const ability = def.ability ?? owner?.ability;
    const attack = ability ? engine.get("proficiencyBonus").value + engine.abilityMod(ability) : undefined;
    // A cast level below the spell's own is no cast level at all.
    const castAt = def.castAt !== undefined && def.castAt > spell.spellLevel && def.castAt <= 9 ? def.castAt : undefined;
    if (def.castAt !== undefined && def.castAt < spell.spellLevel)
      diagnostics.push({
        severity: "warning",
        code: "invalid-element",
        message: `${from.element.name} casts ${spell.name} at level ${def.castAt}, below its own level ${spell.spellLevel}; ignored`,
        subject: from.element.id,
      });
    spell.innate.push({
      source: from.element.id,
      sourceName: from.element.name,
      ability,
      ownAbility: def.ability !== undefined,
      class: from.class && classIds.has(from.class) ? from.class : undefined,
      dc: attack === undefined ? undefined : 8 + attack,
      attack,
      resource:
        def.uses === undefined || def.cost !== undefined
          ? undefined
          : resourceKey({ id: innatePoolId(def), name: "", max: 0, recharge: [] }, from),
      ...(def.cost ? { cost: def.cost } : {}),
      ...(castAt !== undefined ? { castAt } : {}),
      text: def.text,
      notes: def.notes,
    });
  }

  if (!classes.length && spells.length)
    diagnostics.push({
      severity: "warning",
      code: "spell-mismatch",
      message: "This character has spells but no spellcasting class",
      subject: "spells",
    });

  spells.sort((a, b) => a.spellLevel - b.spellLevel || a.name.localeCompare(b.name));

  diagnostics.push(...limitDiagnostics(classes, spells));
  return { classes, slots, pact, spells, orphaned, limits: spellLimits(classes, spells) };
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

function resolveInventory(collected: CollectResult, content: ContentIndex): ResolvedItem[] {
  const holders = new Set(collected.items.map(({ entry }) => entry.container).filter(Boolean));
  const weightOf = (id: string): number => {
    const w = (content.get(id) as ItemElement | undefined)?.weight;
    return typeof w === "number" ? w : 0;
  };
  return collected.items.map(({ entry, index, element }) => {
    const item = element as ItemElement;
    let weight = typeof item.weight === "number" ? item.weight : 0;
    // A pack's listed weight is the pack filled. Once its contents are unpacked into it they are
    // weighed as themselves, so the pack itself counts as what is left: the empty bag.
    if (item.contents?.length && holders.has(entry.uid))
      weight = Math.max(0, weight - item.contents.reduce((n, c) => n + weightOf(c.item) * (c.quantity ?? 1), 0));
    const { name, aside } = nameAside(element.name);
    return {
      entry,
      index,
      element,
      name: itemDisplayName(name),
      ...(aside ? { aside } : {}),
      quantity: entry.quantity ?? 1,
      equipped: entry.equipped === true,
      attuned: entry.attuned === true,
      weight: Math.round(weight * 100) / 100,
      value: typeof item.value === "number" ? item.value : 0,
      resolvedRef: !entry.item,
    };
  });
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function toResolved(
  element: Element,
  content: ContentIndex,
  collected?: { origin: string[]; level?: number; class?: string },
): ResolvedElement {
  return {
    id: element.id,
    kind: element.kind,
    name: element.name,
    source: element.source,
    abbreviation: content.abbreviation(element.source),
    page: element.page,
    text: textOf(content, element),
    fluff: typeof element.fluff === "string" ? element.fluff : undefined,
    tags: element.tags ?? [],
    level: collected?.level,
    class: collected?.class,
    origin: collected?.origin ?? [],
    element,
  };
}

function titleCase(key: string): string {
  return key
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function signed(n: number): string {
  return n >= 0 ? `+${n}` : String(n);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** The same unresolved reference can surface from several places; report it once. */
function dedupeDiagnostics(diagnostics: Diagnostic[]): void {
  const seen = new Set<string>();
  let write = 0;
  for (const d of diagnostics) {
    const key = `${d.severity}|${d.code}|${d.subject ?? ""}|${d.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    diagnostics[write++] = d;
  }
  diagnostics.length = write;
}

/** Situational annotations across every stat, for a single "conditional" panel. */
export function allAnnotations(character: ResolvedCharacter): { path: string; annotation: Annotation }[] {
  const out: { path: string; annotation: Annotation }[] = [];
  for (const [path, stat] of Object.entries(character.stats))
    for (const annotation of stat.annotations) out.push({ path, annotation });
  for (const [path, stat] of Object.entries(character.sets))
    for (const annotation of stat.annotations) out.push({ path, annotation });
  return out;
}

/**
 * What each casting class's list has gained, from every `spellListAdditions` part that
 * applied. A part with no `class` extends the class that owns it. These only widen what
 * can be chosen: nothing here puts a spell on the character.
 */
function readListAdditions(
  collected: CollectResult,
  casting: string[],
  content: ContentIndex,
  diagnostics: Diagnostic[],
): Map<string, ResolvedSpellcastingClass["listAdditions"]> {
  const out = new Map<string, ResolvedSpellcastingClass["listAdditions"]>();
  const add = (list: string[], item: string): void => {
    if (!list.includes(item)) list.push(item);
  };
  for (const { def, from } of collected.listAdditions) {
    const named = def.class ?? from.class;
    if (!named) {
      diagnostics.push({
        severity: "warning",
        code: "unknown-part",
        message: `${from.element.name} extends a spell list but names no class, and no class owns it`,
        subject: from.element.id,
      });
      continue;
    }
    // "any" is every class the character casts with, the set `spellcasting.all.dc` fans out
    // over; a class the character does not cast with has no list to grow, and the part waits.
    const targets = named === "any" ? casting : casting.includes(named) ? [named] : [];
    for (const target of targets) {
      const entry = out.get(target) ?? { spells: [], lists: [] };
      out.set(target, entry);
      for (const id of def.spells ?? []) {
        if (content.get(id)?.kind === "spell") add(entry.spells, id);
        else
          diagnostics.push({
            severity: "warning",
            code: "unresolved-reference",
            message: `"${id}" is not a spell in any loaded source (added to a list by ${from.element.name})`,
            subject: from.element.id,
          });
      }
      for (const id of def.fromClasses ?? []) {
        const tag = (content.get(id) as { spellcasting?: { list?: string } } | undefined)?.spellcasting?.list;
        if (tag) add(entry.lists, tag);
        else
          diagnostics.push({
            severity: "warning",
            code: "unresolved-reference",
            message: `"${id}" is not a class with a spell list in any loaded source (added to a list by ${from.element.name})`,
            subject: from.element.id,
          });
      }
    }
  }
  return out;
}
