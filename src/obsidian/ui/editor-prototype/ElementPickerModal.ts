/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * The element picker (spec §2): stock Obsidian modals one after another, so it works on a phone
 * with no UI of its own. Existing subclasses are only those a writable source supplies.
 */

import { FuzzySuggestModal, Notice, type App } from "obsidian";
import type { ContentIndex } from "../../../core/content";
import type { Catalog } from "../../../core/content/catalog";
import type { SourceKey } from "../../../core/types";
import { PromptModal } from "../../modals/prompt";
import { isWritableSource, type SourceManager } from "../../sources";

export type PickedPage =
  | { type: "existing"; id: string; sourceKey: SourceKey }
  | { type: "new"; classId: string; sourceKey: SourceKey; sourcebook: string; name: string };

interface Entry<T> {
  label: string;
  value: T;
}

/** One fuzzy pick; undefined when it is dismissed. */
class PickModal<T> extends FuzzySuggestModal<Entry<T>> {
  private chosen?: T;

  private constructor(
    app: App,
    private readonly entries: Entry<T>[],
    private readonly resolve: (value: T | undefined) => void,
  ) {
    super(app);
  }

  static pick<T>(app: App, entries: Entry<T>[], placeholder: string): Promise<T | undefined> {
    return new Promise((resolve) => {
      const modal = new PickModal(app, entries, resolve);
      modal.setPlaceholder(placeholder);
      modal.open();
    });
  }

  getItems(): Entry<T>[] {
    return this.entries;
  }

  getItemText(entry: Entry<T>): string {
    return entry.label;
  }

  onChooseItem(entry: Entry<T>): void {
    this.chosen = entry.value;
  }

  onClose(): void {
    super.onClose();
    // Obsidian closes the modal before it reports the choice, so the answer waits a tick.
    window.setTimeout(() => this.resolve(this.chosen), 0);
  }
}

export interface PickerDeps {
  app: App;
  catalog: Catalog;
  index: ContentIndex;
  sources: Pick<SourceManager, "targetFor">;
}

function writable(deps: PickerDeps, key: SourceKey | undefined): boolean {
  const target = key ? deps.sources.targetFor(key) : undefined;
  return !!target && isWritableSource(target.location);
}

/** The whole sequence. Undefined when anything is dismissed or there is nowhere to write. */
export async function pickPage(deps: PickerDeps): Promise<PickedPage | undefined> {
  const { app, catalog, index } = deps;
  const existing = catalog
    .query({ kind: "subclass", limit: 10_000 })
    .items.filter((s) => writable(deps, s.sourceKey))
    .map((s): Entry<PickedPage | "new"> => ({
      label: `${s.name} (${s.sourceName ?? s.sourcebook})`,
      value: { type: "existing", id: s.id, sourceKey: s.sourceKey! },
    }));
  const first = await PickModal.pick<PickedPage | "new">(app, [{ label: "New subclass…", value: "new" }, ...existing], "Edit a subclass, or make a new one");
  if (first !== "new") return first;

  const classes = index
    .byKind("class")
    .map((c) => ({ label: `${c.name} (${index.abbreviation(c.source) ?? c.source})`, value: c.id }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const classId = await PickModal.pick(app, classes, "Which class is it a subclass of?");
  if (!classId) return undefined;

  const targets = catalog.sources("vault").filter((s) => s.enabled && !s.readOnly);
  if (!targets.length) {
    new Notice("No source here can be written to. Create one, or add a vault folder, in the content manager (Dragonglass settings › Content).", 10000);
    return undefined;
  }
  const source = await PickModal.pick(
    app,
    targets.map((s) => ({ label: s.name, value: s })),
    "Which source does it go in?",
  );
  if (!source) return undefined;
  const sourcebook = source.sourcebooks[0];
  if (!sourcebook) {
    new Notice(`${source.name} has no sourcebook yet. Add one in the content manager first: a new element needs one for its source.`, 10000);
    return undefined;
  }

  const answer = await PromptModal.ask(app, "New subclass", [{ key: "name", label: "Name", placeholder: "Oath of the Tide", required: true }], "Create");
  if (!answer?.name) return undefined;
  return { type: "new", classId, sourceKey: source.key, sourcebook, name: answer.name };
}
