/**
 * Preparing spells from the sheet (spec 6.2): the facet picker in toggle mode over what the class
 * prepares from, under a header that counts what is prepared. For a book that is the book; for
 * a class that prepares from its whole list, the whole list up to the level it can cast. It is
 * play, not an edit, so every tap writes the spells file at once.
 *
 * Read from the store on each render, as every sheet is: the host renders before the opener.
 */

import { useMemo, type ReactNode } from "react";
import { classSpellList } from "../../core/resolver/spell-list";
import type { ResolvedSpellcastingClass } from "../../core/resolver/resolved";
import type { Element } from "../../core/types";
import type { CharacterStore } from "../character-store";
import { DetailBody } from "./builder/detail";
import { FacetPicker } from "./builder/facet-picker";
import { inheritedFilterOf } from "./builder/model";
import { spellFacets, spellIcon, spellReading, spellRows, type SpellRow } from "./builder/spell-adapter";
import { usePlugin, useStoreVersion } from "./context";
import { useSheet } from "./narrow/sheet";
import { SpellLevel } from "./spell-level";
import { Meter } from "./spell-meters";
import { setPrepared, SpellGlance } from "./spell-rows";

/** Whether a class has a prepare step: a known caster casts everything it knows. */
export const prepares = (cls: Pick<ResolvedSpellcastingClass, "type">): boolean => cls.type !== "known";

export function usePrepareSheet(store: CharacterStore): (cls: ResolvedSpellcastingClass) => void {
  const sheet = useSheet();
  return (cls) =>
    sheet.open({
      title: "Prepare spells",
      subtitle: cls.name,
      tall: true,
      body: () => <PrepareSheet store={store} classId={cls.class} close={sheet.close} />,
    });
}

export function PrepareSheet({ store, classId, close }: { store: CharacterStore; classId: string; close: () => void }): ReactNode {
  useStoreVersion(store);
  const { plugin } = usePlugin();
  const sheet = useSheet();
  const index = store.index;
  const casting = store.resolved?.spellcasting;
  const cls = casting?.classes.find((c) => c.class === classId);
  const limits = casting?.limits.find((l) => l.class === classId);
  const single = (casting?.classes.length ?? 0) === 1;
  const mine = (casting?.spells ?? []).filter((s) => (s.class ?? (single ? classId : undefined)) === classId);
  const fromBook = cls?.type === "spellbook";
  // The book changes only in the builder, so its ids are the list's identity here.
  const bookKey = fromBook ? mine.map((s) => s.id).join(",") : "";
  const rows = useMemo((): SpellRow[] => {
    if (!index || !cls) return [];
    const source: Element[] = fromBook
      ? mine.filter((s) => s.spellLevel > 0 && !s.innateOnly).map((s) => s.element)
      : classSpellList(index, cls).filter((el) => typeof el.spellLevel === "number" && el.spellLevel > 0 && el.spellLevel <= cls.maxSpellLevel);
    // Always-prepared spells lead the list, whatever it is drawn from.
    const always = mine.filter((s) => s.alwaysPrepared && s.spellLevel > 0).map((s) => s.element);
    const seen = new Set<string>();
    const all = [...always, ...source].filter((el) => !seen.has(el.id) && seen.add(el.id));
    const lead = new Set(always.map((el) => el.id));
    return spellRows(index, all).sort((a, b) => Number(lead.has(b.id)) - Number(lead.has(a.id)));
  }, [index, cls?.list, cls?.maxSpellLevel, fromBook, bookKey]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!index || !cls || !limits) return <p className="dg-muted">This class no longer prepares spells.</p>;

  const byId = new Map(mine.map((s) => [s.id, s]));
  const enforce = plugin.settings.enforceRequirements;
  const { used, cap } = limits.prepared;
  const full = cap !== undefined && used >= cap;

  return (
    <FacetPicker
      rows={rows}
      idOf={(r) => r.id}
      nameOf={(r) => r.name}
      searchOf={(r) => r.tags}
      facets={spellFacets({ byClass: false })}
      initialFilter={fromBook ? {} : inheritedFilterOf(index, cls.class)}
      sourceOf={(r) => r.source?.label ?? r.tag}
      iconOf={(r) => spellIcon(r.element)}
      renderMeta={(r) => <SpellGlance spell={r.element} />}
      header={
        <div className={cap !== undefined && used > cap ? "dg-learn-head is-over" : "dg-learn-head"}>
          <div className="dg-learn-title">
            <span>
              Preparing for <strong>{cls.name} {cls.level}</strong>
            </span>
            <span className="dg-learn-ceiling">
              up to <SpellLevel level={cls.maxSpellLevel} tooltip />
            </span>
          </div>
          <div className="dg-learn-meters">
            <Meter label="Prepared" used={used} cap={cap} />
          </div>
          {fromBook ? null : <p className="dg-learn-line">Choose from the whole {cls.name} list. The list can change after a long rest.</p>}
        </div>
      }
      toggle={{
        isOn: (r) => !!(byId.get(r.id)?.prepared || byId.get(r.id)?.alwaysPrepared),
        onToggle: (r) => setPrepared(store, r.id, cls, single, !byId.get(r.id)?.prepared),
        note: (r) => {
          const held = byId.get(r.id);
          if (held?.alwaysPrepared) return { text: "Always prepared · doesn't count", disabled: true, tone: "muted" };
          if (held?.prepared || !full) return undefined;
          return { text: `Prepared list full (${used} of ${cap})`, disabled: enforce, tone: "warn" };
        },
        labels: { off: "Prepare", on: "Prepared" },
        icons: { off: "dg-unprepared", on: "dg-prepared" },
      }}
      added={{}}
      onAdd={() => {}}
      onStep={() => {}}
      onRead={(r) => sheet.open({ title: r.name, subtitle: r.tag, body: () => <DetailBody spec={spellReading(index, r.element, r.tag)} /> })}
      close={close}
    />
  );
}
