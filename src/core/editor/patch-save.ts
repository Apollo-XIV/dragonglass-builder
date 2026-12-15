/**
 * Saving a page to a local patch (docs/specs/reader-editor-page-shell-spec.md, "Patch in place").
 * A patch draft holds whole elements, and only becomes ops here, against whatever the chosen
 * patch sits on: the element with every layer below it applied, which is also what the ops'
 * `base` hashes are taken from.
 *
 * The draft began from a view that already included this patch's earlier say about each element,
 * so the new diff replaces it whole (`replaceOps`) rather than being squashed onto it. A section
 * edited back to what is below leaves the patch.
 */

import { fillPartKeys } from "../content/part-keys";
import { validateElement } from "../content/validate";
import { applyPatches } from "../patch/apply";
import { diff } from "../patch/diff";
import { sameValue } from "../patch/hash";
import { isDeleted, type EntityLookup, type PatchLayer, type PatchOp } from "../patch/types";
import type { Element } from "../types";
import { sectionDirty, type DraftPage, type DraftSection } from "./draft";

/** The entity `id` with `layers` applied over `base`; undefined when one of them deleted it. */
export function resolvedThrough(base: EntityLookup, layers: readonly PatchLayer[], id: string): Element | undefined {
  const patched = applyPatches(base, layers).entities.get(id);
  if (patched === undefined) return base(id);
  return isDeleted(patched) ? undefined : patched;
}

/** The changed sections whose element is no longer what the draft opened with: someone else moved it. */
export function staleSections(page: DraftPage, current: (id: string) => Element | undefined): DraftSection[] {
  return [page.root, ...page.children].filter((s) => sectionDirty(s) && s.baseline && !sameValue(current(s.element.id), s.baseline));
}

export interface PatchSavePlan {
  /** The ids the patch's say is replaced for: the changed sections'. */
  ids: Set<string>;
  /** The new ops for those ids. */
  ops: PatchOp[];
  /** What each changed section is saved as. */
  written: { id: string; name: string; element: Element }[];
  /** The deleted sections' ids: a `delete` op each. */
  removed: string[];
  /** A validation error that stops the save, naming the section. */
  error?: string;
}

/**
 * The ops for each changed section: its diff against `before` (the element below the patch). A new
 * section has no `before`, so it is a `put`; a deleted one is a `delete` against what was below.
 * Sections that didn't change are left out, keeping whatever ops they had.
 */
export function planPatchSave(page: DraftPage, before: (id: string) => Element | undefined): PatchSavePlan {
  const changed = [page.root, ...page.children].filter(sectionDirty);
  for (const s of changed) {
    const error = validateElement(s.element).diagnostics.find((d) => d.severity === "error");
    if (error) return { ids: new Set(), ops: [], written: [], removed: [], error: `${s.element.name || s.element.id}: ${error.message}` };
  }
  const written = changed.map((s) => ({ id: s.element.id, name: s.element.name, element: fillPartKeys(structuredClone(s.element)) }));
  const removed = page.removed.map((r) => r.id).filter((id) => !written.some((w) => w.id === id));
  return {
    ids: new Set([...written.map((w) => w.id), ...removed]),
    ops: [...written.flatMap((w) => diff(before(w.id), w.element, w.id)), ...removed.flatMap((id) => diff(before(id), undefined, id))],
    written,
    removed,
  };
}

/** A patch's ops with its say about `ids` replaced: theirs dropped, `ops` appended. Not squashed: the new ops are the whole say. */
export function replaceOps(existing: readonly PatchOp[], ids: ReadonlySet<string>, ops: readonly PatchOp[]): PatchOp[] {
  return [...existing.filter((op) => !ids.has(op.id)), ...ops];
}
