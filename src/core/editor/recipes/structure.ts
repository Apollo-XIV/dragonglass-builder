/**
 * The Structure recipes: a feature (a section of this page), a grant of anything else, and a
 * choice that no more specific recipe reads.
 */

import type { ChoiceDef, Filter, Grant, SpellGrantMode } from "../../types";
import { isRecord, restOf, type PartRef, type Recipe, type RecipeCtx } from "./types";
import { capitalise, joinWords, plural } from "./words";

// -- feature and grant --------------------------------------------------------------------

export interface GrantForm {
  id: string;
  /** Written as `{ id, … }` rather than a bare id: it was one, or it has more to say. */
  object: boolean;
  mode?: SpellGrantMode;
  counts?: boolean;
  rest: Record<string, unknown>;
}

function grantForm(ref: PartRef): GrantForm | undefined {
  if (ref.array !== "grants") return undefined;
  const g = ref.part as Grant;
  if (typeof g === "string") return g ? { id: g, object: false, rest: {} } : undefined;
  if (!isRecord(g) || typeof g.id !== "string" || !g.id) return undefined;
  return {
    id: g.id,
    object: true,
    ...(g.mode !== undefined ? { mode: g.mode } : {}),
    ...(g.counts !== undefined ? { counts: g.counts } : {}),
    rest: restOf(g, ["id", "mode", "counts"]),
  };
}

function writeGrant(form: GrantForm): Grant {
  const extra = form.mode !== undefined || form.counts !== undefined || Object.keys(form.rest).length > 0;
  if (!form.object && !extra) return form.id;
  return { ...form.rest, id: form.id, ...(form.mode !== undefined ? { mode: form.mode } : {}), ...(form.counts !== undefined ? { counts: form.counts } : {}) };
}

function nameOrId(id: string, ctx: RecipeCtx): string {
  return ctx.nameOf(id) || id;
}

/** A grant of one of the page's own sections. Its form is the section's name and level, which the page edits. */
export const feature: Recipe<GrantForm> = {
  key: "feature",
  label: "Feature",
  icon: "scroll-text",
  group: "Structure",
  description: "A new section granted at a level",
  blank: () => ({ id: "", object: false, rest: {} }),
  match(ref, ctx) {
    const form = grantForm(ref);
    return form && ctx.isChild(form.id) ? form : undefined;
  },
  write: (form) => [{ array: "grants", part: writeGrant(form) }],
  summary: (form, ctx) => ({ sentence: `Feature: **${nameOrId(form.id, ctx)}**`, short: nameOrId(form.id, ctx) }),
  saves: () => "Saved as a new section of this page, and a grant of it",
};

export const grant: Recipe<GrantForm> = {
  key: "grant",
  label: "Grant",
  icon: "link",
  group: "Structure",
  description: "An existing spell, feat or feature",
  blank: () => ({ id: "", object: false, rest: {} }),
  match(ref, ctx) {
    const form = grantForm(ref);
    return form && !ctx.isChild(form.id) ? form : undefined;
  },
  write: (form) => [{ array: "grants", part: writeGrant(form) }],
  summary(form, ctx) {
    const kind = ctx.kindOf(form.id);
    const name = nameOrId(form.id, ctx);
    const what = kind === "spell" ? "Spell" : kind ? ctx.kindLabel(kind) : "Grant";
    const meta = form.mode === "learned" ? (form.counts === false ? "learned, doesn't count" : "learned") : undefined;
    return { sentence: `${what}: **${name}**`, ...(meta ? { meta } : {}), short: name };
  },
  saves: (form) => (form.id ? `Saved as a grant of ${form.id}` : "Pick something to grant"),
};

// -- class table ------------------------------------------------------------------------------

export interface ClassTableForm {
  /** The new column's name; its key is the slug. */
  name: string;
}

/**
 * A column of the class's table (`tables`), which `@table(class, column)` reads. Like Feature it
 * writes no part: Add adds the column, and the table under the root is where its values are
 * typed. The foldout draws the table as one row of its own, so this claims no part.
 */
export const classTable: Recipe<ClassTableForm> = {
  key: "classTable",
  label: "Class table",
  icon: "table",
  group: "Structure",
  description: "A column of values by level, read by @table",
  blank: () => ({ name: "" }),
  match: () => undefined,
  write: () => [],
  summary: (form) => ({ sentence: `Class table column: **${form.name || "Untitled"}**`, short: form.name || "Class table" }),
  saves: (form) => (form.name.trim() ? `Saved as a column of this page's table, filled in under the title` : "Name the column"),
};

export function isSpellGrant(form: GrantForm, ctx: RecipeCtx): boolean {
  return ctx.kindOf(form.id) === "spell";
}

// -- choice ---------------------------------------------------------------------------------

/** The filters a choice form can say: a kind, with tags, or a list of ids. */
export interface SimpleFilter {
  kind?: string | string[];
  tags?: string[];
  ids?: string[];
}

const SIMPLE_FILTER_KEYS = ["kind", "tags", "ids"];

/** A filter that is a kind with optional tags, or a list of ids with an optional kind; undefined for anything else. */
export function simpleFilter(from: unknown): SimpleFilter | undefined {
  if (!isRecord(from) || Object.keys(from).some((k) => !SIMPLE_FILTER_KEYS.includes(k))) return undefined;
  const { kind, tags, ids } = from as Filter;
  const strings = (v: unknown) => Array.isArray(v) && v.every((x) => typeof x === "string");
  if (kind !== undefined && typeof kind !== "string" && !strings(kind)) return undefined;
  if (tags !== undefined && !strings(tags)) return undefined;
  if (ids !== undefined && !strings(ids)) return undefined;
  if (tags && ids) return undefined;
  if (kind === undefined && ids === undefined) return undefined;
  return { ...(kind !== undefined ? { kind } : {}), ...(tags ? { tags } : {}), ...(ids ? { ids } : {}) };
}

export interface ChoiceForm {
  count: number;
  from: SimpleFilter;
  repeatable?: boolean;
  /** Everything else: `id`, `name`, `mode`, `requires`… */
  rest: Record<string, unknown>;
}

/** A choice's form when its filter is simple; the specific recipes test `from` themselves. */
export function choiceForm(ref: PartRef): ChoiceForm | undefined {
  if (ref.array !== "choices" || !isRecord(ref.part)) return undefined;
  const c = ref.part as unknown as ChoiceDef;
  if (typeof c.count !== "number") return undefined;
  const from = simpleFilter(c.from);
  if (!from) return undefined;
  return { count: c.count, from, ...(c.repeatable !== undefined ? { repeatable: c.repeatable } : {}), rest: restOf(c, ["count", "from", "repeatable"]) };
}

export function writeChoice(form: ChoiceForm): ChoiceDef {
  return { id: "", ...form.rest, count: form.count, from: form.from, ...(form.repeatable !== undefined ? { repeatable: form.repeatable } : {}) } as ChoiceDef;
}

function kindsOf(from: SimpleFilter): string[] {
  return from.kind === undefined ? [] : Array.isArray(from.kind) ? from.kind : [from.kind];
}

/** "fighting style", "fighting styles", or the choice's name where it spans several kinds. */
function choiceNoun(form: ChoiceForm, ctx: RecipeCtx): string {
  const kinds = kindsOf(form.from);
  if (kinds.length === 1) return ctx.kindLabel(kinds[0]!, form.count !== 1).toLowerCase();
  return form.count === 1 ? "option" : "options";
}

export const choice: Recipe<ChoiceForm> = {
  key: "choice",
  label: "Choice",
  icon: "list-checks",
  group: "Structure",
  description: "Pick N from a list or a kind",
  blank: () => ({ count: 1, from: { kind: "feat" }, rest: { id: "" } }),
  match: (ref) => choiceForm(ref),
  write: (form) => [{ array: "choices", part: writeChoice(form) }],
  summary(form, ctx) {
    const name = typeof form.rest.name === "string" ? form.rest.name : undefined;
    const kinds = kindsOf(form.from);
    const what = kinds.length === 1 || !name ? `${form.count} ${choiceNoun(form, ctx)}` : `${form.count}: ${name}`;
    const meta: string[] = [];
    if (form.from.ids) meta.push(`from ${joinWords(form.from.ids.map((id) => ctx.nameOf(id) ?? id), "or")}`);
    if (form.from.tags?.length) meta.push(`tagged ${form.from.tags.join(", ")}`);
    if (form.repeatable) meta.push("repeatable");
    return { sentence: `Choose **${what}**`, ...(meta.length ? { meta: meta.join(" · ") } : {}), short: `Choose ${what}` };
  },
  saves(form, ctx) {
    const kinds = kindsOf(form.from);
    const from = form.from.ids
      ? `a list of ${plural(form.from.ids.length, "element")}`
      : kinds.length
        ? `the ${joinWords(kinds.map((k) => capitalise(ctx.kindLabel(k))), "or")} kind${kinds.length > 1 ? "s" : ""}`
        : "anything";
    return `Saved as a choice of ${form.count} from ${from}`;
  },
};
