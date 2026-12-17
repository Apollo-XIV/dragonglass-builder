/**
 * Saving a content page. To a writable source: the page is read from the source's own files and
 * written back (docs/specs/content-editor-prototype-spec.md §7). Elements come from the files,
 * never the content index: the index holds patched elements, and saving one would bake the patch
 * into the source. To a local patch: the page is turned into ops against what the patch sits on
 * (`core/editor/patch-save.ts`), the patch chosen at the first save.
 */

import { normaliseVaultPath } from "../../../core/sources";
import { localLayerId } from "../../../core/content/source-bundle";
import { planPatchSave, resolvedThrough, staleSections } from "../../../core/editor/patch-save";
import type { Element } from "../../../core/types";
import { fillPartKeys } from "../../../core/content/part-keys";
import { validateElement } from "../../../core/content/validate";
import { sameValue } from "../../../core/patch/hash";
import { markSaved, planWrites, type DraftPage } from "../../../core/editor/draft";
import type { SourceElement } from "../../../core/content/kind-template";
import { removeElement, upsertElement } from "../../content-editor";
import type { SourceManager, SourceTarget } from "../../sources";
import type DragonglassPlugin from "../../../main";
import { ConfirmModal } from "../../modals/confirm";
import { createPatch, writePatchOps } from "../../patch-files";
import { toScreenOrder } from "../content-management/patches";
import { PickModal } from "./ElementPickerModal";

function elementsIn(raw: unknown): Element[] {
  const list = Array.isArray(raw) ? raw : [raw];
  return list.filter((e): e is Element => !!e && typeof e === "object" && typeof (e as { id?: unknown }).id === "string");
}

/** Every element in the given files of a source, each with its file. A file that can't be read or parsed is skipped. */
export async function readSourceElements(sources: SourceManager, target: SourceTarget, files: Iterable<string>): Promise<SourceElement[]> {
  const out: SourceElement[] = [];
  for (const file of new Set(files)) {
    try {
      const raw: unknown = JSON.parse(await sources.readFile(target, file));
      for (const element of elementsIn(raw)) out.push({ element, file });
    } catch {
      // A file gone or broken since the index read it has nothing to offer here.
    }
  }
  return out;
}

async function onDisk(sources: SourceManager, target: SourceTarget, file: string, id: string): Promise<Element | undefined> {
  if (!(await sources.fileExists(target, file))) return undefined;
  return elementsIn(JSON.parse(await sources.readFile(target, file))).find((e) => e.id === id);
}

export interface SaveOutcome {
  page: DraftPage;
  /** What the notice says. */
  message: string;
  /** Whether anything was written, so the source wants reloading. */
  wrote: boolean;
}

/** The save steps, in order, stopping at the first failure. */
export async function saveDraft(sources: SourceManager, target: SourceTarget, page: DraftPage, now: () => number): Promise<SaveOutcome> {
  // 1. Any validation error stops the save.
  for (const s of [page.root, ...page.children]) {
    const error = validateElement(s.element).diagnostics.find((d) => d.severity === "error");
    if (error) return { page, wrote: false, message: `Not saved: ${s.element.name || s.element.id || "an unnamed section"}: ${error.message}` };
  }

  // 2. Keys for any modifier or equipment the JSON lens added.
  const writes = planWrites(page).map((w) => ({ ...w, element: fillPartKeys(structuredClone(w.element)) }));

  const written: { id: string; element: Element; file: string }[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  for (const w of writes) {
    // 3. A file changed since the draft was loaded is left alone: there is no merge.
    if (w.baseline) {
      try {
        const current = await onDisk(sources, target, w.file, w.baseline.id);
        if (!sameValue(current, w.baseline)) {
          skipped.push(`${w.name} changed on disk since you opened it`);
          continue;
        }
      } catch (e) {
        failed.push(`${w.name}: ${e instanceof Error ? e.message : String(e)}`);
        continue;
      }
    }
    // 4. Write it: under a changed id, in the old one's place, so the rename is one write.
    try {
      await upsertElement(sources, target, w.element, { file: w.file, ...(w.previousId ? { previousId: w.previousId } : {}) });
      written.push({ id: w.id, element: w.element, file: w.file });
    } catch (e) {
      failed.push(`${w.name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 5. Removals.
  const removed: string[] = [];
  for (const r of page.removed) {
    if (!r.file) continue;
    try {
      await removeElement(sources, target, r.id, r.file);
      removed.push(r.id);
    } catch (e) {
      failed.push(`removing ${r.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  // 6. What went through is the new baseline; the rest stays dirty.
  const next = markSaved(page, written, removed, now());
  const features = written.filter((w) => w.id !== page.root.element.id).length;
  const lines = [
    written.length || removed.length
      ? `Saved ${page.root.element.name} and ${features} feature${features === 1 ? "" : "s"} to ${target.name}`
      : "Nothing saved",
    ...skipped,
    ...(failed.length ? ["Not saved:", ...failed] : []),
  ];
  return { page: next, wrote: written.length > 0 || removed.length > 0, message: lines.join("\n") };
}

// -- to a local patch ------------------------------------------------------------------------

/** The local patches a page can be saved to, in the Patches screen's order: the vault's own, not locked read-only. */
function editablePatches(plugin: DragonglassPlugin) {
  return toScreenOrder(plugin.catalog.patches("vault").filter((p) => p.kind === "local" && p.from === "vault" && !p.readOnly));
}

/**
 * Which patch a save goes to, first match wins: the one the draft has, the default, the only
 * one, one picked from several, or a new "Local edits". `ask` skips straight to the picker, for
 * "Save to a different patch…". Undefined when the picker is dismissed.
 */
export async function choosePatch(plugin: DragonglassPlugin, current: string | undefined, ask = false): Promise<string | undefined> {
  const editable = editablePatches(plugin);
  const has = (path: string | undefined) => (path ? editable.find((p) => p.file === normaliseVaultPath(path))?.file : undefined);
  if (!ask) {
    const chosen = has(current) ?? has(plugin.settings.defaultPatch);
    if (chosen) return chosen;
    if (editable.length === 1) return editable[0].file;
  }
  if (!editable.length) return createPatch(plugin, "Local edits", plugin.settings.patchAuthor);
  return PickModal.pick(
    plugin.app,
    editable.map((p) => ({ label: p.enabled ? p.name : `${p.name} (off)`, value: p.file })),
    "Which local patch does this go in?",
  );
}

/** What the page's changes come to as the patch at `path`: written, with the notice to show. Asks first when the elements moved since the draft opened. */
export async function savePatchDraft(plugin: DragonglassPlugin, page: DraftPage, path: string, now: () => number): Promise<SaveOutcome | undefined> {
  await plugin.indexFor();
  const built = await plugin.scopes.builtFor();
  const index = built.index;

  const stale = staleSections(page, (id) => index.get(id));
  if (stale.length) {
    const names = stale.map((s) => s.element.name || s.element.id).join(", ");
    const ok = await ConfirmModal.ask(plugin.app, "Changed since you opened it", `Changed since you opened it: ${names}. Saving puts your version in place of what is there now.`, "Save anyway");
    if (!ok) return undefined;
  }

  // What the patch sits on: every layer below it, over the sources. A patch that is switched off sits on all of them.
  const layer = localLayerId(path);
  const at = built.layers.findIndex((l) => l.id === layer);
  const below = at < 0 ? built.layers : built.layers.slice(0, at);
  const above = at < 0 ? [] : built.layers.slice(at + 1);
  const base = (id: string) => index.unpatched(id);
  const plan = planPatchSave(page, (id) => resolvedThrough(base, below, id));
  if (plan.error) return { page, wrote: false, message: `Not saved: ${plan.error}` };
  if (!plan.written.length && !plan.removed.length) return { page, wrote: false, message: "Nothing saved" };

  await writePatchOps(plugin, path, plan.ids, plan.ops);
  const name = plugin.catalog.patches("vault").find((p) => p.kind === "local" && p.file === normaliseVaultPath(path))?.name ?? path;
  const n = plan.written.length + plan.removed.length;
  const lines = [`Saved ${n} change${n === 1 ? "" : "s"} to ${name}`];
  for (const w of plan.written)
    for (const l of above) if (l.patch.ops.some((op) => op.id === w.id)) lines.push(`${l.name ?? l.id} is above it and still wins for ${w.name}.`);
  if (at < 0) lines.push(`${name} is switched off, so the change doesn't apply yet.`);
  return { page: markSaved(page, plan.written, plan.removed, now()), wrote: true, message: lines.join("\n") };
}
