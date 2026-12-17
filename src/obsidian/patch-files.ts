/**
 * Local patch files, as the content manager's Patches screens make and change them: a new empty
 * patch, an import, a rename, a delete and an export; and a content page's save in place. A patch made or imported here goes in
 * `PATCH_FOLDER`, is listed on top (applied last) and starts on and editable.
 *
 * Each writes the vault's list before it touches the file, so the vault's `create` and `delete`
 * events find the list already saying what the file is.
 */

import { TFile, normalizePath, type App } from "obsidian";
import { PATCH_FORMAT, PATCH_SCHEMA_VERSION, parsePatch, type Patch, type PatchOp } from "../core/patch";
import { replaceOps } from "../core/editor/patch-save";
import { LOCAL_PATCH_EXTENSION, normaliseVaultPath, placeOnTop } from "../core/sources";
import type { Diagnostic } from "../core/types";
import type DragonglassPlugin from "../main";
import { saveToPlatform } from "./save-file";

/** Where a patch made or imported here is written. A visible folder, so Obsidian indexes and syncs it. */
export const PATCH_FOLDER = "Dragonglass/Patches";

export interface LocalPatchFile {
  patch?: Patch;
  diagnostics: Diagnostic[];
  /** When the file last changed. */
  modified?: number;
}

/** A patch file as it stands in the vault; no `patch` when it is missing or doesn't parse. */
export async function readLocalPatch(app: App, path: string): Promise<LocalPatchFile> {
  const file = app.vault.getAbstractFileByPath(normalizePath(path));
  if (!(file instanceof TFile)) return { diagnostics: [] };
  const parsed = parsePatch(await app.vault.cachedRead(file));
  return { ...parsed, modified: file.stat.mtime };
}

/** A file name from a patch's name: "My Fixes" is `my-fixes`. */
export function patchSlug(name: string): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "patch"
  );
}

/** Where an import of `fileName` lands, before any "keep both" renaming. */
export function importTarget(fileName: string): string {
  const base = fileName.replace(/\.5epatch$/i, "");
  return normaliseVaultPath(`${PATCH_FOLDER}/${patchSlug(base)}.${LOCAL_PATCH_EXTENSION}`);
}

/** `path`, or the first of `name-2`, `name-3`... that no file has. */
async function freePath(app: App, path: string): Promise<string> {
  const stem = path.replace(/\.5epatch$/i, "");
  let candidate = path;
  for (let n = 2; await app.vault.adapter.exists(candidate); n++) candidate = `${stem}-${n}.${LOCAL_PATCH_EXTENSION}`;
  return candidate;
}

async function ensureFolder(app: App, dir: string): Promise<void> {
  let current = "";
  for (const part of dir.split("/").filter(Boolean)) {
    current = current ? `${current}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(current)) await app.vault.createFolder(current);
  }
}

/** Lists `path` on top, switched on, and writes `text` to it, made or replaced. */
async function writeOnTop(plugin: DragonglassPlugin, path: string, text: string): Promise<void> {
  plugin.settings.localPatches = placeOnTop(plugin.settings.localPatches, path);
  await plugin.persistSettings();
  await ensureFolder(plugin.app, PATCH_FOLDER);
  const existing = plugin.app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) await plugin.app.vault.modify(existing, text);
  else await plugin.app.vault.create(path, text);
  await plugin.reloadContent();
}

function serialise(patch: Patch): string {
  return `${JSON.stringify(patch, null, 2)}\n`;
}

/** A new empty patch called `name`, signed by `author`. Resolves to its path. */
export async function createPatch(plugin: DragonglassPlugin, name: string, author?: string): Promise<string> {
  const path = await freePath(plugin.app, normaliseVaultPath(`${PATCH_FOLDER}/${patchSlug(name)}.${LOCAL_PATCH_EXTENSION}`));
  const patch: Patch = {
    format: PATCH_FORMAT,
    schemaVersion: PATCH_SCHEMA_VERSION,
    name: name.trim(),
    ...(author?.trim() ? { authors: [{ name: author.trim() }] } : {}),
    ops: [],
  };
  await writeOnTop(plugin, path, serialise(patch));
  return path;
}

/**
 * Replaces what the patch at `path` says about `ids` with `ops`: its ops for those ids dropped,
 * `ops` appended. The patch keeps its place in the list.
 */
export async function writePatchOps(plugin: DragonglassPlugin, path: string, ids: ReadonlySet<string>, ops: readonly PatchOp[]): Promise<void> {
  const file = plugin.app.vault.getAbstractFileByPath(normalizePath(path));
  if (!(file instanceof TFile)) throw new Error(`${path} is not in the vault`);
  const { patch, diagnostics } = await readLocalPatch(plugin.app, path);
  if (!patch) throw new Error(diagnostics[0]?.message ?? `${path} isn't a patch file`);
  await plugin.app.vault.modify(file, serialise({ ...patch, ops: replaceOps(patch.ops, ids, ops) }));
  await plugin.reloadContent();
}

/**
 * Copies an imported `.5epatch` into `PATCH_FOLDER`. `replace` writes over a file already at its
 * target, which then goes on top like any import; `keep-both` takes the next free name. Resolves to its path; throws when the text isn't a patch.
 */
export async function importPatch(plugin: DragonglassPlugin, fileName: string, text: string, mode: "replace" | "keep-both"): Promise<string> {
  const parsed = parsePatch(text);
  if (!parsed.patch) throw new Error(parsed.diagnostics[0]?.message ?? "not a patch file");
  const target = importTarget(fileName);
  const path = mode === "replace" ? target : await freePath(plugin.app, target);
  await writeOnTop(plugin, path, text);
  return path;
}

/** Renames the patch in its own metadata; the file keeps its name. */
export async function renamePatch(plugin: DragonglassPlugin, path: string, name: string): Promise<void> {
  const file = plugin.app.vault.getAbstractFileByPath(normalizePath(path));
  if (!(file instanceof TFile)) throw new Error(`${path} is not in the vault`);
  await plugin.app.vault.process(file, (text) => {
    const raw = JSON.parse(text) as Record<string, unknown>;
    return `${JSON.stringify({ ...raw, name: name.trim() }, null, 2)}\n`;
  });
  await plugin.reloadContent();
}

/** Deletes the file (to the system trash), after taking it out of every list and the default. */
export async function deletePatch(plugin: DragonglassPlugin, path: string): Promise<void> {
  await plugin.forgetLocalPatch(path);
  const file = plugin.app.vault.getAbstractFileByPath(normalizePath(path));
  if (file instanceof TFile) await plugin.app.fileManager.trashFile(file);
  await plugin.reloadContent();
}

/** Hands the file to the platform to save or share. Resolves to where it went, or undefined when cancelled. */
export async function exportPatch(plugin: DragonglassPlugin, path: string): Promise<string | undefined> {
  const file = plugin.app.vault.getAbstractFileByPath(normalizePath(path));
  if (!(file instanceof TFile)) throw new Error(`${path} is not in the vault`);
  const text = await plugin.app.vault.cachedRead(file);
  return saveToPlatform(plugin.app, { name: file.name, text, extension: LOCAL_PATCH_EXTENSION, label: "Dragonglass patch", title: file.basename }, plugin.settings.exportFolder);
}
