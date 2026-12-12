import { describe, expect, it } from "vitest";
import { validateElement } from "../../src/core/content/validate";
import type { Element, Modifier } from "../../src/core/types";
import { ABSENT_HASH, APPLY_STALE_OPS, applyPatches, hashValue, isDeleted, type PatchOp } from "../../src/core/patch";
import { dwarf, effective, layer, longsword, lookupOf, paladin } from "./fixtures";

const DWARF = "srd:species:dwarf";
const validate = (el: Element) => validateElement(el).diagnostics;
const mods = (el: Element | undefined) => (el?.modifiers ?? []) as (Modifier & { key: string })[];
const one = (...ops: PatchOp[]) => [layer("local:fixes.5epatch", ops)];

describe("applyPatches: the ops", () => {
  it("sets a field of a keyed element, with a base that matches", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(base, one({ op: "set", id: DWARF, path: "modifiers[speed.walk.base].value", value: 30, base: hashValue(25) }));
    const el = effective(base, out, DWARF);
    expect(mods(el).find((m) => m.key === "speed.walk.base")?.value).toBe(30);
    expect(out.report[0]).toMatchObject({ applied: [0], stale: [], orphans: [], invalid: [] });
  });

  it("never mutates the base and only touches the entities named", () => {
    const original = dwarf();
    const sword = longsword();
    const base = lookupOf(original, sword);
    const out = applyPatches(base, one({ op: "set", id: DWARF, path: "name", value: "Hill Dwarf", base: hashValue("Dwarf") }));
    expect(original.name).toBe("Dwarf");
    expect([...out.entities.keys()]).toEqual([DWARF]);
  });

  it("inserts a keyed element a set names that isn't there, and replaces one that is", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(
      base,
      one(
        { op: "set", id: DWARF, path: "modifiers[hp.max.add]", value: { target: "hp.max", op: "add", value: "level" }, base: ABSENT_HASH },
        { op: "set", id: DWARF, path: "effects[srd:dwarf:darkvision].modifiers[senses.darkvision.base]", value: { target: "senses.darkvision", op: "base", value: 120 } },
      ),
    );
    const el = effective(base, out, DWARF)!;
    expect(mods(el).at(-1)).toEqual({ key: "hp.max.add", target: "hp.max", op: "add", value: "level" });
    expect(mods(el)).toHaveLength(5);
    const effect = (el.effects as { modifiers: Modifier[] }[])[0];
    expect(effect.modifiers).toEqual([{ key: "senses.darkvision.base", target: "senses.darkvision", op: "base", value: 120 }]);
  });

  it("creates missing plain objects on the way to a set, and the keyed array itself", () => {
    const base = lookupOf(longsword());
    const out = applyPatches(
      base,
      one(
        { op: "set", id: "srd:item:longsword", path: "weapon.range.normal", value: 5 },
        { op: "set", id: "srd:item:longsword", path: "levels.3.modifiers[ac.add]", value: { target: "ac", op: "add", value: 1 } },
      ),
    );
    const el = effective(base, out, "srd:item:longsword") as Record<string, any>;
    expect(el.weapon.range).toEqual({ normal: 5 });
    expect(el.levels["3"].modifiers).toEqual([{ target: "ac", op: "add", value: 1, key: "ac.add" }]);
  });

  it("unsets a field and a keyed element, and an absent one is a no-op", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(
      base,
      one(
        { op: "unset", id: DWARF, path: "text", base: hashValue("Bold and hardy.") },
        { op: "unset", id: DWARF, path: "modifiers[senses.darkvision.base]", base: hashValue(dwarf().modifiers![2]) },
        { op: "unset", id: DWARF, path: "fluff", base: ABSENT_HASH },
      ),
    );
    const el = effective(base, out, DWARF)!;
    expect(el.text).toBeUndefined();
    expect(mods(el).map((m) => m.key)).toEqual(["abilities.con.score.add", "speed.walk.base", "languages.include"]);
    expect(out.report[0].applied).toEqual([0, 1, 2]);
  });

  it("includes and excludes on set-like arrays, in context", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(
      base,
      one(
        { op: "include", id: DWARF, path: "tags", values: ["stout", "srd-species", "stout"] },
        { op: "exclude", id: DWARF, path: "grants", values: ["srd:dwarf:stonecunning", "not-there"] },
        { op: "include", id: DWARF, path: "choices[srd:species:dwarf:tool-proficiency].from.tags", values: ["gaming-set"] },
        { op: "include", id: DWARF, path: "aliases", values: ["Dwarf"] },
      ),
    );
    const el = effective(base, out, DWARF)! as Record<string, any>;
    expect(el.tags).toEqual(["srd-species", "stout"]);
    expect(el.grants).toEqual(["srd:dwarf:darkvision"]);
    expect(el.choices[0].from.tags).toEqual(["dwarf-tool", "gaming-set"]);
    expect(el.aliases).toEqual(["Dwarf"]);
  });

  it("matches grants by id, whether bare or an object", () => {
    const el = { ...dwarf(), grants: ["srd:spell:light", { id: "srd:spell:shield", mode: "learned" }] } as Element;
    const base = lookupOf(el);
    const out = applyPatches(
      base,
      one(
        { op: "include", id: DWARF, path: "grants", values: [{ id: "srd:spell:light", mode: "learned" }, "srd:spell:mage-hand"] },
        { op: "exclude", id: DWARF, path: "grants", values: ["srd:spell:shield"] },
      ),
    );
    expect(effective(base, out, DWARF)!.grants).toEqual(["srd:spell:light", "srd:spell:mage-hand"]);
  });

  it("lets includes from two patches both land, in either order", () => {
    const base = lookupOf(dwarf());
    const a = layer("a", [{ op: "include", id: DWARF, path: "tags", values: ["stout"] }]);
    const b = layer("b", [{ op: "include", id: DWARF, path: "tags", values: ["hardy"] }]);
    const ab = effective(base, applyPatches(base, [a, b]), DWARF)!.tags;
    const ba = effective(base, applyPatches(base, [b, a]), DWARF)!.tags;
    expect(new Set(ab)).toEqual(new Set(["srd-species", "stout", "hardy"]));
    expect(new Set(ba)).toEqual(new Set(ab));
  });

  it("sets an action's cost whole and won't go inside it", () => {
    const base = lookupOf(longsword());
    const out = applyPatches(
      base,
      one(
        { op: "set", id: "srd:item:longsword", path: "actions[attack].cost", value: { "slots.2": 1 } },
        { op: "set", id: "srd:item:longsword", path: "actions[attack].cost.action", value: 1 },
      ),
    );
    expect((effective(base, out, "srd:item:longsword") as any).actions[0].cost).toEqual({ "slots.2": 1 });
    expect(out.report[0].invalid.map((i) => i.index)).toEqual([1]);
  });

  it("replaces an atomic array whole", () => {
    const base = lookupOf(paladin());
    const req = { all: [{ type: "ability", ability: "str", min: 15 }] };
    const out = applyPatches(base, one({ op: "set", id: "srd:class:paladin", path: "multiclassRequires.all", value: req.all }));
    expect((effective(base, out, "srd:class:paladin") as any).multiclassRequires).toEqual(req);
  });

  it("puts a new entity, and puts over an existing one wholesale", () => {
    const base = lookupOf(dwarf());
    const sturdy = { id: "homebrew:feat:sturdy", kind: "feat", name: "Sturdy", source: "homebrew" };
    const hill = { id: DWARF, kind: "species", name: "Hill Dwarf", source: "srd" };
    const out = applyPatches(base, one({ op: "put", id: sturdy.id, value: sturdy }, { op: "put", id: DWARF, value: hill, base: hashValue(dwarf()) }));
    expect(effective(base, out, sturdy.id)).toEqual(sturdy);
    expect(effective(base, out, DWARF)).toEqual(hill);
    expect(out.report[0].stale).toEqual([]);
  });

  it("deletes an entity as a tombstone, and a later put brings it back", () => {
    const base = lookupOf(dwarf());
    const gone = applyPatches(base, one({ op: "delete", id: DWARF, base: hashValue(dwarf()) }));
    expect(isDeleted(gone.entities.get(DWARF))).toBe(true);
    expect(effective(base, gone, DWARF)).toBeUndefined();

    const back = { id: DWARF, kind: "species", name: "New Dwarf", source: "homebrew" };
    const out = applyPatches(base, [
      layer("a", [{ op: "delete", id: DWARF }]),
      layer("b", [
        { op: "set", id: DWARF, path: "name", value: "ignored" },
        { op: "put", id: DWARF, value: back, base: ABSENT_HASH },
        { op: "set", id: DWARF, path: "page", value: 7 },
      ]),
    ]);
    expect(effective(base, out, DWARF)).toEqual({ ...back, page: 7 });
    expect(out.report[1].orphans.map((o) => o.index)).toEqual([0]);
    expect(out.report[1].stale).toEqual([]);
  });

  it("reports a structurally broken op as invalid and carries on", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(
      base,
      one(
        { op: "set", id: DWARF, path: "name.first", value: "x" },
        { op: "include", id: DWARF, path: "tags[x]", values: [] } as unknown as PatchOp,
        { op: "include", id: DWARF, path: "text", values: ["x"] } as unknown as PatchOp,
        { op: "set", id: DWARF, path: "page", value: 6 },
      ),
    );
    expect(out.report[0].invalid.map((i) => i.index)).toEqual([0, 1, 2]);
    expect(out.report[0].applied).toEqual([3]);
    expect(effective(base, out, DWARF)!.page).toBe(6);
  });
});

describe("applyPatches: stale ops", () => {
  it("flags an op whose base no longer matches, and still applies it", () => {
    expect(APPLY_STALE_OPS).toBe(true);
    const base = lookupOf(dwarf());
    const out = applyPatches(base, one({ op: "set", id: DWARF, path: "modifiers[speed.walk.base].value", value: 30, base: hashValue(20) }));
    expect(out.report[0].stale).toEqual([
      expect.objectContaining({ index: 0, id: DWARF, expected: hashValue(20), actual: hashValue(25), applied: true }),
    ]);
    expect(mods(effective(base, out, DWARF))[1].value).toBe(30);
  });

  it("hashes against what earlier layers left, not the source", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(base, [
      layer("a", [{ op: "set", id: DWARF, path: "modifiers[speed.walk.base].value", value: 30, base: hashValue(25) }]),
      layer("b", [{ op: "set", id: DWARF, path: "modifiers[speed.walk.base].value", value: 35, base: hashValue(30) }]),
      layer("c", [{ op: "set", id: DWARF, path: "modifiers[speed.walk.base].value", value: 40, base: hashValue(25) }]),
    ]);
    expect(out.report.map((r) => r.stale.length)).toEqual([0, 0, 1]);
  });

  it("checks a put's or a delete's base against the whole entity, and an insert's against absence", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(
      base,
      one(
        { op: "set", id: DWARF, path: "modifiers[speed.walk.base]", value: { target: "speed.walk", op: "base", value: 30 }, base: ABSENT_HASH },
        { op: "delete", id: DWARF, base: hashValue(dwarf()) },
      ),
    );
    expect(out.report[0].stale.map((s) => s.index)).toEqual([0, 1]);
  });
});

describe("applyPatches: orphans", () => {
  const ops: PatchOp[] = [
    { op: "set", id: "homebrew:species:gnome", path: "name", value: "Rock Gnome" },
    { op: "set", id: DWARF, path: "effects[srd:dwarf:missing].name", value: "x" },
    { op: "set", id: DWARF, path: "modifiers[not.there].value", value: 1 },
    { op: "unset", id: DWARF, path: "choices[gone].count" },
    { op: "delete", id: "srd:spell:wish" },
  ];

  it("doesn't apply an op whose entity, or keyed parent, is missing, and reports it", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(base, one(...ops));
    expect(out.report[0].orphans.map((o) => o.index)).toEqual([0, 1, 2, 3, 4]);
    expect(out.report[0].applied).toEqual([]);
    expect(out.entities.size).toBe(0);
  });

  it("brings them back to life when the entity returns", () => {
    const gnome = { id: "homebrew:species:gnome", kind: "species", name: "Gnome", source: "homebrew" } as Element;
    const base = lookupOf(dwarf(), gnome);
    const out = applyPatches(base, one(...ops));
    expect(out.report[0].orphans.map((o) => o.index)).toEqual([1, 2, 3, 4]);
    expect(effective(base, out, gnome.id)!.name).toBe("Rock Gnome");
  });

  it("treats an entity a lower layer deleted as gone", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(base, [layer("a", [{ op: "delete", id: DWARF }]), layer("b", [{ op: "set", id: DWARF, path: "page", value: 1 }])]);
    expect(out.report[1].orphans).toHaveLength(1);
  });
});

describe("applyPatches: validation (spec 3.6)", () => {
  it("falls back to the unpatched entity when the overlay is invalid, and blames the ops", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(
      base,
      [
        layer("a", [{ op: "set", id: DWARF, path: "page", value: 9 }]),
        layer("b", [{ op: "set", id: DWARF, path: "tags", value: 5 }]),
      ],
      { validate },
    );
    expect(out.entities.has(DWARF)).toBe(false);
    expect(effective(base, out, DWARF)).toEqual(dwarf());
    const rejected = out.rejected.get(DWARF)!;
    expect(rejected.patched.tags).toBe(5);
    expect(rejected.ops).toEqual([{ layer: "a", index: 0 }, { layer: "b", index: 0 }]);
    expect(rejected.diagnostics.some((d) => d.severity === "error" && d.path === "tags")).toBe(true);
    expect(out.report[0].diagnostics).toEqual([expect.objectContaining({ index: 0, id: DWARF })]);
    expect(out.report[1].diagnostics).toEqual([expect.objectContaining({ index: 0, id: DWARF })]);
    expect(out.blame.filter((b) => b.id === DWARF)).toEqual([]);
  });

  it("rejects a put whose element isn't valid on its own, leaving what was there", () => {
    const base = lookupOf(dwarf());
    const bad = { id: DWARF, kind: "species", name: "Dwarf", source: "srd", modifiers: "lots" } as unknown as Element;
    const out = applyPatches(base, one({ op: "put", id: DWARF, value: bad }), { validate });
    expect(out.report[0].invalid.map((i) => i.index)).toEqual([0]);
    expect(out.report[0].diagnostics[0].diagnostics.length).toBeGreaterThan(0);
    expect(effective(base, out, DWARF)).toEqual(dwarf());
  });

  it("keeps an overlaid entity with only warnings", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(base, one({ op: "set", id: DWARF, path: "fluff", value: 3 }), { validate });
    expect(out.entities.has(DWARF)).toBe(true);
  });
});

describe("applyPatches: blame", () => {
  it("names the op that set each path, and the earlier ops it overrode", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(base, [
      layer("a", [
        { op: "set", id: DWARF, path: "modifiers[speed.walk.base].value", value: 30 },
        { op: "set", id: DWARF, path: "modifiers[speed.walk.base].text", value: "Fast." },
        { op: "include", id: DWARF, path: "tags", values: ["stout"] },
      ]),
      layer("b", [
        { op: "set", id: DWARF, path: "modifiers[speed.walk.base]", value: { target: "speed.walk", op: "base", value: 35 } },
        { op: "include", id: DWARF, path: "tags", values: ["hardy"] },
      ]),
    ]);
    const byPath = new Map(out.blame.map((b) => [b.path, b]));
    expect(byPath.get("modifiers[speed.walk.base]")).toEqual({
      id: DWARF,
      path: "modifiers[speed.walk.base]",
      ops: [{ layer: "b", index: 0 }],
      overrode: [{ layer: "a", index: 0 }, { layer: "a", index: 1 }],
    });
    expect(byPath.has("modifiers[speed.walk.base].value")).toBe(false);
    expect(byPath.get("tags")?.ops).toEqual([{ layer: "a", index: 2 }, { layer: "b", index: 1 }]);
  });

  it("lets a put or delete override everything before it on that entity", () => {
    const base = lookupOf(dwarf());
    const out = applyPatches(base, [
      layer("a", [{ op: "set", id: DWARF, path: "page", value: 1 }, { op: "include", id: DWARF, path: "tags", values: ["x"] }]),
      layer("b", [{ op: "delete", id: DWARF }]),
    ]);
    expect(out.blame).toEqual([{ id: DWARF, path: "", ops: [{ layer: "b", index: 0 }], overrode: [{ layer: "a", index: 0 }, { layer: "a", index: 1 }] }]);
  });
});

describe("the overlap scenario (spec 11)", () => {
  // The same id from two suppliers: the public SRD 5.1 source and the srd source in 5e-all.
  const publicSrd = paladin(10);
  const fromAll = paladin(12);
  const fix = (): PatchOp[] => [
    { op: "set", id: "srd:class:paladin", path: "levels.1.modifiers[saves.wis.proficiency].value", value: "expertise", base: hashValue("proficient") },
    { op: "set", id: "srd:class:paladin", path: "hitDie", value: 10, base: hashValue(10) },
  ];

  it("applies a patch on srd:class:paladin whichever source supplies it", () => {
    for (const supplier of [publicSrd, fromAll]) {
      const base = lookupOf(supplier);
      const out = applyPatches(base, one(...fix()));
      const el = effective(base, out, "srd:class:paladin") as any;
      expect(el.levels["1"].modifiers[0].value).toBe("expertise");
      expect(el.hitDie).toBe(10);
      expect(out.report[0].applied).toEqual([0, 1]);
    }
  });

  it("reports stale where the suppliers differ on the patched field, and only there", () => {
    expect(applyPatches(lookupOf(publicSrd), one(...fix())).report[0].stale).toEqual([]);
    const stale = applyPatches(lookupOf(fromAll), one(...fix())).report[0].stale;
    expect(stale.map((s) => [s.index, s.path])).toEqual([[1, "hitDie"]]);
  });
});
