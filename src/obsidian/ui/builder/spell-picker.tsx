/**
 * Learning spells for one class: the facet picker in toggle mode, under a header that says
 * what the class may still take. It opens as a sheet, which the desktop docks in its side
 * panel, and every tap writes at once: the builder session is the undo.
 *
 * Everything shown is read from the store on each render, never from the props of whatever
 * opened it, because the sheet host renders before the section that opened the sheet.
 */

import { useMemo, useState, type ReactNode } from "react";
import { classSpellList } from "../../../core/resolver/spell-list";
import type { ResolvedSpellcastingClass } from "../../../core/resolver/resolved";
import type { ClassSpellLimits } from "../../../core/resolver/spell-limits";
import type { ExtraSpellPick, SpellEntry, SpellsFile } from "../../../core/types";
import type { CharacterStore } from "../../character-store";
import { usePlugin, useStoreVersion } from "../context";
import { useSheet } from "../narrow/sheet";
import { Leads } from "../narrow/targets";
import { spellGlance } from "../spell-leads";
import { SpellLevel } from "../spell-level";
import { Meter } from "../spell-meters";
import { DetailBody } from "./detail";
import { FacetPicker } from "./facet-picker";
import { inheritedFilterOf } from "./model";
import {
  entriesFor,
  levelLabel,
  sessionSwaps,
  spellFacets,
  spellIcon,
  spellReading,
  spellRows,
  whyKeep,
  whyNot,
  type SpellRow,
  type SwapState,
} from "./spell-adapter";

/** "Level 11: choose 1 spell of level 6": what a class level unlocked outside its counts. */
export function describePick(pick: ExtraSpellPick): string {
  const levels = pick.spellLevels?.length
    ? ` of level ${pick.spellLevels.length > 1 ? `${Math.min(...pick.spellLevels)}–${Math.max(...pick.spellLevels)}` : pick.spellLevels[0]}`
    : "";
  return `Level ${pick.level}: choose ${pick.choose} spell${pick.choose === 1 ? "" : "s"}${levels}${pick.anyClass ? ", from any class" : ""}`;
}

/** Opens the picker for a class, in the side panel on desktop and a tall sheet on a phone. */
export function useSpellPicker(store: CharacterStore): (cls: ResolvedSpellcastingClass, opts?: { extras?: boolean }) => void {
  const sheet = useSheet();
  return (cls, opts) =>
    sheet.open({
      title: opts?.extras ? "Add extra spells" : cls.type === "prepared" ? "Prepare spells" : "Add spells",
      subtitle: cls.name,
      tall: true,
      body: () => <SpellPickerSheet store={store} classId={cls.class} extras={opts?.extras} close={sheet.close} />,
    });
}

const emptyFile = (): SpellsFile => ({ kind: "spells", schemaVersion: 1, spells: [] });

export function SpellPickerSheet({
  store,
  classId,
  extras: startExtras = false,
  close,
}: {
  store: CharacterStore;
  classId: string;
  extras?: boolean;
  close: () => void;
}): ReactNode {
  useStoreVersion(store);
  const { plugin } = usePlugin();
  const sheet = useSheet();
  const [extras, setExtras] = useState(startExtras);
  const [anyClass, setAnyClass] = useState(false);
  const [castable, setCastable] = useState(true);
  const index = store.index;
  const casting = store.resolved?.spellcasting;
  const cls = casting?.classes.find((c) => c.class === classId);
  const limits = casting?.limits.find((l) => l.class === classId);
  const wide = extras && anyClass;
  const all = useMemo(
    () => (index && cls ? spellRows(index, wide ? index.query({ kind: "spell" }) : classSpellList(index, cls)) : []),
    // The list only changes with the class's list, not with each pick.
    [index, wide, cls?.list, cls?.listAdditions], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const facets = useMemo(() => spellFacets({ byClass: wide }), [wide]);
  if (!index || !casting || !cls || !limits) return <p className="dg-muted">This class no longer casts spells.</p>;

  const single = casting.classes.length === 1;
  const file = store.data.spells;
  const mine = entriesFor(file, cls.class, single);
  const held = new Set(mine.map((e) => e.id));
  const saved = new Set(entriesFor(store.editBase?.spells, cls.class, single).map((e) => e.id));
  const swaps = sessionSwaps(cls, store.editBase, file, single);
  const enforce = plugin.settings.enforceRequirements;
  // Mystic Arcanum-style picks are higher than anything the class has slots for.
  const ceiling = extras
    ? Math.max(limits.maxSpellLevel, ...limits.extraPicks.flatMap((p) => p.spellLevels ?? []))
    : limits.maxSpellLevel;
  const rows = castable ? all.filter((r) => r.level <= ceiling || held.has(r.id)) : all;
  const prepares = cls.type === "prepared";

  const write = (spells: SpellEntry[]): void => store.update("spells", { ...(store.data.spells ?? emptyFile()), spells });
  const toggle = (row: SpellRow): void => {
    const current = store.data.spells?.spells ?? [];
    const ours = (e: SpellEntry): boolean => e.id === row.id && (e.class === cls.class || (!e.class && single));
    if (current.some(ours)) return write(current.filter((e) => !ours(e)));
    write([
      ...current,
      {
        id: row.id,
        class: cls.class,
        ...(extras ? { extra: true } : {}),
        // A prepared caster chooses what to prepare, so a pick is a preparation.
        ...(prepares && !extras && row.level > 0 ? { prepared: true } : {}),
      },
    ]);
  };

  const note = (row: SpellRow): { text: string; disabled?: boolean; tone?: "warn" | "muted" } | undefined => {
    if (held.has(row.id)) {
      // Advice the header already gives; only a hard limit needs saying on the row.
      const keep = enforce ? whyKeep(cls, swaps, row.level, saved.has(row.id)) : undefined;
      if (keep) return { text: keep, disabled: true, tone: "muted" };
      // Held, but more than the class can have: said, never locked, so it can be let go of.
      const extra = mine.some((e) => e.id === row.id && e.extra);
      const too = row.level > limits.maxSpellLevel && !extra;
      return too ? { text: `${levelLabel(row.level)}; ${cls.name} ${cls.level} learns up to level ${limits.maxSpellLevel}`, tone: "warn" } : undefined;
    }
    // Held some other way: another class's pick, a grant. A spell is held once.
    const other = casting.spells.find((s) => s.id === row.id);
    if (other) {
      const by = casting.classes.find((c) => c.class === other.class);
      const text = other.alwaysPrepared ? "Always prepared" : other.innateOnly || other.free ? "Granted" : by ? `Known as ${by.name}` : "Already known";
      return { text, disabled: true, tone: "muted" };
    }
    const why = whyNot(row.level, cls, limits, { extra: extras, ceiling });
    return why ? { text: why, disabled: enforce, tone: "warn" } : undefined;
  };

  return (
    <FacetPicker
      rows={rows}
      idOf={(r) => r.id}
      nameOf={(r) => r.name}
      searchOf={(r) => r.tags}
      facets={facets}
      initialFilter={inheritedFilterOf(index, cls.class)}
      sourceOf={(r) => r.source?.label ?? r.tag}
      iconOf={(r) => spellIcon(r.element)}
      renderMeta={(r) => <SpellMeta row={r} />}
      header={
        <LearnHeader
          cls={cls}
          limits={limits}
          swaps={swaps}
          ceiling={ceiling}
          extras={extras}
          anyClass={anyClass}
          castable={castable}
          setExtras={setExtras}
          setAnyClass={setAnyClass}
          setCastable={setCastable}
        />
      }
      toggle={{
        isOn: (r) => held.has(r.id),
        onToggle: toggle,
        note,
        labels: prepares && !extras ? { off: "Prepare", on: "Prepared" } : { off: "Learn", on: "Learned" },
      }}
      added={{}}
      onAdd={() => {}}
      onStep={() => {}}
      onRead={(r) => sheet.open({ title: r.name, subtitle: r.tag, body: () => <DetailBody spec={spellReading(index, r.element, r.tag)} /> })}
      close={close}
    />
  );
}

/** A spell row's glance: its level, then the leads every spell row shows. */
function SpellMeta({ row }: { row: SpellRow }): ReactNode {
  const { lead, rest } = spellGlance(row.element);
  return (
    <span className="dg-sp-glance">
      <SpellLevel level={row.level} className="dg-sp-glance-level" />
      {lead.length || rest.length ? <span aria-hidden="true"> · </span> : null}
      <Leads lead={lead} />
      {rest.length ? `${lead.length ? " · " : ""}${rest.join(" · ")}` : null}
    </span>
  );
}

function LearnHeader({
  cls,
  limits,
  swaps,
  ceiling,
  extras,
  anyClass,
  castable,
  setExtras,
  setAnyClass,
  setCastable,
}: {
  cls: ResolvedSpellcastingClass;
  limits: ClassSpellLimits;
  swaps: SwapState;
  ceiling: number;
  extras: boolean;
  anyClass: boolean;
  castable: boolean;
  setExtras: (on: boolean) => void;
  setAnyClass: (on: boolean) => void;
  setCastable: (on: boolean) => void;
}): ReactNode {
  const plan = limits.plan;
  const verb = extras ? "Extra spells for" : cls.type === "prepared" ? "Preparing for" : "Learning for";
  const leveledLabel = cls.type === "known" ? "Spells" : cls.type === "spellbook" ? "Spellbook" : "Prepared";
  const over = [limits.cantrips, limits.leveled].some((c) => c.cap !== undefined && c.used > c.cap) || !!plan?.exceeded;
  const unlocked = limits.extraPicks;
  return (
    <div className={over && !extras ? "dg-learn-head is-over" : "dg-learn-head"}>
      <div className="dg-learn-title">
        <span>
          {verb} <strong>{cls.name} {cls.level}</strong>
        </span>
        <span className="dg-learn-ceiling">
          up to <SpellLevel level={ceiling} tooltip />
        </span>
      </div>
      {extras ? (
        <p className="dg-learn-line">Extra spells don't count against anything.</p>
      ) : (
        <div className="dg-learn-meters">
          {limits.cantrips.cap !== undefined || limits.cantrips.used > 0 ? (
            <Meter label="Cantrips" used={limits.cantrips.used} cap={limits.cantrips.cap} />
          ) : null}
          <Meter label={leveledLabel} used={limits.leveled.used} cap={limits.leveled.cap} />
        </div>
      )}
      {!extras && plan && ceiling > 1 ? (
        <div className="dg-learn-room" aria-label="Room by spell level">
          <span className="dg-learn-room-label">Room</span>
          {Array.from({ length: ceiling }, (_, i) => (
            <span key={i} className={plan.room[i] === 0 ? "dg-learn-room-cell is-full" : "dg-learn-room-cell"}>
              <SpellLevel level={i + 1} tooltip />
              <span className="dg-learn-room-n">{plan.room[i]}</span>
            </span>
          ))}
        </div>
      ) : null}
      {!extras && swaps.saved && swaps.earned > 0 ? (
        <p className="dg-learn-line">
          {swaps.left > 0
            ? `You levelled up: swap ${swaps.left} — let a known spell go, then learn another.`
            : `Swap used (${swaps.used} of ${swaps.earned}).`}
        </p>
      ) : null}
      {extras && unlocked.length ? (
        <ul className="dg-learn-picks">
          {unlocked.map((pick, i) => (
            <li key={i}>{describePick(pick)}</li>
          ))}
        </ul>
      ) : null}
      <div className="dg-learn-switches">
        <button className="dg-n-chip dg-learn-switch" aria-pressed={castable} onClick={() => setCastable(!castable)}>
          Castable now
        </button>
        <button className="dg-n-chip dg-learn-switch" aria-pressed={extras} onClick={() => setExtras(!extras)}>
          Extra spells
        </button>
        {extras ? (
          <button className="dg-n-chip dg-learn-switch" aria-pressed={anyClass} onClick={() => setAnyClass(!anyClass)}>
            Any class
          </button>
        ) : null}
      </div>
    </div>
  );
}
