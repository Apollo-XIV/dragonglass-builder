/**
 * The content browser against a catalog built in memory: paging with no gaps, the landing's
 * tiles and kinds, a results page's chips and filters, search, and each page rendered.
 */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Catalog, type CatalogInput } from "../src/core/content/catalog";
import { ContentIndex } from "../src/core/content";
import { bundleToLoadedSource } from "../src/core/content/source-bundle";
import { hashValue, type PatchLayer } from "../src/core/patch";
import { parseSourceManifest } from "../src/core/sources/manifest";
import type { RouteStack } from "../src/core/browser/route";
import type { SourcesConfig } from "../src/core/types";
import { loadSourceFromDisk } from "../src/node/load-source";
import { ContentBrowser } from "../src/obsidian/ui/browser/ContentBrowser";
import { PluginContext } from "../src/obsidian/ui/context";
import { barTarget, rowDetail, clearFilters, firstPage, hasFilters, kindRows, landing, nextPage, resultsModel, resultsQuery, search } from "../src/obsidian/ui/browser/model";
import { readPage } from "../src/core/browser/read-page";
import { compactRows } from "../src/core/editor/recipes/compact";
import { recipeCtx } from "../src/core/editor/recipes/ctx";
import { landingTiles, PlaceholderTile, tilesOf } from "../src/obsidian/ui/browser/Landing";
import { BESTIARY_TILE } from "../src/core/content/browse-categories";
import { DEFAULT_SETTINGS } from "../src/obsidian/settings";

const CORE = loadSourceFromDisk(join(__dirname, "..", "content", "core"));
const KEY = "vault:Homebrew#hb";

/** 130 spells, half their names lower case, so a case-sensitive sort would split them. */
const spells = Array.from({ length: 130 }, (_, i) => {
  const n = String(i).padStart(3, "0");
  return { id: `hb:spell:s${n}`, kind: "spell", name: i % 2 ? `spell ${n}` : `Spell ${n}`, source: "hb", text: `Spell number ${i}.` };
});
const elements = [
  { id: "hb", kind: "sourcebook", name: "Homebrew Book", source: "hb", abbreviation: "HB" },
  { id: "hb:kind:invocation", kind: "kind", name: "Invocation", source: "hb", key: "invocation", label: "Invocation", browsable: true, category: "options", order: 43 },
  { id: "hb:kind:oddity", kind: "kind", name: "Oddity", source: "hb", key: "oddity", label: "Oddity", plural: "Oddities", browsable: true, order: 90 },
  { id: "hb:species:elf", kind: "species", name: "Elf", source: "hb", tags: ["fey"], grants: ["hb:elf:trance"] },
  { id: "hb:elf:trance", kind: "species-trait", name: "Trance", source: "hb" },
  { id: "hb:class:bard", kind: "class", name: "Bard", source: "hb", hitDie: 8, levels: { "1": { grants: ["hb:bard:bardic-inspiration"] } } },
  { id: "hb:bard:bardic-inspiration", kind: "class-feature", name: "Bardic Inspiration", source: "hb", text: "Inspire." },
  { id: "hb:skill:athletics", kind: "skill", name: "Athletics", source: "hb", ability: "str" },
  { id: "hb:species:dwarf", kind: "species", name: "Dwarf", source: "hb" },
  { id: "hb:subspecies:high-elf", kind: "subspecies", name: "High Elf", source: "hb" },
  { id: "hb:invocation:agonizing", kind: "invocation", name: "Agonizing Blast", source: "hb" },
  { id: "hb:oddity:thing", kind: "oddity", name: "Thing", source: "hb" },
  { id: "hb:devotion:aura-of-devotion", kind: "subclass-feature", name: "Aura of Devotion", source: "hb" },
  { id: "hb:spell:aura-of-life", kind: "spell", name: "Aura of Life", source: "hb", text: "Life.", fluff: "A glow.", tags: ["healing"], spellLevel: 4, school: "abjuration", concentration: true },
  { id: "hb:spell:sacred-aura", kind: "spell", name: "Sacred Aura", source: "hb" },
  { id: "hb:condition:dazed", kind: "condition", name: "Dazed", source: "hb" },
  ...spells,
];
const manifest = parseSourceManifest(JSON.stringify({ format: "dragonglass-source", schemaVersion: 2, id: "hb", name: "Homebrew", sourcebooks: ["hb"] })).manifest!;
const source = bundleToLoadedSource({ key: KEY, manifest, files: [{ path: "content/a.json", text: JSON.stringify(elements) }], patches: [] });
const fix: PatchLayer = {
  id: "local:fix.5epatch",
  name: "Fix",
  patch: {
    format: "dragonglass-patch",
    schemaVersion: 1,
    name: "Fix",
    ops: [
      { op: "set", id: "hb:species:elf", path: "name", value: "Elf (fixed)", base: hashValue("Elf") },
      { op: "delete", id: "hb:species:dwarf" },
    ],
  } as PatchLayer["patch"],
};

const vault: SourcesConfig = { locations: [{ type: "vault", location: "Homebrew" }], sources: [{ source: KEY, enabled: true }], localPatches: [], sourcebookFilter: {} };
function catalogOf(index: ContentIndex | undefined): Catalog {
  const input: CatalogInput = {
    vault,
    sourceStatus: new Map([[KEY, { state: "loaded", manifest, elementCount: elements.length }]]),
    index: () => index,
  };
  return new Catalog(input);
}
const index = ContentIndex.build([source, CORE], { patches: [fix] });
const catalog = catalogOf(index);

describe("catalog paging", () => {
  it("sorts by name case-insensitively, then id, before it pages: no duplicates and no gaps", () => {
    const seen: string[] = [];
    let page = catalog.query({ kind: "spell", limit: 50 });
    const total = page.total;
    for (;;) {
      seen.push(...page.items.map((e) => e.id));
      if (!page.next) break;
      page = catalog.query({ kind: "spell", limit: 50, cursor: page.next });
    }
    expect(total).toBe(132);
    expect(seen).toHaveLength(total);
    expect(new Set(seen).size).toBe(total);
    const all = catalog.query({ kind: "spell", limit: 500 }).items;
    expect(seen).toEqual(all.map((e) => e.id));
    // Spell 000, spell 001, Spell 002...: the case never splits them.
    expect(all.slice(2, 5).map((e) => e.name)).toEqual(["Spell 000", "spell 001", "Spell 002"]);
  });
});

describe("the landing", () => {
  const model = landing(catalog);

  it("counts each category's kinds together, with the query's total, and names its kinds", () => {
    expect(model.tiles.map((t) => [t.category.key, t.count, t.detail])).toEqual([
      ["species", 2, "1 + 1 subspecies"],
      ["classes", 1, "1 classes"],
      ["feats", 0, ""],
      ["options", 4, "1 species traits + 1 class features + 1 subclass features + 1 invocations"],
      ["backgrounds", 0, ""],
      ["items", 0, ""],
      ["spells", 132, "132 spells"],
    ]);
    for (const t of model.tiles) expect(t.count).toBe(catalog.query({ kind: t.kinds, limit: 1 }).total);
    expect(model.total).toBe(141);
  });

  it("makes All kinds' number the browsable or categorised kinds with entities, naming the first with no category", () => {
    // Species traits and class features aren't browsable, but have a category; skills have neither.
    expect(kindRows(catalog).map((k) => [k.kind, k.label, k.count])).toEqual([
      ["species", "Species", 1],
      ["species-trait", "Species Traits", 1],
      ["class", "Classes", 1],
      // Both are order 21: the key breaks the tie.
      ["class-feature", "Class Features", 1],
      ["subspecies", "Subspecies", 1],
      ["subclass-feature", "Subclass Features", 1],
      ["invocation", "Invocations", 1],
      ["spell", "Spells", 132],
      ["condition", "Conditions", 1],
      ["oddity", "Oddities", 1],
    ]);
    expect(model.allKinds).toEqual({ count: 10, detail: "Conditions, Oddities" });
    expect(model.empty).toBe(false);
  });

  it("is empty with no index yet", () => {
    expect(landing(catalogOf(undefined))).toMatchObject({ total: 0, empty: true, allKinds: { count: 0, detail: "" } });
  });

  it("tints the bar for the route's category, or neutral for All kinds, search and a kind with none", () => {
    expect(barTarget(catalog, { type: "results", target: { category: "spells" }, text: "" })).toMatchObject({ label: "Spells", tint: "#8794f0", category: { key: "spells" } });
    expect(barTarget(catalog, { type: "results", target: { kind: "subspecies" }, text: "" })).toMatchObject({ label: "Species" });
    expect(barTarget(catalog, { type: "results", target: { kind: "condition" }, text: "" })).toEqual({ label: "All kinds", tint: "#a8a8a8", icon: "layout-grid" });
    expect(barTarget(catalog, { type: "kinds" }).label).toBe("All kinds");
    expect(barTarget(catalog, { type: "search", text: "x" })).toMatchObject({ label: "Search", tint: "#a8a8a8" });
  });

  it("lays out ten tiles, Bestiary after Spells and Create New after All kinds", () => {
    expect(landingTiles(model).map((t) => ("tile" in t ? t.tile.label : t.placeholder.label))).toEqual([
      "Species",
      "Classes",
      "Feats",
      "Options & Features",
      "Backgrounds",
      "Items",
      "Spells",
      "Bestiary",
      "All kinds",
      "Create New",
    ]);
  });

  it("keeps the placeholders out of the bar, the phone's category list and search", () => {
    // Both the bar's chips and the phone's list are drawn from `tilesOf`.
    expect(tilesOf(model).map((t) => t.label)).toEqual(["Species", "Classes", "Feats", "Options & Features", "Backgrounds", "Items", "Spells", "All kinds"]);
    expect(search(catalog, "bestiary").total).toBe(0);
    expect(search(catalog, "create new").total).toBe(0);
  });

  it("makes a placeholder inert: no handler, no tab stop, disabled to assistive tech", () => {
    const el = PlaceholderTile({ tile: BESTIARY_TILE }) as React.ReactElement<Record<string, unknown>>;
    expect(el.type).toBe("div");
    expect(el.props["aria-disabled"]).toBe("true");
    for (const prop of Object.keys(el.props)) expect(prop).not.toMatch(/^on|^tabIndex$|^href$|^role$/);
  });
});

describe("the reader", () => {
  it("reads an entity as a page: the element as the vault has it, its source, and no children for a kind with no slots", () => {
    const page = readPage(catalog, "hb:spell:aura-of-life")!;
    expect(page).toMatchObject({ id: "hb:spell:aura-of-life", sourceName: "Homebrew", patched: false, deleted: false, children: [] });
    expect(page.root.element).toMatchObject({ name: "Aura of Life", text: "Life.", fluff: "A glow." });
  });

  it("marks a patched element and reads a deleted one from its source", () => {
    expect(readPage(catalog, "hb:species:elf")).toMatchObject({ patched: true, deleted: false, root: { element: { name: "Elf (fixed)" } } });
    expect(readPage(catalog, "hb:species:dwarf")).toMatchObject({ patched: false, deleted: true, root: { element: { name: "Dwarf" } } });
  });

  it("is undefined when an id is no longer there", () => {
    expect(readPage(catalog, "hb:nothing")).toBeUndefined();
  });

  it("owns what the root grants in its own source, of a slot's kind, in level order; other grants stay grants", () => {
    const own = [
      { id: "hb:subclass:devotion", kind: "subclass", name: "Devotion", source: "hb", class: "hb:class:bard", levels: { "7": { grants: ["hb:devotion:aura"] }, "3": { grants: ["hb:devotion:oath", "hb:spell:sacred-aura", "x:devotion:theirs"] } } },
      { id: "hb:devotion:oath", kind: "subclass-feature", name: "Oath", source: "hb", resources: [{ id: "uses", name: "Uses", max: "1", recharge: [{ on: "long-rest", amount: "all" }] }] },
      { id: "hb:devotion:aura", kind: "subclass-feature", name: "Aura", source: "hb" },
      { id: "x:devotion:theirs", kind: "subclass-feature", name: "Theirs", source: "x" },
      { id: "hb:spell:sacred-aura", kind: "spell", name: "Sacred Aura", source: "hb" },
    ];
    const ownSource = bundleToLoadedSource({ key: KEY, manifest, files: [{ path: "content/a.json", text: JSON.stringify(own) }], patches: [] });
    const page = readPage(catalogOf(ContentIndex.build([ownSource, CORE])), "hb:subclass:devotion")!;
    expect(page.children.map((c) => c.element.id)).toEqual(["hb:devotion:oath", "hb:devotion:aura"]);
    const index = ContentIndex.build([ownSource, CORE]);
    const children = new Set(page.children.map((c) => c.element.id));
    const chips = (el: (typeof page)["root"]["element"]) => compactRows(el, recipeCtx(el, index, { isChild: (id) => children.has(id) })).chips.map((c) => c.label);
    expect(chips(page.root.element)).toEqual(["2 features", "1 spell", "1 grant"]);
    expect(chips(page.children[0].element)).toEqual(["Uses · 1 use"]);
  });

  it("owns a class's, a species' and a background's own features, as a subclass owns its", () => {
    const srd = catalogOf(ContentIndex.build([loadSourceFromDisk(join(__dirname, "..", "content", "srd")), CORE]));
    const kinds = (id: string) => [...new Set(readPage(srd, id)!.children.map((c) => c.element.kind))];
    expect(kinds("srd:class:paladin")).toEqual(["class-feature"]);
    expect(readPage(srd, "srd:class:paladin")!.children.map((c) => c.element.id)).toContain("srd:paladin:divine-smite");
    expect(kinds("srd:species:dwarf")).toEqual(["species-trait"]);
    expect(kinds("srd:background:acolyte")).toEqual(["background-feature"]);
  });
});

describe("a results page", () => {
  it("offers a category's kinds as chips, and narrows by chip, source, sourcebook and text", () => {
    const route = { type: "results" as const, target: { category: "species" as const }, text: "" };
    const model = resultsModel(catalog, route);
    expect(model.title).toBe("Species");
    expect(model.chips.map((c) => c.label)).toEqual(["Species", "Subspecies"]);
    expect(model.sources).toEqual([{ key: KEY, name: "Homebrew" }]);
    expect(firstPage(catalog, resultsQuery(model, route)).items.map((e) => [e.name, e.patched])).toEqual([
      ["Elf (fixed)", true],
      ["High Elf", false],
    ]);
    expect(firstPage(catalog, resultsQuery(model, { ...route, kind: "subspecies" })).total).toBe(1);
    expect(firstPage(catalog, resultsQuery(model, { ...route, source: "vault:Other#x" })).total).toBe(0);
    expect(firstPage(catalog, resultsQuery(model, { ...route, text: "high" })).total).toBe(1);
    expect(firstPage(catalog, resultsQuery(model, { ...route, sourcebook: "nope" })).total).toBe(0);
    const narrowed = { ...route, kind: "species", text: "x" };
    expect(hasFilters(narrowed)).toBe(true);
    expect(hasFilters(clearFilters(narrowed))).toBe(false);
  });

  it("chips Options & Features by the kinds that have entities, and names a feature's owner on its row", () => {
    const route = { type: "results" as const, target: { category: "options" as const }, text: "" };
    const model = resultsModel(catalog, route);
    expect(model.chips.map((c) => c.label)).toEqual(["Species Traits", "Class Features", "Subclass Features", "Invocations"]);
    const rows = firstPage(catalog, resultsQuery(model, route)).items;
    expect(rows.map((e) => [e.name, rowDetail(e, true)])).toEqual([
      ["Agonizing Blast", "Invocation · HB"],
      // Nothing grants it: no owner.
      ["Aura of Devotion", "Subclass Feature · HB"],
      ["Bardic Inspiration", "Class Feature · Bard · Lv 1 · HB"],
      ["Trance", "Species Trait · Elf (fixed) · HB"],
    ]);
  });

  it("has no chips for a single kind, and shows more a page at a time", () => {
    const route = { type: "results" as const, target: { kind: "spell" }, text: "" };
    const model = resultsModel(catalog, route);
    expect(model.chips).toEqual([]);
    const query = resultsQuery(model, route);
    const first = firstPage(catalog, query);
    expect(first.items).toHaveLength(50);
    const second = nextPage(catalog, query, first.next!);
    expect(second.items[0]!.id).toBe(catalog.query({ ...query, limit: 51 }).items[50]!.id);
    // Coming back after two pages loads both again.
    expect(firstPage(catalog, query, 100).items).toHaveLength(100);
  });
});

describe("search", () => {
  it("finds features that have no tile, grouped by kind in order, prefix matches first", () => {
    const result = search(catalog, "aura");
    expect(result.groups.map((g) => [g.kind, g.rows.map((r) => r.name)])).toEqual([
      ["subclass-feature", ["Aura of Devotion"]],
      ["spell", ["Aura of Life", "Sacred Aura"]],
    ]);
    expect(result.truncated).toBe(false);
  });

  it("stops at 100 and says so, five rows to a group", () => {
    const result = search(catalog, "spell");
    expect(result.total).toBeGreaterThan(100);
    expect(result.truncated).toBe(true);
    const spellGroup = result.groups.find((g) => g.kind === "spell")!;
    expect(spellGroup.rows).toHaveLength(5);
    expect(spellGroup.more).toBe(true);
  });
});

describe("rendered", () => {
  const plugin = {
    catalog,
    vaultIndex: index,
    settings: DEFAULT_SETTINGS,
    onContentReloaded: () => () => {},
    onUpdates: () => () => {},
    sources: { onProgress: () => () => {} },
  };
  const render = (stack: RouteStack, p: object = plugin) =>
    renderToStaticMarkup(
      createElement(
        PluginContext.Provider,
        { value: { plugin: p, app: {}, view: {} } as never },
        createElement(ContentBrowser, { stack, navigate: () => {}, autoFocus: false, openContentManagement: () => {} }),
      ),
    );

  it("opens the header on the landing: the count, the search, ten tiles, a muted empty one", () => {
    const html = render([{ type: "landing" }]);
    expect(html).toContain("141 entries across your sources");
    expect(html).toContain("Search everything");
    expect(html.match(/class="dg-browser-tile /g)).toHaveLength(10);
    expect(html).toContain("Options &amp; Features");
    expect(html).toContain("1 + 1 subspecies");
    expect(html).toMatch(/dg-browser-tile dg-browser-tinted is-muted"[^>]*>.*?Feats.*?Nothing yet/);
    expect(html).toContain("All kinds");
    expect(html).toMatch(/<div class="dg-browser-tile dg-browser-tinted is-placeholder"[^>]*aria-disabled="true"[^>]*>.*?Soon.*?Bestiary.*?Monsters/);
    expect(html).toMatch(/is-placeholder"[^>]*>.*?Create New.*?Start from scratch/);
    expect(html).not.toMatch(/<button[^>]*is-placeholder/);
    // Rolled up, there is no bar to draw.
    expect(html).not.toContain("dg-browser-bar-chip");
  });

  it("shows No content yet with nothing to browse, and keeps the search", () => {
    const html = render([{ type: "landing" }], { ...plugin, catalog: catalogOf(undefined), vaultIndex: undefined });
    expect(html).toContain("No content yet");
    expect(html).toContain("Search everything");
    expect(html).not.toContain("dg-browser-tile ");
  });

  it("rolls up into a bar on a list, with every category a chip and the current one marked", () => {
    const html = render([{ type: "landing" }, { type: "results", target: { category: "species" }, text: "" }]);
    expect(html.match(/dg-browser-bar-chip /g)).toHaveLength(8);
    expect(html).not.toMatch(/dg-browser-bar-chip [^>]*>(?:(?!<\/button>).)*(Bestiary|Create New)/);
    expect(html).toMatch(/dg-browser-bar-chip dg-browser-tinted is-current"[^>]*>.*?Species/);
    expect(html).toContain(">All<");
    expect(html).toContain(">Subspecies<");
    expect(html).toContain("Patched");
    expect(html).toContain("All sources");
    expect(html).toContain("Select an entry to read it here.");
  });

  it("shows the selection in the docked reader, and marks its row", () => {
    const html = render([{ type: "landing" }, { type: "results", target: { category: "species" }, text: "", selected: "hb:species:elf" }]);
    expect(html).toMatch(/is-selected"[^>]*data-id="hb:species:elf"/);
    expect(html).toMatch(/<h2 class="dg-editor-title">Elf \(fixed\)<\/h2>/);
    expect(html).toMatch(/dg-editor-meta"><span>Homebrew<\/span><span class="dg-browser-badge">Patched/);
    // Read mode: no inputs, and the header carries Open in new tab and Edit.
    expect(html).not.toContain("<input class=\"dg-editor-title");
    expect(html).toContain("Open in new tab");
    expect(html).toMatch(/dg-pane-actions">.*Edit<\/span>/);
  });

  it("pages, filters and explains an empty list", () => {
    expect(render([{ type: "landing" }, { type: "results", target: { kind: "spell" }, text: "" }])).toContain("Show more");
    expect(render([{ type: "landing" }, { type: "results", target: { category: "species" }, text: "qqq" }])).toContain("Clear filters");
    expect(render([{ type: "landing" }, { type: "results", target: { category: "backgrounds" }, text: "" }])).toContain("Nothing here yet");
  });

  it("lists every kind under All kinds", () => {
    const html = render([{ type: "landing" }, { type: "kinds" }]);
    expect(html).toContain("10 kinds");
    expect(html).toContain("Species Traits");
    expect(html).not.toContain("Skills");
    expect(html).toContain("Oddities");
  });

  it("draws a search below the bar", () => {
    const html = render([{ type: "landing" }, { type: "search", text: "spell" }]);
    expect(html).toContain("Showing the first 100 of");
    expect(html).toContain("Show all in Spells");
    expect(render([{ type: "landing" }, { type: "search", text: "zzz" }])).toContain("No matches for “zzz”");
  });

  it("finds Bardic Inspiration with its owner, and reads it when selected", () => {
    const html = render([{ type: "landing" }, { type: "search", text: "bardic", selected: "hb:bard:bardic-inspiration" }]);
    expect(html).toContain("Bard · Lv 1 · HB");
    expect(html).toMatch(/is-selected"[^>]*data-id="hb:bard:bardic-inspiration"/);
    expect(html).toContain('class="dg-editor-title">Bardic Inspiration');
  });

  it("reads a deleted element under its banner, and one that is gone", () => {
    expect(render([{ type: "landing" }, { type: "search", text: "dwarf", selected: "hb:species:dwarf" }])).toContain("Deleted by a patch");
    expect(render([{ type: "landing" }, { type: "search", text: "x", selected: "hb:nothing" }])).toContain("This element is no longer available.");
  });
});
