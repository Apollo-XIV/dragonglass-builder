import { describe, expect, it } from "vitest";
import { effectiveSources } from "../../src/core/sources/scope";
import { enabledPatchFiles, patchToggleKey, setPatchEnabled } from "../../src/core/sources/patch-toggles";
import type { ManifestPatch } from "../../src/core/sources/manifest";
import type { LocationRef, SourcesConfig } from "../../src/core/types";

const srd51: LocationRef = { type: "github", location: "Apollo-XIV/dragonglass-source-5e-srd-5.1", pin: "1.0.0" };
const all: LocationRef = { type: "github", location: "Apollo-XIV/dragonglass-source-5e-all", pin: "2.0.0", auth: { type: "oauth" } };
const SRD = "github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd";
const ALL_SRD = "github:apollo-xiv/dragonglass-source-5e-all#srd";
const ALL_PHB = "github:apollo-xiv/dragonglass-source-5e-all#phb";

const vault: SourcesConfig = {
  locations: [srd51, all],
  sources: [
    { source: SRD, enabled: true, patches: { "errata.5epatch": false } },
    { source: ALL_SRD, enabled: false },
    { source: ALL_PHB, enabled: true },
  ],
  localPatches: [
    { path: "Rules/house.5epatch", enabled: true },
    { path: "Downloads/daves.5epatch", enabled: false },
  ],
  sourcebookFilter: { "ruleset:2014": "include" },
};

describe("effectiveSources", () => {
  it("is the vault's own configuration with no character", () => {
    const scope = effectiveSources(vault);
    expect(scope.locations).toEqual([srd51, all]);
    expect(scope.sources).toEqual([
      { key: SRD, location: srd51, from: "vault", patchLayers: [{}, { "errata.5epatch": false }] },
      { key: ALL_PHB, location: all, from: "vault", patchLayers: [{}, {}] },
    ]);
    expect(scope.localPatches).toEqual([{ path: "Rules/house.5epatch", from: "vault" }]);
    expect(scope.sourcebookFilter).toEqual({ "ruleset:2014": "include" });
    expect(scope.sourcebookFilterFrom).toBe("vault");
  });

  it("puts the character's sources first, honours disabled, and lets the first mention of a key settle it", () => {
    const homebrew: LocationRef = { type: "vault", location: "Characters/Bree/homebrew" };
    const scope = effectiveSources(vault, {
      locations: [homebrew, { ...srd51, pin: "1.1.0" }],
      sources: [
        { source: "vault:Characters/Bree/homebrew#bree", enabled: true },
        { source: ALL_SRD, enabled: true, patches: { "x.5epatch": true } },
        { source: ALL_PHB, enabled: false },
      ],
      disabled: [SRD],
    });
    expect(scope.locations).toEqual([homebrew, { ...srd51, pin: "1.1.0" }, all]);
    expect(scope.sources.map((s) => [s.key, s.from])).toEqual([
      ["vault:Characters/Bree/homebrew#bree", "character"],
      [ALL_SRD, "character"],
    ]);
    expect(scope.sources[0].location).toEqual(homebrew);
    // The vault's entry for the same key is a layer under the character's own.
    expect(scope.sources[1].patchLayers).toEqual([{}, { "x.5epatch": true }, {}]);
  });

  it("applies a character's patch toggles to shipped and local patches", () => {
    const manifestPatches: ManifestPatch[] = [
      { file: "errata.5epatch", name: "Errata", default: true, locked: false },
      { file: "gritty.5epatch", name: "Gritty", default: false, locked: false, group: "rest" },
    ];
    const scope = effectiveSources(vault, {
      patchToggles: {
        [patchToggleKey(SRD, "errata.5epatch")]: true,
        "Rules/house.5epatch": false,
        "Downloads/daves.5epatch": true,
      },
      localPatches: [{ path: "Characters/Bree/mine.5epatch", enabled: true }, { path: "Rules/house.5epatch", enabled: true }],
    });
    const srd = scope.sources.find((s) => s.key === SRD)!;
    expect(enabledPatchFiles(manifestPatches, srd.patchLayers)).toEqual(["errata.5epatch"]);
    expect(enabledPatchFiles(manifestPatches, effectiveSources(vault).sources[0].patchLayers)).toEqual([]);
    // The character's layer is always first, so the UI can edit it in place.
    expect(setPatchEnabled(manifestPatches, srd.patchLayers, "gritty.5epatch", true)).toEqual({ "errata.5epatch": true, "gritty.5epatch": true });
    expect(scope.localPatches).toEqual([
      { path: "Downloads/daves.5epatch", from: "vault" },
      { path: "Characters/Bree/mine.5epatch", from: "character" },
    ]);
  });

  it("lets a character's filter replace the vault's wholesale", () => {
    const scope = effectiveSources(vault, { sourcebookFilter: { "source:phb": "include" } });
    expect(scope.sourcebookFilter).toEqual({ "source:phb": "include" });
    expect(scope.sourcebookFilterFrom).toBe("character");
  });

  it("still lists an enabled source whose location is not in scope, for the loader to report", () => {
    const scope = effectiveSources({ ...vault, locations: [srd51] });
    expect(scope.sources.find((s) => s.key === ALL_PHB)).toMatchObject({ key: ALL_PHB });
    expect(scope.sources.find((s) => s.key === ALL_PHB)).not.toHaveProperty("location");
  });
});
