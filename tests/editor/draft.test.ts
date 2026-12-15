import { describe, expect, it } from "vitest";
import type { ChildSlot, Element } from "../../src/core/types";
import {
  addChild,
  duplicatePage,
  isDirty,
  levelOf,
  loadPage,
  markSaved,
  moveChild,
  newPage,
  orderedChildren,
  pageIdCollisions,
  planWrites,
  removeChild,
  replaceElement,
  sectionLevel,
  setField,
  unresolvedGrants,
  type DraftPage,
} from "../../src/core/editor/draft";
import { planPatchSave, replaceOps, staleSections } from "../../src/core/editor/patch-save";
import { applyPatches } from "../../src/core/patch/apply";
import { isDeleted } from "../../src/core/patch/types";

const SLOTS: ChildSlot[] = [{ kind: "subclass-feature", suggestedLevels: [3, 7, 10, 14] }];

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

/** A child added and named, as the editor does it. */
function named(page: DraftPage, level: number, name: string, taken: string[] = []): { page: DraftPage; uid: string } {
  const added = addChild(page, "subclass-feature", level, 2);
  return { uid: added.uid, page: setField(added.page, added.uid, "name", name, new Set(taken), 3) };
}

const load = (root: Element, candidates: { element: Element; file?: string }[] = [], file = "content/glass.json") =>
  loadPage({ draftId: "d", target: { type: "source", sourceKey: "vault:hb#hb" }, root: { element: root, file }, candidates, slots: SLOTS, now: 0 });

describe("ids", () => {
  it("makes the root from its name, its id in the sourcebook's namespace, and fills in no tags", () => {
    const page = fresh(["hb:subclass:oath-of-the-tide"]);
    expect(page.root.element).toEqual({
      id: "hb:subclass:oath-of-the-tide-2",
      kind: "subclass",
      name: "Oath of the Tide",
      source: "hb",
      class: "srd:class:paladin",
      text: "",
    });
  });

  it("adds a child with no name and no id, granted only once it is named", () => {
    const { page, uid } = addChild(fresh(), "subclass-feature", 3, 2);
    expect(page.children[0].element).toEqual({ id: "", kind: "subclass-feature", name: "", source: "hb", text: "" });
    expect(page.root.element.levels).toBeUndefined();
    expect(sectionLevel(page, page.children[0])).toBe(3);

    const next = setField(page, uid, "name", "Tidal Strike", new Set(["hb:oath-of-the-tide:tidal-strike"]), 3);
    expect(next.children[0].element.id).toBe("hb:oath-of-the-tide:tidal-strike-2");
    expect(next.root.element.levels).toEqual({ "3": { grants: ["hb:oath-of-the-tide:tidal-strike-2"] } });
  });

  it("follows the name until the first save, the root's new segment reaching its children", () => {
    let { page, uid } = named(fresh(), 3, "Tidal Strike");
    expect(page.children[0].element.id).toBe("hb:oath-of-the-tide:tidal-strike");
    page = setField(page, page.root.uid, "name", "Oath of Waves", new Set(), 4);
    expect(page.root.element.id).toBe("hb:subclass:oath-of-waves");
    expect(page.children[0].element.id).toBe("hb:oath-of-waves:tidal-strike");
    expect(page.root.element.levels).toEqual({ "3": { grants: ["hb:oath-of-waves:tidal-strike"] } });

    // Cleared, it loses its id and its grant, and keeps its level for when it is named again.
    page = setField(page, uid, "name", "", new Set(), 5);
    expect(page.children[0].element.id).toBe("");
    expect(page.root.element.levels).toBeUndefined();
    page = setField(page, uid, "name", "Undertow", new Set(), 6);
    expect(page.root.element.levels).toEqual({ "3": { grants: ["hb:oath-of-waves:undertow"] } });
  });

  it("numbers two children with the same name apart", () => {
    let { page } = named(fresh(), 3, "Surge");
    ({ page } = named(page, 7, "Surge"));
    expect(page.children.map((c) => c.element.id)).toEqual(["hb:oath-of-the-tide:surge", "hb:oath-of-the-tide:surge-2"]);
  });

  it("never changes an id on a rename after the first save, but takes one from the JSON lens", () => {
    const page = load(subclass, [{ element: feature("hb:glass:aura"), file: "content/glass.json" }]);
    const renamed = setField(page, page.root.uid, "name", "Oath of Mirrors", new Set(), 1);
    expect(renamed.root.element.id).toBe(subclass.id);
    expect(replaceElement(page, page.root.uid, { ...subclass, kind: "feat" }, 1).error).toBe("kind can't change after the first save");

    const child = page.children[0];
    const moved = replaceElement(page, child.uid, { ...child.element, id: "hb:glass:halo" }, 1).page;
    expect(moved.root.element.levels?.["7"]).toEqual({ grants: [{ id: "hb:glass:halo" }] });
    expect(planWrites(moved)).toEqual([
      expect.objectContaining({ id: subclass.id }),
      expect.objectContaining({ id: "hb:glass:halo", previousId: "hb:glass:aura", file: "content/glass.json" }),
    ]);
  });
});

describe("ownership", () => {
  const candidates = [
    { element: feature("hb:glass:shard"), file: "content/glass.json" },
    { element: feature("hb:glass:aura"), file: "content/glass.json" },
    { element: feature("hb:glass:other-source", { source: "elsewhere" }) },
    { element: { ...feature("hb:glass:not-a-feature"), kind: "feat" } },
  ];

  it("owns what the template's slots name, and leaves the rest as grants", () => {
    expect(load(subclass, candidates).children.map((c) => c.element.id)).toEqual(["hb:glass:shard", "hb:glass:aura"]);
    expect(loadPage({ draftId: "d", target: { type: "source", sourceKey: "k" }, root: { element: subclass }, candidates, slots: [], now: 0 }).children).toEqual([]);
  });

  it("leaves a spell grant alone and reports a grant with no element", () => {
    const page = load(subclass, candidates);
    expect(unresolvedGrants(page, (id) => id === "srd:spell:shield")).toEqual(["hb:glass:ghost"]);
    const moved = moveChild(page, page.children[0].uid, 10, 1);
    expect(moved.root.element.levels?.["3"]).toEqual({ grants: ["srd:spell:shield", "hb:glass:ghost"] });
  });
});

describe("levels", () => {
  it("moves a grant between levels, keeping its object form and deleting an emptied entry", () => {
    const page = load(subclass, [{ element: feature("hb:glass:aura") }]);
    const moved = moveChild(page, page.children[0].uid, 14, 1);
    expect(moved.root.element.levels).toEqual({
      "3": { grants: ["hb:glass:shard", "srd:spell:shield", "hb:glass:ghost"] },
      "14": { grants: [{ id: "hb:glass:aura" }] },
    });
    expect(levelOf(moved.root.element, "hb:glass:aura")).toBe(14);
    expect(moved.children[0].element).toEqual(page.children[0].element);
  });

  it("moves an unnamed child's level without granting anything", () => {
    const { page, uid } = addChild(fresh(), "subclass-feature", 3, 2);
    const moved = moveChild(page, uid, 10, 3);
    expect(sectionLevel(moved, moved.children[0])).toBe(10);
    expect(moved.root.element.levels).toBeUndefined();
  });

  it("orders children by level, ties in creation order", () => {
    let page = fresh();
    const uids: string[] = [];
    for (const [level, name] of [[7, "A"], [3, "B"], [7, "C"], [3, "D"]] as const) {
      const r = named(page, level, name);
      page = r.page;
      uids.push(r.uid);
    }
    expect(orderedChildren(page).map((c) => c.uid)).toEqual([uids[1], uids[3], uids[0], uids[2]]);
  });
});

describe("adding, removing and dirt", () => {
  it("removes a child from the draft and its grants, recording it only if it is on disk", () => {
    const page = load(subclass, [{ element: feature("hb:glass:aura"), file: "content/glass.json" }]);
    expect(isDirty(page)).toBe(false);
    const gone = removeChild(page, page.children[0].uid, 1);
    expect(gone.children).toHaveLength(0);
    expect(gone.root.element.levels?.["7"]).toBeUndefined();
    expect(gone.removed).toEqual([{ id: "hb:glass:aura", file: "content/glass.json" }]);
    expect(isDirty(gone)).toBe(true);

    const { page: added, uid } = named(page, 3, "Shine");
    expect(removeChild(added, uid, 3).removed).toEqual([]);
  });

  it("is dirty while new, clean once saved, and plans only what changed", () => {
    const { page } = named(fresh(), 3, "Tidal Strike");
    expect(isDirty(page)).toBe(true);
    const writes = planWrites(page);
    expect(writes.map((w) => w.file)).toEqual(["content/oath-of-the-tide.json", "content/oath-of-the-tide.json"]);
    const saved = markSaved(page, writes, [], 3);
    expect(isDirty(saved)).toBe(false);

    const edited = setField(saved, saved.children[0].uid, "text", "Waves.", new Set(), 4);
    expect(planWrites(edited).map((w) => w.id)).toEqual([saved.children[0].element.id]);
    expect(planWrites(edited)[0].baseline).toEqual(saved.children[0].element);
  });
});

describe("collisions on the page", () => {
  it("blocks an id another section holds, and an id the same source holds, but only warns for another source", () => {
    const page = load(subclass, [
      { element: feature("hb:glass:shard"), file: "content/glass.json" },
      { element: feature("hb:glass:aura"), file: "content/glass.json" },
    ]);
    const [shard, aura] = page.children;
    const clash = replaceElement(page, aura.uid, { ...aura.element, id: "hb:glass:shard" }, 1).page;
    const holders = (id: string) =>
      id === "hb:glass:shard" ? [{ sourceKey: "vault:hb#hb", sourceName: "Homebrew", name: "shard" }] : id === "srd:x" ? [{ sourceKey: "github:srd#srd", sourceName: "SRD" }] : [];
    const found = pageIdCollisions(clash, holders, "Homebrew");
    expect(found.get(shard.uid)).toBeUndefined();
    expect(found.get(aura.uid)?.severity).toBe("error");

    const elsewhere = replaceElement(page, aura.uid, { ...aura.element, id: "srd:x" }, 1).page;
    expect(pageIdCollisions(elsewhere, holders).get(aura.uid)?.severity).toBe("warning");
  });
});

describe("pinned ids", () => {
  it("keeps an unsaved id typed by hand through a rename, its children still following it", () => {
    let { page, uid } = named(fresh(), 3, "Tidal Strike");
    page = replaceElement(page, page.root.uid, { ...page.root.element, id: "hb:subclass:tide" }, 4).page;
    expect(page.root.idPinned).toBe(true);
    page = setField(page, page.root.uid, "name", "Oath of Waves", new Set(), 5);
    expect(page.root.element.id).toBe("hb:subclass:tide");
    expect(page.children[0].element.id).toBe("hb:tide:tidal-strike");

    page = replaceElement(page, uid, { ...page.children[0].element, id: "hb:tide:strike" }, 6).page;
    page = setField(page, uid, "name", "Tidal Blow", new Set(), 7);
    expect(page.children[0].element.id).toBe("hb:tide:strike");
    expect(page.root.element.levels).toEqual({ "3": { grants: ["hb:tide:strike"] } });
  });

  it("refuses an id change in a patch draft", () => {
    const page = { ...load(subclass), target: { type: "patch" as const } };
    expect(replaceElement(page, page.root.uid, { ...subclass, id: "hb:subclass:other" }, 1).error).toMatch(/can't change in a patch/);
    expect(pageIdCollisions(page, () => [{ sourceKey: "x", sourceName: "X" }]).size).toBe(0);
  });
});

describe("duplicating a page", () => {
  const devotion: Element = {
    id: "srd:subclass:oath-of-devotion",
    kind: "subclass",
    name: "Oath of Devotion",
    source: "srd",
    class: "srd:class:paladin",
    text: "Purity.",
    levels: {
      "3": { grants: ["srd:oath-of-devotion:oath-spells", "srd:spell:shield"] },
      "7": { grants: [{ id: "srd:oath-of-devotion:aura-of-devotion" }] },
    },
  };
  const owned = (id: string, name: string): Element => ({ id, kind: "subclass-feature", name, source: "srd", text: name });
  const source = {
    root: { element: devotion, uid: "s0" },
    children: [
      { element: owned("srd:oath-of-devotion:oath-spells", "Oath Spells"), uid: "s1" },
      { element: owned("srd:oath-of-devotion:aura-of-devotion", "Aura of Devotion"), uid: "s2" },
    ],
  };
  const taken = new Set(["hb:subclass:oath-of-devotion-copy", "srd:subclass:oath-of-devotion"]);
  const copy = duplicatePage(source, { draftId: "d9", sourceKey: "vault:hb#hb", sourcebook: "hb", taken, now: 1 });

  it("names the copy and gives every section a new id in the sourcebook's namespace, not in taken", () => {
    expect(copy.root.element).toMatchObject({ id: "hb:subclass:oath-of-devotion-copy-2", name: "Oath of Devotion - Copy", source: "hb", text: "Purity." });
    expect(copy.children.map((c) => [c.element.id, c.element.name, c.element.source])).toEqual([
      ["hb:oath-of-devotion-copy-2:oath-spells", "Oath Spells", "hb"],
      ["hb:oath-of-devotion-copy-2:aura-of-devotion", "Aura of Devotion", "hb"],
    ]);
    for (const s of [copy.root, ...copy.children]) expect(taken.has(s.element.id)).toBe(false);
    expect(copy.target).toEqual({ type: "source", sourceKey: "vault:hb#hb" });
  });

  it("points the root's grants at the copies, in both forms, and leaves an unowned grant alone", () => {
    expect(copy.root.element.levels).toEqual({
      "3": { grants: ["hb:oath-of-devotion-copy-2:oath-spells", "srd:spell:shield"] },
      "7": { grants: [{ id: "hb:oath-of-devotion-copy-2:aura-of-devotion" }] },
    });
    expect(devotion.levels?.["3"].grants?.[0]).toBe("srd:oath-of-devotion:oath-spells");
  });

  it("is new throughout: no baselines or files, all written to one file", () => {
    for (const s of [copy.root, ...copy.children]) {
      expect(s.baseline).toBeUndefined();
      expect(s.file).toBeUndefined();
    }
    expect(isDirty(copy)).toBe(true);
    expect(new Set(planWrites(copy).map((w) => w.file))).toEqual(new Set(["content/oath-of-devotion-copy-2.json"]));
  });

  it("still owns its children, and renaming the unsaved copy moves their ids", () => {
    const renamed = setField(copy, copy.root.uid, "name", "Oath of Glory", new Set(), 2);
    expect(renamed.root.element.id).toBe("hb:subclass:oath-of-glory");
    expect(renamed.children.map((c) => c.element.id)).toEqual(["hb:oath-of-glory:oath-spells", "hb:oath-of-glory:aura-of-devotion"]);
    expect(renamed.root.element.levels?.["7"].grants).toEqual([{ id: "hb:oath-of-glory:aura-of-devotion" }]);
  });
});

describe("saving to a patch", () => {
  const patchDraft = (): DraftPage => ({
    ...load(subclass, [{ element: feature("hb:glass:aura", { text: "Old." }) }]),
    target: { type: "patch" },
  });
  const below = new Map<string, Element>([
    [subclass.id, subclass],
    ["hb:glass:aura", feature("hb:glass:aura", { text: "Old." })],
  ]);
  const before = (id: string) => below.get(id);
  const apply = (ops: ReturnType<typeof replaceOps>, id: string) =>
    applyPatches(before, [{ id: "local:p", patch: { format: "dragonglass-patch", schemaVersion: 1, ops } as never }]).entities.get(id);

  it("writes ops that turn what is below into the edited element, replacing the patch's old say about it", () => {
    let page = patchDraft();
    page = setField(page, page.children[0].uid, "text", "New.", new Set(), 1);
    const existing = [
      { op: "set" as const, id: "hb:glass:aura", path: "name", value: "Stale" },
      { op: "set" as const, id: "srd:other", path: "name", value: "Kept" },
    ];
    const plan = planPatchSave(page, before);
    expect(plan.error).toBeUndefined();
    const ops = replaceOps(existing, plan.ids, plan.ops);
    expect(ops[0]).toEqual(existing[1]);
    expect(ops.slice(1).every((op) => op.id === "hb:glass:aura")).toBe(true);
    expect(apply(ops, "hb:glass:aura")).toEqual(page.children[0].element);
    expect(plan.written.map((w) => w.id)).toEqual(["hb:glass:aura"]);
  });

  it("drops a section edited back to what is below, and leaves unchanged sections' ops alone", () => {
    let page = patchDraft();
    page = { ...page, children: page.children.map((c) => ({ ...c, baseline: { ...c.element, text: "Patched." } })) };
    const existing = [
      { op: "set" as const, id: "hb:glass:aura", path: "text", value: "Patched." },
      { op: "set" as const, id: subclass.id, path: "text", value: "Root." },
    ];
    const plan = planPatchSave(page, before);
    expect(replaceOps(existing, plan.ids, plan.ops)).toEqual([existing[1]]);
  });

  it("adds a feature as a put and the root's grant as set ops, and deletes one with a delete op", () => {
    let page = patchDraft();
    const added = named(page, 11, "Radiant Vow");
    page = added.page;
    expect(page.children.find((c) => c.uid === added.uid)!.element.id).toBe("hb:oath-of-glass:radiant-vow");
    page = removeChild(page, page.children.find((c) => c.element.id === "hb:glass:aura")!.uid, 4);
    expect(page.removed).toEqual([{ id: "hb:glass:aura" }]);
    const plan = planPatchSave(page, before);
    expect(plan.error).toBeUndefined();
    expect(plan.removed).toEqual(["hb:glass:aura"]);
    const kinds = plan.ops.map((op) => `${op.op}:${op.id}`);
    expect(kinds).toContain("put:hb:oath-of-glass:radiant-vow");
    expect(kinds).toContain("delete:hb:glass:aura");
    const ops = replaceOps([], plan.ids, plan.ops);
    expect(apply(ops, "hb:oath-of-glass:radiant-vow")).toMatchObject({ name: "Radiant Vow", kind: "subclass-feature" });
    expect((apply(ops, subclass.id) as Element).levels?.["11"]).toEqual({ grants: ["hb:oath-of-glass:radiant-vow"] });
    expect(isDeleted(apply(ops, "hb:glass:aura"))).toBe(true);
  });

  it("makes any id the vault holds an error for a new section", () => {
    const page = named(patchDraft(), 11, "Shard").page;
    const holders = (id: string) => (id === "hb:oath-of-glass:shard" ? [{ sourceKey: "vault:other#other", sourceName: "Other", name: "Shard" }] : []);
    const found = [...pageIdCollisions(page, holders).values()];
    expect(found.map((c) => c.severity)).toEqual(["error"]);
  });

  it("finds a changed section whose element moved since the draft opened", () => {
    let page = patchDraft();
    page = setField(page, page.children[0].uid, "text", "New.", new Set(), 1);
    expect(staleSections(page, before)).toEqual([]);
    expect(staleSections(page, (id) => (id === "hb:glass:aura" ? feature(id, { text: "Moved." }) : before(id))).map((s) => s.element.id)).toEqual(["hb:glass:aura"]);
  });
});
