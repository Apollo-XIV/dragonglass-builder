/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * What the content editor prototype still fixes for itself. The fields, parts, children and levels
 * a page offers are the root kind's template (src/core/content/kind-template.ts).
 */

/** The kind the prototype opens a page for. */
export const ROOT_KIND = "subclass";

/** Levels 1 to 20, for the level chip and "Other level". */
export const ALL_LEVELS: readonly number[] = Array.from({ length: 20 }, (_, i) => i + 1);
