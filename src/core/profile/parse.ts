/**
 * Reading a `.5etable` file (spec §6).
 *
 * As with patches, a file-level problem (not JSON, wrong format, a schema version we don't
 * know) means no profile. Anything smaller degrades: a malformed location, source entry or
 * embedded patch is dropped with an error naming it, a stray `auth` is stripped with a
 * warning, and the rest of the profile still reads.
 */

import type { SourceFilter } from "../content/source-filter";
import { parsePatchObject } from "../patch";
import type { Diagnostic, LocationType } from "../types";
import {
  PROFILE_FORMAT,
  PROFILE_SCHEMA_VERSION,
  type ProfileLocation,
  type ProfilePatch,
  type ProfileSource,
  type TableProfile,
} from "./types";

export interface ParsedProfile {
  profile?: TableProfile;
  diagnostics: Diagnostic[];
}

// Profile problems reuse the validator's general code, as patch problems do.
const CODE: Diagnostic["code"] = "invalid-element";
const LOCATION_TYPES: readonly LocationType[] = ["github", "vault", "path", "url", "zip"];
export const UNTITLED_PROFILE = "Untitled table";

export function parseProfile(text: string): ParsedProfile {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { diagnostics: [error(`not valid JSON: ${(e as Error).message}`)] };
  }
  return parseProfileObject(raw);
}

/** The same, for a profile already read as JSON. */
export function parseProfileObject(raw: unknown): ParsedProfile {
  if (!isObject(raw)) return { diagnostics: [error("a table profile must be a JSON object")] };
  if (raw.format !== PROFILE_FORMAT)
    return { diagnostics: [error(`"format" must be "${PROFILE_FORMAT}", not ${JSON.stringify(raw.format)}`, "format")] };
  if (typeof raw.schemaVersion !== "number" || !Number.isInteger(raw.schemaVersion) || raw.schemaVersion < 1)
    return { diagnostics: [error(`"schemaVersion" must be a positive integer`, "schemaVersion")] };
  if (raw.schemaVersion > PROFILE_SCHEMA_VERSION)
    return {
      diagnostics: [error(`schema version ${raw.schemaVersion} is newer than this plugin reads (${PROFILE_SCHEMA_VERSION})`, "schemaVersion")],
    };

  const diagnostics: Diagnostic[] = [];
  let name = UNTITLED_PROFILE;
  if (typeof raw.name === "string" && raw.name.trim()) name = raw.name;
  else diagnostics.push(warning(`"name" should be a non-empty string; called "${UNTITLED_PROFILE}"`, "name"));
  if (raw.description !== undefined && typeof raw.description !== "string")
    diagnostics.push(warning(`"description" must be a string; ignored`, "description"));

  const locations = list(raw, "locations", diagnostics)
    .map((l, i) => location(l, `locations[${i}]`, diagnostics))
    .filter((l): l is ProfileLocation => !!l);
  const sources = list(raw, "sources", diagnostics)
    .map((s, i) => source(s, `sources[${i}]`, diagnostics))
    .filter((s): s is ProfileSource => !!s);
  const patches = list(raw, "patches", diagnostics)
    .map((p, i) => patch(p, `patches[${i}]`, diagnostics))
    .filter((p): p is ProfilePatch => !!p);
  const sourcebookFilter = raw.sourcebookFilter === undefined ? undefined : filter(raw.sourcebookFilter, diagnostics);

  const profile: TableProfile = {
    format: PROFILE_FORMAT,
    schemaVersion: raw.schemaVersion,
    name,
    ...(typeof raw.description === "string" ? { description: raw.description } : {}),
    locations,
    sources,
    patches,
    ...(sourcebookFilter ? { sourcebookFilter } : {}),
  };
  return { profile, diagnostics };
}

function list(raw: Record<string, unknown>, field: string, diagnostics: Diagnostic[]): unknown[] {
  const value = raw[field];
  if (value === undefined) return [];
  if (Array.isArray(value)) return value;
  diagnostics.push(error(`"${field}" must be an array; ignored`, field));
  return [];
}

function location(raw: unknown, path: string, diagnostics: Diagnostic[]): ProfileLocation | undefined {
  if (!isObject(raw) || !LOCATION_TYPES.includes(raw.type as LocationType) || typeof raw.location !== "string" || !raw.location.trim()) {
    diagnostics.push(error(`a location needs a "type" (${LOCATION_TYPES.join(", ")}) and a "location"; dropped`, path));
    return undefined;
  }
  if (raw.auth !== undefined) diagnostics.push(warning(`a profile never carries "auth"; stripped`, `${path}.auth`));
  if (raw.pin !== undefined && typeof raw.pin !== "string") diagnostics.push(warning(`"pin" must be a string; ignored`, `${path}.pin`));
  return { type: raw.type as LocationType, location: raw.location, ...(typeof raw.pin === "string" ? { pin: raw.pin } : {}) };
}

function source(raw: unknown, path: string, diagnostics: Diagnostic[]): ProfileSource | undefined {
  if (!isObject(raw) || typeof raw.source !== "string" || !raw.source) {
    diagnostics.push(error(`a source entry needs a "source" key; dropped`, path));
    return undefined;
  }
  const out: ProfileSource = { source: raw.source, enabled: raw.enabled !== false };
  if (typeof raw.enabled !== "boolean") diagnostics.push(warning(`"enabled" must be true or false; taken as ${out.enabled}`, `${path}.enabled`));
  if (raw.patches !== undefined) {
    if (isObject(raw.patches) && Object.values(raw.patches).every((v) => typeof v === "boolean"))
      out.patches = { ...(raw.patches as Record<string, boolean>) };
    else diagnostics.push(warning(`"patches" must map patch files to true or false; ignored`, `${path}.patches`));
  }
  if (isObject(raw.found) && typeof raw.found.dir === "string")
    out.found = { dir: raw.found.dir, ...(typeof raw.found.name === "string" ? { name: raw.found.name } : {}) };
  return out;
}

function patch(raw: unknown, path: string, diagnostics: Diagnostic[]): ProfilePatch | undefined {
  if (!isObject(raw) || raw.embedded === undefined) {
    diagnostics.push(error(`a patch entry needs an "embedded" patch; dropped`, path));
    return undefined;
  }
  const parsed = parsePatchObject(raw.embedded);
  for (const d of parsed.diagnostics) diagnostics.push({ ...d, path: d.path ? `${path}.embedded.${d.path}` : `${path}.embedded` });
  if (!parsed.patch) {
    diagnostics.push(error(`the embedded patch could not be read; dropped`, path));
    return undefined;
  }
  return {
    embedded: parsed.patch,
    ...(raw.enabled === false ? { enabled: false } : {}),
    ...(typeof raw.file === "string" && raw.file ? { file: raw.file } : {}),
  };
}

function filter(raw: unknown, diagnostics: Diagnostic[]): SourceFilter | undefined {
  if (!isObject(raw)) {
    diagnostics.push(error(`"sourcebookFilter" must be an object; ignored`, "sourcebookFilter"));
    return undefined;
  }
  const out: SourceFilter = {};
  for (const [key, mode] of Object.entries(raw)) {
    if (mode === "include" || mode === "exclude") out[key] = mode;
    else diagnostics.push(warning(`"${key}" must be "include" or "exclude"; ignored`, `sourcebookFilter.${key}`));
  }
  return out;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function error(message: string, path?: string): Diagnostic {
  return { severity: "error", code: CODE, message, path };
}
function warning(message: string, path?: string): Diagnostic {
  return { severity: "warning", code: CODE, message, path };
}
