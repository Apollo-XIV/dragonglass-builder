/**
 * The content browser's tab (docs/specs/content-browser-landing-spec.md): a workspace view of
 * its own in the main pane, one at most. Its state is the route stack, so a restart reopens it
 * on the same page with the same selection. Back is the bar's button, Alt+Left on a desktop,
 * and a phone's back gesture, which closes the reader's sheet first.
 */

import { ItemView, Notice, Platform, type WorkspaceLeaf } from "obsidian";
import { StrictMode, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type DragonglassPlugin from "../../../main";
import { canPop, initialStack, pop, restoreStack, serialiseStack, stackFor, type BrowserTarget, type RouteStack } from "../../../core/browser/route";
import { isListed } from "../../../core/content/browse-categories";
import { claimBack } from "../../back-button";
import { ContentManagementModal } from "../../content-management-modal";
import { resolveAccent } from "../../settings";
import { PluginContext } from "../context";
import { NO_DRAFTS } from "../builder/drafts";
import { ShellContext, createHaptics, type Shell } from "../narrow/platform";
import { ContentBrowser } from "./ContentBrowser";
import { CONTENT_BROWSER_VIEW } from "./open-content-browser";

export class ContentBrowserView extends ItemView {
  private root?: Root;
  private stack: RouteStack = initialStack();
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
      // Per vault, as the character views keep theirs.
      prefs: {
        get: <T,>(key: string) => (app.loadLocalStorage(`dragonglass-${key}`) ?? undefined) as T | undefined,
        set: (key, value) => app.saveLocalStorage(`dragonglass-${key}`, value),
      },
      drafts: NO_DRAFTS,
      setTitle: () => {},
      openSheet: () => {},
      setLayout: () => {},
      // Only a phone has a back gesture to claim; a desktop's Escape is the sheet host's.
      claimBack: (onBack) => (Platform.isMobileApp ? claimBack(app, onBack) : () => {}),
      addMenuItem: () => () => {},
    };
  }

  getViewType(): string {
    return CONTENT_BROWSER_VIEW;
  }

  getIcon(): string {
    return "library";
  }

  getDisplayText(): string {
    return "Content browser";
  }

  getState(): Record<string, unknown> {
    return { ...super.getState(), stack: serialiseStack(this.stack) };
  }

  /** `stack`: a saved place. `target`: where `openContentBrowser` asked to go, worked out once the index exists. */
  async setState(state: unknown, result: Parameters<ItemView["setState"]>[1]): Promise<void> {
    await super.setState(state, result);
    const { stack, target } = (state ?? {}) as { stack?: unknown; target?: BrowserTarget };
    if (target) await this.goTo(target);
    else if (stack !== undefined) this.navigate(restoreStack(stack));
  }

  private async goTo(target: BrowserTarget): Promise<void> {
    await this.plugin.indexFor();
    const catalog = this.plugin.catalog;
    const { stack, unsupported } = stackFor(target, (id) => {
      const entity = catalog.entity(id, "vault");
      const element = entity?.element ?? entity?.unpatched;
      if (!element) return undefined;
      return { kind: element.kind, listed: isListed(catalog.kinds("vault").find((d) => d.key === element.kind)) };
    });
    if (unsupported === "sourcebook") new Notice("A sourcebook has no page in the content browser yet.");
    this.navigate(stack);
  }

  /** Where the browser is now; saved with the layout, so a restart reopens it here. */
  navigate(stack: RouteStack): void {
    this.stack = stack;
    this.render();
    this.app.workspace.requestSaveLayout();
  }

  async onOpen(): Promise<void> {
    this.contentEl.addClass("dragonglass", "dg-browser-view");
    if (Platform.isPhone) this.contentEl.addClass("is-compact");
    const accent = resolveAccent(this.plugin.settings);
    if (accent) this.contentEl.style.setProperty("--dg-accent", accent);
    this.registerDomEvent(this.containerEl, "keydown", (e) => {
      if (e.altKey && e.key === "ArrowLeft" && !e.ctrlKey && !e.metaKey && !e.shiftKey && canPop(this.stack)) {
        e.preventDefault();
        this.navigate(pop(this.stack));
      }
    });
    this.render();
    // The vault's index is only built once something asks for it; until then the page is empty.
    await this.plugin.indexFor();
    this.render();
  }

  private render(): void {
    if (!this.root) {
      this.contentEl.empty();
      this.root = createRoot(this.contentEl.createDiv({ cls: "dg-browser-mount" }));
    }
    this.root.render(
      createElement(
        StrictMode,
        null,
        createElement(
          PluginContext.Provider,
          { value: { plugin: this.plugin, app: this.app, view: this } },
          createElement(
            ShellContext.Provider,
            { value: this.shell },
            createElement(ContentBrowser, {
              stack: this.stack,
              navigate: (stack) => this.navigate(stack),
              autoFocus: !Platform.isMobile,
              openContentManagement: () => new ContentManagementModal(this.app, this.plugin).open(),
            }),
          ),
        ),
      ),
    );
  }

  async onClose(): Promise<void> {
    this.root?.unmount();
    this.root = undefined;
    this.contentEl.empty();
  }
}

export function registerContentBrowser(plugin: DragonglassPlugin): void {
  plugin.registerView(CONTENT_BROWSER_VIEW, (leaf) => new ContentBrowserView(leaf, plugin));
}
