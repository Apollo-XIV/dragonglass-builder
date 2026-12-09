/**
 * The ops that turn one version of an entity into another (spec §3.5), with bases taken from
 * `before`. The law, tested property-style: applying `diff(before, after)` to `before` gives
 * `after`, as data (key order aside).
 *
 * Structural and array-mode aware, so a patch says as little as it can: leaf `set`/`unset`,
 * keyed arrays matched by id or key, set-like arrays as `include`/`exclude`, atomic arrays as
 * one `set`. Where the small form can't reproduce `after` exactly — a keyed array reordered, a
 * set-like array whose order isn't "kept, then added", a key no path can name — the diff
 * steps up and sets the enclosing value whole instead.
 */

import type { Element } from "../types";
import { arrayModeOf, isLeafObject, setIdentity } from "./array-modes";
import { hashValue, sameValue } from "./hash";
import { formatPath, isAddressableField, isAddressableKey, type PathSegment } from "./path";
import type { PatchOp } from "./types";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function diff(before: Element | undefined, after: Element | undefined, id: string): PatchOp[] {
  if (before === undefined && after === undefined) return [];
  if (after === undefined) return [{ op: "delete", id, base: hashValue(before) }];
  if (before === undefined) return [{ op: "put", id, value: clone(after), base: hashValue(undefined) }];
  if (sameValue(before, after)) return [];
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  if (before.id !== after.id || keys.some((k) => !isAddressableField(k)))
    return [{ op: "put", id, value: clone(after), base: hashValue(before) }];
  const ops: PatchOp[] = [];
  diffObject(before as Obj, after as Obj, [], id, ops);
  return ops;
}

function diffObject(before: Obj, after: Obj, at: PathSegment[], id: string, ops: PatchOp[]): void {
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (at.length === 0 && k === "id") continue;
    diffValue(before[k], after[k], [...at, { field: k }], id, ops);
  }
}

function diffValue(before: unknown, after: unknown, at: PathSegment[], id: string, ops: PatchOp[]): void {
  if (after === undefined && before === undefined) return;
  if (sameValue(before, after)) return;
  const path = formatPath(at);
  const setWhole = (): void => void ops.push({ op: "set", id, path, value: clone(after), base: hashValue(before) });
  if (after === undefined) {
    ops.push({ op: "unset", id, path, base: hashValue(before) });
    return;
  }
  if (before === undefined) return setWhole();

  if (isObj(before) && isObj(after)) {
    if (isLeafObject(at.map((s) => s.field))) return setWhole();
    const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
    if (keys.some((k) => !isAddressableField(k))) return setWhole();
    return diffObject(before, after, at, id, ops);
  }
  if (Array.isArray(before) && Array.isArray(after)) {
    const mode = arrayModeOf(at.map((s) => s.field));
    if (mode.mode === "keyed" && diffKeyed(before, after, at, mode.keyField, id, ops)) return;
    if (mode.mode === "set" && diffSet(before, after, at, id, ops)) return;
    return setWhole();
  }
  setWhole();
}

/** Keys of a keyed array, or undefined when some element can't be addressed by one. */
function keysOf(arr: unknown[], keyField: string): string[] | undefined {
  const keys: string[] = [];
  for (const e of arr) {
    const k = isObj(e) ? e[keyField] : undefined;
    if (typeof k !== "string" || !isAddressableKey(k) || keys.includes(k)) return undefined;
    keys.push(k);
  }
  return keys;
}

function diffKeyed(before: unknown[], after: unknown[], at: PathSegment[], keyField: string, id: string, ops: PatchOp[]): boolean {
  const bk = keysOf(before, keyField);
  const ak = keysOf(after, keyField);
  if (!bk || !ak) return false;
  // Applying keeps survivors in place and appends insertions; the after order must be that.
  const expected = [...bk.filter((k) => ak.includes(k)), ...ak.filter((k) => !bk.includes(k))];
  if (expected.join("\u0000") !== ak.join("\u0000")) return false;

  const last = at[at.length - 1];
  const parent = at.slice(0, -1);
  const pathOf = (k: string) => [...parent, { field: last.field, key: k }];
  const out: PatchOp[] = [];
  for (const [i, k] of bk.entries())
    if (!ak.includes(k)) out.push({ op: "unset", id, path: formatPath(pathOf(k)), base: hashValue(before[i]) });
  for (const [i, k] of ak.entries()) {
    const b = bk.indexOf(k);
    if (b < 0) out.push({ op: "set", id, path: formatPath(pathOf(k)), value: clone(after[i]), base: hashValue(undefined) });
    else diffElement(before[b] as Obj, after[i] as Obj, pathOf(k), keyField, id, out);
  }
  ops.push(...out);
  return true;
}

/** One keyed element against its later self. Its key field can't change (it is its address). */
function diffElement(before: Obj, after: Obj, at: PathSegment[], keyField: string, id: string, ops: PatchOp[]): void {
  if (sameValue(before, after)) return;
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  if (keys.some((k) => !isAddressableField(k))) {
    ops.push({ op: "set", id, path: formatPath(at), value: clone(after), base: hashValue(before) });
    return;
  }
  for (const k of keys) if (k !== keyField) diffValue(before[k], after[k], [...at, { field: k }], id, ops);
}

function diffSet(before: unknown[], after: unknown[], at: PathSegment[], id: string, ops: PatchOp[]): boolean {
  // Members are compared by identity (see setIdentity), as include and exclude compare them.
  const beforeIds = new Set(before.map(setIdentity));
  const afterIds = new Set(after.map(setIdentity));
  const excluded = dedupe(before.filter((v) => !afterIds.has(setIdentity(v))));
  const included = dedupe(after.filter((v) => !beforeIds.has(setIdentity(v))));
  // What applying would make: survivors in place, then the new values once each.
  const made = [...before.filter((v) => afterIds.has(setIdentity(v))), ...included];
  if (made.length !== after.length || !made.every((v, i) => sameValue(v, after[i]))) return false;
  const path = formatPath(at);
  if (excluded.length) ops.push({ op: "exclude", id, path, values: clone(excluded) });
  if (included.length) ops.push({ op: "include", id, path, values: clone(included) });
  return true;
}

function dedupe(values: unknown[]): unknown[] {
  const seen = new Set<string>();
  return values.filter((v) => {
    const k = setIdentity(v);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
