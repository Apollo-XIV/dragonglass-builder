/**
 * The phase-1 sources UI (W6): the catalog adapter, shipped-patch toggles through the settings
 * path and a character's override, the allow-list as a wall in the builder's pickers, the
 * content browser on the catalog, and the sources section rendering patches, groups, locked,
 * new and missing sources by their manifest names.
 */

import { describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { join } from "node:path";
import { indexFromDisk } from "../src/node/load-source";
import type { ContentIndex } from "../src/core/content";
import { allowListViolations, allowsId } from "../src/core/content/allow-list";
import type { Catalog } from "../src/core/content/catalog";
import { addLocation } from "../src/obsidian/source-config";
import { ScopeIndexes } from "../src/obsidian/scope-index";
import { makeCatalog, type CatalogHost } from "../src/obsidian/catalog";
import { shippedBySource, toggleCharacterLocalPatch, toggleCharacterPatch, toggleVaultPatch, setFilterMode } from "../src/obsidian/sources-ui";
import { CharacterStore, type StoreHost } from "../src/obsidian/character-store";
import { PluginContext, StoreContext } from "../src/obsidian/ui/context";
import { prepare, type PickerSpec } from "../src/obsidian/ui/builder/picker";
import { FacetPicker, offeredRows } from "../src/obsidian/ui/builder/facet-picker";
import { ITEM_FACETS, itemRows } from "../src/obsidian/ui/builder/item-adapter";
import { SourcesPanel } from "../src/obsidian/ui/builder/sections/sources";
import { editSeed, SourceBrowser } from "../src/obsidian/ui/content-browser";
import { DEFAULT_SETTINGS } from "../src/obsidian/settings";
import type { SourceManager } from "../src/obsidian/sources";
import type { BuildFile, LocationRef, SourcesConfig, SourcesFile } from "../src/core/types";
import { CONTENT_ROOT } from "./helpers";
import { feat, makeManager, manifest, type MemoryAdapter } from "./helpers-vault";

const content = indexFromDisk(join(CONTENT_ROOT, "srd"), join(CONTENT_ROOT, "core"));

const patch = (name: string, value: string) =>
  JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, name, ops: [{ op: "set", id: "p:feat:lucky", path: "name", value }] });

/** A vault with one location, `P`, holding a source with a locked patch, a plain one off by default and a group of two. */
async function vaultWithPatches() {
  const { manager, adapter } = await makeManager();
  adapter.files.set(
    "P/dragonglass.json",
    manifest("p", {
      name: "Patchy Source",
      patches: [
        { file: "patches/errata.5epatch", name: "Errata", locked: true },
        { file: "patches/extra.5epatch", name: "Extra", default: false },
        { file: "patches/a.5epatch", name: "Rest A", group: "rest", default: false },
        { file: "patches/b.5epatch", name: "Rest B", group: "rest", default: false },
      ],
    }),
  );
  adapter.files.set("P/content/f.json", feat("p"));
  adapter.files.set("P/patches/errata.5epatch", patch("Errata", "Errata"));
  adapter.files.set("P/patches/extra.5epatch", JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, name: "Extra", ops: [] }));
  adapter.files.set("P/patches/a.5epatch", patch("Rest A", "From A"));
  adapter.files.set("P/patches/b.5epatch", patch("Rest B", "From B"));
  const location: LocationRef = { type: "vault", location: "P" };
  const read = await manager.discover(location);
  const vault: SourcesConfig = { ...addLocation({ locations: [], sources: [] }, location, read.sources), localPatches: [], sourcebookFilter: {} };
  const scopes = new ScopeIndexes({ sources: manager, config: () => vault, readVaultFile: async (p) => adapter.files.get(p) });
  return { manager, adapter, vault, scopes, key: "vault:P#p" };
}

function catalogFor(
  manager: SourceManager,
  vault: SourcesConfig,
  scopes: ScopeIndexes,
  vaultIndex: () => ContentIndex | undefined,
  characters: [string, { sources?: Partial<SourcesFile>; index?: ContentIndex }][] = [],
): Catalog {
  const host: CatalogHost = {
    config: () => vault,
    sources: manager,
    localPatches: () => scopes.localPatches(),
    characters: () => characters,
    vaultIndex,
  };
  return makeCatalog(host);
}

describe("shipped patch toggles through the settings path", () => {
  it("honour default, locked and group, and a character's override changes its resolved content alone", async () => {
    const { manager, vault, scopes, key } = await vaultWithPatches();
    let index = await scopes.indexFor();
    const catalog = catalogFor(manager, vault, scopes, () => index);

    // Defaults: the locked patch is on and can't be touched; the rest are off.
    const views = shippedBySource(catalog, "vault").get(key)!;
    expect(views.map((p) => [p.name, p.enabled, p.locked, p.group])).toEqual([
      ["Errata", true, true, undefined],
      ["Extra", false, false, undefined],
      ["Rest A", false, false, "rest"],
      ["Rest B", false, false, "rest"],
    ]);
    expect(index.get("p:feat:lucky")?.name).toBe("Errata");

    // The settings turn Rest A on: one write, through setPatchEnabled.
    vault.sources = toggleVaultPatch(vault.sources, key, views, "patches/a.5epatch", true);
    expect(vault.sources[0].patches).toEqual({ "patches/a.5epatch": true });
    index = await scopes.indexFor();
    expect(index.get("p:feat:lucky")?.name).toBe("From A");

    // Then Rest B: the group rule switches A off in the same layer.
    vault.sources = toggleVaultPatch(vault.sources, key, shippedBySource(catalog, "vault").get(key)!, "patches/b.5epatch", true);
    expect(vault.sources[0].patches).toEqual({ "patches/b.5epatch": true });
    index = await scopes.indexFor();
    expect(index.get("p:feat:lucky")?.name).toBe("From B");
    // None is allowed.
    vault.sources = toggleVaultPatch(vault.sources, key, shippedBySource(catalog, "vault").get(key)!, "patches/b.5epatch", false);
    expect(vault.sources[0].patches).toBeUndefined();

    // Turning a locked patch off writes nothing.
    expect(toggleVaultPatch(vault.sources, key, views, "patches/errata.5epatch", false)).toEqual(vault.sources);

    // A character prefers Rest A: written as `${SourceKey}/${file}`, and only its own index changes.
    const character = toggleCharacterPatch({ kind: "sources", schemaVersion: 1 }, vault, key, views, "patches/a.5epatch", true);
    expect(character.patchToggles).toEqual({ "vault:P#p/patches/a.5epatch": true });
    expect((await scopes.indexFor(character)).get("p:feat:lucky")?.name).toBe("From A");
    expect((await scopes.indexFor()).get("p:feat:lucky")?.name).toBe("Errata");

    // Its catalog scope says so; switching it back to the vault's clears the override.
    const charIndex = await scopes.indexFor(character);
    const withChar = catalogFor(manager, vault, scopes, () => index, [["Ilsa", { sources: character, index: charIndex }]]);
    const mine = shippedBySource(withChar, { character: "Ilsa" }).get(key)!;
    expect(mine.find((p) => p.file === "patches/a.5epatch")).toMatchObject({ enabled: true, from: "character" });
    expect(toggleCharacterPatch(character, vault, key, mine, "patches/a.5epatch", false).patchToggles).toBeUndefined();
  });

  it("keeps a character's toggle of a vault local patch only while it differs from the vault", () => {
    const vault: SourcesConfig = { locations: [], sources: [], localPatches: [{ path: "house.5epatch", enabled: true }], sourcebookFilter: {} };
    const off = toggleCharacterLocalPatch({ kind: "sources", schemaVersion: 1 }, vault, "house.5epatch", false);
    expect(off.patchToggles).toEqual({ "house.5epatch": false });
    expect(toggleCharacterLocalPatch(off, vault, "house.5epatch", true).patchToggles).toBeUndefined();
  });
});

describe("the allow-list is a wall", () => {
  const filter = setFilterMode({}, "source:srd", "exclude");
  const build: BuildFile = {
    kind: "build",
    schemaVersion: 1,
    level: 1,
    species: "srd:species:dwarf",
    abilities: { method: "point-buy", base: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } },
    levels: [{ class: "srd:class:paladin", hp: "max" }],
  };

  function makeStore(sourcebookFilter: Record<string, "include" | "exclude">): CharacterStore {
    const host: StoreHost = {
      app: { vault: { adapter: { exists: async () => false }, on: () => ({}), offref: () => undefined } } as never,
      indexFor: async () => content,
      scopeFor: () => ({ locations: [], sources: [], localPatches: [], sourcebookFilter, sourcebookFilterFrom: "vault" }),
      enforceRequirements: () => false,
      writeDebounceMs: () => 0,
    };
    const store = new CharacterStore(host, "Characters/Ilsa");
    store.data = { sheet: { kind: "sheet", schemaVersion: 1, id: "x" } };
    store.index = content;
    store.loading = false;
    // A build written with no file path stays in memory, and recomputes.
    store.update("build", build);
    return store;
  }

  it("doesn't offer an option outside it, but keeps one already chosen", () => {
    const spec: PickerSpec = {
      title: "Species",
      options: [
        { id: "srd:species:dwarf", name: "Dwarf" },
        { id: "srd:background:acolyte", name: "Acolyte" },
        { id: "not-content", name: "Something else" },
      ],
      selected: ["srd:species:dwarf"],
      count: 1,
      onCommit: () => undefined,
    };
    const allows = (id: string) => allowsId(content, filter, id);
    expect(prepare(spec, allows).options.map((o) => o.id)).toEqual(["srd:species:dwarf", "not-content"]);
    expect(prepare(spec, () => true).options).toHaveLength(3);
    expect(allowsId(content, {}, "srd:background:acolyte")).toBe(true);
  });

  it("lets a character keep what it has from outside it, with a diagnostic, and invalidates nothing", () => {
    const open = makeStore({});
    const walled = makeStore(filter);
    expect(walled.allows("srd:background:acolyte")).toBe(false);
    expect(open.allows("srd:background:acolyte")).toBe(true);

    expect(walled.resolved?.species?.id).toBe("srd:species:dwarf");
    expect(walled.resolved?.classes.map((c) => c.id)).toEqual(open.resolved?.classes.map((c) => c.id));
    expect(walled.resolved?.pendingChoices.map((c) => c.id)).toEqual(open.resolved?.pendingChoices.map((c) => c.id));
    expect(walled.data.build).toEqual(build);

    const notes = walled.resolved!.diagnostics.filter((d) => d.code === "outside-allow-list");
    expect(notes.map((d) => d.subject).sort()).toEqual(["srd:class:paladin", "srd:species:dwarf"]);
    expect(open.resolved!.diagnostics.some((d) => d.code === "outside-allow-list")).toBe(false);
    expect(allowListViolations(content, {}, { build })).toEqual([]);
  });

  const pickerHtml = (allowList?: "wall" | "default"): string => {
    const store = makeStore(filter);
    const rows = itemRows(content).filter((r) => ["srd:item:longsword", "srd:item:dagger"].includes(r.id));
    expect(rows).toHaveLength(2);
    return renderToStaticMarkup(
      createElement(
        StoreContext.Provider,
        { value: store },
        createElement(FacetPicker<(typeof rows)[number]>, {
          rows,
          idOf: (r) => r.id,
          nameOf: (r) => r.name,
          facets: ITEM_FACETS,
          added: { "srd:item:dagger": 1 },
          onAdd: () => undefined,
          onStep: () => undefined,
          close: () => undefined,
          ...(allowList ? { allowList } : {}),
        }),
      ),
    );
  };

  it("hides walled rows in a walled list, except one already added, with no way to lift it", () => {
    const html = pickerHtml();
    expect(html).toContain("Dagger");
    expect(html).not.toContain("Longsword");
    expect(html).not.toContain("Allowed books");
  });

  it("is a default the item picker can lift: on to begin with, every row once lifted", () => {
    const html = pickerHtml("default");
    expect(html).toContain("Dagger");
    expect(html).not.toContain("Longsword");
    expect(html).toMatch(/aria-pressed="true"[^>]*>Allowed books/);

    const store = makeStore(filter);
    const rows = ["srd:item:longsword", "srd:item:dagger"];
    const offer = (lifted: boolean) =>
      offeredRows(rows, { allows: (id) => store.allows(id), lifted, held: (id) => id === "srd:item:dagger", idOf: (id) => id });
    expect(offer(false)).toEqual(["srd:item:dagger"]);
    expect(offer(true)).toEqual(rows);
  });

  it("doesn't warn about an item from outside it: an item past a lifted allow-list is deliberate", () => {
    const inventory = { kind: "inventory" as const, schemaVersion: 1, items: [{ uid: "a", id: "srd:item:longsword" }] };
    expect(allowListViolations(content, filter, { build, inventory } as never).filter((d) => d.subject === "srd:item:longsword")).toEqual([]);
  });
});

const app = {
  vault: { adapter: { getResourcePath: (p: string) => `app://local/${p}` }, getAllFolders: () => [], getAbstractFileByPath: () => null },
} as never;

function pluginWith(catalog: Catalog, settings: SourcesConfig): unknown {
  return {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    catalog,
    sources: { statusFor: () => undefined, statusList: () => [], locationStatus: () => undefined, targetFor: () => undefined, invalidate: () => undefined },
    saveSettings: async () => undefined,
    reloadSources: async () => undefined,
    reloadContent: async () => undefined,
    updateOffers: [],
    updateProblems: new Map(),
    onUpdates: () => () => undefined,
  };
}

function render(node: ReactNode, plugin: unknown, store?: CharacterStore): string {
  return renderToStaticMarkup(
    createElement(
      PluginContext.Provider,
      { value: { plugin: plugin as never, app, view: {} as never } },
      createElement(StoreContext.Provider, { value: store }, node),
    ),
  );
}

describe("the builder's sources section", () => {
  it("renders shipped patches, a group, a locked patch, new and missing sources, every source by its manifest name", async () => {
    const { manager, adapter, vault, scopes, key } = await vaultWithPatches();
    // A second location also offering a source with id "p": two sources, one id, two names.
    (adapter as MemoryAdapter).files.set("Q/dragonglass.json", manifest("p", { name: "Other P" }));
    (adapter as MemoryAdapter).files.set("Q/content/f.json", feat("q"));
    const q: LocationRef = { type: "vault", location: "Q" };
    const readQ = await manager.discover(q);
    const both = addLocation(vault, q, readQ.sources);
    vault.locations = both.locations;
    vault.sources = [
      ...both.sources.map((e) => (e.source === "vault:Q#p" ? { ...e, enabled: true } : e)),
      { source: "vault:P#gone", enabled: true, found: { dir: "gone", name: "Gone Source", missing: true } },
      { source: "vault:P#fresh", enabled: false, found: { dir: "fresh", name: "Fresh Source", isNew: true } },
    ];
    vault.localPatches = [{ path: "house.5epatch", enabled: true }];
    adapter.files.set("house.5epatch", JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, name: "House rules", ops: [] }));
    const index = await scopes.indexFor();
    const store = new CharacterStore(
      { app, indexFor: async () => index, scopeFor: () => scopes.scopeFor(), enforceRequirements: () => false, writeDebounceMs: () => 0 } as StoreHost,
      "Characters/Ilsa",
    );
    store.data = { sources: { kind: "sources", schemaVersion: 1 } };
    store.index = index;
    const catalog = catalogFor(manager, vault, scopes, () => index, [["Characters/Ilsa", { sources: store.data.sources, index }]]);

    const html = render(createElement(SourcesPanel, { store }), pluginWith(catalog, vault), store);
    for (const text of ["Patchy Source", "Other P", "Gone Source", "Errata", "always on", "Rest A", "Rest B", "None", "House rules", "missing", "Use the vault&#x27;s allow-list"])
      expect(html).toContain(text);
    expect(html).toContain('type="radio"');
    expect(html).toMatch(/type="checkbox" disabled="" checked=""\/> Errata/);
    expect(html).not.toContain("p-2");
    expect(html).not.toContain("srd-2");
    expect(key).toBe("vault:P#p");
    // The new source is listed in the catalog as new; it is off, so the builder shows it in the diagnostics only.
    expect(catalog.sources("vault").find((s) => s.key === "vault:P#fresh")).toMatchObject({ isNew: true, name: "Fresh Source" });
    expect(html).toContain("<strong>Fresh Source</strong>");
  });
});

describe("the content browser", () => {
  it("reads through the catalog: the manifest name, a patched marker, and the allow-list as a default it can lift", async () => {
    const { manager, adapter, vault, scopes } = await vaultWithPatches();
    vault.localPatches = [{ path: "house.5epatch", enabled: true }];
    adapter.files.set("house.5epatch", patch("House", "Lucky (house)"));
    const index = await scopes.indexFor();
    const catalog = catalogFor(manager, vault, scopes, () => index);
    const target = { key: "vault:P#p", location: { type: "vault" as const, location: "P" }, dir: "", sourceId: "p", name: "Patchy Source" };

    const html = render(createElement(SourceBrowser, { index, source: target, onClose: () => undefined }), pluginWith(catalog, vault));
    expect(html).toContain("Lucky (house)");
    expect(html).toContain("Patchy Source");
    expect(html).toContain("patched");

    const seeded = render(
      createElement(SourceBrowser, { index, source: target, allowList: { "source:other": "include" }, onClose: () => undefined }),
      pluginWith(catalog, vault),
    );
    expect(seeded).toContain("Only the allow-list&#x27;s books");
    expect(seeded).not.toContain("Lucky (house)");
  });

  it("edits the source's own element, never the patched one, and still finds one a patch deleted", async () => {
    const { manager, adapter, vault, scopes } = await vaultWithPatches();
    vault.localPatches = [{ path: "house.5epatch", enabled: true }];
    adapter.files.set("house.5epatch", patch("House", "Lucky (house)"));
    let index = await scopes.indexFor();
    const catalog = catalogFor(manager, vault, scopes, () => index);
    expect(index.get("p:feat:lucky")?.name).toBe("Lucky (house)");
    // The locked errata and the house patch both touched it; the wizard gets neither.
    expect(editSeed(catalog, index, "p:feat:lucky")).toEqual({ element: expect.objectContaining({ name: "Lucky p" }), file: "content/f.json" });

    adapter.files.set("house.5epatch", JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, name: "House", ops: [{ op: "delete", id: "p:feat:lucky" }] }));
    index = await scopes.indexFor();
    expect(index.get("p:feat:lucky")).toBeUndefined();
    expect(editSeed(catalog, index, "p:feat:lucky")).toEqual({ element: expect.objectContaining({ name: "Lucky p" }), file: "content/f.json" });
    const target = { key: "vault:P#p", location: { type: "vault" as const, location: "P" }, dir: "", sourceId: "p", name: "Patchy Source" };
    const html = render(createElement(SourceBrowser, { index, source: target, onClose: () => undefined }), pluginWith(catalog, vault));
    expect(html).toContain("<strong>Lucky p</strong>");
    expect(html).toContain("deleted by a patch");
  });
});
