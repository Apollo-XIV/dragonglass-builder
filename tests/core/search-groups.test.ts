/** Grouping the content browser's search results: by kind in `order`, prefix matches first. */

import { describe, expect, it } from "vitest";
import { compareByName, groupSearchResults } from "../../src/core/browser/search-groups";

const e = (kind: string, name: string, id = `x:${kind}:${name.toLowerCase().replace(/\W+/g, "-")}`) => ({ id, name, kind });
const order: Record<string, number> = { spell: 50, "subclass-feature": 23, feat: 40 };

describe("search groups", () => {
  it("groups by kind in the kinds' order, kinds with none last", () => {
    const groups = groupSearchResults([e("spell", "Aura of Life"), e("homebrew", "Aurora"), e("subclass-feature", "Aura of Devotion"), e("feat", "Aura Feat")], "aura", (k) => order[k]);
    expect(groups.map((g) => g.kind)).toEqual(["subclass-feature", "feat", "spell", "homebrew"]);
  });

  it("puts names that start with the text first, then the rest, each by name", () => {
    const [group] = groupSearchResults(
      [e("subclass-feature", "Sacred Aura"), e("subclass-feature", "aura of Protection"), e("subclass-feature", "Aura of Devotion"), e("subclass-feature", "Dark Aura")],
      "Aura",
      (k) => order[k],
    );
    expect(group!.items.map((i) => i.name)).toEqual(["Aura of Devotion", "aura of Protection", "Dark Aura", "Sacred Aura"]);
  });

  it("compares names case-insensitively, then by id", () => {
    const list = [e("feat", "b", "x:2"), e("feat", "B", "x:1"), e("feat", "a", "x:3")].sort(compareByName);
    expect(list.map((i) => i.id)).toEqual(["x:3", "x:1", "x:2"]);
  });
});
