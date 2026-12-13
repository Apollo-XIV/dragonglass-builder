/**
 * Patch paths (spec §3.2). A path is segments separated by `.`; a segment is an object key,
 * or `name[k]`, which picks the element of keyed array `name` whose `id` or `key` is `k`.
 * Inside brackets everything but `]` is literal, so ids with `.` and `:` need no escaping:
 * `effects[srd:dwarf:darkvision].modifiers[senses.darkvision.base].value`.
 */

export interface PathSegment {
  /** The object key: the field itself, or the keyed array a bracket selects from. */
  field: string;
  /** The `id` or `key` selected from the array, when the segment has brackets. */
  key?: string;
}

export type ParsedPath = { ok: true; segments: PathSegment[] } | { ok: false; error: string };

/** Fields a path may not start at: changing them would change which entity it is. */
const IDENTITY_FIELDS = ["id"];

export function parsePath(path: string): ParsedPath {
  if (typeof path !== "string" || path === "") return { ok: false, error: "path is empty" };
  const segments: PathSegment[] = [];
  let i = 0;
  while (i < path.length) {
    const start = i;
    while (i < path.length && path[i] !== "." && path[i] !== "[") {
      if (path[i] === "]") return { ok: false, error: `unexpected "]" at ${i} in "${path}"` };
      i++;
    }
    const field = path.slice(start, i);
    if (!field) return { ok: false, error: `empty segment at ${start} in "${path}"` };
    let key: string | undefined;
    if (path[i] === "[") {
      const close = path.indexOf("]", i + 1);
      if (close < 0) return { ok: false, error: `unclosed "[" at ${i} in "${path}"` };
      key = path.slice(i + 1, close);
      if (!key) return { ok: false, error: `empty brackets at ${i} in "${path}"` };
      i = close + 1;
      if (i < path.length && path[i] !== ".")
        return { ok: false, error: `expected "." or the end after "]" at ${i} in "${path}"` };
    }
    segments.push(key === undefined ? { field } : { field, key });
    if (path[i] === ".") {
      i++;
      if (i === path.length) return { ok: false, error: `path ends with "." in "${path}"` };
    }
  }
  if (segments.length === 1 && segments[0].key === undefined && IDENTITY_FIELDS.includes(segments[0].field))
    return { ok: false, error: `"${segments[0].field}" is the entity's identity and can't be patched` };
  return { ok: true, segments };
}

export function formatPath(segments: readonly PathSegment[]): string {
  return segments.map((s) => (s.key === undefined ? s.field : `${s.field}[${s.key}]`)).join(".");
}

/** Whether an object key can be named in a path at all. Keys with `.`, `[` or `]` can't. */
export function isAddressableField(field: string): boolean {
  return field !== "" && !/[.[\]]/.test(field);
}

/** Whether a keyed-array key can sit inside brackets. */
export function isAddressableKey(key: string): boolean {
  return key !== "" && !key.includes("]");
}

/** True when `inner` is `outer` or lies under it, segment by segment. */
export function pathContains(outer: string, inner: string): boolean {
  if (outer === "") return true;
  return inner === outer || inner.startsWith(`${outer}.`);
}
