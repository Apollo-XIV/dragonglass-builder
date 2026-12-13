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
import { clearFilters, firstPage, hasFilters, landing, nextPage, resultsModel, resultsQuery, search } from "../src/obsidian/ui/browser/model";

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
  { id: "hb:species:elf", kind: "species", name: "Elf", source: "hb", tags: ["fey"] },
  { id: "hb:species:dwarf", kind: "species", name: "Dwarf", source: "hb" },
  { id: "hb:subspecies:high-elf", kind: "subspecies", name: "High Elf", source: "hb" },
  { id: "hb:invocation:agonizing", kind: "invocation", name: "Agonizing Blast", source: "hb" },
  { id: "hb:oddity:thing", kind: "oddity", name: "Thing", source: "hb" },
  { id: "hb:devotion:aura-of-devotion", kind: "subclass-feature", name: "Aura of Devotion", source: "hb" },
  { id: "hb:spell:aura-of-life", kind: "spell", name: "Aura of Life", source: "hb" },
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

  it("counts each category's kinds together, with the query's total", () => {
    expect(model.tiles.map((t) => [t.category.key, t.count])).toEqual([
      ["species", 2],
      ["classes", 0],
      ["feats", 0],
      ["options", 1],
      ["backgrounds", 0],
      ["items", 0],
      ["spells", 132],
    ]);
    for (const t of model.tiles) expect(t.count).toBe(catalog.query({ kind: t.kinds, limit: 1 }).total);
  });

  it("lists every browsable kind that has an entity, in order, categorised or not", () => {
    expect(model.kinds.map((k) => [k.kind, k.label, k.count])).toEqual([
      ["species", "Species", 1],
      ["subspecies", "Subspecies", 1],
      ["invocation", "Invocations", 1],
      ["spell", "Spells", 132],
      ["condition", "Conditions", 1],
      ["oddity", "Oddities", 1],
    ]);
    expect(model.empty).toBe(false);
  });

  it("is empty with no index yet", () => {
    expect(landing(catalogOf(undefined))).toMatchObject({ kinds: [], empty: true });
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

  it("draws the landing's tiles, a muted empty one, and the kinds", () => {
    const html = render([{ type: "landing" }]);
    expect(html).toContain("Search everything");
    expect(html).toContain("Options &amp; Features");
    expect(html).toContain("132 entries");
    expect(html).toMatch(/dg-browser-tile is-muted"><span class="dg-browser-tile-label">Classes<\/span><span class="dg-browser-tile-count">Nothing yet/);
    expect(html).toContain("Oddities");
  });

  it("shows No content yet with nothing to browse", () => {
    expect(render([{ type: "landing" }], { ...plugin, catalog: catalogOf(undefined), vaultIndex: undefined })).toContain("No content yet");
  });

  it("draws a search in place of the landing", () => {
    const html = render([{ type: "search", text: "spell" }]);
    expect(html).toContain("Showing the first 100 of");
    expect(html).toContain("Show all in Spells");
    expect(render([{ type: "search", text: "zzz" }])).toContain("No matches for “zzz”");
  });

  it("draws a category's results with its chips, badge and Show more", () => {
    const html = render([{ type: "landing" }, { type: "results", target: { category: "species" }, text: "" }]);
    expect(html).toContain(">All<");
    expect(html).toContain(">Subspecies<");
    expect(html).toContain("Patched");
    expect(html).toContain("All sources");
    expect(render([{ type: "landing" }, { type: "results", target: { kind: "spell" }, text: "" }])).toContain("Show more");
    expect(render([{ type: "landing" }, { type: "results", target: { category: "species" }, text: "qqq" }])).toContain("Clear filters");
    expect(render([{ type: "landing" }, { type: "results", target: { category: "classes" }, text: "" }])).toContain("Nothing here yet");
  });

  it("draws an entity, a deleted one under its banner, and one that is gone", () => {
    const elf = render([{ type: "landing" }, { type: "entity", id: "hb:species:elf" }]);
    expect(elf).toContain("Elf (fixed)");
    expect(elf).toContain("Patched");
    expect(elf).toContain("hb:species:elf");
    expect(elf).toContain("fey");
    expect(elf).toContain("This element has no text.");
    expect(render([{ type: "landing" }, { type: "entity", id: "hb:species:dwarf" }])).toContain("Deleted by a patch");
    expect(render([{ type: "landing" }, { type: "entity", id: "hb:nothing" }])).toContain("This element is no longer available.");
  });
});
