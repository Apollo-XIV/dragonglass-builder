import { describe, expect, it } from "vitest";
import { isLocalPatchPath, mergeLocalPatches, renameLocalPatch, renamePatchToggle } from "../../src/core/sources/local-patches";

describe("local patches", () => {
  it("appends a file it hasn't seen, disabled, and says which", () => {
    const merged = mergeLocalPatches([{ path: "Rules/mine.5epatch", enabled: true }], ["Rules/mine.5epatch", "Downloads/daves.5epatch", "notes.md"]);
    expect(merged.entries).toEqual([
      { path: "Rules/mine.5epatch", enabled: true },
      { path: "Downloads/daves.5epatch", enabled: false, readOnly: true },
    ]);
    expect(merged.added).toEqual(["Downloads/daves.5epatch"]);
    expect(merged.missing).toEqual([]);
  });

  it("keeps a vanished file, toggle and place, and reports it", () => {
    const current = [
      { path: "a.5epatch", enabled: true },
      { path: "b.5epatch", enabled: false },
    ];
    const merged = mergeLocalPatches(current, ["b.5epatch"]);
    expect(merged.entries).toEqual(current);
    expect(merged.missing).toEqual(["a.5epatch"]);
    expect(merged.added).toEqual([]);
  });

  it("matches paths however they were written, and lists each once", () => {
    const merged = mergeLocalPatches([{ path: "/Rules//a.5epatch", enabled: true }], ["Rules/a.5epatch", "x.5ePatch", "x.5ePatch"]);
    expect(merged.added).toEqual(["x.5ePatch"]);
    expect(merged.missing).toEqual([]);
  });

  it("keeps the Q2 choice behind one policy", () => {
    expect(isLocalPatchPath("anywhere/deep/x.5epatch")).toBe(true);
    const folder = { folder: "Patches", startEnabled: true, startReadOnly: false };
    expect(isLocalPatchPath("anywhere/x.5epatch", folder)).toBe(false);
    expect(mergeLocalPatches([], ["Patches/x.5epatch", "Other/y.5epatch"], folder).entries).toEqual([{ path: "Patches/x.5epatch", enabled: true }]);
  });

  it("follows a rename in the list and in a character's toggles", () => {
    expect(renameLocalPatch([{ path: "a.5epatch", enabled: true }], "a.5epatch", "Rules/a.5epatch")).toEqual([{ path: "Rules/a.5epatch", enabled: true }]);
    expect(renamePatchToggle({ "a.5epatch": false, "github:o/r#s/x": true }, "a.5epatch", "Rules/a.5epatch")).toEqual({
      "Rules/a.5epatch": false,
      "github:o/r#s/x": true,
    });
    expect(renamePatchToggle(undefined, "a", "b")).toBeUndefined();
  });
});
