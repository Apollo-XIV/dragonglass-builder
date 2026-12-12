/**
 * What the content manager's main screen shows, read from the catalog: the rows of its three
 * sections, what each row needs attention for, and — at a character's scope — which sections
 * the character overrides and what resetting one does. Pure, so it is tested without a view.
 */

import type { Catalog, CatalogScope, LocationView } from "../../../core/content/catalog";
import { matchesFilter } from "../../../core/content/source-filter";
import type { SourcebookCategory, SourcesFile } from "../../../core/types";
import { errorCount, isMissing } from "./sources";

export type SectionId = "sourcebooks" | "patches" | "sources";

export const SECTIONS: readonly SectionId[] = ["sourcebooks", "patches", "sources"];

/** A state a row can be in that wants looking at. Its details are in the section's Edit screen. */
export type Attention = "error" | "missing" | "update" | "new" | "stale" | "orphan";

/** The order a header lists its badges in, most pressing first. */
export const ATTENTION_ORDER: readonly Attention[] = ["error", "missing", "update", "new", "stale", "orphan"];

export interface BookRow {
  id: string;
  name: string;
  abbreviation?: string;
  category?: SourcebookCategory;
}

export interface PatchRow {
  id: string;
  name: string;
  /** Shipped: the file inside its source; local: the vault path. */
  file: string;
  kind: "shipped" | "local";
  opCount?: number;
  /** When the file last changed, for a local patch. */
  modified?: number;
  enabled: boolean;
  readOnly: boolean;
  attention: Attention[];
}

export interface SourceRow {
  key: string;
  name: string;
  /** The repo or path it is read from. */
  where: string;
  bookCount: number;
  rulesetBadge?: string;
  enabled: boolean;
  readOnly: boolean;
  attention: Attention[];
}

export interface Overview {
  sourcebooks: BookRow[];
  patches: PatchRow[];
  sources: SourceRow[];
}

export interface OverviewOptions {
  /** When a vault file last changed, for a local patch's row. */
  modified?: (path: string) => number | undefined;
}

export function overview(catalog: Catalog, scope: CatalogScope, options: OverviewOptions = {}): Overview {
  const sources = catalog.sources(scope);
  const locations = new Map<string, LocationView>(catalog.locations(scope).map((l) => [l.key, l]));
  return {
    sourcebooks: enabledSourcebooks(catalog, scope),
    patches: catalog.patches(scope).map((p) => {
      const modified = p.kind === "local" ? options.modified?.(p.file) : undefined;
      return {
        id: p.id,
        name: p.name,
        file: p.file,
        kind: p.kind,
        ...(p.opCount !== undefined ? { opCount: p.opCount } : {}),
        ...(modified !== undefined ? { modified } : {}),
        enabled: p.enabled,
        readOnly: p.readOnly,
        attention: [...(p.stale ? (["stale"] as const) : []), ...(p.orphan ? (["orphan"] as const) : [])],
      };
    }),
    sources: sources.map((s) => {
      const location = locations.get(s.location);
      const attention: Attention[] = [];
      if (isMissing(s)) attention.push("missing");
      else if (errorCount(s)) attention.push("error");
      if (location?.updateAvailable) attention.push("update");
      if (s.isNew) attention.push("new");
      return {
        key: s.key,
        name: s.name,
        where: location?.name ?? s.location,
        bookCount: s.sourcebooks.length,
        ...(s.rulesetBadge ? { rulesetBadge: s.rulesetBadge } : {}),
        enabled: s.enabled,
        readOnly: s.readOnly,
        attention,
      };
    }),
  };
}

/**
 * The sourcebooks in force: every book an enabled source supplies that the scope's allow-list
 * lets through, in load order and each once.
 */
export function enabledSourcebooks(catalog: Catalog, scope: CatalogScope): BookRow[] {
  const { filter } = catalog.filter(scope);
  const out: BookRow[] = [];
  const seen = new Set<string>();
  for (const source of catalog.sources(scope)) {
    if (!source.enabled || source.missing) continue;
    for (const id of source.sourcebooks) {
      if (seen.has(id)) continue;
      seen.add(id);
      const book = catalog.sourcebook(id, scope);
      const ref = { id, label: book?.abbreviation ?? id, name: book?.name ?? id, ...(book?.ruleset ? { ruleset: book.ruleset } : {}) };
      if (!matchesFilter(filter, ref)) continue;
      out.push({
        id,
        name: book?.name ?? id,
        ...(book?.abbreviation ? { abbreviation: book.abbreviation } : {}),
        ...(book?.category ? { category: book.category } : {}),
      });
    }
  }
  return out;
}

/** A header's badges: how many rows are in each state, most pressing first, none for a state no row is in. */
export function badgeCounts(rows: readonly { attention: readonly Attention[] }[]): { state: Attention; count: number }[] {
  return ATTENTION_ORDER.map((state) => ({ state, count: rows.filter((r) => r.attention.includes(state)).length })).filter((b) => b.count > 0);
}

const ATTENTION_LABELS: Record<Attention, [one: string, many: string]> = {
  error: ["has an error", "have errors"],
  missing: ["is missing", "are missing"],
  update: ["has an update", "have updates"],
  new: ["is new", "are new"],
  stale: ["has stale edits", "have stale edits"],
  orphan: ["has orphaned edits", "have orphaned edits"],
};

/** What a badge says to a screen reader and in its tooltip: "2 have stale edits". */
export function attentionLabel(state: Attention, count?: number): string {
  const [one, many] = ATTENTION_LABELS[state];
  if (count === undefined) return one.charAt(0).toUpperCase() + one.slice(1);
  return `${count} ${count === 1 ? one : many}`;
}

// -- a character's overrides --------------------------------------------------

/** Whether a character's `sources.5e` says anything of its own about a section. */
export function overrides(file: Partial<SourcesFile> | undefined, section: SectionId): boolean {
  if (!file) return false;
  switch (section) {
    case "sourcebooks":
      return file.sourcebookFilter !== undefined;
    case "patches":
      return !!Object.keys(file.patchToggles ?? {}).length || !!file.localPatches?.length || !!file.localPatchOrder?.length;
    case "sources":
      return !!file.locations?.length || !!file.sources?.length || !!file.disabled?.length;
  }
}

/** The file with what it says about a section taken out, so the vault's settings apply again. */
export function resetSection<T extends Partial<SourcesFile>>(file: T, section: SectionId): T {
  const next = { ...file };
  switch (section) {
    case "sourcebooks":
      delete next.sourcebookFilter;
      delete next.seenSourcebooks;
      break;
    case "patches":
      delete next.patchToggles;
      delete next.localPatches;
      delete next.localPatchOrder;
      break;
    case "sources":
      delete next.locations;
      delete next.sources;
      delete next.disabled;
      break;
  }
  return next;
}

/** The reset dialog's words: exactly what goes, and that the vault's settings come back. */
export function resetMessage(file: Partial<SourcesFile>, section: SectionId, name: string): string {
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const parts: string[] = [];
  switch (section) {
    case "sourcebooks":
      return `This removes ${name}'s own sourcebook allow-list. ${name} then uses the vault's allow-list.`;
    case "patches": {
      const toggles = Object.keys(file.patchToggles ?? {}).length;
      const local = file.localPatches?.length ?? 0;
      if (toggles) parts.push(`clears ${name}'s own on/off settings for ${count(toggles, "patch", "patches")}`);
      if (local) parts.push(`stops ${count(local, "patch file", "patch files")} added for ${name} alone from applying (the files stay in the vault)`);
      if (file.localPatchOrder?.length) parts.push(`puts the patches back in the vault's order`);
      return `This ${parts.join(" and ")}. ${name}'s patches then follow the vault's settings.`;
    }
    case "sources": {
      const added = [
        ...(file.locations?.length ? [count(file.locations.length, "location", "locations")] : []),
        ...(file.sources?.length ? [count(file.sources.length, "source", "sources")] : []),
      ];
      const disabled = file.disabled?.length ?? 0;
      if (added.length) parts.push(`removes the ${added.join(" and ")} added for ${name} alone`);
      if (disabled) parts.push(`switches ${count(disabled, "vault source", "vault sources")} ${name} had switched off back on`);
      return `This ${parts.join(" and ")}. ${name}'s sources then follow the vault's settings.`;
    }
  }
}

/** "just now", "5 min ago", "3 h ago", "2 d ago", then the date. */
export function sinceLabel(time: number, now: number): string {
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 14) return `${days} d ago`;
  return new Date(time).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
