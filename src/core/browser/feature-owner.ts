/**
 * Who a feature belongs to, for the content browser's rows: "Bard · Lv 1", "Oath of Devotion ·
 * Lv 7". The owner is the element in the same source (the same `source` sourcebook) whose
 * `grants`, or a `levels.<n>.grants`, lists the feature: the ownership rule the kind templates
 * use (`ownedChildren`). Read backwards, so it is built once per set of elements, never per row.
 *
 * Only grants count. A feature reached as an option of a choice is no one's grant, and has no
 * owner here.
 */

import { grantId, grantsByLevel } from "../content/kind-template";
import type { Element } from "../types";

/** The kinds whose rows name their owner. */
export const FEATURE_KINDS: readonly string[] = ["class-feature", "subclass-feature", "species-trait", "background-feature"];

export interface FeatureOwner {
  /** The owner first by name. */
  name: string;
  /** The lowest level it grants the feature at; absent when it grants it unlevelled. */
  level?: number;
  /** How many other elements grant it too. */
  more: number;
}

export type FeatureOwners = (id: string) => FeatureOwner | undefined;

/**
 * Every feature's owners, from the elements that grant them. A grant in an owner's own `grants`
 * is had from the start, so it leaves the level out even if a level grants the feature again.
 */
export function featureOwners(elements: Iterable<Element>, kinds: readonly string[] = FEATURE_KINDS): FeatureOwners {
  const all = [...elements];
  const features = new Map<string, Element>();
  for (const el of all) if (kinds.includes(el.kind)) features.set(el.id, el);

  // Per feature, per owner: the owner's name and the lowest level, `null` for unlevelled.
  const owners = new Map<string, Map<string, { name: string; level: number | null }>>();
  for (const owner of all)
    for (const [level, grants] of grantsByLevel(owner))
      for (const grant of grants) {
        const id = grantId(grant);
        const feature = features.get(id);
        if (!feature || feature.id === owner.id || feature.source !== owner.source) continue;
        let byOwner = owners.get(id);
        if (!byOwner) owners.set(id, (byOwner = new Map()));
        const at = level ?? null;
        const seen = byOwner.get(owner.id);
        if (!seen) byOwner.set(owner.id, { name: owner.name, level: at });
        else if (seen.level !== null && (at === null || at < seen.level)) seen.level = at;
      }

  const resolved = new Map<string, FeatureOwner>();
  for (const [id, byOwner] of owners) {
    const [first] = [...byOwner.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "accent" }));
    resolved.set(id, { name: first!.name, ...(first!.level !== null ? { level: first!.level } : {}), more: byOwner.size - 1 });
  }
  return (id) => resolved.get(id);
}

/** "Bard · Lv 1", "Bard +1 · Lv 1", "Elf". */
export function ownerLine(owner: FeatureOwner): string {
  return `${owner.name}${owner.more ? ` +${owner.more}` : ""}${owner.level !== undefined ? ` · Lv ${owner.level}` : ""}`;
}
