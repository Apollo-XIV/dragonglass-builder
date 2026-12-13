/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * The subclass and subclass-feature templates the content editor prototype hard-codes, in place
 * of kinds declaring suggested fields (docs/specs/content-editor-prototype-spec.md).
 */

export const ROOT_KIND = "subclass";
export const CHILD_KIND = "subclass-feature";

/** The levels the root's Mechanics bar offers a button for. "+ Other level" covers the rest. */
export const FEATURE_LEVELS: readonly number[] = [3, 7, 10, 14];

/** Levels 1 to 20, for the level chip and "+ Other level". */
export const ALL_LEVELS: readonly number[] = Array.from({ length: 20 }, (_, i) => i + 1);

export const NEW_FEATURE_NAME = "New feature";

/** The last segment of an id: `paladin` of `srd:class:paladin`. */
export function lastSegment(id: string): string {
  const parts = id.split(":");
  return parts[parts.length - 1] ?? id;
}

/** The class key a subclass hangs from, which names its tags: `paladin`. */
export function classKeyOf(root: Readonly<Record<string, unknown>>): string | undefined {
  return typeof root.class === "string" && root.class ? lastSegment(root.class) : undefined;
}

/** The root's kind label: "Paladin Subclass". */
export function rootLabel(className: string | undefined): string {
  return className ? `${className} Subclass` : "Subclass";
}

/** A child's kind label, after its level chip: "Paladin Subclass Feature". */
export function childLabel(className: string | undefined): string {
  return className ? `${className} Subclass Feature` : "Subclass Feature";
}

export function rootTags(classKey: string | undefined): string[] {
  return classKey ? [`${classKey}-subclass`] : [];
}

export function childTags(owner: string, classKey: string | undefined): string[] {
  return [`${owner}-feature`, ...(classKey ? [`${classKey}-feature`] : [])];
}
