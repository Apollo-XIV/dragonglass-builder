/**
 * What importing a table profile would do (spec §6): a plan, not an action. It is pure, so the
 * import UI can show it before anything is written, and `applyProfilePlan` carries it out.
 *
 * - **Locations** are added unless the scope already has the same place (`locationKey`, so a
 *   pin aside). The profile's pin wins where it differs, since a table's point is that everyone
 *   reads the same version; each change is listed in `pinsChanged`. Auth is never in a profile,
 *   so a location already here keeps its own.
 * - **Sources**: the profile's entries come first, in its order, and settle whether each is on
 *   and its shipped-patch toggles. Sources the profile doesn't mention are kept after them
 *   (switched off with `exclusive`), so importing a table doesn't throw away another campaign's.
 * - **Patches**: each embedded patch becomes a `.5epatch` at
 *   `<folder>/<profile name>/<file>.5epatch` (both slugged; `file` is the name it had where the
 *   profile was made, else the patch's name), with `-2`, `-3`... where the path is taken. A
 *   patch identical to one already in the vault (by content hash) is not written again: the
 *   existing file is used, which is what makes re-importing the same profile change nothing.
 *   Written or found, each is listed **enabled** in `localPatches` (unless the profile carries
 *   it off), at the end, in the profile's order. That is the opposite of a file dropped into
 *   the vault, which starts off (`LOCAL_PATCH_POLICY`): importing a profile is the user saying
 *   yes to its house rules. Either way it is listed read-only, since it was made elsewhere.
 * - **Sourcebook filter**: the profile's replaces the scope's, when it has one.
 *
 * At character scope the same happens in `sources.5e`, over the vault: a location the vault
 * already has at the same pin isn't repeated, and one it has at another pin is added to the
 * character with the vault's auth (the character's copy settles pin and auth). A patch path
 * the vault already lists is switched by `patchToggles`, since a path lives where it first
 * appears; the vault's local patches always apply before a character's.
 */

import type { SourceFilter } from "../content/source-filter";
import { hashValue, type Patch } from "../patch";
import { LOCAL_PATCH_EXTENSION } from "../sources/local-patches";
import { locationKey, normaliseVaultPath } from "../sources/source-key";
import type { LocalPatchEntry, LocationRef, SourceEntry, SourcesConfig } from "../types";
import { type ProfileSource, type SourcesFile, type TableProfile } from "./types";

/** The `schemaVersion` a new `sources.5e` gets; the plugin's character files are at 1. */
export const SOURCES_FILE_SCHEMA_VERSION = 1;
export const DEFAULT_PROFILES_FOLDER = "Table profiles";

export interface ProfileCurrent {
  /** The vault's settings now. */
  vault: SourcesConfig;
  /** Character scope only: the character's folder and its `sources.5e`, if it has one. */
  character?: { folder: string; file?: SourcesFile };
  /**
   * Every `.5epatch` in the vault, by path, with its contents where they could be read. Used to
   * keep new files off taken paths and to recognise a patch that is already here.
   */
  patchFiles: Readonly<Record<string, Patch | undefined>>;
}

export interface PlanProfileOptions {
  /** Where profiles' patches are written; default `DEFAULT_PROFILES_FOLDER`. */
  folder?: string;
  /** Switch off the sources the profile doesn't mention, rather than keeping them as they are. */
  exclusive?: boolean;
}

export interface PlannedPatch {
  path: string;
  enabled: boolean;
  /** The file text to write, or absent when an identical patch is already at `path`. */
  write?: string;
  /** Index in the profile's `patches`. */
  index: number;
}

interface PlanCommon {
  profile: string;
  /** Locations new to the scope. */
  locationsAdded: LocationRef[];
  /** Locations the scope had, re-pinned to the profile's pin. */
  pinsChanged: { location: LocationRef; from?: string; to: string }[];
  /** Every embedded patch, where it lands. */
  patches: PlannedPatch[];
  /** The files to write: `patches` with a `write`. */
  writes: { path: string; text: string }[];
}

export type ProfilePlan =
  | (PlanCommon & { scope: "vault"; config: SourcesConfig })
  | (PlanCommon & { scope: "character"; folder: string; file: SourcesFile });

export function planProfile(profile: TableProfile, scope: "vault", current: ProfileCurrent, options?: PlanProfileOptions): ProfilePlan & { scope: "vault" };
export function planProfile(profile: TableProfile, scope: "character", current: ProfileCurrent, options?: PlanProfileOptions): ProfilePlan & { scope: "character" };
export function planProfile(profile: TableProfile, scope: "vault" | "character", current: ProfileCurrent, options?: PlanProfileOptions): ProfilePlan;
export function planProfile(profile: TableProfile, scope: "vault" | "character", current: ProfileCurrent, options: PlanProfileOptions = {}): ProfilePlan {
  const patches = placePatches(profile, current.patchFiles, options.folder ?? DEFAULT_PROFILES_FOLDER);
  const common = {
    profile: profile.name,
    patches,
    writes: patches.filter((p) => p.write !== undefined).map((p) => ({ path: p.path, text: p.write! })),
  };
  const mentioned = new Set(profile.sources.map((s) => s.source));

  if (scope === "vault") {
    const cur = current.vault;
    const { locations, added, pins } = mergeLocations(cur.locations, profile.locations);
    const sources = mergeSources(cur.sources, profile.sources, options.exclusive);
    const placed = new Set(patches.map((p) => p.path));
    const localPatches = [
      ...cur.localPatches.filter((e) => !placed.has(normaliseVaultPath(e.path))),
      ...patches.map((p) => ({ path: p.path, enabled: p.enabled, readOnly: true })),
    ];
    const config: SourcesConfig = { locations, sources, localPatches, sourcebookFilter: { ...(profile.sourcebookFilter ?? cur.sourcebookFilter) } };
    return { scope, ...common, locationsAdded: added, pinsChanged: pins, config };
  }

  if (!current.character) throw new Error("planProfile: character scope needs current.character");
  const vault = current.vault;
  const was: Partial<SourcesFile> = current.character.file ?? {};

  // Locations: the character's own are updated in place; the vault's are only repeated to re-pin.
  const own = (was.locations ?? []).map((l) => ({ ...l }));
  const added: LocationRef[] = [];
  const pins: PlanCommon["pinsChanged"] = [];
  for (const loc of profile.locations) {
    const key = locationKey(loc);
    const mine = own.find((l) => locationKey(l) === key);
    if (mine) {
      if (loc.pin !== undefined && loc.pin !== mine.pin) {
        pins.push({ location: { ...mine }, from: mine.pin, to: loc.pin });
        mine.pin = loc.pin;
      }
      continue;
    }
    const theirs = vault.locations.find((l) => locationKey(l) === key);
    if (theirs && (loc.pin === undefined || loc.pin === theirs.pin)) continue;
    const next: LocationRef = { ...loc, ...(theirs?.auth ? { auth: theirs.auth } : {}) };
    own.push(next);
    if (theirs) pins.push({ location: { ...theirs }, from: theirs.pin, to: loc.pin! });
    else added.push(next);
  }

  // Sources: an entry the profile writes speaks for itself, so a `disabled` or a toggle the
  // character had for it no longer stands in its way.
  const sources = mergeSources(was.sources ?? [], profile.sources, options.exclusive);
  const enabledHere = new Set(profile.sources.filter((s) => s.enabled).map((s) => s.source));
  const disabled = new Set((was.disabled ?? []).filter((k) => !enabledHere.has(k)));
  if (options.exclusive) for (const e of vault.sources) if (!mentioned.has(e.source)) disabled.add(e.source);
  const patchToggles: Record<string, boolean> = Object.fromEntries(
    Object.entries(was.patchToggles ?? {}).filter(([key]) => ![...mentioned].some((s) => key.startsWith(`${s}/`))),
  );

  const vaultPaths = new Set(vault.localPatches.map((e) => normaliseVaultPath(e.path)));
  const placed = new Set(patches.map((p) => p.path));
  const localPatches: LocalPatchEntry[] = (was.localPatches ?? []).filter((e) => !placed.has(normaliseVaultPath(e.path)));
  for (const p of patches) {
    if (vaultPaths.has(p.path)) patchToggles[p.path] = p.enabled;
    else localPatches.push({ path: p.path, enabled: p.enabled, readOnly: true });
  }

  const filter: SourceFilter | undefined = profile.sourcebookFilter ?? was.sourcebookFilter;
  const file: SourcesFile = {
    ...was,
    kind: "sources",
    schemaVersion: was.schemaVersion ?? SOURCES_FILE_SCHEMA_VERSION,
    locations: own,
    sources,
    disabled: [...disabled],
    patchToggles,
    localPatches,
    ...(filter ? { sourcebookFilter: { ...filter } } : {}),
  };
  return { scope, ...common, locationsAdded: added, pinsChanged: pins, folder: current.character.folder, file };
}

function mergeLocations(current: readonly LocationRef[], incoming: TableProfile["locations"]) {
  const locations = current.map((l) => ({ ...l }));
  const added: LocationRef[] = [];
  const pins: PlanCommon["pinsChanged"] = [];
  for (const loc of incoming) {
    const key = locationKey(loc);
    const have = locations.find((l) => locationKey(l) === key);
    if (!have) {
      const next = { ...loc };
      locations.push(next);
      added.push(next);
    } else if (loc.pin !== undefined && loc.pin !== have.pin) {
      pins.push({ location: { ...have }, from: have.pin, to: loc.pin });
      have.pin = loc.pin;
    }
  }
  return { locations, added, pins };
}

/** The profile's entries first, in order; the others after, kept or switched off. Discovery's `found` here is kept over the profile's. */
function mergeSources(current: readonly SourceEntry[], incoming: readonly ProfileSource[], exclusive = false): SourceEntry[] {
  const byKey = new Map(current.map((e) => [e.source, e]));
  const mentioned = new Set<string>();
  const out: SourceEntry[] = [];
  for (const s of incoming) {
    if (mentioned.has(s.source)) continue;
    mentioned.add(s.source);
    const found = byKey.get(s.source)?.found ?? s.found;
    out.push({
      source: s.source,
      enabled: s.enabled,
      ...(s.patches ? { patches: { ...s.patches } } : {}),
      ...(found ? { found: { ...found } } : {}),
    });
  }
  for (const e of current) if (!mentioned.has(e.source)) out.push(exclusive ? { ...e, enabled: false } : e);
  return out;
}

function placePatches(profile: TableProfile, existing: ProfileCurrent["patchFiles"], folder: string): PlannedPatch[] {
  const taken = new Set(Object.keys(existing).map(normaliseVaultPath));
  const byHash = new Map<string, string[]>();
  for (const [path, patch] of Object.entries(existing).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (!patch) continue;
    const h = hashValue(patch);
    byHash.set(h, [...(byHash.get(h) ?? []), normaliseVaultPath(path)]);
  }

  const dir = normaliseVaultPath(`${folder}/${slug(profile.name, "table")}`);
  const out: PlannedPatch[] = [];
  const placed = new Set<string>();
  profile.patches.forEach((entry, index) => {
    const enabled = entry.enabled !== false;
    const base = `${dir}/${slug(entry.file ?? entry.embedded.name ?? "", `patch-${index + 1}`)}`;
    const preferred = `${base}.${LOCAL_PATCH_EXTENSION}`;
    const h = hashValue(entry.embedded);
    const same = byHash.get(h);
    if (same) {
      const path = same.includes(preferred) ? preferred : same[0];
      if (!placed.has(path)) out.push({ path, enabled, index });
      placed.add(path);
      return;
    }
    let path = preferred;
    for (let n = 2; taken.has(path); n++) path = `${base}-${n}.${LOCAL_PATCH_EXTENSION}`;
    taken.add(path);
    placed.add(path);
    // A second identical patch in the same profile lands on this one.
    byHash.set(h, [path]);
    out.push({ path, enabled, index, write: `${JSON.stringify(entry.embedded, null, 2)}\n` });
  });
  return out;
}

/** Lowercase letters and digits, runs of anything else one `-`. */
export function slug(text: string, fallback: string): string {
  const s = text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/, "");
  return s || fallback;
}
