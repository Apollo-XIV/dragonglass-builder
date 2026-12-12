/**
 * Making a table profile from a scope's configuration (spec §6).
 *
 * A vault profile is the vault's settings as they stand. A character profile is what the
 * character actually sees: its own layer over the vault's, flattened the way
 * `effectiveSources` layers them, so the receiver gets the DM's table whatever their own
 * vault holds. That is why a profile has no `disabled` or `patchToggles`: a vault source the
 * character switches off travels as an entry with `enabled: false`, a shipped-patch toggle
 * travels on its source's entry, and a vault local patch's toggle decides whether it travels
 * as on or off. Without the vault, a character profile is the character's own layer only, and
 * toggles naming vault things it doesn't list can't travel.
 *
 * `auth` is never written. Local patches travel embedded: by default only the enabled ones,
 * since a disabled file in the vault is often just something dropped there and never
 * reviewed. `embed: "all"` (or a list of paths) sends disabled ones too, marked off.
 */

import type { SourceFilter } from "../content/source-filter";
import type { Patch } from "../patch";
import { locationKey, normaliseVaultPath } from "../sources/source-key";
import { inLocalPatchOrder } from "../sources/local-patches";
import { togglesForSource } from "../sources/patch-toggles";
import { layeredFilter } from "../sources/scope";
import type { LocalPatchEntry, LocationRef, SourceEntry, SourceKey, SourcesConfig } from "../types";
import { PROFILE_FORMAT, PROFILE_SCHEMA_VERSION, type ProfileLocation, type ProfilePatch, type ProfileSource, type SourcesFile, type TableProfile } from "./types";

/** A scope's configuration: the vault's settings, or a character's `sources.5e` over them. */
export type ProfileScope =
  | { scope: "vault"; config: SourcesConfig }
  | { scope: "character"; file: Partial<SourcesFile>; vault?: SourcesConfig };

export type ProfileScopeState = ProfileScope & {
  /** The local patch files' contents, by vault path. A patch to embed that isn't here is left out (see `profilePatchPaths`). */
  patchFiles: Readonly<Record<string, Patch>>;
};

export interface BuildProfileOptions {
  name: string;
  description?: string;
  /** Which local patches travel: the enabled ones (the default), every one, or these paths (a disabled one listed here travels off). */
  embed?: "enabled" | "all" | readonly string[];
}

/** One scope's configuration with the character layered over the vault, every entry kept, on or off. */
export interface FlatScope {
  locations: LocationRef[];
  sources: SourceEntry[];
  localPatches: LocalPatchEntry[];
  sourcebookFilter?: SourceFilter;
}

const EMPTY: SourcesConfig = { locations: [], sources: [], localPatches: [], sourcebookFilter: {} };

/** The layering of `effectiveSources`, keeping what is off rather than dropping it. */
export function flattenScope(state: ProfileScope): FlatScope {
  if (state.scope === "vault") {
    const c = state.config;
    return { locations: [...c.locations], sources: [...c.sources], localPatches: [...c.localPatches], sourcebookFilter: c.sourcebookFilter };
  }
  const { file } = state;
  const vault = state.vault ?? EMPTY;

  const locations = new Map<string, LocationRef>();
  for (const loc of [...(file.locations ?? []), ...vault.locations]) {
    const key = locationKey(loc);
    if (!locations.has(key)) locations.set(key, loc);
  }

  const toggles = file.patchToggles;
  const disabled = new Set(file.disabled ?? []);
  // A switched-off vault source still travels, as an entry that is off, in its vault place.
  const mentions = [...(file.sources ?? []), ...vault.sources];
  const live = [...(file.sources ?? []), ...vault.sources.filter((e) => !disabled.has(e.source))];
  const sources: SourceEntry[] = [];
  const settled = new Set<SourceKey>();
  for (const entry of mentions) {
    if (settled.has(entry.source)) continue;
    settled.add(entry.source);
    const own = file.sources?.some((e) => e.source === entry.source) ?? false;
    // Most specific first, as `effectivePatches` reads them: the first layer to name a file decides it.
    const layers = [togglesForSource(entry.source, toggles), ...live.filter((m) => m.source === entry.source).map((m) => m.patches ?? {})];
    const patches: Record<string, boolean> = {};
    for (const layer of layers) for (const [f, on] of Object.entries(layer)) if (!(f in patches)) patches[f] = on;
    sources.push({
      source: entry.source,
      enabled: entry.enabled && (own || !disabled.has(entry.source)),
      ...(Object.keys(patches).length ? { patches } : {}),
      ...(entry.found ? { found: entry.found } : {}),
    });
  }

  const listed: LocalPatchEntry[] = [];
  const seen = new Set<string>();
  for (const [entries, fromVault] of [[vault.localPatches, true], [file.localPatches ?? [], false]] as const)
    for (const e of entries) {
      const path = normaliseVaultPath(e.path);
      if (seen.has(path)) continue;
      seen.add(path);
      const enabled = fromVault ? (toggles?.[path] ?? toggles?.[e.path] ?? e.enabled) : e.enabled;
      listed.push({ path, enabled });
    }
  const localPatches = inLocalPatchOrder(listed, file.localPatchOrder);

  const sourcebookFilter = layeredFilter(state.vault?.sourcebookFilter, file.sourcebookFilter);
  return { locations: [...locations.values()], sources, localPatches, ...(sourcebookFilter ? { sourcebookFilter } : {}) };
}

/** The local patches a profile of this scope would embed, in apply order: the files the caller must read for `patchFiles`. */
export function profilePatchPaths(state: ProfileScope, embed: BuildProfileOptions["embed"] = "enabled"): LocalPatchEntry[] {
  const all = flattenScope(state).localPatches;
  if (embed === "all") return all;
  if (embed === "enabled") return all.filter((e) => e.enabled);
  const wanted = new Set(embed.map(normaliseVaultPath));
  return all.filter((e) => wanted.has(e.path));
}

export function buildProfile(state: ProfileScopeState, options: BuildProfileOptions): TableProfile {
  const flat = flattenScope(state);
  const contents = new Map(Object.entries(state.patchFiles).map(([path, patch]) => [normaliseVaultPath(path), patch]));
  const patches: ProfilePatch[] = [];
  for (const entry of profilePatchPaths(state, options.embed)) {
    const embedded = contents.get(entry.path);
    if (!embedded) continue;
    patches.push({ embedded, ...(entry.enabled ? {} : { enabled: false }), file: fileStem(entry.path) });
  }
  return {
    format: PROFILE_FORMAT,
    schemaVersion: PROFILE_SCHEMA_VERSION,
    name: options.name,
    ...(options.description !== undefined ? { description: options.description } : {}),
    locations: flat.locations.map(stripAuth),
    sources: flat.sources.map(profileSource),
    patches,
    ...(flat.sourcebookFilter ? { sourcebookFilter: { ...flat.sourcebookFilter } } : {}),
  };
}

/** A profile as file text. */
export function serialiseProfile(profile: TableProfile): string {
  return `${JSON.stringify(profile, null, 2)}\n`;
}

function stripAuth({ auth: _, ...location }: LocationRef): ProfileLocation {
  return location;
}

function profileSource(entry: SourceEntry): ProfileSource {
  const { found, ...rest } = entry;
  const out: ProfileSource = { ...rest, ...(rest.patches ? { patches: { ...rest.patches } } : {}) };
  if (found) out.found = { dir: found.dir, ...(found.name !== undefined ? { name: found.name } : {}) };
  return out;
}

function fileStem(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.5epatch$/i, "");
}

/**
 * Whether two profiles set up the same configuration: the same locations, sources, patches and
 * allow-list, whatever they are called. It is how the content manager tells that the settings
 * have moved on from the profile they were imported from: build a profile of the scope as it
 * stands and compare it with the one imported. Each local patch is compared by its operations,
 * not its file name or title, which is all an import keeps of it.
 */
export function sameConfiguration(a: TableProfile, b: TableProfile): boolean {
  return canonical(configurationOf(a)) === canonical(configurationOf(b));
}

function configurationOf(p: TableProfile): unknown {
  return {
    locations: p.locations,
    sources: p.sources.map(({ found: _, ...entry }) => entry),
    patches: p.patches.map((x) => ({ ops: x.embedded.ops, enabled: x.enabled !== false })),
    sourcebookFilter: p.sourcebookFilter ?? {},
  };
}

/** JSON with every object's keys sorted, so two equal values always print the same. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)))
      : v,
  );
}
