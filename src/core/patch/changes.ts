/**
 * What a patch changes, entity by entity: the content manager's "What it changes" list. The
 * ops are grouped by the entity they target, in the order each entity first appears, and each
 * group is read as one sign (it adds, removes or changes) and a few words.
 */

import { parsePath } from "./path";
import type { PatchOp } from "./types";

/** `add`: a new entity or values put into a list; `remove`: a delete or values taken out; `change`: anything else. */
export type ChangeSign = "add" | "remove" | "change";

export interface EntityChange {
  id: string;
  /** The ops on it, by index in the patch's `ops`. */
  ops: number[];
  sign: ChangeSign;
  /** Its source changed under one of these ops after it was written. */
  stale: boolean;
  /** It points at something that no longer exists: every op on it is orphaned. */
  orphan: boolean;
  /** "Changed damage, range", "Added 2 maneuvers", "New entry", "Removed". */
  summary: string;
}

export interface ChangeOptions {
  /** Op indices the overlay found stale. */
  stale?: Iterable<number>;
  /** Op indices the overlay found orphaned. */
  orphans?: Iterable<number>;
  /** Whether the sources (below every patch) have the entity, which makes a `put` a replacement. */
  exists?: (id: string) => boolean;
}

export function changesOf(ops: readonly PatchOp[], options: ChangeOptions = {}): EntityChange[] {
  const stale = new Set(options.stale ?? []);
  const orphans = new Set(options.orphans ?? []);
  const byId = new Map<string, number[]>();
  ops.forEach((op, i) => {
    const list = byId.get(op.id) ?? [];
    list.push(i);
    byId.set(op.id, list);
  });
  return [...byId].map(([id, indices]) => {
    const mine = indices.map((i) => ops[i]);
    const exists = options.exists?.(id);
    return {
      id,
      ops: indices,
      sign: signOf(mine, exists),
      stale: indices.some((i) => stale.has(i)),
      orphan: indices.every((i) => orphans.has(i)),
      summary: summaryOf(mine, exists),
    };
  });
}

function signOf(ops: readonly PatchOp[], exists: boolean | undefined): ChangeSign {
  const signs = new Set(
    ops.map((op): ChangeSign => {
      if (op.op === "include" || (op.op === "put" && !exists)) return "add";
      if (op.op === "exclude" || op.op === "delete") return "remove";
      return "change";
    }),
  );
  return signs.size === 1 ? [...signs][0] : "change";
}

function summaryOf(ops: readonly PatchOp[], exists: boolean | undefined): string {
  // The last whole-entity op decides what came of the entity; field ops after it still change it.
  const whole = [...ops].reverse().find((op) => op.op === "put" || op.op === "delete");
  if (whole?.op === "delete") return "Removed";
  const changed: string[] = [];
  const added = new Map<string, number>();
  const removed = new Map<string, number>();
  for (const op of ops) {
    if (op.op === "set" || op.op === "unset") pushOnce(changed, fieldLabel(op.path));
    else if (op.op === "include") added.set(fieldLabel(op.path), (added.get(fieldLabel(op.path)) ?? 0) + op.values.length);
    else if (op.op === "exclude") removed.set(fieldLabel(op.path), (removed.get(fieldLabel(op.path)) ?? 0) + op.values.length);
  }
  const counted = (m: Map<string, number>) => [...m].map(([field, n]) => `${n} ${n === 1 ? singular(field) : field}`).join(", ");
  const parts = [
    ...(whole ? [exists ? "Replaced" : "New entry"] : []),
    ...(changed.length ? [`Changed ${changed.join(", ")}`] : []),
    ...(added.size ? [`Added ${counted(added)}`] : []),
    ...(removed.size ? [`Removed ${counted(removed)}`] : []),
  ];
  return parts.join(" · ") || "Changed";
}

function pushOnce(list: string[], value: string): void {
  if (!list.includes(value)) list.push(value);
}

/** A path's last field, in words: `actions[cast].damageType` is "damage type". */
function fieldLabel(path: string): string {
  const parsed = parsePath(path);
  const field = parsed.ok ? parsed.segments[parsed.segments.length - 1].field : path;
  return field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();
}

/** Good enough for field names: "maneuvers" → "maneuver", "abilities" → "ability", "classes" → "class". */
function singular(word: string): string {
  if (/ies$/.test(word)) return word.slice(0, -3) + "y";
  if (/(ss|x|ch|sh)es$/.test(word)) return word.slice(0, -2);
  if (/[^s]s$/.test(word)) return word.slice(0, -1);
  return word;
}
