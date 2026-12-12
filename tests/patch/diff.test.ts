import { describe, expect, it } from "vitest";
import type { Element } from "../../src/core/types";
import { ABSENT_HASH, applyPatches, canonicalJson, diff, hashValue, squash, type PatchLayer, type PatchOp } from "../../src/core/patch";
import { validateElement } from "../../src/core/content/validate";
import { dwarf, effective, layer, longsword, lookupOf, paladin, patch } from "./fixtures";

const DWARF = "srd:species:dwarf";
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

/** Applies a diff to `before` alone and returns what the scope would see. */
function roundTrip(before: Element | undefined, after: Element | undefined, id: string) {
  const ops = diff(before, after, id);
  const base = (x: string) => (x === id ? before : undefined);
  const out = applyPatches(base, [layer("diff", ops)]);
  return { ops, out, result: effective(base, out, id) };
}

describe("diff", () => {
  it("is empty for equal entities, whatever their key order", () => {
    const a = dwarf();
    const b = Object.fromEntries(Object.entries(dwarf()).reverse()) as Element;
    expect(diff(a, b, DWARF)).toEqual([]);
    expect(diff(undefined, undefined, DWARF)).toEqual([]);
  });

  it("puts a new entity and deletes a removed one", () => {
    expect(diff(undefined, dwarf(), DWARF)).toEqual([{ op: "put", id: DWARF, value: dwarf(), base: ABSENT_HASH }]);
    expect(diff(dwarf(), undefined, DWARF)).toEqual([{ op: "delete", id: DWARF, base: hashValue(dwarf()) }]);
  });

  it("sets and unsets leaves, keyed elements by key, with bases from before", () => {
    const before = dwarf();
    const after = dwarf();
    after.modifiers![1].value = 30;
    after.modifiers!.splice(2, 1);
    after.modifiers!.push({ key: "hp.max.add", target: "hp.max", op: "add", value: 1 } as never);
    delete after.text;
    expect(diff(before, after, DWARF)).toEqual<PatchOp[]>([
      { op: "unset", id: DWARF, path: "text", base: hashValue("Bold and hardy.") },
      { op: "unset", id: DWARF, path: "modifiers[senses.darkvision.base]", base: hashValue(before.modifiers![2]) },
      { op: "set", id: DWARF, path: "modifiers[speed.walk.base].value", value: 30, base: hashValue(25) },
      { op: "set", id: DWARF, path: "modifiers[hp.max.add]", value: after.modifiers![3], base: ABSENT_HASH },
    ]);
  });

  it("writes set-like arrays as include and exclude", () => {
    const after = dwarf() as Record<string, any>;
    after.tags = ["srd-species", "stout"];
    after.choices[0].from.tags = [];
    expect(diff(dwarf(), after as Element, DWARF)).toEqual([
      { op: "include", id: DWARF, path: "tags", values: ["stout"] },
      { op: "exclude", id: DWARF, path: "choices[srd:species:dwarf:tool-proficiency].from.tags", values: ["dwarf-tool"] },
    ]);
  });

  it("sets an atomic array whole, and a reordered keyed or set-like array whole", () => {
    const before = paladin();
    const after = paladin() as Record<string, any>;
    after.tables["lay-on-hands"] = [5, 10, 15, 25];
    after.equipment.reverse();
    after.primaryAbility = ["cha", "str"];
    const ops = diff(before, after as Element, "srd:class:paladin");
    expect(ops.map((o) => [o.op, "path" in o ? o.path : ""])).toEqual([
      ["set", "primaryAbility"],
      ["set", "tables.lay-on-hands"],
      ["set", "equipment"],
    ]);
  });

  it("sets the enclosing object whole when one of its keys can't be named in a path", () => {
    const after = longsword() as Record<string, any>;
    after.actions[0].cost = { "slots.1": 1 };
    expect(diff(longsword(), after as Element, "srd:item:longsword")).toEqual([
      { op: "set", id: "srd:item:longsword", path: "actions[attack].cost", value: { "slots.1": 1 }, base: hashValue({ "slots.1": 0 }) },
    ]);
  });

  it("sets an action's cost whole even when its keys could be named", () => {
    const after = longsword() as Record<string, any>;
    after.actions[0].cost = { "slots.1": 0, action: 1 };
    expect(diff(longsword(), after as Element, "srd:item:longsword").map((o) => [o.op, "path" in o ? o.path : ""])).toEqual([["set", "actions[attack].cost"]]);
  });

  it("writes a grant whose mode changed as the whole array, since its id is unchanged", () => {
    const before = { ...dwarf(), grants: ["a", "b"] } as Element;
    const after = { ...dwarf(), grants: ["a", { id: "b", mode: "learned" }] } as Element;
    expect(diff(before, after, DWARF)).toEqual([{ op: "set", id: DWARF, path: "grants", value: after.grants, base: hashValue(["a", "b"]) }]);
  });

  it("round-trips each of those", () => {
    const cases: [Element | undefined, Element | undefined][] = [
      [dwarf(), undefined],
      [undefined, dwarf()],
      [paladin(10), paladin(12)],
    ];
    for (const [before, after] of cases) {
      const { result, out } = roundTrip(before, after, before?.id ?? after!.id);
      expect(canonicalJson(result ?? null)).toBe(canonicalJson(after ?? null));
      expect(out.report[0]).toMatchObject({ stale: [], orphans: [], invalid: [] });
    }
  });
});

// ---------------------------------------------------------------------------
// The law, property-style: apply(before, diff(before, after)) == after
// ---------------------------------------------------------------------------

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rand = () => number;
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const FIELD_NAMES = ["text", "value", "notes", "count", "tags", "grants", "from", "modifiers", "extra", "slots.1", "x-thing", "kind", "cost", "id"];

function randomScalar(r: Rand): unknown {
  return pick(r, [() => Math.floor(r() * 100), () => `s${Math.floor(r() * 20)}`, () => r() < 0.5, () => null])();
}
function randomValue(r: Rand, depth = 0): unknown {
  const roll = r();
  if (depth > 1 || roll < 0.6) return randomScalar(r);
  if (roll < 0.8) return Array.from({ length: Math.floor(r() * 3) }, () => randomValue(r, depth + 1));
  return Object.fromEntries(Array.from({ length: 1 + Math.floor(r() * 2) }, () => [pick(r, FIELD_NAMES), randomValue(r, depth + 1)]));
}

/** Every object and array in a value, with the field chain that reaches it. */
function containers(v: unknown, fields: string[] = [], out: { value: object; fields: string[] }[] = []) {
  if (Array.isArray(v)) {
    out.push({ value: v, fields });
    for (const x of v) containers(x, fields, out);
  } else if (v && typeof v === "object") {
    out.push({ value: v, fields });
    for (const [k, x] of Object.entries(v)) containers(x, [...fields, k], out);
  }
  return out;
}

const PROTECTED = ["id", "kind", "name", "source"];

/** One random edit somewhere in the element, in place. */
function mutate(el: Record<string, unknown>, r: Rand): void {
  const all = containers(el);
  const { value, fields } = pick(r, all);
  const atRoot = fields.length === 0;
  if (Array.isArray(value)) {
    const keyed = fields.at(-1) === "modifiers" || fields.at(-1) === "equipment" ? "key" : ["actions", "effects", "choices", "resources"].includes(fields.at(-1)!) ? "id" : undefined;
    const edit = pick(r, ["push", "remove", "shuffle", "dup", "editItem"]);
    if (edit === "push") value.push(keyed ? { [keyed]: `k${Math.floor(r() * 1000)}.x`, value: randomValue(r) } : randomScalar(r));
    else if (edit === "remove" && value.length) value.splice(Math.floor(r() * value.length), 1);
    else if (edit === "shuffle") value.sort(() => r() - 0.5);
    else if (edit === "dup" && value.length) value.push(clone(pick(r, value)));
    else if (edit === "editItem" && value.length) {
      const i = Math.floor(r() * value.length);
      if (value[i] && typeof value[i] === "object" && !Array.isArray(value[i])) (value[i] as Record<string, unknown>)[pick(r, FIELD_NAMES)] = randomValue(r);
      else value[i] = randomScalar(r);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => !(atRoot && PROTECTED.includes(k)));
  const edit = pick(r, ["add", "remove", "replace"]);
  if (edit === "add") {
    const k = pick(r, FIELD_NAMES);
    if (!(atRoot && PROTECTED.includes(k))) obj[k] = randomValue(r);
  }
  else if (edit === "remove" && keys.length) delete obj[pick(r, keys)];
  else if (keys.length) obj[pick(r, keys)] = randomValue(r);
}

describe("the diff round-trip law", () => {
  const seeds = [dwarf, paladin, longsword];
  it.each(seeds.map((f) => [f().id, f] as const))("holds for random edits of %s", (_, make) => {
    const r = mulberry32(0xd1a6 + make().id.length);
    for (let n = 0; n < 400; n++) {
      const before = make();
      const after = clone(before) as Record<string, unknown>;
      const edits = 1 + Math.floor(r() * 6);
      for (let i = 0; i < edits; i++) mutate(after, r);
      const { result, out, ops } = roundTrip(before, after as Element, before.id);
      const ctx = JSON.stringify({ ops, after });
      expect(canonicalJson(result), ctx).toBe(canonicalJson(after));
      expect(out.report[0].stale, ctx).toEqual([]);
      expect(out.report[0].orphans, ctx).toEqual([]);
      expect(out.report[0].invalid, ctx).toEqual([]);
      // And the reverse direction, which turns sets into unsets and includes into excludes.
      const back = roundTrip(after as Element, before, before.id);
      expect(canonicalJson(back.result), JSON.stringify(back.ops)).toBe(canonicalJson(before));
    }
  });
});

// ---------------------------------------------------------------------------
// squash
// ---------------------------------------------------------------------------

describe("squash", () => {
  const base = lookupOf(dwarf(), paladin(), longsword());
  const ids = [DWARF, "srd:class:paladin", "srd:item:longsword", "homebrew:feat:sturdy"];
  const validate = (el: Element) => validateElement(el).diagnostics;
  /** The squashed patch makes the same scope, and its only orphans and rejections are the ones carried through. */
  const sameScope = (layers: PatchLayer[], options: { validate?: typeof validate } = {}) => {
    const squashed = squash(base, layers, options);
    const direct = applyPatches(base, layers, options);
    const viaSquash = applyPatches(base, [{ id: "squashed", patch: squashed }], options);
    for (const id of ids) expect(canonicalJson(effective(base, viaSquash, id) ?? null), id).toBe(canonicalJson(effective(base, direct, id) ?? null));
    expect(viaSquash.report[0]).toMatchObject({ stale: [], invalid: [] });
    expect(viaSquash.report[0].orphans.map((o) => [o.op, o.id, o.path])).toEqual(direct.report.flatMap((r) => r.orphans.map((o) => [o.op, o.id, o.path])));
    expect([...viaSquash.rejected.keys()]).toEqual([...direct.rejected.keys()]);
    return squashed;
  };

  it("folds layers into one patch that makes the same scope", () => {
    const squashed = sameScope([
      layer("a", [
        { op: "set", id: DWARF, path: "modifiers[speed.walk.base].value", value: 30 },
        { op: "include", id: DWARF, path: "tags", values: ["stout"] },
        { op: "put", id: "homebrew:feat:sturdy", value: { id: "homebrew:feat:sturdy", kind: "feat", name: "Sturdy", source: "homebrew" } },
        { op: "delete", id: "srd:item:longsword" },
      ]),
      layer("b", [
        // A later op on an ancestor of an earlier one's path: the case composing ops gets wrong.
        { op: "set", id: DWARF, path: "modifiers[speed.walk.base]", value: { target: "speed.walk", op: "base", value: 35 } },
        { op: "exclude", id: DWARF, path: "tags", values: ["srd-species"] },
        { op: "set", id: "homebrew:feat:sturdy", path: "text", value: "Tough." },
        { op: "set", id: "srd:class:paladin", path: "levels.2.grants", value: [] },
      ]),
    ]);
    // Bases are the base content's, never an intermediate layer's.
    const speed = squashed.ops.find((o) => o.op === "set" && o.path.startsWith("modifiers[speed.walk.base]"));
    expect(speed).toMatchObject({ base: hashValue(25) });
  });

  it("drops what cancels out", () => {
    const squashed = sameScope([
      layer("a", [{ op: "set", id: DWARF, path: "page", value: 6 }]),
      layer("b", [{ op: "set", id: DWARF, path: "page", value: 5 }]),
    ]);
    expect(squashed.ops).toEqual([]);
  });

  it("carries orphans through unchanged, after the squashed ops, in layer order", () => {
    const orphanA: PatchOp = { op: "set", id: "homebrew:feat:gone", path: "name", value: "Gone", base: hashValue("Gone") };
    const orphanKeyed: PatchOp = { op: "set", id: DWARF, path: "modifiers[nope].value", value: 1, base: ABSENT_HASH };
    const orphanB: PatchOp = { op: "delete", id: "homebrew:feat:later" };
    const squashed = sameScope([
      layer("a", [orphanA, { op: "set", id: DWARF, path: "page", value: 6, base: hashValue(5) }, orphanKeyed]),
      layer("b", [orphanB]),
    ]);
    expect(squashed.ops).toEqual([{ op: "set", id: DWARF, path: "page", value: 6, base: hashValue(5) }, orphanA, orphanKeyed, orphanB]);

    // An orphan comes back to life when its entity does, from the squashed patch as from the layers.
    const withIt = lookupOf(dwarf(), { id: "homebrew:feat:gone", kind: "feat", name: "Gone", source: "homebrew" } as Element);
    const back = applyPatches(withIt, [{ id: "squashed", patch: squashed }]);
    expect(effective(withIt, back, "homebrew:feat:gone")?.name).toBe("Gone");
    expect(back.report[0].applied).toContain(1);
  });

  it("carries the ops on an entity that failed validation through unchanged, so it fails the same way", () => {
    const bad: PatchOp[] = [{ op: "set", id: DWARF, path: "page", value: 9 }];
    const worse: PatchOp[] = [{ op: "set", id: DWARF, path: "tags", value: 5 }];
    const squashed = sameScope([layer("a", [...bad, { op: "set", id: "srd:item:longsword", path: "name", value: "Long sword" }]), layer("b", worse)], { validate });
    expect(squashed.ops).toEqual([{ op: "set", id: "srd:item:longsword", path: "name", value: "Long sword", base: hashValue("Longsword") }, ...bad, ...worse]);
  });

  it("matches applyPatches for random layer stacks", () => {
    const r = mulberry32(42);
    for (let n = 0; n < 150; n++) {
      const layers: PatchLayer[] = [];
      let scope = (id: string) => base(id);
      for (let l = 0; l < 1 + Math.floor(r() * 3); l++) {
        // Each layer is a diff of a random edit of the scope so far, then maybe a stray op.
        const id = pick(r, ids.slice(0, 3));
        const before = scope(id);
        const after = before ? (clone(before) as Record<string, unknown>) : undefined;
        if (after) for (let i = 0; i < 1 + Math.floor(r() * 3); i++) mutate(after, r);
        const ops = r() < 0.1 ? diff(before, undefined, id) : diff(before, after as Element | undefined, id);
        layers.push({ id: `l${l}`, patch: patch(ops) });
        const overlay = applyPatches(base, layers);
        scope = (x: string) => effective(base, overlay, x);
      }
      sameScope(layers);
    }
  });
});
