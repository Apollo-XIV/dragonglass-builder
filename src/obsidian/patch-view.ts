/**
 * A minimal read-only summary of a `.5epatch` or `.5etable` file (spec §4.4): plain text, no
 * design. Phase 2 replaces it. The summaries are pure so they can be tested without a view.
 */

import { FileView, type WorkspaceLeaf } from "obsidian";
import { parsePatch } from "../core/patch";
import { localLayerId } from "../core/content/source-bundle";
import { normaliseVaultPath, parseSourceKey } from "../core/sources";
import type { SourcesFile } from "../core/types";
import { describeLocationRef } from "./settings";
import type DragonglassPlugin from "../main";

export const PATCH_VIEW = "dragonglass-patch-view";

/** One row of a summary: a label and its text. */
export type SummaryLine = [label: string, value: string];

export interface Summary {
  title: string;
  lines: SummaryLine[];
  error?: string;
}

/** Where a local patch is applied: the vault, and the characters whose `sources.5e` turn it on or off. */
export interface PatchUse {
  vault: "enabled" | "disabled" | "not listed";
  /** Character folders and what each says. */
  characters: { folder: string; state: "enabled" | "disabled" | "own patch" }[];
}

/** Stale and orphan ops of one layer, from the overlay reports of the indexes built so far; undefined when none applied it. */
export function layerCounts(reports: readonly { layer: string; stale: unknown[]; orphans: unknown[] }[][], layer: string): { stale: number; orphan: number } | undefined {
  const mine = reports.flat().filter((r) => r.layer === layer);
  if (!mine.length) return undefined;
  return { stale: Math.max(...mine.map((r) => r.stale.length)), orphan: Math.max(...mine.map((r) => r.orphans.length)) };
}

export function summarisePatchFile(text: string, path: string, use?: PatchUse, layer?: { stale: number; orphan: number }): Summary {
  const parsed = parsePatch(text);
  const title = parsed.patch?.name ?? (path.split("/").pop() ?? path);
  if (!parsed.patch) return { title, lines: [], error: parsed.diagnostics.map((d) => d.message).join("\n") || "Not a patch file" };
  const p = parsed.patch;
  const authors = (p.authors ?? []).map((a) => (a.github ? `${a.name} (@${a.github})` : a.name)).join(", ");
  const counts = new Map<string, number>();
  for (const op of p.ops) counts.set(op.op, (counts.get(op.op) ?? 0) + 1);
  const lines: SummaryLine[] = [
    ["Name", p.name ?? "(none)"],
    ...(p.description ? ([["Description", p.description]] as SummaryLine[]) : []),
    ["Authors", authors || "(none)"],
    ["Operations", `${p.ops.length}${counts.size ? ` (${[...counts].map(([op, n]) => `${n} ${op}`).join(", ")})` : ""}`],
  ];
  if (use) {
    lines.push(["Vault", use.vault]);
    lines.push(["Characters", use.characters.length ? use.characters.map((c) => `${c.folder} (${c.state})`).join(", ") : "none say anything about it"]);
  }
  lines.push(["Stale / orphan ops", layer ? `${layer.stale} stale, ${layer.orphan} orphaned` : "not applied in any loaded scope"]);
  if (parsed.diagnostics.length) lines.push(["Problems", parsed.diagnostics.map((d) => d.message).join("; ")]);
  return { title, lines };
}

/**
 * `nameOf` names a source by its key (its manifest name, when the vault has read it); without
 * one, a key reads as its manifest id and location, never as a bare key.
 */
export function summariseTableFile(text: string, path: string, nameOf?: (key: string) => string | undefined): Summary {
  const title = path.split("/").pop() ?? path;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { title, lines: [], error: `Not valid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (!raw || typeof raw !== "object" || (raw as { format?: unknown }).format !== "dragonglass-table")
    return { title, lines: [], error: 'Not a table profile: no "format": "dragonglass-table"' };
  const t = raw as {
    name?: string;
    description?: string;
    locations?: { type: "github" | "vault" | "path" | "url" | "zip"; location: string; pin?: string }[];
    sources?: { source: string; enabled?: boolean }[];
    patches?: unknown[];
  };
  const lines: SummaryLine[] = [
    ["Name", t.name ?? "(none)"],
    ["Description", t.description || "(none)"],
    ["Locations", (t.locations ?? []).map((l) => describeLocationRef(l)).join("; ") || "(none)"],
    ["Sources", (t.sources ?? []).map((s) => `${sourceLabel(s.source, nameOf)}${s.enabled === false ? " (off)" : ""}`).join("; ") || "(none)"],
    ["Embedded patches", String((t.patches ?? []).length)],
  ];
  return { title: t.name ?? title, lines };
}

function sourceLabel(key: string, nameOf?: (key: string) => string | undefined): string {
  const named = nameOf?.(key);
  if (named) return named;
  const parsed = parseSourceKey(key);
  return parsed ? `${parsed.id} (${parsed.location})` : key;
}

/** What a vault's settings and the characters' `sources.5e` files say about one local patch. */
export function patchUse(path: string, vault: { localPatches: { path: string; enabled: boolean }[] }, characters: { folder: string; file: Partial<SourcesFile> }[]): PatchUse {
  const clean = normaliseVaultPath(path);
  const entry = vault.localPatches.find((e) => normaliseVaultPath(e.path) === clean);
  const out: PatchUse = { vault: entry ? (entry.enabled ? "enabled" : "disabled") : "not listed", characters: [] };
  for (const { folder, file } of characters) {
    const toggle = file.patchToggles?.[clean] ?? file.patchToggles?.[path];
    const own = file.localPatches?.find((e) => normaliseVaultPath(e.path) === clean);
    if (own) out.characters.push({ folder, state: own.enabled ? "own patch" : "disabled" });
    else if (toggle !== undefined) out.characters.push({ folder, state: toggle ? "enabled" : "disabled" });
  }
  return out;
}

/** The view: one read-only page of labelled lines. */
export class PatchFileView extends FileView {
  allowNoFile = false;

  constructor(
    leaf: WorkspaceLeaf,
    private readonly plugin: DragonglassPlugin,
  ) {
    super(leaf);
  }

  getViewType(): string {
    return PATCH_VIEW;
  }

  getDisplayText(): string {
    return this.file?.basename ?? "Patch";
  }

  getIcon(): string {
    return "file-diff";
  }

  async onLoadFile(file: NonNullable<FileView["file"]>): Promise<void> {
    const text = await this.app.vault.read(file);
    const summary =
      file.extension === "5etable"
        ? summariseTableFile(text, file.path, (key) => this.plugin.catalog.sources().find((s) => s.key === key)?.name)
        : summarisePatchFile(
            text,
            file.path,
            patchUse(file.path, this.plugin.settings, await this.plugin.characterSourcesFiles()),
            layerCounts(this.plugin.scopes.builtScopes().map((b) => b.index.overlayReport()), localLayerId(file.path)),
          );
    const root = this.contentEl;
    root.empty();
    root.addClass("dg-export-view");
    root.createEl("h2", { text: summary.title });
    if (summary.error) {
      root.createEl("p", { text: summary.error });
      return;
    }
    const list = root.createEl("dl");
    for (const [label, value] of summary.lines) {
      list.createEl("dt", { text: label });
      list.createEl("dd", { text: value });
    }
  }

  async onUnloadFile(): Promise<void> {
    this.contentEl.empty();
  }
}
