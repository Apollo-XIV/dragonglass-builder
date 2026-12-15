/**
 * The Mechanics foldout's core (docs/specs/mechanics-foldout-spec.md): recipes read and write
 * parts losslessly, compaction draws every part exactly once, and a form's Add or Save is one
 * change in the right place.
 */

import { describe, expect, it } from "vitest";
import { childSlots, grantId, grantsByLevel, ownedChildren } from "../../src/core/content/kind-template";
import { compactRows, drawnRefs, locKey, type Compacted, type Row } from "../../src/core/editor/recipes/compact";
import { recipeCtx } from "../../src/core/editor/recipes/ctx";
import { commitForm, duplicateParts, markReviewed, moveParts, removeParts } from "../../src/core/editor/recipes/edit";
import { matchPart, recipe, plain, LEVEL_ARRAYS, PART_ARRAYS, type PartRef, type RecipeCtx } from "../../src/core/editor/recipes";
import { levelBasis } from "../../src/core/editor/recipes/levels";
import { sameValue } from "../../src/core/patch/hash";
import { resolve } from "../../src/core/resolver/resolve";
import type { Element, LevelEntry } from "../../src/core/types";
import { join } from "node:path";
import { ContentIndex } from "../../src/core/content";
import { loadSourceFromDisk } from "../../src/node/load-source";
import { build, CONTENT_ROOT, srdIndex } from "../helpers";

const index = srdIndex();

function pageCtx(root: Element): (element: Element) => RecipeCtx {
  const candidates = grantsByLevel(root).flatMap(([, gs]) => gs.map((g) => index.get(grantId(g))).filter((e): e is Element => !!e).map((element) => ({ element })));
  const children = new Set(ownedChildren(root, candidates, childSlots(index.kindDef(root.kind))).children.map((c) => c.element.id));
  return (element) => recipeCtx(element, index, { isChild: (id) => children.has(id) });
}

const devotion = index.get("srd:subclass:oath-of-devotion")!;
const ctxFor = pageCtx(devotion);
const compact = (id: string): Compacted => {
  const el = index.get(id)!;
  return compactRows(el, ctxFor(el));
};

function sentence(row: Row): string {
  return [plain(row.summary.sentence), row.summary.meta].filter(Boolean).join(" · ");
}

/** Every part of an element, with its place: the element's own, each level's, and each effect's modifiers. */
function allRefs(element: Element): PartRef[] {
  const out: PartRef[] = [];
  const scan = (holder: Record<string, unknown>, level: number | undefined) => {
    for (const array of level === undefined ? PART_ARRAYS : LEVEL_ARRAYS) {
      const list = holder[array];
      if (Array.isArray(list)) list.forEach((part, i) => out.push({ array, index: i, ...(level !== undefined ? { level } : {}), part }));
    }
  };
  scan(element as unknown as Record<string, unknown>, undefined);
  for (const [level, entry] of Object.entries(element.levels ?? {})) scan(entry as unknown as Record<string, unknown>, Number(level));
  return out;
}

describe("compaction on Oath of Devotion", () => {
  it("the root has only a ladder, features and spells sharing level rows", () => {
    const c = compact(devotion.id);
    expect(c.always).toEqual([]);
    expect(c.ladder.map((l) => l.level)).toEqual([3, 5, 7, 9, 15, 20]);
    expect(c.ladder[0]!.tokens.map((t) => [t.kind, t.label])).toEqual([
      ["feature", "Channel Divinity"],
      ["grant", "Protection from Evil and Good"],
      ["grant", "Sanctuary"],
    ]);
    expect(c.chips.map((ch) => ch.label)).toEqual(["4 features", "6 spells"]);
  });

  it("reads Channel Divinity as one resource with two actions under it, the effect and its modifier under the first", () => {
    const c = compact("srd:devotion:channel-divinity");
    expect(c.always).toHaveLength(1);
    const res = c.always[0]!;
    expect(sentence(res)).toBe("Channel Divinity · 1 use · regains all on a short rest");
    expect(res.children.map(sentence)).toEqual(["Sacred Weapon · Action · spends 1", "Turn the Unholy · Action · spends 1 · 30 feet · Wis save"]);
    const effect = res.children[0]!.children[0]!;
    expect(sentence(effect)).toBe("Turns on Sacred Weapon · 1 minute");
    expect(effect.children.map(sentence)).toEqual(["+Cha modifier (min 1) to weapon attack rolls"]);
    expect(c.chips.map((ch) => [ch.recipe, ch.label])).toEqual([
      ["resource", "1"],
      ["action", "2"],
      ["effect", "1"],
    ]);
  });

  it("folds Holy Nimbus's resource into its action, and keeps the advantage's when", () => {
    const c = compact("srd:devotion:holy-nimbus");
    expect(c.always).toHaveLength(1);
    const act = c.always[0]!;
    expect(act.recipe).toBe("action");
    expect(act.folded?.ref.array).toBe("resources");
    expect(sentence(act)).toBe("Holy Nimbus · Action · 1 use, regains on a long rest · 10 radiant");
    const adv = act.children[0]!.children[0]!;
    expect(sentence(adv)).toBe("Advantage on saving throws");
    expect(adv.when).toBe("against spells cast by fiends or undead");
  });

  it("gives Aura of Devotion the single chip 'Immune: charmed'", () => {
    expect(compact("srd:devotion:aura-of-devotion").chips).toEqual([{ recipe: "resistance", icon: "shield", label: "Immune: charmed" }]);
  });

  it("says the ladder counts paladin level", () => {
    const name = (id: string) => index.get(id)?.name;
    expect(levelBasis(devotion, devotion, name).header).toBe("By paladin level");
    const cd = index.get("srd:devotion:channel-divinity")!;
    expect(levelBasis(cd, devotion, name)).toEqual({ basis: "class", header: "By paladin level" });
    const dwarf = index.byKind("species")[0]!;
    expect(levelBasis(dwarf, dwarf).header).toBe("By character level");
  });
});

describe("merging", () => {
  const el: Element = {
    id: "hb:feature:vow",
    kind: "subclass-feature",
    name: "Radiant Vow",
    source: "hb",
    modifiers: [
      { key: "skills.insight.proficiency", target: "skills.insight", op: "proficiency", value: "proficient" },
      { key: "conditionImmunities.include", target: "conditionImmunities", op: "include", value: ["charmed"] },
      { key: "skills.religion.proficiency", target: "skills.religion", op: "proficiency", value: "proficient" },
      { key: "skills.stealth.proficiency", target: "skills.stealth", op: "proficiency", value: "proficient", when: { text: "in dim light" } },
    ],
  };
  const ctx = recipeCtx(el, index);

  it("merges two skill proficiencies, but never one with a when", () => {
    const c = compactRows(el, ctx);
    expect(c.always.map(sentence)).toEqual(["Proficiency in Insight and Religion", "Proficiency in Stealth", "Immune: charmed"]);
    expect(c.always[0]!.refs.map((r) => r.index)).toEqual([0, 2]);
    expect(c.always[1]!.when).toBe("in dim light");
  });

  it("deleting the merged row removes both parts", () => {
    const row = compactRows(el, ctx).always[0]!;
    const next = removeParts(el, row.refs, "class");
    expect(next.modifiers!.map((m) => m.target)).toEqual(["conditionImmunities", "skills.stealth"]);
  });

  it("editing a merged row writes one part per value, in the row's place", () => {
    const row = compactRows(el, ctx).always[0]!;
    const form = { ...(row.form as object), values: ["insight", "religion", "history"] };
    const next = commitForm({ element: el, recipe: recipe("proficiency"), form, ctx, old: row.refs, basis: "class" });
    expect(next.modifiers!.map((m) => m.target)).toEqual(["skills.insight", "skills.religion", "skills.history", "conditionImmunities", "skills.stealth"]);
    // The new one is marked as written by hand; the edited ones had no provenance and keep none.
    expect(next.modifiers![2]!.provenance).toEqual({ source: "hand", review: "reviewed" });
    expect(next.modifiers![0]!.provenance).toBeUndefined();
    expect(next.modifiers![2]!.key).toBe("skills.history.proficiency");
  });
});

describe("adding", () => {
  const bare: Element = { id: "hb:feature:vow", kind: "subclass-feature", name: "Radiant Vow", source: "hb" };
  const ctx = recipeCtx(bare, index);

  it("Language, player chooses 1, saves a choice from the Language kind and reads back the same", () => {
    const r = recipe("language");
    const form = { ...r.blank(ctx), how: "choose", count: 1 };
    const next = commitForm({ element: bare, recipe: r, form, ctx, old: [], basis: "class" });
    expect(next.choices).toEqual([{ id: "hb:feature:vow:language", count: 1, from: { kind: "language" }, provenance: { source: "hand", review: "reviewed" } }]);
    const c = compactRows(next, recipeCtx(next, index));
    expect(c.always.map(sentence)).toEqual(["Choose 1 language · from any language"]);
    expect(c.always[0]!.recipe).toBe("language");
    expect(r.saves!(form, ctx)).toBe("Saved as a choice of 1 from the Language kind");
  });

  it("At level puts the part in levels.<n> and sets levelsBy for its basis; removing the last takes both away", () => {
    const species: Element = { id: "hb:species-trait:glow", kind: "species-trait", name: "Glow", source: "hb" };
    const sctx = recipeCtx(species, index);
    const r = recipe("sense");
    const next = commitForm({ element: species, recipe: r, form: { name: "darkvision", op: "base", value: 60, rest: {} }, ctx: sctx, level: 5, old: [], basis: "character" });
    expect(next.levelsBy).toBe("character");
    expect(next.levels!["5"]!.modifiers).toEqual([{ key: "senses.darkvision.base", target: "senses.darkvision", op: "base", value: 60, provenance: { source: "hand", review: "reviewed" } }]);
    expect(levelBasis(next, next).header).toBe("By character level");
    const token = compactRows(next, recipeCtx(next, index)).ladder[0]!.tokens[0]!;
    const gone = removeParts(next, token.row.refs, "character");
    expect(gone.levels).toBeUndefined();
    expect(gone.levelsBy).toBeUndefined();
  });

  it("a new resource's id follows its name until it is saved, and an action's cost follows it", () => {
    const r = recipe("resource");
    let el = commitForm({ element: bare, recipe: r, form: { resource: { id: "", name: "Vow", max: 1, recharge: [] } }, ctx, old: [], basis: "class" });
    expect(el.resources![0]!.id).toBe("hb:feature:vow:vow");
    el = { ...el, actions: [{ id: "swear", activation: "action", cost: { "hb:feature:vow:vow": 1 } }] };
    const row = compactRows(el, recipeCtx(el, index)).always.find((x) => x.recipe === "resource")!;
    el = commitForm({ element: el, recipe: r, form: { resource: { ...el.resources![0]!, name: "Oath" } }, ctx: recipeCtx(el, index), old: row.refs, basis: "class" });
    expect(el.resources![0]!.id).toBe("hb:feature:vow:oath");
    expect(el.actions![0]!.cost).toEqual({ "hb:feature:vow:oath": 1 });
    // Once saved, it stays.
    const baseline = structuredClone(el);
    const saved = compactRows(el, recipeCtx(el, index)).always.find((x) => x.recipe === "resource")!;
    el = commitForm({ element: el, baseline, recipe: r, form: { resource: { ...el.resources![0]!, name: "Pledge" } }, ctx: recipeCtx(el, index), old: saved.refs, basis: "class" });
    expect(el.resources![0]!.id).toBe("hb:feature:vow:oath");
  });
});

describe("linked upgrades", () => {
  const cd = index.get("srd:devotion:channel-divinity")!;

  it("Channel Divinity at 11 with max 2 writes a copy, reads back as 1 → 2 uses, and gives a level-11 paladin 2 uses", () => {
    const ctx = ctxFor(cd);
    const row = compactRows(cd, ctx).always[0]!;
    const next = commitForm({ element: cd, recipe: recipe("resource"), form: row.form, ctx, upgrades: [{ level: 11, value: 2 }], old: row.refs, basis: "class" });
    expect(next.levels!["11"]!.resources).toEqual([{ ...cd.resources![0]!, max: 2 }]);
    expect(next.levelsBy).toBe("class");

    const c = compactRows(next, ctxFor(next));
    expect(c.always[0]!.upgrades.map((u) => [u.level, u.change])).toEqual([[11, "1 → 2 uses"]]);
    expect(c.ladder.map((l) => [l.level, l.tokens.map((t) => [t.kind, t.label])])).toEqual([[11, [["upgrade", "Channel Divinity · 1 → 2 uses"]]]]);
    expect(c.chips.map((ch) => [ch.recipe, ch.label])).toEqual([
      ["resource", "1"],
      ["action", "2"],
      ["effect", "1"],
    ]);

    const [srd, core] = [loadSourceFromDisk(join(CONTENT_ROOT, "srd")), loadSourceFromDisk(join(CONTENT_ROOT, "core"))];
    const content = ContentIndex.build([{ ...srd, elements: (srd.elements as Element[]).map((e) => (e.id === next.id ? next : e)) }, core]);
    expect(content.diagnostics.filter((d) => d.subject === next.id)).toEqual([]);
    const levels = Array.from({ length: 11 }, (_, i) => ({ class: "srd:class:paladin", hp: "average" as const, choices: (i === 2 ? { "srd:paladin:sacred-oath": ["srd:subclass:oath-of-devotion"] } : {}) as Record<string, string[]> }));
    const r = resolve({ content, build: build({ levels }) });
    expect(r.resources.find((x) => x.key === "srd:paladin:channel-divinity")?.max).toBe(2);
  });

  it("warns about a copy that is no bigger", () => {
    const el = structuredClone(cd);
    el.levels = { "11": { resources: [{ ...cd.resources![0]!, max: 1 }] } };
    const c = compactRows(el, ctxFor(el));
    expect(c.always[0]!.upgrades[0]!.warning).toBe("Won't apply: the larger value already wins.");
  });

  it("a bonus's first upgrade gives it a stack key, shared with the copy", () => {
    const el: Element = { id: "hb:feature:ward", kind: "class-feature", name: "Ward", source: "hb", modifiers: [{ key: "ac.add", target: "ac", op: "add", value: 1 }] };
    const ctx = recipeCtx(el, index);
    const row = compactRows(el, ctx).always[0]!;
    const next = commitForm({ element: el, recipe: recipe("bonus"), form: row.form, ctx, upgrades: [{ level: 10, value: 2 }], old: row.refs, basis: "class" });
    expect(next.modifiers![0]!.stackKey).toBe("hb:feature:ward:ac");
    expect(next.levels!["10"]!.modifiers![0]).toMatchObject({ target: "ac", op: "add", value: 2, stackKey: "hb:feature:ward:ac" });
    expect(compactRows(next, recipeCtx(next, index)).ladder[0]!.tokens[0]!.label).toBe("AC · +1 → +2");
  });
});

describe("row menu", () => {
  const el: Element = {
    id: "hb:feature:x",
    kind: "class-feature",
    name: "X",
    source: "hb",
    modifiers: [
      { key: "ac.add", target: "ac", op: "add", value: 1, provenance: { source: "prose", review: "unreviewed" } },
      { key: "initiative.add", target: "initiative", op: "add", value: 2 },
    ],
  };

  it("marks reviewed, keeping the source", () => {
    const next = markReviewed(el, [{ array: "modifiers", index: 0 }]);
    expect(next.modifiers![0]!.provenance).toEqual({ source: "prose", review: "reviewed" });
  });

  it("shows the dashed marker's tooltip on an unreviewed part", () => {
    expect(compactRows(el, recipeCtx(el, index)).always[0]!.unreviewed).toBe("Read from the feature's text, not yet reviewed");
  });

  it("reorders within the array", () => {
    const next = moveParts(el, [{ array: "modifiers", index: 1 }], [{ array: "modifiers", index: 0 }]);
    expect(next.modifiers!.map((m) => m.target)).toEqual(["initiative", "ac"]);
    expect(moveParts(el, [{ array: "modifiers", index: 0 }], undefined).modifiers!.map((m) => m.target)).toEqual(["initiative", "ac"]);
  });

  it("duplicates after itself with a fresh key", () => {
    const next = duplicateParts(el, [{ array: "modifiers", index: 0, part: el.modifiers![0] }], "class");
    expect(next.modifiers!.map((m) => m.key)).toEqual(["ac.add", "ac.add.2", "initiative.add"]);
  });
});

describe("every element in content/srd", () => {
  const elements = index.all().filter((e) => e.source === "srd");

  it("draws every part in exactly one row or token", () => {
    const problems: string[] = [];
    for (const el of elements) {
      const drawn = drawnRefs(compactRows(el, recipeCtx(el, index))).map(locKey);
      const expected = allRefs(el).map(locKey);
      const counts = new Map<string, number>();
      for (const k of drawn) counts.set(k, (counts.get(k) ?? 0) + 1);
      for (const k of expected) if (counts.get(k) !== 1) problems.push(`${el.id} ${k}: drawn ${counts.get(k) ?? 0} times`);
      for (const k of counts.keys()) if (!expected.includes(k) && !k.includes(":e")) problems.push(`${el.id} ${k}: drawn but not a part`);
    }
    expect(problems).toEqual([]);
  });

  it("round-trips every part through the recipe that claims it", () => {
    const problems: string[] = [];
    const refsWithEffects = (el: Element) => {
      const refs = allRefs(el);
      for (const r of [...refs])
        if (r.array === "effects")
          ((r.part as { modifiers?: unknown[] }).modifiers ?? []).forEach((part, i) => refs.push({ array: "modifiers", index: i, effect: r.index, ...(r.level !== undefined ? { level: r.level } : {}), part }));
      return refs;
    };
    for (const el of elements) {
      const ctx = recipeCtx(el, index);
      for (const ref of refsWithEffects(el)) {
        const { recipe: r, form } = matchPart(ref, ctx);
        const out = r.write(form, ctx);
        if (out.length !== 1 || !sameValue(out[0]!.part, ref.part) || out[0]!.array !== ref.array) problems.push(`${el.id} ${locKey(ref)} via ${r.key}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("claims parts with the specific recipes where there is one", () => {
    const claims = new Map<string, number>();
    for (const el of elements) {
      const ctx = recipeCtx(el, index);
      for (const ref of allRefs(el)) {
        const key = matchPart(ref, ctx).recipe.key;
        claims.set(key, (claims.get(key) ?? 0) + 1);
      }
    }
    // Starting equipment and the odd filter are Custom by design; nothing that has a recipe should fall through.
    expect(claims.get("customModifier") ?? 0).toBeLessThanOrEqual(2);
  });
});

describe("level entries", () => {
  it("never leaves an empty level entry behind", () => {
    const el: Element = { id: "hb:x", kind: "species-trait", name: "X", source: "hb", levelsBy: "character", levels: { "3": { modifiers: [{ key: "ac.add", target: "ac", op: "add", value: 1 }], text: "Keep me" } as LevelEntry } };
    const next = removeParts(el, [{ array: "modifiers", index: 0, level: 3 }], "character");
    expect(next.levels).toEqual({ "3": { text: "Keep me" } });
    expect(next.levelsBy).toBe("character");
  });
});
