/** The content browser's categories: which kinds are in each, and the warning for one that names none of them. */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BROWSE_CATEGORIES, categoryOf, isListed, kindsInCategory, listedKinds } from "../../src/core/content/browse-categories";
import { validateElement } from "../../src/core/content/validate";
import type { KindElement } from "../../src/core/types";
import { loadSourceFromDisk } from "../../src/node/load-source";

const CORE_KINDS = loadSourceFromDisk(join(__dirname, "..", "..", "content", "core")).elements.filter((e): e is KindElement => (e as { kind?: unknown }).kind === "kind");
const kind = (key: string, extra: Partial<KindElement> = {}): KindElement => ({
  id: `hb:kind:${key}`, kind: "kind", name: key, source: "hb", key, label: key, ...extra,
});

describe("browse categories", () => {
  it("are the seven, in 5e.tools' order", () => {
    expect(BROWSE_CATEGORIES.map((c) => c.label)).toEqual(["Species", "Classes", "Feats", "Options & Features", "Backgrounds", "Items", "Spells"]);
  });

  it("hold the core kinds the spec names, the features classes and species grant among them", () => {
    expect(Object.fromEntries(BROWSE_CATEGORIES.map((c) => [c.key, kindsInCategory(CORE_KINDS, c.key)]))).toEqual({
      species: ["species", "subspecies"],
      classes: ["class", "subclass"],
      feats: ["feat"],
      options: ["species-trait", "class-feature", "subclass-feature", "background-feature", "fighting-style"],
      backgrounds: ["background"],
      items: ["item", "tool"],
      spells: ["spell"],
    });
    expect(CORE_KINDS.filter((d) => categoryOf(d))).toHaveLength(14);
  });

  it("list a categorised kind whether or not it is browsable, and an uncategorised one only if it is", () => {
    const listed = listedKinds(CORE_KINDS).map((d) => d.key);
    // Categorised, not browsable: listed under All kinds too.
    for (const k of ["species-trait", "class-feature", "subclass-feature", "background-feature"]) {
      expect(CORE_KINDS.find((d) => d.key === k)?.browsable).not.toBe(true);
      expect(listed).toContain(k);
    }
    // Browsable, uncategorised: All kinds only.
    for (const k of ["language", "condition", "action"]) {
      expect(listed).toContain(k);
      expect(categoryOf(CORE_KINDS.find((d) => d.key === k))).toBeUndefined();
    }
    // Neither: nowhere.
    for (const k of ["feature", "skill", "kind", "stat-path"]) expect(listed).not.toContain(k);
  });

  it("take a source's own kind that declares one, browsable or not", () => {
    const defs = [...CORE_KINDS, kind("invocation", { browsable: true, category: "options", order: 43 }), kind("secret", { category: "options", order: 44 })];
    expect(kindsInCategory(defs, "options")).toEqual(["species-trait", "class-feature", "subclass-feature", "background-feature", "fighting-style", "invocation", "secret"]);
    expect(isListed(kind("hidden"))).toBe(false);
    expect(isListed(kind("secret", { category: "options" }))).toBe(true);
  });

  it("warn on an unknown category, leaving the kind usable and uncategorised", () => {
    const bad = { ...kind("oddity", { browsable: true }), category: "monsters" };
    const result = validateElement(bad);
    expect(result.usable).toBe(true);
    expect(result.diagnostics).toEqual([expect.objectContaining({ severity: "warning", path: "category" })]);
    expect(result.diagnostics[0]!.message).toContain('"monsters"');
    expect(categoryOf(bad as unknown as KindElement)).toBeUndefined();
    expect(validateElement(kind("fine", { category: "spells" })).diagnostics).toEqual([]);
  });
});
