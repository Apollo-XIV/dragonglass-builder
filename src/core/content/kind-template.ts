/**
 * Kind templates (docs/schema.md, Kind templates): what the editor suggests for an element of a
 * kind, the children a page owns, and how an element's id is derived and changed. Advisory
 * throughout: nothing here is read by validation of an element, and a template with an error in it
 * reads as no template at all.
 */

import type { ChildSlot, Diagnostic, Element, Grant, KindElement, KindTemplate, PartName, SourceKey, SuggestedField } from "../types";
import { FIELD_TYPES, TEMPLATE_PARTS, validateKindTemplate } from "./validate";

// -- reading a template ---------------------------------------------------------------

/** The kind's template if it has one the editor can use: absent, or with an error in it, is none. */
export function usableTemplate(def: KindElement | undefined): KindTemplate | undefined {
  if (def?.template === undefined) return undefined;
  const out: Diagnostic[] = [];
  validateKindTemplate(def.template, def.id, out);
  return out.some((d) => d.severity === "error") ? undefined : def.template;
}

/** `spellLevel` → "Spell level", `cast-time` → "Cast time". */
export function sentenceCase(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[-_]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export interface FieldSuggestion extends SuggestedField {
  label: string;
}

/** The fields to suggest, in order, each with its label. An unknown type reads as `string`. */
export function suggestedFields(def: KindElement | undefined): FieldSuggestion[] {
  return (usableTemplate(def)?.fields ?? []).map((f) => ({
    ...f,
    type: (FIELD_TYPES as readonly string[]).includes(f.type) ? f.type : "string",
    label: typeof f.label === "string" && f.label ? f.label : sentenceCase(f.key),
  }));
}

/** The parts to offer first, in order, or undefined for every part in schema order. Unknown names are dropped. */
export function suggestedParts(def: KindElement | undefined): PartName[] | undefined {
  const parts = usableTemplate(def)?.parts;
  return parts?.filter((p): p is PartName => (TEMPLATE_PARTS as readonly string[]).includes(p));
}

/** The kinds a page offers to add beneath an element of this kind, each with only its valid levels. */
export function childSlots(def: KindElement | undefined): ChildSlot[] {
  return (usableTemplate(def)?.children ?? []).map((slot) => {
    const levels = Array.isArray(slot.suggestedLevels) ? slot.suggestedLevels.filter((n) => Number.isInteger(n) && n >= 1 && n <= 20) : undefined;
    return { kind: slot.kind, ...(levels ? { suggestedLevels: levels } : {}) };
  });
}

// -- ids --------------------------------------------------------------------------------

/** Lowercases, folds accents to ASCII, drops apostrophes (`'` and `’`), turns each run of anything else into one `-`, and trims `-` from both ends. */
export function slugify(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** `base`, or `base-2`, `base-3`... whichever is first not in `taken`. */
export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base}-${n}`)) return `${base}-${n}`;
}

/** The segment of a parent's id its children's ids are named under: the third, `oath-of-the-tide` of `hb:subclass:oath-of-the-tide`. */
export function ownerSegment(id: string): string {
  const parts = id.split(":");
  return parts[2] ?? parts[parts.length - 1] ?? "";
}

export interface IdInput {
  /** The element's `source`. */
  source: string;
  name: string;
  /** A root's kind: `<source>:<kind>:<slug>`. */
  kind?: string;
  /** An owned child's parent: `<source>:<owner>:<slug>`, the owner its id's third segment. */
  parentId?: string;
}

/**
 * The id an element is given from its name: `<source>:<kind>:<slug>` for a root,
 * `<source>:<owner>:<slug>` for an owned child, with `-2`, `-3`... until it is not in `taken`.
 * Undefined when there is nothing to name it by: an empty name, source or owner.
 */
export function deriveId(input: IdInput, taken: ReadonlySet<string>): string | undefined {
  const thing = slugify(input.name);
  const middle = input.parentId !== undefined ? ownerSegment(input.parentId) : input.kind;
  if (!thing || !middle || !input.source) return undefined;
  return uniqueId(`${input.source}:${middle}:${thing}`, taken);
}

/** Something else that has an id. */
export interface IdHolder {
  sourceKey: SourceKey;
  sourceName: string;
  /** The holder's own name, where known. */
  name?: string;
}

export interface IdCollision {
  /** `error` blocks the save: it would overwrite another element in the same source. */
  severity: "error" | "warning";
  id: string;
  holder: IdHolder;
  message: string;
}

/**
 * Whether `id` is taken by something other than the element being edited, which is in `sourceKey`
 * and was saved as `baselineId`. The same source blocks; another loaded source only warns. A new
 * element in a patch (`patch`, no source of its own) is blocked by any holder, since a `put` over
 * an id that exists would be stale from its first save.
 */
export function findIdCollision(
  id: string,
  self: { sourceKey?: SourceKey; baselineId?: string; patch?: boolean },
  holders: (id: string) => readonly IdHolder[],
): IdCollision | undefined {
  if (!id || id === self.baselineId) return undefined;
  const all = holders(id);
  if (self.patch) {
    const any = all[0];
    return any
      ? { severity: "error", id, holder: any, message: `"${id}" is already ${any.name ? `${any.name}'s id` : "taken"} in ${any.sourceName}; a patch can't add an element under an id that exists` }
      : undefined;
  }
  const same = all.find((h) => h.sourceKey === self.sourceKey);
  if (same)
    return {
      severity: "error",
      id,
      holder: same,
      message: `"${id}" is already ${same.name ? `${same.name}'s id` : "taken"} in this source; saving would overwrite it`,
    };
  const other = all[0];
  if (other)
    return { severity: "warning", id, holder: other, message: `"${id}" is also ${other.name ? `${other.name}'s id` : "an id"} in ${other.sourceName}` };
  return undefined;
}

// -- children and ownership ------------------------------------------------------------------

export function grantId(grant: Grant): string {
  return typeof grant === "string" ? grant : grant.id;
}

/** An element as read from a source's own files, with the file it is in. */
export interface SourceElement {
  element: Element;
  file?: string;
}

export interface OwnedChild extends SourceElement {
  /** The lowest level it is granted at; undefined for a grant in the parent's own `grants`. */
  level?: number;
  /** Every level it is granted at, ascending. */
  levels: number[];
}

/** The parent's grants by level, its own `grants` first (level undefined), then `levels.<n>` ascending. */
export function grantsByLevel(parent: Element): [number | undefined, Grant[]][] {
  const levels = Object.entries(parent.levels ?? {})
    .map(([level, entry]) => [Number(level), entry?.grants ?? []] as [number, Grant[]])
    .filter(([level]) => Number.isFinite(level))
    .sort((a, b) => a[0] - b[0]);
  return [...(parent.grants?.length ? [[undefined, parent.grants] as [undefined, Grant[]]] : []), ...levels];
}

/**
 * What a parent owns out of the elements its source holds: an element is a child when the parent
 * grants it by id (in its own `grants` or a `levels.<n>.grants`), it has the parent's `source`,
 * and its kind is one of `slots`. Every other granted id is a plain grant, in `grants`.
 */
export function ownedChildren(parent: Element, candidates: readonly SourceElement[], slots: readonly ChildSlot[]): { children: OwnedChild[]; grants: string[] } {
  const byId = new Map(candidates.map((c) => [c.element.id, c]));
  const kinds = new Set(slots.map((s) => s.kind));
  const children = new Map<string, OwnedChild>();
  const grants: string[] = [];
  for (const [level, list] of grantsByLevel(parent))
    for (const g of list) {
      const id = grantId(g);
      const owned = children.get(id);
      if (owned) {
        if (level !== undefined && !owned.levels.includes(level)) owned.levels.push(level);
        continue;
      }
      const found = byId.get(id);
      if (found && found.element.source === parent.source && kinds.has(found.element.kind))
        children.set(id, { ...found, level, levels: level === undefined ? [] : [level] });
      else if (!grants.includes(id)) grants.push(id);
    }
  return { children: [...children.values()], grants };
}

// -- changing an id ---------------------------------------------------------------------------

export interface IdChangePlan {
  /** What the element was saved as; absent for one never saved. */
  from?: string;
  to: string;
  /** Whether the change needs confirming: a saved element whose id differs from the one it was saved under. */
  confirm: boolean;
  /** For an owned child, the parent's grant that follows it. */
  grantRewrite?: { parent: string; from: string; to: string };
  /** What will stop finding the old id, for the confirmation to list. Empty when nothing can. */
  consequences: string[];
}

/**
 * What changing an element's id does, worked out from what it was saved as (`baseline`, absent
 * for a draft never saved) and the element as edited. The same plan serves every editor.
 */
export function planIdChange(baseline: Element | undefined, draft: Element, parent?: Element): IdChangePlan {
  if (!baseline || baseline.id === draft.id) return { ...(baseline ? { from: baseline.id } : {}), to: draft.id, confirm: false, consequences: [] };
  const from = baseline.id;
  const to = draft.id;
  return {
    from,
    to,
    confirm: true,
    ...(parent ? { grantRewrite: { parent: parent.id, from, to } } : {}),
    consequences: [
      `Characters that hold "${from}" will lose it.`,
      `Patches that change "${from}" will stop applying.`,
      `Other elements that grant, require or name "${from}" will stop finding it.`,
      ...(parent ? [`${parent.name || parent.id}'s grant will be rewritten to "${to}".`] : []),
    ],
  };
}
