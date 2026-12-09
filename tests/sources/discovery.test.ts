import { describe, expect, it } from "vitest";
import { discoverSources, isSkippedFolder, isSkippedPath, manifestDirs, MAX_DISCOVERY_DEPTH } from "../../src/core/sources/discovery";
import { memoryReader, type LocationReader } from "../../src/core/sources/reader";
import { firstEntries, reconcileSources } from "../../src/core/sources/reconcile";
import { sourceKey } from "../../src/core/sources/source-key";
import type { SourceEntry } from "../../src/core/types";
import { manifest, sourceAt } from "./helpers";

const repo = { type: "github" as const, location: "me/repo", pin: "v1" };
const key = (id: string) => sourceKey(repo, id);

/** Counts manifest reads, to show nested ones cost nothing. */
function counting(files: Record<string, string>): LocationReader & { reads: string[] } {
  const inner = memoryReader(files);
  const reads: string[] = [];
  return { reads, listTree: inner.listTree, readFile: (p) => (reads.push(p), inner.readFile(p)) };
}

describe("discoverSources", () => {
  it("finds nothing in a tree with no manifest, and names the location", async () => {
    const result = await discoverSources(memoryReader({ "README.md": "", "content/a.json": "[]" }), "me/repo@v1");
    expect(result.sources).toEqual([]);
    expect(result.error).toBe("no Dragonglass sources found in me/repo@v1");
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ severity: "error", code: "missing-source" }));
  });

  it("finds one source at the root, with its files relative to it", async () => {
    const result = await discoverSources(memoryReader({ ...sourceAt("", "srd"), "README.md": "" }), "me/repo@v1");
    expect(result.error).toBeUndefined();
    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({ id: "srd", dir: "", manifest: { name: "srd name" } });
    expect(result.sources[0].files.sort()).toEqual(["README.md", "content/a.json"]);
  });

  it("finds many sources, each claiming only its own folder", async () => {
    const result = await discoverSources(
      memoryReader({ ...sourceAt("srd-5.1", "srd"), ...sourceAt("srd-5.2", "srd24"), ...sourceAt("homebrew/dave", "dave"), "README.md": "" }),
      "me/repo@v1",
    );
    expect(result.sources.map((s) => [s.id, s.dir])).toEqual([
      ["srd", "srd-5.1"],
      ["srd24", "srd-5.2"],
      ["dave", "homebrew/dave"],
    ]);
    expect(result.sources[0].files).toEqual(["content/a.json"]);
  });

  it("ignores a manifest nested inside a source, without reading it", async () => {
    const reader = counting({ ...sourceAt("", "outer"), ...sourceAt("examples/inner", "inner") });
    const result = await discoverSources(reader, "me/repo@v1");
    expect(result.sources.map((s) => s.id)).toEqual(["outer"]);
    expect(reader.reads).toEqual(["dragonglass.json"]);
    expect(result.diagnostics).toEqual([expect.objectContaining({ severity: "warning" })]);
    expect(result.diagnostics[0].message).toContain("examples/inner/dragonglass.json");
    // The root claims the nested folder's files too.
    expect(result.sources[0].files).toContain("examples/inner/content/a.json");
  });

  it("ignores a dragonglass.json without the format, so the sources under it are roots", async () => {
    const result = await discoverSources(
      memoryReader({ "dragonglass.json": JSON.stringify({ id: "not-ours" }), ...sourceAt("a", "a"), ...sourceAt("b", "b") }),
      "me/repo@v1",
    );
    expect(result.sources.map((s) => s.id)).toEqual(["a", "b"]);
    expect(result.diagnostics[0].message).toContain("format");
  });

  it("is an error when the only manifest isn't ours", async () => {
    const result = await discoverSources(memoryReader({ "dragonglass.json": "{}" }), "Rules");
    expect(result.error).toBe("no Dragonglass sources found in Rules");
  });

  it("keeps the first of two folders with one id", async () => {
    const result = await discoverSources(memoryReader({ ...sourceAt("a", "same"), ...sourceAt("b", "same") }), "me/repo@v1");
    expect(result.sources.map((s) => s.dir)).toEqual(["a"]);
    expect(result.diagnostics[0].message).toContain('already used by a');
  });

  it("skips dot-folders, node_modules and anything too deep", async () => {
    const deep = Array.from({ length: MAX_DISCOVERY_DEPTH + 1 }, (_, i) => `d${i}`).join("/");
    const result = await discoverSources(
      memoryReader({
        ...sourceAt(".github/fixture", "hidden"),
        ...sourceAt("node_modules/pkg", "pkg"),
        ...sourceAt(deep, "deep"),
        ...sourceAt("ok", "ok"),
        "ok/.cache/x.json": "{}",
      }),
      "me/repo@v1",
    );
    expect(result.sources.map((s) => s.id)).toEqual(["ok"]);
    expect(result.sources[0].files).toEqual(["content/a.json"]);
  });

  it("propagates a reader failure rather than reporting no sources", async () => {
    const reader: LocationReader = { listTree: async () => ["dragonglass.json"], readFile: () => Promise.reject(new Error("offline")) };
    await expect(discoverSources(reader, "me/repo@v1")).rejects.toThrow("offline");
  });
});

describe("the pure path helpers", () => {
  it("lists manifest folders shallowest first", () => {
    expect(manifestDirs(["b/c/dragonglass.json", "dragonglass.json", "a/dragonglass.json", ".x/dragonglass.json", "notdragonglass.json"])).toEqual([
      "",
      "a",
      "b/c",
    ]);
  });

  it("skips .git, node_modules and dot-folders, but not dot-files", () => {
    expect([".git", "node_modules", ".obsidian", "content"].map(isSkippedFolder)).toEqual([true, true, true, false]);
    expect(isSkippedPath("a/.git/config")).toBe(true);
    expect(isSkippedPath("a/.keep")).toBe(false);
  });
});

describe("reconcileSources", () => {
  async function read(files: Record<string, string>) {
    return (await discoverSources(memoryReader(files), "me/repo@v1")).sources;
  }

  it("enables the only source of a new location, and lists several all off", async () => {
    expect(firstEntries(repo, await read(sourceAt("", "srd")))).toEqual([{ source: key("srd"), enabled: true, found: { dir: "", name: "srd name" } }]);
    const many = reconcileSources([], repo, await read({ ...sourceAt("a", "a"), ...sourceAt("b", "b") }));
    expect(many.map((e) => [e.source, e.enabled, e.found?.isNew])).toEqual([
      [key("a"), false, undefined],
      [key("b"), false, undefined],
    ]);
  });

  it("keeps a source's identity when its folder moves", async () => {
    const before = reconcileSources([], repo, await read(sourceAt("old", "srd")));
    const after = reconcileSources(before, repo, await read(sourceAt("new/place", "srd")));
    expect(after).toEqual([{ source: key("srd"), enabled: true, found: { dir: "new/place", name: "srd name" } }]);
  });

  it("adds a new source disabled and marked, and keeps a gone one marked missing", async () => {
    const other: SourceEntry = { source: "vault:Rules#x", enabled: true };
    const before = [other, ...reconcileSources([], repo, await read({ ...sourceAt("a", "a"), ...sourceAt("b", "b") }))];
    before[1].enabled = true;
    const after = reconcileSources(before, repo, await read({ ...sourceAt("a", "a"), ...sourceAt("c", "c") }));
    expect(after).toEqual([
      other,
      { source: key("a"), enabled: true, found: { dir: "a", name: "a name" } },
      { source: key("b"), enabled: false, found: { dir: "b", name: "b name", missing: true } },
      { source: key("c"), enabled: false, found: { dir: "c", name: "c name", isNew: true } },
    ]);
    // And back again: the missing one returns as it was.
    const back = reconcileSources(after, repo, await read({ ...sourceAt("a", "a"), ...sourceAt("b", "b"), ...sourceAt("c", "c") }));
    expect(back[2]).toEqual({ source: key("b"), enabled: false, found: { dir: "b", name: "b name" } });
    expect(back[3].found?.isNew).toBe(true);
  });

  it("marks everything missing when a re-read finds nothing", async () => {
    const before = reconcileSources([], repo, await read(sourceAt("", "srd")));
    const after = reconcileSources(before, repo, []);
    expect(after).toEqual([{ source: key("srd"), enabled: true, found: { dir: "", name: "srd name", missing: true } }]);
  });

  it("keeps patch toggles for files still listed and drops the rest", async () => {
    const patches = (files: string[]) => ({ patches: files.map((file) => ({ file, name: file })) });
    const before: SourceEntry[] = [{ source: key("srd"), enabled: true, patches: { "a.5epatch": false, "b.5epatch": true } }];
    const after = reconcileSources(before, repo, await read({ "dragonglass.json": manifest("srd", patches(["a.5epatch", "c.5epatch"])) }));
    expect(after[0].patches).toEqual({ "a.5epatch": false });
    const none = reconcileSources(before, repo, await read({ "dragonglass.json": manifest("srd", patches(["c.5epatch"])) }));
    expect(none[0]).not.toHaveProperty("patches");
  });
});
