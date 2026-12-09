/**
 * Finding the sources in a location (spec §4.2). A location is a tree of files, and every
 * folder holding a `dragonglass.json` that is ours is a source root. A root claims its whole
 * subtree: a manifest nested inside one is ignored with a warning, which is what lets a
 * source keep a test fixture or an example source in its own folders.
 *
 * Nothing here says how the tree was listed. The plugin's GitHub, vault and path readers and
 * the zip reader all hand over a `LocationReader`; the vault and path walkers use
 * `isSkippedFolder` and `MAX_DISCOVERY_DEPTH` so every transport skips the same things.
 */

import type { Diagnostic } from "../types";
import { MANIFEST_FILE, parseSourceManifest, type Manifest } from "./manifest";
import type { LocationReader } from "./reader";

/**
 * How many folders below the location root a manifest is looked for. Walkers stop descending
 * past it while no root has been found above them; inside a root, a source's own files may be
 * deeper.
 */
export const MAX_DISCOVERY_DEPTH = 6;

/** Folders no transport looks inside: `.git`, `node_modules`, and any dot-folder (`.obsidian`, `.github`). */
export function isSkippedFolder(name: string): boolean {
  return name.startsWith(".") || name === "node_modules";
}

/** Whether any folder on a `/`-separated path is skipped. */
export function isSkippedPath(path: string): boolean {
  const folders = path.split("/").slice(0, -1);
  return folders.some(isSkippedFolder);
}

/** The folder of a path, "" at the root. */
function dirOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function depthOf(dir: string): number {
  return dir ? dir.split("/").length : 0;
}

/** Whether `path` is `dir` itself or inside it. The root ("") contains everything. */
function within(path: string, dir: string): boolean {
  return dir === "" || path === dir || path.startsWith(`${dir}/`);
}

/**
 * The folders holding a `dragonglass.json`, shallowest first (then by path), leaving out
 * skipped folders and anything deeper than `MAX_DISCOVERY_DEPTH`. Only candidates: whether
 * each is a source depends on its text, and a candidate that isn't one doesn't claim its
 * subtree. Sync, for callers that have a listing and nothing to read with.
 */
export function manifestDirs(paths: readonly string[]): string[] {
  const dirs = paths
    .filter((p) => (p === MANIFEST_FILE || p.endsWith(`/${MANIFEST_FILE}`)) && !isSkippedPath(p))
    .map(dirOf)
    .filter((d) => depthOf(d) <= MAX_DISCOVERY_DEPTH);
  return [...new Set(dirs)].sort((a, b) => depthOf(a) - depthOf(b) || (a < b ? -1 : a > b ? 1 : 0));
}

export interface DiscoveredSource {
  /** The manifest id: the source's identity in its location. */
  id: string;
  /** The folder the manifest was found in, relative to the location root; "" for the root. */
  dir: string;
  manifest: Manifest;
  /** Every file in the source, relative to `dir`, without the manifest itself or skipped folders. */
  files: string[];
}

export interface DiscoveryResult {
  /** In folder order, shallowest first. */
  sources: DiscoveredSource[];
  /** Manifests that were ignored or read with problems. */
  diagnostics: Diagnostic[];
  /** Set when nothing was found: "no Dragonglass sources found in me/repo@v1". The location is then an error, not an empty source. */
  error?: string;
}

/**
 * Lists a location and reads its manifests. `where` names the location in messages
 * (`describeLocation` gives the usual form). Manifests nested in a root are not read at all,
 * which saves a GitHub request each. A reader that fails rejects the whole discovery: a
 * transport error is not a finding about which sources exist, and treating it as one would
 * mark every source missing.
 */
export async function discoverSources(reader: LocationReader, where: string): Promise<DiscoveryResult> {
  const paths = (await reader.listTree()).filter((p) => !isSkippedPath(p));
  const diagnostics: Diagnostic[] = [];
  const roots: { dir: string; manifest: Manifest }[] = [];
  const ids = new Map<string, string>();

  for (const dir of manifestDirs(paths)) {
    const path = dir ? `${dir}/${MANIFEST_FILE}` : MANIFEST_FILE;
    const label = `${where}: ${path}`;
    const owner = roots.find((r) => within(dir, r.dir));
    if (owner) {
      diagnostics.push(warning(label, `is inside the source "${owner.manifest.id}" (${owner.dir || "the root"}), which claims its folder; ignored`));
      continue;
    }
    const { manifest, diagnostics: found } = parseSourceManifest(await reader.readFile(path), label);
    diagnostics.push(...found);
    if (!manifest) continue;
    const earlier = ids.get(manifest.id);
    if (earlier !== undefined) {
      // Two folders, one identity: the key could only ever name one of them.
      diagnostics.push(warning(label, `has the id "${manifest.id}", already used by ${earlier || "the root"}; ignored`));
      continue;
    }
    ids.set(manifest.id, dir);
    roots.push({ dir, manifest });
  }

  const sources = roots.map(({ dir, manifest }) => ({
    id: manifest.id,
    dir,
    manifest,
    files: paths
      .filter((p) => within(p, dir) && p !== (dir ? `${dir}/${MANIFEST_FILE}` : MANIFEST_FILE))
      .map((p) => (dir ? p.slice(dir.length + 1) : p)),
  }));
  if (!sources.length) {
    const error = `no Dragonglass sources found in ${where}`;
    return { sources, diagnostics: [...diagnostics, { severity: "error", code: "missing-source", message: error, subject: where }], error };
  }
  return { sources, diagnostics };
}

function warning(where: string, message: string): Diagnostic {
  return { severity: "warning", code: "invalid-element", message: `${where} ${message}`, subject: where, file: where };
}
