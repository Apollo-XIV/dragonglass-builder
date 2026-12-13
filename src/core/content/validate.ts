/**
 * Structural validation with degradation. The guiding rule from the spec: anything
 * the engine doesn't recognise is kept and shown as text with a warning badge. Only
 * a missing id, kind, name or source makes an element unusable.
 */

import {
  ABILITIES,
  ACTIVATIONS,
  ATTACK_TYPES,
  MODIFIER_OPS,
  PROFICIENCY_LEVELS,
  RECHARGE_TRIGGERS,
  SCALED_FIELDS,
  SOURCEBOOK_CATEGORIES,
  BROWSE_CATEGORY_KEYS,
  SPELL_GRANT_MODES,
  type ChoiceDef,
  type Diagnostic,
  type Modifier,
  type Requirement,
  type ResourceDef,
} from "../types";
import { checkDice, checkExpression, isDiceNotation, mentionsSpent } from "../expr/evaluate";
import { isValidPartKey, keyedArrays, partKeys } from "./part-keys";

const KNOWN_PARTS = ["grants", "choices", "modifiers", "resources", "actions", "effects", "innateSpells", "spellListAdditions", "equipment"] as const;

/** Parts a class/subclass level entry may carry, mirroring element parts. */
const LEVEL_PARTS = KNOWN_PARTS;

export interface ValidationResult {
  /** False when the element can't be indexed at all. */
  usable: boolean;
  diagnostics: Diagnostic[];
}

function err(code: Diagnostic["code"], message: string, subject: string | undefined, path?: string): Diagnostic {
  return { severity: "error", code, message, subject, path };
}
function warn(code: Diagnostic["code"], message: string, subject: string | undefined, path?: string): Diagnostic {
  return { severity: "warning", code, message, subject, path };
}

function validateModifier(m: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!m || typeof m !== "object" || Array.isArray(m)) {
    out.push(err("invalid-element", "modifier must be an object", subject, path));
    return;
  }
  const mod = m as Partial<Modifier> & Record<string, unknown>;
  if (typeof mod.target !== "string" || !mod.target)
    out.push(err("invalid-element", "modifier needs a target stat path", subject, path));
  if (typeof mod.op !== "string") {
    out.push(err("invalid-element", "modifier needs an op", subject, path));
  } else if (!(MODIFIER_OPS as readonly string[]).includes(mod.op)) {
    out.push(warn("unknown-op", `unknown modifier op "${mod.op}"; shown as text`, subject, path));
  }
  const numericOps = ["add", "multiply", "set", "min", "max", "base"];
  if (typeof mod.op === "string" && numericOps.includes(mod.op)) {
    if (mod.value === undefined) {
      out.push(err("invalid-element", `op "${mod.op}" needs a value`, subject, path));
    } else if (isDiceNotation(mod.value)) {
      // Dice are a damage rider ("an extra 1d6"), which only an `add` to damage can carry.
      const e =
        mod.op === "add" && typeof mod.target === "string" && mod.target.startsWith("damage.")
          ? checkDice(mod.value)
          : `dice are only allowed as "add" on a "damage.*" target, not "${mod.op}" on "${String(mod.target)}"`;
      if (e) out.push(warn("expression-error", e, subject, `${path}.value`));
    } else if (typeof mod.value === "number" || typeof mod.value === "string") {
      const e = checkExpression(mod.value);
      if (e) out.push(warn("expression-error", e, subject, `${path}.value`));
    } else {
      out.push(err("invalid-element", `op "${mod.op}" needs a number or expression`, subject, path));
    }
  }
  if (mod.op === "include" && !Array.isArray(mod.value) && typeof mod.value !== "string")
    out.push(err("invalid-element", 'op "include" needs a string or array of strings', subject, path));
  if (
    mod.op === "proficiency" &&
    !(PROFICIENCY_LEVELS as readonly string[]).includes(String(mod.value ?? "proficient"))
  )
    out.push(
      warn("invalid-element", `unknown proficiency level "${String(mod.value)}"`, subject, path),
    );
  if (mod.when !== undefined) {
    const w = mod.when as unknown as Record<string, unknown>;
    if (!w || typeof w !== "object" || typeof w.text !== "string")
      out.push(err("invalid-element", "when needs a text description", subject, `${path}.when`));
  }
}

/**
 * Every modifier and equipment line carries a `key` a patch can address it by: present, valid,
 * and unique within its array. A key problem never makes the element unusable — it only means a
 * patch can't reach that item — so these are errors the index still loads past.
 */
function validatePartKeys(el: Record<string, unknown>, subject: string | undefined, out: Diagnostic[]): void {
  for (const { part, path, items } of keyedArrays(el)) {
    const derived = partKeys(part, items);
    const seen = new Set<string>();
    const noun = part === "modifiers" ? "modifier" : "equipment entry";
    items.forEach((item, i) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return;
      const key = (item as Record<string, unknown>).key;
      const at = `${path}[${i}].key`;
      if (key === undefined) out.push(err("invalid-key", `${noun} needs a key: "${derived[i]}"`, subject, at));
      else if (!isValidPartKey(key))
        out.push(err("invalid-key", `${noun} key ${JSON.stringify(key)} must be non-empty text with no "]" or whitespace`, subject, at));
      else if (seen.has(key)) out.push(err("invalid-key", `${noun} key "${key}" is already used in this list`, subject, at));
      if (typeof key === "string") seen.add(key);
    });
  }
}

/**
 * A patch path separates segments with `.` and selects from arrays with `[`, so no object key
 * may contain either. A `cost` is the exception: its keys are pool keys (`slots.1`), and a cost
 * is patched whole.
 */
function validateObjectKeys(v: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (Array.isArray(v)) {
    v.forEach((x, i) => validateObjectKeys(x, subject, `${path}[${i}]`, out));
    return;
  }
  if (!v || typeof v !== "object") return;
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    const at = path ? `${path}.${k}` : k;
    if (/[.[]/.test(k))
      out.push(err("invalid-key", `the key "${k}" can't contain "." or "[", which a patch path reads as syntax`, subject, at));
    if (k !== "cost") validateObjectKeys(x, subject, at, out);
  }
}

/** A filter says what it matches, or lists alternatives that each do; never both. */
function validateFilter(f: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!f || typeof f !== "object" || Array.isArray(f)) {
    out.push(err("invalid-element", "a filter must be an object", subject, path));
    return;
  }
  const filter = f as Record<string, unknown>;
  if (filter.anyOf !== undefined) {
    if (!Array.isArray(filter.anyOf) || filter.anyOf.length === 0) {
      out.push(err("invalid-element", "anyOf must be a non-empty array of filters", subject, `${path}.anyOf`));
      return;
    }
    const others = Object.keys(filter).filter((k) => k !== "anyOf" && !k.startsWith("x-"));
    if (others.length)
      out.push(err("invalid-element", `a filter with anyOf carries nothing else (found ${others.join(", ")})`, subject, path));
    filter.anyOf.forEach((alternative, i) => validateFilter(alternative, subject, `${path}.anyOf[${i}]`, out));
    return;
  }
  if (filter.kind === undefined && filter.tags === undefined && filter.ids === undefined && filter.allTags === undefined)
    out.push(err("invalid-element", "a filter needs at least one of kind, tags, allTags, ids, or anyOf", subject, path));
}

function validateChoice(c: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!c || typeof c !== "object" || Array.isArray(c)) {
    out.push(err("invalid-element", "choice must be an object", subject, path));
    return;
  }
  const ch = c as Partial<ChoiceDef> & Record<string, unknown>;
  if (typeof ch.id !== "string" || !ch.id)
    out.push(err("invalid-element", "choice needs an id", subject, path));
  if (typeof ch.count !== "number" || ch.count < 1)
    out.push(err("invalid-element", "choice needs a count of at least 1", subject, path));
  if (!ch.from || typeof ch.from !== "object")
    out.push(err("invalid-element", "choice needs a `from` filter", subject, path));
  else validateFilter(ch.from, subject, `${path}.from`, out);
  if (ch.repeatable !== undefined && typeof ch.repeatable !== "boolean")
    out.push(err("invalid-element", "choice `repeatable` must be a boolean", subject, path));
  if (ch.repeatable === true && typeof ch.count === "number" && ch.count < 2)
    out.push(
      warn(
        "invalid-element",
        "`repeatable` does nothing on a choice that only makes one pick",
        subject,
        path,
      ),
    );
  if (ch.mode !== undefined && !(SPELL_GRANT_MODES as readonly unknown[]).includes(ch.mode))
    out.push(warn("invalid-element", `unknown mode "${String(ch.mode)}"; the picks are treated as always-prepared`, subject, `${path}.mode`));
  else if (ch.mode !== undefined && ch.from && typeof ch.from === "object" && (ch.from as { kind?: unknown }).kind !== undefined
    && (ch.from as { kind?: unknown }).kind !== "spell")
    out.push(warn("invalid-element", "`mode` only applies to a choice of spells", subject, `${path}.mode`));
  if (ch.counts !== undefined) {
    if (typeof ch.counts !== "boolean") out.push(warn("invalid-element", "counts must be true or false", subject, `${path}.counts`));
    else if (ch.mode !== "learned")
      out.push(warn("invalid-element", 'counts only means something with mode "learned"', subject, `${path}.counts`));
  }
  if (ch.maxPer !== undefined && (typeof ch.maxPer !== "number" || ch.maxPer < 1))
    out.push(err("invalid-element", "choice `maxPer` must be a number of at least 1", subject, path));
  if (ch.maxPer !== undefined && ch.repeatable !== true)
    out.push(
      warn(
        "invalid-element",
        "`maxPer` does nothing without `repeatable`, since each option can only be taken once",
        subject,
        path,
      ),
    );
  if (ch.to !== undefined && ch.to !== "inventory")
    out.push(warn("invalid-element", `unknown destination "${String(ch.to)}"; the picks are only referenced`, subject, `${path}.to`));
  else if (ch.to === "inventory" && ch.from && typeof ch.from === "object" && (ch.from as { kind?: unknown }).kind !== undefined
    && (ch.from as { kind?: unknown }).kind !== "item")
    out.push(warn("invalid-element", "`to: \"inventory\"` only applies to a choice of items", subject, `${path}.to`));
  if (ch.requires) validateRequirement(ch.requires, subject, `${path}.requires`, out);
}

const CURRENCIES = ["cp", "sp", "ep", "gp", "pp"];

function validateEquipment(e: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!e || typeof e !== "object" || Array.isArray(e)) {
    out.push(err("invalid-element", "equipment entry must be an object", subject, path));
    return;
  }
  const entry = e as Record<string, unknown>;
  const kinds = ["item", "currency", "gold"].filter((k) => entry[k] !== undefined);
  if (kinds.length !== 1)
    out.push(err("invalid-element", "an equipment entry has exactly one of item, currency and gold", subject, path));
  if (entry.item !== undefined && (typeof entry.item !== "string" || !entry.item))
    out.push(err("invalid-element", "equipment `item` must be an element id", subject, `${path}.item`));
  if (entry.name !== undefined && (typeof entry.name !== "string" || !entry.name.trim() || entry.item === undefined))
    out.push(err("invalid-element", "equipment `name` must be text, and goes with an `item`", subject, `${path}.name`));
  if (entry.quantity !== undefined && (typeof entry.quantity !== "number" || !Number.isInteger(entry.quantity) || entry.quantity < 1))
    out.push(err("invalid-element", "equipment `quantity` must be a whole number of at least 1", subject, `${path}.quantity`));
  if (entry.currency !== undefined) {
    const c = entry.currency;
    if (!c || typeof c !== "object" || Array.isArray(c))
      out.push(err("invalid-element", "equipment `currency` must be an object", subject, `${path}.currency`));
    else
      for (const [k, v] of Object.entries(c as Record<string, unknown>))
        if (!CURRENCIES.includes(k) || typeof v !== "number" || v < 0)
          out.push(err("invalid-element", `currency "${k}" must be one of ${CURRENCIES.join(", ")} with a number of at least 0`, subject, `${path}.currency.${k}`));
  }
  if (entry.gold !== undefined) {
    const g = entry.gold as { dice?: unknown; multiplier?: unknown } | null;
    if (!g || typeof g !== "object" || Array.isArray(g))
      out.push(err("invalid-element", "equipment `gold` must be an object", subject, `${path}.gold`));
    else {
      if (g.dice !== undefined && (typeof g.dice !== "string" || !isDiceNotation(g.dice)))
        out.push(err("expression-error", `gold dice "${String(g.dice)}" do not parse as dice notation`, subject, `${path}.gold.dice`));
      if (g.multiplier !== undefined && (typeof g.multiplier !== "number" || g.multiplier <= 0))
        out.push(err("invalid-element", "gold `multiplier` must be a number above 0", subject, `${path}.gold.multiplier`));
      if (g.dice === undefined && g.multiplier === undefined)
        out.push(err("invalid-element", "gold needs `dice`, `multiplier` or both", subject, `${path}.gold`));
    }
  }
}

function validateContents(c: unknown, subject: string | undefined, out: Diagnostic[]): void {
  if (!Array.isArray(c)) {
    out.push(err("invalid-element", "contents must be an array", subject, "contents"));
    return;
  }
  c.forEach((p, i) => {
    const packed = p as { item?: unknown; quantity?: unknown } | null;
    const path = `contents[${i}]`;
    if (!packed || typeof packed !== "object" || typeof packed.item !== "string" || !packed.item)
      out.push(err("invalid-element", "a packed item needs an item element id", subject, path));
    if (packed && packed.quantity !== undefined && (typeof packed.quantity !== "number" || !Number.isInteger(packed.quantity) || packed.quantity < 1))
      out.push(err("invalid-element", "packed `quantity` must be a whole number of at least 1", subject, `${path}.quantity`));
  });
}

function validateResource(r: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!r || typeof r !== "object" || Array.isArray(r)) {
    out.push(err("invalid-element", "resource must be an object", subject, path));
    return;
  }
  const res = r as Partial<ResourceDef> & Record<string, unknown>;
  if (typeof res.id !== "string" || !res.id)
    out.push(err("invalid-element", "resource needs an id", subject, path));
  if (typeof res.name !== "string" || !res.name)
    out.push(warn("invalid-element", "resource has no name", subject, path));
  if (res.max === undefined) out.push(err("invalid-element", "resource needs a max", subject, path));
  else {
    const e = checkExpression(res.max as string | number);
    if (e) out.push(warn("expression-error", e, subject, `${path}.max`));
  }
  if (!Array.isArray(res.recharge)) {
    out.push(err("invalid-element", "resource needs a recharge list (empty if it never recharges)", subject, path));
  } else {
    res.recharge.forEach((rule, i) => validateRecharge(rule, subject, `${path}.recharge[${i}]`, out));
  }
}

function validateRecharge(r: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!r || typeof r !== "object" || Array.isArray(r)) {
    out.push(err("invalid-element", 'recharge rule must be { "on", "amount" }', subject, path));
    return;
  }
  const rule = r as Record<string, unknown>;
  if (!(RECHARGE_TRIGGERS as readonly unknown[]).includes(rule.on))
    out.push(warn("invalid-element", `unknown recharge trigger "${String(rule.on)}"; the rule is ignored`, subject, `${path}.on`));
  if (rule.amount === undefined) out.push(err("invalid-element", 'recharge rule needs an amount ("all" or an expression)', subject, path));
  else if (rule.amount !== "all") {
    const e = checkExpression(rule.amount as string | number);
    if (e) out.push(warn("expression-error", e, subject, `${path}.amount`));
  }
  if (rule.text !== undefined && typeof rule.text !== "string")
    out.push(warn("invalid-element", "recharge text must be a string; ignored", subject, `${path}.text`));
  if (rule.on === "special" && typeof rule.text !== "string")
    out.push(warn("invalid-element", 'a "special" recharge has no description without text', subject, `${path}.text`));
}

/**
 * An action's own checks. `spellLevel` is the level of the spell it belongs to, and absent on
 * anything that is not a spell: slot scaling and slot costs are judged by it.
 */
function validateAction(a: unknown, subject: string | undefined, path: string, out: Diagnostic[], spellLevel?: number): void {
  if (!a || typeof a !== "object" || Array.isArray(a)) {
    out.push(err("invalid-element", "action must be an object", subject, path));
    return;
  }
  const act = a as Record<string, unknown>;
  if (typeof act.id !== "string" || !act.id)
    out.push(err("invalid-element", "action needs an id", subject, path));
  if (typeof act.activation !== "string" || !act.activation)
    out.push(err("invalid-element", "action needs an activation", subject, path));
  if (act.cost !== undefined) {
    const chosen = validateCost(act.cost, subject, `${path}.cost`, out);
    if (chosen === false)
      for (const field of ["damage", "heal", "duration"])
        if (mentionsSpent(act[field] as string | undefined))
          out.push(warn("expression-error", `${field} uses @spent, but no cost of this action is a chosen amount`, subject, `${path}.${field}`));
  }
  if (act.save !== undefined) {
    const s = act.save as Record<string, unknown>;
    if (!s || typeof s !== "object" || !(ABILITIES as readonly string[]).includes(String(s.ability)))
      out.push(err("invalid-element", "save needs a valid ability", subject, `${path}.save`));
    if (s && s.dc !== undefined) {
      const e = checkExpression(s.dc as string | number);
      if (e) out.push(warn("expression-error", e, subject, `${path}.save.dc`));
    }
  }
  if (act.attack !== undefined) validateAttack(act.attack, subject, `${path}.attack`, out);
  for (const field of ["count", "targets"])
    if (act[field] !== undefined && !(Number.isInteger(act[field]) && (act[field] as number) > 0))
      out.push(warn("invalid-element", `${field} must be a positive whole number`, subject, `${path}.${field}`));
  if (act.countNoun !== undefined && typeof act.countNoun !== "string")
    out.push(warn("invalid-element", "countNoun must be a word", subject, `${path}.countNoun`));
  if (act.scaling !== undefined) validateScaling(act, subject, `${path}.scaling`, out, spellLevel);
  if (spellLevel !== undefined && act.cost && typeof act.cost === "object")
    for (const key of Object.keys(act.cost))
      if (/^slots\.\d+$/.test(key))
        out.push(warn("spell-action-slot-cost", `a spell's action should not spend "${key}": casting the spell spends the slot`, subject, `${path}.cost`));
}

/** The fields of one step of scaling, and whether the action has each to scale. */
function validateScaledFields(
  fields: unknown,
  act: Record<string, unknown>,
  subject: string | undefined,
  path: string,
  out: Diagnostic[],
  replaces: boolean,
): void {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) {
    out.push(warn("invalid-element", "a step of scaling must be an object of damage, heal, count or targets", subject, path));
    return;
  }
  const f = fields as Record<string, unknown>;
  for (const key of ["damage", "heal"])
    if (f[key] !== undefined) {
      const e = typeof f[key] === "string" ? checkDice(f[key] as string) : `${key} must be dice notation`;
      if (e) out.push(warn("expression-error", e, subject, `${path}.${key}`));
    }
  for (const key of ["count", "targets"])
    if (f[key] !== undefined && !(Number.isInteger(f[key]) && (f[key] as number) > 0))
      out.push(warn("invalid-element", `${key} must be a positive whole number`, subject, `${path}.${key}`));
  // A tier replaces, so it may bring a field the action lacks (True Strike's damage); a slot
  // step adds, and adding to nothing does nothing.
  if (!replaces)
    for (const key of SCALED_FIELDS)
      if (f[key] !== undefined && act[key] === undefined)
        out.push(warn("invalid-element", `scales ${key}, which the action does not have; the step is applied to nothing`, subject, `${path}.${key}`));
}

function validateScaling(
  act: Record<string, unknown>,
  subject: string | undefined,
  path: string,
  out: Diagnostic[],
  spellLevel: number | undefined,
): void {
  const scaling = act.scaling as Record<string, unknown> | null;
  if (!scaling || typeof scaling !== "object" || Array.isArray(scaling)) {
    out.push(warn("invalid-element", "scaling must be an object of slot and level", subject, path));
    return;
  }
  for (const key of Object.keys(scaling))
    if (key !== "slot" && key !== "level" && !key.startsWith("x-"))
      out.push(warn("unknown-part", `unknown scaling "${key}"; kept as data`, subject, `${path}.${key}`));
  if (scaling.slot !== undefined) {
    if (spellLevel === undefined)
      out.push(warn("invalid-element", "scaling.slot is read only on a spell's action; ignored", subject, `${path}.slot`));
    else if (spellLevel === 0)
      out.push(warn("invalid-element", "a cantrip is never cast with a slot; scaling.slot is ignored", subject, `${path}.slot`));
    validateScaledFields(scaling.slot, act, subject, `${path}.slot`, out, false);
    const every = (scaling.slot as Record<string, unknown> | null)?.every;
    if (every !== undefined && !(Number.isInteger(every) && (every as number) > 0))
      out.push(warn("invalid-element", "every must be a positive whole number; 1 is used", subject, `${path}.slot.every`));
  }
  if (scaling.level !== undefined) {
    const level = scaling.level as Record<string, unknown> | null;
    if (!level || typeof level !== "object" || Array.isArray(level)) {
      out.push(warn("invalid-element", "scaling.level must map character levels to fields", subject, `${path}.level`));
      return;
    }
    for (const [key, fields] of Object.entries(level)) {
      const at = Number(key);
      if (!Number.isInteger(at) || at < 1 || at > 20)
        out.push(warn("invalid-element", `"${key}" is not a character level from 1 to 20`, subject, `${path}.level.${key}`));
      validateScaledFields(fields, act, subject, `${path}.level.${key}`, out, true);
    }
  }
}

/**
 * A cost: a map of pool key to a fixed amount or a chosen `{ min, max? }` range. Returns
 * whether any amount is chosen, or undefined when the cost was not a map at all.
 */
function validateCost(cost: unknown, subject: string | undefined, path: string, out: Diagnostic[]): boolean | undefined {
  if (!cost || typeof cost !== "object" || Array.isArray(cost)) {
    out.push(err("invalid-element", "cost must be a map of pool to amount", subject, path));
    return undefined;
  }
  let chosen = false;
  for (const [key, amount] of Object.entries(cost as Record<string, unknown>)) {
    if (typeof amount === "number") continue;
    const range = amount as Record<string, unknown> | null;
    const isExpr = (v: unknown): boolean => typeof v === "number" || typeof v === "string";
    if (!range || typeof range !== "object" || Array.isArray(range) || !isExpr(range.min) || (range.max !== undefined && !isExpr(range.max))) {
      out.push(err("invalid-element", `cost "${key}" must be a number or { min, max? } of expressions`, subject, path));
      continue;
    }
    chosen = true;
    for (const bound of ["min", "max"] as const) {
      if (range[bound] === undefined) continue;
      const e = checkExpression(range[bound] as string | number);
      if (e) out.push(warn("expression-error", e, subject, `${path}.${key}.${bound}`));
    }
  }
  return chosen;
}

/** An action's attack roll: the type picks the bonus, so it has to be one the resolver knows. */
function validateAttack(a: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!a || typeof a !== "object" || Array.isArray(a)) {
    out.push(err("invalid-element", "attack must be an object with a type", subject, path));
    return;
  }
  const attack = a as Record<string, unknown>;
  if (!(ATTACK_TYPES as readonly unknown[]).includes(attack.type))
    out.push(err("invalid-element", `attack.type must be one of ${ATTACK_TYPES.join(", ")}`, subject, `${path}.type`));
  if (attack.ability !== undefined && !(ABILITIES as readonly unknown[]).includes(attack.ability))
    out.push(err("invalid-element", `attack.ability must be one of ${ABILITIES.join(", ")}`, subject, `${path}.ability`));
  if (attack.proficient !== undefined && typeof attack.proficient !== "boolean")
    out.push(warn("invalid-element", "attack.proficient must be true or false; treated as true", subject, `${path}.proficient`));
  if (attack.bonus !== undefined) {
    const e = typeof attack.bonus === "number" || typeof attack.bonus === "string" ? checkExpression(attack.bonus) : "must be an expression";
    if (e) out.push(warn("expression-error", e, subject, `${path}.bonus`));
  }
}

const PROVENANCE_PARTS = ["modifiers", "resources", "actions", "effects", "innateSpells", "spellListAdditions", "choices"] as const;

/** A part's provenance is a note about it: a malformed one is dropped, never a reason to refuse the part. */
function validateProvenances(el: Record<string, unknown>, subject: string | undefined, out: Diagnostic[]): void {
  const check = (owner: Record<string, unknown>, base: string): void => {
    for (const part of PROVENANCE_PARTS) {
      const list = owner[part];
      if (!Array.isArray(list)) continue;
      list.forEach((item, i) => {
        if (!item || typeof item !== "object" || (item as Record<string, unknown>).provenance === undefined) return;
        const p = (item as { provenance: unknown }).provenance as Record<string, unknown> | null;
        if (!p || typeof p !== "object" || Array.isArray(p) || typeof p.source !== "string" || !p.source || typeof p.review !== "string" || !p.review)
          out.push(warn("invalid-element", 'provenance must be { "source", "review" } of non-empty strings; ignored', subject, `${base}${part}[${i}].provenance`));
      });
    }
  };
  check(el, "");
  const levels = el.levels;
  if (levels && typeof levels === "object" && !Array.isArray(levels))
    for (const [lvl, entry] of Object.entries(levels as Record<string, unknown>))
      if (entry && typeof entry === "object") check(entry as Record<string, unknown>, `levels.${lvl}.`);
}

function validateGrant(g: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (typeof g === "string") return;
  if (!g || typeof g !== "object" || typeof (g as Record<string, unknown>).id !== "string") {
    out.push(err("invalid-element", "grant must be an id or {id}", subject, path));
    return;
  }
  const grant = g as Record<string, unknown>;
  if (grant.mode !== undefined && !(SPELL_GRANT_MODES as readonly unknown[]).includes(grant.mode))
    out.push(warn("invalid-element", `unknown grant mode "${String(grant.mode)}"; treated as always-prepared`, subject, `${path}.mode`));
  if (grant.counts !== undefined) {
    if (typeof grant.counts !== "boolean") out.push(warn("invalid-element", "counts must be true or false", subject, `${path}.counts`));
    else if (grant.mode !== "learned")
      out.push(warn("invalid-element", 'counts only means something with mode "learned"', subject, `${path}.counts`));
  }
}

/** The id of every choice an element declares, on itself or in any of its level entries. */
function declaredChoices(el: Record<string, unknown>): string[] {
  const ids: string[] = [];
  const add = (list: unknown): void => {
    if (Array.isArray(list)) for (const c of list) if (typeof (c as { id?: unknown } | null)?.id === "string") ids.push((c as { id: string }).id);
  };
  add(el.choices);
  const levels = el.levels;
  if (levels && typeof levels === "object" && !Array.isArray(levels))
    for (const entry of Object.values(levels as Record<string, unknown>))
      if (entry && typeof entry === "object") add((entry as Record<string, unknown>).choices);
  return ids;
}

/** Checks a `{ choice }` reference: it names a choice the owning element declares somewhere. */
function choiceRef(v: unknown, declaredIds: string[], subject: string | undefined, path: string, out: Diagnostic[]): void {
  const id = (v as { choice?: unknown }).choice;
  if (typeof id !== "string" || !id) {
    out.push(err("invalid-element", "a choice reference needs the id of a choice", subject, `${path}.choice`));
    return;
  }
  if (!declaredIds.includes(id))
    out.push(warn("unresolved-reference", `choice "${id}" is not declared anywhere in this element, so it will never be answered`, subject, `${path}.choice`));
}

const isRef = (v: unknown): boolean => !!v && typeof v === "object" && !Array.isArray(v);

function validateInnate(
  s: unknown,
  declaredIds: string[],
  subject: string | undefined,
  path: string,
  out: Diagnostic[],
): void {
  if (!s || typeof s !== "object" || Array.isArray(s)) {
    out.push(err("invalid-element", "innate spell must be an object", subject, path));
    return;
  }
  const spell = s as Record<string, unknown>;
  if (isRef(spell.spell)) choiceRef(spell.spell, declaredIds, subject, `${path}.spell`, out);
  else if (typeof spell.spell !== "string" || !spell.spell)
    out.push(err("invalid-element", "innate spell needs the id of a spell, or a choice", subject, `${path}.spell`));
  if (isRef(spell.ability)) choiceRef(spell.ability, declaredIds, subject, `${path}.ability`, out);
  else if (spell.ability !== undefined && !(ABILITIES as readonly unknown[]).includes(spell.ability))
    out.push(warn("invalid-element", `unknown ability "${String(spell.ability)}"; the class's is used`, subject, `${path}.ability`));
  if (spell.uses !== undefined) {
    const e = checkExpression(spell.uses as string | number);
    if (e) out.push(warn("expression-error", e, subject, `${path}.uses`));
  }
  if (spell.recharge !== undefined) {
    if (!Array.isArray(spell.recharge)) out.push(err("invalid-element", "recharge must be an array of rules", subject, `${path}.recharge`));
    else spell.recharge.forEach((rule, i) => validateRecharge(rule, subject, `${path}.recharge[${i}]`, out));
    if (spell.uses === undefined)
      out.push(warn("invalid-element", "recharge on an at-will spell has nothing to recharge", subject, `${path}.recharge`));
  }
  if (spell.castAt !== undefined && !(Number.isInteger(spell.castAt) && (spell.castAt as number) >= 1 && (spell.castAt as number) <= 9))
    out.push(warn("invalid-element", "castAt must be a slot level from 1 to 9; ignored", subject, `${path}.castAt`));
  if (spell.cost !== undefined) {
    validateCost(spell.cost, subject, `${path}.cost`, out);
    if (spell.uses !== undefined)
      out.push(err("invalid-element", "an innate spell is cast from its own pool (uses) or another's (cost), not both", subject, `${path}.cost`));
  }
}

function validateListAddition(a: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!a || typeof a !== "object" || Array.isArray(a)) {
    out.push(err("invalid-element", "spell list addition must be an object", subject, path));
    return;
  }
  const add = a as Record<string, unknown>;
  const ids = (key: "spells" | "fromClasses"): void => {
    const v = add[key];
    if (v === undefined) return;
    if (!Array.isArray(v) || v.some((x) => typeof x !== "string" || !x))
      out.push(err("invalid-element", `${key} must be an array of ids`, subject, `${path}.${key}`));
  };
  ids("spells");
  ids("fromClasses");
  if (add.class !== undefined && (typeof add.class !== "string" || !add.class))
    out.push(err("invalid-element", 'class must be a class id, or "any" for every class the character casts with', subject, `${path}.class`));
  if (add.spells === undefined && add.fromClasses === undefined)
    out.push(warn("invalid-element", "adds nothing: give spells or fromClasses", subject, path));
}

function validateEffect(e: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!e || typeof e !== "object" || Array.isArray(e)) {
    out.push(err("invalid-element", "effect must be an object", subject, path));
    return;
  }
  const eff = e as Record<string, unknown>;
  if (typeof eff.id !== "string" || !eff.id)
    out.push(err("invalid-element", "effect needs an id", subject, path));
  if (typeof eff.name !== "string" || !eff.name)
    out.push(warn("invalid-element", "effect has no name", subject, path));
  if (Array.isArray(eff.modifiers))
    eff.modifiers.forEach((m, i) => validateModifier(m, subject, `${path}.modifiers[${i}]`, out));
}

function validatePredicate(p: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!p || typeof p !== "object" || Array.isArray(p)) {
    out.push(err("invalid-element", "predicate must be an object", subject, path));
    return;
  }
  const pred = p as Record<string, unknown>;
  // A nested requirement is a valid predicate.
  if (pred.all || pred.any || pred.not) {
    validateRequirement(pred as Requirement, subject, path, out);
    return;
  }
  switch (String(pred.type)) {
    case "class-level":
      if (typeof pred.class !== "string" || typeof pred.min !== "number")
        out.push(err("invalid-element", "class-level needs class and min", subject, path));
      break;
    case "level":
      if (typeof pred.min !== "number")
        out.push(err("invalid-element", "level needs min", subject, path));
      break;
    case "ability":
      if (!(ABILITIES as readonly string[]).includes(String(pred.ability)) || typeof pred.min !== "number")
        out.push(err("invalid-element", "ability needs a valid ability and min", subject, path));
      break;
    case "has":
      if (typeof pred.id !== "string")
        out.push(err("invalid-element", "has needs an id", subject, path));
      break;
    case "has-tag":
      if (typeof pred.tag !== "string" || !pred.tag)
        out.push(err("invalid-element", "has-tag needs a tag", subject, path));
      if (pred.kind !== undefined && typeof pred.kind !== "string")
        out.push(err("invalid-element", "has-tag kind must be a kind key", subject, path));
      break;
    case "proficiency":
      if (typeof pred.proficiency !== "string")
        out.push(err("invalid-element", "proficiency needs a proficiency", subject, path));
      break;
    case "spellcaster":
      break;
    default:
      out.push(warn("unknown-part", `unknown predicate type "${String(pred.type)}"; ignored`, subject, path));
  }
}

export function validateRequirement(r: unknown, subject: string | undefined, path: string, out: Diagnostic[]): void {
  if (!r || typeof r !== "object" || Array.isArray(r)) {
    out.push(err("invalid-element", "requires must be an object", subject, path));
    return;
  }
  const req = r as Record<string, unknown>;
  for (const key of ["all", "any", "not"] as const) {
    const list = req[key];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      out.push(err("invalid-element", `requires.${key} must be an array`, subject, path));
      continue;
    }
    list.forEach((p, i) => validatePredicate(p, subject, `${path}.${key}[${i}]`, out));
  }
}

const TEMPLATE_KEYS = ["fields", "parts", "children"];
const FIELD_KEYS = ["key", "label", "type", "options", "min", "max", "refKind", "hint"];
const SLOT_KEYS = ["kind", "suggestedLevels"];
export const FIELD_TYPES = ["string", "number", "boolean", "ref", "tags"] as const;
/** The parts a template may offer: every part an element carries except `spellListAdditions`. */
export const TEMPLATE_PARTS = ["grants", "choices", "modifiers", "resources", "actions", "effects", "innateSpells", "equipment"] as const;

function unknownKeys(o: Record<string, unknown>, known: readonly string[], subject: string | undefined, path: string, out: Diagnostic[]): void {
  for (const key of Object.keys(o))
    if (!known.includes(key) && !key.startsWith("x-"))
      out.push(warn("unknown-part", `unknown template key "${key}"; ignored`, subject, path ? `${path}.${key}` : key));
}

/**
 * A kind's editor template (docs/schema.md, Kind templates). It is advisory, so it only ever
 * produces diagnostics about the kind element itself, and an error in it makes the editor
 * ignore the template, never the kind.
 */
export function validateKindTemplate(raw: unknown, subject: string | undefined, out: Diagnostic[]): void {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    out.push(err("invalid-element", "template must be an object", subject, "template"));
    return;
  }
  const t = raw as Record<string, unknown>;
  unknownKeys(t, TEMPLATE_KEYS, subject, "template", out);

  if (t.fields !== undefined) {
    if (!Array.isArray(t.fields)) out.push(err("invalid-element", "template.fields must be an array", subject, "template.fields"));
    else {
      const seen = new Set<string>();
      t.fields.forEach((f, i) => {
        const at = `template.fields[${i}]`;
        if (!f || typeof f !== "object" || Array.isArray(f)) {
          out.push(err("invalid-element", "a suggested field must be an object", subject, at));
          return;
        }
        const field = f as Record<string, unknown>;
        unknownKeys(field, FIELD_KEYS, subject, at, out);
        if (typeof field.key !== "string" || !field.key) out.push(err("invalid-element", "a suggested field needs a key", subject, `${at}.key`));
        else if (seen.has(field.key)) out.push(err("invalid-element", `the field "${field.key}" is suggested twice`, subject, `${at}.key`));
        else seen.add(field.key);
        if (!(FIELD_TYPES as readonly unknown[]).includes(field.type))
          out.push(warn("unknown-part", `unknown field type ${JSON.stringify(field.type)}, not one of ${FIELD_TYPES.join(", ")}; read as "string"`, subject, `${at}.type`));
        if (field.type === "ref" && (typeof field.refKind !== "string" || !field.refKind))
          out.push(warn("invalid-element", "a ref field needs a refKind, the kind its id points at", subject, `${at}.refKind`));
        if (typeof field.min === "number" && typeof field.max === "number" && field.min > field.max)
          out.push(warn("invalid-element", `min ${field.min} is above max ${field.max}`, subject, `${at}.min`));
      });
    }
  }

  if (t.parts !== undefined) {
    if (!Array.isArray(t.parts)) out.push(err("invalid-element", "template.parts must be an array", subject, "template.parts"));
    else
      t.parts.forEach((p, i) => {
        if (!(TEMPLATE_PARTS as readonly unknown[]).includes(p))
          out.push(warn("unknown-part", `unknown part ${JSON.stringify(p)}; ignored`, subject, `template.parts[${i}]`));
      });
  }

  if (t.children !== undefined) {
    if (!Array.isArray(t.children)) out.push(err("invalid-element", "template.children must be an array", subject, "template.children"));
    else
      t.children.forEach((c, i) => {
        const at = `template.children[${i}]`;
        if (!c || typeof c !== "object" || Array.isArray(c)) {
          out.push(err("invalid-element", "a child slot must be an object", subject, at));
          return;
        }
        const slot = c as Record<string, unknown>;
        unknownKeys(slot, SLOT_KEYS, subject, at, out);
        // A kind no loaded source declares is not a diagnostic: it can come from another source.
        if (typeof slot.kind !== "string" || !slot.kind) out.push(err("invalid-element", "a child slot needs a kind", subject, `${at}.kind`));
        if (slot.suggestedLevels !== undefined) {
          if (!Array.isArray(slot.suggestedLevels)) out.push(warn("invalid-element", "suggestedLevels must be a list of levels; ignored", subject, `${at}.suggestedLevels`));
          else
            slot.suggestedLevels.forEach((n, j) => {
              if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > 20)
                out.push(warn("invalid-element", `suggested level ${JSON.stringify(n)} is not 1..20; ignored`, subject, `${at}.suggestedLevels[${j}]`));
            });
        }
      });
  }
}

/** Validates one element in isolation. Reference checks happen in the content index. */
export function validateElement(raw: unknown): ValidationResult {
  const out: Diagnostic[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { usable: false, diagnostics: [err("invalid-element", "element must be a JSON object", undefined)] };
  }
  const el = raw as Record<string, unknown>;
  const subject = typeof el.id === "string" && el.id ? el.id : undefined;

  let usable = true;
  for (const field of ["id", "kind", "name", "source"] as const) {
    if (typeof el[field] !== "string" || !el[field]) {
      out.push(err("invalid-element", `missing required field "${field}"`, subject, field));
      usable = false;
    }
  }
  if (el.tags !== undefined && !(Array.isArray(el.tags) && el.tags.every((t) => typeof t === "string")))
    out.push(err("invalid-element", "tags must be an array of strings", subject, "tags"));
  if (el.text !== undefined && typeof el.text !== "string")
    out.push(err("invalid-element", "text must be a string", subject, "text"));
  if (el.fluff !== undefined && typeof el.fluff !== "string")
    out.push(warn("invalid-element", "fluff must be a string; ignored", subject, "fluff"));

  if (el.grants !== undefined) {
    if (!Array.isArray(el.grants)) out.push(err("invalid-element", "grants must be an array", subject, "grants"));
    else
      el.grants.forEach((g, i) => validateGrant(g, subject, `grants[${i}]`, out));
  }
  if (el.modifiers !== undefined) {
    if (!Array.isArray(el.modifiers))
      out.push(err("invalid-element", "modifiers must be an array", subject, "modifiers"));
    else el.modifiers.forEach((m, i) => validateModifier(m, subject, `modifiers[${i}]`, out));
  }
  if (el.choices !== undefined) {
    if (!Array.isArray(el.choices)) out.push(err("invalid-element", "choices must be an array", subject, "choices"));
    else el.choices.forEach((c, i) => validateChoice(c, subject, `choices[${i}]`, out));
  }
  if (el.resources !== undefined) {
    if (!Array.isArray(el.resources))
      out.push(err("invalid-element", "resources must be an array", subject, "resources"));
    else el.resources.forEach((r, i) => validateResource(r, subject, `resources[${i}]`, out));
  }
  if (el.actions !== undefined) {
    if (!Array.isArray(el.actions)) out.push(err("invalid-element", "actions must be an array", subject, "actions"));
    else el.actions.forEach((a, i) => validateAction(a, subject, `actions[${i}]`, out, el.kind === "spell" ? (typeof el.spellLevel === "number" ? el.spellLevel : 1) : undefined));
  }
  if (el.effects !== undefined) {
    if (!Array.isArray(el.effects)) out.push(err("invalid-element", "effects must be an array", subject, "effects"));
    else el.effects.forEach((e, i) => validateEffect(e, subject, `effects[${i}]`, out));
  }
  if (el.innateSpells !== undefined) {
    if (!Array.isArray(el.innateSpells))
      out.push(err("invalid-element", "innateSpells must be an array", subject, "innateSpells"));
    else el.innateSpells.forEach((s, i) => validateInnate(s, declaredChoices(el), subject, `innateSpells[${i}]`, out));
  }
  if (el.contents !== undefined) validateContents(el.contents, subject, out);
  if (el.equipment !== undefined) {
    if (!Array.isArray(el.equipment)) out.push(err("invalid-element", "equipment must be an array", subject, "equipment"));
    else el.equipment.forEach((q, i) => validateEquipment(q, subject, `equipment[${i}]`, out));
  }
  if (el.kind === "item" && el.base !== undefined && (typeof el.base !== "string" || !el.base))
    out.push(err("invalid-element", "`base` must be the id of an item", subject, "base"));
  if (el.kind === "weapon-mastery") {
    if (typeof el.mastery !== "string" || !el.mastery)
      out.push(warn("invalid-element", "a weapon mastery pick needs `mastery`, the id of its mastery-property", subject, "mastery"));
    if (el.weapon !== undefined && typeof el.weapon !== "string")
      out.push(warn("invalid-element", "`weapon` must be an item id; ignored", subject, "weapon"));
  }
  if (el.kind === "mastery-property") {
    if (typeof el.key !== "string" || !el.key)
      out.push(warn("invalid-element", "a mastery property needs a `key` for its `mastery:<key>` tag", subject, "key"));
    if (typeof el.text !== "string" || !el.text)
      out.push(warn("invalid-element", "a mastery property is its text; this one has none", subject, "text"));
  }
  if (el.spellListAdditions !== undefined) {
    if (!Array.isArray(el.spellListAdditions))
      out.push(err("invalid-element", "spellListAdditions must be an array", subject, "spellListAdditions"));
    else el.spellListAdditions.forEach((a, i) => validateListAddition(a, subject, `spellListAdditions[${i}]`, out));
  }
  if (el.requires !== undefined) validateRequirement(el.requires, subject, "requires", out);

  // Class and subclass progressions carry the same parts, keyed by level.
  if (el.levels !== undefined) {
    if (el.levelsBy !== undefined && el.levelsBy !== "class" && el.levelsBy !== "character")
      out.push(err("invalid-element", '`levelsBy` must be "class" or "character"', subject, "levelsBy"));
    // A `levels` map on anything but a class defaults to class level, which only
    // gets read if a class governs the element. That is right for a subclass and
    // almost never right for a species, so say so once — and setting `levelsBy`
    // either way silences it, which is the escape hatch for a custom
    // class-governed kind.
    if (el.levelsBy === undefined && el.kind !== "class" && el.kind !== "subclass")
      out.push(
        warn(
          "unknown-part",
          `\`levels\` on a "${String(el.kind)}" is read against class level, so nothing reads it unless a class grants this element. Set \`levelsBy: "character"\` to stage it against character level, or "class" to say you meant this.`,
          subject,
          "levels",
        ),
      );
    if (!el.levels || typeof el.levels !== "object" || Array.isArray(el.levels)) {
      out.push(err("invalid-element", "levels must be a map of level to entry", subject, "levels"));
    } else {
      for (const [lvl, entry] of Object.entries(el.levels as Record<string, unknown>)) {
        const n = Number(lvl);
        if (!Number.isInteger(n) || n < 1 || n > 20)
          out.push(warn("invalid-element", `level key "${lvl}" is not 1..20`, subject, `levels.${lvl}`));
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
          out.push(err("invalid-element", "level entry must be an object", subject, `levels.${lvl}`));
          continue;
        }
        const e = entry as Record<string, unknown>;
        for (const part of LEVEL_PARTS) {
          const v = e[part];
          if (v === undefined) continue;
          if (!Array.isArray(v)) {
            out.push(err("invalid-element", `levels.${lvl}.${part} must be an array`, subject, `levels.${lvl}.${part}`));
            continue;
          }
          const p = `levels.${lvl}.${part}`;
          if (part === "grants") v.forEach((x, i) => validateGrant(x, subject, `${p}[${i}]`, out));
          if (part === "modifiers") v.forEach((m, i) => validateModifier(m, subject, `${p}[${i}]`, out));
          if (part === "choices") v.forEach((c, i) => validateChoice(c, subject, `${p}[${i}]`, out));
          if (part === "resources") v.forEach((r, i) => validateResource(r, subject, `${p}[${i}]`, out));
          if (part === "actions") v.forEach((a, i) => validateAction(a, subject, `${p}[${i}]`, out));
          if (part === "effects") v.forEach((x, i) => validateEffect(x, subject, `${p}[${i}]`, out));
          if (part === "equipment") v.forEach((x, i) => validateEquipment(x, subject, `${p}[${i}]`, out));
          if (part === "spellListAdditions") v.forEach((x, i) => validateListAddition(x, subject, `${p}[${i}]`, out));
          if (part === "innateSpells") v.forEach((x, i) => validateInnate(x, declaredChoices(el), subject, `${p}[${i}]`, out));
        }
        for (const key of Object.keys(e))
          if (!(LEVEL_PARTS as readonly string[]).includes(key) && key !== "text" && !key.startsWith("x-"))
            out.push(warn("unknown-part", `unknown level part "${key}"; kept as data`, subject, `levels.${lvl}.${key}`));
      }
    }
  }

  validateProvenances(el, subject, out);
  validatePartKeys(el, subject, out);
  validateObjectKeys(el, subject, "", out);

  if (el.tables !== undefined && (!el.tables || typeof el.tables !== "object" || Array.isArray(el.tables)))
    out.push(err("invalid-element", "tables must be a map of column name to values", subject, "tables"));

  if (el.spellcasting !== undefined) {
    const sc = el.spellcasting as Record<string, unknown>;
    if (!sc || typeof sc !== "object") {
      out.push(err("invalid-element", "spellcasting must be an object", subject, "spellcasting"));
    } else {
      if (!(ABILITIES as readonly string[]).includes(String(sc.ability)))
        out.push(err("invalid-element", "spellcasting needs a valid ability", subject, "spellcasting.ability"));
      if (!["full", "half", "third", "pact", "none"].includes(String(sc.progression)))
        out.push(err("invalid-element", `unknown progression "${String(sc.progression)}"`, subject, "spellcasting.progression"));
      if (!["prepared", "known", "spellbook"].includes(String(sc.type)))
        out.push(err("invalid-element", `unknown preparation type "${String(sc.type)}"`, subject, "spellcasting.type"));
      if (typeof sc.list !== "string")
        out.push(err("invalid-element", "spellcasting needs a spell list tag", subject, "spellcasting.list"));
      for (const f of ["cantrips", "known", "prepared", "spellbook", "maxSpellLevel"] as const) {
        if (sc[f] === undefined) continue;
        const e = checkExpression(sc[f] as string | number);
        if (e) out.push(warn("expression-error", e, subject, `spellcasting.${f}`));
      }
      if (sc.extra !== undefined) {
        if (!Array.isArray(sc.extra))
          out.push(err("invalid-element", "spellcasting.extra must be a list", subject, "spellcasting.extra"));
        else
          (sc.extra as Record<string, unknown>[]).forEach((pick, i) => {
            const at = `spellcasting.extra.${i}`;
            if (!pick || typeof pick !== "object" || !Number.isInteger(pick.level) || !Number.isInteger(pick.choose))
              out.push(err("invalid-element", "an extra spell pick needs an integer level and choose", subject, at));
            else if (
              pick.spellLevels !== undefined &&
              (!Array.isArray(pick.spellLevels) || pick.spellLevels.some((n) => !Number.isInteger(n)))
            )
              out.push(err("invalid-element", "spellLevels must be a list of integers", subject, `${at}.spellLevels`));
          });
      }
      if (sc.swap !== undefined) {
        const swap = sc.swap as Record<string, unknown>;
        if (!swap || typeof swap !== "object" || !["level-up", "long-rest"].includes(String(swap.on)))
          out.push(err("invalid-element", 'spellcasting.swap needs on: "level-up" or "long-rest"', subject, "spellcasting.swap"));
        else
          for (const f of ["spells", "cantrips"] as const)
            if (swap[f] !== undefined && !(Number.isInteger(swap[f]) && (swap[f] as number) >= 0))
              out.push(err("invalid-element", `spellcasting.swap.${f} must be a whole number`, subject, `spellcasting.swap.${f}`));
      }
    }
  }

  // Kind definitions and stat paths need their own key.
  if (el.kind === "kind" && typeof el.key !== "string")
    out.push(err("invalid-element", "kind definition needs a key", subject, "key"));
  if (el.kind === "kind" && el.category !== undefined && !(BROWSE_CATEGORY_KEYS as readonly unknown[]).includes(el.category))
    out.push(
      warn("invalid-element", `unknown browse category ${JSON.stringify(el.category)}, not one of ${BROWSE_CATEGORY_KEYS.join(", ")}; the kind is uncategorised`, subject, "category"),
    );
  if (el.kind === "stat-path") {
    if (typeof el.key !== "string")
      out.push(err("invalid-element", "stat-path needs a key", subject, "key"));
    if (!["number", "set"].includes(String(el.valueType)))
      out.push(err("invalid-element", 'stat-path needs valueType "number" or "set"', subject, "valueType"));
  }
  // An action element is itself an action, so it declares what it costs.
  if (el.kind === "action") {
    if (typeof el.activation !== "string" || !el.activation) {
      out.push(err("invalid-element", "action needs an activation", subject, "activation"));
    } else if (!(ACTIVATIONS as readonly string[]).includes(el.activation)) {
      out.push(
        warn("unknown-activation", `Unknown activation "${el.activation}"`, subject, "activation"),
      );
    }
  }

  // A skill declares which ability its checks use; nothing else knows.
  if (el.kind === "skill" && !(ABILITIES as readonly string[]).includes(String(el.ability)))
    out.push(
      err(
        "invalid-element",
        `skill needs an ability, one of ${ABILITIES.join(", ")}`,
        subject,
        "ability",
      ),
    );
  if (el.kind === "sourcebook" && typeof el.abbreviation !== "string")
    out.push(err("invalid-element", "sourcebook needs an abbreviation", subject, "abbreviation"));
  if (el.kind === "sourcebook" && el.ruleset !== undefined && typeof el.ruleset !== "string")
    out.push(err("invalid-element", "sourcebook ruleset must be a string", subject, "ruleset"));
  if (el.kind === "sourcebook" && el.description !== undefined && typeof el.description !== "string")
    out.push(warn("invalid-element", "sourcebook description must be a string; ignored", subject, "description"));
  if (el.kind === "sourcebook" && el.category !== undefined && !(SOURCEBOOK_CATEGORIES as readonly unknown[]).includes(el.category))
    out.push(
      warn("invalid-element", `unknown sourcebook category ${JSON.stringify(el.category)}, not one of ${SOURCEBOOK_CATEGORIES.join(", ")}; kept`, subject, "category"),
    );

  // A key a patch can't address leaves the element as usable as it was.
  const usableNow = usable && !out.some((d) => d.severity === "error" && d.code !== "invalid-key");
  // So does anything wrong with a kind's template, which is only ever advice to the editor.
  if (el.kind === "kind" && el.template !== undefined) validateKindTemplate(el.template, subject, out);
  return { usable: usableNow, diagnostics: out };
}

export { KNOWN_PARTS };
