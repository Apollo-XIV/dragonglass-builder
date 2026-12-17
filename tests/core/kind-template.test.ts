/**
 * Kind templates (docs/schema.md, Kind templates): the template's own checks, reading it, ids,
 * ownership and changing an id.
 */

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  childSlots,
  deriveId,
  findIdCollision,
  ownedChildren,
  planIdChange,
  slugify,
  suggestedFields,
  suggestedParts,
  usableTemplate,
  type IdHolder,
} from "../../src/core/content/kind-template";
import { validateElement } from "../../src/core/content/validate";
import type { Diagnostic, Element, KindElement } from "../../src/core/types";
import { CONTENT_ROOT, srdIndex, testIndex } from "../helpers";

const kind = (template: unknown, key = "widget"): KindElement =>
  ({ id: `test:kind:${key}`, kind: "kind", name: "Widget", source: "test", key, label: "Widget", template }) as KindElement;

const diagnostics = (template: unknown): Diagnostic[] => validateElement(kind(template)).diagnostics;
const only = (template: unknown) => {
  const out = diagnostics(template);
  expect(out).toHaveLength(1);
  return out[0];
};

describe("validating a template", () => {
  it("accepts a whole template with nothing to say", () => {
    expect(
      diagnostics({
        fields: [{ key: "class", type: "ref", refKind: "class", hint: "h" }, { key: "level", type: "number", min: 0, max: 9 }, { key: "tags", type: "tags" }],
        parts: ["grants", "actions"],
        children: [{ kind: "widget-part", suggestedLevels: [1, 20] }],
      }),
    ).toEqual([]);
  });

  it("errors on a field with no key", () => {
    expect(only({ fields: [{ type: "string" }] })).toMatchObject({ severity: "error", path: "template.fields[0].key" });
  });

  it("errors on two fields with the same key", () => {
    expect(only({ fields: [{ key: "school", type: "string" }, { key: "school", type: "string" }] })).toMatchObject({ severity: "error", path: "template.fields[1].key" });
  });

  it("errors on a child slot with no kind", () => {
    expect(only({ children: [{ suggestedLevels: [3] }] })).toMatchObject({ severity: "error", path: "template.children[0].kind" });
  });

  it("warns on a ref field without a refKind", () => {
    expect(only({ fields: [{ key: "class", type: "ref" }] })).toMatchObject({ severity: "warning", path: "template.fields[0].refKind" });
  });

  it("warns on an unknown field type, an unknown part and an unknown key", () => {
    expect(only({ fields: [{ key: "x", type: "colour" }] })).toMatchObject({ severity: "warning", path: "template.fields[0].type" });
    expect(only({ parts: ["grants", "spellListAdditions"] })).toMatchObject({ severity: "warning", path: "template.parts[1]" });
    expect(only({ fields: [], layout: "wide" })).toMatchObject({ severity: "warning", path: "template.layout" });
  });

  it("warns on a suggested level outside 1 to 20", () => {
    expect(only({ children: [{ kind: "k", suggestedLevels: [3, 21] }] })).toMatchObject({ severity: "warning", path: "template.children[0].suggestedLevels[1]" });
  });

  it("warns on min above max", () => {
    expect(only({ fields: [{ key: "n", type: "number", min: 9, max: 0 }] })).toMatchObject({ severity: "warning", path: "template.fields[0].min" });
  });

  it("says nothing of a child kind no source declares", () => {
    expect(diagnostics({ children: [{ kind: "nobody-declares-this" }] })).toEqual([]);
  });
});

describe("reading a template", () => {
  it("reads nothing from a kind with no template", () => {
    const def = kind(undefined);
    expect(usableTemplate(def)).toBeUndefined();
    expect(suggestedFields(def)).toEqual([]);
    expect(suggestedParts(def)).toBeUndefined();
    expect(childSlots(def)).toEqual([]);
  });

  it("ignores a template with an error in it entirely, and the kind and its elements still load", () => {
    const broken = kind({ fields: [{ type: "string" }], children: [{ kind: "x", suggestedLevels: [3] }] });
    expect(usableTemplate(broken)).toBeUndefined();
    expect(childSlots(broken)).toEqual([]);

    const widget: Element = { id: "test:widget:a", kind: "widget", name: "A", source: "test" };
    const index = testIndex([widget], [{ key: "kinds", id: "kinds", name: "Kinds", elements: [broken] }]);
    expect(index.kindDef("widget")?.template).toEqual(broken.template);
    expect(index.get(widget.id)?.name).toBe("A");
    expect(validateElement(widget).usable).toBe(true);
  });

  it("labels fields from their keys, reads an unknown type as string, and drops what a warning flagged", () => {
    const def = kind({
      fields: [{ key: "spellLevel", type: "number" }, { key: "hue", type: "colour", label: "Colour" }],
      parts: ["actions", "nonsense"],
      children: [{ kind: "k", suggestedLevels: [3, 0, 7] }],
    });
    expect(suggestedFields(def).map((f) => [f.key, f.label, f.type])).toEqual([
      ["spellLevel", "Spell level", "number"],
      ["hue", "Colour", "string"],
    ]);
    expect(suggestedParts(def)).toEqual(["actions"]);
    expect(childSlots(def)).toEqual([{ kind: "k", suggestedLevels: [3, 7] }]);
  });
});

describe("ids", () => {
  it("slugifies: accents folded, apostrophes dropped, every run of anything else one hyphen, trimmed", () => {
    expect(slugify("Oath of the Tide")).toBe("oath-of-the-tide");
    expect(slugify("Crème Brûlée")).toBe("creme-brulee");
    expect(slugify("  Rage -- (2nd)!! ")).toBe("rage-2nd");
    expect(slugify("Devotion's Aura")).toBe("devotions-aura");
    expect(slugify("Devotion’s Aura")).toBe("devotions-aura");
    expect(slugify("Tide' s ’Edge")).toBe("tide-s-edge");
    expect(slugify("?!")).toBe("");
  });

  it("derives a root's id from its kind and a child's from its parent's third segment", () => {
    expect(deriveId({ source: "homebrew", kind: "subclass", name: "Oath of the Tide" }, new Set())).toBe("homebrew:subclass:oath-of-the-tide");
    expect(deriveId({ source: "homebrew", parentId: "homebrew:subclass:oath-of-the-tide", name: "Aura of the Deep" }, new Set())).toBe(
      "homebrew:oath-of-the-tide:aura-of-the-deep",
    );
  });

  it("derives nothing from an empty name", () => {
    expect(deriveId({ source: "homebrew", kind: "subclass", name: "" }, new Set())).toBeUndefined();
    expect(deriveId({ source: "homebrew", kind: "subclass", name: " - " }, new Set())).toBeUndefined();
  });

  it("numbers a collision -2, then -3", () => {
    const taken = new Set(["homebrew:subclass:oath-of-the-tide"]);
    expect(deriveId({ source: "homebrew", kind: "subclass", name: "Oath of the Tide" }, taken)).toBe("homebrew:subclass:oath-of-the-tide-2");
    taken.add("homebrew:subclass:oath-of-the-tide-2");
    expect(deriveId({ source: "homebrew", kind: "subclass", name: "Oath of the Tide" }, taken)).toBe("homebrew:subclass:oath-of-the-tide-3");
  });
});

describe("findIdCollision", () => {
  const holders = (id: string): IdHolder[] =>
    id === "hb:subclass:devotion"
      ? [{ sourceKey: "vault:hb#hb", sourceName: "Homebrew", name: "Oath of Devotion" }]
      : id === "srd:subclass:devotion"
        ? [{ sourceKey: "github:srd#srd", sourceName: "SRD 5.1", name: "Oath of Devotion" }]
        : [];

  it("blocks an id the same source holds, naming the element", () => {
    const found = findIdCollision("hb:subclass:devotion", { sourceKey: "vault:hb#hb" }, holders);
    expect(found).toMatchObject({ severity: "error", holder: { name: "Oath of Devotion" } });
    expect(found?.message).toContain("Oath of Devotion");
  });

  it("warns for an id another source holds, naming the source", () => {
    const found = findIdCollision("srd:subclass:devotion", { sourceKey: "vault:hb#hb" }, holders);
    expect(found?.severity).toBe("warning");
    expect(found?.message).toContain("SRD 5.1");
  });

  it("never collides with the element's own saved id", () => {
    expect(findIdCollision("hb:subclass:devotion", { sourceKey: "vault:hb#hb", baselineId: "hb:subclass:devotion" }, holders)).toBeUndefined();
    expect(findIdCollision("hb:subclass:free", { sourceKey: "vault:hb#hb" }, holders)).toBeUndefined();
  });
});

describe("ownedChildren", () => {
  const slots = [{ kind: "subclass-feature", suggestedLevels: [3, 7, 10, 14] }];
  const tide: Element = {
    id: "homebrew:subclass:oath-of-the-tide",
    kind: "subclass",
    name: "Oath of the Tide",
    source: "homebrew",
    class: "srd:class:paladin",
    levels: {
      "3": { grants: ["homebrew:oath-of-the-tide:tidal-strike", "srd:spell:shield"] },
      "7": { grants: [{ id: "homebrew:oath-of-the-tide:aura-of-the-deep" }, "homebrew:oath-of-the-tide:tidal-strike"] },
      "10": { grants: ["homebrew:oath-of-the-tide:borrowed", "homebrew:oath-of-the-tide:feat"] },
    },
  };
  const feature = (id: string, extra: Partial<Element> = {}): { element: Element; file: string } => ({
    element: { id, kind: "subclass-feature", name: id, source: "homebrew", ...extra },
    file: "content/oath-of-the-tide.json",
  });
  const candidates = [
    { element: tide, file: "content/oath-of-the-tide.json" },
    feature("homebrew:oath-of-the-tide:tidal-strike"),
    feature("homebrew:oath-of-the-tide:aura-of-the-deep"),
    feature("homebrew:oath-of-the-tide:borrowed", { source: "elsewhere" }),
    feature("homebrew:oath-of-the-tide:feat", { kind: "feat" }),
  ];

  it("owns the two features, each once, under its lowest level", () => {
    const { children } = ownedChildren(tide, candidates, slots);
    expect(children.map((c) => [c.element.id, c.level, c.levels])).toEqual([
      ["homebrew:oath-of-the-tide:tidal-strike", 3, [3, 7]],
      ["homebrew:oath-of-the-tide:aura-of-the-deep", 7, [7]],
    ]);
  });

  it("leaves a spell, a cross-source grant and an unlisted kind as grant rows", () => {
    expect(ownedChildren(tide, candidates, slots).grants).toEqual([
      "srd:spell:shield",
      "homebrew:oath-of-the-tide:borrowed",
      "homebrew:oath-of-the-tide:feat",
    ]);
  });

  it("owns nothing without a template", () => {
    expect(ownedChildren(tide, candidates, []).children).toEqual([]);
  });

  it("owns what the parent's own grants name, at no level", () => {
    const flat: Element = { ...tide, levels: undefined, grants: ["homebrew:oath-of-the-tide:tidal-strike"] };
    expect(ownedChildren(flat, candidates, slots).children.map((c) => [c.element.id, c.level])).toEqual([["homebrew:oath-of-the-tide:tidal-strike", undefined]]);
  });
});

describe("planIdChange", () => {
  const root: Element = { id: "hb:subclass:tide", kind: "subclass", name: "Oath of the Tide", source: "hb" };
  const child: Element = { id: "hb:tide:surge", kind: "subclass-feature", name: "Surge", source: "hb" };

  it("asks before a saved root's id changes, listing what will stop finding it", () => {
    const plan = planIdChange(root, { ...root, id: "hb:subclass:tides" });
    expect(plan).toMatchObject({ from: "hb:subclass:tide", to: "hb:subclass:tides", confirm: true });
    expect(plan.grantRewrite).toBeUndefined();
    expect(plan.consequences.join(" ")).toMatch(/Characters.*Patches.*Other elements/);
  });

  it("rewrites the parent's grant for a child", () => {
    const plan = planIdChange(child, { ...child, id: "hb:tide:swell" }, root);
    expect(plan.grantRewrite).toEqual({ parent: "hb:subclass:tide", from: "hb:tide:surge", to: "hb:tide:swell" });
    expect(plan.consequences.at(-1)).toContain("Oath of the Tide");
  });

  it("has nothing to ask of a draft never saved, or an id put back", () => {
    expect(planIdChange(undefined, { ...child, id: "hb:tide:swell" }, root)).toEqual({ to: "hb:tide:swell", confirm: false, consequences: [] });
    expect(planIdChange(child, child, root).confirm).toBe(false);
  });
});

describe("the core kinds' templates", () => {
  it("validate with nothing to say, and are what kindDef returns", () => {
    const kinds = JSON.parse(readFileSync(join(CONTENT_ROOT, "core", "content", "kinds.json"), "utf8")) as KindElement[];
    for (const k of kinds) expect(validateElement(k).diagnostics, k.id).toEqual([]);
    const index = srdIndex();
    expect(index.kindDef("spell")?.template?.parts).toEqual(["actions", "effects"]);
    expect(childSlots(index.kindDef("subclass"))).toEqual([{ kind: "subclass-feature", suggestedLevels: [3, 7, 10, 14] }]);
    expect(suggestedFields(index.kindDef("subclass")).map((f) => f.key)).toEqual(["class", "tags"]);
  });

  it("offer every school the SRD's spells use", () => {
    const options = suggestedFields(srdIndex().kindDef("spell")).find((f) => f.key === "school")?.options ?? [];
    const dir = join(CONTENT_ROOT, "srd", "content", "spells");
    const schools = new Set<string>();
    for (const file of readdirSync(dir))
      for (const e of JSON.parse(readFileSync(join(dir, file), "utf8")) as Element[]) if (e.kind === "spell" && typeof e.school === "string") schools.add(e.school);
    expect(schools.size).toBeGreaterThan(0);
    for (const s of schools) expect(options).toContain(s);
  });
});
