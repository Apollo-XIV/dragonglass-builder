/**
 * Changing an element's parts from the Mechanics foldout (docs/specs/mechanics-foldout-spec.md,
 * "Editing" and "Ids, provenance and validation"): a form's Add or Save replaces the row's parts
 * with what the recipe writes, where the When field says, in one change. Delete, Duplicate, Mark
 * reviewed and a reorder are each one change too. All of it is pure, on whole elements.
 */

import { slugify, uniqueId } from "../../content/kind-template";
import { fillPartKeys, modifierKeyBase } from "../../content/part-keys";
import type { Element, Expr, LevelBasis, LevelEntry, PartProvenance } from "../../types";
import { settleLevelsBy } from "./levels";
import { isRecord, type AnyRecipe, type PartArray, type PartLoc, type PartRef, type PartWrite, type RecipeCtx } from "./types";

type Holder = Record<string, unknown>;

/** The object holding a loc's array: the element, a level entry, or an effect. */
function holderAt(element: Element, level: number | undefined, effect: number | undefined, create: boolean): Holder | undefined {
  let holder: Holder | undefined = element as unknown as Holder;
  if (level !== undefined) {
    const levels = (element.levels ??= {}) as Record<string, LevelEntry>;
    if (!levels[String(level)]) {
      if (!create) return undefined;
      levels[String(level)] = {};
    }
    holder = levels[String(level)] as Holder;
  }
  if (effect !== undefined) {
    const effects = holder.effects;
    const e = Array.isArray(effects) ? effects[effect] : undefined;
    holder = isRecord(e) ? e : undefined;
  }
  return holder;
}

function listAt(element: Element, loc: Pick<PartLoc, "array" | "level" | "effect">, create = false): unknown[] | undefined {
  const holder = holderAt(element, loc.level, loc.effect, create);
  if (!holder) return undefined;
  const list = holder[loc.array];
  if (Array.isArray(list)) return list;
  if (!create) return undefined;
  const fresh: unknown[] = [];
  holder[loc.array] = fresh;
  return fresh;
}

/** The part a loc points at, or undefined. */
export function partAt(element: Element, loc: PartLoc): unknown {
  return listAt(element, loc)?.[loc.index];
}

const containerKey = (level: number | undefined, array: PartArray, effect: number | undefined) => `${level ?? "-"}:${array}:${effect ?? "-"}`;

/** Drops arrays the change left empty, then level entries with nothing in them, then `levels`. */
function tidy(element: Element, touched: Iterable<{ level?: number; array: PartArray; effect?: number }>): void {
  for (const t of touched) {
    const holder = holderAt(element, t.level, t.effect, false);
    if (holder && Array.isArray(holder[t.array]) && !(holder[t.array] as unknown[]).length) delete holder[t.array];
  }
  if (!element.levels) return;
  for (const [level, entry] of Object.entries(element.levels)) if (!entry || !Object.keys(entry).length) delete element.levels[level];
  if (!Object.keys(element.levels).length) delete element.levels;
}

export interface Placement {
  /** Where writes without a level of their own go: absent for Always. */
  level?: number;
  /** For an effect's own modifiers: the effect's index in `effects` at `level`. */
  effect?: number;
}

/**
 * The element with the parts at `old` taken out and `writes` put in. A write takes the place of
 * the first part removed from its own array, so a form saved where it was stays where it was;
 * anything else is appended. Arrays and level entries left empty go, and `levelsBy` follows.
 */
export function replaceParts(element: Element, old: readonly PartLoc[], writes: readonly PartWrite[], at: Placement, basis: LevelBasis): Element {
  const next = structuredClone(element);
  const touched: { level?: number; array: PartArray; effect?: number }[] = [];
  const cursor = new Map<string, number>();

  const groups = new Map<string, PartLoc[]>();
  for (const loc of old) {
    const key = containerKey(loc.level, loc.array, loc.effect);
    groups.set(key, [...(groups.get(key) ?? []), loc]);
  }
  for (const [key, locs] of groups) {
    const list = listAt(next, locs[0]!);
    if (!list) continue;
    const indices = [...new Set(locs.map((l) => l.index))].sort((a, b) => b - a);
    for (const i of indices) if (i < list.length) list.splice(i, 1);
    cursor.set(key, Math.min(...indices, list.length));
    touched.push(locs[0]!);
  }

  for (const w of writes) {
    const level = w.level ?? at.level;
    const effect = w.level === undefined && w.array === "modifiers" ? at.effect : undefined;
    const list = listAt(next, { array: w.array, level, effect }, true);
    if (!list) continue;
    const key = containerKey(level, w.array, effect);
    const pos = cursor.get(key);
    if (pos === undefined) list.push(w.part);
    else {
      list.splice(Math.min(pos, list.length), 0, w.part);
      cursor.set(key, pos + 1);
    }
    touched.push({ ...(level !== undefined ? { level } : {}), array: w.array, ...(effect !== undefined ? { effect } : {}) });
  }

  tidy(next, touched);
  rekey(next);
  return settleLevelsBy(element, next, basis);
}

/** Modifier keys that no longer fit their target and op go, and every missing key is derived. */
function rekey(element: Element): void {
  const walk = (holder: Holder | undefined) => {
    if (!holder) return;
    for (const m of Array.isArray(holder.modifiers) ? holder.modifiers : [])
      if (isRecord(m) && typeof m.key === "string" && m.key !== modifierKeyBase(m) && !m.key.startsWith(`${modifierKeyBase(m)}.`)) delete m.key;
    for (const e of Array.isArray(holder.effects) ? holder.effects : []) if (isRecord(e)) walk(e);
  };
  walk(element as unknown as Holder);
  for (const entry of Object.values(element.levels ?? {})) walk(entry as Holder);
  fillPartKeys(element);
}

// -- ids ------------------------------------------------------------------------------------

/** The parts whose `id` the editor makes: from the element's id and the name for most, from the name alone for an action. */
const ID_ARRAYS: readonly PartArray[] = ["resources", "effects", "choices", "actions"];

function idsIn(element: Element | undefined, array: PartArray): Set<string> {
  const out = new Set<string>();
  if (!element) return out;
  const scan = (holder: Holder | undefined) => {
    for (const p of Array.isArray(holder?.[array]) ? (holder![array] as unknown[]) : []) if (isRecord(p) && typeof p.id === "string") out.add(p.id);
  };
  scan(element as unknown as Holder);
  for (const entry of Object.values(element.levels ?? {})) scan(entry as Holder);
  return out;
}

/** The id a new part of `array` named `name` is given in `element`. */
export function partIdFor(element: Element, array: PartArray, name: string, taken: ReadonlySet<string>): string {
  const slug = slugify(name) || array.replace(/s$/, "");
  const base = array === "actions" || !element.id ? slug : `${element.id}:${slug}`;
  return uniqueId(base, taken);
}

function nameOfPart(part: Holder, fallback: string): string {
  return typeof part.name === "string" && part.name ? part.name : fallback;
}

export interface IdChange {
  array: PartArray;
  from: string;
  to: string;
}

/**
 * Gives each written part in an id-bearing array its id. A part that is new, or not yet saved and
 * still following its name, takes the id its name makes; a saved part, or one given an id by hand,
 * keeps its own. Returns the writes and the ids that changed, which references follow.
 */
export function assignIds(
  element: Element,
  baseline: Element | undefined,
  old: readonly PartRef[],
  writes: readonly PartWrite[],
  fallbackName: string,
): { writes: PartWrite[]; changes: IdChange[] } {
  const changes: IdChange[] = [];
  const out = writes.map((w) => {
    if (!ID_ARRAYS.includes(w.array) || !isRecord(w.part)) return w;
    const part = w.part as Holder;
    const before = old.find((r) => r.array === w.array && r.effect === undefined && isRecord(r.part));
    const oldPart = before?.part as Holder | undefined;
    const oldId = typeof oldPart?.id === "string" ? oldPart.id : "";
    const saved = !!oldId && idsIn(baseline, w.array).has(oldId);
    const taken = idsIn(element, w.array);
    if (oldId) taken.delete(oldId);
    const following = !saved && (!oldId || oldId === partIdFor(element, w.array, nameOfPart(oldPart!, fallbackName), taken));
    const currentId = typeof part.id === "string" ? part.id : "";
    // A copy at another level (a linked upgrade) shares the original's id.
    if (w.level !== undefined && currentId) return w;
    // An id the form changed (typed in the JSON form) is pinned; a saved part keeps its own.
    if (currentId && currentId !== oldId) return w;
    if (!following && currentId) return w;
    const id = partIdFor(element, w.array, nameOfPart(part, fallbackName), taken);
    if (oldId && id !== oldId) changes.push({ array: w.array, from: oldId, to: id });
    return { ...w, part: { ...part, id } };
  });
  // Upgrade copies follow the original's new id.
  for (const c of changes)
    for (const [i, w] of out.entries()) if (w.array === c.array && w.level !== undefined && isRecord(w.part) && w.part.id === c.from) out[i] = { ...w, part: { ...w.part, id: c.to } };
  return { writes: out, changes };
}

/** References inside the element follow a part's new id: an action's cost for a resource, its `applies` for an effect. */
export function followIds(element: Element, changes: readonly IdChange[]): Element {
  if (!changes.length) return element;
  const next = structuredClone(element);
  const walk = (holder: Holder | undefined) => {
    for (const a of Array.isArray(holder?.actions) ? (holder!.actions as unknown[]) : []) {
      if (!isRecord(a)) continue;
      for (const c of changes) {
        if (c.array === "resources" && isRecord(a.cost) && c.from in a.cost) {
          const cost: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(a.cost)) cost[k === c.from ? c.to : k] = v;
          a.cost = cost;
        }
        if (c.array === "effects" && a.applies === c.from) a.applies = c.to;
      }
    }
  };
  walk(next as unknown as Holder);
  for (const entry of Object.values(next.levels ?? {})) walk(entry as Holder);
  return next;
}

// -- provenance -----------------------------------------------------------------------------

/** The arrays whose parts carry provenance. */
const PROVENANCE_ARRAYS: readonly PartArray[] = ["modifiers", "resources", "actions", "effects", "innateSpells", "spellListAdditions", "choices"];

export const HAND_REVIEWED: PartProvenance = { source: "hand", review: "reviewed" };

/** What a part is, for telling an edited part from a new one: a modifier's target and op, anything else's id. */
function identity(array: PartArray, part: unknown): string | undefined {
  if (!isRecord(part)) return typeof part === "string" ? part : undefined;
  if (array === "modifiers") return `${String(part.target)}\u0000${String(part.op)}`;
  return typeof part.id === "string" ? part.id : undefined;
}

/**
 * A person has now read what the form wrote: an edited part's review becomes "reviewed", its
 * source kept, and a new part is marked written by hand and reviewed.
 */
export function reviewWrites(old: readonly PartRef[], writes: readonly PartWrite[]): PartWrite[] {
  const known = new Set(old.map((r) => `${r.array}\u0000${identity(r.array, r.part)}`));
  return writes.map((w) => {
    if (!PROVENANCE_ARRAYS.includes(w.array) || !isRecord(w.part)) return w;
    const p = w.part.provenance;
    if (isRecord(p)) return { ...w, part: { ...w.part, provenance: { ...p, review: "reviewed" } } };
    if (known.has(`${w.array}\u0000${identity(w.array, w.part)}`)) return w;
    return { ...w, part: { ...w.part, provenance: { ...HAND_REVIEWED } } };
  });
}

/** Mark reviewed: only the review changes. */
export function markReviewed(element: Element, locs: readonly PartLoc[]): Element {
  const next = structuredClone(element);
  for (const loc of locs) {
    const part = partAt(next, loc);
    if (isRecord(part) && isRecord(part.provenance)) part.provenance = { ...part.provenance, review: "reviewed" };
  }
  return next;
}

// -- a form's Add or Save -------------------------------------------------------------------

export interface UpgradeEntry {
  level: number;
  value: Expr;
}

export interface CommitInput {
  element: Element;
  /** The element as last saved, which says whose ids are fixed. */
  baseline?: Element;
  recipe: AnyRecipe;
  form: unknown;
  ctx: RecipeCtx;
  /** The When field: absent for Always. */
  level?: number;
  /** For a modifier of an effect: the effect's index at `level`. */
  effect?: number;
  /** "Improves at higher levels". */
  upgrades?: readonly UpgradeEntry[];
  /** Other writes that go with the form's: a folded resource's. */
  extra?: readonly PartWrite[];
  /** Every part the row stood for, its upgrades and folded resource included; empty for Add. */
  old: readonly PartRef[];
  basis: LevelBasis;
}

/** What a recipe writes for a form and its upgrades, before ids and provenance. */
export function formWrites(recipe: AnyRecipe, form: unknown, ctx: RecipeCtx, upgrades: readonly UpgradeEntry[] = []): PartWrite[] {
  const rule = recipe.upgrade;
  let base = form;
  // A bonus's copies only stop stacking if they share a stack key.
  if (recipe.key === "bonus" && upgrades.length && isRecord(form) && form.stackKey === undefined) base = { ...form, stackKey: `${ctx.element.id}:${String(form.target)}` };
  const writes = recipe.write(base, ctx);
  if (rule) for (const u of upgrades) for (const w of recipe.write(rule.withValue(base, u.value), ctx)) writes.push({ ...w, level: u.level });
  // A field a form cleared is left out, not written as undefined.
  return writes.map((w) => ({ ...w, part: JSON.parse(JSON.stringify(w.part)) as unknown }));
}

/** The element after a form's Add or Save: one change, whatever the form wrote. */
export function commitForm(input: CommitInput): Element {
  const fallback = input.recipe.label.toLowerCase();
  const raw = [...formWrites(input.recipe, input.form, input.ctx, input.upgrades), ...(input.extra ?? [])];
  const { writes, changes } = assignIds(input.element, input.baseline, input.old, raw, fallback);
  const reviewed = reviewWrites(input.old, writes);
  const placed = replaceParts(input.element, input.old, reviewed, { ...(input.level !== undefined ? { level: input.level } : {}), ...(input.effect !== undefined ? { effect: input.effect } : {}) }, input.basis);
  return followIds(placed, changes);
}

/** Delete: every part of the row goes. */
export function removeParts(element: Element, old: readonly PartLoc[], basis: LevelBasis): Element {
  return replaceParts(element, old, [], {}, basis);
}

/** Duplicate: the row's parts again, after it, with new ids where ids matter. */
export function duplicateParts(element: Element, refs: readonly PartRef[], basis: LevelBasis): Element {
  let next = element;
  // Last first, so a copy put in never moves a part still to be copied.
  for (const ref of [...refs].sort((a, b) => b.index - a.index)) {
    let part = structuredClone(ref.part);
    if (isRecord(part) && ref.array === "modifiers") delete part.key;
    if (ID_ARRAYS.includes(ref.array) && isRecord(part)) {
      const name = typeof part.name === "string" ? `${part.name} (copy)` : undefined;
      const taken = idsIn(next, ref.array);
      part = { ...part, ...(name ? { name } : {}), id: partIdFor(next, ref.array, name ?? String(part.id ?? ref.array), taken) };
    }
    const list = listAt(next, ref);
    const at = { ...(ref.level !== undefined ? { level: ref.level } : {}), ...(ref.effect !== undefined ? { effect: ref.effect } : {}) };
    // Put back what is there, with the copy after it.
    next = replaceParts(next, [ref], [{ array: ref.array, part: list?.[ref.index] }, { array: ref.array, part }], at, basis);
  }
  return next;
}

/**
 * Reorder: `moving` (a row's parts, all in one array and level) goes before `before`'s first
 * part, or to the end. Other parts keep their order.
 */
export function moveParts(element: Element, moving: readonly PartLoc[], before: readonly PartLoc[] | undefined): Element {
  const first = moving[0];
  if (!first) return element;
  const next = structuredClone(element);
  const list = listAt(next, first);
  if (!list) return element;
  const indices = new Set(moving.map((l) => l.index));
  const parts = list.filter((_, i) => indices.has(i));
  const anchor = before?.length ? Math.min(...before.map((l) => l.index)) : undefined;
  const kept: unknown[] = [];
  let at = -1;
  list.forEach((p, i) => {
    if (i === anchor) at = kept.length;
    if (!indices.has(i)) kept.push(p);
  });
  if (anchor === undefined || at < 0) at = kept.length;
  kept.splice(at, 0, ...parts);
  list.splice(0, list.length, ...kept);
  return next;
}
