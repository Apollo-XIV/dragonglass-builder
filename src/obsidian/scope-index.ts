/**
 * One content index per sources configuration (spec §1, §7). A scope is the vault alone, or a
 * character over the vault; `effectiveSources` says what is in force for it, and this loads
 * those sources, gathers the enabled shipped and local patch layers, and builds the index once.
 *
 * The memo key is the configuration itself: the locations and their pins, the enabled sources
 * in load order with their patch toggle layers, and the enabled local patches with a hash of
 * each one's text. So two characters with the same effective configuration share an index, a
 * per-character override is just another key, and editing a local patch file changes the key
 * without anything having to remember to invalidate it.
 */

import { ContentIndex, type IndexOptions, type LoadedSource } from "../core/content";
import type { LocalPatchInfo } from "../core/content/catalog";
import { OverlayCache } from "../core/content/overlay-cache";
import { localLayerId } from "../core/content/source-bundle";
import { parsePatch, sha256Hex, type PatchLayer } from "../core/patch";
import { effectiveSources, locationKey, normaliseVaultPath, type EffectiveSources } from "../core/sources";
import type { Diagnostic, SourcesConfig, SourcesFile } from "../core/types";
import type { SourceManager } from "./sources";

export interface ScopeIndexDeps {
  sources: Pick<SourceManager, "loadScope">;
  /** The vault's configuration, read each time so a settings change is seen. */
  config: () => SourcesConfig;
  /** A vault file's text, or undefined when there is no such file. */
  readVaultFile: (path: string) => Promise<string | undefined>;
  /** One plugin-wide overlay cache, so a configuration's overlay is applied once. Made here when not given. */
  overlayCache?: OverlayCache;
  /** Builds the index; a seam for tests that count builds. */
  build?: (sources: LoadedSource[], options: IndexOptions) => ContentIndex;
}

/** What a scope's index was built from, kept beside it for the views that explain it. */
export interface BuiltScope {
  scope: EffectiveSources;
  index: ContentIndex;
  /** Every patch layer applied, in order: shipped, then local. */
  layers: PatchLayer[];
}

export class ScopeIndexes {
  private memo = new Map<string, Promise<BuiltScope>>();
  private built = new Map<string, BuiltScope>();
  /** What each local patch read so far said about itself, by normalised vault path. */
  private localInfo = new Map<string, LocalPatchInfo>();
  readonly overlayCache: OverlayCache;

  constructor(private readonly deps: ScopeIndexDeps) {
    this.overlayCache = deps.overlayCache ?? new OverlayCache();
  }

  /** Local patch metadata for the catalog (`CatalogInput.localPatches`): every patch file read by a build. */
  localPatches(): ReadonlyMap<string, LocalPatchInfo> {
    return this.localInfo;
  }

  /** The configuration in force for the vault, or for a character over it. */
  scopeFor(character?: Partial<SourcesFile>): EffectiveSources {
    return effectiveSources(this.deps.config(), character);
  }

  async indexFor(character?: Partial<SourcesFile>): Promise<ContentIndex> {
    return (await this.builtFor(character)).index;
  }

  async builtFor(character?: Partial<SourcesFile>): Promise<BuiltScope> {
    const scope = this.scopeFor(character);
    const local = await Promise.all(scope.localPatches.map(async (p) => ({ ...p, text: await this.deps.readVaultFile(p.path) })));
    const key = JSON.stringify({
      locations: scope.locations.map((l) => [locationKey(l), l.pin ?? "", l.auth?.type ?? ""]),
      sources: scope.sources.map((s) => [s.key, s.patchLayers]),
      local: local.map((p) => [p.path, p.text === undefined ? "" : sha256Hex(p.text)]),
    });
    let memo = this.memo.get(key);
    if (!memo) {
      memo = this.build(scope, local).then((b) => {
        this.built.set(key, b);
        return b;
      });
      this.memo.set(key, memo);
      // A failed build is not remembered, so the next open tries again.
      memo.catch(() => this.memo.delete(key));
    }
    return memo;
  }

  /** Every index built so far, for settings that apply to all of them (rulesets). */
  all(): ContentIndex[] {
    return [...this.built.values()].map((b) => b.index);
  }

  /** Every scope built so far with its layers, for the patch summary view. */
  builtScopes(): BuiltScope[] {
    return [...this.built.values()];
  }

  clear(): void {
    this.memo.clear();
    this.built.clear();
    this.overlayCache.clear();
  }

  private async build(scope: EffectiveSources, local: { path: string; text?: string }[]): Promise<BuiltScope> {
    const config = this.deps.config();
    const known = [...config.sources];
    const load = await this.deps.sources.loadScope(scope, known);
    const diagnostics: Diagnostic[] = [...load.diagnostics];
    const layers: PatchLayer[] = [...load.patches];
    for (const p of local) {
      const subject = localLayerId(p.path);
      if (p.text === undefined) {
        diagnostics.push({ severity: "error", code: "missing-source", message: `The local patch "${p.path}" is enabled but is not in the vault`, subject, source: subject, file: p.path });
        continue;
      }
      const parsed = parsePatch(p.text);
      const ds = parsed.diagnostics.map((d) => ({ ...d, message: `${p.path}: ${d.message}`, subject, layer: subject, file: p.path }));
      diagnostics.push(...ds);
      const meta = parsed.patch;
      this.localInfo.set(normaliseVaultPath(p.path), {
        ...(meta?.name ? { name: meta.name } : {}),
        ...(meta?.description ? { description: meta.description } : {}),
        ...(meta?.authors ? { authors: meta.authors } : {}),
        ...(meta ? { opCount: meta.ops.length } : {}),
        diagnostics: ds,
      });
      if (parsed.patch) layers.push({ id: subject, name: parsed.patch.name ?? basename(p.path), patch: parsed.patch });
    }
    const options: IndexOptions = { patches: layers, overlayCache: this.overlayCache };
    const index = this.deps.build ? this.deps.build(load.sources, options) : ContentIndex.build(load.sources, options);
    index.diagnostics.push(...diagnostics);
    return { scope, index, layers };
  }
}

function basename(path: string): string {
  return (path.split("/").pop() ?? path).replace(/\.5epatch$/i, "");
}
