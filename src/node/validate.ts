/**
 * The validation CLI's work, apart from `process`, so tests can run it. Shares the plugin's
 * validator exactly: structural checks, then reference checks (sourcebooks exist, ids
 * resolve, expressions parse), and since the sources rework, patches (spec §9):
 *
 * - Each directory is a location: discovery finds every source in it, so a repo holding
 *   `srd/` and `srd24/` validates both. With more than one source, each is validated on its
 *   own (with the `--with` sources) and then all together, and the findings are merged.
 * - A source's shipped patches are applied with their manifest defaults. Every patch that
 *   is off by default is then checked too, switched on over the defaults, so nothing a
 *   source ships goes unchecked. Patched entities are validated like any other.
 * - `--patch <file>` lays a local patch over all of that, last, in the runs that load every
 *   source: a local patch is written against the whole location, so applying it to one source
 *   alone would call an op on another source's id an orphan.
 * - A malformed op is reported once, when it is applied (which names its layer and op), not
 *   again from the file's parse.
 *
 * Patch findings carry their codes: `stale-op` (a warning: for a human to review),
 * `orphan-op` (a warning, but an error under `--strict` when the op is in a source's own
 * shipped patch), `invalid-patch` (an error). Every text line names its code in brackets.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve as resolvePath } from "node:path";
import { ContentIndex, type LoadedSource } from "../core/content";
import { localLayerId, shippedPatchLayers } from "../core/content/source-bundle";
import { checkExpression } from "../core/expr/evaluate";
import { parsePatch } from "../core/patch/parse";
import { planStamp, stampsOf, stampText, type StampOutcome } from "../core/patch/stamp";
import type { LayerReport, PatchLayer } from "../core/patch/types";
import { effectivePatches } from "../core/sources/patch-toggles";
import type { Diagnostic, Element } from "../core/types";
import { loadLocationFromDisk } from "./load-source";

interface Options {
  roots: string[];
  /** Extra sources loaded for reference resolution but not themselves reported on. */
  with: string[];
  /** Local patch files laid over everything, in order. */
  patches: string[];
  /** Local patch files to stamp (each is in `patches` too). */
  stamp: string[];
  /** Stamp the roots' shipped patches. */
  stampShipped: boolean;
  json: boolean;
  strict: boolean;
  quiet: boolean;
}

export interface ValidateIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  /** The directory `content/core` is looked for in. Defaults to the process's. */
  cwd?: string;
}

function parseArgs(argv: string[]): Options | { error: string } {
  const opts: Options = { roots: [], with: [], patches: [], stamp: [], stampShipped: false, json: false, strict: false, quiet: false };
  let mode: "root" | "with" | "patch" = "root";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--stamp") {
      // With a .5epatch after it, that local patch; on its own, the roots' shipped patches.
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("-") && next.endsWith(".5epatch")) {
        opts.stamp.push(next);
        opts.patches.push(next);
        i++;
      } else opts.stampShipped = true;
      continue;
    }
    if (arg === "--with" || arg === "--patch") {
      mode = arg === "--with" ? "with" : "patch";
      continue;
    }
    if (arg === "--json") {
      opts.json = true;
      continue;
    }
    if (arg === "--strict") {
      opts.strict = true;
      continue;
    }
    if (arg === "--quiet" || arg === "-q") {
      opts.quiet = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") return { error: "help" };
    if (arg.startsWith("-")) return { error: `unknown flag "${arg}"` };
    (mode === "root" ? opts.roots : mode === "with" ? opts.with : opts.patches).push(arg);
    mode = "root";
  }
  if (mode !== "root") return { error: `--${mode} needs a value` };
  if (!opts.roots.length) return { error: "no source directory given" };
  return opts;
}

export const USAGE = `Usage: validate <dir> [more-dirs...] [options]

  Each <dir> is searched for sources (folders holding a dragonglass.json), so a
  repository with several sources validates them all, each alone and together.

  --with <dir>    Load another location for reference checks without reporting on it.
                  Repeat the flag for several. Defaults to content/core when present.
  --patch <file>  Lay a local .5epatch over the sources and check it. Repeatable.
  --stamp <file>  As --patch, and first give each of its ops that has no "base" the one
                  it would be compared against, written into the file in place.
  --stamp         On its own (no .5epatch after it): stamp the roots' shipped patches.
                  Stamping never touches an op that has a base, stale or not, nor an
                  orphaned or invalid op; it reports them. Validation follows as usual.
  --strict        Exit non-zero on warnings as well as errors; an orphaned op in a
                  source's own shipped patch is an error.
  --json          Machine-readable output.
  --quiet         Only print the summary.
  --help

Checks performed:
  * structural validation of every element (the same code the plugin runs on load)
  * every element's source resolves to a loaded sourcebook
  * every element's kind resolves to a kind definition
  * every grant, choice id and exclusion resolves
  * every expression parses
  * no duplicate ids within a source
  * shipped and --patch patches parse and apply: [stale-op], [orphan-op] and
    [invalid-patch] findings, and patched elements pass all of the above

Stamping prints "stamp  <where>: <base>" for each op stamped, "keep   <where>: ..." for an
op whose base is stale and "skip   <where>: ..." for an orphaned or invalid one, then a
"stamped <file>: ..." count per file, before the findings.

Every finding is "<severity>  [<code>] <where>: <message>", with "error", "warn " or
"info " as the severity; a shipped patch that is off by default gets a "note" line; the
last line is the summary.
`;

/** Expression fields the structural validator doesn't reach. */
function checkExpressionsDeep(el: Element): Diagnostic[] {
  const out: Diagnostic[] = [];
  const visit = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((child, i) => visit(child, `${path}[${i}]`));
      return;
    }
    if (!node || typeof node !== "object") return;
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      const childPath = path ? `${path}.${key}` : key;
      // Only fields the engine evaluates as expressions; `text` stays prose.
      if ((key === "max" || key === "value" || key === "dc" || key === "amount" || key === "base") && (typeof value === "string" || typeof value === "number")) {
        const error = typeof value === "string" && !value.includes("@") && !/^[-+\d\s.()*/]+$/.test(value)
          ? undefined // a plain word like "proficient" or "expertise", not an expression
          : checkExpression(value);
        if (error) out.push({ severity: "warning", code: "expression-error", message: error, subject: el.id, path: childPath });
        continue;
      }
      visit(value, childPath);
    }
  };
  visit(el, "");
  return out;
}

/** What is being reported on: sources by key, and patch layers by id. */
interface Reported {
  sources: Set<string>;
  layers: Set<string>;
}

/** Diagnostics for one combination of sources and patches, limited to what is reported on. */
function check(sources: LoadedSource[], layers: PatchLayer[], reported: Reported): { index: ContentIndex; diagnostics: Diagnostic[] } {
  const index = ContentIndex.build(sources, { patches: layers });
  const diagnostics = [...index.diagnostics];

  const ours = (el: Element) => {
    const origin = index.origin(el.id);
    if (!origin) return false;
    return reported.sources.has(origin.key) || (origin.layer !== undefined && reported.layers.has(origin.layer));
  };
  for (const el of index.all()) {
    if (!ours(el)) continue;
    const origin = index.origin(el.id)!;
    const where = { source: origin.source, sourceKey: origin.key, file: origin.file, ...(origin.layer ? { layer: origin.layer } : {}) };
    diagnostics.push(...checkExpressionsDeep(el).map((d) => ({ ...d, ...where })));
    for (const choice of el.choices ?? [])
      for (const missing of index.unresolvedIn(choice.from))
        diagnostics.push({
          severity: "warning",
          code: "unresolved-reference",
          message: `choice "${choice.id}" lists "${missing}", which is not loaded`,
          subject: el.id,
          path: "choices",
          ...where,
        });
    const levels = el.levels as Record<string, { choices?: { id: string; from: Parameters<ContentIndex["unresolvedIn"]>[0] }[] }> | undefined;
    for (const [level, entry] of Object.entries(levels ?? {}))
      for (const choice of entry.choices ?? [])
        for (const missing of index.unresolvedIn(choice.from))
          diagnostics.push({
            severity: "warning",
            code: "unresolved-reference",
            message: `choice "${choice.id}" at level ${level} lists "${missing}", which is not loaded`,
            subject: el.id,
            path: `levels.${level}.choices`,
            ...where,
          });
  }

  const relevant = diagnostics.filter((d) => {
    if (d.code === "overridden") return false;
    if (d.layer !== undefined) return reported.layers.has(d.layer);
    // Prefer the diagnostic's own source; fall back to where the element was indexed.
    const owner = d.sourceKey ?? (d.subject ? index.origin(d.subject)?.key : undefined);
    return owner === undefined || reported.sources.has(owner);
  });
  return { index, diagnostics: relevant };
}

function signature(d: Diagnostic): string {
  return JSON.stringify([d.severity, d.code, d.message, d.subject, d.path, d.file, d.layer, d.opIndex, d.sourceKey]);
}

function line(d: Diagnostic): string {
  const icon = d.severity === "error" ? "error" : d.severity === "warning" ? "warn " : "info ";
  const op = d.layer !== undefined ? `${d.layer}${d.opIndex !== undefined ? ` op ${d.opIndex}` : ""}` : undefined;
  const where = [op ?? d.file, d.subject, d.path].filter(Boolean).join(" · ");
  return `${icon}  [${d.code}] ${where ? `${where}: ` : ""}${d.message}\n`;
}

export async function validate(argv: string[], io: ValidateIO): Promise<number> {
  const parsed = parseArgs(argv);
  if ("error" in parsed) {
    if (parsed.error !== "help") io.stderr(`validate: ${parsed.error}\n\n`);
    io.stdout(USAGE);
    return parsed.error === "help" ? 0 : 2;
  }
  const opts = parsed;
  const cwd = io.cwd ?? process.cwd();

  // Core ships with the plugin, so content always resolves against it.
  if (!opts.with.length) {
    const core = resolvePath(cwd, "content/core");
    if (existsSync(core) && !opts.roots.some((r) => resolvePath(cwd, r) === core)) opts.with.push(core);
  }

  for (const path of [...opts.roots, ...opts.with, ...opts.patches])
    if (!existsSync(resolvePath(cwd, path))) {
      io.stderr(`validate: "${path}" does not exist\n`);
      return 2;
    }

  let stamped: StampResult[] | undefined;
  if (opts.stamp.length || opts.stampShipped) {
    const phase = await stampPhase(opts, cwd, io);
    if (typeof phase === "number") return phase;
    stamped = phase;
  }

  const { found, reportedSources, support, local } = await load(opts, cwd);

  const reported: Reported = {
    sources: new Set(reportedSources.map((s) => s.key)),
    layers: new Set([...reportedSources.flatMap((s) => (s.patches ?? []).map((p) => p.layer)), ...local.map((l) => l.id)]),
  };
  const shippedLayers = new Set(reportedSources.flatMap((s) => (s.patches ?? []).map((p) => p.layer)));

  const runs: { sources: LoadedSource[]; layers: PatchLayer[] }[] = [];
  const all = [...reportedSources, ...support];
  runs.push({ sources: all, layers: [...shippedPatchLayers(all), ...local] });
  if (reportedSources.length > 1)
    for (const src of reportedSources) {
      const alone = [src, ...support];
      runs.push({ sources: alone, layers: shippedPatchLayers(alone) });
    }

  // Patches off by default, each switched on over the defaults (its group's others off).
  const defaultOff: { layer: string; name: string; group?: string }[] = [];
  for (const src of reportedSources)
    for (const state of effectivePatches(src.manifest?.patches ?? [])) {
      if (state.enabled) continue;
      const layer = src.patches?.find((p) => p.file === state.file)?.layer ?? state.file;
      defaultOff.push({ layer, name: state.name, ...(state.group ? { group: state.group } : {}) });
      const on = { [state.file]: true };
      runs.push({ sources: all, layers: [...shippedPatchLayers(all, (s) => (s === src ? [on] : [])), ...local] });
    }

  let combined: ContentIndex | undefined;
  const seen = new Set<string>();
  const diagnostics: Diagnostic[] = [];
  const add = (d: Diagnostic) => {
    const k = signature(d);
    if (seen.has(k)) return;
    seen.add(k);
    diagnostics.push(d);
  };
  for (const d of found) add(d);
  for (const run of runs) {
    const { index, diagnostics: ds } = check(run.sources, run.layers, reported);
    combined ??= index;
    for (const d of ds) add(d);
  }

  // A source's own patch ought to apply to it: under --strict an orphan there is an error.
  const final = withoutParsedOpErrors(diagnostics).map((d) =>
    opts.strict && d.code === "orphan-op" && d.layer !== undefined && shippedLayers.has(d.layer) ? { ...d, severity: "error" as const } : d,
  );
  return report(final, opts, combined!, io, defaultOff, stamped);
}

interface Loaded {
  found: Diagnostic[];
  reportedSources: LoadedSource[];
  support: LoadedSource[];
  local: PatchLayer[];
  /** Each reported source's folder on disk, by key, for writing its patches back. */
  dirOf: Map<string, string>;
}

/** The roots, the `--with` locations and the local patches, read from disk. */
async function load(opts: Options, cwd: string): Promise<Loaded> {
  const found: Diagnostic[] = [];
  const reportedSources: LoadedSource[] = [];
  const dirOf = new Map<string, string>();
  for (const root of opts.roots) {
    const location = await loadLocationFromDisk(resolvePath(cwd, root));
    found.push(...location.discovery.diagnostics);
    reportedSources.push(...location.sources);
    for (const [key, dir] of location.dirs) dirOf.set(key, resolvePath(cwd, root, ...dir.split("/").filter(Boolean)));
  }
  const support: LoadedSource[] = [];
  for (const root of opts.with) support.push(...(await loadLocationFromDisk(resolvePath(cwd, root))).sources);

  const local: PatchLayer[] = [];
  for (const file of opts.patches) {
    const layer = localLayerId(file);
    const { patch, diagnostics } = parsePatch(readFileSync(resolvePath(cwd, file), "utf8"));
    found.push(...diagnostics.map((d) => ({ ...d, file, layer })));
    if (patch) local.push({ id: layer, name: patch.name ?? file, patch });
  }
  return { found, reportedSources, support, local, dirOf };
}

/**
 * Stamps the `--stamp` files and, with a bare `--stamp`, the roots' shipped patches, against
 * what is below each: for a local patch, every source with its default shipped patches and
 * the local patches before it; for a shipped one, the run that has it on (the defaults, or
 * the defaults with it switched on). Writes what changed, prints what it did, and returns an
 * exit code instead if it couldn't go on.
 */
async function stampPhase(opts: Options, cwd: string, io: ValidateIO): Promise<StampResult[] | number> {
  const { reportedSources, support, local, dirOf } = await load(opts, cwd);
  const all = [...reportedSources, ...support];
  const reportsFor = (layers: PatchLayer[]) => ContentIndex.build(all, { patches: layers, hashBelow: true }).overlayReport();
  const defaults = reportsFor([...shippedPatchLayers(all), ...local]);

  const targets: { layer: string; patch: PatchLayer["patch"]; path: string; shown: string; report: LayerReport | undefined }[] = [];
  for (const file of opts.stamp) {
    const layer = local.find((l) => l.id === localLayerId(file));
    if (!layer) continue; // unreadable: the validation that follows reports why
    targets.push({ layer: layer.id, patch: layer.patch, path: resolvePath(cwd, file), shown: file, report: defaults.find((r) => r.layer === layer.id) });
  }
  if (opts.stampShipped)
    for (const src of reportedSources)
      for (const state of effectivePatches(src.manifest?.patches ?? [])) {
        const shipped = src.patches?.find((p) => p.file === state.file);
        const dir = dirOf.get(src.key);
        if (!shipped?.patch || !dir) continue;
        const reports = state.enabled
          ? defaults
          : reportsFor(shippedPatchLayers(all, (s) => (s === src ? [{ [state.file]: true }] : [])));
        targets.push({
          layer: shipped.layer,
          patch: shipped.patch,
          path: resolvePath(dir, ...state.file.split("/")),
          shown: state.file,
          report: reports.find((r) => r.layer === shipped.layer),
        });
      }

  const results: StampResult[] = [];
  for (const t of targets) {
    const plan = planStamp(t.patch, t.report);
    const stamps = stampsOf(plan);
    let preserved = true;
    if (stamps.size) {
      const before = readFileSync(t.path, "utf8");
      const after = stampText(before, stamps);
      preserved = after.preserved;
      try {
        writeFileSync(t.path, after.text);
      } catch (e) {
        io.stderr(`validate: couldn't write "${t.shown}": ${(e as Error).message}
`);
        return 2;
      }
    }
    results.push({ layer: t.layer, file: t.shown, plan, preserved });
  }
  if (!opts.json && !opts.quiet) for (const r of results) io.stdout(stampLines(r));
  if (!opts.json && !results.length) io.stdout("stamp: no patches to stamp\n");
  return results;
}

interface StampResult {
  layer: string;
  file: string;
  plan: StampOutcome[];
  /** False when the file had to be re-serialised rather than edited in place. */
  preserved: boolean;
}

function stampLines({ layer, file, plan, preserved }: StampResult): string {
  const lines: string[] = [];
  for (const o of plan) {
    const where = [`${layer} op ${o.index}`, o.id, o.path].filter(Boolean).join(" · ");
    if (o.outcome === "stamped") lines.push(`stamp  ${where}: ${o.base}`);
    else if (o.outcome === "stale") lines.push(`keep   ${where}: has a base, written against ${o.expected}, now ${o.actual}; left for review`);
    else if (o.outcome === "orphan") lines.push(`skip   ${where}: orphaned, not stamped: ${o.message}`);
    else if (o.outcome === "invalid") lines.push(`skip   ${where}: invalid, not stamped: ${o.message}`);
  }
  const count = (outcome: StampOutcome["outcome"]) => plan.filter((o) => o.outcome === outcome).length;
  lines.push(
    `stamped ${file}: ${count("stamped")} stamped · ${count("current")} already based · ${count("stale")} stale, kept · ${count("orphan")} orphaned · ${count("invalid")} invalid${preserved ? "" : " (rewritten: its formatting couldn't be kept)"}`,
  );
  return `${lines.join("\n")}\n\n`;
}

/**
 * Drops a malformed op's parse-time error (path `ops[i]`) where applying it reported the same
 * op (`opIndex` i, same layer): one finding per broken op, the one that names it.
 */
function withoutParsedOpErrors(diagnostics: Diagnostic[]): Diagnostic[] {
  const applied = new Set(
    diagnostics.filter((d) => d.code === "invalid-patch" && d.layer !== undefined && d.opIndex !== undefined).map((d) => `${d.layer}#${d.opIndex}`),
  );
  return diagnostics.filter((d) => {
    const op = d.code === "invalid-patch" && d.severity === "error" && d.layer !== undefined ? /^ops\[(\d+)\]$/.exec(d.path ?? "") : null;
    return !op || !applied.has(`${d.layer}#${op[1]}`);
  });
}

function report(
  diagnostics: Diagnostic[],
  opts: Options,
  index: ContentIndex,
  io: ValidateIO,
  defaultOff: { layer: string; name: string; group?: string }[],
  stamped?: StampResult[],
): number {
  const errors = diagnostics.filter((d) => d.severity === "error");
  const warnings = diagnostics.filter((d) => d.severity === "warning");
  const infos = diagnostics.filter((d) => d.severity === "info");

  if (opts.json) {
    io.stdout(
      `${JSON.stringify(
        {
          ok: errors.length === 0 && (!opts.strict || warnings.length === 0),
          elements: index.all().length,
          sources: index.sources.map((s) => ({ key: s.key, id: s.id, name: s.name })),
          patches: index.layers.map((l) => l.id),
          defaultOff,
          counts: { errors: errors.length, warnings: warnings.length, info: infos.length },
          ...(stamped ? { stamp: stamped } : {}),
          diagnostics,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    if (!opts.quiet) {
      for (const d of [...errors, ...warnings, ...infos]) io.stdout(line(d));
      for (const p of defaultOff)
        io.stdout(`note   ${p.layer}: "${p.name}" is off by default${p.group ? ` (group "${p.group}")` : ""}; checked switched on over the defaults\n`);
    }
    const summary = `${index.all().length} elements · ${errors.length} errors · ${warnings.length} warnings`;
    io.stdout(`${diagnostics.length || (defaultOff.length && !opts.quiet) ? "\n" : ""}${summary}\n`);
  }

  if (errors.length) return 1;
  if (opts.strict && warnings.length) return 1;
  return 0;
}
