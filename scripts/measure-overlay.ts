/**
 * Measures the overlay (spec §7): `ContentIndex.build` on a big content set with and without
 * a few hundred patch ops, and applying the ops alone. Median of several runs each.
 *
 *   npx tsx scripts/measure-overlay.ts [location] [runs]
 *
 * The location defaults to ../dragonglass-source-5e-all, from the working directory. It is read only. A folder with a
 * `dragonglass.json` is a source; until that repo is regenerated, a folder with the old
 * `source.json` is read too, with a manifest made from it in memory. Part keys are filled in
 * memory (`fillPartKeys`) so keyed-modifier ops have something to address.
 *
 * For a phone-class figure, run it under a CPU quota, e.g.:
 *
 *   systemd-run --user --scope -p CPUQuota=25% -p AllowedCPUs=0 npx tsx scripts/measure-overlay.ts
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { ContentIndex, type LoadedSource } from "../src/core/content";
import { fillPartKeys } from "../src/core/content/part-keys";
import { bundleToLoadedSource, syntheticManifest } from "../src/core/content/source-bundle";
import { validateElement } from "../src/core/content/validate";
import { applyPatches, hashValue, type PatchLayer, type PatchOp } from "../src/core/patch";
import { parseSourceManifest } from "../src/core/sources/manifest";
import type { Element } from "../src/core/types";
import { diskSourceKey, listJsonFiles } from "../src/node/load-source";

const location = resolve(process.argv[2] ?? "../dragonglass-source-5e-all");
const RUNS = Number(process.argv[3] ?? 9);

function loadAll(root: string): LoadedSource[] {
  const out: LoadedSource[] = [];
  for (const dir of readdirSync(root).sort()) {
    const full = join(root, dir);
    if (!statSync(full).isDirectory() || dir.startsWith(".")) continue;
    const modern = join(full, "dragonglass.json");
    const legacy = join(full, "source.json");
    let manifest = existsSync(modern) ? parseSourceManifest(readFileSync(modern, "utf8")).manifest : undefined;
    if (!manifest && existsSync(legacy)) {
      const old = JSON.parse(readFileSync(legacy, "utf8")) as { id: string; name?: string; sourcebooks?: string[] };
      manifest = { ...syntheticManifest(old.id, old.name ?? old.id), sourcebooks: old.sourcebooks ?? [] };
    }
    if (!manifest) continue;
    const files = listJsonFiles(join(full, "content")).map((path) => ({ path, text: readFileSync(path, "utf8") }));
    const loaded = bundleToLoadedSource({ key: diskSourceKey(root, manifest.id), version: "measure", manifest, files });
    loaded.elements = loaded.elements.map((el) => fillPartKeys(el));
    out.push(loaded);
  }
  return out;
}

/** A few hundred ops of the kinds a real patch carries, spread over four layers. */
function makeLayers(index: ContentIndex): PatchLayer[] {
  const pick = (kind: string, n: number, step = 7) => index.byKind(kind).filter((_, i) => i % step === 0).slice(0, n);
  const ops: PatchOp[][] = [[], [], [], []];
  const push = (layer: number, op: PatchOp) => ops[layer].push(op);

  for (const cls of pick("class", 25, 1)) {
    push(0, { op: "set", id: cls.id, path: "name", value: `${cls.name} (errata)`, base: hashValue(cls.name) });
    if (typeof cls.hitDie === "number") push(0, { op: "set", id: cls.id, path: "hitDie", value: cls.hitDie + 2, base: hashValue(cls.hitDie) });
    push(1, { op: "include", id: cls.id, path: "tags", values: ["homebrew-tweaked"] });
  }
  for (const spell of pick("spell", 120)) {
    push(1, { op: "include", id: spell.id, path: "tags", values: ["house-rule"] });
    push(2, { op: "set", id: spell.id, path: "text", value: `${String(spell.text ?? "")}\n\nHouse rule applies.`, base: hashValue(spell.text) });
  }
  let keyed = 0;
  for (const el of index.all()) {
    if (keyed >= 80) break;
    const mod = (el.modifiers ?? []).find((m) => typeof (m as { key?: unknown }).key === "string" && typeof m.value === "number");
    if (!mod) continue;
    const key = (mod as { key: string }).key;
    push(2, { op: "set", id: el.id, path: `modifiers[${key}].value`, value: (mod.value as number) + 1, base: hashValue(mod.value) });
    keyed++;
  }
  for (const item of pick("item", 40, 11)) push(3, { op: "delete", id: item.id, base: hashValue(item) });
  for (let i = 0; i < 40; i++)
    push(3, {
      op: "put",
      id: `homebrew:feat:measure-${i}`,
      value: { id: `homebrew:feat:measure-${i}`, kind: "feat", name: `Measured Feat ${i}`, source: index.allSourcebooks()[0].id, text: "A homebrew feat." } as Element,
    });

  return ops.map((list, i) => ({ id: `local:measure-${i}.5epatch`, name: `Measure ${i}`, patch: { format: "dragonglass-patch", schemaVersion: 1, ops: list } }));
}

function median(times: number[]): number {
  const s = [...times].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function time(fn: () => unknown): number[] {
  fn(); // warm-up
  const out: number[] = [];
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    fn();
    out.push(performance.now() - t);
  }
  return out;
}

const t0 = performance.now();
const sources = loadAll(location);
const readMs = performance.now() - t0;
const plain = ContentIndex.build(sources);
const layers = makeLayers(plain);
const opCount = layers.reduce((n, l) => n + l.patch.ops.length, 0);
const patched = ContentIndex.build(sources, { patches: layers });
const report = patched.overlayReport();
const base = (id: string) => plain.unpatched(id);
const validate = (el: Element) => validateElement(el).diagnostics;

const without = time(() => ContentIndex.build(sources));
const withOverlay = time(() => ContentIndex.build(sources, { patches: layers }));
const applyOnly = time(() => applyPatches(base, layers, { validate }));
const applyNoValidate = time(() => applyPatches(base, layers));

const fmt = (ms: number) => `${ms.toFixed(1)} ms`;
console.log(`location: ${location}`);
console.log(`sources: ${sources.map((s) => `${s.id} (${s.elements.length})`).join(", ")}; read + parse + key fill ${fmt(readMs)}`);
console.log(`elements indexed: ${plain.all().length}; ops: ${opCount} in ${layers.length} layers`);
console.log(
  `report: applied ${report.reduce((n, r) => n + r.applied.length, 0)}, stale ${report.reduce((n, r) => n + r.stale.length, 0)}, ` +
    `orphan ${report.reduce((n, r) => n + r.orphans.length, 0)}, invalid ${report.reduce((n, r) => n + r.invalid.length, 0)}, rejected ${patched.overlay?.rejected.size ?? 0}`,
);
console.log(`runs: ${RUNS} (median)`);
console.log(`ContentIndex.build, no patches:   ${fmt(median(without))}`);
console.log(`ContentIndex.build, with overlay: ${fmt(median(withOverlay))}`);
console.log(`applyPatches alone, validating:   ${fmt(median(applyOnly))}`);
console.log(`applyPatches alone, no validate:  ${fmt(median(applyNoValidate))}`);
