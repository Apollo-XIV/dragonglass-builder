/** The content browser's categories: which kinds are in each, and the warning for one that names none of them. */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BROWSE_CATEGORIES, browsableKinds, categoryOf, kindsInCategory } from "../../src/core/content/browse-categories";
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

  it("hold the core kinds the spec names", () => {
    expect(Object.fromEntries(BROWSE_CATEGORIES.map((c) => [c.key, kindsInCategory(CORE_KINDS, c.key)]))).toEqual({
      species: ["species", "subspecies"],
      classes: ["class", "subclass"],
      feats: ["feat"],
      options: ["fighting-style"],
      backgrounds: ["background"],
      items: ["item", "tool"],
      spells: ["spell"],
    });
  });

  it("leave the rest of the browsable kinds to Browse any kind, and never list a child kind", () => {
    const browsable = browsableKinds(CORE_KINDS).map((d) => d.key);
    for (const k of ["language", "condition", "action"]) {
      expect(browsable).toContain(k);
      expect(categoryOf(CORE_KINDS.find((d) => d.key === k))).toBeUndefined();
    }
    expect(browsable).not.toContain("species-trait");
    expect(browsable).not.toContain("subclass-feature");
  });

  it("take a source's own kind that declares one, and only if it is browsable", () => {
    const defs = [...CORE_KINDS, kind("invocation", { browsable: true, category: "options", order: 43 }), kind("secret", { category: "options" })];
    expect(kindsInCategory(defs, "options")).toEqual(["fighting-style", "invocation"]);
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
