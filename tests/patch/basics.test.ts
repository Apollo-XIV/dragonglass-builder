import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  ABSENT_HASH,
  arrayModeOf,
  canonicalJson,
  formatPath,
  hashValue,
  isLeafObject,
  parsePatch,
  setIdentity,
  parsePath,
  sha256Hex,
} from "../../src/core/patch";

describe("sha256Hex", () => {
  it("matches the standard vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("agrees with node's crypto across block boundaries and UTF-8", () => {
    for (const s of ["a".repeat(55), "a".repeat(56), "a".repeat(64), "a".repeat(1000), "Dwarvish — ¼ “quotes” 🐉"])
      expect(sha256Hex(s)).toBe(createHash("sha256").update(s, "utf8").digest("hex"));
  });
});

describe("canonical JSON and base hashes", () => {
  it("sorts keys at every depth and drops undefined properties", () => {
    expect(canonicalJson({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: undefined } })).toBe('{"a":{"d":[1,{"y":2,"z":1}]},"b":1}');
  });

  it("hashes equal data equally however its keys were ordered", () => {
    expect(hashValue({ a: 1, b: 2 })).toBe(hashValue({ b: 2, a: 1 }));
    expect(hashValue({ a: 1 })).not.toBe(hashValue({ a: 2 }));
    expect(hashValue(25)).toMatch(/^h:[0-9a-f]{12}$/);
  });

  it("has a fixed sentinel for an absent value, distinct from null", () => {
    expect(hashValue(undefined)).toBe(ABSENT_HASH);
    expect(hashValue(null)).not.toBe(ABSENT_HASH);
  });
});

describe("paths", () => {
  it("reads keys with dots and colons inside brackets literally", () => {
    const p = parsePath("effects[srd:dwarf:darkvision].modifiers[senses.darkvision.base].value");
    expect(p).toEqual({
      ok: true,
      segments: [
        { field: "effects", key: "srd:dwarf:darkvision" },
        { field: "modifiers", key: "senses.darkvision.base" },
        { field: "value" },
      ],
    });
    if (p.ok) expect(formatPath(p.segments)).toBe("effects[srd:dwarf:darkvision].modifiers[senses.darkvision.base].value");
  });

  it("reads level numbers as plain object keys", () => {
    expect(parsePath("levels.3.grants")).toEqual({ ok: true, segments: [{ field: "levels" }, { field: "3" }, { field: "grants" }] });
  });

  it.each([
    ["", "empty"],
    ["a..b", "empty segment"],
    ["a.", 'ends with "."'],
    [".a", "empty segment"],
    ["a[b", "unclosed"],
    ["a[]", "empty brackets"],
    ["a[b]c", 'expected "."'],
    ["a]b", 'unexpected "]"'],
    ["[x]", "empty segment"],
    ["id", "identity"],
  ])("rejects %j", (path, error) => {
    const p = parsePath(path);
    expect(p.ok).toBe(false);
    if (!p.ok) expect(p.error).toContain(error);
  });
});

describe("array modes", () => {
  it("keys parts by id or key, at the element and in levels", () => {
    for (const f of ["actions", "effects", "choices", "resources"]) {
      expect(arrayModeOf([f])).toEqual({ mode: "keyed", keyField: "id" });
      expect(arrayModeOf(["levels", "4", f])).toEqual({ mode: "keyed", keyField: "id" });
    }
    expect(arrayModeOf(["modifiers"])).toEqual({ mode: "keyed", keyField: "key" });
    expect(arrayModeOf(["effects", "modifiers"])).toEqual({ mode: "keyed", keyField: "key" });
    expect(arrayModeOf(["levels", "1", "effects", "modifiers"])).toEqual({ mode: "keyed", keyField: "key" });
    expect(arrayModeOf(["equipment"])).toEqual({ mode: "keyed", keyField: "key" });
  });

  it("treats tags, grants and filter lists as sets, in context", () => {
    for (const chain of [["tags"], ["grants"], ["aliases"], ["levels", "2", "grants"], ["choices", "from", "tags"], ["choices", "from", "ids"], ["choices", "from", "kind"], ["weapon", "properties"]])
      expect(arrayModeOf(chain)).toEqual({ mode: "set" });
  });

  it("leaves requirements, recharge, tables and anything unknown atomic", () => {
    for (const chain of [["requires", "all"], ["multiclassRequires", "all"], ["resources", "recharge"], ["tables", "rages"], ["tables", "tags"], ["x-thing"], ["innateSpells"], ["contents"], ["choices", "from", "anyOf"]])
      expect(arrayModeOf(chain)).toEqual({ mode: "atomic" });
  });
});

describe("set identity and leaf objects", () => {
  it("identifies a grant by its id, bare or as an object, and keeps 1 apart from \"1\"", () => {
    expect(setIdentity("srd:spell:light")).toBe(setIdentity({ id: "srd:spell:light", mode: "learned" }));
    expect(setIdentity(1)).not.toBe(setIdentity("1"));
  });

  it("treats an action's cost as a leaf a path ends at", () => {
    expect(isLeafObject(["actions", "cost"])).toBe(true);
    expect(isLeafObject(["levels", "3", "actions", "cost"])).toBe(true);
    expect(isLeafObject(["actions"])).toBe(false);
  });
});

describe("parsePatch", () => {
  const file = (ops: unknown[], extra: Record<string, unknown> = {}) =>
    JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, name: "Fixes", ops, ...extra });

  it("reads a well-formed patch with every op", () => {
    const { patch, diagnostics } = parsePatch(
      file([
        { op: "set", id: "srd:species:dwarf", path: "modifiers[speed.walk.base].value", value: 30, base: "h:3f9a1c0b2d4e", origin: { source: "github:x/y#srd", version: "v1.2.0" } },
        { op: "unset", id: "srd:species:dwarf", path: "text", base: ABSENT_HASH },
        { op: "include", id: "srd:species:dwarf", path: "tags", values: ["stout"], by: "alix", note: "why not" },
        { op: "exclude", id: "srd:species:dwarf", path: "choices[srd:species:dwarf:tool-proficiency].from.tags", values: ["dwarf-tool"] },
        { op: "put", id: "homebrew:feat:sturdy", value: { id: "homebrew:feat:sturdy", kind: "feat", name: "Sturdy", source: "homebrew" } },
        { op: "delete", id: "srd:spell:wish" },
      ]),
    );
    expect(diagnostics).toEqual([]);
    expect(patch?.ops).toHaveLength(6);
    expect(patch?.name).toBe("Fixes");
  });

  it.each([
    ["not json", "{", "not valid JSON"],
    ["wrong format", JSON.stringify({ format: "other", schemaVersion: 1, ops: [] }), '"format"'],
    ["no version", JSON.stringify({ format: "dragonglass-patch", ops: [] }), "schemaVersion"],
    ["newer version", JSON.stringify({ format: "dragonglass-patch", schemaVersion: 2, ops: [] }), "newer"],
    ["no ops", JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1 }), '"ops"'],
  ])("refuses a file that is %s", (_, text, message) => {
    const { patch, diagnostics } = parsePatch(text);
    expect(patch).toBeUndefined();
    expect(diagnostics[0].severity).toBe("error");
    expect(diagnostics[0].message).toContain(message);
  });

  it.each([
    [{ op: "move", id: "x", path: "a" }, "unknown op"],
    [{ op: "set", path: "a", value: 1 }, '"id"'],
    [{ op: "set", id: "x", value: 1 }, '"path"'],
    [{ op: "set", id: "x", path: "a" }, '"value"'],
    [{ op: "set", id: "x", path: "a..b", value: 1 }, "empty segment"],
    [{ op: "set", id: "x", path: "tags[a]", value: 1 }, "set-like"],
    [{ op: "set", id: "x", path: "requires.all[0]", value: 1 }, "atomic"],
    [{ op: "set", id: "x", path: "modifiers[a.add]", value: { key: "b.add" } }, "doesn't match"],
    [{ op: "set", id: "x", path: "modifiers[a.add]", value: 3 }, "must be an object"],
    [{ op: "set", id: "x", path: "a", value: 1, base: "sha:1" }, "isn't a hash"],
    [{ op: "include", id: "x", path: "requires.all", values: [1] }, "atomic"],
    [{ op: "include", id: "x", path: "modifiers", values: [1] }, "keyed"],
    [{ op: "include", id: "x", path: "tags", values: "a" }, '"values"'],
    [{ op: "include", id: "x", path: "tags", values: ["a"], base: ABSENT_HASH }, "no base"],
    [{ op: "put", id: "x", value: { id: "y", kind: "feat", name: "Y", source: "s" } }, 'not "x"'],
    [{ op: "put", id: "x", value: { id: "x", kind: "feat", name: "X" } }, '"source"'],
    [{ op: "set", id: "x", path: "a", value: 1, origin: { source: "s" } }, "origin"],
    [{ op: "set", id: "x", path: "actions[smite].cost.action", value: 1 }, "patched whole"],
  ])("reports a broken op %j and keeps its place", (op, message) => {
    const { patch, diagnostics } = parsePatch(file([{ op: "delete", id: "a" }, op]));
    expect(patch?.ops).toHaveLength(2);
    const errors = diagnostics.filter((d) => d.severity === "error");
    expect(errors).toHaveLength(1);
    expect(errors[0].path).toBe("ops[1]");
    expect(errors[0].message).toContain(message);
  });

  it("warns about a set without a base", () => {
    const { diagnostics } = parsePatch(file([{ op: "set", id: "x", path: "a", value: 1 }]));
    expect(diagnostics).toEqual([expect.objectContaining({ severity: "warning", path: "ops[0]" })]);
  });
});
