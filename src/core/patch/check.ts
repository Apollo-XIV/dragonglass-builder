/**
 * The structural rules of one op, shared by `parsePatch` (which reports them against the
 * file) and `applyPatches` (which must cope with layers built in code, and reports them as
 * invalid ops). One function, so the two can't drift.
 */

import { arrayModeOf, isLeafObject } from "./array-modes";
import { HASH_PATTERN } from "./hash";
import { parsePath, type PathSegment } from "./path";
import { PATCH_OPS, type PatchOpName } from "./types";

export interface CheckedOp {
  op: PatchOpName;
  id: string;
  /** Parsed path, for the ops that have one. */
  segments?: PathSegment[];
}

export type OpCheck = { ok: true; checked: CheckedOp; warnings: string[] } | { ok: false; error: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function checkOp(raw: unknown): OpCheck {
  if (!isObject(raw)) return { ok: false, error: "an op must be an object" };
  const op = raw.op;
  if (typeof op !== "string" || !(PATCH_OPS as readonly string[]).includes(op))
    return { ok: false, error: `unknown op ${JSON.stringify(op)}; expected one of ${PATCH_OPS.join(", ")}` };
  const name = op as PatchOpName;
  if (typeof raw.id !== "string" || !raw.id) return { ok: false, error: `${name} needs an entity "id"` };
  const id = raw.id;
  const warnings: string[] = [];

  if (raw.base !== undefined) {
    if (name === "include" || name === "exclude") return { ok: false, error: `${name} carries no base: it commutes` };
    if (typeof raw.base !== "string" || !HASH_PATTERN.test(raw.base))
      return { ok: false, error: `base ${JSON.stringify(raw.base)} isn't a hash like "h:3f9a1c0b2d4e"` };
  }
  if (raw.by !== undefined && typeof raw.by !== "string") return { ok: false, error: `"by" must be a string` };
  if (raw.note !== undefined && typeof raw.note !== "string") return { ok: false, error: `"note" must be a string` };
  if (raw.origin !== undefined) {
    const o = raw.origin;
    if (!isObject(o) || typeof o.source !== "string" || typeof o.version !== "string")
      return { ok: false, error: `"origin" must be { source, version }, both strings` };
  }

  if (name === "put") {
    const v = raw.value;
    if (!isObject(v)) return { ok: false, error: "put needs a whole element as its value" };
    for (const f of ["id", "kind", "name", "source"])
      if (typeof v[f] !== "string" || !v[f]) return { ok: false, error: `put's element is missing "${f}"` };
    if (v.id !== id) return { ok: false, error: `put's element has id "${String(v.id)}", not "${id}"` };
    if (raw.path !== undefined) return { ok: false, error: "put targets the whole entity and takes no path" };
    return { ok: true, checked: { op: name, id }, warnings };
  }
  if (name === "delete") {
    if (raw.path !== undefined) return { ok: false, error: "delete targets the whole entity and takes no path" };
    return { ok: true, checked: { op: name, id }, warnings };
  }

  if (typeof raw.path !== "string") return { ok: false, error: `${name} needs a "path"` };
  const parsed = parsePath(raw.path);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const segments = parsed.segments;
  const pathError = checkBrackets(segments);
  if (pathError) return { ok: false, error: pathError };
  const last = segments[segments.length - 1];

  if (name === "set" || name === "unset") {
    if (name === "set" && !("value" in raw)) return { ok: false, error: `set needs a "value"` };
    if (raw.base === undefined) warnings.push(`${name} has no base, so it can never be reported stale`);
    if (name === "set" && last.key !== undefined) {
      const mode = arrayModeOf(segments.map((s) => s.field));
      const keyField = mode.mode === "keyed" ? mode.keyField : "id";
      const v = raw.value;
      if (!isObject(v)) return { ok: false, error: `a keyed element must be an object, at "${raw.path}"` };
      if (v[keyField] !== undefined && v[keyField] !== last.key)
        return { ok: false, error: `the element's ${keyField} "${String(v[keyField])}" doesn't match "${last.key}" in its path` };
    }
    return { ok: true, checked: { op: name, id, segments }, warnings };
  }

  // include / exclude
  if (!Array.isArray(raw.values)) return { ok: false, error: `${name} needs "values", an array` };
  if (last.key !== undefined) return { ok: false, error: `${name} targets a set-like array, not an element of one` };
  const mode = arrayModeOf(segments.map((s) => s.field));
  if (mode.mode !== "set")
    return { ok: false, error: `${name} needs a set-like array; "${raw.path}" is ${mode.mode === "keyed" ? "keyed" : "atomic"}` };
  return { ok: true, checked: { op: name, id, segments }, warnings };
}

/** Brackets may only select from a keyed array, and a path never goes inside a leaf object. */
export function checkBrackets(segments: readonly PathSegment[]): string | undefined {
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (i < segments.length - 1 && s.key === undefined && isLeafObject(segments.slice(0, i + 1).map((x) => x.field)))
      return `"${s.field}" is patched whole; the path must end at it`;
    if (s.key === undefined) continue;
    const mode = arrayModeOf(segments.slice(0, i + 1).map((x) => x.field));
    if (mode.mode !== "keyed")
      return `"${s.field}" is ${mode.mode === "set" ? "a set-like" : "an atomic"} array and can't be indexed; set it whole${mode.mode === "set" ? " or use include/exclude" : ""}`;
  }
  return undefined;
}
