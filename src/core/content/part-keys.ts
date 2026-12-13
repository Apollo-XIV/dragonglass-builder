/**
 * Keys for the id-less part arrays: `modifiers` and `equipment`. A patch addresses one item of
 * such an array as `modifiers[<key>]`, so the key has to survive every edit that leaves the item
 * the same item. It is derived from what *names* the item, never from what describes it: fixing a
 * typo in a modifier's `value` or `text` must not change its key, or every patch against it would
 * go stale.
 *
 * - A modifier's base key is `${target}.${op}`: `abilities.con.score.add`, `senses.darkvision.base`.
 * - An equipment entry's base key is its `item` id, or `${item}#${slug(name)}` when the entry
 *   names the item (`srd:item:book#prayer-book`), else `currency` or `gold`. `quantity` and the
 *   amounts are what it describes, so they are not part of it.
 * - Within one array the first item with a base keeps it; a later one takes the first of
 *   `base.2`, `base.3`, ... not already taken, in order of appearance.
 *
 * Whitespace runs in a key become `-` and `]` is dropped, so a derived key is always valid.
 * The converter carries a copy of this file; `tests/fixtures/part-keys.vectors.json` is what
 * both are tested against, so a change here is a change there.
 */

/** The parts whose items carry a `key`. */
export const KEYED_PARTS = ["modifiers", "equipment"] as const;
export type KeyedPart = (typeof KEYED_PARTS)[number];

const tidy = (s: string): string => s.replace(/\s+/g, "-").replace(/]/g, "");

const field = (o: unknown, name: string): unknown =>
  o && typeof o === "object" && !Array.isArray(o) ? (o as Record<string, unknown>)[name] : undefined;

const text = (v: unknown): string => (typeof v === "string" ? v : "");

/** Non-empty, with no `]` and no whitespace: what a path's `name[key]` segment can carry. */
export function isValidPartKey(key: unknown): key is string {
  return typeof key === "string" && key.length > 0 && !/[\]\s]/.test(key);
}

/** A modifier's key before collisions: `${target}.${op}`. */
export function modifierKeyBase(modifier: unknown): string {
  return tidy(`${text(field(modifier, "target"))}.${text(field(modifier, "op"))}`);
}

/**
 * An equipment entry's key before collisions: the `item` id (with `#` and its `name`, lower-cased
 * and hyphenated, when it has one), else `currency` or `gold`. An entry with none of the three
 * is `entry`.
 */
export function equipmentKeyBase(entry: unknown): string {
  const item = text(field(entry, "item"));
  if (item) {
    const name = text(field(entry, "name")).trim().toLowerCase();
    return tidy(name ? `${item}#${name}` : item);
  }
  if (field(entry, "currency") !== undefined) return "currency";
  if (field(entry, "gold") !== undefined) return "gold";
  return "entry";
}

/** The base key function for a keyed part. */
export const KEY_BASES: Record<KeyedPart, (item: unknown) => string> = {
  modifiers: modifierKeyBase,
  equipment: equipmentKeyBase,
};

/**
 * Makes a list of base keys unique, in order: each takes the first of `base`, `base.2`,
 * `base.3`, ... that nothing before it (and nothing in `taken`) holds.
 */
export function assignKeys(bases: readonly string[], taken: Iterable<string> = []): string[] {
  const used = new Set(taken);
  return bases.map((base) => {
    let key = base;
    for (let n = 2; used.has(key); n++) key = `${base}.${n}`;
    used.add(key);
    return key;
  });
}

/** The keys a whole array of a keyed part gets, ignoring any keys its items already carry. */
export function partKeys(part: KeyedPart, items: readonly unknown[]): string[] {
  return assignKeys(items.map(KEY_BASES[part]));
}

/** A copy of the array with every item keyed afresh, `key` first. Items that are not objects are kept as they are. */
export function withPartKeys<T>(part: KeyedPart, items: readonly T[]): T[] {
  const keys = partKeys(part, items);
  return items.map((item, i) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return item;
    const { key: _old, ...rest } = item as Record<string, unknown>;
    return { key: keys[i], ...rest } as T;
  });
}

/** One keyed array inside an element, with its dotted path (`levels.3.effects[0].modifiers`). */
export interface KeyedArray {
  part: KeyedPart;
  path: string;
  items: unknown[];
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Every keyed array in an element: its own `modifiers` and `equipment`, its effects'
 * `modifiers`, and the same inside each `levels` entry.
 */
export function keyedArrays(element: unknown): KeyedArray[] {
  const out: KeyedArray[] = [];
  const holder = (h: Record<string, unknown>, at: string): void => {
    for (const part of KEYED_PARTS) {
      const items = h[part];
      if (Array.isArray(items)) out.push({ part, path: `${at}${part}`, items });
    }
    const effects = h.effects;
    if (Array.isArray(effects))
      effects.forEach((e, i) => {
        if (isObject(e) && Array.isArray(e.modifiers))
          out.push({ part: "modifiers", path: `${at}effects[${i}].modifiers`, items: e.modifiers });
      });
  };
  if (!isObject(element)) return out;
  holder(element, "");
  if (isObject(element.levels))
    for (const [level, entry] of Object.entries(element.levels)) if (isObject(entry)) holder(entry, `levels.${level}.`);
  return out;
}

/**
 * Keys every keyed item that has none, in place, leaving any key already there alone. What the
 * content wizard does before it saves, so a hand-typed modifier needs no key typed with it.
 */
export function fillPartKeys<T>(element: T): T {
  for (const { part, items } of keyedArrays(element)) {
    const objects = items.filter(isObject);
    const missing = objects.filter((item) => !isValidPartKey(item.key));
    if (!missing.length) continue;
    const taken = objects.filter((item) => isValidPartKey(item.key)).map((item) => item.key as string);
    const keys = assignKeys(missing.map(KEY_BASES[part]), taken);
    missing.forEach((item, i) => {
      const rest = { ...item };
      delete rest.key;
      for (const k of Object.keys(item)) delete item[k];
      Object.assign(item, { key: keys[i] }, rest);
    });
  }
  return element;
}
