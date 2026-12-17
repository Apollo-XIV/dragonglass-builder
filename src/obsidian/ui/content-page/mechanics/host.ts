/**
 * What a section's Mechanics foldout is given by the page: how to read names and kinds, and, in
 * edit mode only, how to change its element. Read mode passes no `edit`, and nothing in the
 * foldout offers a change without one.
 */

import { useSyncExternalStore } from "react";
import type { ContentIndex } from "../../../../core/content";
import type { RecipeCtx } from "../../../../core/editor/recipes";
import type { ChildSlot, Element, LevelBasis } from "../../../../core/types";

export interface MechanicsEdit {
  element: Element;
  /** As last saved: whose part ids are fixed. */
  baseline?: Element;
  /** One change to the section's element: one `DraftSession.update`. */
  commit(next: Element): void;
  /** A way back to the page as it is now, for a delete's Undo. */
  checkpoint(): () => void;
  basis: LevelBasis;
  /** The root's: the kinds a feature can be, adding one, and deleting one by id. */
  slots?: readonly ChildSlot[];
  addFeature?(kind: string, name: string, level: number): void;
  removeFeature?(id: string): void;
  /** A class's or subclass's root: adding a column to its table, and taking the table away. */
  addTableColumn?(name: string): void;
  removeTable?(): void;
}

export interface MechanicsHost {
  ctx: RecipeCtx;
  index?: ContentIndex;
  /** The section's name, which heads the picker's trail. */
  sectionName: string;
  /** What the section's levels count, and the ladder's header: "By paladin level". */
  basis: LevelBasis;
  levelHeader: string;
  edit?: MechanicsEdit;
  /** A grant's element, read as a sheet layer. */
  openReading(id: string): void;
  /** "New in patch" or "New" for a feature on this page, or nothing. */
  badgeFor(id: string): string | undefined;
}

/** A value a sheet's body and its actions both draw, which lives outside either. */
export class Store<T> {
  private listeners = new Set<() => void>();
  constructor(private value: T) {}
  get = (): T => this.value;
  set = (next: T | ((prev: T) => T)): void => {
    this.value = typeof next === "function" ? (next as (prev: T) => T)(this.value) : next;
    for (const l of this.listeners) l();
  };
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}

export function useStore<T>(store: Store<T>): T {
  return useSyncExternalStore(store.subscribe, store.get, store.get);
}
