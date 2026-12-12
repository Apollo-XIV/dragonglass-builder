/**
 * Source keys and the "add a location" field.
 *
 * A source is known by `${type}:${normalised location}#${manifest id}` (`SourceKey`). The
 * location is normalised so that the same place typed two ways is one source, and its toggles
 * survive the user pasting a URL where they once typed `owner/repo`. The pin is left out, so
 * moving a GitHub location to a new tag keeps every toggle. Per type:
 *
 * - **github**: `owner/repo`, lowercased (GitHub's names are case-insensitive), with any
 *   `https://github.com/` prefix, `.git` suffix, trailing slashes and `/tree/...` tail removed.
 * - **vault**: Obsidian's `normalizePath` rules: `/` separators, no repeated, leading or
 *   trailing slash, no `.` segments, NFC. The vault root is `/`. Case is kept.
 * - **path**: `/` separators, no repeated or trailing slash, `.` and `..` segments resolved,
 *   a Windows drive letter upper-cased, a UNC `//` prefix kept. Case is kept: a case-insensitive
 *   disk can't be detected from here, and two spellings only cost a duplicate entry.
 * - **url**: trimmed, nothing else. A URL's meaning is its server's business.
 * - **zip**: a zip's location is a file in the vault, outside it, or at a URL: a URL is
 *   trimmed, an absolute location is normalised as a path, and any other as a vault path. Its content hash is its
 *   identity for caching (spec §4.6), not part of its key: a new copy of the same file is the
 *   same source.
 */

import type { LocationRef, LocationType, SourceKey } from "../types";

/** The location's own part of every source key in it: `${type}:${normalised location}`. */
/**
 * Whether a location's files can be written back to: a vault folder or a local path. The
 * rest — a GitHub repo, a URL, a zip — are fetched or packed, so what they hold is read-only.
 */
export function isWritableLocation(location: Pick<LocationRef, "type">): boolean {
  return location.type === "vault" || location.type === "path";
}

export function locationKey(location: Pick<LocationRef, "type" | "location">): string {
  return `${location.type}:${normaliseLocation(location.type, location.location)}`;
}

/** The pin is not part of it; see the module comment for each type's normalisation. */
export function sourceKey(location: Pick<LocationRef, "type" | "location">, manifestId: string): SourceKey {
  return `${locationKey(location)}#${manifestId}`;
}

/**
 * A key back into its parts. The id is after the last `#`, which is safe because a manifest id
 * may not contain one (`parseSourceManifest` refuses it); a URL's own `#` stays in the location.
 */
export function parseSourceKey(key: SourceKey): { type: LocationType; location: string; id: string } | undefined {
  const colon = key.indexOf(":");
  const hash = key.lastIndexOf("#");
  if (colon < 0 || hash < colon) return undefined;
  const type = key.slice(0, colon);
  if (!isLocationType(type)) return undefined;
  return { type, location: key.slice(colon + 1, hash), id: key.slice(hash + 1) };
}

/** Whether a source key belongs to a location: the test reconciliation uses to find a location's entries. */
export function inLocation(key: SourceKey, location: Pick<LocationRef, "type" | "location">): boolean {
  const prefix = `${locationKey(location)}#`;
  return key.startsWith(prefix) && !key.slice(prefix.length).includes("#");
}

export function normaliseLocation(type: LocationType, location: string): string {
  switch (type) {
    case "github":
      return normaliseGithub(location);
    case "vault":
      return normaliseVaultPath(location);
    case "path":
      return normaliseLocalPath(location);
    case "url":
      return location.trim();
    case "zip":
      if (/^https?:\/\//i.test(location.trim())) return location.trim();
      return isAbsolutePath(location.trim()) ? normaliseLocalPath(location) : normaliseVaultPath(location);
  }
}

/** For messages: `owner/repo@v1`, or the location as stored. */
export function describeLocation(location: Pick<LocationRef, "type" | "location" | "pin">): string {
  return location.type === "github" && location.pin ? `${location.location}@${location.pin}` : location.location;
}

/** What Obsidian's `normalizePath` does, so a key made here matches a path the plugin got from the vault. */
export function normaliseVaultPath(path: string): string {
  const segments = path
    .trim()
    .replace(/ | /g, " ")
    .replace(/\\/g, "/")
    .split("/")
    .filter((s) => s && s !== ".");
  return segments.length ? segments.join("/").normalize("NFC") : "/";
}

function normaliseLocalPath(path: string): string {
  let rest = path.trim().replace(/\\/g, "/");
  let prefix = "";
  const drive = /^([A-Za-z]):(\/|$)/.exec(rest);
  if (rest.startsWith("//")) {
    prefix = "//";
    rest = rest.slice(2);
  } else if (drive) {
    prefix = `${drive[1].toUpperCase()}:/`;
    rest = rest.slice(2);
  } else if (rest.startsWith("/")) prefix = "/";
  const absolute = prefix !== "";
  const out: string[] = [];
  for (const segment of rest.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === ".." && out.length && out[out.length - 1] !== "..") out.pop();
    else if (segment !== ".." || !absolute) out.push(segment);
  }
  return prefix + out.join("/") || ".";
}

function normaliseGithub(location: string): string {
  const parsed = parseGithub(location.trim());
  return (parsed ? parsed.location : location.trim().replace(/\/+$/, "")).toLowerCase();
}

/** `https://github.com/o/r`, `github.com/o/r.git`, `/tree/<ref>/...`, `/blob/<ref>/...`, `/releases/tag/<tag>`, `/commit/<sha>`. */
const GITHUB_URL =
  /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s?#]+)\/([^/\s?#]+?)(?:\.git)?(?:\/(?:tree|blob|commit|releases\/tag)\/([^/?#]+)[^?#]*)?\/*(?:[?#].*)?$/i;
/** `owner/repo` or `owner/repo@pin`. An owner is letters, digits and hyphens; a repo may have dots too. */
const GITHUB_SHORT = /^([\w-]+)\/([\w.-]+?)(?:\.git)?(?:@([^\s/@]+))?\/*$/;

function parseGithub(text: string): { location: string; pin?: string } | undefined {
  const url = GITHUB_URL.exec(text);
  if (url) return { location: `${url[1]}/${url[2]}`, ...(url[3] ? { pin: decode(url[3]) } : {}) };
  const short = GITHUB_SHORT.exec(text);
  if (short && !/\.(json|zip)$/i.test(short[2])) return { location: `${short[1]}/${short[2]}`, ...(short[3] ? { pin: short[3] } : {}) };
  return undefined;
}

/**
 * What a user types or pastes into the "add a location" field, as a location. Replaces
 * the old `parseSourceInput`, minus its folder: a `/tree/<ref>/<dir>` URL
 * keeps `<ref>` as the pin and drops the folder, because discovery finds every source in the
 * repo anyway. The first segment after `tree/` is always the pin; a branch with a `/` in its
 * name can't be read from a URL.
 *
 * Read in this order: a GitHub URL; `owner/repo` or `owner/repo@tag`; a link to a `.zip`, which
 * is downloaded; any other `http(s)` URL, which is a single bundle file; a path ending `.zip`; an
 * absolute path (desktop only); and otherwise a vault folder. A two-segment vault folder (`Rules/homebrew`) reads as a GitHub
 * repo, as it always has; pass `type` when the UI already knows which kind the user means.
 */
export function parseLocationInput(input: string, type?: LocationType): LocationRef | undefined {
  const text = input.trim().replace(/^(["'])(.*)\1$/, "$2").trim();
  if (!text) return undefined;

  if (type && type !== "github") return { type, location: text };
  const github = parseGithub(text);
  if (github) return { type: "github", ...github };
  if (type === "github") return { type, location: text.replace(/\/+$/, "") };

  if (/^https?:\/\//i.test(text)) return { type: /\.zip(?:[?#]|$)/i.test(text) ? "zip" : "url", location: text };
  if (/\.zip$/i.test(text)) return { type: "zip", location: text };
  return { type: isAbsolutePath(text) ? "path" : "vault", location: text };
}

/** A leading `/` or `\`, a drive letter, or a UNC `\\`: outside the vault. */
export function isAbsolutePath(text: string): boolean {
  return text.startsWith("/") || text.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(text);
}

function isLocationType(type: string): type is LocationType {
  return type === "github" || type === "vault" || type === "path" || type === "url" || type === "zip";
}

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
