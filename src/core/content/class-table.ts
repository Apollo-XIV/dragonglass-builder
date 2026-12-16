/**
 * A class's table, as the book prints it: one row per level, with the proficiency bonus, the
 * features gained, every column of `tables` and, for a slot caster, its spell slots. Only
 * `tables` is data; the rest is worked out from the class, so the page reads it and only edits
 * `tables`.
 *
 * Editing goes through a markdown table (Level, then one column per `tables` key), which the
 * content page hands to Obsidian's own editor and its table editing. `tableMarkdown` writes it,
 * `parseTableMarkdown` reads it back, and `tablesFromMarkdown` lays what was read over the
 * element's own columns, keeping every column the table left as it was exactly as it was stored.
 */

import { sameValue } from "../patch/hash";
import { casterLevel, proficiencyBonusFor, slotsForCasterLevel } from "../resolver/spellslots";
import type { ClassTables, Element, Grant, LevelEntry, Spellcasting } from "../types";
import { isUnlimitedCell } from "../types";
import { sentenceCase, slugify } from "./kind-template";

export const TABLE_LEVELS = 20;

type Cell = number | string | null;
type Column = ClassTables[string];

export interface TableFeature {
  /** A grant's element id; absent for a choice, which names no one element. */
  id?: string;
  name: string;
}

export interface ClassTableColumn {
  key: string;
  label: string;
  /** Where the column comes from: only `data` is stored, in `tables`. */
  kind: "level" | "proficiency" | "features" | "data" | "slot";
}

export interface ClassTableRow {
  level: number;
  features: TableFeature[];
  /** One per column, as text; "—" where there is nothing. Features are in `features`. */
  cells: string[];
}

export interface ClassTableModel {
  columns: ClassTableColumn[];
  rows: ClassTableRow[];
}

/** Whether an element has a table to show: columns in `tables`, or spell slots. */
export function hasClassTable(element: Element): boolean {
  if (element.kind !== "class" && element.kind !== "subclass") return false;
  return tablesOf(element) !== undefined || slotProgression(element) !== undefined;
}

/** The element's `tables`, when it is a map; an empty one counts, so a table just added shows. */
export function tablesOf(element: Element): ClassTables | undefined {
  const t = element.tables;
  return t && typeof t === "object" && !Array.isArray(t) ? (t as ClassTables) : undefined;
}

/** The column's labels, as a reader sees them: "lay-on-hands" is "Lay on hands". */
export function columnLabel(key: string): string {
  return sentenceCase(key);
}

/** The value in a column at a level, either shape. */
export function cellAt(column: Column | undefined, level: number): Cell | undefined {
  if (!column || typeof column !== "object") return undefined;
  return Array.isArray(column) ? column[level - 1] : (column as Record<string, Cell>)[String(level)];
}

export function showCell(value: Cell | undefined): string {
  if (value === undefined || value === null || value === "") return "—";
  if (isUnlimitedCell(value)) return "Unlimited";
  return String(value);
}

function slotProgression(element: Element): Spellcasting | undefined {
  const sc = element.spellcasting as Spellcasting | undefined;
  if (!sc || typeof sc !== "object") return undefined;
  return sc.progression === "full" || sc.progression === "half" || sc.progression === "third" ? sc : undefined;
}

const ORDINAL = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th"];

function grantIdOf(g: Grant): string | undefined {
  if (typeof g === "string") return g || undefined;
  return g && typeof g === "object" && typeof g.id === "string" ? g.id : undefined;
}

/** What a level brings, by name: its grants, then its named choices. */
function featuresAt(entry: LevelEntry | undefined, nameOf: (id: string) => string | undefined): TableFeature[] {
  if (!entry) return [];
  const out: TableFeature[] = [];
  for (const g of entry.grants ?? []) {
    const id = grantIdOf(g);
    if (id) out.push({ id, name: nameOf(id) ?? id });
  }
  // A choice named like a feature it fills (Fighting Style) is that feature, already listed.
  const named = new Set(out.map((f) => f.name.toLowerCase()));
  for (const c of entry.choices ?? []) if (c && typeof c.name === "string" && c.name && !named.has(c.name.toLowerCase())) out.push({ name: c.name });
  return out;
}

/**
 * The table a reader sees. A class has the level and proficiency bonus; a subclass, which adds
 * to its class's table, only its own columns. Undefined where there is nothing to show.
 */
export function classTable(element: Element, nameOf: (id: string) => string | undefined): ClassTableModel | undefined {
  if (!hasClassTable(element)) return undefined;
  const isClass = element.kind === "class";
  const tables = tablesOf(element) ?? {};
  const keys = Object.keys(tables);
  const sc = slotProgression(element);

  // Slot columns up to the highest spell level the class ever reaches.
  const slotsAt = (level: number): number[] => (sc && level >= (sc.startsAt ?? 1) ? slotsForCasterLevel(casterLevel(sc.progression, level, false)) : []);
  let maxSlot = 0;
  for (let l = 1; l <= TABLE_LEVELS; l++) maxSlot = Math.max(maxSlot, slotsAt(l).filter((n) => n > 0).length);

  const columns: ClassTableColumn[] = [
    { key: "level", label: "Level", kind: "level" },
    ...(isClass ? [{ key: "proficiency", label: "Proficiency bonus", kind: "proficiency" as const }] : []),
    { key: "features", label: "Features", kind: "features" },
    ...keys.map((key) => ({ key, label: columnLabel(key), kind: "data" as const })),
    ...ORDINAL.slice(0, maxSlot).map((label, i) => ({ key: `slot-${i + 1}`, label, kind: "slot" as const })),
  ];

  const levels = (element.levels ?? {}) as Record<string, LevelEntry>;
  const rows: ClassTableRow[] = [];
  for (let level = 1; level <= TABLE_LEVELS; level++) {
    const slots = slotsAt(level);
    rows.push({
      level,
      features: featuresAt(levels[String(level)], nameOf),
      cells: columns.map((c) => {
        switch (c.kind) {
          case "level":
            return ORDINAL[level - 1] ?? `${level}th`;
          case "proficiency":
            return `+${proficiencyBonusFor(level)}`;
          case "features":
            return "";
          case "data":
            return showCell(cellAt(tables[c.key], level));
          case "slot": {
            const n = slots[Number(c.key.slice(5)) - 1] ?? 0;
            return n > 0 ? String(n) : "—";
          }
        }
      }),
    });
  }
  return { columns, rows };
}

/** "Class table: **Lay on hands**, **Divine smite dice**": the foldout's row. */
export function tableSummary(element: Element): string {
  const keys = Object.keys(tablesOf(element) ?? {});
  return keys.length ? `Class table: ${keys.map((k) => `**${columnLabel(k)}**`).join(", ")}` : "Class table, no columns yet";
}

// -- editing ----------------------------------------------------------------------------------

const escapeCell = (text: string) => text.replace(/\|/g, "\\|");

function editCell(value: Cell | undefined): string {
  if (value === undefined || value === null) return "";
  return escapeCell(String(value));
}

/** `tables` as a markdown table: Level, then a column per key, one row per level. */
export function tableMarkdown(tables: ClassTables): string {
  const keys = Object.keys(tables);
  const header = ["Level", ...keys.map(columnLabel)];
  const lines = [`| ${header.join(" | ")} |`, `| ${header.map(() => "---").join(" | ")} |`];
  for (let level = 1; level <= TABLE_LEVELS; level++) lines.push(`| ${[String(level), ...keys.map((k) => editCell(cellAt(tables[k], level)))].join(" | ")} |`);
  return lines.join("\n");
}

/** A markdown row's cells, with escaped pipes kept in their cell. */
function splitRow(line: string): string[] | undefined {
  const t = line.trim();
  if (!t.startsWith("|")) return undefined;
  const cells: string[] = [];
  let cur = "";
  for (let i = 1; i < t.length; i++) {
    const ch = t[i]!;
    if (ch === "\\" && t[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (ch === "|") {
      cells.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) cells.push(cur.trim());
  return cells;
}

function readCell(text: string): Cell {
  const t = text.trim();
  if (!t || t === "—" || t === "-") return null;
  if (/^[+-]?\d+(\.\d+)?$/.test(t)) return Number(t);
  return t;
}

export interface ParsedTable {
  headers: string[];
  /** By level: the cells after Level. */
  rows: Map<number, Cell[]>;
}

/**
 * A markdown table read back: its headers after Level, and each row by the level in its first
 * cell. Undefined while it isn't a table whose first column is Level, as mid-edit it may not be.
 */
export function parseTableMarkdown(markdown: string): ParsedTable | undefined {
  const lines = markdown.split("\n").filter((l) => l.trim());
  if (lines.length < 2) return undefined;
  const head = splitRow(lines[0]!);
  const rule = splitRow(lines[1]!);
  if (!head || !rule || !rule.every((c) => /^:?-+:?$/.test(c))) return undefined;
  if (head[0]?.toLowerCase() !== "level") return undefined;
  const headers = head.slice(1);
  const rows = new Map<number, Cell[]>();
  for (const line of lines.slice(2)) {
    const cells = splitRow(line);
    if (!cells) return undefined;
    const level = Number.parseInt(cells[0] ?? "", 10);
    if (!Number.isInteger(level) || level < 1 || level > TABLE_LEVELS) continue;
    rows.set(level, headers.map((_, i) => readCell(cells[i + 1] ?? "")));
  }
  return { headers, rows };
}

/** A header's key: an existing column whose key or label it is, otherwise its slug. */
function keyFor(header: string, existing: string[], used: Set<string>): string | undefined {
  const known = existing.find((k) => !used.has(k) && (k === header || columnLabel(k).toLowerCase() === header.toLowerCase()));
  if (known) return known;
  const slug = slugify(header);
  if (!slug) return undefined;
  let key = slug;
  for (let n = 2; used.has(key); n++) key = `${slug}-${n}`;
  return key;
}

/** A column in the shape its old one had: a map keeps to the levels with values, an array runs to 20. */
function writeColumn(values: Cell[], old: Column | undefined): Column {
  if (old && !Array.isArray(old)) {
    const out: Record<string, Cell> = {};
    values.forEach((v, i) => {
      if (v !== null) out[String(i + 1)] = v;
    });
    return out;
  }
  return values;
}

/**
 * The element's `tables` after an edit of its markdown: columns in the table's order, each one
 * the table left unchanged kept exactly as it was stored, so an edit of one column changes only
 * that column in a patch.
 */
export function tablesFromMarkdown(parsed: ParsedTable, old: ClassTables): ClassTables {
  const existing = Object.keys(old);
  const used = new Set<string>();
  const out: ClassTables = {};
  parsed.headers.forEach((header, i) => {
    const key = keyFor(header, existing, used);
    if (!key) return;
    used.add(key);
    const values: Cell[] = [];
    for (let level = 1; level <= TABLE_LEVELS; level++) values.push(parsed.rows.get(level)?.[i] ?? null);
    const before = old[key];
    const same = before !== undefined && values.every((v, j) => sameValue(v, cellAt(before, j + 1) ?? null));
    out[key] = same ? before : writeColumn(values, before);
  });
  return out;
}

/** A new, empty column named `name`, after the others; its key is the name's slug, made unique. */
export function addTableColumn(element: Element, name: string): Element {
  const tables = tablesOf(element) ?? {};
  const slug = slugify(name) || "column";
  let key = slug;
  for (let n = 2; key in tables; n++) key = `${slug}-${n}`;
  return { ...element, tables: { ...tables, [key]: Array.from({ length: TABLE_LEVELS }, () => null) } };
}

/** The element without its table. */
export function removeTable(element: Element): Element {
  const next = { ...element };
  delete next.tables;
  return next;
}
