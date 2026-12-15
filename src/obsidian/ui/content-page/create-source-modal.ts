/**
 * The content manager's "Create a source" form in a modal of its own, for a duplicate with
 * nowhere to go: the same `CreateSourceScreen`, so there is one form. Resolves to the new
 * source's key, or undefined when it is backed out of or dismissed.
 */

import { Component, Modal, type App } from "obsidian";
import { StrictMode, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import type DragonglassPlugin from "../../../main";
import type { SourceKey } from "../../../core/types";
import { CreateSourceScreen } from "../content-management/CreateSourceScreen";
import { PluginContext } from "../context";

export class CreateSourceModal extends Modal {
  private root?: Root;
  private readonly component = new Component();
  private created?: SourceKey;

  private constructor(
    app: App,
    private readonly plugin: DragonglassPlugin,
    private readonly resolve: (key: SourceKey | undefined) => void,
  ) {
    super(app);
  }

  static ask(plugin: DragonglassPlugin): Promise<SourceKey | undefined> {
    return new Promise((resolve) => new CreateSourceModal(plugin.app, plugin, resolve).open());
  }

  onOpen(): void {
    this.modalEl.addClass("dg-cm-modal");
    this.contentEl.addClass("dragonglass");
    this.component.load();
    this.root = createRoot(this.contentEl.createDiv({ cls: "dg-cm-host" }));
    this.root.render(
      createElement(
        StrictMode,
        null,
        createElement(
          PluginContext.Provider,
          { value: { plugin: this.plugin, app: this.app, view: this.component } },
          createElement(CreateSourceScreen, {
            onBack: () => this.close(),
            onCreated: (key: SourceKey) => {
              this.created = key;
              this.close();
            },
          }),
        ),
      ),
    );
  }

  onClose(): void {
    this.root?.unmount();
    this.root = undefined;
    this.component.unload();
    this.contentEl.empty();
    this.resolve(this.created);
  }
}
