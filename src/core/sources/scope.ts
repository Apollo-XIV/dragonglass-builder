/**
 * The sources configuration that applies to one scope: the vault alone, or a character over
 * the vault (spec §1, §4.3, §5). This is the one place the layering rules live; the content
 * index and table profiles take its output and don't re-derive any of it.
 *
 * The rules, most specific first:
 *
 * - **Locations**: the character's, then the vault's. Two of the same place (the same
 *   `locationKey`, so pin aside) are one, and the first settles its pin and auth.
 * - **Sources**: the character's own entries, then the vault's minus `disabled`. The first
 *   mention of a key settles whether it is on and where it sits in load order, so a character
 *   can promote a vault source by listing it, or switch it off by listing it disabled.
 * - **Shipped patches**: per source, the layers for `effectivePatches`: the character's
 *   `patchToggles` for that source, then the `patches` of every entry that mentions it.
 * - **Local patches**: the vault's, each with the character's `patchToggles[path]` over its
 *   own toggle, then the character's own. A path is listed once, where it first appears. A
 *   character's `localPatchOrder` then reorders the lot (`inLocalPatchOrder`).
 * - **Sourcebook filter**: see `CHARACTER_FILTER_REPLACES`.
 */

import type { SourceFilter } from "../content/source-filter";
import type { LocalPatchEntry, LocationRef, SourceEntry, SourceKey, SourcesConfig, SourcesFile } from "../types";
import { normaliseVaultPath, locationKey, parseSourceKey } from "./source-key";
import { togglesForSource } from "./patch-toggles";
import { inLocalPatchOrder } from "./local-patches";

/**
 * Open question Q3, in one place: a character's `sourcebookFilter`, when present, replaces
 * the vault's wholesale. `false` merges them per entry instead, the character's entries
 * winning.
 */
export const CHARACTER_FILTER_REPLACES = true;

/**
 * The sourcebook filter a character's scope uses: the vault's when the character has none,
 * otherwise per `CHARACTER_FILTER_REPLACES`. Everything that layers the two (the scope here, a
 * table profile's flattening) goes through this, so Q3 is decided in one place.
 */
export function layeredFilter(vault: SourceFilter | undefined, own: SourceFilter | undefined, replaces = CHARACTER_FILTER_REPLACES): SourceFilter | undefined {
  if (!own) return vault;
  return replaces ? own : { ...vault, ...own };
}

export type ScopeLayer = "vault" | "character";

export interface EffectiveSource {
  key: SourceKey;
  /** The location it is read from; undefined when no location in scope matches its key, which the loader reports. */
  location?: LocationRef;
  /** Which list settled it. */
  from: ScopeLayer;
  /** Where discovery last found it, from the entry that settled it. */
  found?: SourceEntry["found"];
  /**
   * Shipped-patch override layers, most specific first, for `effectivePatches`: the
   * character's `patchToggles` for this source (always present, maybe empty, so it can be
   * handed to `setPatchEnabled` as the layer being edited), then each mentioning entry's
   * `patches`. With no character, the first layer is simply empty.
   */
  patchLayers: Record<string, boolean>[];
}

export interface EffectiveLocalPatch {
  path: string;
  from: ScopeLayer;
}

export interface EffectiveSources {
  /** Every location in scope, character's first, one per place. */
  locations: LocationRef[];
  /** The enabled sources, in load order: the first wins. */
  sources: EffectiveSource[];
  /** The enabled local patches, in apply order: the last lands on top. */
  localPatches: EffectiveLocalPatch[];
  sourcebookFilter: SourceFilter;
  /** Which layer the filter came from: "character" when the character has one and it replaced the vault's. */
  sourcebookFilterFrom: ScopeLayer;
}

/** The configuration in force for the vault, or for a character when `character` is given. */
export function effectiveSources(vault: SourcesConfig, character?: Partial<SourcesFile>): EffectiveSources {
  const locations = new Map<string, LocationRef>();
  for (const loc of [...(character?.locations ?? []), ...vault.locations]) {
    const key = locationKey(loc);
    if (!locations.has(key)) locations.set(key, loc);
  }

  const toggles = character?.patchToggles;
  const disabled = new Set(character?.disabled ?? []);
  const mentions: { entry: SourceEntry; from: ScopeLayer }[] = [
    ...(character?.sources ?? []).map((entry) => ({ entry, from: "character" as const })),
    ...vault.sources.filter((e) => !disabled.has(e.source)).map((entry) => ({ entry, from: "vault" as const })),
  ];
  const sources: EffectiveSource[] = [];
  const settled = new Set<SourceKey>();
  for (const { entry, from } of mentions) {
    if (settled.has(entry.source)) continue;
    settled.add(entry.source);
    if (!entry.enabled) continue;
    const parsed = parseSourceKey(entry.source);
    const location = parsed && locations.get(locationKey(parsed));
    const layers = [togglesForSource(entry.source, toggles), ...mentions.filter((m) => m.entry.source === entry.source).map((m) => m.entry.patches ?? {})];
    sources.push({
      key: entry.source,
      ...(location ? { location } : {}),
      from,
      ...(entry.found ? { found: entry.found } : {}),
      patchLayers: layers,
    });
  }

  const listed: (EffectiveLocalPatch & { on: boolean })[] = [];
  const seen = new Set<string>();
  const local = (entries: readonly LocalPatchEntry[] | undefined, from: ScopeLayer) => {
    for (const e of entries ?? []) {
      const path = normaliseVaultPath(e.path);
      if (seen.has(path)) continue;
      seen.add(path);
      const on = from === "vault" ? (toggles?.[path] ?? toggles?.[e.path] ?? e.enabled) : e.enabled;
      listed.push({ path, from, on });
    }
  };
  local(vault.localPatches, "vault");
  local(character?.localPatches, "character");
  const localPatches = inLocalPatchOrder(listed, character?.localPatchOrder)
    .filter((p) => p.on)
    .map(({ path, from }) => ({ path, from }));

  const own = character?.sourcebookFilter;
  const sourcebookFilter = layeredFilter(vault.sourcebookFilter, own) ?? {};

  return {
    locations: [...locations.values()],
    sources,
    localPatches,
    sourcebookFilter: { ...sourcebookFilter },
    sourcebookFilterFrom: own ? "character" : "vault",
  };
}
