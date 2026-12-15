/**
 * The content page's tab (docs/specs/reader-editor-page-shell-spec.md): a workspace view of its
 * own, not a file view, because what it shows is a page of several elements. Its state is `{
 * entityId }` to read an element or `{ draftId }` to edit a draft; the draft is in plugin data,
 * so a restored tab finds it. Only this host edits, and that is the host's choice, not the
 * page's.
 */

import { ItemView, Notice, Platform, type Menu, type WorkspaceLeaf } from "obsidian";
import { StrictMode, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type DragonglassPlugin from "../../../main";
import { readPage } from "../../../core/browser/read-page";
import type { ContentIndex } from "../../../core/content";
import { newPage, pageIdCollisions, targetSource, type DraftPage } from "../../../core/editor/draft";
import { resolveAccent } from "../../settings";
import { ConfirmModal } from "../../modals/confirm";
import { claimBack } from "../../back-button";
import { PluginContext } from "../context";
import { NO_DRAFTS } from "../builder/drafts";
import { ShellContext, createHaptics, type Shell } from "../narrow/platform";
import { TabLayout } from "./TabLayout";
import { ContentPage, idHolders } from "./ContentPage";
import { DraftSession } from "./draft-store";
import { loadExisting, showEditMenu } from "./edit-menu";
import { pickPage, type PickedPage } from "./ElementPickerModal";
import { CONTENT_PAGE_VIEW, newDraftId, openDraft } from "./open-page";
import { isFallbackForced, setForceFallback } from "./prose-editor";
import { choosePatch, saveDraft, savePatchDraft } from "./save";

export { CONTENT_PAGE_VIEW, openContentPage, openDraft } from "./open-page";

export class ContentPageView extends ItemView {
  private root?: Root;
  private session?: DraftSession;
  private entityId?: string;
  private draftId?: string;
  private viewActions: HTMLElement[] = [];
  private saveButton?: HTMLElement;
  private saving = false;
  private unsubscribe: (() => void)[] = [];
  private offSession?: () => void;
  /** Set by the dev reload, so closing keeps a clean draft that is about to be reopened. */
  keepDraft = false;
  /** What the sheets and the side panel ask of Obsidian, as the browser's tab gives it. */
  private readonly shell: Shell;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: DragonglassPlugin,
  ) {
    super(leaf);
    this.navigation = false;
    const app = this.app;
    this.shell = {
      haptics: createHaptics(() => true),
      prefs: {
        get: <T,>(key: string) => (app.loadLocalStorage(`dragonglass-${key}`) ?? undefined) as T | undefined,
        set: (key, value) => app.saveLocalStorage(`dragonglass-${key}`, value),
      },
      drafts: NO_DRAFTS,
      setTitle: () => {},
      openSheet: () => {},
      setLayout: () => {},
      claimBack: (onBack) => (Platform.isMobileApp ? claimBack(app, onBack) : () => {}),
      addMenuItem: () => () => {},
    };
  }

  getViewType(): string {
    return CONTENT_PAGE_VIEW;
  }

  getIcon(): string {
    return this.draftId ? "pencil" : "book-open";
  }

  getDisplayText(): string {
    if (this.entityId) {
      const entity = this.plugin.catalog.entity(this.entityId, "vault");
      return (entity?.element ?? entity?.unpatched)?.name ?? "Content";
    }
    const page = this.session?.page;
    if (!page) return "Content";
    const name = page.root.element.name || "New page";
    // The one status the tab shows: a dot while there is something to save.
    return this.session?.dirty ? `${name} ●` : name;
  }

  getState(): Record<string, unknown> {
    return {
      ...super.getState(),
      ...(this.entityId ? { entityId: this.entityId } : {}),
      ...(this.draftId ? { draftId: this.draftId } : {}),
    };
  }

  async setState(state: unknown, result: Parameters<ItemView["setState"]>[1]): Promise<void> {
    await super.setState(state, result);
    const { draftId, entityId } = (state ?? {}) as { draftId?: unknown; entityId?: unknown };
    if (typeof draftId === "string" && draftId !== this.draftId) await this.showDraft(draftId);
    else if (typeof entityId === "string" && entityId !== this.entityId) await this.showEntity(entityId);
  }

  get currentDraftId(): string | undefined {
    return this.draftId;
  }

  get currentEntityId(): string | undefined {
    return this.entityId;
  }

  get page(): DraftPage | undefined {
    return this.session?.page;
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("dragonglass", "dg-editor-view");
    const accent = resolveAccent(this.plugin.settings);
    if (accent) this.contentEl.style.setProperty("--dg-accent", accent);
    this.unsubscribe.push(
      this.plugin.onContentReloaded(() => {
        this.render();
        this.refresh();
      }),
    );
  }

  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu(menu, source);
    const page = this.session?.page;
    if (!page) return;
    if (page.target.type === "patch")
      menu.addItem((item) =>
        item
          .setTitle("Save to a different patch…")
          .setIcon("file-diff")
          .setSection("action")
          .onClick(() => void this.save(true)),
      );
    menu.addItem((item) =>
      item
        .setTitle("Discard draft…")
        .setIcon("trash-2")
        .setSection("danger")
        .setWarning(true)
        .onClick(() => void this.discard()),
    );
  }

  // -- the two states ---------------------------------------------------------------------

  /** Clears whatever the tab showed: the page, the draft's session and the header's actions. */
  private async reset(): Promise<void> {
    this.unmount();
    for (const el of this.viewActions) el.remove();
    this.viewActions = [];
    this.saveButton = undefined;
    this.offSession?.();
    this.offSession = undefined;
    if (this.session) await this.session.close();
    this.session = undefined;
    this.entityId = undefined;
    this.draftId = undefined;
  }

  private async showEntity(entityId: string): Promise<void> {
    await this.reset();
    this.entityId = entityId;
    const edit: HTMLElement = this.addAction("pencil", "Edit", () => void showEditMenu(this.plugin, entityId, edit));
    this.viewActions.push(edit);
    await this.plugin.indexFor();
    this.render();
    this.refresh();
  }

  private async showDraft(draftId: string): Promise<void> {
    await this.reset();
    this.draftId = draftId;
    const page = this.plugin.editorDrafts.get(draftId);
    if (!page) {
      this.contentEl.empty();
      const gone = this.contentEl.createDiv({ cls: "dg-editor-gone" });
      gone.createSpan({ text: "This draft is gone: it was saved and closed, or discarded." });
      gone.createEl("button", { text: "Close" }).addEventListener("click", () => this.leaf.detach());
      this.refresh();
      return;
    }
    this.session = new DraftSession(page, this.plugin.editorDrafts);
    this.offSession = this.session.subscribe(() => this.refresh());
    this.saveButton = this.addAction("save", "Save", () => void this.save());
    this.viewActions.push(this.saveButton);
    await this.plugin.indexFor();
    this.render();
    this.refresh();
  }

  /** The vault's index, the names and ids the page reads. */
  private get index(): ContentIndex | undefined {
    return this.plugin.vaultIndex;
  }

  private render(): void {
    if (!this.session && !this.entityId) return;
    if (!this.root) {
      this.contentEl.empty();
      this.root = createRoot(this.contentEl.createDiv({ cls: "dg-editor-mount" }));
    }
    const body = this.session
      ? createElement(ContentPage, { mode: "edit", session: this.session, index: this.index })
      : createElement(ReadTab, { plugin: this.plugin, entityId: this.entityId!, index: this.index });
    this.root.render(
      createElement(
        StrictMode,
        null,
        createElement(
          PluginContext.Provider,
          { value: { plugin: this.plugin, app: this.app, view: this } },
          createElement(ShellContext.Provider, { value: this.shell }, createElement(TabLayout, { plugin: this.plugin }, body)),
        ),
      ),
    );
  }

  /** A section whose id another element in the same source holds: saving would overwrite it. */
  private blockedBy(): string | undefined {
    const page = this.session?.page;
    if (!page) return undefined;
    const index = this.index;
    const key = targetSource(page);
    for (const c of pageIdCollisions(page, idHolders(index), key ? index?.sourceName(key) : undefined).values()) if (c.severity === "error") return c.message;
    return undefined;
  }

  /** The title's dot and the Save action follow the draft. */
  private refresh(): void {
    const off = !this.session?.dirty || this.blockedBy() !== undefined;
    this.saveButton?.toggleClass("is-disabled", off);
    this.saveButton?.setAttr("aria-disabled", off ? "true" : "false");
    // Not in the public API, but it is how a view asks for its tab header to be redrawn; the
    // view's own header title is only set when it opens.
    (this.leaf as unknown as { updateHeader?: () => void }).updateHeader?.();
    (this as unknown as { titleEl?: HTMLElement }).titleEl?.setText(this.getDisplayText());
  }

  /** Saves to the draft's source, or to its patch; `choosePatch` asks for another patch first. */
  async save(choosePatchAgain = false): Promise<void> {
    const session = this.session;
    if (!session || this.saving) return;
    if (!session.dirty) {
      if (choosePatchAgain) new Notice("Nothing to save yet.");
      return;
    }
    const blocked = this.blockedBy();
    if (blocked) {
      new Notice(`Not saved: ${blocked}`);
      return;
    }
    this.saving = true;
    try {
      const page = session.page;
      if (page.target.type === "source") {
        const target = this.plugin.sources.targetFor(page.target.sourceKey);
        if (!target) {
          new Notice("The source this page saves to isn't loaded.");
          return;
        }
        const outcome = await saveDraft(this.plugin.sources, target, page, Date.now);
        session.replace(outcome.page);
        new Notice(outcome.message, outcome.message.includes("\n") ? 10000 : 5000);
        // The new elements reach the index without a restart.
        if (outcome.wrote) await this.plugin.reloadSource(target.key);
      } else {
        const path = await choosePatch(this.plugin, choosePatchAgain ? undefined : page.target.path, choosePatchAgain);
        if (!path) return;
        // The choice is kept, whatever the save comes to.
        if (path !== page.target.path) session.replace({ ...session.page, target: { type: "patch", path } });
        const outcome = await savePatchDraft(this.plugin, session.page, path, Date.now);
        if (!outcome) return;
        session.replace(outcome.page);
        new Notice(outcome.message, outcome.message.includes("\n") ? 10000 : 5000);
      }
      this.refresh();
    } catch (e) {
      new Notice(`Not saved: ${e instanceof Error ? e.message : String(e)}`, 10000);
    } finally {
      this.saving = false;
    }
  }

  private async discard(): Promise<void> {
    const page = this.session?.page;
    if (!page) return;
    const ok = await ConfirmModal.ask(this.app, "Discard draft", `Discard your changes to "${page.root.element.name || "this page"}"? Nothing saved is touched.`, "Discard");
    if (!ok) return;
    this.unmount();
    this.session?.discard();
    this.session = undefined;
    await this.plugin.editorDrafts.flush();
    this.leaf.detach();
  }

  private unmount(): void {
    this.root?.unmount();
    this.root = undefined;
  }

  async onClose(): Promise<void> {
    for (const off of this.unsubscribe) off();
    this.unsubscribe = [];
    this.offSession?.();
    // React first, so every editor is destroyed before the draft is written.
    this.unmount();
    this.contentEl.empty();
    if (this.session) await this.session.close(this.keepDraft);
    this.session = undefined;
  }
}

/** A read tab: the page as the vault resolves it now. */
function ReadTab({ plugin, entityId, index }: { plugin: DragonglassPlugin; entityId: string; index?: ContentIndex }): ReactNode {
  const page = readPage(plugin.catalog, entityId);
  if (!page) return createElement("p", { className: "dg-editor-muted" }, "This element is no longer available.");
  return createElement(ContentPage, { mode: "read", page, index });
}

// -- the "Edit content" command ---------------------------------------------------------------

async function startFrom(plugin: DragonglassPlugin, picked: PickedPage, index: ContentIndex): Promise<void> {
  if (picked.type === "existing") {
    const stored = plugin.editorDrafts.get(picked.id);
    if (stored?.target.type === "source" && stored.target.sourceKey === picked.sourceKey) return openDraft(plugin, picked.id);
  }
  const page =
    picked.type === "existing"
      ? await loadExisting(plugin, picked.id, picked.sourceKey, index, picked.id)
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

export function registerContentPageView(plugin: DragonglassPlugin): void {
  plugin.registerView(CONTENT_PAGE_VIEW, (leaf) => new ContentPageView(leaf, plugin));

  plugin.addCommand({
    id: "edit-content",
    name: "Edit content",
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
      const view = plugin.app.workspace.getActiveViewOfType(ContentPageView);
      const draftId = view?.currentDraftId;
      if (!view || !draftId) return false;
      if (!checking)
        void (async () => {
          view.keepDraft = true;
          const leaf = view.leaf;
          await leaf.setViewState({ type: "empty" });
          await leaf.setViewState({ type: CONTENT_PAGE_VIEW, active: true, state: { draftId } });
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
