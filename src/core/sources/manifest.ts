/**
 * `dragonglass.json`, the manifest that makes a folder a source (spec §4.1).
 *
 * The `format` field is what lets discovery walk a whole repo or vault: any project may have
 * a `dragonglass.json` of its own, and only one that says `"format": "dragonglass-source"`
 * is ours. Past that check the parser degrades rather than rejects: a bad patch entry is
 * dropped with a warning and the rest of the source still loads. Only a manifest with no
 * usable `id` is refused, because the id is the source's identity.
 */

import type { Diagnostic } from "../types";

export const MANIFEST_FILE = "dragonglass.json";
export const MANIFEST_FORMAT = "dragonglass-source";
/** The manifest version this code reads. Another version is read anyway, with a warning. */
export const MANIFEST_SCHEMA_VERSION = 2;

export interface ManifestPatch {
  /** Relative to the source root, `/`-separated. */
  file: string;
  name: string;
  description?: string;
  /** Enabled unless the user says otherwise. Absent in the file means `true`. */
  default: boolean;
  /** Always on and can't be toggled; `default` and `group` don't apply to it. */
  locked: boolean;
  /** At most one patch of a group is enabled; none is allowed. */
  group?: string;
}

export interface Manifest {
  format: typeof MANIFEST_FORMAT;
  schemaVersion: number;
  id: string;
  /** The display name everywhere the source is shown. Falls back to the id. */
  name: string;
  description?: string;
  /** Sourcebook element ids this source provides, for display before loading. */
  sourcebooks: string[];
  /** Shipped patches, in apply order. */
  patches: ManifestPatch[];
}

export type ManifestResult =
  | { manifest: Manifest; diagnostics: Diagnostic[] }
  /** Not a source: unreadable, not ours, or without an id. `diagnostics` says which. */
  | { manifest?: undefined; diagnostics: Diagnostic[] };

/**
 * Parses a manifest's text. `where` names it in diagnostics: the manifest's path in its
 * location, say, or the location and folder together.
 */
export function parseSourceManifest(text: string, where: string = MANIFEST_FILE): ManifestResult {
  const diagnostics: Diagnostic[] = [];
  const report = (severity: "error" | "warning", message: string, path?: string) =>
    diagnostics.push({ severity, code: "invalid-element", message: `${where}: ${message}`, subject: where, file: where, ...(path ? { path } : {}) });

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    report("error", `not valid JSON (${e instanceof Error ? e.message : String(e)})`);
    return { diagnostics };
  }
  if (!isRecord(raw)) {
    report("error", "not a JSON object");
    return { diagnostics };
  }
  if (raw.format !== MANIFEST_FORMAT) {
    // A warning, not an error: it is most likely someone else's file that shares the name.
    report("warning", `no "format": "${MANIFEST_FORMAT}", so it is not read as a Dragonglass source`, "format");
    return { diagnostics };
  }

  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  if (!id) {
    report("error", "has no id, and a source is known by its id", "id");
    return { diagnostics };
  }
  if (/[#/]/.test(id)) {
    // The id ends a source key after a `#`, and a patch toggle's key is `${key}/${file}`:
    // either character in the id would make those ambiguous.
    report("error", `id "${id}" contains "#" or "/"`, "id");
    return { diagnostics };
  }

  let schemaVersion = MANIFEST_SCHEMA_VERSION;
  if (raw.schemaVersion === undefined) report("warning", `has no schemaVersion; read as ${MANIFEST_SCHEMA_VERSION}`, "schemaVersion");
  else if (typeof raw.schemaVersion !== "number") report("warning", "schemaVersion is not a number", "schemaVersion");
  else {
    schemaVersion = raw.schemaVersion;
    if (schemaVersion !== MANIFEST_SCHEMA_VERSION)
      report("warning", `schemaVersion ${schemaVersion}; this plugin reads ${MANIFEST_SCHEMA_VERSION}, so some of it may be missed`, "schemaVersion");
  }

  let name = id;
  if (typeof raw.name === "string" && raw.name.trim()) name = raw.name.trim();
  else report("warning", `has no name; shown as "${id}"`, "name");

  const description = typeof raw.description === "string" && raw.description.trim() ? raw.description : undefined;
  if (raw.description !== undefined && typeof raw.description !== "string") report("warning", "description is not a string", "description");

  let sourcebooks: string[] = [];
  if (Array.isArray(raw.sourcebooks)) {
    sourcebooks = raw.sourcebooks.filter((s): s is string => typeof s === "string" && !!s);
    if (sourcebooks.length !== raw.sourcebooks.length) report("warning", "sourcebooks holds something other than ids; skipped", "sourcebooks");
  } else if (raw.sourcebooks !== undefined) report("warning", "sourcebooks is not a list", "sourcebooks");

  const patches: ManifestPatch[] = [];
  if (Array.isArray(raw.patches)) {
    const seen = new Set<string>();
    raw.patches.forEach((entry, i) => {
      const at = `patches.${i}`;
      if (!isRecord(entry) || typeof entry.file !== "string") return report("warning", `${at} has no file; skipped`, at);
      const file = patchFile(entry.file);
      if (!file) return report("warning", `${at}: "${entry.file}" is not a path inside the source; skipped`, `${at}.file`);
      if (seen.has(file)) return report("warning", `${at}: "${file}" is listed twice; the first is kept`, `${at}.file`);
      seen.add(file);
      const patch: ManifestPatch = {
        file,
        name: typeof entry.name === "string" && entry.name.trim() ? entry.name.trim() : basename(file),
        default: entry.default === undefined ? true : entry.default === true,
        locked: entry.locked === true,
      };
      if (typeof entry.name !== "string" || !entry.name.trim()) report("warning", `${at} has no name; shown as "${patch.name}"`, `${at}.name`);
      if (entry.default !== undefined && typeof entry.default !== "boolean") {
        patch.default = true;
        report("warning", `${at}: default is not true or false; read as true`, `${at}.default`);
      }
      if (entry.locked !== undefined && typeof entry.locked !== "boolean") report("warning", `${at}: locked is not true or false; read as false`, `${at}.locked`);
      if (typeof entry.description === "string" && entry.description) patch.description = entry.description;
      if (typeof entry.group === "string" && entry.group) patch.group = entry.group;
      else if (entry.group !== undefined) report("warning", `${at}: group is not a name; ignored`, `${at}.group`);
      patches.push(patch);
    });
  } else if (raw.patches !== undefined) report("warning", "patches is not a list", "patches");

  // Two defaults in one group can't both be honoured; patch-toggles keeps the first.
  const defaulted = new Map<string, string>();
  for (const p of patches) {
    if (!p.group || p.locked || !p.default) continue;
    const first = defaulted.get(p.group);
    if (first) report("warning", `group "${p.group}" has more than one patch on by default; only "${first}" starts on`, "patches");
    else defaulted.set(p.group, p.file);
  }

  return {
    manifest: { format: MANIFEST_FORMAT, schemaVersion, id, name, ...(description ? { description } : {}), sourcebooks, patches },
    diagnostics,
  };
}

/** `/`-separated and relative, or undefined when it would leave the source (absolute, or a `..`). */
function patchFile(raw: string): string | undefined {
  const slashed = raw.trim().replace(/\\/g, "/");
  if (/^\/|^[A-Za-z]:/.test(slashed)) return undefined;
  const segments = slashed.split("/").filter((s) => s && s !== ".");
  if (!segments.length || segments.includes("..")) return undefined;
  return segments.join("/");
}

function basename(path: string): string {
  return path.split("/").pop()!.replace(/\.5epatch$/i, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
