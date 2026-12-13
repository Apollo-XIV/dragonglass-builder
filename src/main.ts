import { FileView, Notice, Platform, Plugin, TFile, TFolder, normalizePath, type TAbstractFile } from "obsidian";
import type { ContentIndex } from "./core/content";
import type { FileKind, LocationRef, SourcesFile } from "./core/types";
import {
  LOCAL_PATCH_EXTENSION,
  addPickedSources,
  describeLocation,
  forgetPatchIn,
  locationKey,
  normaliseVaultPath,
  renameLocalPatch,
  repointLocation,
  type DiscoveredSource,
  type EffectiveSources,
} from "./core/sources";
import { exportAvatar } from "./obsidian/avatar-actions";
import { CharacterStore } from "./obsidian/character-store";
import {
  DEFAULT_FILE_NAMES,
  blankBuild,
  blankDetails,
  blankInventory,
  blankSheet,
  blankSources,
  blankSpells,
  blankState,
  characterSheetPath,
  clickedExplorerFolder,
  folderOf,
  serialiseJson,
} from "./obsidian/character-files";
import {
  EXPORT_EXTENSION,
  ExportError,
  embedReader,
  exportDocument,
  exportText,
  unsavedWarning,
  writeExport,
} from "./obsidian/export-character";
import { registerExplorerBadges } from "./obsidian/explorer-badges";
import { EXPORT_VIEW, ExportFileView } from "./obsidian/export-view";
import { registerGameIcons } from "./obsidian/icons";
import { DragonglassSettingTab } from "./obsidian/settings-tab";
import { DEFAULT_SETTINGS, hasOldSources, withDefaults, type DragonglassSettings, type LocationDates } from "./obsidian/settings";
import { SourceManager, type LocationRead } from "./obsidian/sources";
import { createSource, type CreatedSource, type NewSourceInput } from "./obsidian/content-editor";
import { ScopeIndexes } from "./obsidian/scope-index";
import { makeCatalog } from "./obsidian/catalog";
import type { Catalog } from "./core/content/catalog";
import { addLocation, reconcileRead, removeLocation, renameInSourcesFile, scanLocalPatches, vaultSourceRoots } from "./obsidian/source-config";
import { PATCH_VIEW, PatchFileView } from "./obsidian/patch-view";
import { UPDATE_CHECK_MS, UpdatesModal, applyUpdates, scanForUpdates, type UpdateOffer } from "./obsidian/source-updates";
import { DRAGONGLASS_VIEW, DragonglassFileView } from "./obsidian/view";
import type { Draft, DraftStore } from "./obsidian/ui/builder/drafts";
import { NewCharacterModal } from "./obsidian/modals/new-character";
import { booksInScope } from "./obsidian/ui/content-management/sourcebooks";
import type { DraftPage } from "./core/editor/draft";
import type { EditorDraftHost } from "./obsidian/ui/editor-prototype/draft-store";
import { registerContentEditorView, setContentEditorCommands } from "./obsidian/ui/editor-prototype/ContentEditorView";
import { registerContentBrowser } from "./obsidian/ui/browser/ContentBrowserView";
import { openContentBrowser } from "./obsidian/ui/browser/open-content-browser";

export default class DragonglassPlugin extends Plugin {
  settings: DragonglassSettings = DEFAULT_SETTINGS;
  sources!: SourceManager;

  /**
   * Builder drafts, by character folder (spec 7.9). They live in the plugin's
   * own data rather than in the vault, because the whole point of a draft is
   * that the character's files still say what the character is.
   */
  private drafts: Record<string, Draft> = {};
  private draftTimer = 0;

  readonly draftStore: DraftStore = {
    get: (folder) => this.drafts[folder],
    set: (folder, draft) => {
      this.drafts[folder] = draft;
      this.scheduleDraftSave();
    },
    clear: (folder) => {
      if (!(folder in this.drafts)) return;
      delete this.drafts[folder];
      this.scheduleDraftSave();
    },
  };

  /** The content editor prototype's drafts, by draft id: plugin data, like the builder's. */
  private editorDraftData: Record<string, DraftPage> = {};
  private editorDraftTimer = 0;

  readonly editorDrafts: EditorDraftHost = {
    get: (draftId) => this.editorDraftData[draftId],
    set: (page) => {
      this.editorDraftData[page.draftId] = page;
      if (this.editorDraftTimer) window.clearTimeout(this.editorDraftTimer);
      this.editorDraftTimer = window.setTimeout(() => {
        this.editorDraftTimer = 0;
        void this.persist();
      }, 500);
    },
    delete: (draftId) => {
      delete this.editorDraftData[draftId];
    },
    flush: async () => {
      if (this.editorDraftTimer) window.clearTimeout(this.editorDraftTimer);
      this.editorDraftTimer = 0;
      await this.persist();
    },
  };

  /** One store per character folder, shared by every view showing that character. */
  private stores = new Map<string, { store: CharacterStore; refs: number }>();
  /** One index per sources configuration; see `scope-index.ts`. */
  scopes!: ScopeIndexes;
  /** What the sources UI and the content browser read (spec §7.1); see `obsidian/catalog.ts`. */
  catalog!: Catalog;
  /** The vault's own index, once built: the catalog's `"vault"` scope. */
  vaultIndex?: ContentIndex;
  /** Set by `loadSettings` when old-shape sources were reset, so the notice is shown once the plugin is up. */
  private sourcesWereReset = false;
  /** Newer releases found by the last scan; empty until one has run. */
  updateOffers: UpdateOffer[] = [];
  /** Location key to why the last scan couldn't check it. */
  updateProblems = new Map<string, string>();
  /** When each location's releases were last looked at, by `locationKey`, this session. */
  readonly locationChecked = new Map<string, number>();
  private updateListeners = new Set<() => void>();
  private scanning = false;

  async onload(): Promise<void> {
    await this.loadSettings();
    registerGameIcons();
    this.sources = new SourceManager(this.app, this.manifest.dir ?? "", this.settings.caching);
    this.scopes = new ScopeIndexes({
      sources: this.sources,
      config: () => this.settings,
      readVaultFile: (path) => this.readVaultText(path),
    });
    this.sources.onDiscovered((read) => this.onLocationRead(read));
    this.catalog = makeCatalog({
      config: () => this.settings,
      sources: this.sources,
      localPatches: () => this.scopes.localPatches(),
      characters: () => [...this.stores].map(([folder, { store }]) => [folder, { sources: store.data.sources, index: store.index }] as const),
      vaultIndex: () => this.vaultIndex,
      updateProblems: () => this.updateProblems,
    });
    if (this.sourcesWereReset) {
      new Notice("Dragonglass: content sources are now set up by location. Your old source list was reset to the default SRD locations; add your own again in the plugin settings.", 15000);
      await this.persist();
    }

    // Obsidian binds one view type per extension, so the single view reads each
    // file's `kind` and renders the matching viewer.
    this.registerView(DRAGONGLASS_VIEW, (leaf) => new DragonglassFileView(leaf, this));
    this.registerExtensions(["5e"], DRAGONGLASS_VIEW);

    // Local patches and table profiles open as a plain read-only summary (spec §4.4).
    this.registerView(PATCH_VIEW, (leaf) => new PatchFileView(leaf, this));
    this.registerExtensions([LOCAL_PATCH_EXTENSION, "5etable"], PATCH_VIEW);

    // Exports get an extension of their own: Obsidian lists no .json file, and
    // registering .json would take every other one in the vault.
    this.registerView(EXPORT_VIEW, (leaf) => new ExportFileView(leaf));
    this.registerExtensions([EXPORT_EXTENSION], EXPORT_VIEW);

    registerContentEditorView(this);
    setContentEditorCommands(this, this.settings.experimentalContentEditor);

    registerContentBrowser(this);
    this.addRibbonIcon("library", "Open content browser", () => openContentBrowser(this.app, {}));
    this.addCommand({
      id: "open-content-browser",
      name: "Open content browser",
      callback: () => openContentBrowser(this.app, {}),
    });

    this.addSettingTab(new DragonglassSettingTab(this.app, this));

    const newCharacter = (parent?: string) =>
      new NewCharacterModal(this.app, this, (folder) => void this.openCharacter(folder, "build"), parent).open();

    this.addRibbonIcon("dg-d20", "New character", () => newCharacter());

    // The same "file-menu" event serves the desktop right-click and the mobile long-press, and
    // "action-primary" is the section holding New note / New folder / New canvas.
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        if (!(file instanceof TFolder)) return;
        menu.addItem((item) =>
          item
            .setTitle("New character")
            .setIcon("dg-d20")
            .setSection("action-primary")
            .onClick(() => newCharacter(file.path)),
        );
      }),
    );

    this.addCommand({
      id: "new-character",
      name: "New character",
      callback: () => newCharacter(),
    });

    this.addCommand({
      id: "scan-source-updates",
      name: "Scan sources for updates",
      callback: () => void this.checkForUpdates(true),
    });

    // Quietly, a little after start so it never competes with the first load, then every few hours.
    const scheduled = (): void => {
      if (this.settings.autoCheckUpdates) void this.checkForUpdates(false);
    };
    this.registerInterval(window.setTimeout(scheduled, 30_000));
    this.registerInterval(window.setInterval(scheduled, UPDATE_CHECK_MS));

    this.addCommand({
      id: "reload-sources",
      name: "Reload content sources",
      callback: () => void this.reloadSources(),
    });

    this.addCommand({
      id: "open-sheet",
      name: "Open character sheet for the active file",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "5e") return false;
        if (!checking) void this.openCharacter(folderOf(file.path));
        return true;
      },
    });

    this.addCommand({
      id: "export-character",
      name: "Export character",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "5e") return false;
        if (!checking) void this.exportCharacter(folderOf(file.path), file.path);
        return true;
      },
    });

    this.addCommand({
      id: "export-character-to-clipboard",
      name: "Export character to clipboard",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveFile();
        if (!file || file.extension !== "5e") return false;
        if (!checking) void this.exportCharacter(folderOf(file.path), file.path, "clipboard");
        return true;
      },
    });

    // A click on a character's folder (marked with a d20, see explorer-badges.ts) opens its
    // sheet instead of toggling the folder; the chevron still toggles. Capture phase, so it
    // runs before the explorer's own handler. A middle click always opens a new tab, as it
    // does for a file. On a phone the explorer is a drawer over the page, and Obsidian closes
    // it when a file is opened from it, so this does too.
    const onExplorerClick = (evt: MouseEvent, newTab: boolean): void => {
      const target = evt.target instanceof Element ? evt.target : null;
      const indicator = target
        ?.closest(".nav-folder-title")
        ?.querySelector(".nav-folder-collapse-indicator, .collapse-icon")
        ?.getBoundingClientRect();
      const chevron = indicator ? { x: evt.clientX, left: indicator.left, right: indicator.right } : undefined;
      const folder = clickedExplorerFolder(target, evt, chevron);
      if (folder === null) return;
      if (!(this.app.vault.getAbstractFileByPath(characterSheetPath(folder)) instanceof TFile)) return;
      evt.preventDefault();
      evt.stopPropagation();
      void this.openCharacter(folder, "sheet", newTab ? "tab" : "reuse");
      if (Platform.isPhone) this.closeDrawerHolding(target);
    };
    this.registerDomEvent(document, "click", (evt) => onExplorerClick(evt, false), true);
    registerExplorerBadges(this, this.app);
    this.registerDomEvent(
      document,
      "auxclick",
      (evt) => {
        if (evt.button === 1) onExplorerClick(evt, true);
      },
      true,
    );

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (isLocalPatch(file) || oldPath.toLowerCase().endsWith(`.${LOCAL_PATCH_EXTENSION}`)) void this.onLocalPatchRenamed(oldPath, file.path);
        const entry = this.stores.get(folderOf(oldPath));
        // A renamed folder invalidates the store keyed by its old path.
        if (entry) void this.reloadSources();
      }),
    );

    // Local patches anywhere in the vault are listed, new ones off (spec §4.4). The file index
    // is only complete once the layout is ready.
    this.app.workspace.onLayoutReady(() => void this.syncLocalPatches());
    this.registerEvent(this.app.vault.on("create", (file) => (isLocalPatch(file) ? void this.syncLocalPatches() : undefined)));
    const patchChanged = (file: TAbstractFile) => (isLocalPatch(file) ? void this.reloadContent() : undefined);
    this.registerEvent(this.app.vault.on("modify", patchChanged));
    this.registerEvent(this.app.vault.on("delete", patchChanged));
  }

  // -- local patches -----------------------------------------------------------

  /** A vault file's text, or undefined when it isn't there. */
  private async readVaultText(path: string): Promise<string | undefined> {
    const file = this.app.vault.getAbstractFileByPath(normalizePath(path));
    return file instanceof TFile ? this.app.vault.cachedRead(file) : undefined;
  }

  /**
   * Lists every `.5epatch` in the vault into `localPatches`, new ones off, and says which are
   * new. A vault folder source's own patch files are its shipped patches, so they are left out:
   * the roots are the vault's sources' and every open character's.
   */
  async syncLocalPatches(): Promise<void> {
    const paths = this.app.vault.getFiles().filter(isLocalPatch).map((f) => f.path);
    const roots = vaultSourceRoots([this.settings, ...[...this.stores.values()].map(({ store }) => store.data.sources ?? {})]);
    const { localPatches, added } = scanLocalPatches(this.settings.localPatches, paths, roots);
    if (JSON.stringify(localPatches) === JSON.stringify(this.settings.localPatches)) return;
    this.settings.localPatches = localPatches;
    await this.persist();
    if (!added.length) return;
    new Notice(
      `New patch file${added.length === 1 ? "" : "s"} found, off until you enable ${added.length === 1 ? "it" : "them"} in the plugin settings: ${added.join(", ")}`,
      10000,
    );
  }

  /** A patch file moved: its toggle and place follow it, in settings and in every character's `sources.5e`. */
  private async onLocalPatchRenamed(from: string, to: string): Promise<void> {
    this.settings.localPatches = renameLocalPatch(this.settings.localPatches, from, to);
    await this.persist();
    for (const { folder, file, path } of await this.characterSourcesFiles(true)) {
      const next = renameInSourcesFile(file as SourcesFile, from, to);
      if (!next) continue;
      const store = this.stores.get(folder)?.store;
      if (store) store.update("sources", next);
      else if (path) await this.app.vault.adapter.write(path, serialiseJson(next));
    }
    await this.syncLocalPatches();
    await this.reloadContent();
  }

  /**
   * A patch file the content manager is deleting: it leaves the vault's list (before the file
   * goes, so the delete isn't read as a file gone missing), stops being the default, and leaves
   * every character's `sources.5e`.
   */
  async forgetLocalPatch(path: string): Promise<void> {
    const clean = normaliseVaultPath(path);
    this.settings = forgetPatchIn(this.settings, clean);
    this.settings.localPatches ??= [];
    if (this.settings.defaultPatch && normaliseVaultPath(this.settings.defaultPatch) === clean) delete this.settings.defaultPatch;
    await this.persist();
    for (const { folder, file, path: at } of await this.characterSourcesFiles(true)) {
      const next = forgetPatchIn(file as SourcesFile, clean);
      if (JSON.stringify(next) === JSON.stringify(file)) continue;
      const store = this.stores.get(folder)?.store;
      if (store) store.update("sources", next);
      else if (at) await this.app.vault.adapter.write(at, serialiseJson(next));
    }
  }

  /** Every character's `sources.5e` the vault holds, parsed, for the patch summary and renames. */
  async characterSourcesFiles(withPath = false): Promise<{ folder: string; file: Partial<SourcesFile>; path?: string }[]> {
    const out: { folder: string; file: Partial<SourcesFile>; path?: string }[] = [];
    for (const f of this.app.vault.getFiles()) {
      if (f.name !== DEFAULT_FILE_NAMES.sources) continue;
      try {
        const file = JSON.parse(await this.app.vault.cachedRead(f)) as Partial<SourcesFile>;
        out.push({ folder: folderOf(f.path), file, ...(withPath ? { path: f.path } : {}) });
      } catch {
        // An unreadable file says nothing about patches.
      }
    }
    return out;
  }

  // -- locations -------------------------------------------------------------

  /**
   * After a location is read: the vault's source list, and the list of each open character
   * that adds the location, take what discovery found (new sources off, gone ones missing),
   * each only from a read at the pin it declares the location at (`reconcileRead`).
   * Saved without a reload: neither changes what loads.
   */
  private onLocationRead(read: LocationRead): void {
    const vault = reconcileRead(this.settings.locations, this.settings.sources, read.location, read.sources);
    if (vault.changed) {
      this.settings.sources = vault.sources;
      void this.persist();
      if (vault.added.length) new Notice(`New in ${describeLocation(read.location)}, off until you enable it: ${vault.added.join(", ")}`, 10000);
      if (vault.missing.length) new Notice(`No longer found in ${describeLocation(read.location)}: ${vault.missing.join(", ")}`, 10000);
    }
    for (const { store } of this.stores.values()) {
      const file = store.data.sources;
      if (!file?.locations?.length) continue;
      const own = reconcileRead(file.locations, file.sources ?? [], read.location, read.sources);
      if (own.changed) store.update("sources", { ...file, sources: own.sources });
    }
    // A vault folder source's patch files are its own, not local patches; a read can find a new one.
    if (read.location.type === "vault") void this.syncLocalPatches();
  }

  /** Adds a location to the vault, reading it first so its sources can be offered. Returns what was read. */
  async addLocation(location: LocationRef): Promise<LocationRead> {
    const read = await this.sources.discover(location);
    if (read.error) return read;
    const next = addLocation(this.settings, location, read.sources);
    this.settings.locations = next.locations;
    this.settings.sources = next.sources;
    // Before the save reloads: a vault folder's own patch files stop being listed as local ones.
    if (location.type === "vault") await this.syncLocalPatches();
    await this.saveSettings();
    return read;
  }

  /**
   * Adds a location with the sources picked from what discovery found (the Sources screen's
   * add flow): those on, the rest listed off, all at the top of the list.
   */
  async addPickedLocation(location: LocationRef, discovered: readonly DiscoveredSource[], picked: ReadonlySet<string>): Promise<void> {
    const next = addPickedSources(this.settings, location, discovered, picked);
    this.settings.locations = next.locations;
    this.settings.sources = next.sources;
    const now = new Date().toISOString();
    this.setLocationDates(locationKey(location), { added: this.settings.locationDates?.[locationKey(location)]?.added ?? now, since: now });
    if (location.type === "vault") await this.syncLocalPatches();
    await this.saveSettings();
  }

  /**
   * Makes a brand-new source (the Sources screen's create flow) and adds its folder to the vault
   * as a location of its own, the source on and at the top of the list.
   */
  async createVaultSource(input: NewSourceInput): Promise<CreatedSource> {
    const created = await createSource(this.sources, input);
    this.settings.locations = [...this.settings.locations, created.location];
    this.settings.sources = [created.entry, ...this.settings.sources];
    const now = new Date().toISOString();
    this.setLocationDates(locationKey(created.location), { added: now, since: now });
    if (created.location.type === "vault") await this.syncLocalPatches();
    await this.saveSettings();
    return created;
  }

  /** Removes one of the vault's locations and every source in it. */
  async removeVaultLocation(location: Pick<LocationRef, "type" | "location">): Promise<void> {
    const key = locationKey(location);
    const next = removeLocation(this.settings, location);
    this.settings.locations = next.locations;
    this.settings.sources = next.sources;
    this.setLocationDates(key, undefined);
    this.sources.invalidate(key);
    this.setOffers(this.updateOffers.filter((o) => o.location !== key));
    await this.saveSettings();
  }

  /** Moves a vault GitHub location to another version, which re-reads it (new sources off, gone ones missing). */
  async repinLocation(key: string, pin: string): Promise<void> {
    this.settings.locations = this.settings.locations.map((l) => (locationKey(l) === key ? { ...l, pin } : l));
    this.setLocationDates(key, { ...this.settings.locationDates?.[key], since: new Date().toISOString() });
    const location = this.settings.locations.find((l) => locationKey(l) === key);
    if (location) this.sources.setUpdate(location, undefined);
    this.sources.invalidate(key);
    this.setOffers(this.updateOffers.filter((o) => o.location !== key));
    await this.saveSettings();
  }

  /**
   * Points a vault location somewhere new — a folder that moved, a zip chosen again — keeping
   * every source's switch, place and patch toggles, in the settings and every character's
   * `sources.5e` that names them.
   */
  async repointVaultLocation(from: Pick<LocationRef, "type" | "location">, to: Pick<LocationRef, "type" | "location">): Promise<void> {
    const before = locationKey(from);
    const next = repointLocation(this.settings, from, to);
    this.settings.locations = next.locations ?? this.settings.locations;
    this.settings.sources = next.sources ?? this.settings.sources;
    const dates = this.settings.locationDates?.[before];
    this.setLocationDates(before, undefined);
    this.setLocationDates(locationKey(to), { ...dates, since: new Date().toISOString() });
    for (const { folder, file, path } of await this.characterSourcesFiles(true)) {
      const moved = repointLocation(file, from, to);
      if (JSON.stringify(moved) === JSON.stringify(file)) continue;
      const store = this.stores.get(folder)?.store;
      if (store) store.update("sources", moved as SourcesFile);
      else if (path) await this.app.vault.adapter.write(path, serialiseJson(moved));
    }
    this.sources.invalidate(before);
    this.sources.invalidate(locationKey(to));
    await this.saveSettings();
  }

  /** Reads a vault location afresh, its cached copy dropped: a URL downloaded again, a zip replaced in place. */
  async refetchLocation(key: string): Promise<void> {
    this.setLocationDates(key, { ...this.settings.locationDates?.[key], since: new Date().toISOString() });
    this.sources.invalidate(key);
    await this.persist();
    await this.reloadSources();
  }

  /** Looks for a newer release of one location now (the Location screen opening). Quietly; a failure is kept as a problem. */
  async checkLocation(location: LocationRef): Promise<void> {
    const key = locationKey(location);
    try {
      const to = await this.sources.latestTag(location);
      this.sources.setUpdate(location, to);
      this.updateProblems.delete(key);
      this.locationChecked.set(key, Date.now());
    } catch (e) {
      this.updateProblems.set(key, e instanceof Error ? e.message : String(e));
    }
    for (const listener of this.updateListeners) listener();
  }

  private setLocationDates(key: string, dates: LocationDates | undefined): void {
    const { [key]: _old, ...rest } = this.settings.locationDates ?? {};
    void _old;
    this.settings.locationDates = dates ? { ...rest, [key]: dates } : rest;
  }

  onunload(): void {
    for (const { store } of this.stores.values()) void store.dispose();
    this.stores.clear();
    // A draft that only exists in the debounce timer would be lost on reload.
    if (this.draftTimer || this.editorDraftTimer) {
      window.clearTimeout(this.draftTimer);
      window.clearTimeout(this.editorDraftTimer);
      this.draftTimer = 0;
      this.editorDraftTimer = 0;
      void this.persist();
    }
  }

  // -- settings --------------------------------------------------------------

  async loadSettings(): Promise<void> {
    const stored = (await this.loadData()) as
      | (Partial<DragonglassSettings> & { drafts?: Record<string, Draft>; editorDrafts?: Record<string, DraftPage> })
      | null;
    this.drafts = stored?.drafts ?? {};
    this.editorDraftData = stored?.editorDrafts ?? {};
    const { drafts, editorDrafts, ...settings } = stored ?? {};
    void drafts;
    void editorDrafts;
    this.sourcesWereReset = hasOldSources(settings);
    this.settings = withDefaults(settings);
  }

  /**
   * Saves a change that only alters which index a scope wants (a patch toggle, the order of
   * local patches) or how one is read (the allow-list): every character looks its index up
   * again, and nothing already loaded is thrown away.
   */
  async saveSettingsAndRefresh(): Promise<void> {
    await this.persist();
    await this.reloadContent();
  }

  /** Saves a change no index or character reads: something only remembered, like which sourcebooks have been seen. */
  async persistSettings(): Promise<void> {
    await this.persist();
  }

  async saveSettings(): Promise<void> {
    await this.persist();
    this.sources.setTier(this.settings.caching);
    await this.reloadSources();
  }

  /** Settings and drafts share one data file, so both are written together. */
  private async persist(): Promise<void> {
    await this.saveData({ ...this.settings, drafts: this.drafts, editorDrafts: this.editorDraftData });
  }

  /** A draft is touched on every edit; the disk doesn't need to hear each one. */
  private scheduleDraftSave(): void {
    if (this.draftTimer) window.clearTimeout(this.draftTimer);
    this.draftTimer = window.setTimeout(() => {
      this.draftTimer = 0;
      void this.persist();
    }, 800);
  }

  /**
   * Builds the character's export and puts it in the configured folder or on the
   * clipboard. Both are the same validated document.
   */
  async exportCharacter(folder: string, fromPath: string, to: "file" | "clipboard" = "file"): Promise<void> {
    const store = await this.acquireStore(folder);
    try {
      const warning = unsavedWarning(store);
      if (warning) new Notice(warning, 8000);
      const doc = await exportDocument(store, {
        sources: this.sources,
        embed: embedReader(this.app, fromPath),
        avatar: (path) => exportAvatar(this.app, path),
        exportedAt: new Date().toISOString(),
        pluginVersion: this.manifest.version,
      });
      if (to === "clipboard") {
        await navigator.clipboard.writeText(exportText(doc));
        new Notice(`Copied ${doc.identity.name} to the clipboard`);
        return;
      }
      const path = await writeExport(this.app.vault.adapter, this.settings.exportFolder, doc);
      this.noticeExported(doc.identity.name, path);
    } catch (e) {
      const lines = e instanceof ExportError ? e.lines : [];
      new Notice([`Export failed: ${e instanceof Error ? e.message : String(e)}`, ...lines].join("\n"), 10000);
    } finally {
      this.releaseStore(folder);
    }
  }

  /**
   * "Show in folder" is Electron's, reached through an app method the public API does
   * not declare. So it is offered only on desktop and only where the method exists.
   */
  private noticeExported(name: string, path: string): void {
    const app = this.app as unknown as { showInFolder?: (path: string) => void };
    const notice = new Notice(`Exported ${name} to ${path}`, 10000);
    if (!Platform.isDesktopApp || typeof app.showInFolder !== "function") return;
    notice.messageEl.createEl("button", { text: "Show in folder" }).addEventListener("click", () => {
      try {
        app.showInFolder?.(path);
      } catch {
        new Notice("Could not open the folder");
      }
      notice.hide();
    });
  }

  /**
   * Reads one source again after something wrote to it (the content editor prototype's save):
   * its location is read again (discovery remembers a location's file listing, so a new file
   * needs that, not just the source dropped) and every index rebuilt, the other sources from
   * what is loaded.
   */
  async reloadSource(key: string): Promise<void> {
    const target = this.sources.targetFor(key);
    this.sources.invalidate(target ? locationKey(target.location) : key);
    this.scopes.clear();
    await this.reloadContent();
  }

  /** The "Experimental content editor" setting: its commands come and go with it. */
  async setExperimentalContentEditor(on: boolean): Promise<void> {
    this.settings.experimentalContentEditor = on;
    setContentEditorCommands(this, on);
    await this.persist();
  }

  /** Drops every cached index and re-reads every location, so the next resolve picks up new content. */
  async reloadSources(): Promise<void> {
    this.sources.invalidate();
    this.scopes.clear();
    await this.reloadContent();
  }

  /**
   * Has every open character look its index up again: a scope whose configuration is unchanged
   * keeps its index. The vault's own index is looked up again too, once something has asked
   * for it (the settings tab), so the catalog's vault scope follows the settings.
   */
  async reloadContent(): Promise<void> {
    const hadVault = this.vaultIndex !== undefined;
    this.vaultIndex = undefined;
    for (const { store } of this.stores.values()) await store.reloadContent();
    if (hadVault) await this.indexFor();
    for (const listener of this.contentListeners) listener();
  }

  private contentListeners = new Set<() => void>();

  /** Called after content reloads, so a view outside a character (the settings tab) can redraw. */
  onContentReloaded(listener: () => void): () => void {
    this.contentListeners.add(listener);
    return () => this.contentListeners.delete(listener);
  }

  // -- source updates --------------------------------------------------------

  /** Called whenever a scan finishes or an update is applied, so a menu can redraw its button. */
  onUpdates(listener: () => void): () => void {
    this.updateListeners.add(listener);
    return () => this.updateListeners.delete(listener);
  }

  private setOffers(offers: UpdateOffer[]): void {
    this.updateOffers = offers;
    for (const listener of this.updateListeners) listener();
  }

  /** Looks for newer releases of pinned sources. `manual` says so when there is nothing to report. */
  async checkForUpdates(manual: boolean): Promise<void> {
    if (this.scanning) return;
    this.scanning = true;
    try {
      const { offers, problems } = await scanForUpdates(this, [...this.stores].map(([folder, { store }]) => [folder, store]));
      this.updateProblems = problems;
      this.setOffers(offers);
      if (manual)
        new Notice(
          offers.length
            ? `${offers.length} to update`
            : problems.size
              ? `Every source that could be checked is up to date; ${problems.size} couldn't be`
              : "Every source is up to date",
        );
    } finally {
      this.scanning = false;
    }
  }

  /** Asks first; the pins only move on the click. */
  confirmUpdates(): void {
    if (!this.updateOffers.length) return;
    const offers = this.updateOffers;
    new UpdatesModal(this.app, offers, async () => {
      await applyUpdates(this, offers, (folder) => this.stores.get(folder)?.store);
      this.setOffers([]);
      void this.checkForUpdates(false);
    }).open();
  }

  // -- content ---------------------------------------------------------------

  /**
   * An index for one character, or the vault with none. A character's `sources.5e` layers over
   * the vault's configuration (`effectiveSources`), and each distinct configuration gets one
   * index, built once (`ScopeIndexes`).
   */
  async indexFor(characterSources?: SourcesFile): Promise<ContentIndex> {
    const index = await this.scopes.indexFor(characterSources);
    index.setRulesetOverrides(this.settings.rulesets);
    if (!characterSources) {
      this.vaultIndex = index;
      this.takeSeenBaseline();
    }
    return index;
  }

  /**
   * The first time the vault's books are listed, every one already there counts as seen, so
   * only a book that arrives after that is marked new.
   */
  private takeSeenBaseline(): void {
    if (this.settings.seenSourcebooks !== undefined) return;
    this.settings.seenSourcebooks = booksInScope(this.catalog, "vault").map((b) => b.id);
    void this.persist();
  }

  /** The sources configuration in force for a character, or the vault: what loads, and its sourcebook allow-list. */
  scopeFor(characterSources?: SourcesFile): EffectiveSources {
    return this.scopes.scopeFor(characterSources);
  }

  /**
   * Says what ruleset a sourcebook that declares none belongs to. The indexes already
   * built are told too: pickers read the ruleset when they open, so nothing reloads.
   */
  async setRuleset(sourcebookId: string, ruleset: string | undefined): Promise<void> {
    const { [sourcebookId]: _gone, ...rest } = this.settings.rulesets;
    this.settings.rulesets = ruleset ? { ...rest, [sourcebookId]: ruleset } : rest;
    for (const index of this.scopes.all()) index.setRulesetOverrides(this.settings.rulesets);
    await this.saveSettings();
  }

  // -- stores ----------------------------------------------------------------

  async acquireStore(folder: string): Promise<CharacterStore> {
    const existing = this.stores.get(folder);
    if (existing) {
      existing.refs += 1;
      return existing.store;
    }
    const store = new CharacterStore(
      {
        app: this.app,
        indexFor: (sources) => this.indexFor(sources),
        scopeFor: (sources) => this.scopeFor(sources),
        enforceRequirements: () => this.settings.enforceRequirements,
        writeDebounceMs: () => this.settings.writeDebounceMs,
      },
      folder,
    );
    this.stores.set(folder, { store, refs: 1 });
    store.watch();
    await store.load();
    return store;
  }

  releaseStore(folder: string): void {
    const entry = this.stores.get(folder);
    if (!entry) return;
    entry.refs -= 1;
    if (entry.refs > 0) return;
    this.stores.delete(folder);
    void entry.store.dispose();
  }

  // -- character creation ----------------------------------------------------

  async createCharacter(name: string, parentFolder = this.settings.charactersFolder): Promise<string> {
    const safe = name.replace(/[\\/:*?"<>|]/g, "-").trim() || "New Character";
    const folder = await this.uniqueFolder(normalizePath(`${parentFolder}/${safe}`));
    await this.ensureFolder(folder);

    const files: Record<FileKind, string | undefined> = {
      sheet: serialiseJson(blankSheet(safe)),
      build: serialiseJson(blankBuild(safe)),
      state: serialiseJson(blankState()),
      spells: serialiseJson(blankSpells()),
      inventory: serialiseJson(blankInventory()),
      sources: serialiseJson(blankSources()),
      details: blankDetails(safe),
      layout: undefined,
      gallery: undefined,
    };

    for (const [kind, contents] of Object.entries(files)) {
      if (contents === undefined) continue;
      await this.app.vault.create(normalizePath(`${folder}/${DEFAULT_FILE_NAMES[kind as FileKind]}`), contents);
    }
    return folder;
  }

  /**
   * Opens one of a character's files in a tab. A brand new character opens in
   * the builder, because there is nothing to play yet; everything else opens
   * the sheet. Moving between the two afterwards happens in place, from the
   * view's own pane menu.
   */
  /**
   * `reuse` brings forward a pane already showing this character (its sheet or its
   * builder, the sheet first) and only opens a tab if there is none.
   */
  /** Closes whichever sidebar drawer `el` sits in, if it sits in one. */
  private closeDrawerHolding(el: Element | null): void {
    const { leftSplit, rightSplit } = this.app.workspace;
    const explorer = this.app.workspace
      .getLeavesOfType("file-explorer")
      .find((leaf) => el && leaf.view.containerEl.contains(el));
    const root = explorer?.getRoot();
    if (root === leftSplit) leftSplit.collapse();
    else if (root === rightSplit) rightSplit.collapse();
  }

  async openCharacter(folder: string, kind: FileKind = "sheet", mode: "tab" | "reuse" = "tab"): Promise<void> {
    const path = normalizePath(`${folder}/${DEFAULT_FILE_NAMES[kind]}`);
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) {
      new Notice(`No ${DEFAULT_FILE_NAMES[kind]} in ${folder}`);
      return;
    }
    if (mode === "reuse") {
      const open = this.app.workspace
        .getLeavesOfType(DRAGONGLASS_VIEW)
        .filter((leaf) => leaf.view instanceof FileView && leaf.view.file && folderOf(leaf.view.file.path) === folder);
      const onSheet = open.find((leaf) => leaf.view instanceof FileView && leaf.view.file?.path === path);
      const leaf = onSheet ?? open[0];
      if (leaf) {
        await this.app.workspace.revealLeaf(leaf);
        return;
      }
    }
    await this.app.workspace.getLeaf(true).openFile(file);
  }

  private async ensureFolder(path: string): Promise<void> {
    const parts = path.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      const existing = this.app.vault.getAbstractFileByPath(current);
      if (existing instanceof TFolder) continue;
      if (existing) throw new Error(`"${current}" exists and is not a folder`);
      await this.app.vault.createFolder(current);
    }
  }

  private async uniqueFolder(base: string): Promise<string> {
    if (!this.app.vault.getAbstractFileByPath(base)) return base;
    for (let n = 2; n < 100; n++) {
      const candidate = `${base} ${n}`;
      if (!this.app.vault.getAbstractFileByPath(candidate)) return candidate;
    }
    throw new Error(`too many folders named like "${base}"`);
  }
}

function isLocalPatch(file: TAbstractFile): file is TFile {
  return file instanceof TFile && file.extension === LOCAL_PATCH_EXTENSION;
}
