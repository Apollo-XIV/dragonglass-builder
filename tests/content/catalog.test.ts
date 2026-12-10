/** The catalog (spec §7.1): configuration views, entity views and paged queries, per scope. */

import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Catalog, type CatalogInput, type CatalogScope, type SourceLoadStatus } from "../../src/core/content/catalog";
import { ContentIndex, type LoadedSource } from "../../src/core/content";
import { bundleToLoadedSource, shippedPatchLayers } from "../../src/core/content/source-bundle";
import { effectiveSources } from "../../src/core/sources/scope";
import { hashValue, type PatchLayer } from "../../src/core/patch";
import { parseSourceManifest } from "../../src/core/sources/manifest";
import type { SourcesConfig, SourcesFile } from "../../src/core/types";
import { loadSourceFromDisk } from "../../src/node/load-source";

const CORE = loadSourceFromDisk(join(__dirname, "..", "..", "content", "core"));
const A = "github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd";
const B = "github:apollo-xiv/dragonglass-source-5e-all#srd";
const C = "github:apollo-xiv/dragonglass-source-5e-all#srd24";
const PALADIN = "srd:class:paladin";

const book = (id: string, ruleset: string) => ({
  id, kind: "sourcebook", name: `${id.toUpperCase()} Book`, source: id, abbreviation: id.toUpperCase(), ruleset,
  category: "core", description: "A book.", license: "CC-BY-4.0",
});
const paladin = (hitDie: number) => ({ id: PALADIN, kind: "class", name: "Paladin", source: "srd", hitDie });
const feat = (id: string, name: string, source = "srd") => ({ id, kind: "feat", name, source });

function load(key: string, name: string, elements: unknown[], extra: Record<string, unknown> = {}, patches: Record<string, unknown> = {}): LoadedSource {
  const manifest = parseSourceManifest(
    JSON.stringify({ format: "dragonglass-source", schemaVersion: 2, id: key.split("#")[1], name, ...extra }),
  ).manifest!;
  return bundleToLoadedSource({
    key,
    manifest,
    files: [{ path: "content/a.json", text: JSON.stringify(elements) }],
    patches: Object.entries(patches).map(([path, value]) => ({ path, text: JSON.stringify(value) })),
  });
}
const patchOf = (name: string, ops: unknown[]) => ({ format: "dragonglass-patch", schemaVersion: 1, name, ops });

const srd51 = load(
  A,
  "SRD 5.1",
  [book("srd", "2014"), paladin(10), feat("srd:feat:alert", "Alert"), feat("srd:feat:grappler", "Grappler")],
  { sourcebooks: ["srd"], patches: [{ file: "patches/errata.5epatch", name: "Errata" }, { file: "patches/optional.5epatch", name: "Optional", default: false }] },
  {
    "patches/errata.5epatch": patchOf("Errata", [{ op: "set", id: PALADIN, path: "hitDie", value: 12, base: hashValue(10) }]),
    "patches/optional.5epatch": patchOf("Optional", [{ op: "delete", id: "srd:feat:grappler" }]),
  },
);
const all = load(B, "5etools, every 2014 book", [book("srd", "2014"), paladin(8), feat("srd:feat:alert", "Alert (all)"), feat("srd:feat:tough", "Tough")], { sourcebooks: ["srd"] });
const srd24 = load(C, "5etools, every 2024 book", [book("xphb", "2024"), feat("xphb:feat:lucky", "Lucky", "xphb")], { sourcebooks: ["xphb"] });

const vault: SourcesConfig = {
  locations: [
    { type: "github", location: "apollo-xiv/dragonglass-source-5e-srd-5.1", pin: "v1.0.0" },
    { type: "github", location: "apollo-xiv/dragonglass-source-5e-all", pin: "v2.0.0" },
  ],
  sources: [
    { source: A, enabled: true, found: { dir: "" } },
    { source: B, enabled: true, found: { dir: "srd" } },
    { source: C, enabled: false, found: { dir: "srd24", name: "5etools, every 2024 book", isNew: true } },
  ],
  localPatches: [
    { path: "Patches/fix.5epatch", enabled: true },
    { path: "Patches/off.5epatch", enabled: false },
  ],
  sourcebookFilter: { "ruleset:2014": "include" },
};
const character: Partial<SourcesFile> = {
  disabled: [B],
  sources: [{ source: C, enabled: true }],
  patchToggles: { [`${A}/patches/optional.5epatch`]: true },
  localPatches: [{ path: "Chars/Ada/mine.5epatch", enabled: true }],
  sourcebookFilter: {},
};
const localFix = patchOf("Local fix", [
  { op: "set", id: "srd:feat:alert", path: "name", value: "Alert!", base: hashValue("Alert") },
  { op: "set", id: "srd:feat:nope", path: "name", value: "Nope", base: hashValue("Nope") },
]);
const mine = patchOf("Mine", [{ op: "put", id: "hb:feat:sturdy", value: feat("hb:feat:sturdy", "Sturdy") }]);

const loaded = new Map([A, B, C].map((k, i) => [k, [srd51, all, srd24][i]]));
function indexFor(scope: CatalogScope): ContentIndex {
  const config = effectiveSources(vault, scope === "vault" ? undefined : character);
  const sources = config.sources.map((s) => loaded.get(s.key)!);
  const layersOf = new Map(config.sources.map((s) => [s.key, s.patchLayers]));
  const locals: Record<string, PatchLayer> = {
    "Patches/fix.5epatch": { id: "local:Patches/fix.5epatch", name: "Local fix", patch: localFix as PatchLayer["patch"] },
    "Chars/Ada/mine.5epatch": { id: "local:Chars/Ada/mine.5epatch", name: "Mine", patch: mine as PatchLayer["patch"] },
  };
  return ContentIndex.build([...sources, CORE], {
    patches: [...shippedPatchLayers(sources, (s) => layersOf.get(s.key)), ...config.localPatches.map((p) => locals[p.path])],
  });
}

const status = (src: LoadedSource): SourceLoadStatus => ({ state: "loaded", elementCount: src.elements.length, manifest: src.manifest, version: "v1" });
const indexes = { vault: indexFor("vault"), ada: indexFor({ character: "Ada" }) };
const input: CatalogInput = {
  vault,
  characters: { Ada: character },
  sourceStatus: new Map([
    [A, status(srd51)],
    [B, status(all)],
    [C, status(srd24)],
  ]),
  locationStatus: new Map([["github:apollo-xiv/dragonglass-source-5e-all", { updateAvailable: "v2.1.0" }]]),
  localPatches: new Map([
    ["Patches/fix.5epatch", { name: "Local fix", authors: [{ name: "Alix" }], opCount: 2 }],
    ["Chars/Ada/mine.5epatch", { name: "Mine", opCount: 1 }],
  ]),
  index: (scope) => (scope === "vault" ? indexes.vault : scope.character === "Ada" ? indexes.ada : undefined),
};
const catalog = new Catalog(input);
const ADA = { character: "Ada" };

describe("Catalog: configuration", () => {
  it("lists locations with their sources and update state", () => {
    expect(catalog.locations().map((l) => [l.name, l.sources, l.updateAvailable])).toEqual([
      ["apollo-xiv/dragonglass-source-5e-srd-5.1@v1.0.0", [A], undefined],
      ["apollo-xiv/dragonglass-source-5e-all@v2.0.0", [B, C], "v2.1.0"],
    ]);
  });

  it("lists sources by manifest name, with ruleset badges and shadow counts", () => {
    const views = catalog.sources();
    expect(views.map((s) => [s.key, s.name, s.enabled, s.isNew])).toEqual([
      [A, "SRD 5.1", true, false],
      [B, "5etools, every 2014 book", true, false],
      [C, "5etools, every 2024 book", false, true],
    ]);
    expect(views.every((s) => s.id === "srd" || s.id === "srd24")).toBe(true);
    expect(views[0]).toMatchObject({ rulesetBadge: "2014", shadows: 3, shadowedBy: 0, sourcebooks: ["srd"] });
    expect(views[1]).toMatchObject({ shadows: 0, shadowedBy: 3 });
    // Not loaded in the vault scope, so its books' rulesets aren't known there.
    expect(views[2].rulesetBadge).toBeUndefined();
  });

  it("lays a character's configuration over the vault's", () => {
    const views = catalog.sources(ADA);
    expect(views.map((s) => [s.key, s.enabled, s.from])).toEqual([
      [C, true, "character"],
      [A, true, "vault"],
      [B, false, "vault"],
    ]);
    expect(views[0].rulesetBadge).toBe("2024");
    expect(catalog.filter()).toEqual({ filter: { "ruleset:2014": "include" }, from: "vault" });
    expect(catalog.filter(ADA)).toEqual({ filter: {}, from: "character" });
  });

  it("lists shipped and local patches with their state and report counts", () => {
    const views = catalog.patches();
    expect(views.map((p) => [p.kind, p.name, p.enabled, p.applied])).toEqual([
      ["shipped", "Errata", true, true],
      ["shipped", "Optional", false, false],
      ["local", "Local fix", true, true],
      ["local", "off", false, false],
    ]);
    expect(views[0]).toMatchObject({ source: A, file: "patches/errata.5epatch", default: true, stale: 0 });
    expect(views[2]).toMatchObject({ orphan: 1, stale: 0, authors: [{ name: "Alix" }] });
    expect(views[2].diagnostics.map((d) => d.code)).toEqual(["orphan-op"]);

    const ada = catalog.patches(ADA);
    expect(ada.find((p) => p.name === "Optional")).toMatchObject({ enabled: true, applied: true, from: "character" });
    expect(ada.find((p) => p.name === "Mine")).toMatchObject({ enabled: true, applied: true, from: "character" });
  });
});

describe("Catalog: content", () => {
  it("shows an entity patched and unpatched, with every supplier, winner first", () => {
    const view = catalog.entity(PALADIN)!;
    expect(view.element?.hitDie).toBe(12);
    expect(view.unpatched?.hitDie).toBe(10);
    expect(view.patched).toBe(true);
    expect(view.suppliers).toEqual([
      { key: A, name: "SRD 5.1" },
      { key: B, name: "5etools, every 2014 book" },
    ]);
    expect(view.patchedPaths).toEqual(["hitDie"]);
    expect(catalog.entity("srd:feat:nothing")).toBeUndefined();
  });

  it("shows a deleted entity and one only a patch supplies, per scope", () => {
    expect(catalog.entity("srd:feat:grappler")?.deleted).toBe(false);
    expect(catalog.entity("srd:feat:grappler", ADA)).toMatchObject({ deleted: true, unpatched: { name: "Grappler" } });
    expect(catalog.entity("srd:feat:grappler", ADA)?.element).toBeUndefined();
    expect(catalog.entity("hb:feat:sturdy")).toBeUndefined();
    expect(catalog.entity("hb:feat:sturdy", ADA)).toMatchObject({ patched: true, suppliers: [], origin: { layer: "local:Chars/Ada/mine.5epatch" } });
  });

  it("blames the op that set a path", () => {
    expect(catalog.blame(PALADIN, "hitDie")).toEqual([
      { id: PALADIN, path: "hitDie", ops: [{ layer: `${A}/patches/errata.5epatch`, index: 0, layerName: "Errata", stale: false }], overrode: [] },
    ]);
  });

  it("describes a sourcebook", () => {
    expect(catalog.sourcebook("srd")).toEqual({
      id: "srd",
      name: "SRD Book",
      abbreviation: "SRD",
      category: "core",
      ruleset: "2014",
      description: "A book.",
      license: "CC-BY-4.0",
      source: { key: A, name: "SRD 5.1" },
    });
  });

  it("pages a query by kind, text and sourcebook filter", () => {
    const first = catalog.query({ kind: "feat", limit: 2 });
    expect(first.total).toBe(3);
    expect(first.items.map((e) => e.name)).toEqual(["Alert!", "Grappler"]);
    expect(first.items[0]).toMatchObject({ patched: true, sourceKey: A, sourceName: "SRD 5.1", kindLabel: "Feat", abbreviation: "SRD", ruleset: "2014" });
    const second = catalog.query({ kind: "feat", limit: 2, cursor: first.next });
    expect(second.items.map((e) => e.name)).toEqual(["Tough"]);
    expect(second.next).toBeUndefined();

    expect(catalog.query({ text: "LUCK" }, ADA).items.map((e) => e.id)).toEqual(["xphb:feat:lucky"]);
    expect(catalog.query({ kind: "feat", filter: { "ruleset:2024": "include" } }, ADA).items.map((e) => e.id)).toEqual(["xphb:feat:lucky"]);
    expect(catalog.query({ kind: "feat" }, { character: "Nobody" })).toEqual({ items: [], total: 0 });
  });

  it("finds what a patch deleted, for its own source's browser, only when asked", () => {
    expect(catalog.query({ source: A, kind: "feat" }, ADA).items.map((e) => e.id)).toEqual(["srd:feat:alert"]);
    const withDeleted = catalog.query({ source: A, kind: "feat", deleted: true }, ADA).items;
    expect(withDeleted.map((e) => [e.id, e.name, e.deleted])).toEqual([
      ["srd:feat:alert", "Alert!", undefined],
      ["srd:feat:grappler", "Grappler", true],
    ]);
    expect(withDeleted[1]).toMatchObject({ sourceKey: A, sourceName: "SRD 5.1" });
    expect(indexes.ada.sourceOrigin("srd:feat:grappler")).toMatchObject({ key: A, file: "content/a.json" });
    // Another source's browser, and an id only a patch supplies, are unaffected.
    expect(catalog.query({ source: B, deleted: true }, ADA).items).toEqual([]);
    expect(indexes.ada.sourceOrigin("hb:feat:sturdy")).toBeUndefined();
  });
});
