/**
 * The content browser's tab (docs/specs/content-browser-landing-spec.md): a workspace view of
 * its own in the main pane, one at most. Its state is the route stack, so a restart reopens it
 * on the same page; back (its own button, or Alt+Left on a desktop) pops one route.
 */

import { ItemView, Platform, type WorkspaceLeaf } from "obsidian";
import { StrictMode, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type DragonglassPlugin from "../../../main";
import { canPop, initialStack, pop, restoreStack, serialiseStack, type RouteStack } from "../../../core/browser/route";
import { ContentManagementModal } from "../../content-management-modal";
import { resolveAccent } from "../../settings";
import { PluginContext } from "../context";
import { ContentBrowser } from "./ContentBrowser";
import { CONTENT_BROWSER_VIEW } from "./open-content-browser";

export class ContentBrowserView extends ItemView {
  private root?: Root;
  private stack: RouteStack = initialStack();

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: DragonglassPlugin,
  ) {
    super(leaf);
    this.navigation = false;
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

  async setState(state: unknown, result: Parameters<ItemView["setState"]>[1]): Promise<void> {
    await super.setState(state, result);
    const saved = (state as { stack?: unknown } | undefined)?.stack;
    if (saved !== undefined) this.navigate(restoreStack(saved));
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
          createElement(ContentBrowser, {
            stack: this.stack,
            navigate: (stack) => this.navigate(stack),
            autoFocus: !Platform.isMobile,
            openContentManagement: () => new ContentManagementModal(this.app, this.plugin).open(),
          }),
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
