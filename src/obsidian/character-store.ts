/**
 * One store per open character. Files on disk stay the source of truth; the store
 * holds the parsed copies while any of the character's views are open, so two panes
 * showing the same character stay in sync.
 *
 * Writes from frequent state changes are debounced, so tapping HP buttons in combat
 * doesn't thrash the file. Changes that span files are staged and flushed together.
 */

import { allowListViolations, allowsId } from "../core/content/allow-list";
import { Notice, normalizePath, type App, type EventRef, type TAbstractFile } from "obsidian";
import type { EffectiveSources } from "../core/sources";
import type { ContentIndex } from "../core/content";
import { applyStarting, idProblems, resolve, type ResolvedCharacter } from "../core/index";
import type {
  BuildFile,
  Diagnostic,
  FileKind,
  InventoryFile,
  LayoutFile,
  SheetFile,
  SourcesFile,
  SpellsFile,
  StateEvent,
  StateFile,
} from "../core/types";
import { appendEvent, takeCheckpoint, undoLast, type FoldRules } from "../core/state/fold";
import { coinsEvent, withCategory, type CoinsEntry } from "../core/currency/ledger";
import { isEmptyCoins } from "../core/currency/denominations";
import type { RestEvent } from "../core/state/rest";
import {
  blankSources,
  blankState,
  hasOldSourcesShape,
  parseDetails,
  parseJsonFile,
  resolvePaths,
  SCHEMA_VERSION,
  serialiseDetails,
  serialiseJson,
  type CharacterPaths,
  type DetailsDocument,
} from "./character-files";
import { ToastLog } from "./toast-log";

export interface CharacterData {
  sheet?: SheetFile;
  build?: BuildFile;
  state?: StateFile;
  spells?: SpellsFile;
  inventory?: InventoryFile;
  sources?: SourcesFile;
  /** Per-character styling and layout overrides (post-MVP in the design spec). */
  layout?: LayoutFile;
  details?: DetailsDocument;
}

/** The kinds the store actually keeps parsed, which is what a session covers. */
export type DataKind = keyof CharacterData;

export interface StoreHost {
  app: App;
  /** Builds an index for this character, honouring its own source overrides. */
  indexFor(sources?: SourcesFile): Promise<ContentIndex>;
  /** The sources configuration in force for this character (vault over character), for the allow-list. */
  scopeFor?(sources?: SourcesFile): EffectiveSources;
  enforceRequirements(): boolean;
  writeDebounceMs(): number;
}

export type StoreListener = () => void;

export class CharacterStore {
  readonly paths: CharacterPaths;
  data: CharacterData = {};
  index?: ContentIndex;
  resolved?: ResolvedCharacter;
  /** Problems reading or parsing the character's own files. */
  fileDiagnostics: Diagnostic[] = [];
  loading = true;
  /** Why the character was refused: a missing character id or inventory uid. Empty when it loaded. */
  idProblems: string[] = [];
  /** Bumped on every change, so React can subscribe without deep comparison. */
  version = 0;
  /** Every toast shown for this character, so a missed one can be read again. */
  readonly toasts = new ToastLog();
  /**
   * The sourcebook allow-list in force for this character (spec §5): its own when its
   * `sources.5e` has one, otherwise the vault's. Builder pickers treat it as a wall.
   */
  get sourcebookFilter(): EffectiveSources["sourcebookFilter"] {
    return this.host.scopeFor?.(this.data.sources).sourcebookFilter ?? {};
  }

  /** The whole sources configuration in force for this character. */
  get scope(): EffectiveSources | undefined {
    return this.host.scopeFor?.(this.data.sources);
  }

  /** Unflushed changes, so a view can warn before closing. */
  get dirty(): boolean {
    return this.pending.size > 0;
  }

  /**
   * An open edit session (spec 7.9). While one is active, writes to the kinds it
   * covers are held in memory instead of reaching the file, so someone trying a
   * different build — or just reading what a feat would do — does not overwrite
   * the character they already have. Kinds outside it still write through, which
   * is what keeps the sheet's hit points working in another pane.
   */
  private session?: { base: CharacterData; kinds: Set<DataKind>; touched: Set<DataKind>; baseMoved: boolean };

  private listeners = new Set<StoreListener>();
  private pending = new Map<string, string>();
  private lastWritten = new Map<string, string>();
  private flushTimer: ReturnType<typeof setTimeout> | undefined;
  private vaultRefs: EventRef[] = [];
  private reloading = false;

  constructor(
    private readonly host: StoreHost,
    readonly folder: string,
  ) {
    this.paths = resolvePaths(folder);
  }

  // -- lifecycle -------------------------------------------------------------

  async load(): Promise<void> {
    this.loading = true;
    this.fileDiagnostics = [];
    const adapter = this.host.app.vault.adapter;

    // The manifest decides which file supplies each data type, so it is read first.
    const manifestPath = normalizePath(`${this.folder}/sheet.5e`);
    let manifest: SheetFile | undefined;
    if (await adapter.exists(manifestPath)) {
      const text = await adapter.read(manifestPath);
      const parsed = parseJsonFile<SheetFile>(text, "sheet");
      if (parsed.error) this.fileError(manifestPath, parsed.error);
      manifest = parsed.data;
      this.lastWritten.set(manifestPath, text);
    }
    const paths = resolvePaths(this.folder, manifest);
    Object.assign(this.paths, paths);

    const data: CharacterData = { sheet: manifest };
    for (const kind of ["build", "state", "spells", "inventory", "sources", "layout"] as const) {
      const path = paths.byKind[kind];
      if (!path || !(await adapter.exists(path))) continue;
      const text = await adapter.read(path);
      this.lastWritten.set(path, text);
      const overrideKind = manifest?.kinds?.[path] ?? manifest?.kinds?.[path.slice(this.folder.length + 1)];
      const parsed = parseJsonFile(text, kind, overrideKind);
      if (parsed.error) this.fileError(path, parsed.error);
      else if (kind === "sources" && hasOldSourcesShape(parsed.data as SourcesFile)) {
        // An old-shape file names sources by id, which no longer means anything: reset it, and say so.
        const blank = blankSources();
        data.sources = blank;
        const message = `${path} listed sources in the old format, so it was reset. Add this character's own locations again in the builder's Sources section.`;
        this.fileDiagnostics.push({ severity: "warning", code: "missing-source", message, subject: path, file: path });
        new Notice(message);
        this.pending.set(path, serialiseJson(blank));
        this.scheduleFlush();
      } else data[kind] = parsed.data as never;
    }

    const detailsPath = paths.byKind.details;
    if (detailsPath && (await adapter.exists(detailsPath))) {
      const text = await adapter.read(detailsPath);
      this.lastWritten.set(detailsPath, text);
      data.details = parseDetails(text);
    }

    // A reload underneath an open session moves the base without disturbing the
    // work in progress; the builder warns about it when the player saves.
    const session = this.session;
    if (session) {
      // A copy, because the working copy is written back over `data` next and
      // the base has to keep saying what arrived from disk.
      session.base = { ...data };
      session.baseMoved = true;
      for (const kind of session.touched) Object.assign(data, { [kind]: this.data[kind] });
    }

    // A character without its ids is refused, not repaired: nothing here makes ids up.
    this.idProblems = idProblems(data.sheet, data.inventory);
    if (this.idProblems.length) this.fileError(this.folder, this.idProblems.join(" "));

    this.data = data;
    this.index = await this.host.indexFor(data.sources);
    this.recompute();
    this.loading = false;
    this.notify();
  }

  /** Called when the vault-wide source list changes. */
  async reloadContent(): Promise<void> {
    this.index = await this.host.indexFor(this.data.sources);
    this.recompute();
    this.notify();
  }

  watch(): void {
    const { vault } = this.host.app;
    const onChange = (file: TAbstractFile) => void this.onExternalChange(file.path);
    this.vaultRefs.push(vault.on("modify", onChange));
    this.vaultRefs.push(
      vault.on("rename", (file: TAbstractFile, oldPath: string) => {
        // An avatar that was moved in the vault should still be the avatar.
        if (oldPath && oldPath === this.data.details?.frontmatter.avatar) this.setAvatar(file.path);
        onChange(file);
      }),
    );
    this.vaultRefs.push(vault.on("create", onChange));
    this.vaultRefs.push(vault.on("delete", onChange));
  }

  async dispose(): Promise<void> {
    for (const ref of this.vaultRefs) this.host.app.vault.offref(ref);
    this.vaultRefs = [];
    await this.flush();
    this.listeners.clear();
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }

  private fileError(path: string, message: string): void {
    this.fileDiagnostics.push({
      severity: "error",
      code: "invalid-element",
      message,
      subject: path,
      file: path,
    });
  }

  private async onExternalChange(path: string): Promise<void> {
    if (this.reloading) return;
    const mine = Object.values(this.paths.byKind).includes(path);
    if (!mine) return;
    try {
      const adapter = this.host.app.vault.adapter;
      const text = (await adapter.exists(path)) ? await adapter.read(path) : "";
      // Our own write comes back as a modify event; ignore it.
      if (this.lastWritten.get(path) === text) return;
    } catch {
      return;
    }
    this.reloading = true;
    try {
      await this.load();
    } finally {
      this.reloading = false;
    }
  }

  // -- resolution ------------------------------------------------------------

  /** Level state: what the character is at this level, ignoring play state. */
  resolveLevelState(): ResolvedCharacter | undefined {
    if (!this.index || !this.data.build) return undefined;
    return resolve({
      content: this.index,
      build: this.data.build,
      inventory: this.data.inventory,
      spells: this.data.spells,
      details: this.detailsSummary(),
      options: { enforceRequirements: this.host.enforceRequirements() },
    });
  }

  private detailsSummary(): { name?: string; avatar?: string } {
    return {
      // The build owns the name, so editing it in the builder takes effect. The
      // manifest's name is only a fallback for a folder with no readable build.
      name: this.data.build?.name ?? this.data.sheet?.name,
      avatar: this.data.details?.frontmatter.avatar,
    };
  }

  private recompute(): void {
    if (!this.index || !this.data.build || this.idProblems.length) {
      this.resolved = undefined;
      return;
    }
    this.resolved = resolve({
      content: this.index,
      build: this.data.build,
      inventory: this.data.inventory,
      spells: this.data.spells,
      state: this.data.state ?? blankState(),
      details: this.detailsSummary(),
      options: { enforceRequirements: this.host.enforceRequirements() },
    });
    // What the character holds from outside its allow-list stays, and says so (spec §5).
    this.resolved.diagnostics.push(...allowListViolations(this.index, this.sourcebookFilter, this.data));
  }

  /**
   * Whether the builder may offer this option id: the allow-list as a wall (spec §5). An id
   * that isn't content is always offered.
   */
  allows(id: string): boolean {
    return !this.index || allowsId(this.index, this.sourcebookFilter, id);
  }

  /** Pool rules for the event log, taken from the resolved character. */
  foldRules(): FoldRules {
    const character = this.resolved;
    if (!character) return { pools: [], hitDice: [], maxHp: 0 };
    return {
      maxHp: character.hp.max.value,
      hitDice: character.hp.hitDice.map((h) => ({ die: h.die, max: h.max })),
      pools: [
        ...character.resources.map((r) => ({
          key: `resources.${r.key}`,
          max: r.max,
          recharge: r.recharge,
          unlimited: r.unlimited,
        })),
        ...(character.spellcasting?.slots ?? []).map((s) => ({
          key: `slots.${s.level}`,
          max: s.max,
          recharge: [{ on: "long-rest" as const, amount: "all" as const }],
        })),
        // Pact magic comes back on a short rest, as the resolver's own rules have it.
        ...(character.spellcasting?.pact
          ? [{ key: "slots.pact", max: character.spellcasting.pact.max, recharge: [{ on: "short-rest" as const, amount: "all" as const }] }]
          : []),
      ],
    };
  }

  // -- edit sessions ---------------------------------------------------------

  get editing(): boolean {
    return this.session !== undefined;
  }

  /** The kinds whose working copy differs from what is on disk. */
  get editedKinds(): DataKind[] {
    return [...(this.session?.touched ?? [])];
  }

  /** True while the builder holds changes that are not in the files. */
  get hasUnsavedEdits(): boolean {
    return (this.session?.touched.size ?? 0) > 0;
  }

  /**
   * What is in the files: the working copy, except that kinds an open session is
   * holding come from what the session started with.
   */
  savedData(): CharacterData {
    const session = this.session;
    if (!session) return this.data;
    const saved = { ...this.data };
    for (const kind of session.kinds) Object.assign(saved, { [kind]: session.base[kind] });
    return saved;
  }

  /** What the session started from, for a draft's base-version check. */
  get editBase(): CharacterData | undefined {
    return this.session?.base;
  }

  /** True when the files changed underneath an open session. */
  get editBaseMoved(): boolean {
    return this.session?.baseMoved ?? false;
  }

  beginEdit(kinds: DataKind[] = ["build", "spells", "inventory"]): void {
    if (this.session) return;
    this.session = { base: { ...this.data }, kinds: new Set(kinds), touched: new Set(), baseMoved: false };
    this.notify();
  }

  /** Writes the working copy and ends the session. */
  commitEdit(): void {
    const session = this.session;
    if (!session) return;
    this.session = undefined;
    const changes: Partial<CharacterData> = {};
    for (const kind of session.touched) Object.assign(changes, { [kind]: this.data[kind] });
    if (Object.keys(changes).length) this.updateMany(changes);
    else this.notify();
  }

  /** Throws the working copy away and goes back to what is on disk. */
  discardEdit(): void {
    const session = this.session;
    if (!session) return;
    this.session = undefined;
    // Only the kinds the session held go back; the rest (the avatar in details.5e)
    // wrote through while it was open and must keep what they were given.
    const restored: Partial<CharacterData> = {};
    for (const kind of session.kinds) Object.assign(restored, { [kind]: session.base[kind] });
    this.data = { ...this.data, ...restored };
    this.recompute();
    this.notify();
  }

  /** Replaces the working copy wholesale, for resuming a saved draft. */
  restoreEdit(changes: Partial<CharacterData>): void {
    if (!this.session) this.beginEdit();
    const session = this.session;
    if (!session) return;
    this.data = { ...this.data, ...changes };
    for (const kind of Object.keys(changes) as DataKind[]) session.touched.add(kind);
    this.recompute();
    this.notify();
  }

  // -- mutations -------------------------------------------------------------

  /** Updates one JSON file and reresolves. Several calls in a tick write together. */
  update<K extends keyof CharacterData>(kind: K, next: CharacterData[K]): void {
    this.data = { ...this.data, [kind]: next };
    const path = this.paths.byKind[kind as FileKind];
    if (!path) return;
    // Inside a session this kind goes no further than memory: the view resolves
    // and redraws from the working copy, and the file is untouched until save.
    if (this.session?.kinds.has(kind)) {
      this.session.touched.add(kind);
      this.recompute();
      this.notify();
      return;
    }
    const text = kind === "details" ? serialiseDetails(next as DetailsDocument) : serialiseJson(next);
    this.pending.set(path, text);
    this.recompute();
    this.notify();
    this.scheduleFlush();
  }

  /**
   * Stages a change across several files and writes them together. Used by actions
   * like a level-up that adds spell choices and new resources at once.
   */
  updateMany(changes: Partial<CharacterData>): void {
    this.data = { ...this.data, ...changes };
    for (const [kind, value] of Object.entries(changes)) {
      const path = this.paths.byKind[kind as FileKind];
      if (!path || value === undefined) continue;
      const text = kind === "details" ? serialiseDetails(value as DetailsDocument) : serialiseJson(value);
      this.pending.set(path, text);
    }
    this.recompute();
    this.notify();
    this.scheduleFlush();
  }

  /** Sets or clears the avatar (a vault path). It lives in details.5e, which a builder session leaves alone. */
  setAvatar(path: string | undefined): void {
    const details: DetailsDocument = this.data.details ?? {
      frontmatter: { kind: "details", schemaVersion: SCHEMA_VERSION },
      sections: [],
      preamble: "",
      raw: "",
    };
    if (details.frontmatter.avatar === (path || undefined)) return;
    this.update("details", { ...details, frontmatter: { ...details.frontmatter, avatar: path || undefined } });
  }

  mutateBuild(mutate: (build: BuildFile) => BuildFile): void {
    if (!this.data.build) return;
    const next = mutate(structuredClone(this.data.build));
    // Starting equipment follows the build: what the chosen options give goes into the
    // inventory, and what a changed option gave comes out.
    const starting = this.index ? applyStarting(this.index, next, this.data.inventory) : undefined;
    if (!starting?.changed) return this.update("build", next);
    this.update("build", starting.build);
    if (starting.inventory !== this.data.inventory) this.update("inventory", starting.inventory);
  }

  /** Appends a live-state event. The sheet's HP, slot and resource controls use this. */
  appendEvents(...events: StateEvent[]): void {
    let state = this.data.state ?? blankState();
    for (const event of events) state = appendEvent(state, event);
    this.update("state", state);
  }

  /**
   * The one way coins move: a transaction from the field or a coin field's adjustment, as one
   * event in the log, so it is one entry and one undo. A change of nothing writes nothing.
   */
  moveCoins(entry: CoinsEntry): void {
    if (isEmptyCoins(entry.change)) return;
    this.appendEvents(coinsEvent(entry));
  }

  /** Corrects a transaction's category in place: a label, not a change to undo (`withCategory`). */
  recategorise(id: string, category: string): void {
    if (this.data.state) this.update("state", withCategory(this.data.state, id, category));
  }

  undoLastEvent(): StateEvent | undefined {
    const state = this.data.state;
    if (!state) return undefined;
    const { state: next, undone } = undoLast(state);
    if (undone) this.update("state", next);
    return undone;
  }

  /**
   * Takes a rest: appends its event (from `commitRest`, carrying the dice, the heal and the
   * record the log shows) and folds the log into a checkpoint, in one write, so a partial
   * rest is never on screen. The events it replaces are archived as a session record.
   */
  rest(event: RestEvent): void {
    const state = appendEvent(this.data.state ?? blankState(), event);
    // Fold with the rules from before the rest, then start a fresh log.
    this.update("state", takeCheckpoint(state, this.foldRules()));
  }

  // -- writing ---------------------------------------------------------------

  private scheduleFlush(): void {
    if (this.flushTimer !== undefined) clearTimeout(this.flushTimer);
    this.flushTimer = setTimeout(() => void this.flush(), this.host.writeDebounceMs());
  }

  /** Writes every staged change. Serialisation is done before any write begins. */
  async flush(): Promise<void> {
    if (this.flushTimer !== undefined) {
      clearTimeout(this.flushTimer);
      this.flushTimer = undefined;
    }
    if (!this.pending.size) return;
    const batch = [...this.pending.entries()];
    this.pending.clear();

    const adapter = this.host.app.vault.adapter;
    const failures: string[] = [];
    for (const [path, text] of batch) {
      try {
        this.lastWritten.set(path, text);
        await adapter.write(path, text);
      } catch (e) {
        failures.push(`${path}: ${e instanceof Error ? e.message : String(e)}`);
        this.lastWritten.delete(path);
      }
    }
    if (failures.length) {
      for (const message of failures) this.fileError(this.folder, message);
      this.notify();
    }
  }
}
