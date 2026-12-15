/** A recipe context read from a content index, as the page, the converter and the tests build one. */

import type { ContentIndex } from "../../content";
import type { Element } from "../../types";
import type { RecipeCtx } from "./types";

export function recipeCtx(element: Element, index: ContentIndex | undefined, opts: { isChild?: (id: string) => boolean; nameOf?: (id: string) => string | undefined } = {}): RecipeCtx {
  return {
    element,
    nameOf: (id) => opts.nameOf?.(id) ?? index?.get(id)?.name ?? index?.unpatched(id)?.name,
    kindOf: (id) => (index?.get(id) ?? index?.unpatched(id))?.kind,
    isChild: opts.isChild ?? (() => false),
    kindLabel: (kind, plural) => index?.kindLabel(kind, plural) ?? kind,
    skillName: (key) => index?.skill(key)?.name,
  };
}
