import { describe, expect, it } from "vitest";
import type { ManifestPatch } from "../../src/core/sources/manifest";
import {
  effectivePatches,
  enabledPatchFiles,
  patchToggleKey,
  setPatchEnabled,
  togglesForSource,
  withSourceToggles,
} from "../../src/core/sources/patch-toggles";

const patch = (file: string, extra: Partial<ManifestPatch> = {}): ManifestPatch => ({ file, name: file, default: true, locked: false, ...extra });

/** The spec's example manifest, plus a third member of the rest group. */
const patches = [
  patch("errata", { locked: true, default: false }),
  patch("flanking", { default: false }),
  patch("gritty", { group: "rest", default: false }),
  patch("epic", { group: "rest", default: false }),
  patch("standard", { group: "rest" }),
];

describe("effectivePatches", () => {
  it("follows the manifest's defaults, with locked always on", () => {
    expect(enabledPatchFiles(patches)).toEqual(["errata", "standard"]);
  });

  it("lets a layer override a default, but never a lock", () => {
    expect(enabledPatchFiles(patches, [{ flanking: true, errata: false }])).toEqual(["errata", "flanking", "standard"]);
    expect(effectivePatches(patches, [{ errata: false }])[0]).toMatchObject({ enabled: true, decidedBy: "locked" });
  });

  it("keeps at most one of a group, the most specific layer's choice winning", () => {
    // The vault turned gritty on without turning standard off: the vault's word beats the default.
    expect(enabledPatchFiles(patches, [undefined, { gritty: true }])).toEqual(["errata", "gritty"]);
    // The character chose epic; the vault's gritty loses.
    expect(enabledPatchFiles(patches, [{ epic: true }, { gritty: true }])).toEqual(["errata", "epic"]);
    // Two at one layer: the earlier in the manifest.
    expect(enabledPatchFiles(patches, [{ gritty: true, epic: true }])).toEqual(["errata", "gritty"]);
  });

  it("allows a group with none on", () => {
    expect(enabledPatchFiles(patches, [{ standard: false }])).toEqual(["errata"]);
  });

  it("starts only the first of two defaults in a group", () => {
    expect(enabledPatchFiles([patch("a", { group: "g" }), patch("b", { group: "g" })])).toEqual(["a"]);
  });
});

describe("setPatchEnabled", () => {
  it("writes only what differs from the default at the vault layer", () => {
    expect(setPatchEnabled(patches, [{}], "flanking", true)).toEqual({ flanking: true });
    expect(setPatchEnabled(patches, [{ flanking: true }], "flanking", false)).toEqual({});
  });

  it("turns the group's others off when one is turned on", () => {
    const vault = setPatchEnabled(patches, [{}], "gritty", true);
    expect(vault).toEqual({ gritty: true, standard: false });
    expect(enabledPatchFiles(patches, [vault])).toEqual(["errata", "gritty"]);
    const back = setPatchEnabled(patches, [vault], "standard", true);
    expect(back).toEqual({});
    const none = setPatchEnabled(patches, [vault], "gritty", false);
    expect(enabledPatchFiles(patches, [none])).toEqual(["errata"]);
  });

  it("writes a character's differences from the vault, not the manifest", () => {
    const vault = { gritty: true, standard: false };
    // Back to standard, which is the manifest's default but not the vault's choice.
    const character = setPatchEnabled(patches, [{}, vault], "standard", true);
    expect(character).toEqual({ standard: true, gritty: false });
    expect(enabledPatchFiles(patches, [character, vault])).toEqual(["errata", "standard"]);
  });

  it("ignores a locked or unknown file", () => {
    expect(setPatchEnabled(patches, [{ a: true }], "errata", false)).toEqual({ a: true });
    expect(setPatchEnabled(patches, [undefined], "nope", true)).toEqual({});
  });
});

describe("a character's patchToggles", () => {
  const key = "github:o/r#srd";
  it("is keyed by source and file, and read back per source", () => {
    expect(patchToggleKey(key, "patches/a.5epatch")).toBe("github:o/r#srd/patches/a.5epatch");
    const toggles = { [patchToggleKey(key, "patches/a.5epatch")]: false, "github:o/r#other/x": true, "Patches/mine.5epatch": true };
    expect(togglesForSource(key, toggles)).toEqual({ "patches/a.5epatch": false });
    expect(withSourceToggles(toggles, key, { b: true })).toEqual({ "github:o/r#other/x": true, "Patches/mine.5epatch": true, [`${key}/b`]: true });
  });

  it("overrides the vault for that character", () => {
    const vault = { flanking: true };
    const character = togglesForSource(key, { [patchToggleKey(key, "flanking")]: false });
    expect(enabledPatchFiles(patches, [character, vault])).toEqual(["errata", "standard"]);
    expect(enabledPatchFiles(patches, [{}, vault])).toEqual(["errata", "flanking", "standard"]);
  });
});
