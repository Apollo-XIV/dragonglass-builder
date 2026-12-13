/**
 * What the Sources screens show, worked out from the catalog's views. Pure, so it is tested
 * without a view.
 *
 * The list is load order as it stands: the first source is loaded first and wins any id it
 * shares, so the top row wins, exactly as on the Patches screen, with nothing to convert.
 *
 * A source is in at most one state worth a tag, the most pressing first: an error (it loaded,
 * but some entries didn't), missing (it can't be loaded at all), new (found since its location
 * was added), then sharing entries with another source. `isMissing` and `errorCount` are the
 * rules, which the main screen's badges read too.
 */

import type { LocationView, SharedEntries, SourceView } from "../../../core/content/catalog";
import type { LocationRef, LocationType, SourceKey } from "../../../core/types";

export type SourceTagState = "error" | "missing" | "new" | "shared";

export interface SourceTag {
  state: SourceTagState;
  text: string;
}

/** Why a missing source can't be loaded, which decides what its card offers. */
export type MissingReason = "sign-in" | "folder" | "file" | "desktop" | "unknown";

/** A source that can't be loaded: discovery no longer finds it, or it failed outright with nothing to show. */
export function isMissing(source: Pick<SourceView, "missing" | "state" | "elementCount" | "enabled">): boolean {
  return source.missing || (source.enabled && source.state === "error" && source.elementCount === 0);
}

/** How many of a loaded source's entries failed; 0 for a missing one, whose failure is the whole source. */
export function errorCount(source: Pick<SourceView, "missing" | "state" | "elementCount" | "enabled" | "errors">): number {
  return isMissing(source) ? 0 : source.errors.length;
}

const AUTH = /sign in|signed in|password|login|token|401|no access|private/i;

/** Why a source is missing, from where it lives and what reading it said. */
export function missingReason(
  type: LocationType | undefined,
  messages: readonly string[],
  context: { desktop: boolean; auth?: LocationRef["auth"]; signedIn: boolean },
): MissingReason {
  switch (type) {
    case "path":
      return context.desktop ? "folder" : "desktop";
    case "vault":
      return "folder";
    case "zip":
    case "url":
      return "file";
    case "github":
      return (context.auth?.type === "oauth" && !context.signedIn) || messages.some((m) => AUTH.test(m)) ? "sign-in" : "unknown";
    default:
      return "unknown";
  }
}

const MISSING_TEXT: Record<MissingReason, string> = {
  "sign-in": "Missing · sign in to load",
  folder: "Missing · folder not found",
  file: "Missing · file can't be read",
  desktop: "Missing · desktop only",
  unknown: "Missing",
};

export const LOCATION_KINDS: Record<LocationType, string> = {
  github: "GitHub",
  vault: "Vault folder",
  path: "Local path",
  zip: "Zip",
  url: "URL",
};

export interface SourceRow {
  key: SourceKey;
  name: string;
  /** `2014`, `2024 · 2014`. */
  ruleset?: string;
  enabled: boolean;
  /** Where it comes from, short: `owner/repo`, a folder, a file name. */
  where: string;
  /** Its sourcebooks' abbreviations. */
  books: string[];
  tag?: SourceTag;
  missing?: MissingReason;
  errors: number;
  isNew: boolean;
  location?: LocationView;
  /** The folder its manifest is in, from its location's root. */
  dir?: string;
  /** At a character's scope: its switch or its place among the vault's sources differs from the vault's. */
  differs: boolean;
}

export interface LocationRow {
  key: string;
  type: LocationType;
  /** `owner/repo`, the folder path, or the file name. */
  name: string;
  /** `GitHub · pinned v5.2.1 · 2 sources`. */
  meta: string;
  /** The pill beside the row: an update to take, or a sign-in to make. */
  action?: "update" | "sign-in";
  view: LocationView;
  ref?: LocationRef;
}

export interface SourcesView {
  rows: SourceRow[];
  locations: LocationRow[];
  on: number;
  errors: number;
  fresh: number;
  missing: number;
}

export interface SourcesInput {
  sources: readonly SourceView[];
  locations: readonly LocationView[];
  /** The scope's location refs, by `locationKey`: their pins and auth. */
  refs: ReadonlyMap<string, LocationRef>;
  /** At a character's scope: the vault's sources, which a row's dot is measured against. */
  vaultSources?: readonly SourceView[];
  /** A sourcebook's abbreviation, by id. */
  abbreviation: (book: string) => string | undefined;
  shared: (key: SourceKey) => readonly SharedEntries[];
  signedIn: boolean;
  desktop: boolean;
  /** When each location has held what it holds since, ISO, by `locationKey`. */
  since?: (key: string) => string | undefined;
}

export function sourcesView(input: SourcesInput): SourcesView {
  const locations = new Map(input.locations.map((l) => [l.key, l]));
  const vault = input.vaultSources ? new Map(input.vaultSources.map((s, i) => [s.key, { s, i }])) : undefined;
  const vaultPlaces = input.vaultSources ? places(input.vaultSources.map((s) => s.key)) : undefined;
  const ownPlaces = places(input.sources.map((s) => s.key).filter((k) => vault?.has(k) !== false));

  const rows = input.sources.map((s): SourceRow => {
    const location = locations.get(s.location);
    const ref = input.refs.get(s.location);
    const missing = isMissing(s)
      ? missingReason(location?.type, [...s.errors.map((d) => d.message), ...(location?.errors ?? [])], { desktop: input.desktop, auth: ref?.auth, signedIn: input.signedIn })
      : undefined;
    const errors = errorCount(s);
    const theirs = vault?.get(s.key);
    return {
      key: s.key,
      name: s.name,
      ...(s.rulesetBadge ? { ruleset: s.rulesetBadge } : {}),
      enabled: s.enabled,
      where: location ? shortName(location.type, location.location) : s.location,
      books: s.sourcebooks.map((b) => input.abbreviation(b) ?? b),
      ...(missing ? { missing } : {}),
      errors,
      isNew: s.isNew,
      ...(location ? { location } : {}),
      ...(s.dir !== undefined ? { dir: s.dir } : {}),
      differs: !!vault && (!theirs || theirs.s.enabled !== s.enabled || vaultPlaces?.get(s.key) !== ownPlaces.get(s.key)),
      ...withTag(tagFor(s, { missing, errors, ref }, input.shared(s.key))),
    };
  });

  const locationRows = input.locations.map((l): LocationRow => {
    const ref = input.refs.get(l.key);
    const mine = rows.filter((r) => r.location?.key === l.key);
    const signIn = l.type === "github" && (mine.some((r) => r.missing === "sign-in") || (!!ref?.auth && l.errors.some((e) => AUTH.test(e) && !e.startsWith("can't check"))));
    const count = l.sources.length;
    const action = l.updateAvailable ? "update" : signIn ? "sign-in" : undefined;
    return {
      key: l.key,
      type: l.type,
      name: shortName(l.type, l.location),
      meta: [LOCATION_KINDS[l.type], locationState(l, ref, { signIn, desktop: input.desktop, since: input.since?.(l.key) }), `${count} ${count === 1 ? "source" : "sources"}`].join(" · "),
      ...(action ? { action } : {}),
      view: l,
      ...(ref ? { ref } : {}),
    };
  });

  return {
    rows,
    locations: locationRows,
    on: rows.filter((r) => r.enabled).length,
    errors: rows.filter((r) => r.errors > 0).length,
    fresh: rows.filter((r) => r.isNew).length,
    missing: rows.filter((r) => r.missing).length,
  };
}

function withTag(tag: SourceTag | undefined): { tag?: SourceTag } {
  return tag ? { tag } : {};
}

/** A row's one tag, the most pressing state first. */
function tagFor(s: SourceView, state: { missing?: MissingReason; errors: number; ref?: LocationRef }, shared: readonly SharedEntries[]): SourceTag | undefined {
  if (state.errors > 0) return { state: "error", text: `${entriesLabel(state.errors)} failed to load` };
  if (state.missing) return { state: "missing", text: MISSING_TEXT[state.missing] };
  if (s.isNew) return { state: "new", text: newText(state.ref) };
  return sharedTag(shared);
}

/** "New in 5.2.2" for a release, "New · found in folder" for a live folder. */
export function newText(ref: Pick<LocationRef, "type" | "pin"> | undefined): string {
  if (ref?.type === "github" && ref.pin) return `New in ${ref.pin}`;
  if (ref?.type === "vault" || ref?.type === "path") return "New · found in folder";
  return "New";
}

/** "6 entries won by House Content", or "Wins 6 shared entries"; losing is said first, since it is what changes what you get. */
export function sharedTag(shared: readonly SharedEntries[]): SourceTag | undefined {
  const lost = shared.filter((s) => !s.wins);
  const lostCount = lost.reduce((n, s) => n + s.entries.length, 0);
  if (lostCount) {
    const by = new Set(lost.map((s) => s.with.key)).size === 1 ? lost[0].with.name : `${new Set(lost.map((s) => s.with.key)).size} sources`;
    return { state: "shared", text: `${entriesLabel(lostCount)} won by ${by}` };
  }
  const won = shared.reduce((n, s) => n + (s.wins ? s.entries.length : 0), 0);
  return won ? { state: "shared", text: `Wins ${won} shared ${won === 1 ? "entry" : "entries"}` } : undefined;
}

function locationState(l: LocationView, ref: LocationRef | undefined, context: { signIn: boolean; desktop: boolean; since?: string }): string {
  switch (l.type) {
    case "github":
      if (context.signIn) return "private";
      return l.pin ? `pinned ${l.pin}` : "follows its default branch";
    case "vault":
      return "live";
    case "path":
      return context.desktop ? "live" : "desktop only";
    case "zip":
      return context.since ? `added ${shortDate(context.since)}` : "snapshot";
    case "url":
      return context.since ? `downloaded ${shortDate(context.since)}` : "downloaded";
  }
  void ref;
}

/** What a location is called in a row: `owner/repo`, the folder, or a file's name. */
export function shortName(type: LocationType, location: string): string {
  if (type === "zip" || type === "url") return location.split(/[?#]/)[0].split("/").filter(Boolean).pop() ?? location;
  return location;
}

/** "3 Nov", or "3 Nov 2025" outside this year. */
export function shortDate(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}) });
}

/** "1 entry", "6 entries". */
export function entriesLabel(n: number): string {
  return `${n} ${n === 1 ? "entry" : "entries"}`;
}

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

/** Each key's place in a list, by key. */
function places(keys: readonly SourceKey[]): Map<SourceKey, number> {
  return new Map(keys.map((k, i) => [k, i]));
}

/** The keys in the screen's order after moving the one at `index` by `delta`; unchanged when it can't move. */
export function moveKey(keys: readonly SourceKey[], index: number, delta: -1 | 1): SourceKey[] {
  const to = index + delta;
  if (index < 0 || to < 0 || to >= keys.length) return [...keys];
  const next = [...keys];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/**
 * What an update would change, from the sources the location holds now and the ones a read at
 * the new version found: "Updates SRD 5.2. Adds SRD Monsters, which arrives turned off."
 */
export function updateSummary(current: readonly { id: string; name: string }[], next: readonly { id: string; name: string }[]): string {
  const now = new Set(current.map((s) => s.id));
  const then = new Set(next.map((s) => s.id));
  const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);
  const updated = next.filter((s) => now.has(s.id)).map((s) => s.name);
  const added = next.filter((s) => !now.has(s.id)).map((s) => s.name);
  const removed = current.filter((s) => !then.has(s.id)).map((s) => s.name);
  return [
    updated.length ? `Updates ${list(updated)}.` : "",
    added.length === 1 ? `Adds a new source, ${added[0]}, which arrives turned off.` : added.length ? `Adds ${list(added)}, which arrive turned off.` : "",
    removed.length ? `${list(removed)} ${removed.length === 1 ? "is" : "are"} no longer in it, and will show as missing.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

// -- the add flow ---------------------------------------------------------------

/** What the add flow's link field makes of what has been typed: a location to look in, or why not. */
export type LinkCheck = { location: LocationRef } | { error: string } | undefined;

/**
 * The link field takes a GitHub repo (or its URL) or a link to a file to download; a folder or
 * a zip on this device is chosen with the buttons under it instead.
 */
export function checkLink(parsed: LocationRef | undefined, text: string): LinkCheck {
  if (!text.trim()) return undefined;
  if (parsed?.type === "github") return { location: parsed };
  if (parsed?.type === "url" || (parsed?.type === "zip" && /^https?:\/\//i.test(parsed.location))) return { location: parsed };
  return { error: "Paste a GitHub repo (owner/repo, or its link) or a link starting with https://" };
}

/** The add button's words. */
export function addLabel(picked: number, addable: number): string {
  if (addable === 0) return "Nothing new to add";
  if (picked === 0) return "Pick at least one";
  return `Add ${picked} ${picked === 1 ? "source" : "sources"}`;
}
