/**
 * Which level a section's `levels` count (docs/specs/mechanics-foldout-spec.md, "Levels"): a
 * class, a subclass and anything on their pages count class level; anything else counts
 * character level. A stored `levelsBy` wins over the inference, and the ladder's header follows.
 */

import type { Element, LevelBasis } from "../../types";

const CLASS_KINDS = ["class", "subclass"];
const CLASS_FEATURE_KINDS = ["class-feature", "subclass-feature"];

export interface LevelBasisInfo {
  basis: LevelBasis;
  /** "By paladin level", "By class level", "By character level". */
  header: string;
}

/**
 * The basis for `section` on a page whose root is `root`. `className` names the class a class
 * or subclass root belongs to, for the header.
 */
export function levelBasis(section: Element, root: Element, className?: (id: string) => string | undefined): LevelBasisInfo {
  const inferred: LevelBasis =
    CLASS_KINDS.includes(root.kind) || CLASS_FEATURE_KINDS.includes(root.kind) || CLASS_FEATURE_KINDS.includes(section.kind) ? "class" : "character";
  const basis: LevelBasis = section.levelsBy === "class" || section.levelsBy === "character" ? section.levelsBy : inferred;
  if (basis === "character") return { basis, header: "By character level" };
  const name = root.kind === "class" ? root.name : typeof root.class === "string" ? className?.(root.class) : undefined;
  return { basis, header: name ? `By ${name.toLowerCase()} level` : "By class level" };
}

/**
 * `levelsBy` once `levels` changed: the first level entry on a character-basis element writes
 * "character"; on a class-basis element that isn't a class or subclass it writes "class", which
 * is what tells the validator a class grants it. A class or subclass never gets one, and losing
 * the last level entry takes it away.
 */
export function settleLevelsBy(before: Element, after: Element, basis: LevelBasis): Element {
  const had = !!before.levels && Object.keys(before.levels).length > 0;
  const has = !!after.levels && Object.keys(after.levels).length > 0;
  if (!has) {
    if (!had) return after;
    const { levels: _levels, levelsBy: _by, ...rest } = after; // eslint-disable-line @typescript-eslint/no-unused-vars
    return rest as Element;
  }
  if (had || after.levelsBy !== undefined || CLASS_KINDS.includes(after.kind)) return after;
  return { ...after, levelsBy: basis };
}
