/**
 * The edit menu (docs/specs/reader-editor-page-shell-spec.md): the Edit button's two ways in, in
 * the browser's sidebar, its phone sheet and a read tab. Either ends the same way, with a draft
 * in `plugin.editorDrafts` open in an edit tab; nothing is written to disk by choosing.
 *
 * - Duplicate: a copy of the page with new ids, in a local source chosen first, since the
 *   sourcebook is part of every new id. A new draft each time.
 * - In place: the element and the children it owns as they are. Through a local patch, chosen at
 *   the first save; or, for an element in a writable local source, saved straight to it. Keyed by
 *   the root's id, so choosing it again resumes the draft.
 */

import { Menu, Notice } from "obsidian";
import type DragonglassPlugin from "../../../main";
import { loadPatchPage, readPage } from "../../../core/browser/read-page";
import type { ContentIndex } from "../../../core/content";
import { childSlots, grantId, grantsByLevel } from "../../../core/content/kind-template";
import { duplicatePage, loadPage, type DraftPage } from "../../../core/editor/draft";
import type { SourceKey } from "../../../core/types";
import { isWritableSource } from "../../sources";
import { CreateSourceModal } from "./create-source-modal";
import { pickWritableSource } from "./ElementPickerModal";
import { newDraftId, openDraft } from "./open-page";
import { readSourceElements } from "./save";

/** Opens the edit menu for `entityId` under `at` (the Edit button) or at a click. */
export async function showEditMenu(plugin: DragonglassPlugin, entityId: string, at: HTMLElement | MouseEvent): Promise<void> {
  const index = await plugin.indexFor();
  const view = plugin.catalog.entity(entityId, "vault");
  if (!view) return;
  const menu = new Menu();
  menu.addItem((item) =>
    item
      .setTitle("Duplicate and edit in a local source")
      .setIcon("copy")
      .onClick(() => void duplicate(plugin, entityId, index)),
  );
  if (!view.deleted) {
    const own = writableSourceOf(plugin, index, entityId);
    const stored = plugin.editorDrafts.get(entityId);
    if (own)
      menu.addItem((item) =>
        item
          .setTitle("Edit in place")
          .setIcon("pencil")
          .onClick(() => void editInSource(plugin, entityId, own, index)),
      );
    else
      menu.addItem((item) =>
        item
          .setTitle(stored?.target.type === "patch" ? "Resume editing in place" : "Create local patch and edit in place")
          .setIcon("file-diff")
          .onClick(() => void editThroughPatch(plugin, entityId)),
      );
  }
  if (at instanceof MouseEvent) menu.showAtMouseEvent(at);
  else {
    const rect = at.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.bottom + 4 });
  }
}

/** The writable local source that supplies `id` itself, not through a patch. */
function writableSourceOf(plugin: DragonglassPlugin, index: ContentIndex, id: string): SourceKey | undefined {
  const key = index.sourceOrigin(id)?.key;
  const target = key ? plugin.sources.targetFor(key) : undefined;
  return target && isWritableSource(target.location) ? key : undefined;
}

async function start(plugin: DragonglassPlugin, page: DraftPage | undefined): Promise<void> {
  if (!page) return;
  plugin.editorDrafts.set(page);
  await openDraft(plugin, page.draftId);
}

async function duplicate(plugin: DragonglassPlugin, id: string, index: ContentIndex): Promise<void> {
  const picked = await pickWritableSource({ app: plugin.app, catalog: plugin.catalog, create: () => CreateSourceModal.ask(plugin) });
  if (!picked) return;
  // Read now: making a source reloads the content.
  const source = readPage(plugin.catalog, id);
  if (!source) return;
  const taken = new Set((plugin.vaultIndex ?? index).all().map((e) => e.id));
  try {
    await start(plugin, duplicatePage(source, { draftId: newDraftId(), ...picked, taken, now: Date.now() }));
  } catch (e) {
    new Notice(`Can't duplicate it: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function editThroughPatch(plugin: DragonglassPlugin, id: string): Promise<void> {
  if (plugin.editorDrafts.get(id)?.target.type === "patch") return openDraft(plugin, id);
  await start(plugin, loadPatchPage(plugin.catalog, id, Date.now()));
}

async function editInSource(plugin: DragonglassPlugin, id: string, sourceKey: SourceKey, index: ContentIndex): Promise<void> {
  const stored = plugin.editorDrafts.get(id);
  if (stored?.target.type === "source" && stored.target.sourceKey === sourceKey) return openDraft(plugin, id);
  await start(plugin, await loadExisting(plugin, id, sourceKey, index, id));
}

/** A page for an element in a writable source, read from that source's own files so no patch is ever written into it. */
export async function loadExisting(plugin: DragonglassPlugin, id: string, sourceKey: SourceKey, index: ContentIndex, draftId = newDraftId()): Promise<DraftPage | undefined> {
  const target = plugin.sources.targetFor(sourceKey);
  const origin = index.sourceOrigin(id);
  if (!target || !origin?.file) {
    new Notice(`Can't tell which file ${id} is in.`);
    return undefined;
  }
  const element = index.unpatched(id) ?? index.get(id);
  const grants = element ? grantsByLevel(element).flatMap(([, list]) => list) : [];
  const files = [origin.file];
  for (const g of grants) {
    const o = index.sourceOrigin(grantId(g));
    if (o?.key === sourceKey && o.file) files.push(o.file);
  }
  const candidates = await readSourceElements(plugin.sources, target, files);
  const root = candidates.find((c) => c.element.id === id);
  if (!root) {
    new Notice(`${id} isn't in ${origin.file} any more.`);
    return undefined;
  }
  const slots = childSlots(index.kindDef(root.element.kind));
  return loadPage({ draftId, target: { type: "source", sourceKey }, root, candidates, slots, now: Date.now() });
}
