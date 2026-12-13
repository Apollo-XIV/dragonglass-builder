/**
 * Folding a fresh read of a location into the saved source list (spec §4.2, §4.5).
 *
 * A source is its key, and the key is the location and the manifest id, so a source whose
 * folder moved is the same source with a new `found.dir`. Nothing the user decided is thrown
 * away by a read: a source that has gone is kept and marked `missing` (it loads as an error
 * naming it, and comes back as it was if it returns); a patch toggle is dropped only once
 * its file is no longer in the manifest. Sources the user never saw start disabled, so a
 * new upstream release can't change a character on its own.
 */

import type { LocationRef, SourceEntry } from "../types";
import type { DiscoveredSource } from "./discovery";
import { inLocation, sourceKey } from "./source-key";

/**
 * The entries for a location that has just been added: one source is enabled; several are
 * all listed and all off, for the user to choose from.
 */
export function firstEntries(location: Pick<LocationRef, "type" | "location">, discovered: readonly DiscoveredSource[]): SourceEntry[] {
  const enabled = discovered.length === 1;
  return discovered.map((d) => ({ source: sourceKey(location, d.id), enabled, found: foundOf(d) }));
}

/**
 * `sources` after re-reading `location`. Entries of other locations are left alone and in
 * place; this location's are updated in place; sources seen for the first time are appended,
 * disabled and `isNew`. When the list has no entry for the location at all, this is its first
 * read and `firstEntries` decides instead. An `isNew` mark is left for the UI to clear once
 * the user has seen it.
 */
export function reconcileSources(
  sources: readonly SourceEntry[],
  location: Pick<LocationRef, "type" | "location">,
  discovered: readonly DiscoveredSource[],
): SourceEntry[] {
  if (!sources.some((e) => inLocation(e.source, location))) return [...sources, ...firstEntries(location, discovered)];

  const byKey = new Map(discovered.map((d) => [sourceKey(location, d.id), d]));
  const kept = new Set<string>();
  const out = sources.map((entry) => {
    if (!inLocation(entry.source, location)) return entry;
    const found = byKey.get(entry.source);
    if (!found) return { ...entry, found: { dir: entry.found?.dir ?? "", ...entry.found, missing: true } };
    kept.add(entry.source);
    const { missing: _, ...was } = entry.found ?? { dir: found.dir };
    const next: SourceEntry = { ...entry, found: { ...was, ...foundOf(found) } };
    const patches = keepToggles(entry.patches, found);
    if (patches) next.patches = patches;
    else delete next.patches;
    return next;
  });
  for (const [key, d] of byKey)
    if (!kept.has(key)) out.push({ source: key, enabled: false, found: { ...foundOf(d), isNew: true } });
  return out;
}

function foundOf(d: DiscoveredSource): { dir: string; name: string } {
  return { dir: d.dir, name: d.manifest.name };
}

/** The toggles for patch files the manifest still lists. A new file has none, so it takes its manifest default. */
function keepToggles(patches: SourceEntry["patches"], found: DiscoveredSource): SourceEntry["patches"] {
  if (!patches) return undefined;
  const files = new Set(found.manifest.patches.map((p) => p.file));
  const kept = Object.fromEntries(Object.entries(patches).filter(([file]) => files.has(file)));
  return Object.keys(kept).length ? kept : undefined;
}
