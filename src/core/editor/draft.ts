/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * The content editor prototype's draft page: a root element and the children it owns, held as
 * plain JSON (docs/specs/content-editor-prototype-spec.md §4). Which children a root owns, the
 * levels it offers and how ids are derived are the root kind's template, read through
 * src/core/content/kind-template.ts. Every lens and every embedded editor is a view of this one
 * structure, and every change to it is a function here, so the view only calls them.
 *
 * A section is addressed by its uid, not its id: an unsaved section's id follows its name, and a
 * child with no name has no id at all.
 */

import type { ChildSlot, Element, Grant, LevelEntry, SourceKey } from "../types";
import { sameValue } from "../patch/hash";
import {
  deriveId,
  findIdCollision,
  grantId,
  grantsByLevel,
  ownedChildren,
  ownerSegment,
  type IdCollision,
  type IdHolder,
  type SourceElement,
} from "../content/kind-template";
import { ROOT_KIND } from "./templates";

export { grantId, type SourceElement };

export type Lens = "text" | "fields" | "json";

export interface DraftSection {
  /** The full element, the single source of truth. Its id is "" while it has no name to derive one from. */
  element: Element;
  /** As last saved or loaded; absent for a new element. */
  baseline?: Element;
  /** Source-relative file it came from. */
  file?: string;
  /** View state only, never saved. */
  lens: Lens;
  /** Stable for the section's life, unlike its id, which follows its name until the first save: the view's key. */
  uid: string;
  /** A child with no id yet: the level it is to be granted at once it has one. */
  level?: number;
}

export interface DraftPage {
  draftId: string;
  /** The writable source it saves to. */
  sourceKey: SourceKey;
  /** The root: a subclass. */
  root: DraftSection;
  /** Owned children, in creation order. */
  children: DraftSection[];
  /** Owned elements deleted since the last save. */
  removed: { id: string; file: string }[];
  updatedAt: number;
}

// -- ids ---------------------------------------------------------------------

/** The root's owner segment, which names its children's ids. */
export function ownerOf(page: Pick<DraftPage, "root">): string {
  return ownerSegment(page.root.element.id);
}

// -- grants and levels ---------------------------------------------------------

/** The lowest level whose grants name `id`, or undefined. */
export function levelOf(root: Element, id: string): number | undefined {
  if (!id) return undefined;
  for (const [level, grants] of grantsByLevel(root)) if (level !== undefined && grants.some((g) => grantId(g) === id)) return level;
  return undefined;
}

/** A child's level: where the root grants it, or, with no id yet, where it will. */
export function sectionLevel(page: DraftPage, section: DraftSection): number | undefined {
  return section.element.id ? levelOf(page.root.element, section.element.id) : section.level;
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

/**
 * A child's id going from `from` to `to`, on the root's grants: renamed, put at its pending level
 * when it first has an id, or taken out (its level kept on the section) when it loses it.
 */
function followId(root: Element, child: DraftSection, from: string, to: string): { root: Element; child: DraftSection } {
  if (from === to) return { root, child };
  if (from && to) return { root: renameGrant(root, from, to), child };
  if (from) {
    const level = levelOf(root, from);
    return { root: takeGrant(root, from).root, child: { ...child, ...(level !== undefined ? { level } : {}) } };
  }
  const { level, ...rest } = child;
  return { root: level === undefined ? root : putGrant(root, level, to), child: rest };
}

// -- ownership ------------------------------------------------------------------

/**
 * The root's grants that name no element at all: not a child, and not in `known` (the content
 * index's ids). Kept on the root as they are; the page warns about them.
 */
export function unresolvedGrants(page: DraftPage, known: (id: string) => boolean): string[] {
  const children = pageIds(page);
  const out: string[] = [];
  for (const [, grants] of grantsByLevel(page.root.element))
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
    id: deriveId({ source: input.sourcebook, kind: ROOT_KIND, name: input.name }, input.taken) ?? "",
    kind: ROOT_KIND,
    name: input.name,
    source: input.sourcebook,
    class: input.classId,
    text: "",
  };
  return { draftId: input.draftId, sourceKey: input.sourceKey, root: { element, lens: "text", uid: "s0" }, children: [], removed: [], updatedAt: input.now };
}

/** A page for a root read from its source's files, owning what its kind's `slots` say; each baseline is the JSON as read. */
export function loadPage(input: {
  draftId: string;
  sourceKey: SourceKey;
  root: SourceElement;
  candidates: readonly SourceElement[];
  slots: readonly ChildSlot[];
  now: number;
}): DraftPage {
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
    children: ownedChildren(input.root.element, input.candidates, input.slots).children.map(section),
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
  return new Set([page.root.element.id, ...page.children.map((c) => c.element.id)].filter(Boolean));
}

function nextUid(page: DraftPage): string {
  const used = [page.root, ...page.children].map((s) => Number(s.uid.slice(1))).filter(Number.isFinite);
  return `s${Math.max(0, ...used) + 1}`;
}

/** The children in level order; ties keep creation order, and a child at no level goes last. */
export function orderedChildren(page: DraftPage): DraftSection[] {
  const levelFor = (s: DraftSection) => sectionLevel(page, s) ?? Number.MAX_SAFE_INTEGER;
  return page.children.map((s, i) => ({ s, i })).sort((a, b) => levelFor(a.s) - levelFor(b.s) || a.i - b.i).map(({ s }) => s);
}

/**
 * A child of `kind` at `level`, with the root's `source` and no name. It has no id until it is
 * named, and the root grants it at `level` from then. Returns the page and the new section's uid.
 */
export function addChild(page: DraftPage, kind: string, level: number, now: number): { page: DraftPage; uid: string } {
  const uid = nextUid(page);
  const element: Element = { id: "", kind, name: "", source: page.root.element.source, text: "" };
  return { uid, page: touched(page, now, { children: [...page.children, { element, lens: "text", uid, level }] }) };
}

/** The section with `uid`, root or child. */
export function sectionOf(page: DraftPage, uid: string): DraftSection | undefined {
  return page.root.uid === uid ? page.root : page.children.find((c) => c.uid === uid);
}

/** The section whose element has `id`. */
export function sectionById(page: DraftPage, id: string): DraftSection | undefined {
  if (!id) return undefined;
  return page.root.element.id === id ? page.root : page.children.find((c) => c.element.id === id);
}

function mapSection(page: DraftPage, uid: string, f: (s: DraftSection) => DraftSection): Partial<DraftPage> {
  if (page.root.uid === uid) return { root: f(page.root) };
  return { children: page.children.map((c) => (c.uid === uid ? f(c) : c)) };
}

/** Deletes a child: out of the draft and every grant, and into `removed` if it is on disk. */
export function removeChild(page: DraftPage, uid: string, now: number): DraftPage {
  const child = page.children.find((c) => c.uid === uid);
  if (!child) return page;
  const onDisk = child.baseline && child.file ? [{ id: child.baseline.id, file: child.file }] : [];
  return touched(page, now, {
    root: child.element.id ? { ...page.root, element: takeGrant(page.root.element, child.element.id).root } : page.root,
    children: page.children.filter((c) => c !== child),
    removed: [...page.removed, ...onDisk],
  });
}

/** Moves a child's grant to `level`. The child's own data does not change. */
export function moveChild(page: DraftPage, uid: string, level: number, now: number): DraftPage {
  const child = page.children.find((c) => c.uid === uid);
  if (!child || sectionLevel(page, child) === level) return page;
  const id = child.element.id;
  if (!id) return touched(page, now, mapSection(page, uid, (s) => ({ ...s, level })));
  const { root, grant } = takeGrant(page.root.element, id);
  return touched(page, now, { root: { ...page.root, element: putGrant(root, level, grant ?? id) } });
}

export function setLens(page: DraftPage, uid: string, lens: Lens): DraftPage {
  return { ...page, ...mapSection(page, uid, (s) => ({ ...s, lens })) };
}

/** Sets one field of a section's element (`name`, `text`). A rename re-derives unsaved ids. */
export function setField(page: DraftPage, uid: string, field: "name" | "text", value: string, taken: ReadonlySet<string>, now: number): DraftPage {
  const next = touched(page, now, mapSection(page, uid, (s) => ({ ...s, element: { ...s.element, [field]: value } })));
  return field === "name" ? rederiveIds(next, taken) : next;
}

/**
 * Replaces a section's whole element (the JSON lens). A kind change on a saved element is
 * refused. An id change is taken as given, a child's grant following it: confirming one on a
 * saved element is the editor's job, with `planIdChange`.
 */
export function replaceElement(page: DraftPage, uid: string, element: Element, now: number): { page: DraftPage; error?: string } {
  const section = sectionOf(page, uid);
  if (!section) return { page };
  if (section.baseline && element.kind !== section.baseline.kind) return { page, error: "kind can't change after the first save" };
  if (section === page.root) return { page: touched(page, now, { root: { ...section, element } }) };
  const { root, child } = followId(page.root.element, { ...section, element }, section.element.id, element.id);
  return { page: touched(page, now, { root: { ...page.root, element: root }, children: page.children.map((c) => (c === section ? child : c)) }) };
}

/**
 * An id is fixed at the first save, and follows the name until then: an unsaved section's id is
 * worked out from its name again, and an unsaved root's new owner segment reaches its unsaved
 * children's ids. `taken` is the content's ids, which the page's own are not checked against.
 */
export function rederiveIds(page: DraftPage, taken: ReadonlySet<string>): DraftPage {
  const mine = pageIds(page);
  const others = new Set([...taken].filter((id) => !mine.has(id)));
  const claim = (id: string | undefined) => (id && others.add(id), id ?? "");

  let root = page.root;
  if (!root.baseline) {
    const { source, kind, name } = root.element;
    root = { ...root, element: { ...root.element, id: claim(deriveId({ source, kind, name }, others)) } };
  } else others.add(root.element.id);
  for (const c of page.children) if (c.baseline) others.add(c.element.id);

  let rootElement = root.element;
  const children = page.children.map((c) => {
    if (c.baseline) return c;
    const id = rootElement.id ? claim(deriveId({ source: c.element.source, name: c.element.name, parentId: rootElement.id }, others)) : "";
    const moved = followId(rootElement, c, c.element.id, id);
    rootElement = moved.root;
    return { ...moved.child, element: { ...c.element, id } };
  });
  return { ...page, root: { ...root, element: rootElement }, children };
}

// -- id collisions -------------------------------------------------------------------

/**
 * Each section whose id something else holds, by uid: the content's other elements (`holders`),
 * or another section of the page, which is in the page's own source.
 */
export function pageIdCollisions(page: DraftPage, holders: (id: string) => readonly IdHolder[], sourceName = ""): Map<string, IdCollision> {
  const sections = [page.root, ...page.children];
  const out = new Map<string, IdCollision>();
  for (const s of sections) {
    const onPage = (id: string): IdHolder[] =>
      sections.filter((o) => o !== s && o.element.id === id).map((o) => ({ sourceKey: page.sourceKey, sourceName, name: o.element.name }));
    const found = findIdCollision(s.element.id, { sourceKey: page.sourceKey, baselineId: s.baseline?.id }, (id) => [...onPage(id), ...holders(id)]);
    if (found) out.set(s.uid, found);
  }
  return out;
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
  /** The id it was saved under, when that changed: the element is written in its place. */
  previousId?: string;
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
    ...(s.baseline && s.baseline.id !== s.element.id ? { previousId: s.baseline.id } : {}),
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
