/**
 * What a content page reads (docs/specs/reader-editor-page-shell-spec.md): a root element and the
 * children it owns, as the vault resolves them, patches included. The browser's dock and sheet
 * and a read tab all draw this; an edit draws a `DraftPage` instead, the same shape with
 * baselines.
 */

import type { Catalog } from "../content/catalog";
import { childSlots, grantId, grantsByLevel, ownedChildren, type SourceElement } from "../content/kind-template";
import { orderedChildren, type DraftPage, type DraftSection, type PageModel } from "../editor/draft";

export interface ReadPage extends PageModel {
  id: string;
  /** The supplying source's name, for the meta line under the root's title. */
  sourceName?: string;
  patched: boolean;
  /** A patch deleted it: the page is the source's own element, under a banner. */
  deleted: boolean;
}

/** The page for `id` in the vault's scope, or undefined when nothing has that id. */
export function readPage(catalog: Catalog, id: string): ReadPage | undefined {
  const view = catalog.entity(id, "vault");
  const root = view?.element ?? view?.unpatched;
  if (!view || !root) return undefined;

  const candidates: SourceElement[] = [];
  for (const [, grants] of grantsByLevel(root))
    for (const g of grants) {
      const child = catalog.entity(grantId(g), "vault");
      const element = child?.element ?? child?.unpatched;
      if (element) candidates.push({ element });
    }
  const slots = childSlots(catalog.kinds("vault").find((d) => d.key === root.kind));

  let n = 0;
  const section = ({ element }: SourceElement): DraftSection => ({ element, lens: "text", uid: `s${n++}` });
  const page: PageModel = { root: section({ element: root }), children: ownedChildren(root, candidates, slots).children.map(section) };
  const sourceName = view.origin?.sourceName ?? view.suppliers[0]?.name;
  return {
    id,
    root: page.root,
    children: orderedChildren(page),
    ...(sourceName ? { sourceName } : {}),
    patched: view.patched && !view.deleted,
    deleted: view.deleted,
  };
}

/**
 * A draft to patch `id` in place: the page as the vault resolves it now, each section's baseline
 * what was read, with no patch chosen yet. Keyed by the root's id, so it is resumed rather than
 * started again. Undefined for an element that isn't there, or that a patch deleted.
 */
export function loadPatchPage(catalog: Catalog, id: string, now: number): DraftPage | undefined {
  const read = readPage(catalog, id);
  if (!read || read.deleted) return undefined;
  const held = (s: DraftSection): DraftSection => ({ ...s, element: structuredClone(s.element), baseline: structuredClone(s.element) });
  return { draftId: id, target: { type: "patch" }, root: held(read.root), children: read.children.map(held), removed: [], updatedAt: now };
}
