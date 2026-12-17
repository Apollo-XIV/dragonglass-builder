/**
 * What a section's Mechanics foldout draws (docs/specs/mechanics-foldout-spec.md,
 * "Compaction"): its parts as recipe rows, after four display-only rules, and its `levels` as a
 * ladder of tokens. The data stays flat; this changes what is drawn, never what is stored. Read
 * and edit mode draw the same result.
 *
 * 1. Merge: parts of one recipe with one `mergeKey` are one row.
 * 2. An action whose `cost` names a resource of this section is drawn under that resource.
 * 3. An effect an action `applies` is drawn under that action, its own modifiers under it.
 * 4. A resource exactly one action spends, with the same name, folds into that action's meta.
 *
 * A level part that repeats an earlier one with only its improving field changed is a linked
 * upgrade: it is listed on the original's row and drawn in the ladder as "1 → 2 uses".
 */

import { describeProvenance, isUnverified } from "../../content/provenance";
import { sameValue } from "../../patch/hash";
import type { ActionDef, EffectDef, Element, Expr, LevelEntry, PartProvenance, ResourceDef } from "../../types";
import { matchPart, recipeOrder, RECIPES } from "./index";
import { isRecord, LEVEL_ARRAYS, PART_ARRAYS, type AnyRecipe, type PartArray, type PartLoc, type PartRef, type RecipeCtx, type RecipeKey, type Summary } from "./types";
import { actionMeta, actionName } from "./use";
import { plain, plural } from "./words";

export interface Upgrade {
  level: number;
  ref: PartRef;
  from?: Expr;
  to: Expr;
  /** "1 → 2 uses". */
  change: string;
  /** Set when the copy is no bigger than what it improves on, so it never applies. */
  warning?: string;
}

export interface Row {
  /** Stable while the part stays where it is: the first part's place. */
  key: string;
  recipe: RecipeKey;
  icon: string;
  form: unknown;
  /** The parts the row stands for, in array order: several for a merged row. */
  refs: PartRef[];
  summary: Summary;
  /** The `when` text, in italics after the meta. */
  when?: string;
  /** The tooltip of the dashed marker, where a part hasn't been reviewed. */
  unreviewed?: string;
  children: Row[];
  /** A resource folded into this action's meta (rule 4). */
  folded?: { ref: PartRef; form: unknown };
  /** Copies of this mechanic at later levels that improve it. */
  upgrades: Upgrade[];
}

export type TokenKind = "feature" | "grant" | "mechanic" | "upgrade";

export interface Token {
  key: string;
  kind: TokenKind;
  icon: string;
  label: string;
  /** A feature or grant: the element it names. */
  id?: string;
  /** What editing the token edits: its own row, or for an upgrade, the original's. */
  row: Row;
  warning?: string;
}

export interface LadderLevel {
  level: number;
  tokens: Token[];
}

export interface Chip {
  recipe: RecipeKey;
  icon: string;
  /** "4 features", "6 spells", or a bare count beside the icon; the lone row's summary when it is one. */
  label: string;
}

export interface Compacted {
  always: Row[];
  ladder: LadderLevel[];
  chips: Chip[];
}

export function locKey(loc: PartLoc): string {
  return `${loc.level ?? "-"}:${loc.array}:${loc.index}${loc.effect !== undefined ? `:e${loc.effect}` : ""}`;
}

/** The part arrays of `owner`, an element or a level entry, as refs in array order. */
function refsIn(owner: Element | LevelEntry, level: number | undefined): PartRef[] {
  const out: PartRef[] = [];
  const arrays: readonly PartArray[] = level === undefined ? PART_ARRAYS : LEVEL_ARRAYS;
  for (const array of arrays) {
    const list = (owner as Record<string, unknown>)[array];
    if (!Array.isArray(list)) continue;
    list.forEach((part, index) => out.push({ array, index, ...(level !== undefined ? { level } : {}), part }));
  }
  return out;
}

/** The element's levels that are numbers, ascending. */
export function levelNumbers(element: Element): number[] {
  return Object.keys(element.levels ?? {})
    .map(Number)
    .filter((n) => Number.isInteger(n))
    .sort((a, b) => a - b);
}

interface Matched {
  ref: PartRef;
  recipe: AnyRecipe;
  form: unknown;
}

function provenanceOf(part: unknown): PartProvenance | undefined {
  return isRecord(part) && isRecord(part.provenance) ? (part.provenance as unknown as PartProvenance) : undefined;
}

function whenOf(part: unknown): string | undefined {
  return isRecord(part) && isRecord(part.when) && typeof part.when.text === "string" ? part.when.text : undefined;
}

function rowOf(items: Matched[], ctx: RecipeCtx): Row {
  const first = items[0]!;
  const r = first.recipe;
  const form = items.length > 1 && r.merge ? r.merge(items.map((m) => m.form)) : first.form;
  const unreviewed = items.map((m) => provenanceOf(m.ref.part)).find(isUnverified);
  const when = items.length === 1 ? whenOf(first.ref.part) : undefined;
  return {
    key: locKey(first.ref),
    recipe: r.key,
    icon: r.icon,
    form,
    refs: items.map((m) => m.ref),
    summary: r.summary(form, ctx),
    ...(when ? { when } : {}),
    ...(unreviewed ? { unreviewed: describeProvenance(unreviewed) } : {}),
    children: [],
    upgrades: [],
  };
}

const arrayOrder = (array: PartArray) => PART_ARRAYS.indexOf(array);

/** Recipe order, then array order: the order rows are drawn in. */
function byRecipeThenArray(a: Matched, b: Matched): number {
  return recipeOrder(a.recipe.key) - recipeOrder(b.recipe.key) || arrayOrder(a.ref.array) - arrayOrder(b.ref.array) || a.ref.index - b.ref.index;
}

/** Rule 1: one row per merge key, at its first part's place; everything else a row of its own. */
function mergeRows(items: Matched[], ctx: RecipeCtx): Row[] {
  const groups = new Map<string, Matched[]>();
  const order: Matched[][] = [];
  for (const m of [...items].sort(byRecipeThenArray)) {
    const key = m.recipe.mergeKey?.(m.form);
    const groupKey = key === undefined ? undefined : `${m.recipe.key}\u0000${key}`;
    const group = groupKey !== undefined ? groups.get(groupKey) : undefined;
    if (group) {
      group.push(m);
      continue;
    }
    const fresh = [m];
    if (groupKey !== undefined) groups.set(groupKey, fresh);
    order.push(fresh);
  }
  return order.map((group) => rowOf(group, ctx));
}

/** An effect's own modifiers, as rows under it. */
function effectChildren(effect: Matched, ctx: RecipeCtx): Row[] {
  if (effect.recipe.key !== "effect") return [];
  const modifiers = (effect.ref.part as EffectDef).modifiers ?? [];
  const items: Matched[] = modifiers.map((part, index) => {
    const ref: PartRef = { array: "modifiers", index, effect: effect.ref.index, ...(effect.ref.level !== undefined ? { level: effect.ref.level } : {}), part };
    return { ref, ...matchPart(ref, ctx) };
  });
  return mergeRows(items, ctx);
}

function costKeys(action: unknown): string[] {
  return isRecord(action) && isRecord(action.cost) ? Object.keys(action.cost) : [];
}

/**
 * The Always rows: merged, then nested by rules 2 to 4. Effects applied by no action, and
 * resources nothing spends, stay at the top.
 */
function alwaysRows(items: Matched[], ctx: RecipeCtx): Row[] {
  const rows = mergeRows(items, ctx);
  const of = (key: RecipeKey) => rows.filter((r) => r.recipe === key);
  const resources = of("resource");
  const actions = of("action");
  const effects = of("effect");

  // Rule 3's children first: every effect row carries its own modifiers.
  for (const e of effects) e.children = effectChildren({ ref: e.refs[0]!, recipe: RECIPES.find((r) => r.key === "effect")!, form: e.form }, ctx);

  // Rule 4: a resource exactly one action spends, sharing its name, folds into that action.
  const folded = new Set<Row>();
  for (const res of resources) {
    const def = res.refs[0]!.part as ResourceDef;
    const spenders = actions.filter((a) => costKeys(a.refs[0]!.part).includes(def.id));
    if (spenders.length !== 1) continue;
    const spender = spenders[0]!;
    const act = spender.refs[0]!.part as ActionDef;
    if (actionName(act, ctx).toLowerCase() !== def.name.toLowerCase()) continue;
    spender.folded = { ref: res.refs[0]!, form: res.form };
    spender.summary = { ...spender.summary, meta: actionMeta(act, def) };
    folded.add(res);
  }

  const nested = new Set<Row>(folded);
  // Rule 3: an effect under the action that applies it.
  for (const a of actions) {
    const applies = (a.refs[0]!.part as ActionDef).applies;
    const e = applies ? effects.find((x) => (x.refs[0]!.part as EffectDef).id === applies && !nested.has(x)) : undefined;
    if (!e) continue;
    a.children.push(e);
    nested.add(e);
  }
  // Rule 2: an action under the resource it spends, its name losing the resource's as a prefix.
  for (const a of actions) {
    if (a.folded) continue;
    const res = resources.find((r) => !folded.has(r) && costKeys(a.refs[0]!.part).includes((r.refs[0]!.part as ResourceDef).id));
    if (!res) continue;
    const prefix = `${(res.refs[0]!.part as ResourceDef).name}: `;
    if (a.summary.sentence.startsWith(prefix)) a.summary = { ...a.summary, sentence: a.summary.sentence.slice(prefix.length), short: a.summary.short.replace(prefix, "") };
    res.children.push(a);
    nested.add(a);
  }
  return rows.filter((r) => !nested.has(r));
}

/** The write a form makes, as one comparable value: what "differs only in the improving field" compares. */
function written(recipe: AnyRecipe, form: unknown, ctx: RecipeCtx): unknown {
  return recipe.write(form, ctx).map((w) => w.part);
}

const UPGRADE_WARNING = "Won't apply: the larger value already wins.";

/**
 * Finds the linked upgrades among the level parts: each is attached to the row of the mechanic
 * it improves (the chain's first), and left out of the rest of the ladder.
 */
function findUpgrades(alwaysItems: Matched[], levelItems: Matched[], ctx: RecipeCtx): Map<Matched, { head: Matched; upgrade: Upgrade }> {
  const out = new Map<Matched, { head: Matched; upgrade: Upgrade }>();
  /** By recipe and identity: the latest version seen so far, and the chain's head. */
  const latest = new Map<string, { item: Matched; head: Matched }>();
  const identity = (m: Matched) => {
    const id = m.recipe.upgrade?.identity(m.form);
    return id ? `${m.recipe.key}\u0000${id}` : undefined;
  };
  for (const m of alwaysItems) {
    const id = identity(m);
    if (id && !latest.has(id)) latest.set(id, { item: m, head: m });
  }
  const byLevel = [...levelItems].sort((a, b) => a.ref.level! - b.ref.level!);
  for (const m of byLevel) {
    const id = identity(m);
    if (!id) continue;
    const prev = latest.get(id);
    const rule = m.recipe.upgrade!;
    const to = rule.value(m.form);
    if (prev && prev.item.ref.level !== m.ref.level && to !== undefined && sameValue(written(m.recipe, rule.withValue(prev.item.form, to), ctx), written(m.recipe, m.form, ctx))) {
      const from = rule.value(prev.item.form);
      const smaller = typeof from === "number" && typeof to === "number" && to <= from;
      out.set(m, {
        head: prev.head,
        upgrade: { level: m.ref.level!, ref: m.ref, ...(from !== undefined ? { from } : {}), to, change: rule.change(from, to), ...(smaller ? { warning: UPGRADE_WARNING } : {}) },
      });
      latest.set(id, { item: m, head: prev.head });
    } else if (!prev) latest.set(id, { item: m, head: m });
  }
  return out;
}

/** What an upgrade token calls the mechanic: the resource's name, or what the number is. */
function upgradeSubject(row: Row): string {
  if (row.recipe === "resource") return (row.refs[0]!.part as ResourceDef).name;
  return plain(row.summary.sentence).replace(/^[+-]?\S+\s+to\s+/, "").replace(/\s+\d+\s*ft$/, "");
}

function matchAll(refs: PartRef[], ctx: RecipeCtx): Matched[] {
  return refs.map((ref) => ({ ref, ...matchPart(ref, ctx) }));
}

export function compactRows(element: Element, ctx: RecipeCtx): Compacted {
  const alwaysItems = matchAll(refsIn(element, undefined), ctx);
  const levels = levelNumbers(element);
  const levelItems = levels.flatMap((level) => matchAll(refsIn(element.levels![String(level)] ?? {}, level), ctx));
  const upgrades = findUpgrades(alwaysItems, levelItems, ctx);

  const always = alwaysRows(alwaysItems, ctx);
  const rowByRef = new Map<string, Row>();
  const index = (rows: Row[]) => {
    for (const r of rows) {
      for (const ref of r.refs) rowByRef.set(locKey(ref), r);
      if (r.folded) rowByRef.set(locKey(r.folded.ref), r);
      index(r.children);
    }
  };
  index(always);

  // Level rows are merged within their level; an upgrade's head may be one of them.
  const ladder: LadderLevel[] = [];
  const levelRows = new Map<number, Row[]>();
  for (const level of levels) {
    const items = levelItems.filter((m) => m.ref.level === level && !upgrades.has(m));
    const rows = mergeRows(items, ctx);
    for (const r of rows) for (const e of r.recipe === "effect" ? [r] : []) e.children = effectChildren({ ref: e.refs[0]!, recipe: RECIPES.find((x) => x.key === "effect")!, form: e.form }, ctx);
    index(rows);
    levelRows.set(level, rows);
  }

  const upgradeTokens = new Map<number, Token[]>();
  for (const [, { head, upgrade }] of upgrades) {
    const row = rowByRef.get(locKey(head.ref));
    if (!row) continue;
    row.upgrades.push(upgrade);
    const list = upgradeTokens.get(upgrade.level) ?? [];
    list.push({
      key: locKey(upgrade.ref),
      kind: "upgrade",
      icon: row.icon,
      label: `${upgradeSubject(row)} · ${upgrade.change}`,
      row,
      ...(upgrade.warning ? { warning: upgrade.warning } : {}),
    });
    upgradeTokens.set(upgrade.level, list);
  }
  for (const r of rowByRef.values()) r.upgrades.sort((a, b) => a.level - b.level);

  for (const level of levels) {
    const tokens: Token[] = (levelRows.get(level) ?? []).map((row) => {
      if (row.recipe === "feature" || row.recipe === "grant") {
        const id = (row.form as { id: string }).id;
        return { key: row.key, kind: row.recipe, icon: row.recipe === "grant" && ctx.kindOf(id) === "spell" ? "wand-sparkles" : row.icon, label: row.summary.short, id, row };
      }
      return { key: row.key, kind: "mechanic" as const, icon: row.icon, label: row.summary.short, row };
    });
    const all = [...tokens, ...(upgradeTokens.get(level) ?? [])].sort((a, b) => recipeOrder(a.row.recipe) - recipeOrder(b.row.recipe));
    if (all.length) ladder.push({ level, tokens: all });
  }

  return { always, ladder, chips: chipsFor(alwaysItems, levelItems.filter((m) => !upgrades.has(m)), always, ladder, ctx) };
}

/** The closed bar's chips: one per recipe present, in recipe order, or the lone row's summary when it is short. */
function chipsFor(alwaysItems: Matched[], levelItems: Matched[], always: Row[], ladder: LadderLevel[], ctx: RecipeCtx): Chip[] {
  const items = [...alwaysItems, ...levelItems];
  const lone = always.length === 1 && !always[0]!.children.length && !always[0]!.folded && !ladder.length ? always[0]! : undefined;
  if (lone && lone.summary.short.length <= 24) return [{ recipe: lone.recipe, icon: lone.icon, label: lone.summary.short }];

  const counts = new Map<RecipeKey, number>();
  let spells = 0;
  for (const m of items) {
    if (m.recipe.key === "grant" && ctx.kindOf((m.form as { id: string }).id) === "spell") spells++;
    else counts.set(m.recipe.key, (counts.get(m.recipe.key) ?? 0) + 1);
  }
  const chips: Chip[] = [];
  for (const r of RECIPES) {
    const n = counts.get(r.key);
    if (r.key === "feature" && n) chips.push({ recipe: r.key, icon: r.icon, label: plural(n, "feature") });
    else if (r.key === "grant") {
      if (spells) chips.push({ recipe: r.key, icon: "wand-sparkles", label: plural(spells, "spell") });
      if (n) chips.push({ recipe: r.key, icon: r.icon, label: plural(n, "grant") });
    } else if (n) chips.push({ recipe: r.key, icon: r.icon, label: String(n) });
  }
  return chips;
}

/** Every part a compaction draws, by its place: for checking that each appears exactly once. */
export function drawnRefs(compacted: Compacted): PartRef[] {
  const out: PartRef[] = [];
  const walk = (rows: Row[]) => {
    for (const r of rows) {
      out.push(...r.refs);
      if (r.folded) out.push(r.folded.ref);
      walk(r.children);
    }
  };
  walk(compacted.always);
  const seen = new Set<Row>();
  for (const level of compacted.ladder)
    for (const t of level.tokens) {
      if (t.kind === "upgrade") {
        const up = t.row.upgrades.find((u) => locKey(u.ref) === t.key);
        if (up) out.push(up.ref);
        continue;
      }
      if (seen.has(t.row)) continue;
      seen.add(t.row);
      walk([t.row]);
    }
  return out;
}
