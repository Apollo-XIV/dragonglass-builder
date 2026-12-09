/**
 * TEMPORARY (sources rework, W3b): applies patch layers to loaded sources *before* the content
 * index sees them, standing in for `ContentIndex.build(sources, { patches })` until W4's
 * overlay lands in `core/content/index.ts`. At merge, `buildContentIndex` below becomes
 * `ContentIndex.build(sources, { patches, overlayCache })` and this file goes.
 *
 * It honours the evaluation order (spec §1): first-wins shadowing among sources, then every
 * layer in order. A patched entity replaces its winner in the winning source, so origins keep
 * naming the supplying source; a `delete` removes the id from every source; a `put` of a new id
 * joins the first source. The shared `LoadedSource`s are never mutated.
 */

import { ContentIndex, type LoadedSource } from "../core/content";
import { validateElement } from "../core/content/validate";
import { applyPatches, isDeleted, type PatchLayer } from "../core/patch";
import type { Diagnostic, Element } from "../core/types";

export interface OverlayShimResult {
  sources: LoadedSource[];
  diagnostics: Diagnostic[];
}

const idOf = (raw: unknown): string | undefined =>
  raw && typeof raw === "object" && typeof (raw as { id?: unknown }).id === "string" ? (raw as { id: string }).id : undefined;

export function applyOverlay(sources: readonly LoadedSource[], layers: readonly PatchLayer[]): OverlayShimResult {
  if (!layers.length) return { sources: [...sources], diagnostics: [] };
  const winner = new Map<string, { source: number; at: number }>();
  sources.forEach((src, s) =>
    src.elements.forEach((raw, at) => {
      const id = idOf(raw);
      if (id && !winner.has(id)) winner.set(id, { source: s, at });
    }),
  );
  const lookup = (id: string): Element | undefined => {
    const w = winner.get(id);
    return w ? (sources[w.source].elements[w.at] as Element) : undefined;
  };
  const result = applyPatches(lookup, layers, {
    validate: (el) => validateElement(el).diagnostics,
  });

  const copies = sources.map((src) => ({ ...src, elements: [...src.elements], elementFiles: src.elementFiles ? [...src.elementFiles] : undefined }));
  const deleted = new Set<string>();
  for (const [id, value] of result.entities) {
    if (isDeleted(value)) {
      deleted.add(id);
      continue;
    }
    const w = winner.get(id);
    if (w) copies[w.source].elements[w.at] = value;
    else {
      const first = copies.findIndex((c) => c.key) >= 0 ? copies.findIndex((c) => c.key) : 0;
      copies[first].elements.push(value);
      copies[first].elementFiles?.push("(patch)");
    }
  }
  if (deleted.size)
    for (const c of copies) {
      const keep = c.elements.map((raw) => !deleted.has(idOf(raw) ?? ""));
      c.elements = c.elements.filter((_, i) => keep[i]);
      if (c.elementFiles) c.elementFiles = c.elementFiles.filter((_, i) => keep[i]);
    }

  const diagnostics: Diagnostic[] = [];
  for (const r of result.report) {
    for (const s of r.stale)
      diagnostics.push({ severity: "warning", code: "invalid-element", message: `${r.layer}: op ${s.index} (${s.op} ${s.id}${s.path ? ` ${s.path}` : ""}) is stale: ${s.message}`, subject: s.id, source: r.layer });
    for (const o of r.orphans)
      diagnostics.push({ severity: "warning", code: "invalid-element", message: `${r.layer}: op ${o.index} (${o.op} ${o.id}) is an orphan: ${o.message}`, subject: o.id, source: r.layer });
    for (const o of r.invalid)
      diagnostics.push({ severity: "error", code: "invalid-element", message: `${r.layer}: op ${o.index} (${o.op} ${o.id}) can't apply: ${o.message}`, subject: o.id, source: r.layer });
  }
  return { sources: copies, diagnostics };
}

/** The one call the plugin makes to build an index from a scope's sources and patch layers. */
export function buildContentIndex(sources: LoadedSource[], patches: PatchLayer[]): ContentIndex {
  const { sources: overlaid, diagnostics } = applyOverlay(sources, patches);
  const index = ContentIndex.build(overlaid);
  index.diagnostics.push(...diagnostics);
  return index;
}
