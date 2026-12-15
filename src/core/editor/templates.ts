/**
 * What the content page still fixes for itself. The fields, parts, children and levels
 * a page offers are the root kind's template (src/core/content/kind-template.ts).
 */

/** The kind a brand-new page is made as, from the "Edit content" command. */
export const ROOT_KIND = "subclass";

/** Levels 1 to 20, for the level chip and "Other level". */
export const ALL_LEVELS: readonly number[] = Array.from({ length: 20 }, (_, i) => i + 1);

/** What a duplicate's name gains: "Oath of Devotion - Copy". */
export const DUPLICATE_SUFFIX = " - Copy";
