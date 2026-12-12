/** Patches: the `.5epatch` format and the engine that overlays it on content. Spec §3. */

export * from "./types";
export { parsePath, formatPath, isAddressableField, isAddressableKey, type PathSegment, type ParsedPath } from "./path";
export { ARRAY_MODES, LEAF_OBJECTS, arrayModeOf, arrayModeAt, isLeafObject, setIdentity, type ArrayMode } from "./array-modes";
export { canonicalJson, hashValue, sameValue, sha256Hex, ABSENT_HASH, HASH_PATTERN } from "./hash";
export { checkOp } from "./check";
export { parsePatch, parsePatchObject, type ParsedPatch } from "./parse";
export { applyPatches, APPLY_STALE_OPS, type ApplyOptions } from "./apply";
export { diff } from "./diff";
export { squash } from "./squash";
export { planStamp, stampsOf, stampText, type StampOutcome } from "./stamp";
export { changesOf, type ChangeSign, type EntityChange, type ChangeOptions } from "./changes";
