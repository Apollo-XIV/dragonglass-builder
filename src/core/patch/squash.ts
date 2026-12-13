/**
 * Folding several patches into one (spec §3.5): the diff of the base against the overlay,
 * for every entity the overlay touched. Its bases are the base content's, which is why it
 * needs the content in hand — composing ops in the abstract gets a base wrong as soon as a
 * later op targets an ancestor of an earlier one's path.
 *
 * Nothing waiting is lost (spec §3.4: orphans are kept, never deleted). After the squashed ops
 * come, unchanged and in layer order, every op that was an orphan, and every op that touched an
 * entity whose patched form failed validation (that entity is left as the base had it, so there
 * is nothing to diff, but the ops are someone's intent and come back with the same report).
 * Malformed ops, and a `put` whose value isn't valid on its own, never applied and can't, so
 * they are left out.
 */

import { applyPatches, type ApplyOptions } from "./apply";
import { diff } from "./diff";
import { isDeleted, PATCH_FORMAT, PATCH_SCHEMA_VERSION, type EntityLookup, type OpRef, type Patch, type PatchLayer, type PatchOp } from "./types";

export function squash(
  base: EntityLookup,
  layers: readonly PatchLayer[],
  options: ApplyOptions & { name?: string; description?: string } = {},
): Patch {
  const overlay = applyPatches(base, layers, options);
  const ops = [...overlay.entities].flatMap(([id, after]) => diff(base(id), isDeleted(after) ? undefined : after, id));
  return {
    format: PATCH_FORMAT,
    schemaVersion: PATCH_SCHEMA_VERSION,
    ...(options.name !== undefined ? { name: options.name } : {}),
    ...(options.description !== undefined ? { description: options.description } : {}),
    ops: [...ops, ...carried(layers, [...overlay.report.flatMap((r) => r.orphans), ...[...overlay.rejected.values()].flatMap((r) => r.ops)])],
  };
}

/** The ops named, as their layers have them, once each, in layer order and then op order. */
function carried(layers: readonly PatchLayer[], refs: readonly OpRef[]): PatchOp[] {
  const position = new Map<string, number>();
  layers.forEach((l, i) => {
    if (!position.has(l.id)) position.set(l.id, i);
  });
  const seen = new Set<string>();
  return refs
    .filter((ref) => {
      const key = `${ref.layer}#${ref.index}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return position.has(ref.layer);
    })
    .sort((a, b) => position.get(a.layer)! - position.get(b.layer)! || a.index - b.index)
    .map((ref) => layers[position.get(ref.layer)!].patch.ops[ref.index]);
}
