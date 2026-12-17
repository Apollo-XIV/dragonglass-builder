/**
 * The content index: every loaded source flattened into one queryable set, with
 * source priority resolving id collisions and kind aliases normalised on the way in, and
 * the enabled patches overlaid on the result before anything is indexed (spec §7).
 */

import type {
  Ability,
  Diagnostic,
  Element,
  Filter,
  KindElement,
  MasteryPropertyElement,
  SkillElement,
  SourceKey,
  SourcebookElement,
  StatPathElement,
  WeaponMasteryElement,
} from "../types";
import { ABILITIES } from "../types";
import { applyPatches } from "../patch/apply";
import { pathContains } from "../patch/path";
import { isDeleted, type BlameEntry, type LayerReport, type OpIssue, type OverlayResult, type PatchLayer } from "../patch/types";
import type { Manifest } from "../sources/manifest";
import { masteryTag } from "./mastery";
import type { OverlayCache } from "./overlay-cache";
import type { ShippedPatch } from "./source-bundle";
import { validateElement } from "./validate";

/**
 * How an orphaned op is reported. A warning: an orphan in someone's local patch is not a
 * fault in their content (the entity may come back with another source or pin, and the op
 * revives). The validate CLI raises orphans in a source's own shipped patches to errors
 * under `--strict`, since a source ought to ship patches that apply to it.
 */
export const ORPHAN_SEVERITY: Diagnostic["severity"] = "warning";

export interface LoadedSource {
  /**
   * The source's identity: `${type}:${location}#${manifest id}` (`sourceKey`). Unique among
   * loaded sources; two locations may both offer a source whose manifest id is `srd`, and
   * their keys still differ. The built-in core is `CORE_SOURCE_KEY`.
   */
  key: SourceKey;
  /** The manifest id. For display and for content that names its source; not unique. */
  id: string;
  /** The manifest name, which is what every view shows. */
  name: string;
  /** The pin or content hash it was read at, for the overlay cache. */
  version?: string;
  /** Its `dragonglass.json`, when it has one; a URL bundle or a failed read may not. */
  manifest?: Manifest;
  /** Raw elements, straight from JSON. Validated here. */
  elements: unknown[];
  /** Source-relative file each element came from, by index. For error messages. */
  elementFiles?: string[];
  /** Problems from fetching or parsing, carried through to the sources panel. */
  diagnostics?: Diagnostic[];
  /** Its shipped patches, read, in manifest order. Which apply is the caller's decision (`shippedPatchLayers`). */
  patches?: ShippedPatch[];
}

/** The key the plugin's built-in core source is loaded under. Not a location: nothing configures it. */
export const CORE_SOURCE_KEY: SourceKey = "builtin:dragonglass#core";

export interface IndexOptions {
  /**
   * Patch layers to overlay on the merged sources, in apply order: the enabled shipped
   * patches (`shippedPatchLayers`), then the enabled local ones. Absent or empty, no overlay.
   */
  patches?: readonly PatchLayer[];
  /** Where to find or keep the overlay, so the same configuration isn't applied twice. */
  overlayCache?: OverlayCache;
  /** Record what each op's base is compared against (`LayerReport.below`), for stamping. Bypasses the cache. */
  hashBelow?: boolean;
}

export interface OverrideRecord {
  id: string;
  /** Key of the source whose element is in use. */
  winner: SourceKey;
  /** Keys of the sources whose element was shadowed, in load order. */
  shadowed: SourceKey[];
}

/** Which source an indexed element came from. */
export interface ElementOrigin {
  /** The supplying source's manifest id; the layer id for an element only a patch puts. */
  source: string;
  /** The supplying source's key; the layer id for an element only a patch puts. */
  key: SourceKey;
  sourceName?: string;
  priority: number;
  /** Source-relative file, when the loader tracked it. */
  file?: string;
  /** A patch changed it, replaced it, or (with `layer`) created it. */
  patched?: boolean;
  /** Set when no source supplies the id and a patch layer `put` it: that layer. */
  layer?: string;
}

/** A loaded source as the index records it. */
export interface IndexedSource {
  key: SourceKey;
  id: string;
  name: string;
  version?: string;
  priority: number;
}

export class ContentIndex {
  private readonly elements = new Map<string, Element>();
  private readonly origins = new Map<string, ElementOrigin>();
  /** Each id's winning element as the sources had it, before any patch. */
  private readonly unpatchedMap = new Map<string, Element>();
  /** Where each id a patch deleted came from, which `origins` no longer holds. */
  private readonly deletedOrigins = new Map<string, ElementOrigin>();
  /** Each id's suppliers, by key, winner first. */
  private readonly suppliersMap = new Map<string, SourceKey[]>();
  private readonly byKindMap = new Map<string, Element[]>();
  private readonly byTag = new Map<string, Element[]>();
  private readonly kindDefinitions = new Map<string, KindElement>();
  private readonly statPaths = new Map<string, StatPathElement>();
  private readonly statPathPatterns: { re: RegExp; def: StatPathElement }[] = [];
  private readonly sourcebooks = new Map<string, SourcebookElement>();
  /**
   * Short class keys mapped to class element ids, for @level(monk) and @table. A key is shared
   * when two sources each have a Cleric, so it keeps every id, in load order.
   */
  private readonly classKeys = new Map<string, string[]>();
  /**
   * Which ability each declared skill uses. `skills.*` is an open family like
   * `senses.*`: core declares the stat path, content declares its members, so the
   * engine carries no list of its own.
   */
  private readonly skillAbilities = new Map<string, Ability>();
  private readonly skillElements = new Map<string, SkillElement>();

  /** Rulesets the user assigned to books that do not declare one, by sourcebook id. */
  private rulesetOverrides: Record<string, string> = {};

  readonly diagnostics: Diagnostic[] = [];
  readonly overrides: OverrideRecord[] = [];
  readonly sources: IndexedSource[] = [];
  /** The patch layers overlaid, in apply order. */
  readonly layers: { id: string; name?: string; opCount: number }[] = [];
  /** What applying them found: per layer, stale, orphan and invalid ops; and blame. Absent without patches. */
  overlay?: OverlayResult;

  /**
   * Sources in priority order, highest first. With `options.patches`, the overlay is laid
   * over the merged sources before anything is indexed (spec §7).
   */
  static build(sources: readonly LoadedSource[], options: IndexOptions = {}): ContentIndex {
    const index = new ContentIndex();
    index.load(sources, options);
    return index;
  }

  private load(sources: readonly LoadedSource[], options: IndexOptions): void {
    // Pass 1: validate, and note which source owns each id. The first source wins.
    const accepted: Element[] = [];
    const shadowed = new Map<string, SourceKey[]>();

    sources.forEach((src, priority) => {
      this.sources.push({ key: src.key, id: src.id, name: src.name, ...(src.version ? { version: src.version } : {}), priority });
      for (const d of src.diagnostics ?? []) this.diagnostics.push({ ...d, sourceKey: d.sourceKey ?? src.key });
      const seen = new Set<string>();
      const where = { source: src.id, sourceKey: src.key };

      src.elements.forEach((raw, i) => {
        const file = src.elementFiles?.[i];
        const { usable, diagnostics } = validateElement(raw);
        for (const d of diagnostics) this.diagnostics.push({ ...d, subject: d.subject ?? src.id, ...where, file: d.file ?? file });
        if (!usable) return;
        const el = raw as Element;

        if (seen.has(el.id)) {
          this.diagnostics.push({
            severity: "error",
            code: "duplicate-id",
            message: `"${el.id}" is defined twice in ${src.name}; the first wins`,
            subject: el.id,
            ...where,
            file,
          });
          return;
        }
        seen.add(el.id);

        const suppliers = this.suppliersMap.get(el.id);
        if (suppliers) {
          // A lower-priority source lost; record it for the "overridden by" badge.
          suppliers.push(src.key);
          const list = shadowed.get(el.id) ?? [];
          list.push(src.key);
          shadowed.set(el.id, list);
          return;
        }
        this.suppliersMap.set(el.id, [src.key]);
        this.origins.set(el.id, { source: src.id, key: src.key, sourceName: src.name, priority, file });
        this.unpatchedMap.set(el.id, el);
        accepted.push(el);
      });
    });

    for (const [id, list] of shadowed) {
      const winner = this.origins.get(id)!;
      this.overrides.push({ id, winner: winner.key, shadowed: list });
      this.diagnostics.push({
        severity: "info",
        code: "overridden",
        message: `"${id}" from ${list.map((k) => this.sourceName(k)).join(", ")} overridden by ${this.sourceName(winner.key)}`,
        subject: id,
      });
    }

    // The overlay: every enabled patch on top of the winners, before anything below is
    // built from them, so a patched kind definition's aliases count.
    const winners = this.applyOverlay(accepted, sources, options);

    // Kinds and their aliases, from the final set.
    const aliasToKind = new Map<string, string>();
    const declaredKinds = new Set<string>();
    for (const el of winners) {
      if (el.kind !== "kind") continue;
      const kd = el as KindElement;
      declaredKinds.add(kd.key);
      for (const alias of kd.aliases ?? []) if (!aliasToKind.has(alias)) aliasToKind.set(alias, kd.key);
    }

    // Pass 2: normalise kinds through aliases, then index. An alias is a legacy spelling,
    // so it never captures a kind some source declares as its own: the SRD's `ancestry`
    // (a Dragonborn's dragon) is not core's legacy `ancestry` (a species).
    for (const el of winners) {
      const translated = declaredKinds.has(el.kind) ? undefined : aliasToKind.get(el.kind);
      const element: Element = translated && translated !== el.kind ? { ...el, kind: translated } : el;
      this.elements.set(element.id, element);

      const list = this.byKindMap.get(element.kind) ?? [];
      list.push(element);
      this.byKindMap.set(element.kind, list);

      for (const tag of element.tags ?? []) {
        const tagged = this.byTag.get(tag) ?? [];
        tagged.push(element);
        this.byTag.set(tag, tagged);
      }

      switch (element.kind) {
        case "kind": {
          // Two sources declaring one key: the first loaded wins, as it does for an id, so a
          // source can replace a core kind under an id of its own.
          const kd = element as KindElement;
          if (!this.kindDefinitions.has(kd.key)) this.kindDefinitions.set(kd.key, kd);
          break;
        }
        case "stat-path": {
          const sp = element as StatPathElement;
          if (sp.key.includes("*")) this.statPathPatterns.push({ re: wildcardToRegExp(sp.key), def: sp });
          else this.statPaths.set(sp.key, sp);
          break;
        }
        case "sourcebook":
          this.sourcebooks.set(element.id, element as SourcebookElement);
          break;
        case "class": {
          const key = typeof element.key === "string" ? element.key : lastSegment(element.id);
          const ids = this.classKeys.get(key) ?? [];
          if (!ids.includes(element.id)) this.classKeys.set(key, [...ids, element.id]);
          this.classKeys.set(element.id, [element.id]);
          break;
        }
        case "skill": {
          const skill = element as SkillElement;
          // Same defaulting rule as a class's `key`: the id's last segment.
          const key = typeof skill.key === "string" ? skill.key : lastSegment(skill.id);
          this.skillAbilities.set(key, skill.ability);
          this.skillElements.set(key, skill);
          break;
        }
      }
    }

    // Pass 3: reference checks that need the whole index.
    this.checkReferences();
  }

  /**
   * Lays the patch layers over the winners and returns the final set, in load order with any
   * new ids after. A replaced entity keeps its supplier's origin, marked `patched`; a deleted
   * one loses its origin; one only a patch supplies gets an origin naming that layer. An
   * entity whose patched form fails validation is left as the sources had it (`applyPatches`
   * does that), and the failure is reported against the ops that touched it.
   */
  private applyOverlay(accepted: Element[], sources: readonly LoadedSource[], options: IndexOptions): Element[] {
    const layers = options.patches ?? [];
    if (!layers.length) return accepted;
    for (const l of layers) this.layers.push({ id: l.id, ...(l.name ? { name: l.name } : {}), opCount: l.patch.ops.length });

    const base = (id: string) => this.unpatchedMap.get(id);
    const apply = { validate: (el: Element) => this.newProblems(el), ...(options.hashBelow ? { hashBelow: true } : {}) };
    const overlay = options.overlayCache && !options.hashBelow ? options.overlayCache.overlay(sources, layers, base, apply) : applyPatches(base, layers, apply);
    this.overlay = overlay;

    const out: Element[] = [];
    for (const el of accepted) {
      const patched = overlay.entities.get(el.id);
      if (patched === undefined) out.push(el);
      else if (isDeleted(patched)) {
        this.deletedOrigins.set(el.id, this.origins.get(el.id)!);
        this.origins.delete(el.id);
      }
      else {
        out.push(patched);
        this.origins.set(el.id, { ...this.origins.get(el.id)!, patched: true });
      }
    }

    // Who put each new id: the op that last set the entity as a whole.
    const putBy = new Map<string, string>();
    for (const entry of overlay.blame) if (entry.path === "" && entry.ops.length) putBy.set(entry.id, entry.ops[entry.ops.length - 1].layer);
    for (const [id, value] of overlay.entities) {
      if (isDeleted(value) || this.unpatchedMap.has(id)) continue;
      const layer = putBy.get(id) ?? layers[layers.length - 1].id;
      out.push(value);
      this.origins.set(id, {
        source: layer,
        key: layer,
        sourceName: this.layerName(layer),
        priority: sources.length,
        patched: true,
        layer,
      });
    }

    this.reportOverlay(overlay);
    return out;
  }

  /**
   * What a patched entity's validation should hold against it: its errors, less any its
   * unpatched self already had, since a patch is not to blame for what it didn't touch.
   */
  private newProblems(el: Element): Diagnostic[] {
    const after = validateElement(el).diagnostics;
    const before = this.unpatchedMap.get(el.id);
    if (!before) return after;
    const signature = (d: Diagnostic) => `${d.code}|${d.path ?? ""}|${d.message}`;
    const had = new Set(validateElement(before).diagnostics.map(signature));
    return after.filter((d) => !had.has(signature(d)));
  }

  /** The overlay's report as diagnostics, each naming its layer and op. */
  private reportOverlay(overlay: OverlayResult): void {
    const ofLayer = (layer: string) => {
      const owner = this.sources.find((s) => layer.startsWith(`${s.key}/`));
      return { layer, ...(owner ? { source: owner.id, sourceKey: owner.key } : {}) };
    };
    const opLabel = (issue: OpIssue) =>
      `${this.layerName(issue.layer)} op ${issue.index} (${issue.op} ${issue.id}${issue.path ? ` ${issue.path}` : ""})`;
    const push = (severity: Diagnostic["severity"], code: Diagnostic["code"], issue: OpIssue, message: string) =>
      this.diagnostics.push({
        severity,
        code,
        message: `${opLabel(issue)}: ${message}`,
        subject: issue.id,
        ...(issue.path ? { path: issue.path } : {}),
        ...ofLayer(issue.layer),
        opIndex: issue.index,
      });

    for (const r of overlay.report) {
      for (const s of r.stale) push("warning", "stale-op", s, `${s.message}${s.applied ? "; applied anyway" : "; skipped until reviewed"}`);
      for (const o of r.orphans) push(ORPHAN_SEVERITY, "orphan-op", o, `${o.message}; kept, not applied`);
      for (const i of r.invalid) push("error", "invalid-patch", i, i.message);
    }
    for (const rejected of overlay.rejected.values()) {
      const last = rejected.ops[rejected.ops.length - 1];
      const errors = rejected.diagnostics.filter((d) => d.severity === "error").map((d) => (d.path ? `${d.path}: ${d.message}` : d.message));
      const ops = rejected.ops.map((r) => `${this.layerName(r.layer)} op ${r.index}`).join(", ");
      this.diagnostics.push({
        severity: "error",
        code: "invalid-patch",
        message: `"${rejected.id}" as patched by ${ops} isn't valid (${errors.join("; ")}), so the unpatched element is used`,
        subject: rejected.id,
        ...(last ? { ...ofLayer(last.layer), opIndex: last.index } : {}),
      });
    }
  }

  private layerName(layer: string): string {
    return this.layers.find((l) => l.id === layer)?.name ?? layer;
  }

  /** A pick must name a mastery property that exists, and carry that property's tag. */
  private checkMasteryPick(pick: Element, where: { source?: string; file?: string }): void {
    const id = (pick as WeaponMasteryElement).mastery;
    const property = typeof id === "string" ? this.elements.get(id) : undefined;
    const problem = (message: string, code: Diagnostic["code"] = "invalid-element"): void => {
      this.diagnostics.push({ severity: "warning", code, message, subject: pick.id, path: "mastery", ...where });
    };
    if (!property) {
      problem(`"${pick.id}" names mastery property "${String(id)}", which is not loaded`, "unresolved-reference");
    } else if (property.kind !== "mastery-property") {
      problem(`"${pick.id}" names "${id}" as its mastery, but that is a "${property.kind}", not a mastery-property`);
    } else if (!(pick.tags ?? []).includes(masteryTag(property as MasteryPropertyElement))) {
      problem(`"${pick.id}" should carry the tag "${masteryTag(property as MasteryPropertyElement)}"`);
    }
  }

  private checkReferences(): void {
    for (const el of this.elements.values()) {
      const origin = this.origins.get(el.id);
      const where = { source: origin?.source, sourceKey: origin?.key, file: origin?.file, ...(origin?.layer ? { layer: origin.layer } : {}) };
      if (el.kind !== "sourcebook" && !this.sourcebooks.has(el.source))
        this.diagnostics.push({
          severity: "error",
          code: "missing-source",
          message: `"${el.id}" references sourcebook "${el.source}", which is not loaded`,
          subject: el.id,
          path: "source",
          ...where,
        });
      const metaKinds = ["kind", "stat-path", "sourcebook"];
      if (!metaKinds.includes(el.kind) && !this.kindDefinitions.has(el.kind))
        this.diagnostics.push({
          severity: "warning",
          code: "unknown-kind",
          message: `"${el.id}" has kind "${el.kind}", which no source declares`,
          subject: el.id,
          path: "kind",
          ...where,
        });
      for (const grant of el.grants ?? []) {
        const id = typeof grant === "string" ? grant : grant.id;
        if (!this.elements.has(id))
          this.diagnostics.push({
            severity: "warning",
            code: "unresolved-reference",
            message: `"${el.id}" grants "${id}", which is not loaded`,
            subject: el.id,
            path: "grants",
            ...where,
          });
      }
      if (el.kind === "weapon-mastery") this.checkMasteryPick(el, where);
      const equipment = [...(el.equipment ?? [])];
      equipment.forEach((line, i) => {
        if (typeof line?.item === "string" && !this.elements.has(line.item))
          this.diagnostics.push({
            severity: "warning",
            code: "unresolved-reference",
            message: `"${el.id}" lists "${line.item}" as equipment, which is not loaded`,
            subject: el.id,
            path: `equipment[${i}].item`,
            ...where,
          });
      });
      (el.contents ?? []).forEach((packed, i) => {
        if (typeof packed?.item === "string" && !this.elements.has(packed.item))
          this.diagnostics.push({
            severity: "warning",
            code: "unresolved-reference",
            message: `"${el.id}" holds "${packed.item}", which is not loaded`,
            subject: el.id,
            path: `contents[${i}].item`,
            ...where,
          });
      });
      const levels = el.levels as Record<string, { grants?: (string | { id: string })[] }> | undefined;
      for (const [lvl, entry] of Object.entries(levels ?? {})) {
        for (const grant of entry.grants ?? []) {
          const id = typeof grant === "string" ? grant : grant.id;
          if (!this.elements.has(id))
            this.diagnostics.push({
              severity: "warning",
              code: "unresolved-reference",
              message: `"${el.id}" grants "${id}" at level ${lvl}, which is not loaded`,
              subject: el.id,
              path: `levels.${lvl}.grants`,
              ...where,
            });
        }
      }
    }
  }

  // -- lookups ---------------------------------------------------------------

  get(id: string): Element | undefined {
    return this.elements.get(id);
  }

  has(id: string): boolean {
    return this.elements.has(id);
  }

  all(): Element[] {
    return [...this.elements.values()];
  }

  byKind(kind: string): Element[] {
    return this.byKindMap.get(kind) ?? [];
  }

  kindsInUse(): string[] {
    return [...this.byKindMap.keys()];
  }

  kindDef(kind: string): KindElement | undefined {
    return this.kindDefinitions.get(kind);
  }

  allKindDefs(): KindElement[] {
    return [...this.kindDefinitions.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
  }

  /** A display label for a kind, falling back to the raw kind string. */
  kindLabel(kind: string, plural = false): string {
    const def = this.kindDefinitions.get(kind);
    if (!def) return kind;
    return plural ? (def.plural ?? `${def.label}s`) : def.label;
  }

  sourcebook(id: string): SourcebookElement | undefined {
    return this.sourcebooks.get(id);
  }

  allSourcebooks(): SourcebookElement[] {
    return [...this.sourcebooks.values()];
  }

  /** The book's own ruleset, or failing that the one the user gave it. */
  ruleset(sourceId: string): string | undefined {
    return this.sourcebooks.get(sourceId)?.ruleset?.trim() || this.rulesetOverrides[sourceId]?.trim() || undefined;
  }

  setRulesetOverrides(overrides: Record<string, string>): void {
    this.rulesetOverrides = overrides;
  }

  abbreviation(sourceId: string): string | undefined {
    return this.sourcebooks.get(sourceId)?.abbreviation;
  }

  origin(id: string): ElementOrigin | undefined {
    return this.origins.get(id);
  }

  overrideFor(id: string): OverrideRecord | undefined {
    return this.overrides.find((o) => o.id === id);
  }

  /** A loaded source by its key. */
  source(key: SourceKey): IndexedSource | undefined {
    return this.sources.find((s) => s.key === key);
  }

  /** A source's manifest name, for display; the key itself when it isn't loaded. */
  sourceName(key: SourceKey): string {
    return this.source(key)?.name ?? key;
  }

  /** The winning element as the sources had it, before any patch. Present for a deleted id too. */
  unpatched(id: string): Element | undefined {
    return this.unpatchedMap.get(id);
  }

  /**
   * Where the winning source's element lives, for editing it: the origin, or for an id a patch
   * deleted, the origin it had before. Absent for an id only a patch supplies.
   */
  sourceOrigin(id: string): ElementOrigin | undefined {
    const origin = this.origins.get(id) ?? this.deletedOrigins.get(id);
    return origin?.layer ? undefined : origin;
  }

  /** The unpatched elements of every id a patch deleted, in load order. */
  deletedElements(): Element[] {
    return [...this.deletedOrigins.keys()].map((id) => this.unpatchedMap.get(id)!);
  }

  /** Every source that defines the id, by key, the winner first. Empty for an id only a patch supplies. */
  suppliers(id: string): SourceKey[] {
    return this.suppliersMap.get(id) ?? [];
  }

  /** Whether a patch changed, replaced or created the element in use. */
  isPatched(id: string): boolean {
    return this.origins.get(id)?.patched === true;
  }

  /** Whether a patch deleted an id some source supplies. */
  isDeleted(id: string): boolean {
    const v = this.overlay?.entities.get(id);
    return v !== undefined && isDeleted(v);
  }

  /**
   * Who set what on an entity: every blame entry for the id, or with `path`, those at the
   * path, under it, or above it (a `put` of the whole entity is above every path).
   */
  blame(id: string, path?: string): BlameEntry[] {
    return (this.overlay?.blame ?? []).filter(
      (e) => e.id === id && (path === undefined || pathContains(path, e.path) || pathContains(e.path, path)),
    );
  }

  /** The paths patches set on an entity, `""` meaning the whole of it. */
  patchedPaths(id: string): string[] {
    return this.blame(id).map((e) => e.path);
  }

  /** The overlay's report, one per layer in apply order. Empty without patches. */
  overlayReport(): LayerReport[] {
    return this.overlay?.report ?? [];
  }

  statPath(path: string): StatPathElement | undefined {
    const exact = this.statPaths.get(path);
    if (exact) return exact;
    for (const { re, def } of this.statPathPatterns) if (re.test(path)) return def;
    return undefined;
  }

  allStatPaths(): StatPathElement[] {
    return [...this.statPaths.values(), ...this.statPathPatterns.map((p) => p.def)];
  }

  /** Every declared skill key, in declaration order. */
  skillKeys(): string[] {
    return [...this.skillAbilities.keys()];
  }

  /** The ability a declared skill uses, or undefined if no source declares it. */
  skillAbility(key: string): Ability | undefined {
    return this.skillAbilities.get(key);
  }

  /** The element behind a skill key, for its display name. */
  skill(key: string): SkillElement | undefined {
    return this.skillElements.get(key);
  }

  /**
   * Resolves "monk" or "srd:class:monk" to a class element. Where a short key names more than one
   * class, the first that `prefer` accepts wins (a resolver prefers the one the character has
   * levels in, so a 2024 Cleric's `@table(cleric, ...)` reads its own table), else the first loaded.
   */
  classByRef(ref: string, prefer?: (id: string) => boolean): Element | undefined {
    const ids = this.classKeys.get(ref) ?? this.classKeys.get(ref.toLowerCase());
    if (ids?.length) return this.elements.get((prefer && ids.find(prefer)) || ids[0]!);
    const direct = this.elements.get(ref);
    if (direct?.kind === "class") return direct;
    return undefined;
  }

  /**
   * Every element matching a choice filter, in a stable order.
   *
   * Criteria are conjunctive: `{ kind: "skill", ids: [...six] }` means "these six
   * skills", not "every skill plus these six". An author who wants to widen a
   * choice beyond one kind omits `kind` and lists ids alone, or writes the
   * alternatives out as `anyOf`, which is the one place a filter unions.
   */
  query(filter: Filter): Element[] {
    if (filter.anyOf) {
      const out = new Map<string, Element>();
      for (const alternative of filter.anyOf) for (const el of this.query(alternative)) out.set(el.id, el);
      return [...out.values()].sort(byOptionOrder);
    }
    const kinds =
      filter.kind === undefined ? undefined : Array.isArray(filter.kind) ? filter.kind : [filter.kind];
    const ids = filter.ids?.length ? filter.ids : undefined;

    // Start from the narrowest index the filter gives us.
    let candidates: Element[];
    if (ids) {
      candidates = ids.map((id) => this.elements.get(id)).filter((el): el is Element => el !== undefined);
    } else if (filter.tags?.length) {
      candidates = [];
      const seen = new Set<string>();
      for (const tag of filter.tags)
        for (const el of this.byTag.get(tag) ?? []) {
          if (seen.has(el.id)) continue;
          seen.add(el.id);
          candidates.push(el);
        }
    } else if (kinds) {
      candidates = kinds.flatMap((k) => this.byKindMap.get(k) ?? []);
    } else if (filter.allTags?.length) {
      candidates = this.byTag.get(filter.allTags[0]) ?? [];
    } else {
      candidates = [];
    }

    const exclude = new Set(filter.exclude ?? []);
    const out = new Map<string, Element>();
    for (const el of candidates) {
      if (exclude.has(el.id)) continue;
      if (kinds && !kinds.includes(el.kind)) continue;
      if (filter.tags?.length && !filter.tags.some((t) => el.tags?.includes(t))) continue;
      if (filter.allTags?.length && !filter.allTags.every((t) => el.tags?.includes(t))) continue;
      out.set(el.id, el);
    }

    return [...out.values()].sort(byOptionOrder);
  }

  /** Ids in a filter that do not resolve, for validation. */
  unresolvedIn(filter: Filter): string[] {
    if (filter.anyOf) return filter.anyOf.flatMap((alternative) => this.unresolvedIn(alternative));
    return [...(filter.ids ?? []), ...(filter.exclude ?? [])].filter((id) => !this.elements.has(id));
  }
}

/**
 * "speed.*" matches "speed.walk" but not "speed.fly.hover"; "damage.**" matches any
 * depth, for open-ended families like damage.weapon.melee.str.
 */
function wildcardToRegExp(pattern: string): RegExp {
  const body = pattern
    .split("**")
    .map((chunk) =>
      chunk
        .split("*")
        .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
        .join("[^.]+"),
    )
    .join(".+");
  return new RegExp(`^${body}$`);
}

function lastSegment(id: string): string {
  const parts = id.split(":");
  return parts[parts.length - 1];
}

/**
 * How a choice lists its options: by name, except ability points, which read in the
 * order every sheet prints the abilities — Strength first, Charisma last.
 */
function byOptionOrder(a: Element, b: Element): number {
  const rank = (el: Element): number => {
    if (el.kind !== "ability-point") return -1;
    const ability = typeof el.ability === "string" ? el.ability : /^abilities\.([a-z]{3})\.score$/.exec(el.modifiers?.[0]?.target ?? "")?.[1];
    return ABILITIES.indexOf(ability as Ability);
  };
  const ra = rank(a);
  const rb = rank(b);
  if (ra >= 0 && rb >= 0 && ra !== rb) return ra - rb;
  return a.name.localeCompare(b.name);
}
