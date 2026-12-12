/**
 * Filesystem source loading, for the validation CLI and the unit tests.
 * The plugin never imports this — it reads sources through Obsidian's APIs.
 *
 * Two ways in. `loadSourceFromDisk(root)` reads the one source whose `dragonglass.json` is at
 * `root`, synchronously, for tests. `loadLocationFromDisk(dir)` treats `dir` as a location
 * and runs discovery over it (spec §4.2), so a repo holding `srd/` and `srd24/` yields both.
 * Either way a source's key is `path:<absolute location>#<manifest id>`.
 */

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { ContentIndex, type LoadedSource } from "../core/content";
import { bundleToLoadedSource, type SourceBundle, type SourceFile } from "../core/content/source-bundle";
import { discoverSources, isSkippedFolder, type DiscoveryResult } from "../core/sources/discovery";
import { MANIFEST_FILE, parseSourceManifest } from "../core/sources/manifest";
import type { LocationReader } from "../core/sources/reader";
import { sourceKey } from "../core/sources/source-key";
import type { Diagnostic } from "../core/types";

export function listJsonFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir).sort()) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith(".json")) out.push(full);
    }
  };
  walk(root);
  return out;
}

/** A directory as a `LocationReader`: every file below it, skipping what discovery skips. */
export function directoryReader(root: string): LocationReader {
  return {
    listTree: async () => {
      const out: string[] = [];
      const walk = (dir: string, rel: string): void => {
        for (const entry of readdirSync(dir).sort()) {
          const full = join(dir, entry);
          const path = rel ? `${rel}/${entry}` : entry;
          if (statSync(full).isDirectory()) {
            if (!isSkippedFolder(entry)) walk(full, path);
          } else out.push(path);
        }
      };
      walk(root, "");
      return out;
    },
    readFile: async (path) => readFileSync(join(root, ...path.split("/")), "utf8"),
  };
}

/** The source key for a source found in a directory: the directory is a `path` location. */
export function diskSourceKey(location: string, manifestId: string): string {
  return sourceKey({ type: "path", location: resolve(location).split(sep).join("/") }, manifestId);
}

/**
 * Reads the source at `root` as a bundle, keyed as a source of `location` (by default, `root`
 * itself). Undefined, with the reason, when `root` has no usable manifest.
 */
export function readSourceBundle(root: string, location: string = root): { bundle?: SourceBundle; diagnostics: Diagnostic[] } {
  const manifestPath = join(root, MANIFEST_FILE);
  if (!existsSync(manifestPath))
    return {
      diagnostics: [{ severity: "error", code: "missing-source", message: `${root} has no ${MANIFEST_FILE}`, subject: root, file: MANIFEST_FILE }],
    };
  const { manifest, diagnostics } = parseSourceManifest(readFileSync(manifestPath, "utf8"), MANIFEST_FILE);
  if (!manifest) return { diagnostics };
  const files: SourceFile[] = listJsonFiles(join(root, "content")).map((path) => ({
    path: relative(root, path).split(sep).join("/"),
    text: readFileSync(path, "utf8"),
  }));
  const patches: SourceFile[] = manifest.patches
    .filter((p) => existsSync(join(root, ...p.file.split("/"))))
    .map((p) => ({ path: p.file, text: readFileSync(join(root, ...p.file.split("/")), "utf8") }));
  return { bundle: { key: diskSourceKey(location, manifest.id), manifest, files, patches }, diagnostics };
}

/**
 * The source at `root`, loaded. A folder without a usable manifest still loads, empty and
 * named after the folder, carrying the error, so a test or the CLI says what is wrong.
 */
export function loadSourceFromDisk(root: string, location: string = root): LoadedSource {
  const { bundle, diagnostics } = readSourceBundle(root, location);
  if (!bundle) {
    const id = resolve(root).split(sep).filter(Boolean).pop() ?? root;
    return { key: diskSourceKey(location, id), id, name: id, elements: [], diagnostics };
  }
  const loaded = bundleToLoadedSource(bundle);
  loaded.diagnostics = [...diagnostics.map((d) => ({ ...d, source: loaded.id, sourceKey: loaded.key })), ...(loaded.diagnostics ?? [])];
  return loaded;
}

export interface DiskLocation {
  /** The discovered sources, loaded, shallowest folder first. */
  sources: LoadedSource[];
  /** Where each was found, relative to the location, by key. */
  dirs: Map<string, string>;
  discovery: DiscoveryResult;
}

/** Runs discovery over a directory and loads every source it finds. */
export async function loadLocationFromDisk(location: string): Promise<DiskLocation> {
  const discovery = await discoverSources(directoryReader(location), location);
  const dirs = new Map<string, string>();
  const sources = discovery.sources.map((found) => {
    const loaded = loadSourceFromDisk(join(location, ...found.dir.split("/").filter(Boolean)), location);
    dirs.set(loaded.key, found.dir);
    return loaded;
  });
  return { sources, dirs, discovery };
}

/** Builds an index from source directories, highest priority first. */
export function indexFromDisk(...roots: string[]): ContentIndex {
  return ContentIndex.build(roots.map((root) => loadSourceFromDisk(root)));
}

