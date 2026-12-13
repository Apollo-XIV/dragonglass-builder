import { describe, expect, it } from "vitest";
import type { Element } from "../../src/core/types";
import {
  addChild,
  isDirty,
  levelOf,
  loadPage,
  markSaved,
  moveChild,
  newPage,
  orderedChildren,
  ownedChildren,
  planWrites,
  removeChild,
  replaceElement,
  setField,
  slug,
  uniqueId,
  unresolvedGrants,
  type DraftPage,
} from "../../src/core/editor/draft";

const fresh = (taken: string[] = []): DraftPage =>
  newPage({ draftId: "d1", sourceKey: "vault:hb#hb", sourcebook: "hb", classId: "srd:class:paladin", name: "Oath of the Tide", taken: new Set(taken), now: 1 });

const subclass: Element = {
  id: "hb:subclass:oath-of-glass",
  kind: "subclass",
  name: "Oath of Glass",
  source: "hb",
  class: "srd:class:paladin",
  levels: {
    "3": { grants: ["hb:glass:shard", "srd:spell:shield", "hb:glass:ghost"] },
    "7": { grants: [{ id: "hb:glass:aura" }] },
  },
};
const feature = (id: string, extra: Partial<Element> = {}): Element => ({ id, kind: "subclass-feature", name: id, source: "hb", text: "", ...extra });

describe("ids", () => {
  it("slugs a name to a-z, 0-9 and hyphens", () => {
    expect(slug("Oath of the Tide!")).toBe("oath-of-the-tide");
    expect(slug("  Rage  (2nd) ")).toBe("rage-2nd");
  });

  it("numbers a clash -2, -3", () => {
    expect(uniqueId("a:b", new Set())).toBe("a:b");
    expect(uniqueId("a:b", new Set(["a:b", "a:b-2"]))).toBe("a:b-3");
  });

  it("makes the root from the template, its id in the sourcebook's namespace", () => {
    const page = fresh(["hb:subclass:oath-of-the-tide"]);
    expect(page.root.element).toEqual({
      id: "hb:subclass:oath-of-the-tide-2",
      kind: "subclass",
      name: "Oath of the Tide",
      source: "hb",
      class: "srd:class:paladin",
      tags: ["paladin-subclass"],
      text: "",
    });
  });

  it("names a child under the root's last segment and avoids clashes with the page and the content", () => {
    let { page, id } = addChild(fresh(), 3, new Set(["hb:oath-of-the-tide:new-feature"]), 2);
    expect(id).toBe("hb:oath-of-the-tide:new-feature-2");
    expect(page.children[0].element.tags).toEqual(["oath-of-the-tide-feature", "paladin-feature"]);
    ({ page, id } = addChild(page, 3, new Set(["hb:oath-of-the-tide:new-feature"]), 3));
    expect(id).toBe("hb:oath-of-the-tide:new-feature-3");
  });

  it("follows the name until the first save, the root's new segment reaching its children", () => {
    let { page, id } = addChild(fresh(), 3, new Set(), 2);
    page = setField(page, id, "name", "Tidal Strike", new Set(), 3);
    expect(page.children[0].element.id).toBe("hb:oath-of-the-tide:tidal-strike");
    page = setField(page, page.root.element.id, "name", "Oath of Waves", new Set(), 4);
    expect(page.root.element.id).toBe("hb:subclass:oath-of-waves");
    expect(page.children[0].element.id).toBe("hb:oath-of-waves:tidal-strike");
    expect(page.children[0].element.tags).toEqual(["oath-of-waves-feature", "paladin-feature"]);
    expect(page.root.element.levels).toEqual({ "3": { grants: ["hb:oath-of-waves:tidal-strike"] } });
  });

  it("never changes an id after the first save", () => {
    const page = loadPage({ draftId: "d", sourceKey: "k", root: { element: subclass, file: "content/glass.json" }, candidates: [], now: 0 });
    const renamed = setField(page, subclass.id, "name", "Oath of Mirrors", new Set(), 1);
    expect(renamed.root.element.id).toBe(subclass.id);
    expect(replaceElement(page, subclass.id, { ...subclass, id: "hb:subclass:x" }, 1).error).toBe("id and kind can't change after the first save");
  });
});

describe("ownership", () => {
  const candidates = [
    { element: feature("hb:glass:shard"), file: "content/glass.json" },
    { element: feature("hb:glass:aura"), file: "content/glass.json" },
    { element: feature("hb:glass:other-source", { source: "elsewhere" }) },
    { element: { ...feature("hb:glass:not-a-feature"), kind: "feat" } },
  ];

  it("owns subclass features the levels grant, as bare ids or objects, in level order", () => {
    expect(ownedChildren(subclass, candidates).map((c) => c.element.id)).toEqual(["hb:glass:shard", "hb:glass:aura"]);
  });

  it("leaves a spell grant alone and reports a grant with no element", () => {
    const page = loadPage({ draftId: "d", sourceKey: "k", root: { element: subclass, file: "content/glass.json" }, candidates, now: 0 });
    expect(page.children).toHaveLength(2);
    expect(unresolvedGrants(page, (id) => id === "srd:spell:shield")).toEqual(["hb:glass:ghost"]);
    const moved = moveChild(page, "hb:glass:shard", 10, 1);
    expect(moved.root.element.levels?.["3"]).toEqual({ grants: ["srd:spell:shield", "hb:glass:ghost"] });
  });
});

describe("levels", () => {
  it("moves a grant between levels, keeping its object form and deleting an emptied entry", () => {
    const page = loadPage({ draftId: "d", sourceKey: "k", root: { element: subclass }, candidates: [{ element: feature("hb:glass:aura") }], now: 0 });
    const moved = moveChild(page, "hb:glass:aura", 14, 1);
    expect(moved.root.element.levels).toEqual({
      "3": { grants: ["hb:glass:shard", "srd:spell:shield", "hb:glass:ghost"] },
      "14": { grants: [{ id: "hb:glass:aura" }] },
    });
    expect(levelOf(moved.root.element, "hb:glass:aura")).toBe(14);
    expect(moved.children[0].element).toEqual(page.children[0].element);
  });

  it("orders children by level, ties in creation order", () => {
    let page = fresh();
    const ids: string[] = [];
    for (const level of [7, 3, 7, 3]) {
      const r = addChild(page, level, new Set(), 1);
      page = r.page;
      ids.push(r.id);
    }
    expect(orderedChildren(page).map((c) => c.element.id)).toEqual([ids[1], ids[3], ids[0], ids[2]]);
  });
});

describe("adding, removing and dirt", () => {
  it("removes a child from the draft and its grants, recording it only if it is on disk", () => {
    const page = loadPage({ draftId: "d", sourceKey: "k", root: { element: subclass, file: "content/glass.json" }, candidates: [{ element: feature("hb:glass:aura"), file: "content/glass.json" }], now: 0 });
    expect(isDirty(page)).toBe(false);
    const gone = removeChild(page, "hb:glass:aura", 1);
    expect(gone.children).toHaveLength(0);
    expect(gone.root.element.levels?.["7"]).toBeUndefined();
    expect(gone.removed).toEqual([{ id: "hb:glass:aura", file: "content/glass.json" }]);
    expect(isDirty(gone)).toBe(true);

    const { page: added, id } = addChild(page, 3, new Set(), 2);
    expect(removeChild(added, id, 3).removed).toEqual([]);
  });

  it("is dirty while new, clean once saved, and plans only what changed", () => {
    const { page } = addChild(fresh(), 3, new Set(), 2);
    expect(isDirty(page)).toBe(true);
    const writes = planWrites(page);
    expect(writes.map((w) => w.file)).toEqual(["content/oath-of-the-tide.json", "content/oath-of-the-tide.json"]);
    const saved = markSaved(page, writes, [], 3);
    expect(isDirty(saved)).toBe(false);

    const edited = setField(saved, saved.children[0].element.id, "text", "Waves.", new Set(), 4);
    expect(planWrites(edited).map((w) => w.id)).toEqual([saved.children[0].element.id]);
    expect(planWrites(edited)[0].baseline).toEqual(saved.children[0].element);
  });
});
