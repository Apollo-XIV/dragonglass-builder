/**
 * Changes to a sources configuration (the vault's `SourcesConfig`, or a character's
 * `SourcesFile`) that the plugin makes on the user's behalf: folding a fresh read of a
 * location into the source list, and listing local patch files. Each returns what changed so
 * the caller can save and say so; none of them touch the disk.
 */

import {
  firstEntries,
  inLocation,
  locationKey,
  mergeLocalPatches,
  normaliseVaultPath,
  parseSourceKey,
  reconcileSources,
  renameLocalPatch,
  renamePatchToggle,
  type DiscoveredSource,
} from "../core/sources";
import type { LocalPatchEntry, LocationRef, SourceEntry, SourcesFile } from "../core/types";

export interface ReconcileOutcome {
  sources: SourceEntry[];
  changed: boolean;
  /** Names of the sources this read found for the first time (added off). */
  added: string[];
  /** Names of the sources this read no longer found. */
  missing: string[];
}

/**
 * `sources` after a read of `location`, when `locations` holds it at the pin the read was
 * made at; unchanged otherwise. A character can pin a vault location differently, and a read
 * at one pin says nothing about what the other holds: reconciling the vault's list from the
 * character's pin would mark sources missing that are still there at its own. A location that
 * has no entries yet takes `firstEntries` (one source on, several all off).
 */
export function reconcileRead(
  locations: readonly LocationRef[],
  sources: readonly SourceEntry[],
  location: Pick<LocationRef, "type" | "location" | "pin">,
  discovered: readonly DiscoveredSource[],
): ReconcileOutcome {
  const key = locationKey(location);
  const declared = locations.find((l) => locationKey(l) === key);
  if (!declared || (declared.pin ?? "") !== (location.pin ?? "")) return { sources: [...sources], changed: false, added: [], missing: [] };
  const next = reconcileSources(sources, location, discovered);
  const before = new Map(sources.map((e) => [e.source, e]));
  const hadAny = sources.some((e) => inLocation(e.source, location));
  const added = hadAny ? next.filter((e) => !before.has(e.source)).map((e) => e.found?.name ?? e.source) : [];
  const missing = next.filter((e) => e.found?.missing && !before.get(e.source)?.found?.missing).map((e) => e.found?.name ?? e.source);
  return { sources: next, changed: JSON.stringify(next) !== JSON.stringify(sources), added, missing };
}

/**
 * Adds a location the user typed, with the sources discovery found in it: one is enabled,
 * several are all listed off (spec §4.2). A location already listed keeps its place and its
 * pin is replaced by the new one's.
 */
export function addLocation<T extends { locations?: LocationRef[]; sources?: SourceEntry[] }>(
  config: T,
  location: LocationRef,
  discovered: readonly DiscoveredSource[],
): T {
  const key = locationKey(location);
  const locations = config.locations ?? [];
  const exists = locations.some((l) => locationKey(l) === key);
  const nextLocations = exists ? locations.map((l) => (locationKey(l) === key ? { ...l, ...location } : l)) : [...locations, location];
  const sources = config.sources ?? [];
  const nextSources = sources.some((e) => inLocation(e.source, location))
    ? reconcileSources(sources, location, discovered)
    : [...sources, ...firstEntries(location, discovered)];
  return { ...config, locations: nextLocations, sources: nextSources };
}

/** Removes a location and every source entry in it. */
export function removeLocation<T extends { locations?: LocationRef[]; sources?: SourceEntry[]; disabled?: string[] }>(
  config: T,
  location: Pick<LocationRef, "type" | "location">,
): T {
  const key = locationKey(location);
  return {
    ...config,
    locations: (config.locations ?? []).filter((l) => locationKey(l) !== key),
    sources: (config.sources ?? []).filter((e) => !inLocation(e.source, location)),
  };
}

export interface LocalPatchScan {
  localPatches: LocalPatchEntry[];
  added: string[];
}

/**
 * `localPatches` with every `.5epatch` the vault holds merged in; new ones disabled. A file
 * inside a vault folder source's own root is that source's shipped patch, not a local one, so
 * it is never listed, and an entry already listed for one is dropped. Where local patches may
 * be is still `LOCAL_PATCH_POLICY`'s to say; this only takes the sources' own files out.
 */
export function scanLocalPatches(current: readonly LocalPatchEntry[], vaultPaths: readonly string[], roots: readonly string[] = []): LocalPatchScan {
  const shipped = (path: string) => {
    const clean = normaliseVaultPath(path);
    return roots.some((root) => clean.startsWith(`${root}/`));
  };
  const merge = mergeLocalPatches(
    current.filter((e) => !shipped(e.path)),
    vaultPaths.filter((p) => !shipped(p)),
  );
  return { localPatches: merge.entries, added: merge.added };
}

/**
 * The vault folders that hold a source: each vault location's sources, at the folder discovery
 * found them in, from every configuration given (the vault's, each character's). A source at
 * the vault's own root is left out, since its root would claim every patch in the vault.
 */
export function vaultSourceRoots(configs: readonly { sources?: readonly SourceEntry[] }[]): string[] {
  const roots = new Set<string>();
  for (const config of configs)
    for (const entry of config.sources ?? []) {
      const parsed = parseSourceKey(entry.source);
      if (parsed?.type !== "vault" || !entry.found) continue;
      const root = normaliseVaultPath(`${parsed.location === "/" ? "" : parsed.location}/${entry.found.dir}`);
      if (root !== "/") roots.add(root);
    }
  return [...roots];
}

/** A character's `sources.5e` after a local patch file moved, or undefined when it says nothing about it. */
export function renameInSourcesFile(file: SourcesFile, from: string, to: string): SourcesFile | undefined {
  const localPatches = file.localPatches ? renameLocalPatch(file.localPatches, from, to) : undefined;
  const patchToggles = renamePatchToggle(file.patchToggles, from, to);
  const next: SourcesFile = { ...file, ...(localPatches ? { localPatches } : {}), ...(patchToggles ? { patchToggles } : {}) };
  return JSON.stringify(next) === JSON.stringify(file) ? undefined : next;
}
