/**
 * Folding several patches into one (spec §3.5): the diff of the base against the overlay,
 * for every entity the overlay touched. Its bases are the base content's, which is why it
 * needs the content in hand — composing ops in the abstract gets a base wrong as soon as a
 * later op targets an ancestor of an earlier one's path.
 */

import { applyPatches, type ApplyOptions } from "./apply";
import { diff } from "./diff";
import { isDeleted, PATCH_FORMAT, PATCH_SCHEMA_VERSION, type EntityLookup, type Patch, type PatchLayer } from "./types";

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
    ops,
  };
}
