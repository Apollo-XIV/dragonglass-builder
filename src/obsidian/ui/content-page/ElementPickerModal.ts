/**
 * The pickers a content page starts from: stock Obsidian modals one after another, so they work
 * on a phone with no UI of their own. The element picker (the "Edit content" command) offers
 * existing subclasses only where a writable source supplies them; the source picker is where a
 * duplicate goes.
 */

import { FuzzySuggestModal, Notice, SuggestModal, type App } from "obsidian";
import type { ContentIndex } from "../../../core/content";
import type { Catalog, SourceView } from "../../../core/content/catalog";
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
export class PickModal<T> extends FuzzySuggestModal<Entry<T>> {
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

// -- where a duplicate goes ----------------------------------------------------------------

/** A writable source and the sourcebook its new ids are made in. */
export interface PickedSource {
  sourceKey: SourceKey;
  sourcebook: string;
}

type SourceEntry = { type: "source"; source: SourceView } | { type: "new" };

/** The writable sources, and "New local source…"; one with no sourcebook is listed but can't be chosen. */
class SourcePickModal extends SuggestModal<SourceEntry> {
  private chosen?: SourceEntry;

  constructor(
    app: App,
    private readonly sources: SourceView[],
    private readonly resolve: (entry: SourceEntry | undefined) => void,
  ) {
    super(app);
    this.setPlaceholder("Which local source does the copy go in?");
  }

  getSuggestions(query: string): SourceEntry[] {
    const q = query.trim().toLowerCase();
    return [...this.sources.filter((s) => s.name.toLowerCase().includes(q)).map((source): SourceEntry => ({ type: "source", source })), { type: "new" }];
  }

  renderSuggestion(entry: SourceEntry, el: HTMLElement): void {
    if (entry.type === "new") {
      el.createDiv({ text: "New local source…" });
      return;
    }
    el.createDiv({ text: entry.source.name });
    if (!entry.source.sourcebooks.length) {
      el.addClass("is-disabled");
      el.createDiv({ cls: "dg-picker-note", text: "Has no sourcebook" });
    }
  }

  selectSuggestion(entry: SourceEntry, evt: MouseEvent | KeyboardEvent): void {
    // A source with no sourcebook stays listed, and choosing it does nothing.
    if (entry.type === "source" && !entry.source.sourcebooks.length) return;
    super.selectSuggestion(entry, evt);
  }

  onChooseSuggestion(entry: SourceEntry): void {
    this.chosen = entry;
  }

  onClose(): void {
    super.onClose();
    window.setTimeout(() => this.resolve(this.chosen), 0);
  }
}

/**
 * The source a duplicate goes in: one of the vault's writable sources, or a new one made with
 * the content manager's own form (`create`), straight away when there is none. Undefined when
 * dismissed.
 */
export async function pickWritableSource(deps: { app: App; catalog: Catalog; create: () => Promise<SourceKey | undefined> }): Promise<PickedSource | undefined> {
  const writable = () => deps.catalog.sources("vault").filter((s) => s.enabled && !s.readOnly && !s.missing);
  const sources = writable();
  const entry = sources.length ? await new Promise<SourceEntry | undefined>((resolve) => new SourcePickModal(deps.app, sources, resolve).open()) : { type: "new" as const };
  if (!entry) return undefined;
  let source: SourceView | undefined = entry.type === "source" ? entry.source : undefined;
  if (entry.type === "new") {
    const key = await deps.create();
    if (!key) return undefined;
    source = writable().find((s) => s.key === key);
  }
  const sourcebook = source?.sourcebooks[0];
  if (!source || !sourcebook) {
    new Notice(`${source?.name ?? "That source"} has no sourcebook yet. Add one in the content manager first: a copy needs one for its ids.`, 10000);
    return undefined;
  }
  return { sourceKey: source.key, sourcebook };
}
