/**
 * How each array in an element is patched (spec §3.3). One table, by field name and context,
 * so `parsePatch`, `applyPatches` and `diff` can't disagree.
 *
 * - **keyed**: elements are addressed by a field (`actions[rage]`), set or unset one by one.
 * - **set**: unordered unique values, patched by `include` / `exclude`, which commute.
 * - **atomic**: everything else, unknown arrays included, replaced whole by `set`.
 *
 * Patterns are matched against the chain of field names down to the array, brackets dropped:
 * `choices[x].from.tags` is `choices.from.tags`. A leading `levels.<n>` is stripped first,
 * because a level entry carries the same parts as the element. `*` matches one field and a
 * leading `**.` any prefix. The survey behind the list is `docs/reports/patch-array-survey.md`.
 */

import { canonicalJson } from "./hash";
import type { PathSegment } from "./path";

export type ArrayMode = { mode: "keyed"; keyField: "id" | "key" } | { mode: "set" } | { mode: "atomic" };

const BY_ID: ArrayMode = { mode: "keyed", keyField: "id" };
const BY_KEY: ArrayMode = { mode: "keyed", keyField: "key" };
const SET: ArrayMode = { mode: "set" };
const ATOMIC: ArrayMode = { mode: "atomic" };

/** First match wins. Anything that matches nothing is atomic. */
export const ARRAY_MODES: readonly (readonly [pattern: string, mode: ArrayMode])[] = [
  ["actions", BY_ID],
  ["effects", BY_ID],
  ["choices", BY_ID],
  ["resources", BY_ID],

  ["modifiers", BY_KEY],
  ["effects.modifiers", BY_KEY],
  ["equipment", BY_KEY],

  ["tags", SET],
  ["grants", SET],
  ["aliases", SET],
  ["primaryAbility", SET],
  ["weapon.properties", SET],
  ["**.from.tags", SET],
  ["**.from.allTags", SET],
  ["**.from.ids", SET],
  ["**.from.kind", SET],

  // Stated here for the reader; atomic is the default anyway. These are id-less object
  // arrays (or positional tables) with nothing stable to key a member by.
  ["requires.all", ATOMIC],
  ["requires.any", ATOMIC],
  ["multiclassRequires.all", ATOMIC],
  ["multiclassRequires.any", ATOMIC],
  ["resources.recharge", ATOMIC],
  ["innateSpells", ATOMIC],
  ["spellListAdditions", ATOMIC],
  ["contents", ATOMIC],
  ["spellcasting.extra", ATOMIC],
  ["**.from.anyOf", ATOMIC],
];

/** The mode of the array reached by these fields (the last one names the array). */
export function arrayModeOf(fields: readonly string[]): ArrayMode {
  let chain = fields;
  if (chain.length >= 2 && chain[0] === "levels" && /^\d+$/.test(chain[1])) chain = chain.slice(2);
  for (const [pattern, mode] of ARRAY_MODES) if (matches(pattern, chain)) return mode;
  return ATOMIC;
}

/** The mode of the array a path's last segment names. */
export function arrayModeAt(segments: readonly PathSegment[]): ArrayMode {
  return arrayModeOf(segments.map((s) => s.field));
}

/**
 * What makes two members of a set-like array the same member. A string, or an object's
 * string `id`, is its identity: `grants` mixes bare ids with `{ id, mode }` objects, and
 * `exclude: ["x"]` should take `{ id: "x", mode: "learned" }` out too. Anything else is its
 * canonical JSON. The prefixes keep the number 1 and the string "1" apart.
 */
export function setIdentity(v: unknown): string {
  if (typeof v === "string") return `s:${v}`;
  if (typeof v === "object" && v !== null && !Array.isArray(v) && typeof (v as { id?: unknown }).id === "string")
    return `s:${(v as { id: string }).id}`;
  return `j:${canonicalJson(v)}`;
}

/**
 * Objects patched whole, whose keys a path never descends into. An action's `cost` is keyed
 * by pool (`"slots.1": 1`), and pool keys contain `.`, which a path can't name.
 */
export const LEAF_OBJECTS: readonly string[] = ["**.cost"];

/** Whether the object these fields reach is a leaf: a path may end at it, never go inside. */
export function isLeafObject(fields: readonly string[]): boolean {
  return LEAF_OBJECTS.some((p) => matches(p, fields));
}

function matches(pattern: string, chain: readonly string[]): boolean {
  const anyPrefix = pattern.startsWith("**.");
  const parts = (anyPrefix ? pattern.slice(3) : pattern).split(".");
  if (anyPrefix ? chain.length < parts.length : chain.length !== parts.length) return false;
  const tail = chain.slice(chain.length - parts.length);
  return parts.every((p, i) => p === "*" || p === tail[i]);
}
