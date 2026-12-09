/**
 * The overlay cache (spec §7). Applying patches is cheap but not free, and the plugin builds
 * an index for the vault and for every character that has a sources configuration of its
 * own, usually the same one over and over. So the overlay is memoised by what it depends on:
 *
 * - the sources, in load order, each as `(SourceKey, version)`, the version being the pin or
 *   content hash it was read at;
 * - the enabled patch layers, in apply order, each as `(layer id, content hash)`.
 *
 * Enabled-ness needs no place of its own: a disabled source or patch is simply not in the
 * lists. A per-character configuration is just another key. A source read without a version
 * (a test fixture, a folder the CLI walked) is known by the object itself, so the same
 * `LoadedSource` hits and a fresh read of it misses.
 *
 * Kept in memory only, and only the last few configurations: the measurement in
 * `docs/reports/overlay-measurement.md` says rebuilding one is not worth a disk cache.
 */

import { applyPatches, type ApplyOptions } from "../patch/apply";
import { hashValue } from "../patch/hash";
import type { EntityLookup, OverlayResult, Patch, PatchLayer } from "../patch/types";
import type { SourceKey } from "../types";

/** What the cache needs to know of a source: its identity and the version it was read at. */
export interface OverlaySourceIdentity {
  key: SourceKey;
  version?: string;
}

export type ApplyFn = (base: EntityLookup, layers: readonly PatchLayer[], options?: ApplyOptions) => OverlayResult;

export interface OverlayCacheOptions {
  /** How many configurations to keep, least recently used dropped first. Default 8. */
  limit?: number;
  /** The function that builds an overlay. Tests pass a counting spy; nothing else should. */
  apply?: ApplyFn;
}

export class OverlayCache {
  private readonly entries = new Map<string, OverlayResult>();
  private readonly limit: number;
  private readonly applyFn: ApplyFn;
  /** Content hashes by patch object, so a layer is hashed once however often it is keyed. */
  private readonly patchHashes = new WeakMap<Patch, string>();
  /** Stand-in versions for sources read without one, by object. */
  private readonly anonymous = new WeakMap<object, string>();
  private nextAnonymous = 0;

  constructor(options: OverlayCacheOptions = {}) {
    this.limit = Math.max(1, options.limit ?? 8);
    this.applyFn = options.apply ?? applyPatches;
  }

  /** The key for a configuration. Exposed so a caller can tell two configurations apart cheaply. */
  keyFor(sources: readonly OverlaySourceIdentity[], layers: readonly PatchLayer[]): string {
    const s = sources.map((src) => `${src.key}@${src.version ?? this.anonymousVersion(src)}`);
    const l = layers.map((layer) => `${layer.id}=${this.hashOf(layer.patch)}`);
    return JSON.stringify([s, l]);
  }

  /**
   * The overlay for a configuration: from the cache, or built with `base` and remembered.
   * `base` must be the merged sources the key names; the cache takes that on trust.
   */
  overlay(
    sources: readonly OverlaySourceIdentity[],
    layers: readonly PatchLayer[],
    base: EntityLookup,
    options?: ApplyOptions,
  ): OverlayResult {
    const key = this.keyFor(sources, layers);
    const hit = this.entries.get(key);
    if (hit) {
      // Refresh its place for the least-recently-used order.
      this.entries.delete(key);
      this.entries.set(key, hit);
      return hit;
    }
    const built = this.applyFn(base, layers, options);
    this.entries.set(key, built);
    while (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!);
    return built;
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  private hashOf(patch: Patch): string {
    let hash = this.patchHashes.get(patch);
    if (hash === undefined) {
      hash = hashValue(patch);
      this.patchHashes.set(patch, hash);
    }
    return hash;
  }

  private anonymousVersion(src: object): string {
    let v = this.anonymous.get(src);
    if (v === undefined) {
      v = `#${this.nextAnonymous++}`;
      this.anonymous.set(src, v);
    }
    return v;
  }
}
