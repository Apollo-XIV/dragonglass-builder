import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { memoryReader, zipReader } from "../../src/core/sources/reader";
import { discoverSources } from "../../src/core/sources/discovery";
import { manifest } from "./helpers";

describe("zipReader", () => {
  it("strips a single top folder, as in a GitHub zip download", async () => {
    const bytes = zipSync({
      "repo-1.2.0/": {},
      "repo-1.2.0/srd/dragonglass.json": strToU8(manifest("srd")),
      "repo-1.2.0/srd/content/a.json": strToU8("[]"),
      "__MACOSX/repo-1.2.0/._a.json": strToU8("junk"),
    });
    const reader = zipReader(bytes);
    expect((await reader.listTree()).sort()).toEqual(["srd/content/a.json", "srd/dragonglass.json"]);
    expect(await reader.readFile("srd/content/a.json")).toBe("[]");
    await expect(reader.readFile("nope.json")).rejects.toThrow();
    const found = await discoverSources(reader, "srd.zip");
    expect(found.sources.map((s) => [s.id, s.dir])).toEqual([["srd", "srd"]]);
  });

  it("reads a zip with files at its top level as it is", async () => {
    const reader = zipReader(zipSync({ "dragonglass.json": strToU8(manifest("x")), "content/a.json": strToU8("[]") }));
    expect((await reader.listTree()).sort()).toEqual(["content/a.json", "dragonglass.json"]);
  });

  it("hashes the files, not the bytes, so the same files zipped again are the same zip", async () => {
    const files = { "a/dragonglass.json": strToU8(manifest("a")), "a/content/x.json": strToU8("[1]") };
    const first = await zipReader(zipSync(files, { level: 0, mtime: new Date(2020, 1, 1) })).contentHash();
    const again = await zipReader(zipSync(files, { level: 9, mtime: new Date(2024, 1, 1) })).contentHash();
    const changed = await zipReader(zipSync({ ...files, "a/content/x.json": strToU8("[2]") })).contentHash();
    expect(first).toMatch(/^sha256:/);
    expect(again).toBe(first);
    expect(changed).not.toBe(first);
  });

  it("throws on bytes that aren't a zip", () => {
    expect(() => zipReader(strToU8("not a zip"))).toThrow();
  });
});

describe("memoryReader", () => {
  it("ignores a leading slash", async () => {
    const reader = memoryReader({ "/a.json": "1" });
    expect(await reader.listTree()).toEqual(["a.json"]);
    expect(await reader.readFile("./a.json")).toBe("1");
  });
});
