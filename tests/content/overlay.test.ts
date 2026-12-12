/**
 * The overlay through the content index (spec §7, §11): patches laid over the merged sources
 * before anything is indexed, the origin a patched element carries, and the cache.
 */

import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ContentIndex, type LoadedSource } from "../../src/core/content";
import { OverlayCache } from "../../src/core/content/overlay-cache";
import { bundleToLoadedSource, shippedPatchLayers } from "../../src/core/content/source-bundle";
import { applyPatches, hashValue, type PatchLayer, type PatchOp } from "../../src/core/patch";
import { parseSourceManifest } from "../../src/core/sources/manifest";
import type { Element } from "../../src/core/types";
import { loadSourceFromDisk } from "../../src/node/load-source";
import { layer } from "../patch/fixtures";

const CORE = loadSourceFromDisk(join(__dirname, "..", "..", "content", "core"));
const PALADIN = "srd:class:paladin";
const SRD51 = "github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd";
const ALL = "github:apollo-xiv/dragonglass-source-5e-all#srd";
const paladin = (hitDie = 10) => ({ id: PALADIN, kind: "class", name: "Paladin", source: "srd", hitDie, tags: ["srd-class"] });
const book = { id: "srd", kind: "sourcebook", name: "SRD", source: "srd", abbreviation: "SRD", ruleset: "2014" };

function source(key: string, elements: unknown[], version?: string): LoadedSource {
  const id = key.split("#").pop()!;
  return { key, id, name: `${id} from ${key.split("#")[0]}`, elements, ...(version ? { version } : {}) };
}

const errorsOf = (index: ContentIndex, code: string) => index.diagnostics.filter((d) => d.code === code);
const fix = (hitDie: number): PatchLayer => layer("local:fixes.5epatch", [{ op: "set", id: PALADIN, path: "hitDie", value: 12, base: hashValue(hitDie) }]);

describe("the overlap scenario", () => {
  const a = () => source(SRD51, [book, paladin(10)]);
  const b = (hitDie = 10) => source(ALL, [book, paladin(hitDie)]);

  for (const [label, sources] of [
    ["the public SRD 5.1 alone", () => [a()]],
    ["5e-all's srd alone", () => [b()]],
    ["both, 5.1 first", () => [a(), b()]],
    ["both, 5e-all first", () => [b(), a()]],
  ] as const) {
    it(`applies a fix to ${PALADIN} supplied by ${label}`, () => {
      const loaded = sources();
      const index = ContentIndex.build([...loaded, CORE], { patches: [fix(10)] });
      expect(index.get(PALADIN)?.hitDie).toBe(12);
      expect(index.unpatched(PALADIN)?.hitDie).toBe(10);
      expect(index.origin(PALADIN)).toMatchObject({ key: loaded[0].key, source: "srd", patched: true });
      expect(index.suppliers(PALADIN)).toEqual(loaded.map((s) => s.key));
      expect(errorsOf(index, "stale-op")).toEqual([]);
    });
  }

  it("reports the op stale when the winning supplier differs on the patched field, and still applies it", () => {
    const quiet = ContentIndex.build([a(), b(8), CORE], { patches: [fix(10)] });
    expect(errorsOf(quiet, "stale-op")).toEqual([]);

    const index = ContentIndex.build([b(8), a(), CORE], { patches: [fix(10)] });
    expect(index.get(PALADIN)?.hitDie).toBe(12);
    const [stale] = errorsOf(index, "stale-op");
    expect(stale).toMatchObject({ severity: "warning", subject: PALADIN, path: "hitDie", layer: "local:fixes.5epatch", opIndex: 0 });
    expect(index.overlayReport()[0].stale).toHaveLength(1);
  });

  it("records shadowing by key, not by the manifest id the two sources share", () => {
    const index = ContentIndex.build([a(), b(), CORE]);
    expect(index.overrideFor(PALADIN)).toEqual({ id: PALADIN, winner: SRD51, shadowed: [ALL] });
    expect(index.sources.map((s) => s.id)).toEqual(["srd", "srd", "core"]);
    expect(new Set(index.sources.map((s) => s.key)).size).toBe(3);
  });
});

describe("the overlay's ops through the index", () => {
  const sword = { id: "srd:item:longsword", kind: "weapon", name: "Longsword", source: "srd", tags: ["martial"] };
  const base = () => [source(SRD51, [book, paladin(), sword]), CORE];
  const build = (...ops: PatchOp[]) => ContentIndex.build(base(), { patches: [{ id: "local:hb.5epatch", name: "Homebrew", patch: { format: "dragonglass-patch", schemaVersion: 1, ops } }] });

  it("puts a new id, with an origin naming the patch layer", () => {
    const feat = { id: "hb:feat:sturdy", kind: "feat", name: "Sturdy", source: "srd" } as Element;
    const index = build({ op: "put", id: feat.id, value: feat });
    expect(index.get(feat.id)?.name).toBe("Sturdy");
    expect(index.byKind("feat").map((e) => e.id)).toEqual([feat.id]);
    expect(index.origin(feat.id)).toMatchObject({ key: "local:hb.5epatch", layer: "local:hb.5epatch", sourceName: "Homebrew", patched: true });
    expect(index.suppliers(feat.id)).toEqual([]);
  });

  it("deletes an id, keeping the unpatched winner readable", () => {
    const index = build({ op: "delete", id: sword.id });
    expect(index.get(sword.id)).toBeUndefined();
    expect(index.byKind("weapon")).toEqual([]);
    expect(index.query({ tags: ["martial"] })).toEqual([]);
    expect(index.origin(sword.id)).toBeUndefined();
    expect(index.isDeleted(sword.id)).toBe(true);
    expect(index.unpatched(sword.id)?.name).toBe("Longsword");
  });

  it("indexes by the patched tags", () => {
    const index = build({ op: "include", id: sword.id, path: "tags", values: ["versatile"] });
    expect(index.query({ tags: ["versatile"] }).map((e) => e.id)).toEqual([sword.id]);
    expect(index.patchedPaths(sword.id)).toEqual(["tags"]);
    expect(index.blame(sword.id, "tags")[0].ops).toEqual([{ layer: "local:hb.5epatch", index: 0 }]);
  });

  it("patches a kind definition before aliases are read", () => {
    const talent = { id: "hb:talent:lucky", kind: "talent", name: "Lucky", source: "srd" };
    const loaded = [source(SRD51, [book, talent]), CORE];
    const plain = ContentIndex.build(loaded);
    expect(plain.get(talent.id)?.kind).toBe("talent");
    const index = ContentIndex.build(loaded, {
      patches: [layer("local:alias.5epatch", [{ op: "include", id: "core:kind:feat", path: "aliases", values: ["talent"] }])],
    });
    expect(index.get(talent.id)?.kind).toBe("feat");
    expect(index.byKind("feat").map((e) => e.id)).toEqual([talent.id]);
    expect(index.kindDef("feat")?.aliases).toEqual(["talent"]);
  });

  it("falls back to the unpatched element when the patched one fails validation", () => {
    const index = build({ op: "unset", id: sword.id, path: "name" });
    expect(index.get(sword.id)?.name).toBe("Longsword");
    expect(index.isPatched(sword.id)).toBe(false);
    const [bad] = errorsOf(index, "invalid-patch");
    expect(bad).toMatchObject({ severity: "error", subject: sword.id, layer: "local:hb.5epatch", opIndex: 0 });
    expect(bad.message).toContain("unpatched element is used");
  });

  it("reports an orphan as a warning and an unappliable op as an error, naming layer and op", () => {
    const index = build(
      { op: "set", id: "srd:spell:wish", path: "name", value: "Wish" },
      { op: "set", id: sword.id, path: "name.first", value: "x" },
    );
    expect(errorsOf(index, "orphan-op")).toEqual([
      expect.objectContaining({ severity: "warning", subject: "srd:spell:wish", layer: "local:hb.5epatch", opIndex: 0 }),
    ]);
    expect(errorsOf(index, "invalid-patch")).toEqual([
      expect.objectContaining({ severity: "error", subject: sword.id, layer: "local:hb.5epatch", opIndex: 1 }),
    ]);
    expect(errorsOf(index, "orphan-op")[0].message).toMatch(/^Homebrew op 0 \(set srd:spell:wish name\)/);
  });

  it("builds exactly as before with no patches", () => {
    const index = ContentIndex.build(base());
    expect(index.overlay).toBeUndefined();
    expect(index.isPatched(PALADIN)).toBe(false);
    expect(index.blame(PALADIN)).toEqual([]);
  });
});

describe("shipped patches", () => {
  const manifest = parseSourceManifest(
    JSON.stringify({
      format: "dragonglass-source",
      schemaVersion: 2,
      id: "srd",
      name: "SRD",
      patches: [
        { file: "patches/errata.5epatch", name: "Errata", locked: true, default: false },
        { file: "patches/gritty.5epatch", name: "Gritty", group: "rest", default: false },
        { file: "patches/epic.5epatch", name: "Epic", group: "rest" },
        { file: "patches/gone.5epatch", name: "Gone" },
      ],
    }),
  ).manifest!;
  const text = (value: number) => JSON.stringify({ format: "dragonglass-patch", schemaVersion: 1, ops: [{ op: "set", id: PALADIN, path: "hitDie", value }] });
  const loaded = bundleToLoadedSource({
    key: SRD51,
    manifest,
    files: [{ path: "content/a.json", text: JSON.stringify([book, paladin()]) }],
    patches: [
      { path: "patches/errata.5epatch", text: text(11) },
      { path: "patches/gritty.5epatch", text: text(6) },
      { path: "patches/epic.5epatch", text: text(12) },
    ],
  });

  it("reads them by manifest file and reports one that is missing", () => {
    expect(loaded.patches?.map((p) => [p.file, !!p.patch])).toEqual([
      ["patches/errata.5epatch", true],
      ["patches/gritty.5epatch", true],
      ["patches/epic.5epatch", true],
      ["patches/gone.5epatch", false],
    ]);
    expect(loaded.diagnostics?.filter((d) => d.severity === "error")).toEqual([expect.objectContaining({ code: "invalid-patch", layer: `${SRD51}/patches/gone.5epatch`, sourceKey: SRD51 })]);
  });

  it("lays the enabled ones in manifest order, honouring locked and group", () => {
    expect(shippedPatchLayers([loaded]).map((l) => l.name)).toEqual(["Errata", "Epic"]);
    expect(shippedPatchLayers([loaded], () => [{ "patches/gritty.5epatch": true }]).map((l) => l.name)).toEqual(["Errata", "Gritty"]);
    const index = ContentIndex.build([loaded, CORE], { patches: shippedPatchLayers([loaded]) });
    expect(index.get(PALADIN)?.hitDie).toBe(12);
    expect(index.blame(PALADIN, "hitDie")[0]).toMatchObject({ ops: [{ layer: `${SRD51}/patches/epic.5epatch`, index: 0 }], overrode: [{ layer: `${SRD51}/patches/errata.5epatch`, index: 0 }] });
  });
});

describe("the overlay cache", () => {
  const counting = () => {
    const apply = vi.fn(applyPatches);
    return { apply, cache: new OverlayCache({ apply }) };
  };
  const sources = (version = "v1") => [source(SRD51, [book, paladin()], version), CORE];

  it("computes the overlay once per configuration", () => {
    const { apply, cache } = counting();
    const loaded = sources();
    const layers = [fix(10)];
    const first = ContentIndex.build(loaded, { patches: layers, overlayCache: cache });
    const second = ContentIndex.build(loaded, { patches: layers, overlayCache: cache });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(second.get(PALADIN)?.hitDie).toBe(12);
    expect(second.overlay).toBe(first.overlay);
    // A fresh read of the same pin is the same configuration; core has no version, so it is
    // known by the object, which is the same one here.
    ContentIndex.build(sources(), { patches: [fix(10)], overlayCache: cache });
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("recomputes when any component changes, and keeps each configuration", () => {
    const { apply, cache } = counting();
    const vault = { sources: sources(), layers: [fix(10)] };
    const run = (c: { sources: LoadedSource[]; layers: PatchLayer[] }) => ContentIndex.build(c.sources, { patches: c.layers, overlayCache: cache });

    run(vault);
    run({ ...vault, sources: sources("v2") }); // a new pin
    run({ ...vault, layers: [fix(8)] }); // a patch's content changed
    run({ ...vault, layers: [fix(10), layer("local:more.5epatch", [])] }); // a patch enabled
    run({ ...vault, sources: [...vault.sources].reverse() }); // load order
    const character = { sources: [source(ALL, [book, paladin()], "v1"), ...vault.sources], layers: vault.layers };
    run(character); // a character's own configuration
    expect(apply).toHaveBeenCalledTimes(6);

    run(vault);
    run(character);
    expect(apply).toHaveBeenCalledTimes(6);
    expect(cache.size).toBe(6);
  });

  it("keys a layer by its content, not by the object", () => {
    const cache = new OverlayCache();
    const loaded = sources();
    expect(cache.keyFor(loaded, [fix(10)])).toBe(cache.keyFor(loaded, [fix(10)]));
    expect(cache.keyFor(loaded, [fix(10)])).not.toBe(cache.keyFor(loaded, [fix(9)]));
  });

  it("drops the least recently used configuration past its limit", () => {
    const apply = vi.fn(applyPatches);
    const cache = new OverlayCache({ apply, limit: 2 });
    const loaded = sources();
    const build = (hitDie: number) => ContentIndex.build(loaded, { patches: [fix(hitDie)], overlayCache: cache });
    build(1);
    build(2);
    build(1);
    build(3); // drops 2
    build(1);
    expect(apply).toHaveBeenCalledTimes(3);
    build(2);
    expect(apply).toHaveBeenCalledTimes(4);
  });
});
