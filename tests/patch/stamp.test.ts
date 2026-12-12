/** Stamping's two halves: what happens to each op, and writing the bases into a file's own text. */

import { describe, expect, it } from "vitest";
import { applyPatches, hashValue, planStamp, stampsOf, stampText, type Patch } from "../../src/core/patch";
import type { Element } from "../../src/core/types";

const alert: Element = { id: "x:feat:alert", kind: "feat", name: "Alert", source: "x", text: "On guard." };
const lookup = (id: string) => (id === alert.id ? alert : undefined);
const patchOf = (ops: unknown[]): Patch => ({ format: "dragonglass-patch", schemaVersion: 1, ops: ops as Patch["ops"] });

describe("planStamp", () => {
  it("stamps only a reached op that takes a base and has none", () => {
    const patch = patchOf([
      { op: "set", id: alert.id, path: "text", value: "A" },
      { op: "set", id: alert.id, path: "name", value: "B", base: hashValue("Alert") },
      { op: "set", id: alert.id, path: "name", value: "C", base: "h:000000000000" },
      { op: "unset", id: "x:feat:gone", path: "text" },
      { op: "include", id: alert.id, path: "tags", values: ["t"] },
      { op: "frobnicate", id: alert.id },
    ]);
    const { report } = applyPatches(lookup, [{ id: "l", patch }], { hashBelow: true });
    const plan = planStamp(patch, report[0]);
    expect(plan.map((o) => o.outcome)).toEqual(["stamped", "current", "stale", "orphan", "commutes", "invalid"]);
    expect(stampsOf(plan)).toEqual(new Map([[0, hashValue("On guard.")]]));
    expect(plan[2]).toMatchObject({ expected: "h:000000000000", actual: hashValue("B") });
  });

  it("records nothing below unless asked", () => {
    const patch = patchOf([{ op: "set", id: alert.id, path: "text", value: "A" }]);
    expect(applyPatches(lookup, [{ id: "l", patch }]).report[0].below).toBeUndefined();
  });
});

describe("stampText", () => {
  it("adds each base after the op's path, or its id, spaced like that member", () => {
    const text = '{"format":"dragonglass-patch","schemaVersion":1,"ops":[\n\t{\n\t\t"op": "set",\n\t\t"id": "a",\n\t\t"path" : "b",\n\t\t"value": 1\n\t},\n\t{"op":"delete","id":"c"}\n]}';
    const { text: out, preserved } = stampText(text, new Map([[0, "h:111111111111"], [1, "h:absent"]]));
    expect(preserved).toBe(true);
    expect(out).toBe(text.replace('"path" : "b",', '"path" : "b",\n\t\t"base" : "h:111111111111",').replace('"id":"c"}', '"id":"c","base":"h:absent"}'));
  });

  it("copes with escapes in strings, and leaves a text with nothing to stamp alone", () => {
    const text = '{ "ops": [ { "op": "set", "id": "a\\"}", "path": "text", "value": "x, \\\\ ]" } ] }';
    expect(JSON.parse(stampText(text, new Map([[0, "h:absent"]])).text).ops[0]).toEqual({ op: "set", id: 'a"}', path: "text", base: "h:absent", value: "x, \\ ]" });
    expect(stampText(text, new Map())).toEqual({ text, preserved: true });
  });
});
