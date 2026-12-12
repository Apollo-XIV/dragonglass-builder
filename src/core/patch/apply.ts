/**
 * Applying patches (spec §3.4–3.6): the layers in order, over the merged sources, giving the
 * materialised overlay — the final state of every entity an op touched.
 *
 * Only the entities the ops name are looked at. Each is copied on first touch and the copy
 * is what later ops change, so the base content is never mutated and an untouched entity
 * costs nothing. Every op is checked structurally here as well as in `parsePatch`, because
 * layers can be built in code, and a broken op is reported rather than thrown.
 */

import type { Diagnostic, Element } from "../types";
import { arrayModeOf, setIdentity } from "./array-modes";
import { checkOp } from "./check";
import { hashValue } from "./hash";
import { formatPath, pathContains, type PathSegment } from "./path";
import {
  DELETED,
  isDeleted,
  type BlameEntry,
  type Deleted,
  type EntityLookup,
  type LayerReport,
  type OpRef,
  type OverlayResult,
  type PatchLayer,
  type PatchOp,
  type RejectedEntity,
} from "./types";

/**
 * What happens to an op whose `base` no longer matches (open question Q1). Applied and
 * flagged, so the user's last stated intent holds until they review it. Set to false to
 * skip stale ops until reviewed; nothing else needs to change.
 */
export const APPLY_STALE_OPS = true;

export interface ApplyOptions {
  /**
   * Validates an element on its own (`validateElement`'s diagnostics). When given, a `put`
   * value with an error is not applied, and an overlaid entity with an error is left out of
   * the overlay so the scope keeps the unpatched one (spec §3.6).
   */
  validate?: (el: Element) => Diagnostic[];
  /** Record each base-taking op's hash of what it found (`LayerReport.below`), for stamping. */
  hashBelow?: boolean;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T));
const hasError = (ds: Diagnostic[]) => ds.some((d) => d.severity === "error");

export function applyPatches(base: EntityLookup, layers: readonly PatchLayer[], options: ApplyOptions = {}): OverlayResult {
  const working = new Map<string, Element | Deleted>();
  /** Ids whose working value is our own copy, safe to change in place. */
  const owned = new Set<string>();
  const touchedBy = new Map<string, OpRef[]>();
  const blame = new BlameBook();
  const reports: LayerReport[] = [];
  const reportOf = new Map<string, LayerReport>();

  const current = (id: string): Element | undefined => {
    const v = working.has(id) ? working.get(id) : base(id);
    return v === undefined || isDeleted(v) ? undefined : v;
  };
  const draft = (id: string): Element => {
    if (!owned.has(id)) {
      working.set(id, clone(current(id)!));
      owned.add(id);
    }
    return working.get(id) as Element;
  };

  for (const layer of layers) {
    const r: LayerReport = { layer: layer.id, applied: [], stale: [], orphans: [], invalid: [], diagnostics: [] };
    reports.push(r);
    if (!reportOf.has(layer.id)) reportOf.set(layer.id, r);

    layer.patch.ops.forEach((raw, index) => {
      const ref: OpRef = { layer: layer.id, index };
      const describe = (message: string) => ({
        ...ref,
        op: (raw as PatchOp)?.op,
        id: (raw as PatchOp)?.id,
        ...((raw as { path?: string })?.path !== undefined ? { path: (raw as { path: string }).path } : {}),
        message,
      });
      const checked = checkOp(raw);
      if (!checked.ok) {
        r.invalid.push(describe(checked.error));
        return;
      }
      const op = raw as PatchOp;
      const entity = current(op.id);

      // Where the op lands, and what is there now (for the base hash).
      let below: unknown;
      let target: Located | undefined;
      if (op.op === "put") {
        if (options.validate) {
          const ds = options.validate(op.value);
          if (hasError(ds)) {
            r.invalid.push(describe("the element being put isn't valid on its own"));
            r.diagnostics.push({ ...ref, id: op.id, diagnostics: ds });
            return;
          }
        }
        below = entity;
      } else if (!entity) {
        r.orphans.push(describe(`no enabled source supplies "${op.id}"`));
        return;
      } else if (op.op === "delete") {
        below = entity;
      } else {
        const located = locate(entity, checked.checked.segments!);
        if (located.status !== "ok") {
          (located.status === "orphan" ? r.orphans : r.invalid).push(describe(located.message));
          return;
        }
        if ((op.op === "include" || op.op === "exclude") && located.value !== undefined && !Array.isArray(located.value)) {
          r.invalid.push(describe(`"${op.path}" isn't an array`));
          return;
        }
        below = located.value;
        target = located;
      }

      const takesBase = op.op !== "include" && op.op !== "exclude";
      if (takesBase && options.hashBelow) (r.below ??= {})[index] = hashValue(below);
      if (takesBase && op.base !== undefined) {
        const actual = r.below?.[index] ?? hashValue(below);
        if (actual !== op.base) {
          r.stale.push({ ...describe("what this op was written against has changed"), expected: op.base, actual, applied: APPLY_STALE_OPS });
          if (!APPLY_STALE_OPS) return;
        }
      }

      const path = op.op === "put" || op.op === "delete" ? "" : op.path;
      switch (op.op) {
        case "put":
          working.set(op.id, clone(op.value));
          owned.add(op.id);
          break;
        case "delete":
          working.set(op.id, DELETED);
          owned.delete(op.id);
          break;
        default:
          mutate(draft(op.id), checked.checked.segments!, op, target!);
      }
      r.applied.push(index);
      const touched = touchedBy.get(op.id) ?? [];
      touched.push(ref);
      touchedBy.set(op.id, touched);
      blame.record(op.id, path, ref, op.op === "include" || op.op === "exclude");
    });
  }

  const entities = new Map<string, Element | Deleted>();
  const rejected = new Map<string, RejectedEntity>();
  for (const [id, value] of working) {
    if (!isDeleted(value) && options.validate) {
      const diagnostics = options.validate(value);
      if (hasError(diagnostics)) {
        const ops = touchedBy.get(id) ?? [];
        rejected.set(id, { id, patched: value, diagnostics, ops });
        for (const ref of ops) reportOf.get(ref.layer)?.diagnostics.push({ ...ref, id, diagnostics });
        blame.forget(id);
        continue;
      }
    }
    entities.set(id, value);
  }
  return { entities, rejected, blame: blame.entries(), report: reports };
}

// ---------------------------------------------------------------------------
// Finding and changing a path
// ---------------------------------------------------------------------------

type Located =
  | { status: "ok"; value: unknown }
  | { status: "orphan" | "invalid"; message: string };

function keyFieldAt(segments: readonly PathSegment[], i: number): "id" | "key" {
  const mode = arrayModeOf(segments.slice(0, i + 1).map((s) => s.field));
  return mode.mode === "keyed" ? mode.keyField : "id";
}

/**
 * Walks to the container of the last segment. A missing plain object is fine (a `set` makes
 * it, an `unset` has nothing to do); a missing keyed element is an orphan, since an op can't
 * say what the rest of that element would be. With `create`, missing objects are made.
 */
function walk(
  root: Obj,
  segments: readonly PathSegment[],
  create: boolean,
): { status: "ok"; parent: Obj | undefined } | { status: "orphan" | "invalid"; message: string } {
  let cur: Obj | undefined = root;
  for (let i = 0; i < segments.length - 1; i++) {
    const s = segments[i];
    const here = formatPath(segments.slice(0, i + 1));
    if (cur === undefined) {
      if (s.key !== undefined) return { status: "orphan", message: `"${here}" isn't there` };
      continue;
    }
    const next: unknown = cur[s.field];
    if (s.key === undefined) {
      if (next === undefined) {
        if (create) cur = cur[s.field] = {};
        else cur = undefined;
      } else if (isObj(next)) cur = next;
      else return { status: "invalid", message: `"${here}" isn't an object` };
    } else {
      if (next === undefined) return { status: "orphan", message: `"${here}" isn't there: no ${s.field}` };
      if (!Array.isArray(next)) return { status: "invalid", message: `"${s.field}" isn't an array` };
      const keyField = keyFieldAt(segments, i);
      const found = next.find((e) => isObj(e) && e[keyField] === s.key);
      if (!isObj(found)) return { status: "orphan", message: `"${here}" isn't there` };
      cur = found;
    }
  }
  return { status: "ok", parent: cur };
}

function locate(entity: Element, segments: readonly PathSegment[]): Located {
  const w = walk(entity as Obj, segments, false);
  if (w.status !== "ok") return w;
  const last = segments[segments.length - 1];
  if (!w.parent) return { status: "ok", value: undefined };
  const v = w.parent[last.field];
  if (last.key === undefined) return { status: "ok", value: v };
  if (v === undefined) return { status: "ok", value: undefined };
  if (!Array.isArray(v)) return { status: "invalid", message: `"${last.field}" isn't an array` };
  const keyField = keyFieldAt(segments, segments.length - 1);
  return { status: "ok", value: v.find((e) => isObj(e) && e[keyField] === last.key) };
}

function mutate(entity: Element, segments: readonly PathSegment[], op: PatchOp, located: Located): void {
  if (op.op === "unset" && (located as { value: unknown }).value === undefined) return;
  if (op.op === "exclude" && (located as { value: unknown }).value === undefined) return;
  const w = walk(entity as Obj, segments, op.op === "set" || op.op === "include");
  if (w.status !== "ok" || !w.parent) return; // ruled out by locate
  const parent = w.parent;
  const last = segments[segments.length - 1];

  if (last.key !== undefined) {
    const keyField = keyFieldAt(segments, segments.length - 1);
    const arr = (parent[last.field] ??= []) as unknown[];
    const at = arr.findIndex((e) => isObj(e) && e[keyField] === last.key);
    if (op.op === "set") {
      const item = clone(op.value) as Obj;
      item[keyField] = last.key;
      if (at >= 0) arr[at] = item;
      else arr.push(item);
    } else if (op.op === "unset" && at >= 0) arr.splice(at, 1);
    return;
  }
  switch (op.op) {
    case "set":
      parent[last.field] = clone(op.value);
      break;
    case "unset":
      delete parent[last.field];
      break;
    case "include": {
      const arr = (parent[last.field] ??= []) as unknown[];
      const present = new Set(arr.map(setIdentity));
      for (const v of op.values) {
        const k = setIdentity(v);
        if (present.has(k)) continue;
        present.add(k);
        arr.push(clone(v));
      }
      break;
    }
    case "exclude": {
      const arr = parent[last.field] as unknown[];
      const gone = new Set(op.values.map(setIdentity));
      parent[last.field] = arr.filter((x) => !gone.has(setIdentity(x)));
      break;
    }
  }
}

// ---------------------------------------------------------------------------
// Blame
// ---------------------------------------------------------------------------

class BlameBook {
  private byId = new Map<string, Map<string, BlameEntry>>();

  /**
   * An op replacing a path displaces what any earlier op did at it or under it. An
   * `include` or `exclude` doesn't: it joins whatever made the array.
   */
  record(id: string, path: string, ref: OpRef, contributes: boolean): void {
    let paths = this.byId.get(id);
    if (!paths) this.byId.set(id, (paths = new Map()));
    const existing = paths.get(path);
    if (contributes) {
      if (existing) existing.ops.push(ref);
      else paths.set(path, { id, path, ops: [ref], overrode: [] });
      return;
    }
    const overrode: OpRef[] = [];
    for (const [p, entry] of paths) {
      if (!pathContains(path, p)) continue;
      overrode.push(...entry.overrode, ...entry.ops);
      paths.delete(p);
    }
    paths.set(path, { id, path, ops: [ref], overrode });
  }

  forget(id: string): void {
    this.byId.delete(id);
  }

  entries(): BlameEntry[] {
    return [...this.byId.values()].flatMap((m) => [...m.values()]);
  }
}
