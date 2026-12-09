/**
 * An in-memory vault adapter with real folders: `list` answers with a folder's direct files
 * and subfolders, as Obsidian's does, so the source walkers' skip and depth rules are exercised.
 */

import type { SourceManager } from "../src/obsidian/sources";
import type { CacheTier } from "../src/obsidian/settings";

export class MemoryAdapter {
  files = new Map<string, string>();
  binary = new Map<string, Uint8Array>();
  lists: string[] = [];

  private all(): string[] {
    return [...this.files.keys(), ...this.binary.keys()];
  }
  async exists(path: string): Promise<boolean> {
    return path === "" || this.files.has(path) || this.binary.has(path) || this.all().some((f) => f.startsWith(`${path}/`));
  }
  async read(path: string): Promise<string> {
    const text = this.files.get(path);
    if (text === undefined) throw new Error(`ENOENT ${path}`);
    return text;
  }
  async readBinary(path: string): Promise<ArrayBuffer> {
    const bytes = this.binary.get(path);
    if (!bytes) throw new Error(`ENOENT ${path}`);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  }
  async write(path: string, text: string): Promise<void> {
    this.files.set(path, text);
  }
  async mkdir(): Promise<void> {}
  async list(path: string): Promise<{ files: string[]; folders: string[] }> {
    this.lists.push(path);
    const prefix = path ? `${path}/` : "";
    const files: string[] = [];
    const folders = new Set<string>();
    for (const f of this.all()) {
      if (!f.startsWith(prefix)) continue;
      const rest = f.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash < 0) files.push(f);
      else folders.add(`${prefix}${rest.slice(0, slash)}`);
    }
    return { files: files.sort(), folders: [...folders].sort() };
  }
}

export const PLUGIN_DIR = ".obsidian/plugins/dragonglass";
export const CACHE_PATH = `${PLUGIN_DIR}/source-cache.json`;

export async function makeManager(tier: CacheTier = "none", app?: Record<string, unknown>): Promise<{ manager: SourceManager; adapter: MemoryAdapter }> {
  const { SourceManager } = await import("../src/obsidian/sources");
  const adapter = new MemoryAdapter();
  const full = { ...(app ?? {}), vault: { adapter } } as unknown as import("obsidian").App;
  return { manager: new SourceManager(full, PLUGIN_DIR, tier), adapter };
}

/** A manifest's text. */
export function manifest(id: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ format: "dragonglass-source", schemaVersion: 2, id, name: `Source ${id}`, ...extra });
}

/** One feat element, as a content file's text. */
export function feat(prefix: string, name = "lucky"): string {
  return JSON.stringify([{ id: `${prefix}:feat:${name}`, kind: "feat", name: `Lucky ${prefix}`, source: `${prefix}:book` }]);
}
