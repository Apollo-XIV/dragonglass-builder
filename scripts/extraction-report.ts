/**
 * PROTOTYPE: throwaway, except the prose editor adapter.
 *
 * Part B of docs/specs/content-editor-prototype-spec.md: how reliably the converter's two
 * deterministic extractors infer mechanics from prose written in the style of the existing
 * content. It decides whether suggested mechanics are worth showing in the editor at all.
 *
 *   npm run extraction-report
 *
 * It imports `readMechanics` (mechanics.ts) and `applyStockPhrases` (stock-phrases.ts) by path
 * from the converter checkout beside this one (`../dragonglass-5etools-converter`, or
 * `DRAGONGLASS_CONVERTER`), and changes nothing there. With no checkout it says so and exits 0.
 *
 * Each feature element with text is copied with its modifiers, resources, actions, effects and
 * innate spells taken off, both extractors are run on the copy, and what they suggest is matched
 * against what the element carried. The report goes to docs/reports/extraction-reliability.md.
 */

import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { sameValue } from "../src/core/patch/hash";
import type { Element } from "../src/core/types";
import { indexFromDisk } from "../src/node/load-source";

const converter = resolve(process.env.DRAGONGLASS_CONVERTER ?? "../dragonglass-5etools-converter");
const OUT = resolve("docs/reports/extraction-reliability.md");
/** No percentage for a category with fewer suggestions than this. */
const MIN_SAMPLE = 10;

interface Detection {
  label: string;
  quote: string;
}
interface Extractors {
  readMechanics(text: string | undefined, already?: Iterable<string>): { modifiers: Record<string, unknown>[]; extracted: Detection[]; detected: Detection[] };
  applyStockPhrases(element: Element, overlaid: boolean, spent?: ReadonlySet<string>): { extracted: Detection[]; detected: Detection[] };
  FEATURE_KINDS: ReadonlySet<string>;
}

async function loadExtractors(): Promise<Extractors | undefined> {
  const mechanics = resolve(converter, "src/mechanics.ts");
  const stock = resolve(converter, "src/stock-phrases.ts");
  if (!existsSync(mechanics) || !existsSync(stock)) return undefined;
  const m = (await import(pathToFileURL(mechanics).href)) as Pick<Extractors, "readMechanics">;
  const s = (await import(pathToFileURL(stock).href)) as Pick<Extractors, "applyStockPhrases" | "FEATURE_KINDS">;
  return { readMechanics: m.readMechanics, applyStockPhrases: s.applyStockPhrases, FEATURE_KINDS: s.FEATURE_KINDS };
}

type Category = "modifier" | "resource" | "action";
const CATEGORIES: Category[] = ["modifier", "resource", "action"];
type Part = Record<string, unknown>;
type Verdict = "right" | "key-only" | "wrong";

interface Finding {
  category: Category;
  verdict: Verdict;
  element: string;
  quote: string;
  suggested: string;
  original: string;
  /** A wrong suggestion whose exact part is on an element that grants this one (a species carrying its trait's resistance). */
  onParent?: string;
}

interface Tally {
  suggested: number;
  right: number;
  keyOnly: number;
  wrong: number;
  authored: number;
  /** Right suggestions matched to a hand-authored part. */
  matched: number;
  /** Hand-authored parts whose own text appears in the element's text, and how many of those were matched right. */
  prose: number;
  proseMatched: number;
}

const blank = (): Tally => ({ suggested: 0, right: 0, keyOnly: 0, wrong: 0, authored: 0, matched: 0, prose: 0, proseMatched: 0 });

const STRIPPED = ["modifiers", "resources", "actions", "effects", "innateSpells"] as const;

function partsOf(el: Element, category: Category): Part[] {
  const field = category === "modifier" ? "modifiers" : category === "resource" ? "resources" : "actions";
  return ((el[field] as Part[] | undefined) ?? []).filter((p) => p && typeof p === "object");
}

function describe(category: Category, p: Part): string {
  if (category === "modifier") return [p.target, p.op, p.value === undefined ? undefined : JSON.stringify(p.value)].filter(Boolean).join(" ");
  if (category === "resource") return `max ${JSON.stringify(p.max)}, recharge ${JSON.stringify(((p.recharge as Part[] | undefined) ?? []).map((r) => r.on))}`;
  return `${String(p.activation)}${p.cost ? ` cost ${JSON.stringify(p.cost)}` : ""}`;
}

const rechargeOn = (p: Part) => ((p.recharge as Part[] | undefined) ?? []).map((r) => r.on);

/**
 * Judges one suggestion against the original's parts of its kind, taking the counterpart it
 * matches so no original part is counted twice. `costIds` maps a suggested resource's id to the
 * original resource it matched, so an action's cost can be compared across the two namings.
 */
function judge(category: Category, s: Part, originals: Part[], taken: Set<Part>, costIds: Map<string, string>): { verdict: Verdict; counterpart?: Part } {
  const open = originals.filter((o) => !taken.has(o));
  const full = (o: Part): boolean => {
    if (category === "modifier") return `${o.target}.${o.op}` === `${s.target}.${s.op}` && sameValue(o.value, s.value);
    if (category === "resource") return sameValue(o.max, s.max) && sameValue(rechargeOn(o), rechargeOn(s));
    const cost = s.cost ? Object.fromEntries(Object.entries(s.cost as Record<string, unknown>).map(([k, v]) => [costIds.get(k) ?? k, v])) : undefined;
    return o.activation === s.activation && sameValue(o.cost, cost);
  };
  const key = (o: Part): boolean => {
    if (category === "modifier") return `${o.target}.${o.op}` === `${s.target}.${s.op}`;
    if (category === "resource") return sameValue(o.max, s.max) || sameValue(rechargeOn(o), rechargeOn(s));
    return o.activation === s.activation;
  };
  const right = open.find(full);
  if (right) return { verdict: "right", counterpart: right };
  const partial = open.find(key);
  if (partial) return { verdict: "key-only", counterpart: partial };
  return { verdict: "wrong" };
}

function quoteFor(category: Category, s: Part, mech: Detection[], stock: Detection[]): string {
  if (category === "modifier") {
    const near = mech.find((d) => String(s.target).split(".").some((seg) => d.quote.toLowerCase().includes(seg.toLowerCase())));
    return (near ?? mech[0])?.quote ?? "";
  }
  const labels = category === "resource" ? ["uses", "recharge", "one use"] : ["activation"];
  return stock.filter((d) => labels.some((l) => d.label.startsWith(l))).map((d) => d.quote).join(" / ");
}

interface SetReport {
  name: string;
  /** Wrong suggestions an element granting this one already carries. */
  onParent: number;
  elements: number;
  tallies: Record<Category, Tally>;
  detected: number;
  findings: Finding[];
}

/** Which elements grant each id, at the top level or at any level. */
function grantersOf(elements: Element[]): Map<string, Element[]> {
  const out = new Map<string, Element[]>();
  for (const el of elements) {
    const grants = [...(el.grants ?? []), ...Object.values(el.levels ?? {}).flatMap((entry) => entry?.grants ?? [])];
    for (const g of grants) {
      const id = typeof g === "string" ? g : g.id;
      out.set(id, [...(out.get(id) ?? []), el]);
    }
  }
  return out;
}

function measure(name: string, elements: Element[], x: Extractors): SetReport {
  const granters = grantersOf(elements);
  let onParent = 0;
  const tallies = { modifier: blank(), resource: blank(), action: blank() };
  const findings: Finding[] = [];
  let detected = 0;
  let count = 0;
  for (const original of elements) {
    if (!x.FEATURE_KINDS.has(original.kind) || typeof original.text !== "string" || !original.text.trim()) continue;
    count++;
    const text = original.text;
    const copy = structuredClone(original);
    for (const f of STRIPPED) delete copy[f];
    const mech = x.readMechanics(copy.text);
    copy.modifiers = mech.modifiers as Element["modifiers"];
    const stock = x.applyStockPhrases(copy, false);
    detected += mech.detected.length + stock.detected.length;

    const costIds = new Map<string, string>();
    for (const category of CATEGORIES) {
      const t = tallies[category];
      const originals = partsOf(original, category);
      t.authored += originals.length;
      const proseSourced = new Set(originals.filter((o) => typeof o.text === "string" && o.text && text.includes(o.text)));
      t.prose += proseSourced.size;
      const taken = new Set<Part>();
      for (const s of partsOf(copy, category)) {
        t.suggested++;
        const { verdict, counterpart } = judge(category, s, originals, taken, costIds);
        if (counterpart) taken.add(counterpart);
        if (category === "resource" && counterpart) costIds.set(String(s.id), String(counterpart.id));
        if (verdict === "right") {
          t.right++;
          t.matched++;
          if (counterpart && proseSourced.has(counterpart)) t.proseMatched++;
          continue;
        }
        if (verdict === "key-only") t.keyOnly++;
        else t.wrong++;
        const parent =
          verdict === "wrong"
            ? (granters.get(original.id) ?? []).find((g) => judge(category, s, partsOf(g, category), new Set(), costIds).verdict === "right")
            : undefined;
        if (parent) onParent++;
        findings.push({
          ...(parent ? { onParent: parent.id } : {}),
          category,
          verdict,
          element: original.id,
          quote: quoteFor(category, s, mech.extracted, stock.extracted),
          suggested: describe(category, s),
          original: originals.length ? originals.map((o) => describe(category, o)).join("; ") : "nothing",
        });
      }
    }
  }
  return { name, elements: count, tallies, detected, findings, onParent };
}

const pct = (n: number, d: number, sample: number) => (sample < MIN_SAMPLE || d === 0 ? "—" : `${Math.round((100 * n) / d)}%`);

function table(r: SetReport): string {
  const rows = CATEGORIES.map((c) => {
    const t = r.tallies[c];
    return `| ${c} | ${t.suggested} | ${t.right} | ${t.keyOnly} | ${t.wrong} | ${pct(t.right, t.suggested, t.suggested)} | ${pct(t.right + t.keyOnly, t.suggested, t.suggested)} | ${t.authored} | ${pct(t.matched, t.authored, t.suggested)} | ${t.prose} | ${pct(t.proseMatched, t.prose, t.suggested)} |`;
  });
  return [
    `### ${r.name}`,
    "",
    `${r.elements} feature elements with text. ${r.detected} clauses detected as carrying mechanics the extractors could not express. ${r.onParent} of the wrong suggestions are carried, exactly, by an element that grants this one.`,
    "",
    "| part | suggested | right | key-only | wrong | precision | key precision | hand-authored | recall | prose-sourced | prose recall |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ...rows,
    "",
  ].join("\n");
}

function findingsList(r: SetReport): string {
  if (!r.findings.length) return `No wrong or key-only suggestions in ${r.name}.\n`;
  const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
  return [
    `### ${r.name}: every wrong and key-only suggestion`,
    "",
    "| verdict | part | element | sentence | suggested | original has |",
    "| --- | --- | --- | --- | --- | --- |",
    ...r.findings
      .sort((a, b) => a.category.localeCompare(b.category) || a.verdict.localeCompare(b.verdict) || a.element.localeCompare(b.element))
      .map((f) => `| ${f.verdict} | ${f.category} | \`${f.element}\` | ${esc(f.quote) || "—"} | \`${esc(f.suggested)}\` | ${esc(f.original)}${f.onParent ? ` (exactly as suggested on \`${f.onParent}\`, which grants it)` : ""} |`),
    "",
  ].join("\n");
}

async function main(): Promise<void> {
  const x = await loadExtractors();
  if (!x) {
    console.log(`extraction-report: no converter checkout at ${converter}; nothing to measure.`);
    return;
  }

  const sets: [string, string[]][] = [["content/srd (hand-mechanised slice)", [resolve("content/srd")]]];
  for (const repo of ["dragonglass-source-5e-srd-5.1", "dragonglass-source-5e-srd-5.2"]) {
    const root = resolve("..", repo);
    if (existsSync(resolve(root, "dragonglass.json"))) sets.push([`${repo} (published)`, [root]]);
  }

  const reports = sets.map(([name, roots]) => measure(name, indexFromDisk(...roots).all(), x));
  const lines = [
    "# Extraction reliability",
    "",
    "The extractors recognise the books' stock phrasing, so these numbers describe SRD-style text. Homebrew written in a different voice will do worse.",
    "",
    `Generated by \`npm run extraction-report\` (scripts/extraction-report.ts) against the converter at \`${converter.replace(resolve(".."), "..")}\`. See docs/specs/content-editor-prototype-spec.md, Part B.`,
    "",
    "## How to read it",
    "",
    "- **right**: the original has a part with the same key and value (modifier: `target.op` and `value`; resource: `max` and the `recharge` `on` values; action: `activation` and `cost`, with a cost naming a suggested resource read as the original resource it matched).",
    "- **key-only**: the same key, a different value (resource: one of `max` and recharge matches; action: the activation only).",
    "- **wrong**: no counterpart on the original at all.",
    "- **precision** is right over suggested; **key precision** right plus key-only over suggested; **recall** right over hand-authored.",
    "- **prose-sourced** are the hand-authored parts whose own `text` appears in the element's text. A mechanic that came from a typed 5etools field, which the prose never states, cannot be extracted; prose recall leaves those out. Modifiers and resources rarely carry a `text` of their own, so this subset is mostly actions.",
    `- No percentage is given for a category with fewer than ${MIN_SAMPLE} suggestions (—).`,
    "",
    "## Tables",
    "",
    ...reports.map(table),
    "## Wrong and key-only suggestions",
    "",
    ...reports.map(findingsList),
  ];
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${lines.join("\n")}\n`);
  for (const r of reports) {
    const t = CATEGORIES.map((c) => `${c} ${r.tallies[c].right}/${r.tallies[c].suggested}`).join(", ");
    console.log(`${r.name}: ${r.elements} features; right/suggested ${t}`);
  }
  console.log(`wrote ${OUT}`);
}

void main();
