/**
 * Writing elements back into a vault or local-path source, for homebrew made through
 * the sources panel rather than by hand in an editor. GitHub and URL sources are
 * fetched, so they stay read-only here — `SourceManager.writeFile` refuses them.
 *
 * An element's home file is whichever file it was loaded from (`originFile`), so an
 * edit never scatters a source's files. A brand-new element has no origin yet, so it
 * lands in `content/<kind>.json`, appended to that file's array (created empty if the
 * file doesn't exist yet).
 */

import type { Element, LocationRef, SourceEntry } from "../core/types";
import { sourceKey, type NewSourcebook } from "../core/sources";
import type { SourceManager, SourceTarget } from "./sources";
import { isWritableSource } from "./sources";

/** What the writers need of a source: where it is. Paths are relative to its discovered folder. */
export type WriteTarget = Pick<SourceTarget, "location" | "dir"> & { name?: string };

/** The file a new element of this kind lands in, absent an origin to keep. */
export function defaultFileFor(kind: string): string {
  const slug = kind.endsWith("s") ? kind : `${kind}s`;
  return `content/${slug}.json`;
}

function idOf(raw: unknown): string | undefined {
  return raw && typeof raw === "object" && typeof (raw as { id?: unknown }).id === "string"
    ? (raw as { id: string }).id
    : undefined;
}

async function readJsonFile(sources: SourceManager, ref: WriteTarget, file: string): Promise<unknown> {
  if (!(await sources.fileExists(ref, file))) return undefined;
  const text = await sources.readFile(ref, file);
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`"${file}" is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function writeJsonFile(sources: SourceManager, ref: WriteTarget, file: string, data: unknown): Promise<void> {
  await sources.writeFile(ref, file, `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * Adds or replaces one element in a writable source. `previousId` covers the rare
 * case an edit changes an element's id — without it the edit would leave the old id
 * behind as a second, orphaned entry.
 */
export async function upsertElement(
  sources: SourceManager,
  ref: WriteTarget,
  element: Element,
  options: { file?: string; previousId?: string } = {},
): Promise<{ file: string }> {
  if (!isWritableSource(ref.location)) throw new Error(`"${ref.name ?? ref.location.location}" is read-only; only a vault folder or a local path source can be edited`);
  const file = options.file ?? defaultFileFor(element.kind);
  const matchId = options.previousId ?? element.id;
  const existing = await readJsonFile(sources, ref, file);

  if (existing === undefined) {
    await writeJsonFile(sources, ref, file, [element]);
  } else if (Array.isArray(existing)) {
    const index = existing.findIndex((raw) => idOf(raw) === matchId);
    const next = index === -1 ? [...existing, element] : existing.map((raw, i) => (i === index ? element : raw));
    await writeJsonFile(sources, ref, file, next);
  } else if (idOf(existing) === matchId) {
    await writeJsonFile(sources, ref, file, element);
  } else {
    throw new Error(`"${file}" holds a single element whose id doesn't match "${matchId}"`);
  }
  return { file };
}

/** Removes one element from a writable source's file by id. */
export async function removeElement(sources: SourceManager, ref: WriteTarget, id: string, file: string): Promise<void> {
  if (!isWritableSource(ref.location)) throw new Error(`"${ref.name ?? ref.location.location}" is read-only; only a vault folder or a local path source can be edited`);
  const existing = await readJsonFile(sources, ref, file);
  if (existing === undefined) return;
  if (Array.isArray(existing)) {
    await writeJsonFile(sources, ref, file, existing.filter((raw) => idOf(raw) !== id));
  } else if (idOf(existing) === id) {
    await writeJsonFile(sources, ref, file, []);
  }
}

export interface NewSourceInput {
  type: "vault" | "path";
  /** The new source's own folder; it becomes a location of its own, with the source at its root. */
  location: string;
  id: string;
  name?: string;
  description?: string;
  /** The source's first sourcebook, which takes its id; absent for a source with no book. */
  book?: NewSourcebook;
}

export interface CreatedSource {
  location: LocationRef;
  entry: SourceEntry;
  target: SourceTarget;
}

/** Scaffolds `dragonglass.json`, an empty `content/` folder and any first sourcebook for a brand-new source, as a location of its own. */
export async function createSource(sources: SourceManager, input: NewSourceInput): Promise<CreatedSource> {
  const location: LocationRef = { type: input.type, location: input.location };
  await sources.createSource({ location, dir: "" }, { id: input.id, name: input.name, description: input.description, book: input.book });
  const key = sourceKey(location, input.id);
  const name = input.name ?? input.id;
  return {
    location,
    entry: { source: key, enabled: true, found: { dir: "", name } },
    target: { key, location, dir: "", sourceId: input.id, name },
  };
}
