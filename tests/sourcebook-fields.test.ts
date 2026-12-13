import { describe, expect, it } from "vitest";
import { validateElement } from "../src/core/content/validate";

describe("sourcebook fields", () => {
  const book = { id: "hb", kind: "sourcebook", name: "Homebrew", source: "hb", abbreviation: "HB" };

  it("takes a description and a known category", () => {
    expect(validateElement({ ...book, description: "My table's rules.", category: "homebrew" }).diagnostics).toEqual([]);
  });

  it("warns about an unknown category and keeps it", () => {
    const { usable, diagnostics } = validateElement({ ...book, category: "zine" });
    expect(usable).toBe(true);
    expect(diagnostics.map((d) => [d.severity, d.path])).toEqual([["warning", "category"]]);
  });
});
