import { MANIFEST_FILE } from "../../src/core/sources/manifest";

/** A manifest's text. Anything given is laid over a minimal valid one. */
export function manifest(id: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ format: "dragonglass-source", schemaVersion: 2, id, name: `${id} name`, ...extra });
}

/** A source's files in a tree: its manifest and one content file, under `dir`. */
export function sourceAt(dir: string, id: string, extra: Record<string, unknown> = {}): Record<string, string> {
  const at = dir ? `${dir}/` : "";
  return { [`${at}${MANIFEST_FILE}`]: manifest(id, extra), [`${at}content/a.json`]: "[]" };
}
