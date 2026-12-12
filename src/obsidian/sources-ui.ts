/**
 * The edits the content manager's switches make to shipped and local patches, worked out from
 * the catalog's views.
 * Deliberately plain (sources rework, phase 1). The rules themselves live in
 * core: `setPatchEnabled` (the group rule), `effectiveSources` (the layering).
 */

import type { Catalog, CatalogScope, PatchView } from "../core/content/catalog";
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
