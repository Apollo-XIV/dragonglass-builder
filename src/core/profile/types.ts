/**
 * Table profiles: the `.5etable` format (docs/specs/sources-rework-spec.md §6). A profile is a
 * whole sources configuration a DM can send to players: locations, source and shipped-patch
 * toggles, the sourcebook allow-list, and local patches carried inside it.
 *
 * What a profile never holds: `auth` (a credential reference is per device, and a profile is
 * made to be shared), and anything discovery caches beyond where a source was found.
 */

import type { SourceFilter } from "../content/source-filter";
import type { Patch } from "../patch";
import type { LocationRef, SourceEntry, SourcesFileV2 } from "../types";

/** `sources.5e` at character scope. Aliased here so its coming rename to `SourcesFile` is a one-line change. */
export type SourcesFile = SourcesFileV2;

export const PROFILE_FORMAT = "dragonglass-table";
export const PROFILE_SCHEMA_VERSION = 1;
export const PROFILE_EXTENSION = "5etable";

/** A location as a profile carries it: never with `auth`. */
export type ProfileLocation = Omit<LocationRef, "auth">;

/** A source entry as a profile carries it: `found` keeps only where the source was found and its name. */
export type ProfileSource = Omit<SourceEntry, "found"> & { found?: { dir: string; name?: string } };

/** A local patch, carried whole. */
export interface ProfilePatch {
  embedded: Patch;
  /** Absent means on. A profile built with disabled patches included carries them `false`, and they import switched off. */
  enabled?: boolean;
  /** The file's name where it was built, without folder or extension: a hint for naming it on import. */
  file?: string;
}

export interface TableProfile {
  format: typeof PROFILE_FORMAT;
  schemaVersion: number;
  name: string;
  description?: string;
  locations: ProfileLocation[];
  /** Load order: the first source wins, as everywhere. */
  sources: ProfileSource[];
  /** Apply order: a later patch lands on top. */
  patches: ProfilePatch[];
  /** Absent when the scope it was built from had no opinion; importing it then leaves the current filter alone. */
  sourcebookFilter?: SourceFilter;
}
