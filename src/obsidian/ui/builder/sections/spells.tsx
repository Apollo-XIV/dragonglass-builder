/**
 * The builder's Spells section: a card for each casting class, saying what it may hold and how
 * much of it is used, with that class's spells grouped by level under it. Spells are added in
 * the spell picker (`spell-picker.tsx`), which opens in the side panel; a row reads as the
 * sheet's row does, and says on itself what is wrong with it.
 */

import { useState, type ReactNode } from "react";
import type { ResolvedCharacter, ResolvedSpell, ResolvedSpellcastingClass } from "../../../../core/resolver/resolved";
import type { ClassSpellLimits } from "../../../../core/resolver/spell-limits";
import type { CharacterStore } from "../../../character-store";
import { Icon } from "../../components";
import { usePlugin } from "../../context";
import { SpellLevel } from "../../spell-level";
import { Meter } from "../../spell-meters";
import { byLevel, LevelHeading, removeSpell, setPrepared, SpellRow } from "../../spell-rows";
import { useBuilderFeatures } from "../features";
import { entriesFor, levelLabel, sessionSwaps } from "../spell-adapter";
import { describePick, useSpellPicker } from "../spell-picker";

export function SpellsSection({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const casting = character.spellcasting;
  // The first class's card starts open, the rest folded: a multiclass page is a stack of headers.
  const [shut, setShut] = useState<ReadonlySet<string>>(() => new Set(casting?.classes.slice(1).map((c) => c.class)));
  if (!casting || !store.index) return null;
  const single = casting.classes.length === 1;
  const ownerOf = (s: ResolvedSpell): string | undefined => s.class ?? (single ? casting.classes[0]?.class : undefined);
  const classIds = new Set(casting.classes.map((c) => c.class));
  const others = casting.spells.filter((s) => !classIds.has(ownerOf(s) ?? ""));

  return (
    <div className="dg-spells-builder">
      {casting.classes.map((cls) => (
        <ClassCard
          key={cls.class}
          store={store}
          cls={cls}
          limits={casting.limits.find((l) => l.class === cls.class)!}
          spells={casting.spells.filter((s) => ownerOf(s) === cls.class)}
          single={single}
          folds={!single}
          open={!shut.has(cls.class)}
          setOpen={(open) =>
            setShut((was) => {
              const next = new Set(was);
              if (open) next.delete(cls.class);
              else next.add(cls.class);
              return next;
            })
          }
        />
      ))}
      {others.length ? (
        <section className="dg-spc">
          <div className="dg-spc-head">
            <span className="dg-spc-name">Other spells</span>
          </div>
          {byLevel(others).map(([level, spells]) => (
            <div key={level} className="dg-spell-group">
              <LevelHeading level={level} count={spells.length} />
              {spells.map((s) => (
                <SpellRow key={s.id} spell={s} showLevel={false} note={s.innateOnly ? "Innate" : s.alwaysPrepared ? "Always prepared" : undefined} />
              ))}
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}

const sign = (n: number): string => (n >= 0 ? `+${n}` : `−${-n}`);

function ClassCard({
  store,
  cls,
  limits,
  spells,
  single,
  folds,
  open,
  setOpen,
}: {
  store: CharacterStore;
  cls: ResolvedSpellcastingClass;
  limits: ClassSpellLimits;
  spells: ResolvedSpell[];
  single: boolean;
  folds: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
}): ReactNode {
  const features = useBuilderFeatures();
  const { plugin } = usePlugin();
  const openPicker = useSpellPicker(store);
  const plan = limits.plan;
  const inFile = new Set(entriesFor(store.data.spells, cls.class, single).map((e) => e.id));
  const regular = spells.filter((s) => !s.extra);
  const extras = spells.filter((s) => s.extra);
  const book = cls.type === "spellbook";
  const enforce = plugin.settings.enforceRequirements;
  const prepFull = limits.prepared.cap !== undefined && limits.prepared.used >= limits.prepared.cap;

  const head = (
    <>
      <span className="dg-spc-name">
        {cls.name} <span className="dg-spc-level">{cls.level}</span>
      </span>
      <span className="dg-spc-ability">{cls.ability.toUpperCase()}</span>
      <span className="dg-spc-stats">
        <span className="dg-spc-stat">
          <span className="dg-spc-stat-label">Save DC</span> {cls.dc.value}
        </span>
        <span className="dg-spc-stat">
          <span className="dg-spc-stat-label">Attack</span> {sign(cls.attack.value)}
        </span>
      </span>
      {folds ? <Icon name="chevron-down" className="dg-spc-fold" /> : null}
    </>
  );

  const row = (s: ResolvedSpell): ReactNode => {
    const tooHigh = !s.extra && !s.alwaysPrepared && !s.innateOnly && !s.free && s.spellLevel > limits.maxSpellLevel;
    const canPrepare = book && s.spellLevel > 0 && !s.alwaysPrepared && !s.innateOnly;
    return (
      <SpellRow
        key={s.id}
        spell={s}
        showLevel={s.extra}
        note={s.alwaysPrepared ? "Always prepared" : s.innateOnly ? "Innate" : s.learned ? "Granted" : undefined}
        warning={tooHigh ? `${levelLabel(s.spellLevel)}; ${cls.name} ${cls.level} learns up to level ${limits.maxSpellLevel}` : undefined}
      >
        {canPrepare ? (
          <button
            className={s.prepared ? "dg-spell-prep is-on" : "dg-spell-prep"}
            aria-pressed={s.prepared}
            disabled={!s.prepared && enforce && prepFull}
            onClick={() => setPrepared(store, s.id, cls, single, !s.prepared)}
          >
            <Icon name="dg-prepared" />
            <span className="dg-spell-prep-label">{s.prepared ? "Prepared" : "Prepare"}</span>
            <span className="dg-sr-only"> {s.name}</span>
          </button>
        ) : null}
        {features.rowEditing && !s.learned && inFile.has(s.id) ? (
          <button className="dg-spell-remove" onClick={() => removeSpell(store, s.id, cls.class, single)}>
            <Icon name="x" />
            <span className="dg-sr-only">Remove {s.name}</span>
          </button>
        ) : null}
      </SpellRow>
    );
  };

  return (
    <section className={open ? "dg-spc is-open" : "dg-spc"}>
      {folds ? (
        <button className="dg-spc-head dg-spc-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {head}
        </button>
      ) : (
        <div className="dg-spc-head">{head}</div>
      )}
      {open ? (
        <>
          <div className="dg-spc-body">
            <div className="dg-spc-meters">
              {limits.cantrips.cap !== undefined || limits.cantrips.used > 0 ? (
                <Meter label="Cantrips" used={limits.cantrips.used} cap={limits.cantrips.cap} />
              ) : null}
              <Meter
                label={cls.type === "known" ? "Spells known" : book ? "Spellbook" : "Prepared"}
                used={limits.leveled.used}
                cap={limits.leveled.cap}
              />
              {book ? <Meter label="Prepared" used={limits.prepared.used} cap={limits.prepared.cap} /> : null}
              <span className="dg-spc-ceiling">
                {limits.maxSpellLevel > 0 ? (
                  <>
                    up to <SpellLevel level={limits.maxSpellLevel} tooltip />
                  </>
                ) : (
                  "cantrips only"
                )}
              </span>
            </div>
            {plan?.exceeded ? (
              <p className="dg-warn dg-spc-line">
                {plan.exceeded.held} spell{plan.exceeded.held === 1 ? "" : "s"} of level {plan.exceeded.level} or higher;
                at most {plan.exceeded.reach} {plan.exceeded.reach === 1 ? "is" : "are"} possible at {cls.name} {cls.level}
              </p>
            ) : null}
            <LevelUpLine store={store} cls={cls} single={single} />
            <div className="dg-spc-actions">
              <button className="dg-add-button" onClick={() => openPicker(cls)}>
                <Icon name="plus" />
                {cls.type === "prepared" ? "Prepare spells" : "Add spells"}
              </button>
            </div>
            {limits.extraPicks.map((pick, i) => (
              <div key={i} className="dg-spc-pick">
                <span>{describePick(pick)}</span>
                <button className="dg-text-button" onClick={() => openPicker(cls, { extras: true })}>
                  Choose
                </button>
              </div>
            ))}
          </div>
          {regular.length === 0 ? <p className="dg-muted dg-spc-empty">No spells yet.</p> : null}
          {byLevel(regular).map(([level, group]) => (
            <div key={level} className="dg-spell-group">
              <LevelHeading level={level} count={group.length} />
              {group.map(row)}
            </div>
          ))}
          {extras.length ? (
            <div className="dg-spell-group is-extra">
              <div className="dg-spell-group-head">
                <span className="dg-spell-group-name">Extra spells</span>
                <span className="dg-spell-group-count">don't count</span>
              </div>
              {extras.map(row)}
            </div>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/**
 * "Level 5: learn 1 · swap 1": said only when this session took the class up a level, and only
 * for a class that chooses a repertoire. The counts above say everything else.
 */
function LevelUpLine({ store, cls, single }: { store: CharacterStore; cls: ResolvedSpellcastingClass; single: boolean }): ReactNode {
  const base = store.editBase;
  if (!base?.build || cls.type === "prepared") return null;
  const savedLevels = base.build.levels.filter((l) => l.class === cls.class).length;
  if (cls.level <= savedLevels) return null;
  const was = savedLevels > 0 ? cls.steps[savedLevels - 1]?.total ?? 0 : 0;
  const learn = Math.max(0, (cls.steps[cls.level - 1]?.total ?? 0) - was);
  const swaps = sessionSwaps(cls, base, store.data.spells, single);
  const parts = [learn ? `learn ${learn}` : undefined, swaps.earned ? `swap ${Math.max(0, swaps.left)} of ${swaps.earned}` : undefined].filter(Boolean);
  if (!parts.length) return null;
  return (
    <p className="dg-spc-line dg-spc-levelup">
      <Icon name="dg-swap" />
      {cls.name} {cls.level}: {parts.join(" · ")}
    </p>
  );
}

/**
 * On a Levels card: what this class level brought to learn, with the way into the picker. A
 * link, not new state; the figures are the class's own steps.
 */
export function LevelSpellsLine({
  store,
  character,
  classId,
  classLevel,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
  classId: string;
  classLevel: number;
}): ReactNode {
  const openPicker = useSpellPicker(store);
  const cls = character.spellcasting?.classes.find((c) => c.class === classId);
  if (!cls || cls.type === "prepared") return null;
  const now = cls.steps[classLevel - 1];
  if (!now) return null;
  const learn = Math.max(0, now.total - (cls.steps[classLevel - 2]?.total ?? 0));
  const swap = classLevel > 1 && cls.swap?.on === "level-up" ? cls.swap.spells ?? 0 : 0;
  if (!learn && !swap) return null;
  const parts = [learn ? `learn ${learn}` : undefined, swap ? `swap ${swap}` : undefined].filter(Boolean);
  return (
    <div className="dg-level-spells">
      <Icon name="dg-spellbook" />
      <span>Spells: {parts.join(" · ")}</span>
      <button className="dg-text-button" onClick={() => openPicker(cls)}>
        Choose spells
      </button>
    </div>
  );
}
