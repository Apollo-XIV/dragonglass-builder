/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * The content editor prototype's view (docs/specs/content-editor-prototype-spec.md §2): a
 * workspace view of its own, not a file view, because what it edits is a page of several
 * elements. Its state is `{ draftId }`; the draft is in plugin data, so a restored tab finds it.
 * The view and its commands exist only while the "Experimental content editor" setting is on.
 */

import { ItemView, Notice, Platform, type WorkspaceLeaf } from "obsidian";
import { StrictMode, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type DragonglassPlugin from "../../../main";
import type { ContentIndex } from "../../../core/content";
import { loadPage, newPage, pageIdCollisions, type DraftPage } from "../../../core/editor/draft";
import { childSlots, grantsByLevel, grantId } from "../../../core/content/kind-template";
import type { SourceKey } from "../../../core/types";
import { resolveAccent } from "../../settings";
import { PluginContext } from "../context";
import { DraftSession } from "./draft-store";
import { EditorPage, idHolders } from "./EditorPage";
import { pickPage, type PickedPage } from "./ElementPickerModal";
import { isFallbackForced, setForceFallback } from "./prose-editor";
import { readSourceElements, saveDraft } from "./save";

export const CONTENT_EDITOR_VIEW = "dragonglass-content-editor-view";

export class ContentEditorView extends ItemView {
  private root?: Root;
  private session?: DraftSession;
  private draftId?: string;
  private saveButton?: HTMLElement;
  private saving = false;
  private unsubscribe: (() => void)[] = [];
  /** Set by the dev reload, so closing keeps a clean draft that is about to be reopened. */
  keepDraft = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: DragonglassPlugin,
  ) {
    super(leaf);
    this.navigation = false;
  }

  getViewType(): string {
    return CONTENT_EDITOR_VIEW;
  }

  getIcon(): string {
    return "pencil";
  }

  getDisplayText(): string {
    const page = this.session?.page;
    if (!page) return "Content editor";
    const name = page.root.baseline ? page.root.element.name : "New subclass";
    // The one status the view shows: a dot while there is something to save.
    return this.session?.dirty ? `${name} ●` : name;
  }

  getState(): Record<string, unknown> {
    return { ...super.getState(), ...(this.draftId ? { draftId: this.draftId } : {}) };
  }

  async setState(state: unknown, result: Parameters<ItemView["setState"]>[1]): Promise<void> {
    await super.setState(state, result);
    const draftId = (state as { draftId?: unknown } | undefined)?.draftId;
    if (typeof draftId === "string" && draftId !== this.draftId) await this.show(draftId);
  }

  get currentDraftId(): string | undefined {
    return this.draftId;
  }

  get page(): DraftPage | undefined {
    return this.session?.page;
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("dragonglass", "dg-editor-view");
    if (Platform.isPhone) this.contentEl.addClass("is-compact");
    const accent = resolveAccent(this.plugin.settings);
    if (accent) this.contentEl.style.setProperty("--dg-accent", accent);
    this.saveButton = this.addAction("save", "Save", () => void this.save());
    this.unsubscribe.push(
      this.plugin.onContentReloaded(() => {
        this.render();
        this.refresh();
      }),
    );
  }

  private async show(draftId: string): Promise<void> {
    this.unmount();
    this.draftId = draftId;
    const page = this.plugin.editorDrafts.get(draftId);
    if (!page) {
      this.session = undefined;
      this.contentEl.empty();
      const gone = this.contentEl.createDiv({ cls: "dg-editor-gone" });
      gone.createSpan({ text: "This draft is gone: it was saved and closed, or discarded." });
      gone.createEl("button", { text: "Close" }).addEventListener("click", () => this.leaf.detach());
      this.refresh();
      return;
    }
    this.session = new DraftSession(page, this.plugin.editorDrafts);
    this.unsubscribe.push(this.session.subscribe(() => this.refresh()));
    await this.plugin.indexFor();
    this.render();
    this.refresh();
  }

  /** The vault's index, the names and ids the page reads. */
  private get index(): ContentIndex | undefined {
    return this.plugin.vaultIndex;
  }

  private render(): void {
    if (!this.session) return;
    if (!this.root) {
      this.contentEl.empty();
      this.root = createRoot(this.contentEl.createDiv({ cls: "dg-editor-mount" }));
    }
    this.root.render(
      createElement(
        StrictMode,
        null,
        createElement(
          PluginContext.Provider,
          { value: { plugin: this.plugin, app: this.app, view: this } },
          createElement(EditorPage, { session: this.session, index: this.index }),
        ),
      ),
    );
  }

  /** A section whose id another element in the same source holds: saving would overwrite it. */
  private blockedBy(): string | undefined {
    const page = this.session?.page;
    if (!page) return undefined;
    const index = this.index;
    for (const c of pageIdCollisions(page, idHolders(index), index?.sourceName(page.sourceKey)).values()) if (c.severity === "error") return c.message;
    return undefined;
  }

  /** The title's dot and the Save action follow the draft. */
  private refresh(): void {
    const off = !this.session?.dirty || this.blockedBy() !== undefined;
    this.saveButton?.toggleClass("is-disabled", off);
    this.saveButton?.setAttr("aria-disabled", off ? "true" : "false");
    // Not in the public API, but it is how a view asks for its tab header to be redrawn.
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
  }

  async save(): Promise<void> {
    const session = this.session;
    if (!session || !session.dirty || this.saving) return;
    const blocked = this.blockedBy();
    if (blocked) {
      new Notice(`Not saved: ${blocked}`);
      return;
    }
    const target = this.plugin.sources.targetFor(session.page.sourceKey);
    if (!target) {
      new Notice("The source this page saves to isn't loaded.");
      return;
    }
    this.saving = true;
    try {
      const outcome = await saveDraft(this.plugin.sources, target, session.page, Date.now);
      session.replace(outcome.page);
      new Notice(outcome.message, outcome.message.includes("\n") ? 10000 : 5000);
      // The new elements reach the index without a restart.
      if (outcome.wrote) await this.plugin.reloadSource(target.key);
      this.refresh();
    } catch (e) {
      new Notice(`Not saved: ${e instanceof Error ? e.message : String(e)}`, 10000);
    } finally {
      this.saving = false;
    }
  }

  private unmount(): void {
    this.root?.unmount();
    this.root = undefined;
  }

  async onClose(): Promise<void> {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    // React first, so every editor is destroyed before the draft is written.
    this.unmount();
    this.contentEl.empty();
    if (this.session) {
      await this.session.close(this.keepDraft);
    }
    this.session = undefined;
  }
}

// -- opening ------------------------------------------------------------------------------

function newDraftId(): string {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function openViews(plugin: DragonglassPlugin): ContentEditorView[] {
  return plugin.app.workspace
    .getLeavesOfType(CONTENT_EDITOR_VIEW)
    .map((leaf) => leaf.view)
    .filter((v): v is ContentEditorView => v instanceof ContentEditorView);
}

/** One view per draft: an open one is focused, otherwise a new tab opens it. */
export async function openDraft(plugin: DragonglassPlugin, draftId: string): Promise<void> {
  const open = openViews(plugin).find((v) => v.currentDraftId === draftId);
  if (open) {
    await plugin.app.workspace.revealLeaf(open.leaf);
    return;
  }
  const leaf = plugin.app.workspace.getLeaf("tab");
  await leaf.setViewState({ type: CONTENT_EDITOR_VIEW, active: true, state: { draftId } });
  await plugin.app.workspace.revealLeaf(leaf);
}

/** A page for an existing subclass, read from its source's own files. */
async function loadExisting(plugin: DragonglassPlugin, id: string, sourceKey: SourceKey, index: ContentIndex): Promise<DraftPage | undefined> {
  const target = plugin.sources.targetFor(sourceKey);
  const origin = index.sourceOrigin(id);
  if (!target || !origin?.file) {
    new Notice(`Can't tell which file ${id} is in.`);
    return undefined;
  }
  const subclass = index.unpatched(id) ?? index.get(id);
  const grants = subclass ? grantsByLevel(subclass).flatMap(([, list]) => list) : [];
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
  return loadPage({ draftId: newDraftId(), sourceKey, root, candidates, slots, now: Date.now() });
}

async function startFrom(plugin: DragonglassPlugin, picked: PickedPage, index: ContentIndex): Promise<void> {
  if (picked.type === "existing") {
    const open = openViews(plugin).find((v) => v.page?.root.element.id === picked.id && v.page.sourceKey === picked.sourceKey);
    if (open) {
      await plugin.app.workspace.revealLeaf(open.leaf);
      return;
    }
  }
  const page =
    picked.type === "existing"
      ? await loadExisting(plugin, picked.id, picked.sourceKey, index)
      : newPage({
          draftId: newDraftId(),
          sourceKey: picked.sourceKey,
          sourcebook: picked.sourcebook,
          classId: picked.classId,
          name: picked.name,
          taken: new Set(index.all().map((e) => e.id)),
          now: Date.now(),
        });
  if (!page) return;
  plugin.editorDrafts.set(page);
  await openDraft(plugin, page.draftId);
}

// -- registration -------------------------------------------------------------------------

const COMMANDS = ["edit-content-prototype", "reload-content-editor", "force-plain-prose-editor"] as const;

/**
 * The view type is registered once, at load, so a restored tab always has a view to come back
 * to; the commands come and go with the setting.
 */
export function registerContentEditorView(plugin: DragonglassPlugin): void {
  plugin.registerView(CONTENT_EDITOR_VIEW, (leaf) => new ContentEditorView(leaf, plugin));
}

export function setContentEditorCommands(plugin: DragonglassPlugin, on: boolean): void {
  for (const id of COMMANDS) plugin.removeCommand(id);
  if (!on) return;

  plugin.addCommand({
    id: "edit-content-prototype",
    name: "Edit content (prototype)",
    callback: async () => {
      const index = await plugin.indexFor();
      const picked = await pickPage({ app: plugin.app, catalog: plugin.catalog, index, sources: plugin.sources });
      if (picked) await startFrom(plugin, picked, index);
    },
  });

  plugin.addCommand({
    id: "reload-content-editor",
    name: "Reload content editor (dev)",
    checkCallback: (checking) => {
      const view = plugin.app.workspace.getActiveViewOfType(ContentEditorView);
      const draftId = view?.currentDraftId;
      if (!view || !draftId) return false;
      if (!checking)
        void (async () => {
          view.keepDraft = true;
          const leaf = view.leaf;
          await leaf.setViewState({ type: "empty" });
          await leaf.setViewState({ type: CONTENT_EDITOR_VIEW, active: true, state: { draftId } });
        })();
      return true;
    },
  });

  plugin.addCommand({
    id: "force-plain-prose-editor",
    name: "Force plain prose editor (dev)",
    callback: () => {
      setForceFallback(!isFallbackForced());
      new Notice(isFallbackForced() ? "New prose editors are plain text areas. Reload the editor to see it." : "New prose editors are Obsidian's again.");
    },
  });
}
