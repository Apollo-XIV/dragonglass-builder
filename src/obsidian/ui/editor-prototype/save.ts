/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * Reading a page from its source's own files, and saving it back (spec §7, writable sources).
 * Elements come from the files, never the content index: the index holds patched elements, and
 * saving one would bake the patch into the source.
 */

import type { Element } from "../../../core/types";
import { fillPartKeys } from "../../../core/content/part-keys";
import { validateElement } from "../../../core/content/validate";
import { sameValue } from "../../../core/patch/hash";
import { markSaved, planWrites, type DraftPage } from "../../../core/editor/draft";
import type { SourceElement } from "../../../core/content/kind-template";
import { removeElement, upsertElement } from "../../content-editor";
import type { SourceManager, SourceTarget } from "../../sources";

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
