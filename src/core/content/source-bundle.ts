/**
 * A source's on-disk shape, independent of how the bytes arrive. The plugin reads
 * these through Obsidian's vault API or `requestUrl`; the CLI and tests read them
 * from the filesystem. Both end up calling `bundleToLoadedSource`.
 *
 * A bundle is one source: its `dragonglass.json` (already parsed, by `parseSourceManifest`),
 * the JSON files under its `content/`, and the texts of the patches its manifest ships. The
 * patches are parsed here, so every transport reports a broken patch file the same way.
 */

import { parsePatch } from "../patch/parse";
import type { Patch, PatchLayer } from "../patch/types";
import { effectivePatches, type ToggleLayers } from "../sources/patch-toggles";
import { MANIFEST_FORMAT, MANIFEST_SCHEMA_VERSION, type Manifest } from "../sources/manifest";
import type { Diagnostic, SourceKey } from "../types";
import type { LoadedSource } from "./index";

export interface SourceFile {
  /** Path relative to the source root, for error messages. */
  path: string;
  /** Raw file text. */
  text: string;
}

export interface SourceBundle {
  /** The source's identity: `${type}:${location}#${manifest id}` (`sourceKey`). */
  key: SourceKey;
  /** The pin or content hash it was read at, for cache keys. */
  version?: string;
  manifest: Manifest;
  /** The content files, paths relative to the source root. */
  files: SourceFile[];
  /**
   * The shipped patches' texts, `path` being the manifest entry's `file`. A file the manifest
   * lists and the bundle lacks is reported as missing; one it doesn't list is ignored.
   */
  patches?: SourceFile[];
}

/** A shipped patch, read: what its manifest entry says, and the patch if it parsed. */
export interface ShippedPatch {
  /** The manifest entry's `file`. */
  file: string;
  /** `${sourceKey}/${file}`: the layer id the overlay report names it by. */
  layer: string;
  patch?: Patch;
  diagnostics: Diagnostic[];
}

/** A shipped patch's layer id. The same string a character's `patchToggles` keys it by. */
export function shippedLayerId(source: SourceKey, file: string): string {
  return `${source}/${file}`;
}

/** A local patch's layer id, from its vault path (or, in the CLI, its file path). */
export function localLayerId(path: string): string {
  return `local:${path}`;
}

/** Parses a bundle's files into elements and its patches, turning failures into diagnostics. */
export function bundleToLoadedSource(bundle: SourceBundle): LoadedSource {
  const { manifest, key } = bundle;
  const elements: unknown[] = [];
  const elementFiles: string[] = [];
  const diagnostics: Diagnostic[] = [];
  const where = { subject: manifest.id, source: manifest.id, sourceKey: key };

  for (const file of bundle.files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(file.text);
    } catch (e) {
      diagnostics.push({
        severity: "error",
        code: "invalid-element",
        message: e instanceof Error ? e.message : String(e),
        ...where,
        file: file.path,
      });
      continue;
    }
    // A file holds one element or an array of them.
    const found = Array.isArray(parsed) ? parsed : [parsed];
    for (const element of found) {
      elements.push(element);
      elementFiles.push(file.path);
    }
  }

  const texts = new Map((bundle.patches ?? []).map((f) => [f.path, f.text]));
  const patches: ShippedPatch[] = (manifest.patches ?? []).map(({ file }) => {
    const layer = shippedLayerId(key, file);
    const text = texts.get(file);
    if (text === undefined)
      return {
        file,
        layer,
        diagnostics: [
          { severity: "error", code: "invalid-patch", message: `the manifest lists the patch "${file}", which isn't in the source`, ...where, file, layer },
        ],
      };
    const parsed = parsePatch(text);
    return {
      file,
      layer,
      ...(parsed.patch ? { patch: parsed.patch } : {}),
      diagnostics: parsed.diagnostics.map((d) => ({ ...d, ...where, subject: d.subject ?? manifest.id, file, layer })),
    };
  });
  for (const p of patches) diagnostics.push(...p.diagnostics);

  return {
    key,
    id: manifest.id,
    name: manifest.name,
    ...(bundle.version ? { version: bundle.version } : {}),
    manifest,
    elements,
    elementFiles,
    diagnostics,
    patches,
  };
}

/**
 * A manifest for a source that has none of its own: a single bundle file from a URL, or the
 * plugin's built-in core. No patches, no sourcebooks declared.
 */
export function syntheticManifest(id: string, name: string = id, description?: string): Manifest {
  return {
    format: MANIFEST_FORMAT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    id,
    name,
    ...(description ? { description } : {}),
    sourcebooks: [],
    patches: [],
  };
}

/**
 * The shipped patch layers of some loaded sources, in evaluation order (spec §1): sources in
 * load order, each source's enabled patches in manifest order. `toggles` gives a source's
 * override layers for `effectivePatches` (from `EffectiveSource.patchLayers`); without it,
 * each patch takes its manifest default. A patch that didn't parse has no layer: its
 * diagnostics are already the source's.
 */
export function shippedPatchLayers(
  sources: readonly LoadedSource[],
  toggles?: (source: LoadedSource) => ToggleLayers | undefined,
): PatchLayer[] {
  const out: PatchLayer[] = [];
  for (const src of sources) {
    if (!src.manifest || !src.patches?.length) continue;
    const on = new Set(effectivePatches(src.manifest.patches, toggles?.(src) ?? []).filter((s) => s.enabled).map((s) => s.file));
    for (const shipped of src.patches) {
      if (!shipped.patch || !on.has(shipped.file)) continue;
      const entry = src.manifest.patches.find((p) => p.file === shipped.file);
      out.push({ id: shipped.layer, name: entry?.name ?? shipped.file, patch: shipped.patch });
    }
  }
  return out;
}
