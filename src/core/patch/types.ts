/**
 * The patch format (`.5epatch`, spec §3.1) and what applying patches returns (§3.5).
 */

import type { Diagnostic, Element } from "../types";

export const PATCH_FORMAT = "dragonglass-patch";
export const PATCH_SCHEMA_VERSION = 1;

export interface PatchAuthor {
  name: string;
  github?: string;
}

/** Which source an op was written against. Never read when applying: it explains staleness. */
export interface PatchOrigin {
  source: string;
  version: string;
}

interface OpCommon {
  /** The entity the op targets. A patch names entities, never sources. */
  id: string;
  /** An author handle, overriding the file's `authors` for this op. */
  by?: string;
  note?: string;
  origin?: PatchOrigin;
}

/** Add an entity, or replace one wholesale. */
export interface PutOp extends OpCommon {
  op: "put";
  value: Element;
  base?: string;
}
/** Tombstone: the entity is gone from this scope. */
export interface DeleteOp extends OpCommon {
  op: "delete";
  base?: string;
}
/** Set a value. On a keyed-array element path, inserts the element if it is absent. */
export interface SetOp extends OpCommon {
  op: "set";
  path: string;
  value: unknown;
  base?: string;
}
/** Remove a field, or a keyed-array element. */
export interface UnsetOp extends OpCommon {
  op: "unset";
  path: string;
  base?: string;
}
/** Add values not already in a set-like array. No base: includes and excludes commute. */
export interface IncludeOp extends OpCommon {
  op: "include";
  path: string;
  values: unknown[];
}
export interface ExcludeOp extends OpCommon {
  op: "exclude";
  path: string;
  values: unknown[];
}

export type PatchOp = PutOp | DeleteOp | SetOp | UnsetOp | IncludeOp | ExcludeOp;
export type PatchOpName = PatchOp["op"];
export const PATCH_OPS: readonly PatchOpName[] = ["put", "delete", "set", "unset", "include", "exclude"];

export interface Patch {
  format: typeof PATCH_FORMAT;
  schemaVersion: number;
  name?: string;
  description?: string;
  authors?: PatchAuthor[];
  ops: PatchOp[];
}

/** One patch in the evaluation order, under a stable identity the report can name. */
export interface PatchLayer {
  /** Stable layer identity: `local:path/to/x.5epatch`, or `<sourceKey>/<file>`. */
  id: string;
  name?: string;
  patch: Patch;
}

/** Looks an entity up in the merged sources, below every patch. */
export type EntityLookup = (id: string) => Element | undefined;

const TOMBSTONE: unique symbol = Symbol.for("dragonglass.patch.deleted");

/** An entity a `delete` removed from this scope. */
export interface Deleted {
  readonly [TOMBSTONE]: true;
}
export const DELETED: Deleted = Object.freeze({ [TOMBSTONE]: true as const });

export function isDeleted(v: unknown): v is Deleted {
  return typeof v === "object" && v !== null && (v as Record<symbol, unknown>)[TOMBSTONE] === true;
}

/** An op, by the layer it is in and its index in that layer's `ops`. */
export interface OpRef {
  layer: string;
  index: number;
}

/** Something about one op worth telling the user. */
export interface OpIssue extends OpRef {
  op: PatchOpName;
  id: string;
  path?: string;
  message: string;
}

export interface StaleOp extends OpIssue {
  /** The op's `base`. */
  expected: string;
  /** The hash of what was actually below the op. */
  actual: string;
  /** Whether it was applied anyway. See `APPLY_STALE_OPS`. */
  applied: boolean;
}

/** Diagnostics attached to an op: what an entity it touched failed validation with. */
export interface OpDiagnostics extends OpRef {
  id: string;
  diagnostics: Diagnostic[];
}

export interface LayerReport {
  layer: string;
  /** Indices of the ops that took effect (stale ones included, when they are applied). */
  applied: number[];
  stale: StaleOp[];
  /** Their entity, or a keyed element on their path, isn't there. Kept, not applied. */
  orphans: OpIssue[];
  /** Couldn't apply for a structural reason: a path through a number, a set-like op on an object. */
  invalid: OpIssue[];
  /** Validation diagnostics of entities these ops touched (spec §3.6). */
  diagnostics: OpDiagnostics[];
  /**
   * With `hashBelow`, the hash of what each op that takes a base found where it lands, by op
   * index: the value its `base` is compared against, so the one to stamp on it.
   */
  below?: Record<number, string>;
}

/** Who made a part of an entity what it is. */
export interface BlameEntry {
  id: string;
  /** `""` for the entity as a whole (`put`, `delete`). */
  path: string;
  /**
   * The ops that made the final value, in the order applied: one `set`, or a `set` and the
   * `include`s and `exclude`s laid on it after.
   */
  ops: OpRef[];
  /** Earlier ops whose effect at this path, or under it, these replaced. */
  overrode: OpRef[];
}

/** An overlaid entity that failed validation, so the scope keeps the unpatched one. */
export interface RejectedEntity {
  id: string;
  /** The entity as the patches made it, for showing what went wrong. */
  patched: Element;
  diagnostics: Diagnostic[];
  /** Every op that touched it. */
  ops: OpRef[];
}

export interface OverlayResult {
  /**
   * The materialised overlay: the final state of every entity an op changed and that
   * passed validation. An id missing here reads from the base, which is also what a
   * rejected entity falls back to — so a consumer never needs to look at `rejected`
   * to know what to use.
   */
  entities: Map<string, Element | Deleted>;
  /** Entities whose patched form failed validation and were left out of `entities`. */
  rejected: Map<string, RejectedEntity>;
  blame: BlameEntry[];
  /** One per layer, in layer order. */
  report: LayerReport[];
}
