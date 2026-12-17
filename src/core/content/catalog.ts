/**
 * The catalog (spec §7.1): the one interface the sources manager and the content browser
 * read, so nothing above it touches settings, loader state or index internals. Phase 2's UI
 * is built against it; phase 1's adapted UI is rewired onto it.
 *
 * It is pure. A thin Obsidian adapter assembles a `CatalogInput` from what the plugin
 * already holds and makes a new `Catalog` whenever any of it changes (it is cheap: nothing
 * is computed until asked, and what is computed is remembered per index):
 *
 * - `vault`: the plugin settings' `SourcesConfig`, as saved: every location, every source
 *   entry enabled or not, every local patch.
 * - `characters`: each character's `sources.5e` (`SourcesFile`), by the character's id.
 *   A character with no file of its own needn't be listed: its scope is the vault's.
 * - `sourceStatus`: per source key, what loading it came to: its state, error diagnostics,
 *   element count, the manifest it was read with (its `patches` included) and its version.
 *   The source manager's status map, reshaped.
 * - `locationStatus`: per `locationKey`, an update the update check found and any errors
 *   reading it (discovery's included).
 * - `localPatches`: per normalised vault path, a local patch's parsed metadata: name,
 *   description, authors, op count, and its parse diagnostics.
 * - `index(scope)`: the built `ContentIndex` for a scope, overlay applied. The vault's for
 *   `"vault"`; a character's own for `{ character }` (the vault's, when the character's
 *   configuration is the vault's). Undefined while it is still loading.
 *
 * A **scope** is `"vault"`, or `{ character: id }` for one character's view: that
 * character's `sources.5e` laid over the vault's configuration by `effectiveSources`, which
 * is the one place those rules live.
 *
 * `query` pages: it is the seam that lets loading go lazy per kind later, so nothing above
 * it may iterate a whole index.
 */

import { featureOwners, type FeatureOwner, type FeatureOwners } from "../browser/feature-owner";
import type { BlameEntry, LayerReport, OpRef, PatchAuthor } from "../patch/types";
import type { Manifest } from "../sources/manifest";
import { effectivePatches } from "../sources/patch-toggles";
import { togglesForSource } from "../sources/patch-toggles";
import { inLocalPatchOrder } from "../sources/local-patches";
import { effectiveSources, type EffectiveSources, type ScopeLayer } from "../sources/scope";
import { describeLocation, isWritableLocation, locationKey, normaliseVaultPath, parseSourceKey } from "../sources/source-key";
import type {
  Diagnostic,
  Element,
  KindElement,
  LocationRef,
  LocationType,
  SourceEntry,
  SourceKey,
  SourcebookCategory,
  SourcesConfig,
  SourcesFile,
} from "../types";
import type { ContentIndex, ElementOrigin } from "./index";
import { matchesFilter, type SourceFilter } from "./source-filter";

export type CatalogScope = "vault" | { character: string };

/** `disabled`: switched off, known from discovery only (its manifest, so its patches can be listed). */
export type SourceState = "loading" | "loaded" | "cached" | "error" | "missing" | "disabled";

export interface SourceLoadStatus {
  state: SourceState;
  /** The source's error diagnostics: a failed fetch, a broken manifest, an unreadable file. */
  errors?: Diagnostic[];
  elementCount?: number;
  /** The manifest it was read with. Its `patches` are what `patches()` lists for it. */
  manifest?: Manifest;
  /** The pin or content hash it was read at. */
  version?: string;
}

export interface LocationStatus {
  /** A newer pin the update check found. */
  updateAvailable?: string;
  /** Reading or discovering it failed: "no Dragonglass sources found in …", a 404. */
  errors?: string[];
}

export interface LocalPatchInfo {
  name?: string;
  description?: string;
  authors?: PatchAuthor[];
  opCount?: number;
  /** Parse problems; a file that didn't parse has an error here and applies nothing. */
  diagnostics?: Diagnostic[];
}

export interface CatalogInput {
  vault: SourcesConfig;
  characters?: Readonly<Record<string, Partial<SourcesFile>>>;
  sourceStatus: ReadonlyMap<SourceKey, SourceLoadStatus>;
  locationStatus?: ReadonlyMap<string, LocationStatus>;
  localPatches?: ReadonlyMap<string, LocalPatchInfo>;
  index: (scope: CatalogScope) => ContentIndex | undefined;
}

export interface LocationView {
  /** `locationKey`: `${type}:${normalised location}`. */
  key: string;
  type: LocationType;
  location: string;
  /** `owner/repo@v1`, or the location as stored. */
  name: string;
  pin?: string;
  from: ScopeLayer;
  updateAvailable?: string;
  errors: string[];
  /** Its sources' keys, in load order. */
  sources: SourceKey[];
}

export interface SourceView {
  key: SourceKey;
  /** The manifest id. Not unique: two locations may both offer `srd`. */
  id: string;
  /** The manifest name; the found name or the id until it has loaded. */
  name: string;
  description?: string;
  enabled: boolean;
  /** Which list settled it, for a character scope. */
  from: ScopeLayer;
  /** Its location's `locationKey`. */
  location: string;
  /** Fetched or packed (a GitHub repo, a URL, a zip) rather than files this device can write. */
  readOnly: boolean;
  isNew: boolean;
  missing: boolean;
  state: SourceState;
  /** The first error's message, for a one-line status. */
  error?: string;
  errors: Diagnostic[];
  elementCount: number;
  sourcebooks: string[];
  /** The rulesets of its sourcebooks, sorted. */
  rulesets: string[];
  /** `2014`, `2024`, `2014 · 2024`; absent when its books name none (or it hasn't loaded). */
  rulesetBadge?: string;
  /** Ids it supplies that a higher source shadows. */
  shadowedBy: number;
  /** Ids it supplies that shadow a lower source's. */
  shadows: number;
  /** The folder discovery last found it in, relative to its location ("" for the root). */
  dir?: string;
  /** The pin or content hash it was read at. */
  version?: string;
}

/** What one source shares with another: the ids both supply, and which of the two wins them. */
export interface SharedEntries {
  /** The other source. */
  with: SupplierView;
  /** Whether the source asked about is the one whose versions are used. */
  wins: boolean;
  /** The shared ids with the names the scope shows for them, in index order. */
  entries: { id: string; name: string }[];
}

export interface PatchCounts {
  stale: number;
  orphan: number;
  invalid: number;
}

export interface PatchView extends PatchCounts {
  /** The layer id: `${sourceKey}/${file}` for shipped, `local:${path}` for local. */
  id: string;
  kind: "shipped" | "local";
  name: string;
  description?: string;
  authors?: PatchAuthor[];
  enabled: boolean;
  locked: boolean;
  /**
   * Not to be edited in place. A shipped patch is read-only when its source is; a local one
   * when its entry says so (`LocalPatchEntry.readOnly`).
   */
  readOnly: boolean;
  group?: string;
  /** Shipped only: the manifest's default. */
  default?: boolean;
  /** Shipped only: the source that ships it. */
  source?: SourceKey;
  /** Shipped: the manifest `file`; local: the vault path. */
  file: string;
  from: ScopeLayer;
  /** Whether it is in the scope's overlay (enabled, its source enabled, and parsed). */
  applied: boolean;
  /** How many operations it holds; known once it has been read, which a switched-off shipped patch hasn't. */
  opCount?: number;
  diagnostics: Diagnostic[];
}

export interface FilterView {
  filter: SourceFilter;
  from: ScopeLayer;
}

export interface SupplierView {
  key: SourceKey;
  name: string;
}

export interface EntityView {
  id: string;
  /** What the scope uses: patched when a patch touched it. Absent when a patch deleted it. */
  element?: Element;
  /** The winning source's element, before any patch. Absent for an id only a patch supplies. */
  unpatched?: Element;
  origin?: ElementOrigin;
  /** Its kind's display name: "Spell", "Class feature". */
  kindLabel: string;
  patched: boolean;
  deleted: boolean;
  /** Every source that defines the id, the winner first. */
  suppliers: SupplierView[];
  /** The paths patches set, `""` for the whole entity. */
  patchedPaths: string[];
}

export interface BlameOp extends OpRef {
  layerName: string;
  stale: boolean;
}

export interface BlameView {
  id: string;
  path: string;
  ops: BlameOp[];
  overrode: BlameOp[];
}

export interface SourcebookView {
  id: string;
  name: string;
  abbreviation?: string;
  category?: SourcebookCategory;
  ruleset?: string;
  description?: string;
  license?: string;
  attribution?: string;
  url?: string;
  version?: string;
  /** The source that supplies it. */
  source?: SupplierView;
}

export interface EntitySummary {
  id: string;
  name: string;
  kind: string;
  kindLabel: string;
  /** The sourcebook id. */
  sourcebook: string;
  abbreviation?: string;
  ruleset?: string;
  /** The supplying source (or, for an id only a patch supplies, the layer). */
  sourceKey?: SourceKey;
  sourceName?: string;
  patched: boolean;
  /** A patch deleted it; the summary is of the source's own element (`CatalogQuery.deleted`). */
  deleted?: true;
  /** A feature's owner: what grants it, and at which level (`FEATURE_KINDS`). */
  owner?: FeatureOwner;
}

export interface CatalogQuery {
  kind?: string | string[];
  /** Matched against name and id, case-insensitively. */
  text?: string;
  /** A sourcebook filter; the scope's allow-list is a sensible default to pass. */
  filter?: SourceFilter;
  /** Only what this source supplies (as the winner), by key: one source's browser. */
  source?: SourceKey;
  /**
   * Also list ids a patch deleted, as their unpatched element and supplier, so a source's own
   * browser can still find what it supplies to edit it. Off by default: the scope doesn't have them.
   */
  deleted?: boolean;
  /** Default 50. */
  limit?: number;
  /** The `next` of the previous page. */
  cursor?: string;
}

export interface Page<T> {
  items: T[];
  /** How many match in all. */
  total: number;
  /** Pass as `cursor` for the next page; absent on the last. */
  next?: string;
}

export const DEFAULT_PAGE_SIZE = 50;

interface Mention {
  entry: SourceEntry;
  from: ScopeLayer;
}

export class Catalog {
  /** Per index: elements in query order, and per-source shadow counts. Built once each. */
  private readonly sorted = new WeakMap<ContentIndex, Element[]>();
  private readonly sortedWithDeleted = new WeakMap<ContentIndex, Element[]>();
  private readonly shadowing = new WeakMap<ContentIndex, Map<SourceKey, { shadows: number; shadowedBy: number }>>();
  private readonly sharing = new WeakMap<ContentIndex, Map<SourceKey, SharedEntries[]>>();
  private readonly owners = new WeakMap<ContentIndex, FeatureOwners>();

  constructor(private readonly input: CatalogInput) {}

  // -- configuration and state ----------------------------------------------

  locations(scope: CatalogScope = "vault"): LocationView[] {
    const character = this.characterFile(scope);
    const seen = new Map<string, LocationView>();
    const add = (loc: LocationRef, from: ScopeLayer) => {
      const key = locationKey(loc);
      if (seen.has(key)) return;
      const status = this.input.locationStatus?.get(key);
      seen.set(key, {
        key,
        type: loc.type,
        location: loc.location,
        name: describeLocation(loc),
        ...(loc.pin ? { pin: loc.pin } : {}),
        from,
        ...(status?.updateAvailable ? { updateAvailable: status.updateAvailable } : {}),
        errors: status?.errors ?? [],
        sources: [],
      });
    };
    for (const loc of character?.locations ?? []) add(loc, "character");
    for (const loc of this.input.vault.locations) add(loc, "vault");
    for (const { entry } of this.mentions(scope)) {
      const parsed = parseSourceKey(entry.source);
      const view = parsed && seen.get(locationKey(parsed));
      if (view && !view.sources.includes(entry.source)) view.sources.push(entry.source);
    }
    return [...seen.values()];
  }

  sources(scope: CatalogScope = "vault"): SourceView[] {
    const index = this.input.index(scope);
    const shadowing = index ? this.shadowCounts(index) : undefined;
    const effective = this.effective(scope);
    const enabled = new Set(effective.sources.map((s) => s.key));
    const out: SourceView[] = [];
    const settled = new Set<SourceKey>();
    for (const { entry, from } of this.mentions(scope)) {
      if (settled.has(entry.source)) continue;
      settled.add(entry.source);
      const parsed = parseSourceKey(entry.source);
      const status = this.input.sourceStatus.get(entry.source);
      const manifest = status?.manifest;
      const errors = status?.errors ?? [];
      const sourcebooks = manifest?.sourcebooks ?? [];
      const rulesets = index ? [...new Set(sourcebooks.map((b) => index.ruleset(b)).filter((r): r is string => !!r))].sort() : [];
      const counts = shadowing?.get(entry.source);
      out.push({
        key: entry.source,
        id: manifest?.id ?? parsed?.id ?? entry.source,
        name: manifest?.name ?? entry.found?.name ?? parsed?.id ?? entry.source,
        ...(manifest?.description ? { description: manifest.description } : {}),
        enabled: enabled.has(entry.source),
        from,
        location: parsed ? locationKey(parsed) : "",
        readOnly: parsed ? !isWritableLocation(parsed) : true,
        isNew: entry.found?.isNew === true,
        missing: entry.found?.missing === true || status?.state === "missing",
        state: status?.state ?? (entry.found?.missing ? "missing" : "loading"),
        ...(errors[0] ? { error: errors[0].message } : {}),
        errors,
        elementCount: status?.elementCount ?? 0,
        sourcebooks,
        rulesets,
        ...(rulesets.length ? { rulesetBadge: rulesets.join(" · ") } : {}),
        shadowedBy: counts?.shadowedBy ?? 0,
        shadows: counts?.shadows ?? 0,
        ...(entry.found?.dir !== undefined ? { dir: entry.found.dir } : {}),
        ...(status?.version ? { version: status.version } : {}),
      });
    }
    return out;
  }

  /** Shipped patches, source by source in load order, then local patches in apply order. */
  patches(scope: CatalogScope = "vault"): PatchView[] {
    const index = this.input.index(scope);
    const counts = new Map<string, PatchCounts>();
    for (const r of index?.overlayReport() ?? []) {
      const c = counts.get(r.layer) ?? { stale: 0, orphan: 0, invalid: 0 };
      c.stale += r.stale.length;
      c.orphan += r.orphans.length;
      c.invalid += r.invalid.length;
      counts.set(r.layer, c);
    }
    const applied = new Set(index?.layers.map((l) => l.id) ?? []);
    const opCounts = new Map(index?.layers.map((l) => [l.id, l.opCount]) ?? []);
    const diagnosticsOf = (layer: string) => index?.diagnostics.filter((d) => d.layer === layer) ?? [];
    const character = this.characterFile(scope);
    const out: PatchView[] = [];

    const sources = this.sources(scope);
    for (const source of sources) {
      const manifest = this.input.sourceStatus.get(source.key)?.manifest;
      if (!manifest?.patches.length) continue;
      const layers = [
        togglesForSource(source.key, character?.patchToggles),
        ...this.mentions(scope)
          .filter((m) => m.entry.source === source.key)
          .map((m) => m.entry.patches ?? {}),
      ];
      for (const state of effectivePatches(manifest.patches, layers)) {
        const id = `${source.key}/${state.file}`;
        out.push({
          id,
          kind: "shipped",
          name: state.name,
          ...(state.description ? { description: state.description } : {}),
          enabled: state.enabled,
          locked: state.locked,
          readOnly: source.readOnly,
          ...(state.group ? { group: state.group } : {}),
          default: state.default,
          source: source.key,
          file: state.file,
          from: typeof state.decidedBy === "number" && state.decidedBy === 0 && character ? "character" : source.from,
          applied: applied.has(id),
          ...(opCounts.has(id) ? { opCount: opCounts.get(id) } : {}),
          ...(counts.get(id) ?? { stale: 0, orphan: 0, invalid: 0 }),
          diagnostics: diagnosticsOf(id),
        });
      }
    }

    const enabledLocal = new Set(this.effective(scope).localPatches.map((p) => p.path));
    const listed = new Set<string>();
    const locals: PatchView[] = [];
    const local = (path: string, from: ScopeLayer, readOnly: boolean) => {
      const clean = normaliseVaultPath(path);
      if (listed.has(clean)) return;
      listed.add(clean);
      const info = this.input.localPatches?.get(clean);
      const id = `local:${clean}`;
      locals.push({
        id,
        kind: "local",
        name: info?.name ?? clean.split("/").pop()!.replace(/\.5epatch$/i, ""),
        ...(info?.description ? { description: info.description } : {}),
        ...(info?.authors ? { authors: info.authors } : {}),
        enabled: enabledLocal.has(clean),
        locked: false,
        readOnly,
        file: clean,
        from,
        applied: applied.has(id),
        ...(info?.opCount !== undefined ? { opCount: info.opCount } : opCounts.has(id) ? { opCount: opCounts.get(id) } : {}),
        ...(counts.get(id) ?? { stale: 0, orphan: 0, invalid: 0 }),
        diagnostics: [...(info?.diagnostics ?? []), ...diagnosticsOf(id)],
      });
    };
    for (const p of this.input.vault.localPatches) local(p.path, "vault", p.readOnly === true);
    for (const p of character?.localPatches ?? []) local(p.path, "character", p.readOnly === true);
    out.push(...inLocalPatchOrder(locals, character?.localPatchOrder, (p) => p.file));
    return out;
  }

  /**
   * What applying a patch came to in a scope, op by op: which applied, which are stale (their
   * source changed underneath them) and which are orphaned. Undefined for a patch the scope
   * doesn't apply, or before its index is built.
   */
  patchReport(id: string, scope: CatalogScope = "vault"): LayerReport | undefined {
    return this.input.index(scope)?.overlayReport().find((r) => r.layer === id);
  }

  filter(scope: CatalogScope = "vault"): FilterView {
    const effective = this.effective(scope);
    return { filter: effective.sourcebookFilter, from: effective.sourcebookFilterFrom };
  }

  // -- content ----------------------------------------------------------------

  /** Every kind definition in the scope, by `order`. Empty before its index is built. */
  kinds(scope: CatalogScope = "vault"): KindElement[] {
    return this.input.index(scope)?.allKindDefs() ?? [];
  }

  entity(id: string, scope: CatalogScope = "vault"): EntityView | undefined {
    const index = this.input.index(scope);
    if (!index) return undefined;
    const element = index.get(id);
    const unpatched = index.unpatched(id);
    if (!element && !unpatched) return undefined;
    const origin = index.origin(id);
    return {
      id,
      ...(element ? { element } : {}),
      ...(unpatched ? { unpatched } : {}),
      ...(origin ? { origin } : {}),
      kindLabel: index.kindLabel((element ?? unpatched)!.kind),
      patched: index.isPatched(id),
      deleted: index.isDeleted(id),
      suppliers: index.suppliers(id).map((key) => ({ key, name: index.sourceName(key) })),
      patchedPaths: index.patchedPaths(id),
    };
  }

  /**
   * The ids a source supplies that another source supplies too, one entry per other source:
   * those it wins (it is higher in load order) and those it loses to the one higher up. Worked
   * out once per index for every source at once, since the Sources screen asks for each row.
   */
  shared(key: SourceKey, scope: CatalogScope = "vault"): SharedEntries[] {
    const index = this.input.index(scope);
    if (!index) return [];
    let all = this.sharing.get(index);
    if (!all) {
      all = new Map();
      const add = (source: SourceKey, other: SourceKey, wins: boolean, id: string) => {
        const list = all!.get(source) ?? [];
        let entry = list.find((s) => s.with.key === other && s.wins === wins);
        if (!entry) list.push((entry = { with: { key: other, name: index.sourceName(other) }, wins, entries: [] }));
        entry.entries.push({ id, name: index.get(id)?.name ?? id });
        all!.set(source, list);
      };
      for (const o of index.overrides)
        for (const loser of o.shadowed) {
          add(o.winner, loser, true, o.id);
          add(loser, o.winner, false, o.id);
        }
      this.sharing.set(index, all);
    }
    return all.get(key) ?? [];
  }

  blame(id: string, path?: string, scope: CatalogScope = "vault"): BlameView[] {
    const index = this.input.index(scope);
    if (!index) return [];
    const stale = new Set(index.overlayReport().flatMap((r) => r.stale.map((s) => `${s.layer}#${s.index}`)));
    const name = (layer: string) => index.layers.find((l) => l.id === layer)?.name ?? layer;
    const view = (ref: OpRef): BlameOp => ({ ...ref, layerName: name(ref.layer), stale: stale.has(`${ref.layer}#${ref.index}`) });
    return index.blame(id, path).map((e: BlameEntry) => ({ id: e.id, path: e.path, ops: e.ops.map(view), overrode: e.overrode.map(view) }));
  }

  /** A sourcebook as the vault has it (a character's own sources may add more; pass a scope for those). */
  sourcebook(id: string, scope: CatalogScope = "vault"): SourcebookView | undefined {
    const index = this.input.index(scope);
    const book = index?.sourcebook(id);
    if (!index || !book) return undefined;
    const origin = index.origin(id);
    return {
      id,
      name: book.name,
      ...(book.abbreviation ? { abbreviation: book.abbreviation } : {}),
      ...(book.category ? { category: book.category } : {}),
      ...(index.ruleset(id) ? { ruleset: index.ruleset(id) } : {}),
      ...(book.description ? { description: book.description } : {}),
      ...(book.license ? { license: book.license } : {}),
      ...(book.attribution ? { attribution: book.attribution } : {}),
      ...(book.url ? { url: book.url } : {}),
      ...(book.version ? { version: book.version } : {}),
      ...(origin ? { source: { key: origin.key, name: origin.sourceName ?? index.sourceName(origin.key) } } : {}),
    };
  }

  query(q: CatalogQuery = {}, scope: CatalogScope = "vault"): Page<EntitySummary> {
    const index = this.input.index(scope);
    if (!index) return { items: [], total: 0 };
    const kinds = q.kind === undefined ? undefined : new Set(Array.isArray(q.kind) ? q.kind : [q.kind]);
    const text = q.text?.trim().toLowerCase();
    const filter = q.filter && Object.keys(q.filter).length ? q.filter : undefined;

    const deleted = (el: Element) => q.deleted === true && index.isDeleted(el.id);
    const originOf = (el: Element) => (deleted(el) ? index.sourceOrigin(el.id) : index.origin(el.id));
    const matches = this.ordered(index, q.deleted === true).filter((el) => {
      if (kinds && !kinds.has(el.kind)) return false;
      if (q.source && originOf(el)?.key !== q.source) return false;
      if (text && !el.name.toLowerCase().includes(text) && !el.id.toLowerCase().includes(text)) return false;
      if (filter) {
        const book = index.sourcebook(el.source);
        const ref = book ? { id: book.id, label: book.abbreviation ?? book.id, name: book.name, ruleset: index.ruleset(book.id) } : undefined;
        if (!matchesFilter(filter, ref)) return false;
      }
      return true;
    });

    const owner = this.ownersOf(index);
    const limit = Math.max(1, q.limit ?? DEFAULT_PAGE_SIZE);
    const start = decodeCursor(q.cursor);
    const items = matches.slice(start, start + limit).map((el): EntitySummary => {
      const origin = originOf(el);
      const book = index.sourcebook(el.source);
      const ruleset = index.ruleset(el.source);
      return {
        id: el.id,
        name: el.name,
        kind: el.kind,
        kindLabel: index.kindLabel(el.kind),
        sourcebook: el.source,
        ...(book?.abbreviation ? { abbreviation: book.abbreviation } : {}),
        ...(ruleset ? { ruleset } : {}),
        ...(origin ? { sourceKey: origin.key, sourceName: origin.sourceName ?? index.sourceName(origin.key) } : {}),
        patched: origin?.patched === true,
        ...(deleted(el) ? { deleted: true as const } : {}),
        ...(owner(el.id) ? { owner: owner(el.id) } : {}),
      };
    });
    const end = start + items.length;
    return { items, total: matches.length, ...(end < matches.length ? { next: encodeCursor(end) } : {}) };
  }

  // -- internals ----------------------------------------------------------------

  private characterFile(scope: CatalogScope): Partial<SourcesFile> | undefined {
    return scope === "vault" ? undefined : this.input.characters?.[scope.character];
  }

  private effective(scope: CatalogScope): EffectiveSources {
    return effectiveSources(this.input.vault, this.characterFile(scope));
  }

  /** Every source entry in scope, in the order `effectiveSources` reads them; a vault source the character disabled is a disabled mention. */
  private mentions(scope: CatalogScope): Mention[] {
    const character = this.characterFile(scope);
    const disabled = new Set(character?.disabled ?? []);
    return [
      ...(character?.sources ?? []).map((entry) => ({ entry, from: "character" as const })),
      ...this.input.vault.sources.map((entry) => ({
        entry: disabled.has(entry.source) ? { ...entry, enabled: false } : entry,
        from: "vault" as const,
      })),
    ];
  }

  /**
   * The scope's elements by name, case-insensitively, then by id: sorted before `query` pages,
   * so a page continues the one before it. With `deleted`, the ones a patch deleted among them.
   */
  private ordered(index: ContentIndex, deleted = false): Element[] {
    const cache = deleted ? this.sortedWithDeleted : this.sorted;
    let list = cache.get(index);
    if (!list) {
      list = [...index.all(), ...(deleted ? index.deletedElements() : [])].sort(
        (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "accent" }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
      cache.set(index, list);
    }
    return list;
  }

  /** Who grants each feature, read backwards once per index. */
  private ownersOf(index: ContentIndex): FeatureOwners {
    let owners = this.owners.get(index);
    if (!owners) this.owners.set(index, (owners = featureOwners(index.all())));
    return owners;
  }

  private shadowCounts(index: ContentIndex): Map<SourceKey, { shadows: number; shadowedBy: number }> {
    let counts = this.shadowing.get(index);
    if (!counts) {
      counts = new Map();
      const of = (key: SourceKey) => {
        let c = counts!.get(key);
        if (!c) counts!.set(key, (c = { shadows: 0, shadowedBy: 0 }));
        return c;
      };
      for (const o of index.overrides) {
        of(o.winner).shadows++;
        for (const key of o.shadowed) of(key).shadowedBy++;
      }
      this.shadowing.set(index, counts);
    }
    return counts;
  }
}

/** Cursors are opaque to callers; today an offset, so a page is stable while the index is. */
function encodeCursor(offset: number): string {
  return `o${offset}`;
}

function decodeCursor(cursor: string | undefined): number {
  const m = cursor ? /^o(\d+)$/.exec(cursor) : undefined;
  return m ? Number(m[1]) : 0;
}
