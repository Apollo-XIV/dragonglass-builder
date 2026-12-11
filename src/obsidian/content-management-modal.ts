/**
 * Content Management at the vault's scope: opened from the settings' "Manage Content and
 * Sources", over the settings the way Obsidian's own theme browser opens (a modal, which a
 * phone shows full screen). Each section's Edit screen is, for now, the phase-1 controls
 * (`VaultSourcesSettings`), drawn into the pushed screen.
 */

import { Component, Modal, Platform, type App } from "obsidian";
import { StrictMode, createElement, useEffect, useMemo, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type DragonglassPlugin from "../main";
import { claimBack } from "./back-button";
import { ContentManagement } from "./ui/content-management/ContentManagement";
import { PluginContext } from "./ui/context";
import { ShellContext, useShell, type Shell } from "./ui/narrow/platform";
import { VaultSourcesSettings } from "./vault-sources-settings";

export class ContentManagementModal extends Modal {
  private root?: Root;
  private readonly component = new Component();

  constructor(
    app: App,
    private readonly plugin: DragonglassPlugin,
  ) {
    super(app);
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
          createElement(VaultShell, { app: this.app }, createElement(VaultContentManagement, { plugin: this.plugin })),
        ),
      ),
    );
  }

  onClose(): void {
    this.root?.unmount();
    this.root = undefined;
    this.component.unload();
    this.contentEl.empty();
  }
}

/** The default shell, with a phone's back button claimable, so it steps out of an Edit screen before it closes the modal. */
function VaultShell({ app, children }: { app: App; children?: ReactNode }): ReactNode {
  const base = useShell();
  const shell = useMemo<Shell>(() => ({ ...base, claimBack: (onBack) => (Platform.isMobileApp ? claimBack(app, onBack) : () => {}) }), [base, app]);
  return createElement(ShellContext.Provider, { value: shell }, children);
}

function VaultContentManagement({ plugin }: { plugin: DragonglassPlugin }): ReactNode {
  return createElement(ContentManagement, {
    scope: "vault",
    subtitle: "Vault-Wide",
    profileScope: () => ({ scope: "vault" as const, config: plugin.settings }),
    profileName: plugin.app.vault.getName(),
    imported: plugin.settings.importedProfile,
    renderEdit: () => createElement(PhaseOneControls, { plugin }),
  });
}

/** The phase-1 settings controls, drawn with Obsidian's `Setting` into the Edit screen. */
function PhaseOneControls({ plugin }: { plugin: DragonglassPlugin }): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    const controls = new VaultSourcesSettings(plugin.app, plugin, ref.current);
    controls.display();
    return () => controls.hide();
  }, [plugin]);
  return createElement("div", { ref, className: "dg-cm-phase-one" });
}
