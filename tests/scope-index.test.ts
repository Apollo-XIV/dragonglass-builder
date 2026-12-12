/**
 * Indexes per sources configuration: local patches found in the vault, applied for the vault
 * and for characters that don't override them, and the overlay built once per configuration.
 */

import { describe, expect, it, vi } from "vitest";
import { OverlayCache } from "../src/core/content/overlay-cache";
import { applyPatches } from "../src/core/patch";
import { ContentIndex } from "../src/core/content";
import { ScopeIndexes } from "../src/obsidian/scope-index";
import { addLocation, renameInSourcesFile, scanLocalPatches, vaultSourceRoots } from "../src/obsidian/source-config";
import { layerCounts, patchUse, summarisePatchFile, summariseTableFile } from "../src/obsidian/patch-view";
import type { LocationRef, SourcesConfig, SourcesFile } from "../src/core/types";
import { feat, makeManager, manifest } from "./helpers-vault";

const rename = (name: string) =>
  JSON.stringify({
    format: "dragonglass-patch",
    schemaVersion: 1,
    name: "House rules",
    authors: [{ name: "Alix", github: "Apollo-XIV" }],
    ops: [{ op: "set", id: "hb:feat:lucky", path: "name", value: name }],
  });

async function setup() {
  const { manager, adapter } = await makeManager();
  adapter.files.set("Homebrew/dragonglass.json", manifest("hb"));
  adapter.files.set("Homebrew/content/f.json", feat("hb"));
  const location: LocationRef = { type: "vault", location: "Homebrew" };
  const read = await manager.discover(location);
  const vault: SourcesConfig = { ...addLocation({ locations: [], sources: [] }, location, read.sources), localPatches: [], sourcebookFilter: {} };
  const applied = vi.fn(applyPatches);
  const builds = vi.fn((sources: Parameters<typeof ContentIndex.build>[0], options: Parameters<typeof ContentIndex.build>[1]) => ContentIndex.build(sources, options));
  const scopes = new ScopeIndexes({
    sources: manager,
    config: () => vault,
    readVaultFile: async (path) => adapter.files.get(path),
    overlayCache: new OverlayCache({ apply: applied }),
    build: builds,
  });
  return { manager, adapter, vault, scopes, applied, builds };
}

describe("a local patch dropped into the vault", () => {
  it("is listed disabled, changes nothing until enabled, then applies for the vault and for a character that doesn't override it", async () => {
    const { adapter, vault, scopes } = await setup();
    adapter.files.set("Patches/house.5epatch", rename("Lucky (house)"));

    const scan = scanLocalPatches(vault.localPatches, ["Patches/house.5epatch", "Characters/Ilsa/sheet.5e"]);
    expect(scan.added).toEqual(["Patches/house.5epatch"]);
    expect(scan.localPatches).toEqual([{ path: "Patches/house.5epatch", enabled: false, readOnly: true }]);
    vault.localPatches = scan.localPatches;
    expect(scanLocalPatches(vault.localPatches, ["Patches/house.5epatch"]).added).toEqual([]);

    expect((await scopes.indexFor()).get("hb:feat:lucky")?.name).toBe("Lucky hb");

    vault.localPatches = [{ path: "Patches/house.5epatch", enabled: true }];
    const index = await scopes.indexFor();
    expect(index.get("hb:feat:lucky")?.name).toBe("Lucky (house)");
    expect(index.origin("hb:feat:lucky")).toMatchObject({ key: "vault:Homebrew#hb", patched: true });

    const plain: Partial<SourcesFile> = { kind: "sources" };
    expect((await scopes.indexFor(plain)).get("hb:feat:lucky")?.name).toBe("Lucky (house)");
    const optedOut: Partial<SourcesFile> = { patchToggles: { "Patches/house.5epatch": false } };
    expect((await scopes.indexFor(optedOut)).get("hb:feat:lucky")?.name).toBe("Lucky hb");

    expect(scopes.localPatches().get("Patches/house.5epatch")).toMatchObject({ name: "House rules", opCount: 1 });
  });

  it("reports an enabled patch whose file is gone, and a file that isn't a patch", async () => {
    const { adapter, vault, scopes } = await setup();
    vault.localPatches = [
      { path: "Gone.5epatch", enabled: true },
      { path: "Broken.5epatch", enabled: true },
    ];
    adapter.files.set("Broken.5epatch", "{ not json");
    const index = await scopes.indexFor();
    expect(index.diagnostics.some((d) => d.message.includes('"Gone.5epatch" is enabled but is not in the vault'))).toBe(true);
    expect(index.diagnostics.some((d) => d.layer === "local:Broken.5epatch")).toBe(true);
    expect(index.get("hb:feat:lucky")?.name).toBe("Lucky hb");
  });
});

describe("a vault folder source's own patch files", () => {
  it("are its shipped patches, never listed as local ones, and an entry already listed for one is dropped", async () => {
    const { manager, adapter, vault } = await setup();
    adapter.files.set("Homebrew/patches/errata.5epatch", rename("Errata"));
    const roots = vaultSourceRoots([vault]);
    expect(roots).toEqual(["Homebrew"]);

    const paths = ["Homebrew/patches/errata.5epatch", "Patches/house.5epatch", "Homebrewery/x.5epatch"];
    const scan = scanLocalPatches([{ path: "Homebrew/patches/errata.5epatch", enabled: true }], paths, roots);
    expect(scan.localPatches).toEqual([
      { path: "Patches/house.5epatch", enabled: false, readOnly: true },
      { path: "Homebrewery/x.5epatch", enabled: false, readOnly: true },
    ]);
    expect(scan.added).toEqual(["Patches/house.5epatch", "Homebrewery/x.5epatch"]);

    // A source in a subfolder of a location, and one in a character's own location, count too.
    adapter.files.set("Rules/srd/dragonglass.json", manifest("srd"));
    const location: LocationRef = { type: "vault", location: "Rules" };
    const character = addLocation({ locations: [], sources: [] }, location, (await manager.discover(location)).sources);
    expect(vaultSourceRoots([vault, character])).toEqual(["Homebrew", "Rules/srd"]);
    // One at the vault's root would claim every patch in it, so it doesn't count.
    expect(vaultSourceRoots([{ sources: [{ source: "vault:/#x", enabled: true, found: { dir: "" } }] }])).toEqual([]);
  });
});

describe("one index per configuration", () => {
  it("builds the index and the overlay once for a configuration, again when a patch file's text changes", async () => {
    const { adapter, vault, scopes, applied, builds } = await setup();
    adapter.files.set("house.5epatch", rename("One"));
    vault.localPatches = [{ path: "house.5epatch", enabled: true }];

    const [a, b] = await Promise.all([scopes.indexFor(), scopes.indexFor()]);
    const c = await scopes.indexFor({ kind: "sources" });
    expect(a).toBe(b);
    // A character whose sources.5e says nothing has the vault's configuration, and its index.
    expect(c).toBe(a);
    expect(builds).toHaveBeenCalledTimes(1);
    expect(applied).toHaveBeenCalledTimes(1);

    adapter.files.set("house.5epatch", rename("Two"));
    expect((await scopes.indexFor()).get("hb:feat:lucky")?.name).toBe("Two");
    expect(builds).toHaveBeenCalledTimes(2);
    expect(applied).toHaveBeenCalledTimes(2);

    // Back to the first text: the configuration's key is the first one's, so the memo hands back
    // that index without building anything.
    adapter.files.set("house.5epatch", rename("One"));
    expect(await scopes.indexFor()).toBe(a);
    expect(builds).toHaveBeenCalledTimes(2);
    expect(applied).toHaveBeenCalledTimes(2);
  });

  it("keys the overlay cache the same for every load of an unchanged configuration, so a fresh index reuses the overlay", async () => {
    const { manager, adapter, vault, scopes, applied, builds } = await setup();
    adapter.files.set("house.5epatch", rename("One"));
    vault.localPatches = [{ path: "house.5epatch", enabled: true }];

    // Two loads of the same scope give the same key: every source, core included, is versioned.
    const scope = scopes.scopeFor();
    const [first, second] = [await manager.loadScope(scope, vault.sources), await manager.loadScope(scope, vault.sources)];
    expect(first.sources.every((s) => s.version !== undefined)).toBe(true);
    expect(scopes.overlayCache.keyFor(second.sources, second.patches)).toBe(scopes.overlayCache.keyFor(first.sources, first.patches));

    // A second set of indexes sharing the plugin-wide cache builds its own index, but not the overlay.
    const index = await scopes.indexFor();
    const again = new ScopeIndexes({
      sources: manager,
      config: () => vault,
      readVaultFile: async (path) => adapter.files.get(path),
      overlayCache: scopes.overlayCache,
      build: builds,
    });
    const rebuilt = await again.indexFor();
    expect(rebuilt).not.toBe(index);
    expect(builds).toHaveBeenCalledTimes(2);
    expect(applied).toHaveBeenCalledTimes(1);
    expect(rebuilt.get("hb:feat:lucky")?.name).toBe("One");
  });

  it("exposes the allow-list in force for a scope: the character's replaces the vault's", async () => {
    const { vault, scopes } = await setup();
    vault.sourcebookFilter = { "ruleset:2014": "include" };
    expect(scopes.scopeFor().sourcebookFilter).toEqual({ "ruleset:2014": "include" });
    expect(scopes.scopeFor({ sourcebookFilter: { "source:hb": "include" } }).sourcebookFilter).toEqual({ "source:hb": "include" });
  });
});

describe("renaming a local patch", () => {
  it("carries a character's toggle and own entry to the new path, and says nothing for a file that doesn't mention it", () => {
    const file: SourcesFile = {
      kind: "sources",
      schemaVersion: 1,
      patchToggles: { "Old/a.5epatch": false, "github:me/r#s/x.5epatch": true },
      localPatches: [{ path: "Old/a.5epatch", enabled: true }],
    };
    expect(renameInSourcesFile(file, "Old/a.5epatch", "New/a.5epatch")).toEqual({
      ...file,
      patchToggles: { "New/a.5epatch": false, "github:me/r#s/x.5epatch": true },
      localPatches: [{ path: "New/a.5epatch", enabled: true }],
    });
    expect(renameInSourcesFile(file, "Other.5epatch", "Moved.5epatch")).toBeUndefined();
  });
});

describe("the patch and table summaries", () => {
  it("summarise a patch with where it is applied and its stale and orphan counts", () => {
    const use = patchUse("P/house.5epatch", { localPatches: [{ path: "P/house.5epatch", enabled: true }] }, [
      { folder: "Characters/Ilsa", file: { patchToggles: { "P/house.5epatch": false } } },
      { folder: "Characters/Bo", file: {} },
    ]);
    expect(use).toEqual({ vault: "enabled", characters: [{ folder: "Characters/Ilsa", state: "disabled" }] });
    const counts = layerCounts([[{ layer: "local:P/house.5epatch", stale: [1], orphans: [] }]], "local:P/house.5epatch");
    const summary = summarisePatchFile(rename("X"), "P/house.5epatch", use, counts);
    expect(summary.title).toBe("House rules");
    expect(Object.fromEntries(summary.lines)).toMatchObject({
      Authors: "Alix (@Apollo-XIV)",
      Operations: "1 (1 set)",
      Vault: "enabled",
      Characters: "Characters/Ilsa (disabled)",
      "Stale / orphan ops": "1 stale, 0 orphaned",
    });
    expect(summarisePatchFile("nope", "x.5epatch").error).toBeTruthy();
  });

  it("summarise a table profile", () => {
    const text = JSON.stringify({
      format: "dragonglass-table",
      schemaVersion: 1,
      name: "Thursday",
      description: "",
      locations: [{ type: "github", location: "dave/table-rules", pin: "v3" }],
      sources: [{ source: "github:dave/table-rules#daves-table", enabled: true }],
      patches: [{ embedded: {} }],
    });
    const summary = summariseTableFile(text, "Thursday.5etable");
    expect(Object.fromEntries(summary.lines)).toMatchObject({
      Name: "Thursday",
      Locations: "GitHub dave/table-rules@v3",
      Sources: "daves-table (dave/table-rules)",
      "Embedded patches": "1",
    });
  });
});
