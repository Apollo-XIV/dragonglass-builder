/**
 * The inventory as it is carried: what is loose, with what each bag holds under it. Read from
 * the entries' `container`, so a list can fold a pack's contents away and still weigh them.
 */

import type { ResolvedItem } from "./resolver/resolved";

export interface InventoryNode {
  item: ResolvedItem;
  /** What this entry holds, in inventory order. */
  children: InventoryNode[];
  /** How many entries are inside, all the way down. */
  held: number;
  /** What they weigh, all the way down, quantities counted. */
  heldWeight: number;
}

/**
 * Loose entries at the top, each bag's contents under it. An entry whose container is gone, or
 * that would end up inside itself, is treated as loose, so nothing is ever left out of the list.
 */
export function inventoryTree(items: ResolvedItem[]): InventoryNode[] {
  const byUid = new Map(items.map((i) => [i.entry.uid, i]));
  // The container chain from an entry upwards; a cycle or a missing holder makes it loose.
  const parentOf = (item: ResolvedItem): string | undefined => {
    const seen = new Set([item.entry.uid]);
    let at = item.entry.container;
    while (at) {
      if (seen.has(at) || !byUid.has(at)) return undefined;
      seen.add(at);
      at = byUid.get(at)!.entry.container;
    }
    return item.entry.container;
  };
  const kids = new Map<string | undefined, ResolvedItem[]>();
  for (const item of items) {
    const parent = parentOf(item);
    kids.set(parent, [...(kids.get(parent) ?? []), item]);
  }
  const build = (item: ResolvedItem): InventoryNode => {
    const children = (kids.get(item.entry.uid) ?? []).map(build);
    return {
      item,
      children,
      held: children.reduce((n, c) => n + 1 + c.held, 0),
      heldWeight: Math.round(children.reduce((n, c) => n + c.item.weight * c.item.quantity + c.heldWeight, 0) * 100) / 100,
    };
  };
  return (kids.get(undefined) ?? []).map(build);
}
