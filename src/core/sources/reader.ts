/**
 * How discovery reads a location, whatever carries the bytes (spec §4.2). The plugin
 * implements this for GitHub, vault folders and local paths; the two here are pure: one
 * over a map of files, for tests, and one over a zip's bytes, which works the same on a
 * phone because `fflate` is plain JavaScript.
 */

import { strFromU8, unzipSync } from "fflate";
import { contentHash } from "../export/hash";

export interface LocationReader {
  /** Every file path, relative to the location root, `/`-separated. */
  listTree(): Promise<string[]>;
  /** Rejects for a path not in the tree. */
  readFile(path: string): Promise<string>;
}

/** A location held in memory: `{ "srd/dragonglass.json": "{...}" }`. Leading `/` and `./` are ignored. */
export function memoryReader(files: Record<string, string>): LocationReader {
  const tree = new Map(Object.entries(files).map(([path, text]) => [relative(path), text]));
  return {
    listTree: async () => [...tree.keys()],
    readFile: async (path) => {
      const text = tree.get(relative(path));
      if (text === undefined) throw new Error(`${path}: no such file`);
      return text;
    },
  };
}

export interface ZipReader extends LocationReader {
  /**
   * The zip's identity for the cache (spec §4.6), since it has no pin. It is `contentHash`
   * over the files as read here, not a hash of the zip's bytes, so zipping the same files
   * again (new timestamps, another compressor) is not a cache miss. Async because it uses
   * WebCrypto, like every other content hash.
   */
  contentHash(): Promise<string>;
}

/**
 * Reads a zip from its bytes. Throws if they are not a zip.
 *
 * When every file sits under one top-level folder, that folder is stripped, so a repo's zip
 * from GitHub (`repo-1.2.0/...`) reads with the same paths as the repo's tree and a source's
 * `found.dir` doesn't change between the two. A zip with any file at its top level is read
 * as it is. macOS's `__MACOSX/` shadow folder and folder entries are left out first, or the
 * one most often made by hand would never have a single top folder.
 */
export function zipReader(bytes: Uint8Array): ZipReader {
  const raw = unzipSync(bytes, { filter: (file) => !file.name.endsWith("/") && !/(^|\/)__MACOSX\//.test(file.name) });
  let entries = Object.entries(raw).map(([path, data]) => [relative(path), data] as const);
  const tops = new Set(entries.map(([path]) => (path.includes("/") ? path.split("/")[0] : "")));
  if (tops.size === 1 && !tops.has("")) {
    const strip = [...tops][0].length + 1;
    entries = entries.map(([path, data]) => [path.slice(strip), data] as const);
  }
  const files = new Map(entries);
  const text = new Map<string, string>();
  const read = (path: string): string => {
    const key = relative(path);
    let out = text.get(key);
    if (out === undefined) {
      const data = files.get(key);
      if (!data) throw new Error(`${path}: not in the zip`);
      out = strFromU8(data);
      text.set(key, out);
    }
    return out;
  };
  return {
    listTree: async () => [...files.keys()],
    readFile: async (path) => read(path),
    contentHash: () => contentHash([...files.keys()].map((path) => ({ path, text: read(path) }))),
  };
}

function relative(path: string): string {
  return path.replace(/\\/g, "/").replace(/^(\.\/|\/)+/, "");
}
