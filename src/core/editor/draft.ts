/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * The content editor prototype's draft page: a subclass and the subclass-feature elements it
 * owns, held as plain JSON (docs/specs/content-editor-prototype-spec.md §4). Every lens and every
 * embedded editor is a view of this one structure, and every change to it is a function here,
 * so the view only calls them.
 */

import type { Element, Grant, LevelEntry, SourceKey } from "../types";
import { sameValue } from "../patch/hash";
import { CHILD_KIND, NEW_FEATURE_NAME, ROOT_KIND, childTags, classKeyOf, lastSegment, rootTags } from "./templates";

export type Lens = "text" | "fields" | "json";

export interface DraftSection {
  /** The full element, the single source of truth. */
  element: Element;
  /** As last saved or loaded; absent for a new element. */
  baseline?: Element;
  /** Source-relative file it came from. */
  file?: string;
  /** View state only, never saved. */
  lens: Lens;
  /** Stable for the section's life, unlike its id, which follows its name until the first save: the view's key. */
  uid: string;
}

export interface DraftPage {
  draftId: string;
  /** The writable source it saves to. */
  sourceKey: SourceKey;
  /** The subclass. */
  root: DraftSection;
  /** Owned subclass-feature elements, in creation order. */
  children: DraftSection[];
  /** Owned elements deleted since the last save. */
  removed: { id: string; file: string }[];
  updatedAt: number;
}

// -- ids ---------------------------------------------------------------------

/** Lowercases, turns spaces into hyphens and drops anything outside `a-z`, `0-9` and `-`. */
export function slug(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-|-$/g, "");
}

/** `base`, or `base-2`, `base-3`... whichever is first not in `taken`. */
export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** The namespace of an id: everything before its first colon. */
export function namespaceOf(id: string): string {
  const at = id.indexOf(":");
  return at === -1 ? id : id.slice(0, at);
}

/** The root's owner segment, which names its children's ids and tags. */
export function ownerOf(page: Pick<DraftPage, "root">): string {
  return lastSegment(page.root.element.id);
}

function rootIdFor(ns: string, name: string, taken: ReadonlySet<string>): string {
  return uniqueId(`${ns}:subclass:${slug(name) || "subclass"}`, taken);
}

function childIdFor(ns: string, owner: string, name: string, taken: ReadonlySet<string>): string {
  return uniqueId(`${ns}:${owner}:${slug(name) || "feature"}`, taken);
}

// -- grants and levels ---------------------------------------------------------

export function grantId(grant: Grant): string {
  return typeof grant === "string" ? grant : grant.id;
}

/** Every `levels.<n>` entry's grants, by level, ascending. */
function levelGrants(root: Element): [number, Grant[]][] {
  return Object.entries(root.levels ?? {})
    .map(([level, entry]) => [Number(level), entry?.grants ?? []] as [number, Grant[]])
    .filter(([level]) => Number.isFinite(level))
    .sort((a, b) => a[0] - b[0]);
}

/** The level whose grants name `id`, or undefined. */
export function levelOf(root: Element, id: string): number | undefined {
  return levelGrants(root).find(([, grants]) => grants.some((g) => grantId(g) === id))?.[0];
}

function withLevels(root: Element, levels: Record<string, LevelEntry>): Element {
  const next = { ...root };
  if (Object.keys(levels).length) next.levels = levels;
  else delete next.levels;
  return next;
}

/** Takes `id` out of every `levels.<n>.grants`, deleting an entry it leaves empty, and returns the grant as it was. */
function takeGrant(root: Element, id: string): { root: Element; grant?: Grant } {
  let taken: Grant | undefined;
  const levels: Record<string, LevelEntry> = {};
  for (const [level, entry] of Object.entries(root.levels ?? {})) {
    const grants = entry?.grants;
    if (!grants?.some((g) => grantId(g) === id)) {
      levels[level] = entry;
      continue;
    }
    taken ??= grants.find((g) => grantId(g) === id);
    const rest = grants.filter((g) => grantId(g) !== id);
    const next: LevelEntry = { ...entry };
    if (rest.length) next.grants = rest;
    else delete next.grants;
    if (Object.keys(next).length) levels[level] = next;
  }
  return { root: withLevels(root, levels), grant: taken };
}

function putGrant(root: Element, level: number, grant: Grant): Element {
  const key = String(level);
  const entry = root.levels?.[key] ?? {};
  return withLevels(root, { ...(root.levels ?? {}), [key]: { ...entry, grants: [...(entry.grants ?? []), grant] } });
}

function renameGrant(root: Element, from: string, to: string): Element {
  if (from === to) return root;
  const levels: Record<string, LevelEntry> = {};
  for (const [level, entry] of Object.entries(root.levels ?? {}))
    levels[level] = entry?.grants
      ? { ...entry, grants: entry.grants.map((g) => (grantId(g) !== from ? g : typeof g === "string" ? to : { ...g, id: to })) }
      : entry;
  return withLevels(root, levels);
}

// -- ownership ------------------------------------------------------------------

/** An element as read from a source's own files, with the file it is in. */
export interface SourceElement {
  element: Element;
  file?: string;
}

/**
 * The children a subclass owns, out of the elements its own source holds: a `subclass-feature`
 * named in one of its `levels.<n>.grants`, with the subclass's `source`. Every other grant (a
 * spell, say) is not a child and is left as it is.
 */
export function ownedChildren(root: Element, candidates: readonly SourceElement[]): SourceElement[] {
  const byId = new Map(candidates.map((c) => [c.element.id, c]));
  const out: SourceElement[] = [];
  const seen = new Set<string>();
  for (const [, grants] of levelGrants(root))
    for (const g of grants) {
      const id = grantId(g);
      const found = byId.get(id);
      if (seen.has(id) || !found) continue;
      if (found.element.kind !== CHILD_KIND || found.element.source !== root.source) continue;
      seen.add(id);
      out.push(found);
    }
  return out;
}

/**
 * The root's grants that name no element at all: not a child, and not in `known` (the content
 * index's ids). Kept on the root as they are; the page warns about them.
 */
export function unresolvedGrants(page: DraftPage, known: (id: string) => boolean): string[] {
  const children = new Set(page.children.map((c) => c.element.id));
  const out: string[] = [];
  for (const [, grants] of levelGrants(page.root.element))
    for (const g of grants) {
      const id = grantId(g);
      if (!children.has(id) && !known(id) && !out.includes(id)) out.push(id);
    }
  return out;
}

// -- creating and loading -----------------------------------------------------------

export interface NewPageInput {
  draftId: string;
  sourceKey: SourceKey;
  /** The target source's first sourcebook id: the root's `source` and the id namespace. */
  sourcebook: string;
  classId: string;
  name: string;
  /** Ids already in use, which a new id must not clash with. */
  taken: ReadonlySet<string>;
  now: number;
}

export function newPage(input: NewPageInput): DraftPage {
  const element: Element = {
    id: rootIdFor(input.sourcebook, input.name, input.taken),
    kind: ROOT_KIND,
    name: input.name,
    source: input.sourcebook,
    class: input.classId,
    tags: rootTags(classKeyOf({ class: input.classId })),
    text: "",
  };
  return { draftId: input.draftId, sourceKey: input.sourceKey, root: { element, lens: "text", uid: "s0" }, children: [], removed: [], updatedAt: input.now };
}

/** A page for a subclass read from its source's files, each element's baseline its JSON as read. */
export function loadPage(input: { draftId: string; sourceKey: SourceKey; root: SourceElement; candidates: readonly SourceElement[]; now: number }): DraftPage {
  let n = 0;
  const section = ({ element, file }: SourceElement): DraftSection => ({
    element: structuredClone(element),
    baseline: structuredClone(element),
    ...(file ? { file } : {}),
    lens: "text",
    uid: `s${n++}`,
  });
  return {
    draftId: input.draftId,
    sourceKey: input.sourceKey,
    root: section(input.root),
    children: ownedChildren(input.root.element, input.candidates).map(section),
    removed: [],
    updatedAt: input.now,
  };
}

// -- changing a page ---------------------------------------------------------------

function touched(page: DraftPage, now: number, change: Partial<DraftPage>): DraftPage {
  return { ...page, ...change, updatedAt: now };
}

/** Every id the page holds, so a new one can be checked against the rest of the content too. */
export function pageIds(page: DraftPage): Set<string> {
  return new Set([page.root.element.id, ...page.children.map((c) => c.element.id)]);
}

function nextUid(page: DraftPage): string {
  const used = [page.root, ...page.children].map((s) => Number(s.uid.slice(1))).filter(Number.isFinite);
  return `s${Math.max(0, ...used) + 1}`;
}

/** The children in level order; ties keep creation order. */
export function orderedChildren(page: DraftPage): DraftSection[] {
  const levelFor = (s: DraftSection) => levelOf(page.root.element, s.element.id) ?? Number.MAX_SAFE_INTEGER;
  return page.children.map((s, i) => ({ s, i })).sort((a, b) => levelFor(a.s) - levelFor(b.s) || a.i - b.i).map(({ s }) => s);
}

/** A child at `level`, named "New feature", its id granted there. Returns the page and the new id. */
export function addChild(page: DraftPage, level: number, taken: ReadonlySet<string>, now: number): { page: DraftPage; id: string } {
  const root = page.root.element;
  const owner = ownerOf(page);
  const all = new Set([...taken, ...pageIds(page)]);
  const id = childIdFor(namespaceOf(root.id), owner, NEW_FEATURE_NAME, all);
  const element: Element = { id, kind: CHILD_KIND, name: NEW_FEATURE_NAME, source: root.source, tags: childTags(owner, classKeyOf(root)), text: "" };
  return {
    id,
    page: touched(page, now, {
      root: { ...page.root, element: putGrant(root, level, id) },
      children: [...page.children, { element, lens: "text", uid: nextUid(page) }],
    }),
  };
}

/** Deletes a child: out of the draft and every grant, and into `removed` if it is on disk. */
export function removeChild(page: DraftPage, id: string, now: number): DraftPage {
  const child = page.children.find((c) => c.element.id === id);
  if (!child) return page;
  const onDisk = child.baseline && child.file ? [{ id: child.baseline.id, file: child.file }] : [];
  return touched(page, now, {
    root: { ...page.root, element: takeGrant(page.root.element, id).root },
    children: page.children.filter((c) => c !== child),
    removed: [...page.removed, ...onDisk],
  });
}

/** Moves a child's grant to `level`. The child's own data does not change. */
export function moveChild(page: DraftPage, id: string, level: number, now: number): DraftPage {
  if (levelOf(page.root.element, id) === level) return page;
  const { root, grant } = takeGrant(page.root.element, id);
  return touched(page, now, { root: { ...page.root, element: putGrant(root, level, grant ?? id) } });
}

/** The section holding `id`, root or child. */
export function sectionOf(page: DraftPage, id: string): DraftSection | undefined {
  return page.root.element.id === id ? page.root : page.children.find((c) => c.element.id === id);
}

function mapSection(page: DraftPage, id: string, f: (s: DraftSection) => DraftSection): Partial<DraftPage> {
  if (page.root.element.id === id) return { root: f(page.root) };
  return { children: page.children.map((c) => (c.element.id === id ? f(c) : c)) };
}

export function setLens(page: DraftPage, id: string, lens: Lens): DraftPage {
  return { ...page, ...mapSection(page, id, (s) => ({ ...s, lens })) };
}

/** Sets one field of a section's element (`name`, `text`). A rename re-derives unsaved ids. */
export function setField(page: DraftPage, id: string, field: "name" | "text", value: string, taken: ReadonlySet<string>, now: number): DraftPage {
  const next = touched(page, now, mapSection(page, id, (s) => ({ ...s, element: { ...s.element, [field]: value } })));
  return field === "name" ? rederiveIds(next, taken) : next;
}

/**
 * Replaces a section's whole element (the JSON lens). An id or kind change on a saved element
 * is refused, since an id is fixed at the first save.
 */
export function replaceElement(page: DraftPage, id: string, element: Element, now: number): { page: DraftPage; error?: string } {
  const section = sectionOf(page, id);
  if (!section) return { page };
  if (section.baseline && (element.id !== section.baseline.id || element.kind !== section.baseline.kind))
    return { page, error: "id and kind can't change after the first save" };
  let next = touched(page, now, mapSection(page, id, (s) => ({ ...s, element })));
  if (element.id !== id && section !== page.root) next = { ...next, root: { ...next.root, element: renameGrant(next.root.element, id, element.id) } };
  return { page: next };
}

/**
 * An id is fixed at the first save, and follows the name until then: an unsaved section's id is
 * worked out from its name again, and an unsaved root's new owner segment reaches its unsaved
 * children's ids and tags. `taken` is the content's ids, which the page's own are not checked
 * against.
 */
export function rederiveIds(page: DraftPage, taken: ReadonlySet<string>): DraftPage {
  const mine = pageIds(page);
  const others = new Set([...taken].filter((id) => !mine.has(id)));
  const claim = (id: string) => (others.add(id), id);

  let root = page.root;
  const oldOwner = ownerOf(page);
  if (!root.baseline) root = { ...root, element: { ...root.element, id: claim(rootIdFor(namespaceOf(root.element.id), root.element.name, others)) } };
  else others.add(root.element.id);
  const owner = lastSegment(root.element.id);
  const ns = namespaceOf(root.element.id);
  for (const c of page.children) if (c.baseline) others.add(c.element.id);

  let rootElement = root.element;
  const children = page.children.map((c) => {
    if (c.baseline) return c;
    const id = claim(childIdFor(ns, owner, c.element.name, others));
    rootElement = renameGrant(rootElement, c.element.id, id);
    const tags = c.element.tags?.map((t) => (t === `${oldOwner}-feature` ? `${owner}-feature` : t));
    return { ...c, element: { ...c.element, id, ...(tags ? { tags } : {}) } };
  });
  return { ...page, root: { ...root, element: rootElement }, children };
}

// -- dirty and saving ------------------------------------------------------------------

export function sectionDirty(section: DraftSection): boolean {
  return !section.baseline || !sameValue(section.element, section.baseline);
}

/** Whether anything differs from what is on disk. */
export function isDirty(page: DraftPage): boolean {
  return page.removed.length > 0 || sectionDirty(page.root) || page.children.some(sectionDirty);
}

export interface PlannedWrite {
  id: string;
  name: string;
  element: Element;
  /** The file it goes in. */
  file: string;
  /** What it was when loaded, to check the disk against; absent for a new element. */
  baseline?: Element;
}

/**
 * What a save writes, root first: only sections that changed. A section keeps its own file; a
 * new page puts the root and its children in `content/<owner>.json`, and a child added to an
 * existing page goes into the root's file.
 */
export function planWrites(page: DraftPage): PlannedWrite[] {
  const pageFile = page.root.file ?? `content/${ownerOf(page)}.json`;
  return [page.root, ...orderedChildren(page)].filter(sectionDirty).map((s) => ({
    id: s.element.id,
    name: s.element.name,
    element: s.element,
    file: s.file ?? pageFile,
    ...(s.baseline ? { baseline: s.baseline } : {}),
  }));
}

/** After a save: each written section's baseline is what was written, and the removals that went through are forgotten. */
export function markSaved(page: DraftPage, written: readonly { id: string; element: Element; file: string }[], removedDone: readonly string[], now: number): DraftPage {
  const byId = new Map(written.map((w) => [w.id, w]));
  const settle = (s: DraftSection): DraftSection => {
    const w = byId.get(s.element.id);
    return w ? { ...s, element: w.element, baseline: structuredClone(w.element), file: w.file } : s;
  };
  return touched(page, now, {
    root: settle(page.root),
    children: page.children.map(settle),
    removed: page.removed.filter((r) => !removedDone.includes(r.id)),
  });
}

/** A draft as stored in plugin data: lens is view state, so every section comes back in Text. */
export function storable(page: DraftPage): DraftPage {
  const plain = (s: DraftSection): DraftSection => ({ ...s, lens: "text" });
  return { ...page, root: plain(page.root), children: page.children.map(plain) };
}
