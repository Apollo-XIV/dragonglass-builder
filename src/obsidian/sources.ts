/**
 * Source loading (docs/specs/sources-rework-spec.md §4). A *location* is where bytes come
 * from: a pinned GitHub repo, a vault folder, a path outside the vault (desktop only), a zip,
 * or a URL to one bundle file. Discovery (`core/sources/discovery.ts`) finds the *sources* in
 * it, each a folder holding a `dragonglass.json`, and each enabled source loads its
 * `content/` and its shipped patches.
 *
 * Everything here works per location: one listing per location and pin, shared by every
 * source in it, and one reader that fetches files lazily by path. The rules about which
 * sources and patches are in force are core's (`effectiveSources`, `effectivePatches`); this
 * file only reads bytes, keeps statuses and caches.
 *
 * GitHub locations are pinned to a tag or commit SHA, so a fix pushed upstream can't
 * silently change anyone's AC.
 */

import { Platform, requestUrl, normalizePath, type App, type DataAdapter } from "obsidian";
import type { Diagnostic, LocationRef, SourceEntry, SourceKey } from "../core/types";
import { LOCKED, NOT_SIGNED_IN, readGithubToken, savedLoginExists } from "./github-auth";
import { CORE_SOURCE_KEY, type LoadedSource } from "../core/content";
import type { LocationStatus as CatalogLocationStatus, SourceLoadStatus } from "../core/content/catalog";
import { contentHash } from "../core/export/hash";
import { bundleToLoadedSource, shippedPatchLayers, syntheticManifest, type SourceFile } from "../core/content/source-bundle";
import { CORE_ELEMENTS, CORE_SOURCE_ID, CORE_SOURCE_NAME, CORE_SOURCE_VERSION } from "../generated/core-content";
import { byVersionDescending, isVersionTag, newerTag } from "../core/source-version";
import {
  MANIFEST_FILE,
  MANIFEST_FORMAT,
  MANIFEST_SCHEMA_VERSION,
  MAX_DISCOVERY_DEPTH,
  describeLocation,
  discoverSources,
  isSkippedFolder,
  isWritableLocation,
  locationKey,
  parseSourceKey,
  zipReader,
  type DiscoveredSource,
  type EffectiveSources,
  type LocationReader,
  type Manifest,
} from "../core/sources";
import type { PatchLayer } from "../core/patch";
import type { CacheTier } from "./settings";

/** vault and path locations are local files the plugin can write back to; the rest are fetched or packed. */
export function isWritableSource(location: Pick<LocationRef, "type">): boolean {
  return isWritableLocation(location);
}

/** A source as the writers and the content browser address it: its location and the folder discovery found it in. */
/** Which of a GitHub repo's versions the version picker lists. */
export type GithubRefKind = "releases" | "branches" | "commits";

/** One version of a GitHub repo to pin to: a tag, a branch or a commit SHA. */
export interface GithubRef {
  /** What the pin is set to. */
  name: string;
  /** A release's title, or a commit's first line. */
  title?: string;
  /** When it was released or committed, ISO. */
  date?: string;
  sha?: string;
  prerelease?: boolean;
  /** The repo's default branch. */
  isDefault?: boolean;
}

export interface SourceTarget {
  key: SourceKey;
  location: LocationRef;
  /** Relative to the location's root; "" for the root. */
  dir: string;
  /** The manifest id, which the content index files elements under. */
  sourceId: string;
  /** The manifest name. */
  name: string;
}

export interface LocationStatus {
  /** `locationKey`: type and normalised location, pin aside. */
  key: string;
  location: LocationRef;
  state: "loading" | "ready" | "error" | "cached";
  /** "no Dragonglass sources found in me/repo@v1", or a transport failure. */
  error?: string;
  diagnostics: Diagnostic[];
  /** What discovery found, in folder order. Absent until the location has been read. */
  discovered?: DiscoveredSource[];
  /** Where the bytes came from, for the sources panel. */
  origin?: string;
  /** A newer release tag, when the last update scan found one. */
  update?: string;
}

export interface SourceStatus {
  key: SourceKey;
  location?: LocationRef;
  state: "loaded" | "error" | "loading" | "disabled" | "cached" | "missing";
  elementCount: number;
  diagnostics: Diagnostic[];
  /** Where the bytes came from, for the sources panel. */
  origin?: string;
  /** The manifest id: what the content index files this source's elements under. Browsing a source filters by it. */
  sourceId: string;
  /** The manifest name, or the last name discovery saw, or the id. */
  name: string;
  manifest?: Manifest;
  /** Where discovery found it. */
  found?: SourceEntry["found"];
  /** The pin, or a content hash. */
  version?: string;
  /** Files fetched so far, while a GitHub source is `loading`. */
  progress?: { done: number; total: number };
}

/** What `loadScope` hands the index builder. */
export interface ScopeLoad {
  /** The enabled sources in load order, the plugin's core source last. */
  sources: LoadedSource[];
  /** The enabled shipped patches: sources in load order, each in manifest order. Local patches are the caller's. */
  patches: PatchLayer[];
  diagnostics: Diagnostic[];
}

/** What a read location yields; `sources` is empty when `error` is set. */
export interface LocationRead {
  location: LocationRef;
  key: string;
  sources: DiscoveredSource[];
  diagnostics: Diagnostic[];
  error?: string;
}

/** How many requests are in flight at once, across every source being loaded. */
const MAX_CONCURRENT_REQUESTS = 8;

interface SourceCacheEntry {
  /** `${SourceKey}@${pin or content hash}` (spec §4.6). */
  key: string;
  fetchedAt: string;
  manifest: Manifest;
  dir: string;
  files: SourceFile[];
  /** Shipped patch texts by manifest `file`. */
  patches: Record<string, string>;
  /**
   * Fetched with a session login, so this copy is the only one the user has until they sign in
   * again: it is used without asking GitHub, written whatever the cache tier, and kept by a
   * plain `invalidate()`.
   */
  private?: boolean;
}

interface LocationCacheEntry {
  /** `${locationKey}@${pin}`. Only pinned GitHub listings are kept. */
  key: string;
  fetchedAt: string;
  tree: string[];
  /** The manifests' texts by path, so discovery from a cached listing needs no request. */
  manifests: Record<string, string>;
  private?: boolean;
}

interface CacheFile {
  version: 2;
  sources: SourceCacheEntry[];
  locations: LocationCacheEntry[];
}

const CACHE_FILE = "source-cache.json";

interface Discovered extends LocationRead {
  origin: string;
  /** The live reader; absent when the listing came from the cache with no way to fetch. */
  reader: LocationReader;
  /** The resolved pin (github) or undefined. */
  pin?: string;
  fromCache?: boolean;
}

interface LoadedRecord {
  loaded: LoadedSource;
  manifest: Manifest;
  dir: string;
  files: SourceFile[];
  patches: Record<string, string>;
  location?: LocationRef;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function error(subject: string, message: string): Diagnostic {
  return { severity: "error", code: "invalid-element", message, subject, source: subject };
}

/**
 * The built-in core source: kind definitions and stat paths. Always lowest priority. Its
 * version is a hash of its content, fixed at build time, so the overlay cache can recognise it.
 */
export function coreSource(): LoadedSource {
  return { key: CORE_SOURCE_KEY, id: CORE_SOURCE_ID, name: CORE_SOURCE_NAME, version: CORE_SOURCE_VERSION, elements: CORE_ELEMENTS };
}

/** Why a check for updates failed, in a few words for a pill rather than the full request failure. */
function shortReason(e: unknown): string {
  if (e instanceof HttpError)
    return e.status === 401
      ? "GitHub rejected the login or token"
      : e.status === 403
        ? "GitHub rate limit reached"
        : e.status === 404
          ? "repo not found, or no access"
          : `GitHub answered ${e.status}`;
  const message = e instanceof Error ? e.message : "";
  if (message === LOCKED || message === NOT_SIGNED_IN) return message === LOCKED ? "GitHub login is locked" : "not signed in to GitHub";
  if (message.includes("secret") || message.includes("token")) return "no token stored on this device";
  return "couldn't reach GitHub";
}

/** A pin that names one tree forever: a version tag or a full commit SHA. A branch can move. */
function isImmutablePin(pin: string | undefined): boolean {
  return !!pin && (isVersionTag(pin) || /^[0-9a-f]{40}$/i.test(pin));
}

/** Whether a source file is content the index reads: JSON under `content/`. */
function isContentFile(path: string): boolean {
  return path.startsWith("content/") && path.endsWith(".json");
}

function joinDir(dir: string, path: string): string {
  return dir ? `${dir}/${path}` : path;
}

/** A vault location as an adapter path: the root is "". */
function vaultRoot(location: string): string {
  const clean = normalizePath(location);
  return clean === "/" ? "" : clean;
}

export class SourceManager {
  private sourceCache = new Map<SourceKey, SourceCacheEntry>();
  private locationCache = new Map<string, LocationCacheEntry>();
  /** Discoveries this session, by `${locationKey}@${pin}`; dropped by `invalidate`. */
  private discoveries = new Map<string, Promise<Discovered>>();
  private loaded = new Map<SourceKey, LoadedRecord>();
  private statuses = new Map<SourceKey, SourceStatus>();
  private locationStatuses = new Map<string, LocationStatus>();
  private cacheLoaded = false;
  /** Locations whose next read asks GitHub again even though a private copy is cached. By `locationKey`. */
  private refreshing = new Set<string>();
  private progressListeners = new Set<() => void>();
  private discoveryListeners = new Set<(read: LocationRead) => void>();
  private inFlight = 0;
  private waiting: (() => void)[] = [];

  constructor(
    private readonly app: App,
    private readonly pluginDir: string,
    private tier: CacheTier,
  ) {}

  setTier(tier: CacheTier): void {
    this.tier = tier;
  }

  /** Called whenever a source starts loading or makes progress, so a view can say what it is waiting on. */
  onProgress(listener: () => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  /**
   * Called after every successful read of a location, with what discovery found, so the
   * owner of the source list can reconcile it (`reconcileSources`): new sources added off,
   * gone ones marked missing.
   */
  onDiscovered(listener: (read: LocationRead) => void): () => void {
    this.discoveryListeners.add(listener);
    return () => this.discoveryListeners.delete(listener);
  }

  private reportProgress(): void {
    for (const listener of this.progressListeners) listener();
  }

  /** Holds a request until fewer than `MAX_CONCURRENT_REQUESTS` are in flight. */
  private async limited<T>(run: () => Promise<T>): Promise<T> {
    if (this.inFlight >= MAX_CONCURRENT_REQUESTS) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.inFlight++;
    try {
      return await run();
    } finally {
      this.inFlight--;
      this.waiting.shift()?.();
    }
  }

  // -- statuses --------------------------------------------------------------

  statusList(): SourceStatus[] {
    return [...this.statuses.values()];
  }

  statusFor(key: SourceKey): SourceStatus | undefined {
    return this.statuses.get(key);
  }

  locationStatusList(): LocationStatus[] {
    return [...this.locationStatuses.values()];
  }

  locationStatus(location: Pick<LocationRef, "type" | "location">): LocationStatus | undefined {
    return this.locationStatuses.get(locationKey(location));
  }

  /**
   * Every source status as the catalog reads it (`CatalogInput.sourceStatus`). A source that
   * is only switched off has no load status, so it is left out.
   */
  catalogSourceStatus(): Map<SourceKey, SourceLoadStatus> {
    const out = new Map<SourceKey, SourceLoadStatus>();
    for (const s of this.statuses.values()) {
      if (s.state === "disabled") continue;
      const errors = s.diagnostics.filter((d) => d.severity === "error");
      out.set(s.key, {
        state: s.state,
        ...(errors.length ? { errors } : {}),
        elementCount: s.elementCount,
        ...(s.manifest ? { manifest: s.manifest } : {}),
        ...(s.version ? { version: s.version } : {}),
      });
    }
    return out;
  }

  /** Every location status as the catalog reads it (`CatalogInput.locationStatus`), by `locationKey`. */
  catalogLocationStatus(): Map<string, CatalogLocationStatus> {
    const out = new Map<string, CatalogLocationStatus>();
    for (const l of this.locationStatuses.values()) {
      const errors = [...(l.error ? [l.error] : []), ...l.diagnostics.filter((d) => d.severity === "error" && d.message !== l.error).map((d) => d.message)];
      out.set(l.key, { ...(l.update ? { updateAvailable: l.update } : {}), ...(errors.length ? { errors } : {}) });
    }
    return out;
  }

  /** Records what an update scan found for a location, for the sources panel. */
  setUpdate(location: Pick<LocationRef, "type" | "location">, tag: string | undefined): void {
    const status = this.locationStatuses.get(locationKey(location));
    if (status) status.update = tag;
  }

  /** A loaded source's shipped patch file as it was read, whether it is switched on or not. */
  shippedPatchText(key: SourceKey, file: string): string | undefined {
    return this.loaded.get(key)?.patches[file];
  }

  /** Where a loaded source lives, for the writers and the content browser. */
  targetFor(key: SourceKey): SourceTarget | undefined {
    const record = this.loaded.get(key);
    const status = this.statuses.get(key);
    const location = record?.location ?? status?.location;
    if (!location) return undefined;
    const parsed = parseSourceKey(key);
    return {
      key,
      location,
      dir: record?.dir ?? status?.found?.dir ?? "",
      sourceId: record?.loaded.id ?? status?.sourceId ?? parsed?.id ?? key,
      name: record?.loaded.name ?? status?.name ?? parsed?.id ?? key,
    };
  }

  /**
   * Forgets what was read so the next build reads again. A location key or a source key loses
   * its cached copy too, which is what a removal or a new pin wants; with nothing named,
   * private copies stay, because a reload shouldn't cost a login.
   */
  invalidate(key?: string): void {
    if (key === undefined) {
      this.discoveries.clear();
      this.loaded.clear();
      for (const [k, entry] of this.sourceCache) if (!entry.private) this.sourceCache.delete(k);
      for (const [k, entry] of this.locationCache) if (!entry.private) this.locationCache.delete(k);
      return;
    }
    const isLocation = !key.includes("#") || !parseSourceKey(key);
    const matches = (sourceKey: string) => (isLocation ? sourceKey.startsWith(`${key}#`) : sourceKey === key);
    let changed = false;
    for (const k of [...this.loaded.keys()]) if (matches(k)) this.loaded.delete(k);
    for (const k of [...this.sourceCache.keys()]) if (matches(k)) changed = this.sourceCache.delete(k) || changed;
    if (isLocation) {
      for (const k of [...this.discoveries.keys()]) if (k.startsWith(`${key}@`)) this.discoveries.delete(k);
      changed = this.locationCache.delete(key) || changed;
    }
    if (changed) void this.saveCache();
  }

  /** Read a location from GitHub on the next load, keeping cached copies as the fallback if that fails. */
  refresh(location: Pick<LocationRef, "type" | "location">): void {
    const key = locationKey(location);
    this.refreshing.add(key);
    for (const k of [...this.discoveries.keys()]) if (k.startsWith(`${key}@`)) this.discoveries.delete(k);
    for (const k of [...this.loaded.keys()]) if (k.startsWith(`${key}#`)) this.loaded.delete(k);
  }

  private get adapter(): DataAdapter {
    return this.app.vault.adapter;
  }

  private cachePath(): string {
    return normalizePath(`${this.pluginDir}/${CACHE_FILE}`);
  }

  private async loadCache(): Promise<void> {
    if (this.cacheLoaded) return;
    this.cacheLoaded = true;
    try {
      if (!(await this.adapter.exists(this.cachePath()))) return;
      const raw = JSON.parse(await this.adapter.read(this.cachePath())) as CacheFile | unknown[];
      // A cache from before locations is a plain array keyed by source id: it can't be matched to a key, so it is dropped.
      if (Array.isArray(raw) || raw?.version !== 2) return;
      for (const entry of raw.sources ?? []) this.sourceCache.set(entry.key.slice(0, entry.key.lastIndexOf("@")), entry);
      for (const entry of raw.locations ?? []) this.locationCache.set(entry.key.slice(0, entry.key.lastIndexOf("@")), entry);
    } catch {
      // A corrupt cache is never fatal: refetch instead.
      this.sourceCache.clear();
      this.locationCache.clear();
    }
  }

  private async saveCache(): Promise<void> {
    // With caching off, private copies are still kept: they are the only way back in without a login.
    const keep = <T extends { private?: boolean }>(entries: Iterable<T>) => [...entries].filter((e) => this.tier !== "none" || e.private);
    const file: CacheFile = { version: 2, sources: keep(this.sourceCache.values()), locations: keep(this.locationCache.values()) };
    try {
      if (this.tier === "none" && !file.sources.length && !file.locations.length && !(await this.adapter.exists(this.cachePath()))) return;
      await this.adapter.write(this.cachePath(), JSON.stringify(file));
    } catch {
      // Caching is an optimisation; failing to write one is not worth an error.
    }
  }

  // -- discovery -------------------------------------------------------------

  /**
   * Reads a location and finds its sources. Memoised until `invalidate` or `refresh`, so every
   * source in a location shares one listing. Never rejects: a failure is `error`.
   */
  async discover(location: LocationRef): Promise<LocationRead> {
    await this.loadCache();
    const d = await this.discovered(location);
    return { location: d.location, key: d.key, sources: d.sources, diagnostics: d.diagnostics, ...(d.error ? { error: d.error } : {}) };
  }

  private discovered(location: LocationRef): Promise<Discovered> {
    const memoKey = `${locationKey(location)}@${location.pin ?? ""}`;
    let memo = this.discoveries.get(memoKey);
    if (!memo) {
      memo = this.readLocation(location);
      this.discoveries.set(memoKey, memo);
    }
    return memo;
  }

  private async readLocation(location: LocationRef): Promise<Discovered> {
    const key = locationKey(location);
    const where = describeLocation(location);
    const status: LocationStatus = { key, location, state: "loading", diagnostics: [], update: this.locationStatuses.get(key)?.update };
    this.locationStatuses.set(key, status);
    this.reportProgress();
    try {
      const { reader, origin, pin, diagnostics, fromCache, cache } = await this.openLocation(location);
      const found =
        location.type === "url"
          ? await this.urlDiscovery(location, reader)
          : await discoverSources(reader, where);
      const all = [...diagnostics, ...found.diagnostics];
      const read: Discovered = { location, key, sources: found.sources, diagnostics: all, origin, reader, ...(pin ? { pin } : {}), ...(fromCache ? { fromCache } : {}) };
      if (found.error) read.error = found.error;
      Object.assign(status, {
        state: found.error ? "error" : fromCache ? "cached" : "ready",
        diagnostics: all,
        discovered: found.sources,
        origin,
        ...(found.error ? { error: found.error } : {}),
      });
      if (!found.error) {
        if (cache) await cache(found.sources);
        if (!fromCache) this.refreshing.delete(key);
        for (const listener of this.discoveryListeners) listener(read);
      }
      return read;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      Object.assign(status, { state: "error", error: message, diagnostics: [error(where, message)] });
      return { location, key, sources: [], diagnostics: status.diagnostics, error: message, origin: where, reader: unreadable(where) };
    } finally {
      this.reportProgress();
    }
  }

  /**
   * Reads a location and finds its sources without recording anything: no status, no cache,
   * no reconciling. What the add flow shows before anything is added, and what an update would
   * bring before the pin moves. Never rejects: a failure is `error`.
   */
  async peek(location: LocationRef): Promise<{ sources: DiscoveredSource[]; error?: string }> {
    await this.loadCache();
    try {
      const { reader } = await this.openLocation(location);
      const found = location.type === "url" ? await this.urlDiscovery(location, reader) : await discoverSources(reader, describeLocation(location));
      return { sources: found.sources, ...(found.error ? { error: found.error } : {}) };
    } catch (e) {
      return { sources: [], error: e instanceof Error ? e.message : String(e) };
    }
  }

  /** A url location is one bundle file and so exactly one source, named after the file. */
  private async urlDiscovery(location: LocationRef, reader: LocationReader): Promise<{ sources: DiscoveredSource[]; diagnostics: Diagnostic[]; error?: string }> {
    const file = (await reader.listTree())[0];
    const stem = file.replace(/\.json$/i, "");
    const id = stem.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-|-$/g, "") || "bundle";
    const manifest: Manifest = syntheticManifest(id, stem || location.location);
    return { sources: [{ id, dir: "", manifest, files: [`content/${file}`] }], diagnostics: [] };
  }

  private async openLocation(location: LocationRef): Promise<{
    reader: LocationReader;
    origin: string;
    pin?: string;
    diagnostics: Diagnostic[];
    fromCache?: boolean;
    /** Saves the listing once discovery has succeeded. */
    cache?: (sources: DiscoveredSource[]) => Promise<void>;
  }> {
    switch (location.type) {
      case "vault":
        return { reader: this.vaultReader(location.location), origin: location.location, diagnostics: [] };
      case "path":
        return { reader: this.pathReader(location.location), origin: `${location.location} (outside the vault)`, diagnostics: [] };
      case "zip": {
        const bytes = await this.readZipBytes(location.location);
        return { reader: zipReader(bytes), origin: `${location.location} (zip)`, diagnostics: [] };
      }
      case "url": {
        const file = location.location.split(/[?#]/)[0].split("/").pop() || "content.json";
        let text: Promise<string> | undefined;
        const fetch = () => (text ??= this.text(location.location));
        return {
          reader: {
            listTree: async () => [file],
            readFile: async (path) => {
              if (path !== `content/${file}` && path !== file) throw new Error(`${path}: not in ${location.location}`);
              return fetch();
            },
          },
          origin: location.location,
          diagnostics: [],
        };
      }
      case "github":
        return this.githubLocation(location);
    }
  }

  private async githubLocation(location: LocationRef): Promise<{
    reader: LocationReader;
    origin: string;
    pin?: string;
    diagnostics: Diagnostic[];
    fromCache?: boolean;
    cache?: (sources: DiscoveredSource[]) => Promise<void>;
  }> {
    const [owner, repo] = location.location.split("/");
    if (!owner || !repo) throw new Error(`"${location.location}" is not an owner/repo pair`);
    const key = locationKey(location);
    const isPrivate = location.auth?.type === "oauth";
    const diagnostics: Diagnostic[] = [];
    const cached = this.locationCache.get(key);
    const usable = cached && cached.key === `${key}@${location.pin ?? ""}` ? cached : undefined;

    // The token is only resolved when a request is made, so a cached private listing needs no
    // login. A failure is kept, so no later request goes out without the credentials it needs.
    let token: { value?: string; error?: unknown } | undefined;
    const getToken = (): string | undefined => {
      if (!token) {
        try {
          token = { value: location.auth ? readGithubToken(this.app, location.auth) : undefined };
        } catch (e) {
          token = { error: e };
        }
      }
      if (token.error !== undefined) throw token.error;
      return token.value;
    };

    const fetchFile = (pin: string) => (path: string): Promise<string> => {
      const t = getToken();
      // raw.githubusercontent.com doesn't take a token header reliably, so a private repo's
      // files come through the contents API, which does.
      return this.limited(() =>
        t
          ? this.text(`https://api.github.com/repos/${owner}/${repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${encodeURIComponent(pin)}`, t)
          : this.text(`https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(pin)}/${path}`),
      );
    };

    const origin = (pin: string) => `github.com/${location.location}@${pin}`;
    const fromListing = (entry: LocationCacheEntry, pin: string): LocationReader => ({
      listTree: async () => entry.tree,
      readFile: async (path) => entry.manifests[path] ?? fetchFile(pin)(path),
    });

    // A private listing is used without asking GitHub; a pinned public one is the same tree forever.
    if (usable && location.pin && !this.refreshing.has(key) && ((isPrivate && usable.private) || isImmutablePin(location.pin)))
      return { reader: fromListing(usable, location.pin), origin: origin(location.pin), pin: location.pin, diagnostics, fromCache: !!usable.private };

    try {
      const pin = location.pin ?? (await this.defaultBranch(owner, repo, getToken()));
      if (!location.pin)
        // Not fatal, but worth saying: an unpinned location can change under the user.
        diagnostics.push({
          severity: "warning",
          code: "invalid-element",
          message: `"${location.location}" is not pinned; it follows ${pin} and can change without warning`,
          subject: location.location,
          source: location.location,
        });
      const tree = await this.json<{ tree: { path: string; type: string }[]; truncated?: boolean }>(
        `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(pin)}?recursive=1`,
        getToken(),
      );
      if (tree.truncated) throw new Error(`"${location.location}" is too large to list in one request`);
      const paths = tree.tree.filter((e) => e.type === "blob").map((e) => e.path);
      const manifests: Record<string, string> = {};
      const reader: LocationReader = {
        listTree: async () => paths,
        readFile: async (path) => {
          const text = await fetchFile(pin)(path);
          if (path === MANIFEST_FILE || path.endsWith(`/${MANIFEST_FILE}`)) manifests[path] = text;
          return text;
        },
      };
      const cache = async (): Promise<void> => {
        if (!location.pin || (this.tier === "none" && !isPrivate)) return;
        this.locationCache.set(key, {
          key: `${key}@${location.pin}`,
          fetchedAt: new Date().toISOString(),
          tree: paths,
          manifests,
          ...(isPrivate ? { private: true } : {}),
        });
        await this.saveCache();
      };
      return { reader, origin: origin(pin), pin, diagnostics, cache };
    } catch (e) {
      // A failed read falls back to a listing cached for this pin, if there is one.
      if (usable && location.pin) {
        diagnostics.push(error(location.location, e instanceof Error ? e.message : String(e)));
        return { reader: fromListing(usable, location.pin), origin: `${origin(location.pin)} (cache from ${usable.fetchedAt})`, pin: location.pin, diagnostics, fromCache: true };
      }
      throw e;
    }
  }

  // -- loading ---------------------------------------------------------------

  /**
   * Loads every enabled source of a scope, in load order, and gathers their enabled shipped
   * patches. `known` lists the entries the scope's lists hold that are switched off, so the
   * sources panel can say so.
   */
  async loadScope(scope: EffectiveSources, known: readonly SourceEntry[] = []): Promise<ScopeLoad> {
    await this.loadCache();
    const enabled = new Set(scope.sources.map((s) => s.key));
    for (const entry of known)
      if (!enabled.has(entry.source) && !this.statuses.has(entry.source)) {
        const parsed = parseSourceKey(entry.source);
        this.statuses.set(entry.source, {
          key: entry.source,
          state: "disabled",
          elementCount: 0,
          diagnostics: [],
          sourceId: parsed?.id ?? entry.source,
          name: entry.found?.name ?? parsed?.id ?? entry.source,
          ...(entry.found ? { found: entry.found } : {}),
        });
      }

    // Concurrently: the sources are independent, and `limited` keeps the requests polite.
    const records = await Promise.all(scope.sources.map((s) => this.load(s.key, s.location, s.found)));
    const sources = records.map((r, i) => r?.loaded ?? this.emptySource(scope.sources[i].key));
    const toggles = new Map(scope.sources.map((s) => [s.key, s.patchLayers]));
    // A shipped patch's own problems are already its source's diagnostics (`bundleToLoadedSource`).
    const patches = shippedPatchLayers(sources, (src) => toggles.get(src.key));
    // Core sits at the bottom so any source can replace a kind definition.
    sources.push(coreSource());
    return { sources, patches, diagnostics: [] };
  }

  private emptySource(key: SourceKey): LoadedSource {
    const status = this.statuses.get(key);
    const id = status?.sourceId ?? parseSourceKey(key)?.id ?? key;
    // Versioned like any other, so a configuration with a source that failed to load still keys the overlay cache the same way twice.
    return { id, name: status?.name ?? id, key, version: "empty", elements: [], diagnostics: status?.diagnostics ?? [] };
  }

  private async load(key: SourceKey, location: LocationRef | undefined, found: SourceEntry["found"]): Promise<LoadedRecord | undefined> {
    try {
      return await this.loadUncounted(key, location, found);
    } finally {
      this.reportProgress();
    }
  }

  private setStatus(status: SourceStatus): void {
    this.statuses.set(status.key, status);
  }

  private async loadUncounted(key: SourceKey, location: LocationRef | undefined, found: SourceEntry["found"]): Promise<LoadedRecord | undefined> {
    const memo = this.loaded.get(key);
    if (memo) return memo;
    const parsed = parseSourceKey(key);
    const id = parsed?.id ?? key;
    const name = found?.name ?? id;
    const base = { key, sourceId: id, name, ...(location ? { location } : {}), ...(found ? { found } : {}) };

    if (!location) {
      const message = `"${name}" has no location in scope (${key}); add its location again`;
      this.setStatus({ ...base, state: "error", elementCount: 0, diagnostics: [error(key, message)] });
      return undefined;
    }
    const lKey = locationKey(location);
    const copy = this.sourceCache.get(key);
    const refreshing = this.refreshing.has(lKey);

    // A source fetched with the session login is read from its cached copy; GitHub is asked only
    // when there is none for this pin, or the user asked for an update. A source at a version tag
    // or a commit SHA is the same forever, so its cached copy is used as it is.
    if (location.type === "github" && copy?.key === `${key}@${location.pin ?? ""}` && !refreshing) {
      if (location.auth?.type === "oauth" && copy.private)
        return this.fromCache(base, location, copy, [], "loaded", `cached ${copy.fetchedAt}; ${savedLoginExists(this.app) ? "enter password" : "sign in"} to check for updates`);
      if (isImmutablePin(location.pin)) return this.fromCache(base, location, copy, [], "loaded", `github.com/${location.location}@${location.pin} (cached)`);
    }

    this.setStatus({ ...base, state: "loading", elementCount: 0, diagnostics: [] });
    this.reportProgress();

    const read = await this.discovered(location);
    const where = describeLocation(location);
    const fallback = (diagnostics: Diagnostic[], state: SourceStatus["state"] = "error"): LoadedRecord | undefined => {
      const usable = copy && (location.type !== "github" || copy.key === `${key}@${location.pin ?? ""}`) ? copy : undefined;
      if (usable) return this.fromCache(base, location, usable, diagnostics, "cached", `cache from ${usable.fetchedAt}`);
      this.setStatus({ ...base, state, elementCount: 0, diagnostics, origin: read.origin });
      return undefined;
    };

    if (read.error) return fallback([error(key, read.error)]);
    const discovered = read.sources.find((s) => s.id === id);
    if (!discovered)
      return fallback(
        [error(key, `"${name}" is missing from ${where}: no ${MANIFEST_FILE} with the id "${id}" was found${found?.dir ? ` (it was in "${found.dir}")` : ""}`)],
        "missing",
      );

    const contentFiles = discovered.files.filter(isContentFile);
    const patchFiles = discovered.manifest.patches.map((p) => p.file).filter((f) => discovered.files.includes(f));
    let done = 0;
    const total = contentFiles.length + patchFiles.length;
    const progress = (): void => {
      const current = this.statuses.get(key);
      if (current?.state === "loading") this.setStatus({ ...current, progress: { done, total } });
      this.reportProgress();
    };
    progress();

    let files: SourceFile[];
    const patches: Record<string, string> = {};
    try {
      // In order, so the bundle is the same whatever finishes first. After one failure the rest stop asking.
      let failed = false;
      const readOne = async (path: string): Promise<string> => {
        if (failed) return "";
        try {
          return await read.reader.readFile(joinDir(discovered.dir, path));
        } catch (e) {
          failed = true;
          throw e;
        } finally {
          done++;
          progress();
        }
      };
      files = await Promise.all(contentFiles.map(async (path) => ({ path, text: await readOne(path) })));
      for (const [i, text] of (await Promise.all(patchFiles.map(readOne))).entries()) patches[patchFiles[i]] = text;
    } catch (e) {
      return fallback([error(key, e instanceof Error ? e.message : String(e))]);
    }

    const pinned = location.type === "github" ? read.pin : undefined;
    const version = location.type === "github" && location.pin ? location.pin : (pinned && isImmutablePin(pinned) ? pinned : await contentHash([...files, ...Object.entries(patches).map(([path, text]) => ({ path, text }))]));
    const record = this.record(base, location, discovered.manifest, discovered.dir, files, patches, version, read.diagnostics.filter((d) => d.subject === location.location));
    this.setStatus({
      ...base,
      name: discovered.manifest.name,
      state: "loaded",
      elementCount: record.loaded.elements.length,
      diagnostics: record.loaded.diagnostics ?? [],
      origin: read.origin,
      manifest: discovered.manifest,
      found: { ...(found ?? {}), dir: discovered.dir, name: discovered.manifest.name },
      version,
    });

    const isPrivate = location.auth?.type === "oauth";
    if (this.tier !== "none" || isPrivate) {
      this.sourceCache.set(key, {
        key: `${key}@${location.type === "github" ? (location.pin ?? "") : version}`,
        fetchedAt: new Date().toISOString(),
        manifest: discovered.manifest,
        dir: discovered.dir,
        files,
        patches,
        ...(isPrivate ? { private: true } : {}),
      });
      void this.saveCache();
    }
    return record;
  }

  private record(
    base: { key: SourceKey; sourceId: string; name: string },
    location: LocationRef,
    manifest: Manifest,
    dir: string,
    files: SourceFile[],
    patches: Record<string, string>,
    version: string | undefined,
    extra: Diagnostic[],
  ): LoadedRecord {
    const loaded = bundleToLoadedSource({
      key: base.key,
      ...(version ? { version } : {}),
      manifest,
      files,
      patches: Object.entries(patches).map(([path, text]) => ({ path, text })),
    });
    loaded.diagnostics = [...(loaded.diagnostics ?? []), ...extra];
    const record: LoadedRecord = { loaded, manifest, dir, files, patches, location };
    this.loaded.set(base.key, record);
    return record;
  }

  /** Builds a source from a cached copy, with whatever `diagnostics` explain why it isn't a fresh read. */
  private fromCache(
    base: { key: SourceKey; sourceId: string; name: string; found?: SourceEntry["found"] },
    location: LocationRef,
    entry: SourceCacheEntry,
    diagnostics: Diagnostic[],
    state: SourceStatus["state"],
    origin: string,
  ): LoadedRecord {
    const version = entry.key.slice(entry.key.lastIndexOf("@") + 1) || undefined;
    const record = this.record(base, location, entry.manifest, entry.dir, entry.files, entry.patches ?? {}, version, diagnostics);
    this.setStatus({
      ...base,
      location,
      name: entry.manifest.name,
      state,
      elementCount: record.loaded.elements.length,
      diagnostics: record.loaded.diagnostics ?? [],
      origin,
      manifest: entry.manifest,
      found: { ...(base.found ?? {}), dir: entry.dir, name: entry.manifest.name },
      ...(version ? { version } : {}),
    });
    return record;
  }

  /**
   * What pins a loaded source in an export: the git pin of a GitHub source, otherwise a hash of
   * its files as loaded. Never a location. `sourceId` is what an element's origin names: the
   * manifest id (the first loaded source with it), or a source key.
   */
  async exportRef(sourceId: string): Promise<{ ref: string; refType: "git" | "hash"; key?: SourceKey; dir?: string } | undefined> {
    const record = this.loaded.get(sourceId) ?? [...this.loaded.values()].find((r) => r.loaded.id === sourceId);
    if (!record?.location || !record.loaded.key) return undefined;
    const { location } = record;
    // A key names a place; only GitHub's and a URL's mean the same thing on another machine.
    const portable = location.type === "github" || location.type === "url";
    const extra = { ...(portable ? { key: record.loaded.key } : {}), ...(record.dir ? { dir: record.dir } : {}) };
    if (location.type === "github" && location.pin) return { ref: location.pin, refType: "git", ...extra };
    const ref = record.loaded.version?.startsWith("sha256:") ? record.loaded.version : await contentHash([...record.files, ...filesOf(record)]);
    return { ref, refType: "hash", ...extra };
  }

  // -- readers ---------------------------------------------------------------

  /** A vault folder, walked with the discovery skip rules. */
  vaultReader(location: string): LocationReader {
    const root = vaultRoot(location);
    return {
      listTree: async () => {
        if (root && !(await this.adapter.exists(root))) throw new Error(`vault folder "${location}" does not exist`);
        const out: string[] = [];
        const walk = async (dir: string, depth: number, inRoot: boolean): Promise<void> => {
          const listing = await this.adapter.list(dir);
          const here = listing.files.map((f) => (root ? f.slice(root.length + 1) : f));
          out.push(...here);
          const isRoot = inRoot || here.some((f) => f === MANIFEST_FILE || f.endsWith(`/${MANIFEST_FILE}`));
          for (const folder of listing.folders) {
            const name = folder.split("/").pop() ?? "";
            if (isSkippedFolder(name)) continue;
            if (!isRoot && depth + 1 > MAX_DISCOVERY_DEPTH) continue;
            await walk(folder, depth + 1, isRoot);
          }
        };
        await walk(root, 0, false);
        return out;
      },
      readFile: (path) => this.adapter.read(normalizePath(joinDir(root, path))),
    };
  }

  /** A folder outside the vault (desktop only), walked with the same rules. */
  pathReader(location: string): LocationReader {
    return {
      listTree: async () => {
        if (!Platform.isDesktopApp) throw new Error("paths outside the vault need the desktop app; use a vault folder or a GitHub source");
        // Required lazily so the mobile bundle never reaches for node builtins.
        const fs: typeof import("node:fs") = require("node:fs");
        const path: typeof import("node:path") = require("node:path");
        if (!fs.existsSync(location)) throw new Error(`"${location}" does not exist`);
        const out: string[] = [];
        const walk = (dir: string, rel: string, depth: number, inRoot: boolean): void => {
          const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1));
          const files = entries.filter((e) => !e.isDirectory()).map((e) => joinDir(rel, e.name));
          out.push(...files);
          const isRoot = inRoot || entries.some((e) => !e.isDirectory() && e.name === MANIFEST_FILE);
          for (const e of entries) {
            if (!e.isDirectory() || isSkippedFolder(e.name)) continue;
            if (!isRoot && depth + 1 > MAX_DISCOVERY_DEPTH) continue;
            walk(path.join(dir, e.name), joinDir(rel, e.name), depth + 1, isRoot);
          }
        };
        walk(location, "", 0, false);
        return out;
      },
      readFile: async (rel) => {
        const fs: typeof import("node:fs") = require("node:fs");
        const path: typeof import("node:path") = require("node:path");
        return fs.readFileSync(path.join(location, ...rel.split("/")), "utf8");
      },
    };
  }

  private async readZipBytes(location: string): Promise<Uint8Array> {
    if (/^https?:\/\//i.test(location)) {
      const response = await requestUrl({ url: location, throw: false });
      if (response.status >= 400) throw new Error(`${response.status} fetching ${location}`);
      return new Uint8Array(response.arrayBuffer);
    }
    if (/^(\/|\\|[A-Za-z]:[\\/])/.test(location)) {
      if (!Platform.isDesktopApp) throw new Error("a zip outside the vault needs the desktop app; put it in the vault instead");
      const fs: typeof import("node:fs") = require("node:fs");
      return new Uint8Array(fs.readFileSync(location));
    }
    return new Uint8Array(await this.adapter.readBinary(normalizePath(location)));
  }

  // -- writers (vault and path locations only; the rest are read-only) --------

  private rootOf(target: Pick<SourceTarget, "location" | "dir">): string {
    if (!isWritableSource(target.location)) throw new Error(`${describeLocation(target.location)} is read-only; only a vault folder or a local path can be edited`);
    if (target.location.type === "vault") return normalizePath(joinDir(vaultRoot(target.location.location), target.dir)) || "";
    const path: typeof import("node:path") = require("node:path");
    return path.join(target.location.location, ...target.dir.split("/").filter(Boolean));
  }

  /** Every content JSON file in a source, as paths relative to the source's folder. */
  async listFiles(target: Pick<SourceTarget, "location" | "dir">): Promise<string[]> {
    if (!isWritableSource(target.location)) return [];
    const reader = target.location.type === "vault" ? this.vaultReader(this.rootOf(target) || "/") : this.pathReader(this.rootOf(target));
    try {
      return (await reader.listTree()).filter(isContentFile).sort();
    } catch {
      return [];
    }
  }

  /** Whether a file exists, by path relative to the source's folder. */
  async fileExists(target: Pick<SourceTarget, "location" | "dir">, relPath: string): Promise<boolean> {
    const root = this.rootOf(target);
    if (target.location.type === "vault") return this.adapter.exists(normalizePath(joinDir(root, relPath)));
    const fs: typeof import("node:fs") = require("node:fs");
    const path: typeof import("node:path") = require("node:path");
    return fs.existsSync(path.join(root, ...relPath.split("/")));
  }

  /** Reads one file's raw text, by path relative to the source's folder. */
  async readFile(target: Pick<SourceTarget, "location" | "dir">, relPath: string): Promise<string> {
    const root = this.rootOf(target);
    if (target.location.type === "vault") return this.adapter.read(normalizePath(joinDir(root, relPath)));
    const fs: typeof import("node:fs") = require("node:fs");
    const path: typeof import("node:path") = require("node:path");
    return fs.readFileSync(path.join(root, ...relPath.split("/")), "utf8");
  }

  /** Writes one file's raw text, creating parent folders as needed. */
  async writeFile(target: Pick<SourceTarget, "location" | "dir">, relPath: string, text: string): Promise<void> {
    const root = this.rootOf(target);
    if (target.location.type === "vault") {
      const full = normalizePath(joinDir(root, relPath));
      await this.ensureVaultFolder(full.slice(0, Math.max(0, full.lastIndexOf("/"))));
      await this.adapter.write(full, text);
      return;
    }
    const fs: typeof import("node:fs") = require("node:fs");
    const path: typeof import("node:path") = require("node:path");
    const full = path.join(root, ...relPath.split("/"));
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text, "utf8");
  }

  private async ensureVaultFolder(dir: string): Promise<void> {
    if (!dir || (await this.adapter.exists(dir))) return;
    const parts = dir.split("/").filter(Boolean);
    let current = "";
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.adapter.exists(current))) await this.adapter.mkdir(current);
    }
  }

  /**
   * Scaffolds a brand-new source: `dragonglass.json` plus an empty `content/` folder, for
   * "create a source from scratch" to then populate through the wizard. The folder must not exist.
   */
  async createSource(target: Pick<SourceTarget, "location" | "dir">, manifest: { id: string; name?: string; description?: string }): Promise<void> {
    if (!isWritableSource(target.location)) throw new Error("only a vault folder or a local path can be created this way");
    if (target.location.type === "path" && !Platform.isDesktopApp)
      throw new Error("paths outside the vault need the desktop app; use a vault folder instead");
    const text = `${JSON.stringify(
      {
        format: MANIFEST_FORMAT,
        schemaVersion: MANIFEST_SCHEMA_VERSION,
        id: manifest.id,
        name: manifest.name ?? manifest.id,
        ...(manifest.description ? { description: manifest.description } : {}),
      },
      null,
      2,
    )}\n`;
    const root = this.rootOf(target);
    if (target.location.type === "vault") {
      if (root && (await this.adapter.exists(root))) throw new Error(`"${root}" already exists`);
      await this.ensureVaultFolder(normalizePath(joinDir(root, "content")));
      await this.adapter.write(normalizePath(joinDir(root, MANIFEST_FILE)), text);
    } else {
      const fs: typeof import("node:fs") = require("node:fs");
      const path: typeof import("node:path") = require("node:path");
      if (fs.existsSync(root)) throw new Error(`"${root}" already exists`);
      fs.mkdirSync(path.join(root, "content"), { recursive: true });
      fs.writeFileSync(path.join(root, MANIFEST_FILE), text, "utf8");
    }
  }

  // -- updates ---------------------------------------------------------------

  /**
   * The newest release tag of a pinned GitHub location that is above its pin, or undefined when
   * it is current or not pinned to a version (a SHA or branch has no order, so that is not a
   * failure). Throws an `Error` whose message is a short reason when GitHub can't be asked.
   * `tags` memoises by repo within one scan.
   */
  async latestTag(location: LocationRef, tags: Map<string, Promise<string[]>> = new Map()): Promise<string | undefined> {
    if (location.type !== "github" || !isVersionTag(location.pin)) return undefined;
    const [owner, repo] = location.location.split("/");
    if (!owner || !repo) return undefined;
    try {
      const token = location.auth ? readGithubToken(this.app, location.auth) : undefined;
      const key = `${location.location.toLowerCase()}|${token ? "auth" : ""}`;
      let listed = tags.get(key);
      if (!listed) {
        listed = this.json<{ name: string }[]>(`https://api.github.com/repos/${owner}/${repo}/tags?per_page=100`, token).then((list) =>
          list.map((t) => t.name),
        );
        tags.set(key, listed);
      }
      return newerTag(location.pin, await listed);
    } catch (e) {
      throw new Error(shortReason(e));
    }
  }

  /**
   * A GitHub repo's versions to pin to, newest first: its releases (with any tag that has none
   * after them), its branches (the default first), or its latest commits on the default branch.
   * Throws an `Error` with a short reason when GitHub can't be asked.
   */
  async githubRefs(location: LocationRef, kind: GithubRefKind): Promise<GithubRef[]> {
    const [owner, repo] = location.location.split("/");
    if (location.type !== "github" || !owner || !repo) return [];
    const base = `https://api.github.com/repos/${owner}/${repo}`;
    try {
      const token = location.auth ? readGithubToken(this.app, location.auth) : undefined;
      switch (kind) {
        case "releases": {
          const [releases, tags] = await Promise.all([
            this.json<{ tag_name: string; name?: string; published_at?: string; prerelease?: boolean; draft?: boolean }[]>(`${base}/releases?per_page=100`, token),
            this.json<{ name: string; commit?: { sha: string } }[]>(`${base}/tags?per_page=100`, token),
          ]);
          const out: GithubRef[] = releases
            .filter((r) => !r.draft)
            .map((r) => ({ name: r.tag_name, ...(r.name && r.name !== r.tag_name ? { title: r.name } : {}), ...(r.published_at ? { date: r.published_at } : {}), ...(r.prerelease ? { prerelease: true } : {}) }));
          const named = new Set(out.map((r) => r.name));
          for (const t of tags) if (!named.has(t.name)) out.push({ name: t.name, ...(t.commit ? { sha: t.commit.sha } : {}) });
          return byVersionDescending(out, (r) => r.name);
        }
        case "branches": {
          const [branches, fallback] = await Promise.all([
            this.json<{ name: string; commit?: { sha: string } }[]>(`${base}/branches?per_page=100`, token),
            this.defaultBranch(owner, repo, token),
          ]);
          const list: GithubRef[] = branches.map((b) => ({ name: b.name, ...(b.commit ? { sha: b.commit.sha } : {}), ...(b.name === fallback ? { isDefault: true } : {}) }));
          return [...list.filter((b) => b.isDefault), ...list.filter((b) => !b.isDefault)];
        }
        case "commits": {
          const commits = await this.json<{ sha: string; commit: { message: string; author?: { date?: string } } }[]>(`${base}/commits?per_page=30`, token);
          return commits.map((c) => ({ name: c.sha, title: c.commit.message.split("\n")[0], ...(c.commit.author?.date ? { date: c.commit.author.date } : {}) }));
        }
      }
    } catch (e) {
      throw new Error(shortReason(e));
    }
  }

  /** The newest release of a GitHub repo, for the add flow's default version; undefined when it has none. */
  async latestRelease(location: LocationRef): Promise<string | undefined> {
    const refs = await this.githubRefs(location, "releases");
    const stable = refs.filter((r) => !r.prerelease);
    const versions = stable.map((r) => r.name).filter(isVersionTag);
    // The highest version tag, else the most recent release.
    return versions.length ? (newerTag("0", versions) ?? versions[0]) : stable[0]?.name;
  }

  private async defaultBranch(owner: string, repo: string, token?: string): Promise<string> {
    const info = await this.json<{ default_branch?: string }>(`https://api.github.com/repos/${owner}/${repo}`, token);
    return info.default_branch ?? "main";
  }

  /** Obsidian's requestUrl works on mobile and avoids CORS. */
  private async text(url: string, token?: string): Promise<string> {
    const headers: Record<string, string> = {};
    // The contents API answers with the file itself, not JSON wrapping base64, for this type.
    if (token) Object.assign(headers, { Accept: "application/vnd.github.raw+json", Authorization: `Bearer ${token}` });
    const response = await requestUrl({ url, throw: false, headers });
    if (response.status >= 400) throw new Error(this.failure(response.status, url, token));
    return response.text;
  }

  private async json<T>(url: string, token?: string): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/vnd.github+json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await requestUrl({ url, throw: false, headers });
    if (response.status >= 400) throw new HttpError(response.status, this.failure(response.status, url, token));
    return response.json as T;
  }

  private failure(status: number, url: string, token?: string): string {
    // GitHub answers 404, not 403, for a private repo the caller can't see.
    const hint =
      status === 401
        ? " (GitHub rejected the token or login; it may have expired or been revoked, so sign in or add it again)"
        : status === 404 && token
          ? " (not found, or the token or login has no access to this repo; an organisation may need to approve the app)"
          : status === 404 && url.startsWith("https://api.github.com/")
            ? " (not found; if the repo is private, add an access token)"
            : status === 403
              ? " (GitHub rate limit, most likely)"
              : "";
    return `${status} fetching ${url}${hint}`;
  }
}

function filesOf(record: LoadedRecord): SourceFile[] {
  return Object.entries(record.patches).map(([path, text]) => ({ path, text }));
}

function unreadable(where: string): LocationReader {
  return {
    listTree: async () => {
      throw new Error(`${where} could not be read`);
    },
    readFile: async () => {
      throw new Error(`${where} could not be read`);
    },
  };
}
