/**
 * Every toast a character's views have shown, newest last, so one that was missed
 * can be read again. Held in memory on the character's store: it outlives a layout
 * switch or a view rebuilding, and goes when the character is closed.
 *
 * It has listeners of its own rather than bumping the store's version, so a roll
 * re-renders whatever reads the log and nothing else.
 */

import type { ToastSpec } from "./ui/narrow/toast";

export interface ToastLogEntry {
  spec: ToastSpec;
  /** When it was shown, in ms since the epoch. */
  at: number;
  /** Unique within the log, for a React key. */
  id: number;
}

/** Enough for a session's worth of looking back without growing for ever. */
const LIMIT = 100;

export class ToastLog {
  private items: readonly ToastLogEntry[] = [];
  private nextId = 0;
  private listeners = new Set<() => void>();

  /** Oldest first. A new array on every change, so it can be a React snapshot. */
  get entries(): readonly ToastLogEntry[] {
    return this.items;
  }

  record(spec: ToastSpec, at = Date.now()): void {
    const entry = { spec, at, id: this.nextId++ };
    this.items = [...this.items.slice(Math.max(0, this.items.length - LIMIT + 1)), entry];
    this.notify();
  }

  clear(): void {
    if (!this.items.length) return;
    this.items = [];
    this.notify();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
