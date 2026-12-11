/**
 * The content manager's main screen: how its three cards share the height, what each section
 * lists (read through the catalog), a character's overrides and resetting them, whether a
 * profile still matches the settings it was imported into, and the screen rendered at both
 * scopes.
 */

import { describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Catalog } from "../src/core/content/catalog";
import { hashValue } from "../src/core/patch";
import { buildProfile, sameConfiguration } from "../src/core/profile";
import type { LocationRef, SourcesConfig, SourcesFile } from "../src/core/types";
import { makeCatalog } from "../src/obsidian/catalog";
import { ScopeIndexes } from "../src/obsidian/scope-index";
import { addLocation } from "../src/obsidian/source-config";
import { DEFAULT_SETTINGS } from "../src/obsidian/settings";
import { PluginContext } from "../src/obsidian/ui/context";
import { ContentManagement } from "../src/obsidian/ui/content-management/ContentManagement";
import { shareHeights } from "../src/obsidian/ui/content-management/layout";
import { badgeCounts, overrides, overview, resetMessage, resetSection, sinceLabel } from "../src/obsidian/ui/content-management/model";
import { mergeLocalPatches } from "../src/core/sources";
import { setLocalPatchReadOnly } from "../src/obsidian/sources-ui";
import { makeManager, manifest } from "./helpers-vault";

describe("sharing the height", () => {
  const need = (natural: number, min = Math.min(natural, 60)) => ({ natural, min });

  it("gives every card its natural height when all three fit, leaving the rest empty", () => {
    expect(shareHeights(900, [need(100), need(200), need(250)])).toEqual([100, 200, 250]);
  });

  it("pools what a short card leaves and splits it among the cards that want more", () => {
    // A third is 300: the 100 fits, and the other two share the 500 left.
    expect(shareHeights(900, [need(100), need(800), need(1000)])).toEqual([100, 400, 400]);
    // Again with a second round: 100 fits a third, then 350 fits half of 800, and the last takes 450.
    expect(shareHeights(900, [need(100), need(350), need(1000)])).toEqual([100, 350, 450]);
  });

  it("caps every card at an equal share when none fits", () => {
    expect(shareHeights(600, [need(500), need(700), need(900)])).toEqual([200, 200, 200]);
  });

  it("keeps a card's header and first row however little room there is", () => {
    const heights = shareHeights(120, [need(500, 80), need(700, 80), need(40, 40)]);
    expect(heights[2]).toBe(40);
    expect(heights[0]).toBeGreaterThanOrEqual(80);
    expect(heights[1]).toBeGreaterThanOrEqual(80);
  });
});

/** A vault with two locations: one source with patches and two books (one 2024), one with none. */
async function vault() {
  const { manager, adapter } = await makeManager();
  adapter.files.set(
    "P/dragonglass.json",
    manifest("p", {
      name: "Patchy Source",
      sourcebooks: ["p:book", "p:new"],
      patches: [
        { file: "patches/errata.5epatch", name: "Errata", locked: true },
        { file: "patches/extra.5epatch", name: "Extra", default: false },
      ],
    }),
  );
  adapter.files.set(
    "P/content/books.json",
    JSON.stringify([
      { id: "p:book", kind: "sourcebook", name: "Player's Book", abbreviation: "PB", category: "core", source: "p:book", ruleset: "2014" },
      { id: "p:new", kind: "sourcebook", name: "New Book", abbreviation: "NB", category: "supplement", source: "p:new", ruleset: "2024" },
      { id: "p:feat:lucky", kind: "feat", name: "Lucky", source: "p:book" },
    ]),
  );
  const op = (value: string, base?: string) => ({ op: "set", id: "p:feat:lucky", path: "name", value, ...(base ? { base } : {}) });
  adapter.files.set("P/patches/errata.5epatch", JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, name: "Errata", ops: [op("Errata"), op("Errata 2")] }));
  adapter.files.set("P/patches/extra.5epatch", JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, name: "Extra", ops: [] }));
  // Written against the source's name, which the errata has since changed: stale.
  adapter.files.set("house.5epatch", JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, name: "House rules", ops: [op("House", hashValue("Lucky"))] }));

  const p: LocationRef = { type: "vault", location: "P" };
  const config: SourcesConfig = { ...addLocation({ locations: [], sources: [] }, p, (await manager.discover(p)).sources), localPatches: [], sourcebookFilter: {} };
  config.sources.push(
    { source: "vault:P#gone", enabled: true, found: { dir: "gone", name: "Gone Source", missing: true } },
    { source: "vault:P#fresh", enabled: false, found: { dir: "fresh", name: "Fresh Source", isNew: true } },
  );
  config.localPatches = [{ path: "house.5epatch", enabled: true, readOnly: true }];
  const scopes = new ScopeIndexes({ sources: manager, config: () => config, readVaultFile: async (path) => adapter.files.get(path) });
  return { manager, config, scopes };
}

async function catalogFor(character?: Partial<SourcesFile>): Promise<{ catalog: Catalog; config: SourcesConfig }> {
  const { manager, config, scopes } = await vault();
  const index = await scopes.indexFor();
  const charIndex = character ? await scopes.indexFor(character as SourcesFile) : undefined;
  const catalog = makeCatalog({
    config: () => config,
    sources: manager,
    localPatches: () => scopes.localPatches(),
    characters: () => (character ? [["Ilsa", { sources: character, index: charIndex }]] : []),
    vaultIndex: () => index,
  });
  return { catalog, config };
}

describe("what the sections list", () => {
  it("lists the enabled books the allow-list lets through, every patch with its edits, and every source with what it needs", async () => {
    const { catalog } = await catalogFor();
    const view = overview(catalog, "vault", { modified: (path) => (path === "house.5epatch" ? 1000 : undefined) });

    expect(view.sourcebooks).toEqual([
      { id: "p:book", name: "Player's Book", abbreviation: "PB", category: "core" },
      { id: "p:new", name: "New Book", abbreviation: "NB", category: "supplement" },
    ]);

    // The shipped ones are as editable as their vault-folder source; the house patch's entry says it isn't.
    expect(view.patches.map((p) => [p.name, p.enabled, p.readOnly, p.opCount, p.attention])).toEqual([
      ["Errata", true, false, 2, []],
      ["Extra", false, false, undefined, []],
      ["House rules", true, true, 1, ["stale"]],
    ]);
    expect(view.patches[2]).toMatchObject({ file: "house.5epatch", kind: "local", modified: 1000 });

    expect(view.sources.map((s) => [s.name, s.enabled, s.attention])).toEqual([
      ["Patchy Source", true, []],
      ["Gone Source", true, ["missing"]],
      ["Fresh Source", false, ["new"]],
    ]);
    expect(view.sources[0]).toMatchObject({ where: "P", bookCount: 2, rulesetBadge: "2014 · 2024", readOnly: false });
    expect(badgeCounts(view.sources)).toEqual([
      { state: "missing", count: 1 },
      { state: "new", count: 1 },
    ]);
    expect(badgeCounts(view.patches)).toEqual([{ state: "stale", count: 1 }]);
  });

  it("drops a book the scope's allow-list leaves out, and a character's list replaces the vault's", async () => {
    const { catalog, config } = await catalogFor({ kind: "sources", schemaVersion: 1, sourcebookFilter: { "ruleset:2014": "include" } });
    config.sourcebookFilter = { "ruleset:2024": "include" };
    expect(overview(catalog, "vault").sourcebooks.map((b) => b.id)).toEqual(["p:new"]);
    expect(overview(catalog, { character: "Ilsa" }).sourcebooks.map((b) => b.id)).toEqual(["p:book"]);
  });
});

describe("read-only", () => {
  it("is a source fetched or packed rather than files this device writes, and every patch it ships", async () => {
    const { manager, adapter } = await makeManager();
    adapter.files.set("Z/dragonglass.json", manifest("z", { name: "Zipped", patches: [{ file: "patches/a.5epatch", name: "A" }] }));
    const config: SourcesConfig = {
      locations: [{ type: "github", location: "me/repo", pin: "v1" }, { type: "vault", location: "Z" }],
      sources: [
        { source: "github:me/repo#r", enabled: false, found: { dir: "", name: "From GitHub" } },
        { source: "vault:Z#z", enabled: false, found: { dir: "", name: "Here" } },
      ],
      localPatches: [],
      sourcebookFilter: {},
    };
    const catalog = makeCatalog({ config: () => config, sources: manager, localPatches: () => new Map(), characters: () => [], vaultIndex: () => undefined });
    expect(overview(catalog, "vault").sources.map((s) => [s.name, s.readOnly])).toEqual([
      ["From GitHub", true],
      ["Here", false],
    ]);
  });

  it("is where a patch dropped into the vault starts, and where a profile import leaves one", () => {
    expect(mergeLocalPatches([], ["x.5epatch"]).entries).toEqual([{ path: "x.5epatch", enabled: false, readOnly: true }]);
    const entries = [{ path: "x.5epatch", enabled: true, readOnly: true }];
    expect(setLocalPatchReadOnly(entries, "x.5epatch", false)).toEqual([{ path: "x.5epatch", enabled: true }]);
    expect(setLocalPatchReadOnly([{ path: "x.5epatch", enabled: true }], "x.5epatch", true)).toEqual(entries);
  });
});

describe("a character's overrides", () => {
  const file: SourcesFile = {
    kind: "sources",
    schemaVersion: 1,
    locations: [{ type: "vault", location: "Q" }],
    sources: [{ source: "vault:Q#q", enabled: true }],
    disabled: ["vault:P#p", "vault:P#gone"],
    patchToggles: { "vault:P#p/patches/extra.5epatch": true },
    sourcebookFilter: { "ruleset:2014": "include" },
  };

  it("are what the file says of its own, per section; empty lists say nothing", () => {
    expect(overrides(file, "sourcebooks")).toBe(true);
    expect(overrides(file, "patches")).toBe(true);
    expect(overrides(file, "sources")).toBe(true);
    const blank: SourcesFile = { kind: "sources", schemaVersion: 1, sources: [], disabled: [] };
    expect(["sourcebooks", "patches", "sources"].map((s) => overrides(blank, s as never))).toEqual([false, false, false]);
  });

  it("reset one section and leave the others", () => {
    const patches = resetSection(file, "patches");
    expect(patches.patchToggles).toBeUndefined();
    expect(patches.sourcebookFilter).toEqual(file.sourcebookFilter);
    const sources = resetSection(file, "sources");
    expect([sources.locations, sources.sources, sources.disabled]).toEqual([undefined, undefined, undefined]);
    expect(sources.patchToggles).toEqual(file.patchToggles);
    expect(resetSection(file, "sourcebooks").sourcebookFilter).toBeUndefined();
  });

  it("say exactly what a reset does", () => {
    expect(resetMessage(file, "sources", "Ilsa")).toBe(
      "This removes the 1 location and 1 source added for Ilsa alone and switches 2 vault sources Ilsa had switched off back on. Ilsa's sources then follow the vault's settings.",
    );
    expect(resetMessage(file, "patches", "Ilsa")).toBe("This clears Ilsa's own on/off settings for 1 patch. Ilsa's patches then follow the vault's settings.");
    expect(resetMessage(file, "sourcebooks", "Ilsa")).toContain("vault's allow-list");
  });
});

describe("the imported profile", () => {
  it("still matches when only names differ, and not once a source is switched", () => {
    const config: SourcesConfig = {
      locations: [{ type: "github", location: "me/repo", pin: "v1", auth: { type: "oauth" } }],
      sources: [{ source: "github:me/repo#a", enabled: true, found: { dir: "a", name: "A" } }],
      localPatches: [],
      sourcebookFilter: { "ruleset:2024": "include" },
    };
    const imported = buildProfile({ scope: "vault", config, patchFiles: {} }, { name: "Thursday" });
    expect(sameConfiguration(buildProfile({ scope: "vault", config, patchFiles: {} }, { name: "Mine" }), imported)).toBe(true);
    const switched = { ...config, sources: [{ ...config.sources[0], enabled: false }] };
    expect(sameConfiguration(buildProfile({ scope: "vault", config: switched, patchFiles: {} }, { name: "Thursday" }), imported)).toBe(false);
  });
});

describe("the screen", () => {
  const render = (node: ReactNode, catalog: Catalog, config: SourcesConfig) =>
    renderToStaticMarkup(
      createElement(
        PluginContext.Provider,
        {
          value: {
            plugin: {
              settings: { ...DEFAULT_SETTINGS, ...config },
              catalog,
              vaultIndex: {},
              sources: { onProgress: () => () => undefined },
              onContentReloaded: () => () => undefined,
              onUpdates: () => () => undefined,
            } as never,
            app: { vault: { getAbstractFileByPath: () => null } } as never,
            view: {} as never,
          },
        },
        node,
      ),
    );

  it("shows the three sections with their rows and badges, and no reset at the vault's scope", async () => {
    const { catalog, config } = await catalogFor();
    const html = render(
      createElement(ContentManagement, {
        scope: "vault",
        subtitle: "Vault-Wide",
        profileScope: () => ({ scope: "vault" as const, config }),
        profileName: "Vault",
        renderEdit: () => null,
      }),
      catalog,
      config,
    );
    for (const text of ["Content Management", "Vault-Wide", "Enabled Sourcebooks", "Player&#x27;s Book", "PB • core", "Patches", "Files containing edits", "2 edits", "house.5epatch", "Sources", "Patchy Source", "2 books · 2014 · 2024", "Gone Source", "Edit"])
      expect(html).toContain(text);
    expect(html).toContain('data-state="stale"');
    expect(html).toContain('data-state="missing"');
    expect(html).toContain('data-enabled="false"');
    // The house patch is read-only; nothing else here is (a vault folder source and what it ships).
    expect(html.match(/dg-cm-lock/g)).toHaveLength(1);
    expect(html).not.toContain("dg-cm-reset");
  });

  it("offers a reset only on the sections a character overrides", async () => {
    const file: SourcesFile = { kind: "sources", schemaVersion: 1, sourcebookFilter: { "ruleset:2014": "include" } };
    const { catalog, config } = await catalogFor(file);
    const html = render(
      createElement(ContentManagement, {
        scope: { character: "Ilsa" },
        subtitle: "Ilsa",
        character: { file, name: "Ilsa", reset: async () => undefined, write: () => undefined },
        profileScope: () => ({ scope: "character" as const, file, vault: config }),
        profileName: "Ilsa",
        renderEdit: () => null,
      }),
      catalog,
      config,
    );
    expect(html.match(/dg-cm-reset/g)).toHaveLength(1);
    expect(html).toContain("Reset enabled sourcebooks to the vault&#x27;s settings");
    expect(html).not.toContain("New Book");
  });
});

describe("since labels", () => {
  it("count up from minutes to days, then give the date", () => {
    const now = Date.UTC(2026, 11, 11, 12);
    expect(sinceLabel(now - 10_000, now)).toBe("just now");
    expect(sinceLabel(now - 5 * 60_000, now)).toBe("5 min ago");
    expect(sinceLabel(now - 3 * 3_600_000, now)).toBe("3 h ago");
    expect(sinceLabel(now - 2 * 86_400_000, now)).toBe("2 d ago");
  });
});
