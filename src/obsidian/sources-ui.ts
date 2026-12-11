/**
 * What the settings tab and the builder's sources section share: the edits their controls
 * make, worked out from the catalog's views, and the allow-list's facets. Deliberately plain
 * (sources rework, phase 1): phase 2 replaces both screens. The rules themselves live in
 * core: `setPatchEnabled` (the group rule), `effectiveSources` (the layering).
 */

import type { Catalog, CatalogScope, PatchView } from "../core/content/catalog";
import { facetsOf, type FilterFacet, type SourceFilter, type SourcebookRef } from "../core/content/source-filter";
import { normaliseVaultPath, patchToggleKey, setPatchEnabled, togglesForSource, withSourceToggles, type ManifestPatch } from "../core/sources";
import type { LocalPatchEntry, SourceEntry, SourceKey, SourcesConfig, SourcesFile } from "../core/types";

/** A source's shipped patches as its manifest lists them, read back from the catalog's views. */
export function manifestPatchesOf(views: readonly PatchView[]): ManifestPatch[] {
  return views.map((v) => ({
    file: v.file,
    name: v.name,
    ...(v.description ? { description: v.description } : {}),
    default: v.default ?? true,
    locked: v.locked,
    ...(v.group ? { group: v.group } : {}),
  }));
}

/** The shipped patches of a scope, by the source that ships them, each in manifest order. */
export function shippedBySource(catalog: Catalog, scope: CatalogScope): Map<SourceKey, PatchView[]> {
  const out = new Map<SourceKey, PatchView[]>();
  for (const p of catalog.patches(scope)) {
    if (p.kind !== "shipped" || !p.source) continue;
    const list = out.get(p.source) ?? [];
    list.push(p);
    out.set(p.source, list);
  }
  return out;
}

/** The vault's source list after the user turns a shipped patch on or off in the settings. */
export function toggleVaultPatch(
  sources: readonly SourceEntry[],
  source: SourceKey,
  patches: readonly PatchView[],
  file: string,
  enabled: boolean,
): SourceEntry[] {
  return sources.map((e) =>
    e.source === source ? withPatches(e, setPatchEnabled(manifestPatchesOf(patches), [e.patches], file, enabled)) : e,
  );
}

function withPatches(entry: SourceEntry, patches: Record<string, boolean>): SourceEntry {
  const { patches: _old, ...rest } = entry;
  void _old;
  return Object.keys(patches).length ? { ...rest, patches } : rest;
}

/**
 * A character's `sources.5e` after the user turns a shipped patch on or off for it: written to
 * `patchToggles` as `${SourceKey}/${file}`, holding only its differences from the vault.
 */
export function toggleCharacterPatch(
  file: SourcesFile,
  vault: SourcesConfig,
  source: SourceKey,
  patches: readonly PatchView[],
  patchFile: string,
  enabled: boolean,
): SourcesFile {
  const layers = [
    togglesForSource(source, file.patchToggles),
    ...[...(file.sources ?? []), ...vault.sources].filter((e) => e.source === source).map((e) => e.patches),
  ];
  const next = setPatchEnabled(manifestPatchesOf(patches), layers, patchFile, enabled);
  const patchToggles = withSourceToggles(file.patchToggles, source, next);
  const { patchToggles: _old, ...rest } = file;
  void _old;
  return Object.keys(patchToggles).length ? { ...rest, patchToggles } : rest;
}

/**
 * A character's `sources.5e` after it turns a vault local patch on or off for itself:
 * `patchToggles[path]`, dropped when it agrees with the vault.
 */
export function toggleCharacterLocalPatch(file: SourcesFile, vault: SourcesConfig, path: string, enabled: boolean): SourcesFile {
  const vaultOn = vault.localPatches.find((p) => p.path === path)?.enabled ?? false;
  const patchToggles = { ...(file.patchToggles ?? {}) };
  if (enabled === vaultOn) delete patchToggles[path];
  else patchToggles[path] = enabled;
  const { patchToggles: _old, ...rest } = file;
  void _old;
  return Object.keys(patchToggles).length ? { ...rest, patchToggles } : rest;
}

export { patchToggleKey };

/** `entries` with one local patch made read-only or editable again; an editable entry carries no flag. */
export function setLocalPatchReadOnly(entries: readonly LocalPatchEntry[], path: string, readOnly: boolean): LocalPatchEntry[] {
  const target = normaliseVaultPath(path);
  return entries.map((e) => {
    if (normaliseVaultPath(e.path) !== target) return e;
    const { readOnly: _, ...rest } = e;
    return readOnly ? { ...rest, readOnly: true } : rest;
  });
}

/** "2 stale · 1 orphan": a patch's counts in a few words, or "" when there is nothing to say. */
export function patchCounts(p: Pick<PatchView, "stale" | "orphan" | "invalid">): string {
  return [
    p.stale ? `${p.stale} stale` : "",
    p.orphan ? `${p.orphan} orphan${p.orphan === 1 ? "" : "s"}` : "",
    p.invalid ? `${p.invalid} invalid` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The rulesets and sourcebooks a scope's content has, for the allow-list control. */
export function allowListFacets(catalog: Catalog, scope: CatalogScope): { rulesets: FilterFacet[]; sources: FilterFacet[] } {
  const books = catalog.query({ kind: "sourcebook", limit: 10_000 }, scope).items;
  const refs: SourcebookRef[] = [];
  for (const b of books) {
    if (b.id === "core") continue;
    const view = catalog.sourcebook(b.id, scope);
    refs.push({ id: b.id, label: view?.abbreviation ?? b.id, name: view?.name ?? b.name, ...(view?.ruleset ? { ruleset: view.ruleset } : {}) });
  }
  return facetsOf(refs);
}

/** A filter with one facet set to `include` or `exclude`, or cleared by anything else. */
export function setFilterMode(filter: SourceFilter, key: string, mode: string): SourceFilter {
  const { [key]: _old, ...rest } = filter;
  void _old;
  return mode === "include" || mode === "exclude" ? { ...rest, [key]: mode } : rest;
}
