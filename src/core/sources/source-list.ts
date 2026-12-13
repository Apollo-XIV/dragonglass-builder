/**
 * Edits to a source list that the Sources screen makes: switching a source, putting the list
 * in an order, writing a character's differences from the vault, adding the sources picked
 * from a fresh location, and pointing a location somewhere new. Pure; the screen and the
 * plugin save what comes back.
 *
 * Load order is list order, and the first source wins, so the screen shows the list as it is:
 * the top row is loaded first and wins.
 */

import type { LocationRef, SourceEntry, SourceKey, SourcesConfig, SourcesFile } from "../types";
import type { DiscoveredSource } from "./discovery";
import { inLocation, locationKey, parseSourceKey, sourceKey } from "./source-key";

/** `entries` with one source switched; seeing and choosing is what makes a new source no longer new. */
export function setSourceEnabled(entries: readonly SourceEntry[], key: SourceKey, enabled: boolean): SourceEntry[] {
  return entries.map((e) => (e.source === key ? { ...seen(e), enabled } : e));
}

/** An entry with its `isNew` mark taken off. */
function seen(entry: SourceEntry): SourceEntry {
  if (!entry.found?.isNew) return entry;
  const { isNew: _, ...found } = entry.found;
  return { ...entry, found };
}

/** `entries` in the order of `keys`; an entry `keys` doesn't name keeps its place after the ones it does. */
export function inSourceOrder(entries: readonly SourceEntry[], keys: readonly SourceKey[]): SourceEntry[] {
  const at = new Map(keys.map((k, i) => [k, i]));
  const named = entries.filter((e) => at.has(e.source)).sort((a, b) => at.get(a.source)! - at.get(b.source)!);
  return [...named, ...entries.filter((e) => !at.has(e.source))];
}

/** One row of a character's Sources screen: a source and whether it is on, top first. */
export interface SourceSwitch {
  key: SourceKey;
  enabled: boolean;
}

/**
 * A character's `sources.5e` after its Sources screen shows `rows`, written as its differences
 * from the vault and nothing more, so a later change to the vault still reaches it.
 *
 * In the vault's order (the character's own sources first, as `effectiveSources` reads them),
 * the character lists its own sources and `disabled` the vault's it switched off. Anything
 * else — a new order, or a source the vault has off switched on — can only be said by listing
 * every source in `sources`, in order, which settles each one before the vault's list is read.
 * A source's shipped-patch toggles stay in the vault's entry, a later layer, either way.
 */
export function characterSourceList(file: SourcesFile, vault: Pick<SourcesConfig, "sources" | "locations">, rows: readonly SourceSwitch[]): SourcesFile {
  const own = ownEntries(file, vault);
  const vaultOn = new Map(vault.sources.map((e) => [e.source, e.enabled]));
  const natural = [...own.map((e) => e.source), ...vault.sources.map((e) => e.source).filter((k) => !own.some((e) => e.source === k))];
  const order = rows.map((r) => r.key);
  const inOrder = natural.filter((k) => order.includes(k)).every((k, i) => order[i] === k);
  const on = new Map(rows.map((r) => [r.key, r.enabled]));
  const switchesOn = rows.some((r) => r.enabled && vaultOn.get(r.key) === false && !own.some((e) => e.source === r.key));
  const existing = new Map((file.sources ?? []).map((e) => [e.source, e]));
  const { sources: _s, disabled: _d, ...rest } = file;

  if (inOrder && !switchesOn) {
    const sources = own.map((e) => ({ ...seen(e), enabled: on.get(e.source) ?? e.enabled }));
    const disabled = vault.sources.filter((e) => e.enabled && on.get(e.source) === false && !own.some((o) => o.source === e.source)).map((e) => e.source);
    return { ...rest, ...(sources.length ? { sources } : {}), ...(disabled.length ? { disabled } : {}) };
  }
  const fromVault = new Map(vault.sources.map((e) => [e.source, e]));
  const sources = rows.map((r): SourceEntry => {
    const mine = existing.get(r.key);
    if (mine) return { ...seen(mine), enabled: r.enabled };
    const theirs = fromVault.get(r.key);
    return { source: r.key, enabled: r.enabled, ...(theirs?.found ? { found: theirs.found } : {}) };
  });
  return { ...rest, sources };
}

/**
 * The entries a character's list holds for itself: those in a location the vault doesn't have.
 * They are what a character's list always keeps, whatever it says about the vault's.
 */
function ownEntries(file: Partial<SourcesFile>, vault: Pick<SourcesConfig, "locations">): SourceEntry[] {
  const vaultLocations = new Set(vault.locations.map(locationKey));
  return (file.sources ?? []).filter((e) => {
    const parsed = parseSourceKey(e.source);
    return !parsed || !vaultLocations.has(locationKey(parsed));
  });
}

/**
 * Adds a location with the sources the person picked from what discovery found: the picked
 * ones on, the rest listed off, none of them new (they have been seen). New entries go to the
 * top of the list, so what was just added wins over what was already there. A location already listed
 * keeps its place, takes the new pin and auth, and keeps its entries as they were.
 */
export function addPickedSources<T extends { locations?: LocationRef[]; sources?: SourceEntry[] }>(
  config: T,
  location: LocationRef,
  discovered: readonly DiscoveredSource[],
  picked: ReadonlySet<string>,
): T {
  const key = locationKey(location);
  const locations = config.locations ?? [];
  const exists = locations.some((l) => locationKey(l) === key);
  const sources = config.sources ?? [];
  const have = new Set(sources.map((e) => e.source));
  const added = discovered
    .map((d): SourceEntry => ({ source: sourceKey(location, d.id), enabled: picked.has(d.id), found: { dir: d.dir, name: d.manifest.name } }))
    .filter((e) => !have.has(e.source));
  return {
    ...config,
    locations: exists ? locations.map((l) => (locationKey(l) === key ? { ...l, ...location } : l)) : [...locations, location],
    sources: [...added, ...sources],
  };
}

/** A source key moved from one location to another, the manifest id kept; unchanged when it isn't in `from`. */
function movedKey(key: SourceKey, from: Pick<LocationRef, "type" | "location">, to: Pick<LocationRef, "type" | "location">): SourceKey {
  const parsed = parseSourceKey(key);
  return parsed && inLocation(key, from) ? sourceKey(to, parsed.id) : key;
}

/**
 * A configuration with a location pointed somewhere new (a folder that moved, a zip chosen
 * again): the location keeps its place, and every key in it — its sources, a character's
 * `disabled`, a shipped patch's toggle — follows, so nothing switched or ordered is lost.
 */
export function repointLocation<T extends Partial<Pick<SourcesFile, "locations" | "sources" | "disabled" | "patchToggles">>>(
  config: T,
  from: Pick<LocationRef, "type" | "location">,
  to: Pick<LocationRef, "type" | "location">,
): T {
  const key = locationKey(from);
  const move = (k: SourceKey) => movedKey(k, from, to);
  const next = { ...config };
  if (config.locations) next.locations = config.locations.map((l) => (locationKey(l) === key ? { ...l, type: to.type, location: to.location } : l));
  if (config.sources) next.sources = config.sources.map((e) => ({ ...e, source: move(e.source) }));
  if (config.disabled) next.disabled = config.disabled.map(move);
  if (config.patchToggles)
    next.patchToggles = Object.fromEntries(
      Object.entries(config.patchToggles).map(([k, v]) => {
        const slash = k.indexOf("/", k.lastIndexOf("#"));
        return slash < 0 ? [k, v] : [`${move(k.slice(0, slash))}${k.slice(slash)}`, v];
      }),
    );
  return next;
}
