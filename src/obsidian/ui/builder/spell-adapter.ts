/**
 * What is specific to spells in the facet picker: the row, the facets a spell has, and why
 * a spell cannot be taken. The item adapter's counterpart; the picker itself is shared.
 */

import type { ContentIndex } from "../../../core/content";
import { factsOf } from "../../../core/content/facts";
import { unverifiedNotes } from "../../../core/content/provenance";
import type { ResolvedSpellcastingClass } from "../../../core/resolver/resolved";
import type { ClassSpellLimits } from "../../../core/resolver/spell-limits";
import { levelUpSwaps } from "../../../core/resolver/spell-limits";
import { swapsLeft } from "../../../core/resolver/spell-reach";
import type { BuildFile, Element, SpellElement, SpellEntry, SpellsFile } from "../../../core/types";
import type { DetailSpec } from "./detail";
import type { Facet } from "./facets";
import { sourceRefOf } from "./model";
import type { SourceRef } from "./source-filter";

export interface SpellRow {
  id: string;
  name: string;
  element: SpellElement;
  level: number;
  tags: string[];
  source?: SourceRef;
  tag?: string;
}

export function spellRows(index: ContentIndex, spells: Element[]): SpellRow[] {
  return spells
    .map((el) => {
      const spell = el as SpellElement;
      return {
        id: spell.id,
        name: spell.name,
        element: spell,
        level: typeof spell.spellLevel === "number" ? spell.spellLevel : 0,
        tags: spell.tags ?? [],
        source: sourceRefOf(index, spell.source),
        tag: index.abbreviation(spell.source),
      };
    })
    .sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

const titled = (value: string): string => value.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
const one = (value: string | undefined): string[] => (value ? [value] : []);

/** "1 action" is an action; anything that is not one of the three is longer. */
function castingValues(spell: SpellElement): string[] {
  const time = spell.castingTime?.match(/^1 (action|bonus action|reaction)\b/)?.[1];
  const out = [time ? time.replace(" ", "-") : spell.castingTime ? "longer" : undefined];
  if (spell.ritual) out.push("ritual");
  return out.filter((v): v is string => !!v);
}

/** Components are prose ("V, S, M (a pearl worth 100 gp)"); a priced material is its own value. */
function componentValues(spell: SpellElement): string[] {
  const text = spell.components ?? "";
  const out = ["V", "S", "M"].filter((c) => new RegExp(`(^|,\\s*)${c}\\b`).test(text));
  if (/\d[\d,]*\s?(?:cp|sp|ep|gp|pp)\b/.test(text)) out.push("costly");
  return out;
}

const LEVEL_ORDER = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

export const levelLabel = (level: number): string => (level === 0 ? "Cantrip" : `Level ${level}`);

/** The facets a spell list is filtered by. A facet no row has a value for has no chip. */
export function spellFacets({ byClass }: { byClass: boolean }): Facet<SpellRow>[] {
  return [
    { key: "level", label: "Level", values: (r) => [String(r.level)], format: (v) => levelLabel(Number(v)), order: LEVEL_ORDER },
    { key: "school", label: "School", values: (r) => one(r.element.school), format: titled },
    {
      key: "casting",
      label: "Casting time",
      values: (r) => castingValues(r.element),
      format: titled,
      order: ["action", "bonus-action", "reaction", "ritual", "longer"],
    },
    { key: "concentration", label: "Concentration", values: (r) => [r.element.concentration ? "yes" : "no"], format: titled },
    {
      key: "damage",
      label: "Damage",
      values: (r) => [...new Set((r.element.actions ?? []).map((a) => a.damageType).filter((t): t is string => !!t))],
      format: titled,
    },
    {
      key: "components",
      label: "Components",
      values: (r) => componentValues(r.element),
      format: (v) => (v === "costly" ? "Costly material" : v === "M" ? "Material" : v === "V" ? "Verbal" : "Somatic"),
      order: ["V", "S", "M", "costly"],
    },
    // Only where the list is more than one class's, which is what an extra from any class is.
    ...(byClass
      ? [
          {
            key: "class",
            label: "Class",
            values: (r: SpellRow) => r.tags.filter((t) => t.endsWith("-spell")),
            format: (v: string) => titled(v.replace(/-spell$/, "")),
          },
        ]
      : []),
    { key: "ruleset", label: "Ruleset", values: (r) => one(r.source?.ruleset) },
    { key: "source", label: "Source", values: (r) => one(r.source?.id), format: (v) => v.toUpperCase() },
  ];
}

/** The school's icon, by its id; a spell with no school gets the plain spell mark. */
export const spellIcon = (spell: SpellElement): string => (spell.school ? `dg-school-${spell.school}` : "dg-spell");

export function spellReading(index: ContentIndex, spell: Element, tag?: string): DetailSpec {
  return {
    title: spell.name,
    subtitle: levelLabel(typeof spell.spellLevel === "number" ? spell.spellLevel : 0),
    tag: tag ?? index.abbreviation(spell.source),
    text: typeof spell.text === "string" ? spell.text : undefined,
    facts: factsOf(spell),
    unverified: unverifiedNotes(spell),
  };
}

// ---------------------------------------------------------------------------
// What a class holds, and what may be added
// ---------------------------------------------------------------------------

/** The spells file's entries a class holds as its own: chosen for it, or the only class there is. */
export function entriesFor(file: SpellsFile | undefined, cls: string, single: boolean): SpellEntry[] {
  return (file?.spells ?? []).filter((e) => e.class === cls || (!e.class && single));
}

export interface SwapState {
  earned: number;
  used: number;
  left: number;
  /** Whether there is a save to swap against: a character being made swaps nothing, and needs nothing. */
  saved: boolean;
}

/**
 * Swaps open in this edit session (spec 3.5): what the levels gained since the save earned,
 * less the saved spells of this class that are gone. Absent `base` is a character being made.
 */
export function sessionSwaps(
  cls: ResolvedSpellcastingClass,
  base: { build?: BuildFile; spells?: SpellsFile } | undefined,
  now: SpellsFile | undefined,
  single: boolean,
): SwapState {
  if (!base?.build) return { earned: 0, used: 0, left: 0, saved: false };
  const savedLevels = base.build.levels.filter((l) => l.class === cls.class).length;
  const savedIds = entriesFor(base.spells, cls.class, single)
    .filter((e) => !e.extra)
    .map((e) => e.id);
  const nowIds = new Set(entriesFor(now, cls.class, single).map((e) => e.id));
  return { ...swapsLeft(levelUpSwaps(cls), cls.level, savedLevels, savedIds, nowIds), saved: true };
}

/** Why a spell cannot be added for a class, worded for the row; undefined when it can. */
export function whyNot(
  level: number,
  cls: ResolvedSpellcastingClass,
  limits: ClassSpellLimits,
  { extra, ceiling }: { extra: boolean; ceiling: number },
): string | undefined {
  if (level > ceiling) return `${levelLabel(level)}; ${cls.name} ${cls.level} learns up to level ${ceiling}`;
  // An extra is outside every count.
  if (extra) return undefined;
  if (level === 0) {
    const c = limits.cantrips;
    return c.cap !== undefined && c.used >= c.cap ? `Cantrips full (${c.used} of ${c.cap})` : undefined;
  }
  const l = limits.leveled;
  if (l.cap !== undefined && l.used >= l.cap) return `${fullLabel(cls)} full (${l.used} of ${l.cap})`;
  const plan = limits.plan;
  if (plan && plan.room[level - 1] === 0) {
    // The spell level whose room ran out first: adding a level-3 spell needs room at 1, 2 and 3.
    let m = level;
    for (let n = 1; n <= level; n++)
      if (plan.reach[n - 1]! - plan.held[n - 1]! <= 0) {
        m = n;
        break;
      }
    return `No room for a level ${level} spell: at most ${plan.reach[m - 1]} of level ${m} or higher at ${cls.name} ${cls.level}`;
  }
  return undefined;
}

/**
 * Why a held spell cannot be let go of, when only a swap would allow it. Only leveled spells:
 * the book holds no cantrips, and the reach does not bound them.
 */
export function whyKeep(cls: ResolvedSpellcastingClass, swaps: SwapState, level: number, savedNow: boolean): string | undefined {
  if (!swaps.saved || !savedNow || level === 0) return undefined;
  if (cls.type === "spellbook") return "A spell in the book stays in it";
  if (cls.type === "known" && swaps.left <= 0) return "Swap only at a level-up";
  return undefined;
}

export function fullLabel(cls: Pick<ResolvedSpellcastingClass, "type">): string {
  return cls.type === "known" ? "Spells known" : cls.type === "spellbook" ? "Spellbook" : "Prepared list";
}
