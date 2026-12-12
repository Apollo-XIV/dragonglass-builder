/**
 * Local patches: `.5epatch` files in the vault (spec §4.4). The plugin lists every one the
 * vault's file index knows and merges the list into `localPatches` here.
 *
 * A file the list doesn't know yet is appended **disabled**, and named in `added` so the
 * plugin can say so: dropping someone's file into the vault never silently changes a
 * character. A file that has vanished is **kept**, toggle and place intact, and named in
 * `missing`. On a phone, Sync can deliver the settings before the file; dropping the entry
 * would bring the file back disabled and quietly switch off a house rule. The loader reports
 * an enabled missing patch as an error, and removing an entry for good is the user's call
 * (or `renameLocalPatch`'s, when Obsidian reports a move).
 */

import type { LocalPatchEntry } from "../types";
import { normaliseVaultPath } from "./source-key";

export const LOCAL_PATCH_EXTENSION = "5epatch";

/**
 * Open question Q2, in one place: where local patches are found and how they start. The
 * default is anywhere in the vault, starting disabled and read-only: a file that turns up in
 * the vault came from somewhere else, so it is not this vault's to edit until the person says
 * so. A configured folder would be `{ folder: "Patches", startEnabled: false, startReadOnly: true }`.
 */
export interface LocalPatchPolicy {
  /** Only files under this vault folder count; absent means anywhere. */
  folder?: string;
  startEnabled: boolean;
  startReadOnly: boolean;
}

export const LOCAL_PATCH_POLICY: LocalPatchPolicy = { startEnabled: false, startReadOnly: true };

/** Whether a vault path is a local patch the plugin should list. */
export function isLocalPatchPath(path: string, policy: LocalPatchPolicy = LOCAL_PATCH_POLICY): boolean {
  const clean = normaliseVaultPath(path);
  if (!clean.toLowerCase().endsWith(`.${LOCAL_PATCH_EXTENSION}`)) return false;
  if (policy.folder === undefined) return true;
  const folder = normaliseVaultPath(policy.folder);
  return folder === "/" || clean.startsWith(`${folder}/`);
}

export interface LocalPatchMerge {
  entries: LocalPatchEntry[];
  /** Paths appended by this merge, for a notice. */
  added: string[];
  /** Listed entries whose file was not found. */
  missing: string[];
}

/** `current` with the files found in the vault merged in. Order is kept; new files go at the end, in the order found. */
export function mergeLocalPatches(
  current: readonly LocalPatchEntry[],
  found: readonly string[],
  policy: LocalPatchPolicy = LOCAL_PATCH_POLICY,
): LocalPatchMerge {
  const present = new Set(found.filter((p) => isLocalPatchPath(p, policy)).map(normaliseVaultPath));
  const known = new Set(current.map((e) => normaliseVaultPath(e.path)));
  const added = [...present].filter((p) => !known.has(p));
  return {
    entries: [...current, ...added.map((path) => ({ path, enabled: policy.startEnabled, ...(policy.startReadOnly ? { readOnly: true } : {}) }))],
    added,
    missing: current.map((e) => e.path).filter((p) => !present.has(normaliseVaultPath(p))),
  };
}

/** Follows a file Obsidian moved or renamed, keeping its toggle and place. */
export function renameLocalPatch(entries: readonly LocalPatchEntry[], from: string, to: string): LocalPatchEntry[] {
  const old = normaliseVaultPath(from);
  return entries.map((e) => (normaliseVaultPath(e.path) === old ? { ...e, path: normaliseVaultPath(to) } : e));
}

/** A character's `patchToggles` after the same move: a local patch's toggle is keyed by its path. */
export function renamePatchToggle(
  patchToggles: Readonly<Record<string, boolean>> | undefined,
  from: string,
  to: string,
): Record<string, boolean> | undefined {
  if (!patchToggles) return patchToggles;
  const old = normaliseVaultPath(from);
  return Object.fromEntries(Object.entries(patchToggles).map(([key, on]) => [key === old || key === from ? normaliseVaultPath(to) : key, on]));
}

/**
 * Local patches in a character's apply order (`SourcesFile.localPatchOrder`): the paths it
 * names, in its order, then every other in its own place, after them. A patch made after the
 * character set its order so lands on top, where a new patch goes for the vault too.
 */
export function inLocalPatchOrder<T>(
  entries: readonly T[],
  order: readonly string[] | undefined,
  pathOf: (entry: T) => string = (e) => (e as { path: string }).path,
): T[] {
  if (!order?.length) return [...entries];
  const rank = new Map(order.map((p, i) => [normaliseVaultPath(p), i]));
  const at = (e: T) => rank.get(normaliseVaultPath(pathOf(e)));
  const named = entries.filter((e) => at(e) !== undefined).sort((a, b) => at(a)! - at(b)!);
  return [...named, ...entries.filter((e) => at(e) === undefined)];
}

/**
 * `entries` with `path` on top: last in apply order, switched on. A patch made or imported here
 * starts editable; one already listed keeps its read-only flag.
 */
export function placeOnTop(entries: readonly LocalPatchEntry[], path: string): LocalPatchEntry[] {
  const clean = normaliseVaultPath(path);
  const old = entries.find((e) => normaliseVaultPath(e.path) === clean);
  return [...entries.filter((e) => e !== old), { ...(old ?? {}), path: clean, enabled: true }];
}

/** A character's `sources.5e` parts with a deleted patch file taken out of them: its own entry, its toggle and its place in the order. */
export function forgetPatchIn<T extends { localPatches?: LocalPatchEntry[]; patchToggles?: Record<string, boolean>; localPatchOrder?: string[] }>(file: T, path: string): T {
  const clean = normaliseVaultPath(path);
  const next = { ...file };
  if (next.localPatches) next.localPatches = next.localPatches.filter((e) => normaliseVaultPath(e.path) !== clean);
  if (next.patchToggles) next.patchToggles = Object.fromEntries(Object.entries(next.patchToggles).filter(([key]) => normaliseVaultPath(key) !== clean));
  if (next.localPatchOrder) next.localPatchOrder = next.localPatchOrder.filter((p) => normaliseVaultPath(p) !== clean);
  if (next.localPatches?.length === 0) delete next.localPatches;
  if (next.patchToggles && !Object.keys(next.patchToggles).length) delete next.patchToggles;
  if (next.localPatchOrder?.length === 0) delete next.localPatchOrder;
  return next;
}
