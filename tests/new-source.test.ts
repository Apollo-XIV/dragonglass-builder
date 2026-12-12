/** The create flow's rules: the suggested id and badge, what is refused, and the files a new source is made of. */

import { describe, expect, it } from "vitest";
import { abbreviationFromName, idFromName, idProblem, newSourceFiles, newSourceProblem, parseSourceManifest } from "../src/core/sources";
import { validateElement } from "../src/core/content/validate";

describe("a new source's suggestions", () => {
  it("makes an id from a name", () => {
    expect(idFromName("My Homebrew")).toBe("my-homebrew");
    expect(idFromName("  Révisé: House Rules!  ")).toBe("revise-house-rules");
    expect(idFromName("Tome of Beasts 2")).toBe("tome-of-beasts-2");
    expect(idFromName("")).toBe("");
  });

  it("makes a badge from a book's name", () => {
    expect(abbreviationFromName("My Homebrew")).toBe("MH");
    expect(abbreviationFromName("Player's Handbook")).toBe("PH");
    expect(abbreviationFromName("Tome of Beasts 2")).toBe("TB2");
    expect(abbreviationFromName("Greyhawk")).toBe("GRE");
    expect(abbreviationFromName("A Very Long Book Name Indeed Here")).toBe("VLBNI");
    expect(abbreviationFromName("")).toBe("");
  });
});

describe("what a new source refuses", () => {
  const taken = new Set(["srd", "srd24"]);
  it("needs an id that is new and that a source key can carry", () => {
    expect(idProblem("", taken)).toBe("Give it an id");
    expect(idProblem("a/b", taken)).toMatch("can't contain # or /");
    expect(idProblem("a#b", taken)).toMatch("can't contain # or /");
    expect(idProblem("a b", taken)).toMatch("spaces");
    expect(idProblem("srd", taken)).toBe("That id is taken");
    expect(idProblem("mine", taken)).toBeUndefined();
  });

  it("names the first thing to fix", () => {
    const book = { name: "Mine", abbreviation: "MN", category: "homebrew" as const };
    expect(newSourceProblem({ id: "mine", name: " ", book }, taken)).toBe("Give it a name");
    expect(newSourceProblem({ id: "srd", name: "Mine", book }, taken)).toBe("That id is taken");
    expect(newSourceProblem({ id: "mine", name: "Mine", book: { ...book, abbreviation: "" } }, taken)).toBe("Give the book an abbreviation");
    expect(newSourceProblem({ id: "mine", name: "Mine", book }, taken)).toBeUndefined();
    expect(newSourceProblem({ id: "mine", name: "Mine" }, taken)).toBeUndefined();
  });
});

describe("a new source's files", () => {
  it("are a manifest that reads back clean and a sourcebook that validates", () => {
    const files = newSourceFiles({
      id: "mine",
      name: " My Homebrew ",
      description: "House rules",
      book: { name: "My Homebrew", abbreviation: "MH", ruleset: "2014", category: "homebrew", url: "https://example.com", attribution: "" },
    });
    expect(Object.keys(files)).toEqual(["dragonglass.json", "content/sourcebook.json"]);
    const read = parseSourceManifest(files["dragonglass.json"]);
    expect(read.diagnostics).toEqual([]);
    expect(read.manifest).toMatchObject({ id: "mine", name: "My Homebrew", description: "House rules", sourcebooks: ["mine"], patches: [] });
    const book = JSON.parse(files["content/sourcebook.json"]);
    expect(book).toEqual({ id: "mine", kind: "sourcebook", name: "My Homebrew", source: "mine", abbreviation: "MH", ruleset: "2014", category: "homebrew", description: "House rules", url: "https://example.com" });
    const checked = validateElement(book);
    expect(checked.usable).toBe(true);
    expect(checked.diagnostics).toEqual([]);
  });

  it("are just the manifest without a book", () => {
    const files = newSourceFiles({ id: "patches-only", name: "Patch pack" });
    expect(Object.keys(files)).toEqual(["dragonglass.json"]);
    expect(parseSourceManifest(files["dragonglass.json"]).manifest).toMatchObject({ sourcebooks: [] });
  });
});
