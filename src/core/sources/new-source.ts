/**
 * Creating a source (the sources screen spec's create flow): what the form suggests, what it
 * refuses, and the files it writes. The plugin writes them; nothing here touches Obsidian.
 */

import { SOURCEBOOK_CATEGORIES, type SourcebookCategory } from "../types";
import { MANIFEST_FILE, MANIFEST_FORMAT, MANIFEST_SCHEMA_VERSION } from "./manifest";

/** Where a vault source is made unless the person says otherwise, beside the patch folder. */
export const NEW_SOURCE_FOLDER = "Dragonglass/Sources";
/** The book's file, relative to the source's root. */
export const SOURCEBOOK_FILE = "content/sourcebook.json";

export interface NewSourcebook {
  name: string;
  abbreviation: string;
  ruleset?: string;
  category: SourcebookCategory;
  version?: string;
  license?: string;
  url?: string;
  attribution?: string;
}

export interface NewSource {
  id: string;
  name: string;
  description?: string;
  /** Absent for a source made with no book. The book takes the source's id. */
  book?: NewSourcebook;
}

/** An id from a name: lower case, words joined by `-`, nothing else. */
export function idFromName(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** A book's badge from its name: the initials of its words, or the start of a single word; upper case, at most five letters. */
export function abbreviationFromName(name: string): string {
  const words = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const minor = new Set(["a", "an", "and", "of", "the", "to", "for", "in", "on", "s"]);
  const major = words.filter((w) => !minor.has(w.toLowerCase()));
  const use = major.length ? major : words;
  if (use.length === 1) return use[0].slice(0, 3).toUpperCase();
  return use
    .map((w) => (/^\d+$/.test(w) ? w : w[0]))
    .join("")
    .slice(0, 5)
    .toUpperCase();
}

/** Why an id can't be used, or undefined when it can. `taken` holds the ids of the vault's sources and books. */
export function idProblem(id: string, taken: ReadonlySet<string>): string | undefined {
  const clean = id.trim();
  if (!clean) return "Give it an id";
  if (/[#/]/.test(clean)) return "An id can't contain # or /";
  if (/\s/.test(clean)) return "An id can't contain spaces";
  if (taken.has(clean)) return "That id is taken";
  return undefined;
}

/** Why the form can't be created yet, the first thing to fix; undefined when it can. */
export function newSourceProblem(source: NewSource, taken: ReadonlySet<string>): string | undefined {
  if (!source.name.trim()) return "Give it a name";
  const id = idProblem(source.id, taken);
  if (id) return id;
  if (source.book) {
    if (!source.book.name.trim()) return "Give the book a name";
    if (!source.book.abbreviation.trim()) return "Give the book an abbreviation";
  }
  return undefined;
}

/** The files a new source is made of, by path relative to its root, as they are written. */
export function newSourceFiles(source: NewSource): Record<string, string> {
  const id = source.id.trim();
  const description = source.description?.trim();
  const manifest = {
    format: MANIFEST_FORMAT,
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    id,
    name: source.name.trim() || id,
    ...(description ? { description } : {}),
    sourcebooks: source.book ? [id] : [],
  };
  const files: Record<string, string> = { [MANIFEST_FILE]: json(manifest) };
  if (source.book) {
    const b = source.book;
    const optional = (key: keyof NewSourcebook) => {
      const value = b[key]?.trim();
      return value ? { [key]: value } : {};
    };
    files[SOURCEBOOK_FILE] = json({
      id,
      kind: "sourcebook",
      name: b.name.trim(),
      source: id,
      abbreviation: b.abbreviation.trim(),
      ...optional("ruleset"),
      category: (SOURCEBOOK_CATEGORIES as readonly string[]).includes(b.category) ? b.category : "homebrew",
      ...(description ? { description } : {}),
      ...optional("version"),
      ...optional("license"),
      ...optional("url"),
      ...optional("attribution"),
    });
  }
  return files;
}

function json(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
