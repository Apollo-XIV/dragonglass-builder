/**
 * A spell as a row, and spells as groups by level: one drawing for the builder's Spells section
 * and the sheet's Spells tab, as `InventoryRows` is for items. Plus the writes both make to the
 * spells file, so preparing on the sheet and in the builder is one thing.
 */

import type { ReactNode } from "react";
import { factsOf } from "../../core/content/facts";
import type { ResolvedSpell } from "../../core/resolver/resolved";
import type { SpellEntry, SpellsFile } from "../../core/types";
import type { CharacterStore } from "../character-store";
import { Leads, ReadRow } from "./narrow/targets";
import { spellGlance } from "./spell-leads";
import { SpellLevel, spellLevelName } from "./spell-level";

const schoolName = (school: string): string => `${school.charAt(0).toUpperCase()}${school.slice(1)}`;

export function SpellRow({
  spell,
  note,
  warning,
  className,
  onTap,
  children,
  showLevel = true,
  characterLevel,
  actions,
  slotStepper,
}: {
  spell: ResolvedSpell;
  /** The character's level, so the reading puts a cantrip's current tier first. */
  characterLevel?: number;
  /** Drawn after the reading in the sheet a hold opens: the slot stepper. */
  actions?: ReactNode;
  /** The slot stepper is among `actions`, so the reading leaves the slot scaling to it. */
  slotStepper?: boolean;
  /** Off under a heading that already says the level. */
  showLevel?: boolean;
  /** Said after the leads: "Extra", "Always prepared: Oath of Devotion". */
  note?: string;
  warning?: string;
  className?: string;
  onTap?: () => void;
  /** The row's own controls: prepare, cast, remove. */
  children?: ReactNode;
}): ReactNode {
  const { lead, rest } = spellGlance(spell);
  return (
    <ReadRow
      title={spell.name}
      icon={spell.school ? `dg-school-${spell.school}` : "dg-spell"}
      titleSuffix={
        <>
          {spell.school ? <span className="dg-sr-only">{`${schoolName(spell.school)}, `}</span> : null}
          {showLevel ? <SpellLevel level={spell.spellLevel} tooltip /> : null}
        </>
      }
      lead={lead}
      subtitle={[...rest, note].filter(Boolean).join(" · ")}
      warning={warning}
      text={spell.text}
      facts={factsOf(spell.element, undefined, { actions: spell.actions, level: characterLevel, slotStepper })}
      actions={actions}
      className={["dg-spell-row", className].filter(Boolean).join(" ")}
      onTap={onTap}
    >
      {children}
    </ReadRow>
  );
}

/** A spell's glance in a picker row: its level, then the leads every spell row shows. */
export function SpellGlance({ spell }: { spell: { spellLevel?: number; castingTime?: string; range?: string; components?: string; concentration?: boolean; ritual?: boolean } }): ReactNode {
  const { lead, rest } = spellGlance(spell);
  return (
    <span className="dg-sp-glance">
      <SpellLevel level={spell.spellLevel ?? 0} className="dg-sp-glance-level" />
      {lead.length || rest.length ? <span aria-hidden="true"> · </span> : null}
      <Leads lead={lead} />
      {rest.length ? `${lead.length ? " · " : ""}${rest.join(" · ")}` : null}
    </span>
  );
}

/** Spells by level, cantrips first, each level's spells by name. */
export function byLevel<S extends { spellLevel: number; name: string }>(spells: S[]): [number, S[]][] {
  const groups = new Map<number, S[]>();
  for (const s of [...spells].sort((a, b) => a.name.localeCompare(b.name))) {
    const list = groups.get(s.spellLevel) ?? [];
    list.push(s);
    groups.set(s.spellLevel, list);
  }
  return [...groups].sort(([a], [b]) => a - b);
}

/** A quiet heading over one level's spells: the glyph, the level's name, how many. */
export function LevelHeading({ level, count, children }: { level: number; count?: number; children?: ReactNode }): ReactNode {
  return (
    <div className="dg-spell-group-head">
      <SpellLevel level={level} className="dg-spell-group-glyph" />
      <span className="dg-spell-group-name">{level === 0 ? "Cantrips" : spellLevelName(level)}</span>
      {count !== undefined ? <span className="dg-spell-group-count">{count}</span> : null}
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const emptyFile = (): SpellsFile => ({ kind: "spells", schemaVersion: 1, spells: [] });

/** Whether an entry is this spell's for this class: chosen for it, or the only class there is. */
export const entryOf =
  (id: string, cls: string | undefined, single: boolean) =>
  (e: SpellEntry): boolean =>
    e.id === id && (e.class === cls || (!e.class && (single || !cls)));

/**
 * Prepare a spell, or stop preparing it. A spell not in the file yet (a Cleric's, from the whole
 * list) is added prepared; one that was only there to be prepared is removed when it is
 * unprepared, so the file does not fill with `prepared: false`.
 */
export function setPrepared(
  store: CharacterStore,
  id: string,
  cls: { class: string; type: string },
  single: boolean,
  on: boolean,
): void {
  const file = store.data.spells ?? emptyFile();
  const mine = entryOf(id, cls.class, single);
  const found = file.spells.find(mine);
  let spells: SpellEntry[];
  if (!found) spells = on ? [...file.spells, { id, class: cls.class, prepared: true }] : file.spells;
  else if (!on && cls.type === "prepared" && !found.extra) spells = file.spells.filter((e) => !mine(e));
  else
    spells = file.spells.map((e) => {
      if (!mine(e)) return e;
      if (on) return { ...e, prepared: true };
      const { prepared: _gone, ...rest } = e;
      return rest;
    });
  store.update("spells", { ...file, spells });
}

export function removeSpell(store: CharacterStore, id: string, cls: string | undefined, single: boolean): void {
  const file = store.data.spells;
  if (!file) return;
  const mine = entryOf(id, cls, single);
  store.update("spells", { ...file, spells: file.spells.filter((e) => !mine(e)) });
}
