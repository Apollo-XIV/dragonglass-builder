/**
 * What the Patches screens show and the edits they make, worked out from the catalog's views.
 * Pure, so it is tested without a view.
 *
 * The screen lists everything top wins: your patches first, then your sources' rules. The
 * engine applies in the other direction (sources, then shipped patches, then local patches, the
 * last applied landing on top), so the screen's order is apply order reversed. `toScreenOrder`
 * is the one place that conversion is made; nothing else has to think about it.
 */

import type { PatchView, SourceView } from "../../../core/content/catalog";
import { inLocalPatchOrder, normaliseVaultPath } from "../../../core/sources";
import type { LocalPatchEntry, SourceKey, SourcesConfig, SourcesFile } from "../../../core/types";

/**
 * Apply order to screen order, or back: the one is the other reversed, the last applied on top.
 * Its own inverse, so it serves both ways.
 */
export function toScreenOrder<T>(list: readonly T[]): T[] {
  return [...list].reverse();
}

/** What a local patch file says about itself, read from the vault. */
export interface LocalFileInfo {
  opCount?: number;
  authors?: string[];
  modified?: number;
}

export interface LocalRow {
  /** The layer id, `local:<path>`. */
  id: string;
  path: string;
  name: string;
  enabled: boolean;
  readOnly: boolean;
  /** "vault", or "character" for a patch the character added for itself. */
  from: PatchView["from"];
  edits?: number;
  authors: string[];
  modified?: number;
  stale: number;
  orphan: number;
  isDefault: boolean;
  /** At a character's scope: its switch or its place differs from the vault's. */
  differs: boolean;
}

export interface ShippedOption {
  id: string;
  source: SourceKey;
  file: string;
  name: string;
  description?: string;
  enabled: boolean;
  locked: boolean;
  differs: boolean;
}

export type ShippedItem = { type: "check"; option: ShippedOption } | { type: "radio"; group: string; options: ShippedOption[]; differs: boolean };

export interface ShippedGroup {
  source: SourceKey;
  name: string;
  /** `2014`, `2024`, `2014 · 2024`. */
  ruleset?: string;
  /** How many of its rules are on, locked ones included. */
  on: number;
  items: ShippedItem[];
}

export interface PatchesView {
  /** Your patches, top wins. */
  local: LocalRow[];
  /** Sources that ship rules, top wins. */
  shipped: ShippedGroup[];
  yoursOn: number;
  /** Stale and orphaned edits across your enabled patches. */
  stale: number;
  orphan: number;
  /** Whether any of the sources' rules is on, for "Wins over". */
  anyShippedOn: boolean;
}

export interface PatchesInput {
  patches: readonly PatchView[];
  sources: readonly SourceView[];
  /** At a character's scope: the vault's patches, which a row's dot is measured against. */
  vaultPatches?: readonly PatchView[];
  files?: ReadonlyMap<string, LocalFileInfo>;
  defaultPatch?: string;
}

export function patchesView({ patches, sources, vaultPatches, files, defaultPatch }: PatchesInput): PatchesView {
  const vault = vaultPatches ? new Map(vaultPatches.map((p) => [p.id, p])) : undefined;
  const defaultPath = defaultPatch ? normaliseVaultPath(defaultPatch) : undefined;

  const locals = toScreenOrder(patches.filter((p) => p.kind === "local"));
  const vaultPlaces = vaultPatches ? screenPlaces(toScreenOrder(vaultPatches.filter((p) => p.kind === "local"))) : undefined;
  const ownPlaces = screenPlaces(locals.filter((p) => vault?.has(p.id) !== false));
  const local = locals.map((p): LocalRow => {
    const info = files?.get(p.file);
    const theirs = vault?.get(p.id);
    const differs = !!vault && (!theirs || theirs.enabled !== p.enabled || vaultPlaces?.get(p.id) !== ownPlaces.get(p.id));
    const edits = info?.opCount ?? p.opCount;
    return {
      id: p.id,
      path: p.file,
      name: p.name,
      enabled: p.enabled,
      readOnly: p.readOnly,
      from: p.from,
      ...(edits !== undefined ? { edits } : {}),
      authors: info?.authors ?? p.authors?.map((a) => a.name) ?? [],
      ...(info?.modified !== undefined ? { modified: info.modified } : {}),
      stale: p.stale,
      orphan: p.orphan,
      isDefault: p.file === defaultPath,
      differs,
    };
  });

  const shipped: ShippedGroup[] = [];
  for (const source of toScreenOrder(sources.filter((s) => s.enabled && !s.missing))) {
    const mine = patches.filter((p) => p.kind === "shipped" && p.source === source.key);
    if (!mine.length) continue;
    const option = (p: PatchView): ShippedOption => ({
      id: p.id,
      source: source.key,
      file: p.file,
      name: p.name,
      ...(p.description ? { description: p.description } : {}),
      enabled: p.enabled,
      locked: p.locked,
      differs: !!vault && vault.get(p.id)?.enabled !== p.enabled,
    });
    const items: ShippedItem[] = [];
    const placed = new Set<string>();
    for (const p of toScreenOrder(mine)) {
      if (!p.group || p.locked) {
        items.push({ type: "check", option: option(p) });
        continue;
      }
      if (placed.has(p.group)) continue;
      placed.add(p.group);
      // A group's options read in the manifest's order: only one is ever on, so their priority is moot.
      const options = mine.filter((m) => m.group === p.group && !m.locked).map(option);
      items.push({ type: "radio", group: p.group, options, differs: options.some((o) => o.differs) });
    }
    shipped.push({
      source: source.key,
      name: source.name,
      ...(source.rulesetBadge ? { ruleset: source.rulesetBadge } : {}),
      on: mine.filter((p) => p.enabled).length,
      items,
    });
  }

  const enabled = local.filter((r) => r.enabled);
  return {
    local,
    shipped,
    yoursOn: enabled.length,
    stale: enabled.reduce((n, r) => n + r.stale, 0),
    orphan: enabled.reduce((n, r) => n + r.orphan, 0),
    anyShippedOn: shipped.some((g) => g.on > 0),
  };
}

/** Each patch's place among the vault's patches, by id. */
function screenPlaces(list: readonly PatchView[]): Map<string, number> {
  return new Map(list.map((p, i) => [p.id, i]));
}

/** What a patch wins over: the enabled patches below it on the screen, then the sources' rules. */
export function winsOver(rows: readonly LocalRow[], id: string, anyShippedOn: boolean): string[] {
  const at = rows.findIndex((r) => r.id === id);
  return [...rows.slice(at + 1).filter((r) => r.enabled).map((r) => r.name), ...(anyShippedOn ? ["your sources' rules"] : [])];
}

/** The screen's order of paths after moving the one at `index` by `delta` places; unchanged when it can't move. */
export function moveInScreen(paths: readonly string[], index: number, delta: -1 | 1): string[] {
  const to = index + delta;
  if (index < 0 || to < 0 || to >= paths.length) return [...paths];
  const next = [...paths];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

// -- writing ------------------------------------------------------------------

/** The vault's local patches in the order given on the screen. */
export function reorderVault(entries: readonly LocalPatchEntry[], screenPaths: readonly string[]): LocalPatchEntry[] {
  return inLocalPatchOrder(entries, toScreenOrder(screenPaths));
}

/**
 * A character's `sources.5e` with its own order for local patches, given on the screen; no
 * order at all when the one given is the vault's anyway, so the vault's later changes reach it.
 */
export function reorderCharacter(file: SourcesFile, vault: Pick<SourcesConfig, "localPatches">, screenPaths: readonly string[]): SourcesFile {
  const order = toScreenOrder(screenPaths).map(normaliseVaultPath);
  const natural = [...vault.localPatches, ...(file.localPatches ?? [])].map((e) => normaliseVaultPath(e.path)).filter((p, i, all) => all.indexOf(p) === i);
  const shown = new Set(order);
  const same = natural.filter((p) => shown.has(p)).every((p, i) => order[i] === p);
  const { localPatchOrder: _old, ...rest } = file;
  void _old;
  return same ? rest : { ...rest, localPatchOrder: order };
}

/** The vault's local patches with one switched on or off. */
export function toggleVault(entries: readonly LocalPatchEntry[], path: string, enabled: boolean): LocalPatchEntry[] {
  const clean = normaliseVaultPath(path);
  return entries.map((e) => (normaliseVaultPath(e.path) === clean ? { ...e, enabled } : e));
}

/** "4 edits", "1 edit". */
export function editsLabel(n: number): string {
  return `${n} ${n === 1 ? "edit" : "edits"}`;
}

/** A patch's file name, from its path. */
export function fileName(path: string): string {
  return path.split("/").pop() ?? path;
}
