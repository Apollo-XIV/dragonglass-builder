/**
 * The catalog's Obsidian adapter (spec §7.1): one `Catalog` for the plugin, whose input reads
 * what the plugin holds *live*, through getters. The catalog reads its input afresh on every
 * call, so nothing has to remember to rebuild it when the settings, a load or a character
 * changes, and its per-index memos (the sorted list `query` pages through, the shadow counts)
 * last as long as the index does: a reload makes a new index, and so a fresh memo.
 *
 * Its scopes: `"vault"`, and `{ character: folder }` for each open character, by its folder.
 * A character's index is its store's; the vault's is the last one `indexFor()` built.
 */

import { Catalog, type CatalogInput, type LocalPatchInfo, type LocationStatus, type SourceLoadStatus } from "../core/content/catalog";
import type { ContentIndex } from "../core/content";
import { sourceKey } from "../core/sources";
import type { SourceKey, SourcesConfig, SourcesFile } from "../core/types";
import type { SourceManager } from "./sources";

export interface CatalogHost {
  /** The vault's configuration as saved. */
  config(): SourcesConfig;
  sources: Pick<SourceManager, "catalogSourceStatus" | "catalogLocationStatus" | "locationStatusList">;
  localPatches(): ReadonlyMap<string, LocalPatchInfo>;
  /** Every open character by folder: its `sources.5e` and its index. */
  characters(): Iterable<[string, { sources?: Partial<SourcesFile>; index?: ContentIndex }]>;
  /** The vault's own index, once built. */
  vaultIndex(): ContentIndex | undefined;
  /** Location keys whose last update check failed, and why. */
  updateProblems?(): ReadonlyMap<string, string>;
}

/** Statuses as the source manager has them, plus a switched-off source's manifest from its location's last read. */
export function sourceStatusFor(sources: CatalogHost["sources"]): Map<SourceKey, SourceLoadStatus> {
  const out = sources.catalogSourceStatus();
  for (const location of sources.locationStatusList())
    for (const found of location.discovered ?? []) {
      const key = sourceKey(location.location, found.id);
      if (!out.has(key)) out.set(key, { state: "disabled", manifest: found.manifest });
    }
  return out;
}

export function makeCatalog(host: CatalogHost): Catalog {
  const input: CatalogInput = {
    get vault() {
      return host.config();
    },
    get characters() {
      const out: Record<string, Partial<SourcesFile>> = {};
      for (const [folder, c] of host.characters()) if (c.sources) out[folder] = c.sources;
      return out;
    },
    get sourceStatus() {
      return sourceStatusFor(host.sources);
    },
    get locationStatus() {
      const out = host.sources.catalogLocationStatus();
      for (const [key, problem] of host.updateProblems?.() ?? []) {
        const status: LocationStatus = out.get(key) ?? {};
        out.set(key, { ...status, errors: [...(status.errors ?? []), `can't check for updates: ${problem}`] });
      }
      return out;
    },
    get localPatches() {
      return host.localPatches();
    },
    index: (scope) => {
      if (scope === "vault") return host.vaultIndex();
      for (const [folder, c] of host.characters()) if (folder === scope.character) return c.index;
      return undefined;
    },
  };
  return new Catalog(input);
}
