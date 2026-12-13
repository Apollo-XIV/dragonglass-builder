/**
 * What the Sources screens ask Obsidian for: signing in to GitHub for a location, choosing a
 * vault folder, a zip or a folder on this device, and opening a location where it lives (the
 * repo on GitHub, the folder in the file explorer). The screens stay free of the plumbing.
 */

import { FileSystemAdapter, FuzzySuggestModal, Platform, TFile, TFolder, type App } from "obsidian";
import type { LocationRef } from "../core/types";
import { locationKey, normaliseVaultPath } from "../core/sources";
import type DragonglassPlugin from "../main";
import { ensureLogin } from "./github-login-modal";
import { pickFolder } from "./native-dialog";

/**
 * Signs in to GitHub (or unlocks the saved login), then reads `location` again with it. A vault
 * location that had no auth is given the login's, since a repo that wanted signing in for is
 * a private one.
 */
export function signInFor(plugin: DragonglassPlugin, location: LocationRef | undefined, then?: () => void): void {
  ensureLogin(plugin.app, async () => {
    if (location) {
      const key = locationKey(location);
      if (!location.auth && plugin.settings.locations.some((l) => locationKey(l) === key)) {
        plugin.settings.locations = plugin.settings.locations.map((l) => (locationKey(l) === key ? { ...l, auth: { type: "oauth" } } : l));
        plugin.sources.invalidate(key);
        await plugin.saveSettings();
      } else {
        plugin.sources.refresh(location);
        await plugin.reloadSources();
      }
    }
    then?.();
  });
}

/** Chooses one of the vault's folders. */
export function pickVaultFolder(app: App): Promise<string | undefined> {
  const folders = app.vault
    .getAllLoadedFiles()
    .filter((f): f is TFolder => f instanceof TFolder)
    .map((f) => f.path);
  return VaultPathModal.pick(app, folders, "Choose a folder in your vault");
}

/**
 * Chooses a zip: on a desktop the system's file dialog, and a file in the vault is given by its
 * vault path; on a phone one of the vault's own `.zip` files, since that is all a phone can read.
 */
export async function pickZip(app: App): Promise<string | undefined> {
  if (Platform.isDesktopApp) {
    const path = await chooseFileOnDisk(app, ".zip");
    if (!path) return undefined;
    const base = app.vault.adapter instanceof FileSystemAdapter ? app.vault.adapter.getBasePath().replace(/\\/g, "/") : undefined;
    const clean = path.replace(/\\/g, "/");
    return base && clean.startsWith(`${base}/`) ? normaliseVaultPath(clean.slice(base.length + 1)) : path;
  }
  const zips = app.vault
    .getFiles()
    .filter((f: TFile) => f.extension.toLowerCase() === "zip")
    .map((f) => f.path);
  return VaultPathModal.pick(app, zips, zips.length ? "Choose a .zip in your vault" : "No .zip files in your vault yet");
}

/** A folder on this device, desktop only. */
export function pickLocalPath(defaultPath?: string): Promise<string | undefined> {
  return pickFolder(defaultPath);
}

/** Opens a location where it lives: the repo (or one of its releases) on GitHub, a vault folder in the file explorer. */
export function openLocation(app: App, location: Pick<LocationRef, "type" | "location">, release?: string): void {
  if (location.type === "github") {
    window.open(`https://github.com/${location.location}${release ? `/releases/tag/${encodeURIComponent(release)}` : ""}`);
    return;
  }
  if (location.type !== "vault") return;
  const folder = app.vault.getAbstractFileByPath(normaliseVaultPath(location.location));
  // The file explorer's reveal isn't in the public API; without it, nothing happens.
  const explorer = (app as unknown as { internalPlugins?: { getPluginById?: (id: string) => { instance?: { revealInFolder?: (f: unknown) => void } } | undefined } }).internalPlugins
    ?.getPluginById?.("file-explorer")
    ?.instance;
  if (folder && explorer?.revealInFolder) explorer.revealInFolder(folder);
}

/** Whether there is already something at a vault folder or a path on this device, for making a new one there. */
export function pathExists(app: App, location: Pick<LocationRef, "type" | "location">): boolean {
  if (location.type === "vault") return !!app.vault.getAbstractFileByPath(normaliseVaultPath(location.location));
  if (location.type !== "path" || !Platform.isDesktopApp) return false;
  const fs: typeof import("node:fs") = require("node:fs");
  return fs.existsSync(location.location);
}

/** Whether a location can be opened where it lives. */
export function canOpenLocation(location: Pick<LocationRef, "type">): boolean {
  return location.type === "github" || location.type === "vault";
}

/** The real path of a file chosen in Electron's file dialog; undefined when cancelled. */
function chooseFileOnDisk(app: App, accept: string): Promise<string | undefined> {
  void app;
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.addEventListener("change", () => resolve((input.files?.[0] as (File & { path?: string }) | undefined)?.path || undefined));
    input.addEventListener("cancel", () => resolve(undefined));
    input.click();
  });
}

/** Picks one of a list of vault paths by fuzzy search. */
class VaultPathModal extends FuzzySuggestModal<string> {
  private chosen?: string;

  private constructor(
    app: App,
    private readonly paths: string[],
    private readonly resolve: (path: string | undefined) => void,
  ) {
    super(app);
  }

  static pick(app: App, paths: string[], placeholder: string): Promise<string | undefined> {
    return new Promise((resolve) => {
      const modal = new VaultPathModal(app, paths, resolve);
      modal.setPlaceholder(placeholder);
      modal.open();
    });
  }

  getItems(): string[] {
    return this.paths;
  }

  getItemText(path: string): string {
    return path;
  }

  onChooseItem(path: string): void {
    this.chosen = path;
  }

  onClose(): void {
    super.onClose();
    // Obsidian closes the modal before it reports the choice, so the answer waits a tick.
    window.setTimeout(() => this.resolve(this.chosen), 0);
  }
}
