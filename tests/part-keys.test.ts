import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assignKeys,
  fillPartKeys,
  isValidPartKey,
  keyedArrays,
  modifierKeyBase,
  partKeys,
  withPartKeys,
  type KeyedPart,
} from "../src/core/content/part-keys";
import { validateElement } from "../src/core/content/validate";
import { buildItem, blankDraft } from "../src/core/custom-item";

interface Vectors {
  cases: { name: string; part: KeyedPart; input: unknown[]; keys: string[] }[];
  validity: { key: unknown; valid: boolean }[];
}
const vectors = JSON.parse(readFileSync(join(__dirname, "fixtures", "part-keys.vectors.json"), "utf8")) as Vectors;

describe("the shared test vectors", () => {
  for (const c of vectors.cases)
    it(c.name, () => {
      expect(partKeys(c.part, c.input)).toEqual(c.keys);
      expect(c.keys.every(isValidPartKey)).toBe(true);
    });

  it("agree on which keys are valid", () => {
    for (const v of vectors.validity) expect([v.key, isValidPartKey(v.key)]).toEqual([v.key, v.valid]);
  });
});

describe("a modifier's key", () => {
  const mod = { target: "abilities.con.score", op: "add", value: 2, text: "Constitution increases by 2." };

  it("survives an edit to anything that describes it", () => {
    const edited = [
      { ...mod, value: 3 },
      { ...mod, text: "Your Constitution score increases by 2." },
      { ...mod, notes: "errata", stackKey: "asi", when: { text: "while raging" } },
      { ...mod, provenance: { source: "hand", review: "reviewed" } },
    ];
    for (const m of edited) expect(modifierKeyBase(m)).toBe(modifierKeyBase(mod));
    expect(partKeys("modifiers", [mod, { ...mod, value: 1 }])).toEqual(partKeys("modifiers", [{ ...mod, value: 9 }, mod]));
  });

  it("changes with its target or op", () => {
    expect(modifierKeyBase({ ...mod, op: "base" })).toBe("abilities.con.score.base");
    expect(modifierKeyBase({ ...mod, target: "abilities.str.score" })).toBe("abilities.str.score.add");
  });
});

describe("assigning keys", () => {
  it("skips keys already taken", () => {
    expect(assignKeys(["a", "a", "b"], ["a.2"])).toEqual(["a", "a.3", "b"]);
  });

  it("puts the key first and replaces an old one", () => {
    const [m] = withPartKeys("modifiers", [{ target: "ac", op: "add", value: 1, key: "stale" }]);
    expect(Object.keys(m)).toEqual(["key", "target", "op", "value"]);
    expect(m.key).toBe("ac.add");
  });

  it("finds every keyed array in an element", () => {
    const el = {
      modifiers: [],
      equipment: [],
      effects: [{ id: "e", modifiers: [] }],
      levels: { "3": { modifiers: [], equipment: [], effects: [{ id: "f", modifiers: [] }] } },
    };
    expect(keyedArrays(el).map((a) => a.path)).toEqual([
      "modifiers",
      "equipment",
      "effects[0].modifiers",
      "levels.3.modifiers",
      "levels.3.equipment",
      "levels.3.effects[0].modifiers",
    ]);
  });

  it("fills only the missing keys, around the ones there", () => {
    const el = fillPartKeys({
      modifiers: [{ target: "ac", op: "add" }, { key: "ac.add", target: "ac", op: "add" }, { key: "mine", target: "x", op: "set" }],
    });
    expect(el.modifiers.map((m) => m.key)).toEqual(["ac.add.2", "ac.add", "mine"]);
    expect(Object.keys(el.modifiers[0])[0]).toBe("key");
  });

  it("keys a custom item's modifiers as content is keyed", () => {
    const item = buildItem({ ...blankDraft("armor"), name: "Plate +1", bonus: 1, modifiers: [{ target: "ac", op: "add", value: 1 }] }, "custom:item:x");
    expect(item.modifiers?.map((m) => m.key)).toEqual(["ac.add", "ac.add.2"]);
  });
});

describe("validating keys", () => {
  const base = { id: "hb:feat:x", kind: "feat", name: "X", source: "hb" };
  const keyed = (el: object) => validateElement({ ...base, ...el });
  const at = (el: object) => keyed(el).diagnostics.filter((d) => d.code === "invalid-key").map((d) => d.path);

  it("needs a key on every modifier and equipment line, wherever it is", () => {
    const el = {
      modifiers: [{ target: "ac", op: "add", value: 1 }],
      equipment: [{ item: "a" }],
      effects: [{ id: "e", name: "E", modifiers: [{ target: "ac", op: "add", value: 1 }] }],
      levels: { "2": { modifiers: [{ target: "ac", op: "add", value: 1 }], equipment: [{ gold: { multiplier: 5 } }] } },
      levelsBy: "character",
    };
    expect(at(el)).toEqual([
      "modifiers[0].key",
      "equipment[0].key",
      "effects[0].modifiers[0].key",
      "levels.2.modifiers[0].key",
      "levels.2.equipment[0].key",
    ]);
    expect(keyed(el).diagnostics.find((d) => d.code === "invalid-key")?.message).toContain('"ac.add"');
    expect(at(fillPartKeys(el))).toEqual([]);
  });

  it("rejects a malformed or repeated key, and keeps the element usable", () => {
    const result = keyed({
      modifiers: [
        { key: "ac.add", target: "ac", op: "add", value: 1 },
        { key: "ac.add", target: "ac", op: "add", value: 2 },
        { key: "a b", target: "ac", op: "add", value: 2 },
        { key: "", target: "ac", op: "add", value: 2 },
      ],
    });
    expect(result.diagnostics.map((d) => [d.severity, d.path])).toEqual([
      ["error", "modifiers[1].key"],
      ["error", "modifiers[2].key"],
      ["error", "modifiers[3].key"],
    ]);
    expect(result.usable).toBe(true);
  });

  it("rejects an object key a patch path can't name, except in a cost", () => {
    expect(
      at({
        "x-a.b": 1,
        tables: { "col[1]": [1] },
        actions: [{ id: "smite", activation: "special", cost: { "slots.1": 1 } }],
      }),
    ).toEqual(["x-a.b", "tables.col[1]"]);
    expect(keyed({ "x-a.b": 1 }).usable).toBe(true);
  });
});
