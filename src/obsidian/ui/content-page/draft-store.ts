/**
 * The page being edited, held where the view and React can both reach it, and kept in plugin
 * data under `editorDrafts` (spec §4, Persistence): written 500 ms after the last change and
 * flushed when the view closes.
 */

import { isDirty, storable, type DraftPage } from "../../../core/editor/draft";

/** Where drafts are kept: the plugin's saved data, by draft id. */
export interface EditorDraftHost {
  get(draftId: string): DraftPage | undefined;
  /** Stages a draft; the host writes it 500 ms after the last change. */
  set(page: DraftPage): void;
  delete(draftId: string): void;
  /** Writes anything staged now. */
  flush(): Promise<void>;
}

/** One open page: the draft, and who wants to hear when it changes. */
export class DraftSession {
  private listeners = new Set<() => void>();
  version = 0;
  /** Once closed, a late answer (a confirmation that outlived the view) changes nothing and stores nothing. */
  private closed = false;

  constructor(
    public page: DraftPage,
    private readonly host: EditorDraftHost,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Applies a change and stages the draft. A change that returns the same page is no change. */
  update(change: (page: DraftPage) => DraftPage): void {
    const next = change(this.page);
    if (next === this.page) return;
    this.replace(next);
  }

  /** Swaps the page without the change function's ceremony, as a save does. */
  replace(page: DraftPage): void {
    if (this.closed) return;
    this.page = page;
    this.version += 1;
    this.host.set(storable(page));
    for (const listener of this.listeners) listener();
  }

  get dirty(): boolean {
    return isDirty(this.page);
  }

  /** Forgets the draft, saved or not: Discard draft. Nothing it says changes afterwards. */
  discard(): void {
    this.closed = true;
    this.host.delete(this.page.draftId);
  }

  /** On close: a dirty draft is kept, written now; a clean one is forgotten unless `keep` (the dev reload). */
  async close(keep = false): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    if (this.dirty || keep) await this.host.flush();
    else {
      this.host.delete(this.page.draftId);
      await this.host.flush();
    }
  }
}
