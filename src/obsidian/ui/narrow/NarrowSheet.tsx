/**
 * The character sheet in the narrow layout (spec 6): one vertical scroll, in rail
 * order, with no tabs.
 *
 * Every number that can be rolled is a box you tap to roll and hold to explain;
 * every row of text is held to read. Sections that don't apply — Spells for a
 * character with no spellcasting — are absent from the page and from the rail.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { describeRecharge, rechargesOnRest } from "../../../core/state/recharge";
import { weaponAttacks } from "../../../core/resolver/attacks";
import { explainParts, explainSet, explainStat } from "../../../core/resolver/explain";
import { readingText, type ResolvedAction, type ResolvedCharacter, type ResolvedInnate, type ResolvedResource, type ResolvedSpell, type ResolvedSpellcastingClass } from "../../../core/resolver/resolved";
import { event } from "../../../core/state/fold";
import { unspentText } from "../../../core/state/use-action";
import { mentionsSpent } from "../../../core/expr/evaluate";
import type { CharacterStore } from "../../character-store";
import { Avatar } from "../avatar";
import { AbilityBlock } from "../abilities";
import { HpPanel } from "../hp-panel";
import { MessageLog, MessageLogButton } from "../message-log";
import { useRestPane } from "../rest-pane";
import { Icon, Markdown, signed } from "../components";
import { LogMenuItem, prettyPath } from "../sheet-panels";
import { useNarrowSettings } from "./context";
import { Rail } from "./rail";
import { NarrowScroller, type SectionSpec } from "./scroller";
import { useToast } from "./toast";
import { useHaptics } from "./platform";
import { UI } from "./constants";
import { ArmourTile, InitiativeTile, ProficiencyTile, SpeedTile } from "../stat-tiles";
import { ChipRow } from "../builder/chips";
import { rangeLead, type Lead } from "../range-lead";
import { CastBox, HoldReadTarget, HoldRollTarget, ReadRow, ResourcePill, RollBox, usePoolControls } from "./targets";
import { actionAt } from "../../../core/resolver/scaling";
import { castSpell, SlotStepper, slotSteps } from "../slot-stepper";
import { UseAction } from "../use-action";
import { AddButtons, CarryMeter, InventoryRows, useInventoryEditor } from "../inventory-editor";
import { useCurrencyDetails } from "../currency-details";
import { Purse } from "../purse";
import { identitySummary, shortIdentitySummary, StatusChips } from "../desktop/header";
import { FitText } from "./fit-text";
import { ALL_SOURCES, spellsView } from "../../../core/resolver/spell-sources";
import { SourceChips, SpellHeader } from "../spell-header";
import { byLevel, LevelHeading, SpellRow } from "../spell-rows";
import { prepares, usePrepareSheet } from "../spell-prepare";
import { Pips } from "../spell-meters";

/** Section ids are stable; the order comes from the settings (spec 4.4). */
const SHEET_ICONS: Record<string, string> = {
  overview: "heart",
  actions: "swords",
  spells: "dg-spells",
  inventory: "backpack",
  features: "scroll",
  proficiencies: "target",
  details: "user",
};

export function NarrowSheet({
  store,
  character,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
}): ReactNode {
  const settings = useNarrowSettings();

  const sections = useMemo(() => {
    const available = new Map<string, Omit<SectionSpec, "icon">>();

    available.set("overview", {
      id: "overview",
      label: "Overview",
      status: <FitText full={identitySummary(character)} short={shortIdentitySummary(character)} />,
      body: <OverviewSection store={store} character={character} />,
    });

    const attacks = weaponAttacks(character);
    if (attacks.length || character.actions.length || character.effects.length)
      available.set("actions", {
        id: "actions",
        label: "Actions",
        status: `${attacks.length} ${attacks.length === 1 ? "attack" : "attacks"}`,
        body: <ActionsSection store={store} character={character} />,
      });

    // A caster with nothing to cast has no spells to read or roll, so the section
    // stays off the page and the rail.
    if (character.spellcasting && character.spellcasting.spells.length > 0)
      available.set("spells", {
        id: "spells",
        label: "Spells",
        status: slotStatus(character),
        // Concentration is the thing you most need to be reminded of (spec 4.2).
        attention: Boolean(character.status.concentration),
        body: <SpellsSection store={store} character={character} />,
      });

    // Always there: it is where a character with nothing yet adds their first item.
    available.set("inventory", {
        id: "inventory",
        label: "Inventory",
        status: `${Math.round(character.carried.weight)} lb`,
        body: <InventorySection store={store} character={character} />,
      });

    const features = featureList(character);
    if (features.length)
      available.set("features", {
        id: "features",
        label: "Features",
        // An unspent once-per-rest feature is worth a pip: it is the thing players
        // forget they still have.
        attention: character.resources.some((r) => !r.unlimited && r.remaining === r.max && r.max > 0 && rechargesOnRest(r.recharge)),
        status: `${features.length}`,
        body: <FeaturesSection store={store} character={character} />,
      });

    available.set("proficiencies", {
      id: "proficiencies",
      label: "Proficiencies",
      body: <ProficienciesSection store={store} character={character} />,
    });

    if (store.data.details)
      available.set("details", { id: "details", label: "Details", body: <DetailsSection store={store} character={character} /> });

    // The settings give the order; anything a newer version adds and the stored
    // order doesn't know about is appended rather than dropped.
    const ordered: SectionSpec[] = [];
    for (const id of settings.sheetSections) {
      const section = available.get(id);
      if (section) ordered.push({ ...section, icon: SHEET_ICONS[id] ?? "circle" });
      available.delete(id);
    }
    for (const [id, section] of available) ordered.push({ ...section, icon: SHEET_ICONS[id] ?? "circle" });
    return ordered;
  }, [store, character, settings.sheetSections]);

  return (
    <>
      <NarrowScroller sections={sections}>
        <Rail
          sections={sections}
          foot={
            <MessageLogButton className="dg-msglog-button">
              <Icon name="dg-message-log" />
              <span className="dg-sr-only">Message log</span>
            </MessageLogButton>
          }
          badge={character.status.inspiration ? <InspirationBadge store={store} /> : undefined}
        />
      </NarrowScroller>
      <MessageLog rail={settings.railSide} />
      <LogMenuItem store={store} />
    </>
  );
}

/** Held inspiration, shown above the rail wherever the page is scrolled to; a tap spends it. */
function InspirationBadge({ store }: { store: CharacterStore }): ReactNode {
  const toast = useToast();
  const haptics = useHaptics();
  const spend = (): void => {
    store.appendEvents(event("inspiration", { value: false }));
    haptics.buzz(UI.rollHaptic);
    toast.show({ label: "Inspiration", detail: "Spent" });
  };
  return (
    <button type="button" className="dg-inspiration-badge" onClick={spend}>
      <Icon name="dg-inspiration" />
      <span className="dg-sr-only">Spend inspiration</span>
    </button>
  );
}

function slotStatus(character: ResolvedCharacter): string {
  const slots = character.spellcasting?.slots ?? [];
  const remaining = slots.reduce((n, s) => n + s.remaining, 0);
  const max = slots.reduce((n, s) => n + s.max, 0);
  return max ? `${remaining}/${max} slots` : "";
}

/**
 * Kinds Features leaves out: the Proficiencies section shows the first three, and an
 * ability point is a mechanism the Ability Score Improvement spends, a builder thing.
 */
const PROFICIENCY_KINDS = new Set(["skill", "tool", "language", "ability-point"]);

export function featureList(character: ResolvedCharacter): ResolvedCharacter["features"][string] {
  // Everything the sheet's Features section shows: the kinds a source marked for
  // the features tab, flattened.
  return Object.entries(character.features)
    .filter(([kind]) => kind !== "item" && kind !== "spell" && !PROFICIENCY_KINDS.has(kind.split(":").pop() ?? kind))
    .flatMap(([, list]) => list);
}

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export function OverviewSection({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  return (
    <>
      <div className="dg-n-chips">
        <StatusChips store={store} character={character} />
      </div>
      <div className="dg-d-cluster dg-n-stat-cluster">
        <SpeedTile character={character} Read={HoldReadTarget} />
        <ArmourTile character={character} Read={HoldReadTarget} />
        <InitiativeTile character={character} Roll={HoldRollTarget} />
        <ProficiencyTile character={character} Read={HoldReadTarget} />
      </div>

      {/* HP is the most-used thing here, so it sits below the reference numbers, nearest the thumb. */}
      <div className="dg-n-hp">
        <HpPanel store={store} character={character} symbolStrip />
      </div>

      <div className="dg-n-ability-block">
        <AbilityBlock character={character} Target={HoldRollTarget} />
      </div>

      {character.resources.length > 0 ? (
        <div className="dg-n-resources">
          {character.resources.map((resource) => (
            <ResourceRow key={resource.key} resource={resource} store={store} />
          ))}
        </div>
      ) : null}

      <OverviewActions store={store} character={character} />
    </>
  );
}

/** The overview's closing row: the things done between scenes rather than in a turn. */
function OverviewActions({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const openRest = useRestPane(store);
  const inspired = character.status.inspiration;
  return (
    <div className="dg-n-overview-actions">
      <button type="button" className="dg-n-overview-action" onClick={openRest}>
        <Icon name="dg-rest" />
        Rest
      </button>
      <button
        type="button"
        className={inspired ? "dg-n-overview-action is-inspired" : "dg-n-overview-action"}
        aria-pressed={inspired}
        onClick={() => store.appendEvents(event("inspiration", { value: !inspired }))}
      >
        <Icon name="dg-inspiration" />
        {inspired ? "Inspired" : "Inspiration"}
      </button>
    </div>
  );
}

function ResourceRow({ resource, store }: { resource: ResolvedResource; store: CharacterStore }): ReactNode {
  return (
    <ReadRow
      title={resource.name}
      subtitle={`${describeRecharge(resource.recharge)} · ${resource.sourceName}`}
      text={readingText(resource)}
    >
      <ResourcePillFor resource={resource} store={store} />
    </ReadRow>
  );
}

function ResourcePillFor({ resource, store }: { resource: ResolvedResource; store: CharacterStore }): ReactNode {
  const read = (): { remaining: number; max: number } => {
    const live = store.resolved?.resources.find((r) => r.key === resource.key);
    return { remaining: live?.remaining ?? resource.remaining, max: live?.max ?? resource.max };
  };
  const { spend, set } = usePoolControls(store, `resources.${resource.key}`, () => read().remaining);
  return (
    <ResourcePill
      name={resource.name}
      remaining={resource.remaining}
      max={resource.max}
      text={readingText(resource)}
      subtitle={resource.sourceName}
      read={read}
      onSpend={spend}
      onSet={set}
    />
  );
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const ACTIVATION_CHIPS = [
  { id: "all", label: "All" },
  { id: "action", label: "Action" },
  { id: "bonus-action", label: "Bonus" },
  { id: "reaction", label: "Reaction" },
];

/** The icon that stands for an activation in a row; anything else is still written out. */
const ACTIVATION_LEADS: Record<string, Lead> = {
  action: { icon: "dg-action", label: "Action" },
  "bonus-action": { icon: "dg-bonus-action", label: "Bonus action" },
  reaction: { icon: "dg-reaction", label: "Reaction" },
};

const leads = (...all: (Lead | undefined)[]): Lead[] => all.filter((l): l is Lead => !!l);

/** Damage that depends on the amount spent can only be rolled once an amount is chosen. */
const variableDamage = (action: ResolvedAction): boolean => mentionsSpent(action.damageResolved);

/** An action's attack roll, damage and healing as tap targets, and its save DC as a plain box. */
function ActionRolls({
  action,
  inSpell,
  cast,
  atWill,
  beforeAttack,
  free,
  hideSave,
}: {
  action: ResolvedAction;
  /** A spell's own action: its save DC is shown, as a button when this save is what casts it. */
  inSpell?: boolean;
  /** The save's box casts the spell: spends the slot, or nothing at will. */
  cast?: () => string | false | void;
  /** The cast spends nothing: the save's button reads AT WILL. */
  atWill?: boolean;
  /** The attack roll is what casts the spell, and spends the slot first. */
  beforeAttack?: () => string | false | void;
  /** A cantrip: its save says FREE under the DC. */
  free?: boolean;
  /** The same save is already on the row, from an earlier part of the spell. */
  hideSave?: boolean;
}): ReactNode {
  const heal = action.healResolved && !mentionsSpent(action.healResolved) ? action.healResolved : undefined;
  return (
    <>
      {hideSave ? null : cast && action.save ? (
        <CastBox
          label={`${action.save.ability.toUpperCase()} ${action.save.dc}`}
          detail={`${action.name}, DC ${action.save.dc} ${action.save.ability.toUpperCase()} save`}
          cast={cast}
          atWill={atWill}
        />
      ) : action.save && inSpell ? (
        <span className="dg-save-box is-free">
          <span className="dg-save-dc" aria-hidden="true">
            {action.save.ability.toUpperCase()} {action.save.dc}
          </span>
          {free ? (
            <span className="dg-save-cast" aria-hidden="true">
              FREE
            </span>
          ) : null}
          <span className="dg-sr-only">{`DC ${action.save.dc} ${action.save.ability.toUpperCase()} save${free ? ", costs no spell slot" : ""}`}</span>
        </span>
      ) : null}
      {action.attack ? (
        <RollBox
          kind="d20"
          lead="dg-die-d20-plain"
          beforeRoll={beforeAttack}
          label={`${action.name} attack`}
          explanation={() =>
            explainParts({
              label: `${action.name} attack`,
              kind: "d20",
              notation: `1d20 ${signed(action.attack!.attackBonus)}`,
              parts: action.attack!.attackParts,
            })
          }
        />
      ) : null}
      {action.damageResolved && !variableDamage(action) ? (
        <RollBox
          kind="damage"
          display={action.damageResolved}
          label={`${action.name} damage`}
          explanation={() =>
            explainParts({
              label: action.name,
              kind: "damage",
              notation: action.damageResolved,
              damageType: action.damageType,
              parts: [{ label: action.damageResolved ?? "", amount: 0 }],
            })
          }
        />
      ) : null}
      {heal ? (
        <RollBox
          kind="damage"
          display={heal}
          label={`${action.name} healing`}
          explanation={() =>
            explainParts({ label: `${action.name} healing`, kind: "damage", notation: heal, parts: [{ label: heal, amount: 0 }] })
          }
        />
      ) : null}
    </>
  );
}

export function ActionsSection({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const [filter, setFilter] = useState("all");
  const attacks = useMemo(() => weaponAttacks(character), [character]);
  const actions = character.actions.filter((a) => filter === "all" || a.activation === filter);

  return (
    <>
      <ChipRow chips={ACTIVATION_CHIPS} active={filter} onPick={setFilter} />

      {attacks.map((attack) => (
        <ReadRow
          key={attack.key}
          title={attack.name}
          lead={leads(rangeLead(attack.range))}
          subtitle={[attack.ranged ? "Ranged" : "Melee", attack.damageType, rangeLead(attack.range) ? undefined : attack.range]
            .filter(Boolean)
            .join(" · ")}
          text={typeof attack.item.element.text === "string" ? attack.item.element.text : undefined}
        >
          <RollBox
            kind="d20"
            lead="dg-die-d20-plain"
            label={`${attack.name} attack`}
            explanation={() =>
              explainParts({
                label: `${attack.name} attack`,
                kind: "d20",
                notation: `1d20 ${signed(attack.attackBonus)}`,
                parts: attack.attackParts,
              })
            }
          />
          <RollBox
            kind="damage"
            display={attack.damage}
            label={`${attack.name} damage`}
            explanation={() =>
              explainParts({
                label: `${attack.name} damage`,
                kind: "damage",
                notation: attack.damage,
                damageType: attack.damageType,
                parts: [{ label: attack.damageDice, amount: 0 }, ...attack.damageParts.map((p) => (p.dice ? { label: `${p.label} (${p.dice})`, amount: 0 } : p))],
                notes: attack.damageNotes,
              })
            }
          />
        </ReadRow>
      ))}

      {actions.map((action) => (
        <ReadRow
          key={action.key}
          title={action.name}
          lead={leads(ACTIVATION_LEADS[action.activation], rangeLead(action.range))}
          subtitle={[
            ACTIVATION_LEADS[action.activation] ? undefined : action.activation.replace("-", " "),
            rangeLead(action.range) ? undefined : action.range,
            action.save ? `DC ${action.save.dc} ${action.save.ability.toUpperCase()}` : undefined,
            action.healResolved ? `heals ${unspentText(action, action.healResolved)}` : undefined,
            action.durationResolved ? unspentText(action, action.durationResolved) : undefined,
            variableDamage(action) ? `${unspentText(action, action.damageResolved)} ${action.damageType ?? ""}`.trim() : undefined,
          ]
            .filter(Boolean)
            .join(" · ")}
          text={readingText(action)}
          className={action.available ? undefined : "is-unavailable"}
        >
          <ActionRolls action={action} />
          {action.resolvedCost?.length || action.applies ? (
            <UseAction action={action} store={store} />
          ) : null}
        </ReadRow>
      ))}

      {character.effects.filter((e) => e.active).length > 0 ? (
        <div className="dg-n-effects">
          {character.effects
            .filter((e) => e.active)
            .map((effect) => (
              <ReadRow key={effect.id} title={effect.name} subtitle={effect.duration ?? "active"} text={effect.text}>
                <button
                  className="dg-n-chip is-action"
                  onClick={() => store.appendEvents(event("effect.end", { effect: effect.id }))}
                >
                  End
                </button>
              </ReadRow>
            ))}
        </div>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------------------
// Spells
// ---------------------------------------------------------------------------

export function SpellsSection({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const casting = character.spellcasting;
  const [filter, setFilter] = useState("all");
  // View state, keyed by source id: a merged set can split or re-merge under it.
  const [source, setSource] = useState(ALL_SOURCES);
  const [bookOpen, setBookOpen] = useState(false);
  const toast = useToast();
  const openPrepare = usePrepareSheet(store);
  const view = casting ? spellsView(casting, source) : undefined;
  // A source that is gone, or one source left, goes back to All rather than waiting to return.
  const selected = view?.selected;
  useEffect(() => {
    if (selected !== undefined && selected !== source) setSource(selected);
  }, [selected, source]);
  if (!casting || !view) return null;

  const single = casting.classes.length === 1;
  const classOf = (spell: ResolvedSpell) =>
    casting.classes.find((c) => c.class === (spell.class ?? (single ? casting.classes[0]!.class : undefined)));
  // A spell of a class that prepares, not prepared today, is in the book but not to hand: it is
  // drawn apart, and offers no CAST, since casting it would spend a slot it cannot.
  const inBook = (spell: ResolvedSpell): boolean => {
    const cls = classOf(spell);
    return !!cls && prepares(cls) && spell.spellLevel > 0 && !spell.prepared && !spell.alwaysPrepared && !spell.innateOnly && !spell.innate.length;
  };
  const shownIds = new Set(view.sources.filter((s) => view.selected === ALL_SOURCES || s.id === view.selected).map((s) => s.id));
  const preparers = casting.classes.filter((c) => prepares(c) && shownIds.has(c.class));

  const levels = [...new Set(view.spells.map((s) => s.spellLevel))].sort((a, b) => a - b);
  const chips = [
    { id: "all", label: "All" },
    ...levels.map((level) => ({ id: `level-${level}`, label: level === 0 ? "Cantrip" : `Lv ${level}` })),
    { id: "ritual", label: "Ritual" },
    { id: "concentration", label: "Conc." },
  ];

  // A level chip the source has no spells at would filter to nothing.
  const activeFilter = chips.some((c) => c.id === filter) ? filter : "all";
  const spells = view.spells.filter((spell) => matchesSpellFilter(spell, activeFilter));
  const ready = spells.filter((s) => !inBook(s));
  const book = spells.filter(inBook);
  // Each level heads its spells with its own slots, so a level with slots and nothing prepared at
  // it still shows them: an upcast spends them.
  const slotLevels = view.noSlots
    ? []
    : [...view.slots.filter((s) => s.max > 0).map((s) => s.level), ...(view.pact ? [view.pact.level] : [])];
  const levelShown = (level: number): boolean =>
    activeFilter === "all" || activeFilter === `level-${level}`;
  const groups = [...new Set([...ready.map((s) => s.spellLevel), ...slotLevels.filter(levelShown)])].sort((a, b) => a - b);

  const row = (spell: ResolvedSpell, unprepared = false): ReactNode => {
    const castable = !unprepared && spell.spellLevel > 0 && !spell.innateOnly;
    // The stepper draws itself only with a choice to make; without one, the reading says how the spell scales.
    const stepper = castable && slotSteps(spell, character.spellcasting).length > 1;
    return (
      <SpellRow
        key={spell.id}
        spell={spell}
        showLevel={false}
        note={[spell.alwaysPrepared ? "Always prepared" : undefined, spell.innate.length ? innateLabel(spell) : undefined].filter(Boolean).join(" · ") || undefined}
        className={unprepared ? "is-unprepared" : undefined}
        characterLevel={character.level}
        actions={castable ? <SlotStepper store={store} spellId={spell.id} /> : undefined}
        slotStepper={stepper}
      >
        {unprepared ? (
          spell.ritual ? <CastBox detail={spell.name} cast={() => "Cast as a ritual, no slot spent"} ritual /> : null
        ) : (
          <>
            <SpellCasts spell={spell} store={store} toast={toast} />
            {spell.innate
              .filter((cast) => cast.resolvedCost?.length)
              .map((cast) => (
                <UseAction
                  key={cast.source}
                  action={{ name: spell.name, resolvedCost: cast.resolvedCost, available: cast.available ?? true }}
                  store={store}
                  label={`Cast for ${costLabel(cast)}`}
                />
              ))}
          </>
        )}
      </SpellRow>
    );
  };

  return (
    <>
      <SourceChips sources={view.sources} active={view.selected} onPick={setSource} />
      <SpellHeader sets={view.sets} proficiency={character.proficiencyBonus.value} />

      {preparers.length ? (
        <div className="dg-sp-prepare-row">
          {preparers.map((cls) => {
            const limits = casting.limits.find((l) => l.class === cls.class);
            const used = limits?.prepared.used ?? 0;
            const cap = limits?.prepared.cap;
            return (
              <button
                key={cls.class}
                className={cap !== undefined && used > cap ? "dg-sp-prepare is-over" : "dg-sp-prepare"}
                onClick={() => openPrepare(cls)}
              >
                <Icon name="dg-prepared" />
                <span className="dg-sp-prepare-label">Prepared{preparers.length > 1 || casting.classes.length > 1 ? ` · ${cls.name}` : ""}</span>
                {cap !== undefined ? <Pips used={used} cap={cap} /> : null}
                <span className="dg-sp-prepare-count">{cap !== undefined ? `${used} of ${cap}` : used}</span>
                <Icon name="chevron-right" className="dg-sp-prepare-go" />
              </button>
            );
          })}
        </div>
      ) : null}

      <RestBanner store={store} preparers={preparers} open={openPrepare} />

      {character.status.concentration ? (
        <div className="dg-n-banner">
          <span>
            Concentrating on {character.status.concentration.name ?? character.status.concentration.on}
          </span>
          <button
            className="dg-n-chip is-action"
            onClick={() => store.appendEvents(event("concentration.end", {}))}
          >
            End
          </button>
        </div>
      ) : null}

      <ChipRow chips={chips} active={activeFilter} onPick={setFilter} />

      {groups.map((level) => {
        const here = ready.filter((s) => s.spellLevel === level);
        const slot = view.noSlots ? undefined : view.slots.find((s) => s.level === level && s.max > 0);
        const pact = view.pact && view.pact.level === level ? view.pact : undefined;
        return (
          <div key={level} className="dg-spell-group">
            <LevelHeading level={level} count={here.length || undefined}>
              <span className="dg-spell-group-slots">
                {slot ? <SlotPill store={store} level={level} remaining={slot.remaining} max={slot.max} /> : null}
                {pact ? <SlotPill store={store} level={pact.level} remaining={pact.remaining} max={pact.max} pact /> : null}
              </span>
            </LevelHeading>
            {here.map((spell) => row(spell))}
          </div>
        );
      })}
      {spells.length === 0 ? <p className="dg-muted">No spells match this filter.</p> : null}

      {book.length ? (
        <div className={bookOpen ? "dg-spell-group dg-spell-book is-open" : "dg-spell-group dg-spell-book"}>
          <button className="dg-spell-book-toggle" aria-expanded={bookOpen} onClick={() => setBookOpen(!bookOpen)}>
            <Icon name="dg-spellbook" />
            <span className="dg-spell-group-name">Not prepared</span>
            <span className="dg-spell-group-count">{book.length}</span>
            <Icon name="chevron-down" className="dg-spell-book-fold" />
          </button>
          {bookOpen ? byLevel(book).flatMap(([, list]) => list.map((spell) => row(spell, true))) : null}
        </div>
      ) : null}
    </>
  );
}

/**
 * After a long rest, a prompt to choose today's spells, for a caster who prepares. It goes when
 * it is used or dismissed, or at the next rest; nothing stops preparing at any other time.
 */
function RestBanner({
  store,
  preparers,
  open,
}: {
  store: CharacterStore;
  preparers: ResolvedSpellcastingClass[];
  open: (cls: ResolvedSpellcastingClass) => void;
}): ReactNode {
  const events = store.data.state?.events ?? [];
  const last = [...events].reverse().find((e) => e.type === "rest.long" || e.type === "rest.short");
  const key = last?.type === "rest.long" ? `dg-prepared-after:${store.folder}:${last.t}` : undefined;
  const [gone, setGone] = useState(() => (key ? readFlag(key) : true));
  const [seenKey, setSeenKey] = useState(key);
  if (key !== seenKey) {
    setSeenKey(key);
    setGone(key ? readFlag(key) : true);
  }
  if (!key || gone || !preparers.length) return null;
  const dismiss = (): void => {
    writeFlag(key);
    setGone(true);
  };
  return (
    <div className="dg-n-banner dg-sp-rest-banner">
      <span>
        <Icon name="dg-rest-long" /> After a long rest you can change your prepared spells.
      </span>
      <span className="dg-sp-rest-actions">
        {preparers.map((cls) => (
          <button
            key={cls.class}
            className="dg-n-chip is-action"
            onClick={() => {
              dismiss();
              open(cls);
            }}
          >
            Prepare{preparers.length > 1 ? ` ${cls.name}` : ""}
          </button>
        ))}
        <button className="dg-n-chip dg-sp-rest-dismiss" onClick={dismiss}>
          Not now
        </button>
      </span>
    </div>
  );
}

/** Per device: which rest's prompt was dealt with. Without storage the prompt simply comes back. */
function readFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function writeFlag(key: string): void {
  try {
    window.localStorage.setItem(key, "1");
  } catch {
    // The banner is a convenience; nothing depends on it being remembered.
  }
}

/**
 * A spell's rolls, and how casting it is paid for. Casting is one thing however many parts
 * the spell has (Ice Storm's bludgeoning and cold are one DEX save), so exactly one control
 * casts: the first save's box, else the first attack roll, else a CAST button of its own. A
 * spell cast at will spends nothing and says AT WILL, on the save's box or alone. A spell
 * granted only with uses of its own, or only for another pool's cost, spends no slot.
 */
function SpellCasts({
  spell,
  store,
  toast,
}: {
  spell: ResolvedSpell;
  store: CharacterStore;
  toast: ReturnType<typeof useToast>;
}): ReactNode {
  const atWill = spell.innate.some((cast) => !cast.resource && !cast.resolvedCost?.length);
  const slotted = !atWill && spell.spellLevel > 0 && !spell.innateOnly;
  // Nothing to spend yet: the at-will cast is where an effect it applies will hang.
  const cast = atWill ? () => "Cast at will" : slotted ? () => castSpell(store, spell, toast) : undefined;
  // Cast only innately, at the level the grant fixes ("as a 2nd-level spell").
  const innateAt = spell.innateOnly ? spell.innate.find((i) => i.castAt !== undefined)?.castAt : undefined;
  const actions = (spell.actions ?? []).map((action) => actionAt(action, innateAt));
  const castAt = actions.findIndex((action) => action.save);
  const rollAt = castAt < 0 && !atWill ? actions.findIndex((action) => action.attack) : -1;
  const saveKey = (action: ResolvedAction): string | undefined => action.save && `${action.save.ability} ${action.save.dc}`;
  return (
    <span className="dg-sp-casts">
      {actions.map((action, i) => (
        <ActionRolls
          key={action.key}
          action={action}
          inSpell
          cast={i === castAt ? cast : undefined}
          atWill={atWill}
          beforeAttack={i === rollAt ? cast : undefined}
          free={spell.spellLevel === 0}
          hideSave={actions.slice(0, i).some((earlier) => saveKey(earlier) === saveKey(action))}
        />
      ))}
      {cast && castAt < 0 && rollAt < 0 ? <CastBox detail={spell.name} cast={cast} atWill={atWill} /> : null}
    </span>
  );
}

/** "2 ki points", or "2–5 ki points" for a chosen amount. */
function costLabel(cast: ResolvedInnate): string {
  return (cast.resolvedCost ?? [])
    .map((c) => `${typeof c.amount === "number" ? c.amount : `${c.amount.min}–${c.amount.max}`} ${c.label}`)
    .join(", ");
}

/** How the spell is cast innately: at will, from its own pool, or from another's. */
function innateLabel(spell: ResolvedSpell): string {
  const costs = spell.innate.filter((i) => i.resolvedCost?.length).map(costLabel);
  if (costs.length) return `innate, ${costs.join(" or ")}`;
  return spell.innate.some((i) => !i.resource) ? "innate, at will" : "innate";
}

function matchesSpellFilter(spell: ResolvedSpell, filter: string): boolean {
  if (filter === "all") return true;
  if (filter === "ritual") return Boolean(spell.ritual);
  if (filter === "concentration") return Boolean(spell.concentration);
  const level = filter.match(/^level-(\d+)$/);
  return level ? spell.spellLevel === Number(level[1]) : true;
}

function SlotPill({
  store,
  level,
  remaining,
  max,
  pact,
}: {
  store: CharacterStore;
  level: number;
  remaining: number;
  max: number;
  pact?: boolean;
}): ReactNode {
  const target = pact ? "pact" : `slots.${level}`;
  const read = (): { remaining: number; max: number } => {
    const casting = store.resolved?.spellcasting;
    const pool = pact ? casting?.pact : casting?.slots.find((s) => s.level === level);
    return { remaining: pool?.remaining ?? remaining, max: pool?.max ?? max };
  };
  const { spend, set } = usePoolControls(store, target, () => read().remaining);

  return (
    <div className="dg-n-slot">
      {/* Under its level's heading a slot needs no number; a pact slot says it is one. */}
      {pact ? <span className="dg-n-slot-label">Pact</span> : null}
      <ResourcePill
        name={pact ? `Pact magic (level ${level})` : `Level ${level} slots`}
        remaining={remaining}
        max={max}
        read={read}
        onSpend={spend}
        onSet={set}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Inventory, features, skills, details
// ---------------------------------------------------------------------------

export function InventorySection({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const editor = useInventoryEditor(store);
  const openCurrency = useCurrencyDetails(store);
  return (
    <>
      <Purse store={store} character={character} onDetails={openCurrency} />
      <CarryMeter carried={character.carried} />
      <InventoryRows store={store} character={character} />
      <AddButtons editor={editor} />
    </>
  );
}

/** Kinds that carry a class but are not the class's own features. */
const NOT_CLASS_KINDS = new Set(["skill", "language", "tool", "feat"]);

export function FeaturesSection({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const byKey = new Map(character.resources.map((r) => [r.source, r] as const));
  const [filter, setFilter] = useState("all");
  const all = featureList(character);
  const label = (kind: string): string => store.index?.kindLabel(kind, true) ?? kind;
  const groupOf = (f: (typeof all)[number]): { id: string; label: string } => {
    const kind = f.kind.split(":").pop() ?? f.kind;
    // Species, Subspecies and Species Trait read as one thing to a player; so do
    // Background and Background Feature.
    if (kind.includes("species")) return { id: "species", label: "Species" };
    if (kind.includes("background")) return { id: "background", label: "Background" };
    // Anything that came down a class's progression is that class's, whatever
    // its kind: the class itself, its subclass, its features, and what they
    // granted (metamagic). Proficiencies and feats keep their own chip.
    if (f.class && !NOT_CLASS_KINDS.has(kind)) {
      const name = character.classes.find((c) => c.id === f.class)?.name ?? f.class;
      return { id: `class:${f.class}`, label: name };
    }
    return { id: f.kind, label: label(f.kind) };
  };
  const groups = new Map<string, string>();
  for (const f of all) {
    const g = groupOf(f);
    if (!groups.has(g.id)) groups.set(g.id, g.label);
  }
  const kinds = [...groups.keys()];
  const chips = [{ id: "all", label: "All" }, ...kinds.map((id) => ({ id, label: groups.get(id) ?? id }))];
  // A filter whose kind has since gone (a level removed) falls back to everything.
  const active = kinds.includes(filter) ? filter : "all";
  const features = all.filter((f) => active === "all" || groupOf(f).id === active);
  return (
    <>
      {kinds.length > 1 ? <ChipRow chips={chips} active={active} onPick={setFilter} /> : null}
      {features.map((feature, i) => {
        const resource = byKey.get(feature.id);
        return (
          <ReadRow
            // An element picked twice is two occurrences with the same id and origin.
            key={`${feature.id}-${feature.origin.join("/")}-${i}`}
            title={feature.name}
            subtitle={[feature.class ? labelForClass(character, feature) : undefined, store.index?.kindLabel(feature.kind) ?? feature.kind]
              .filter(Boolean)
              .join(" · ")}
            text={feature.text}
          >
            {resource ? <ResourcePillFor resource={resource} store={store} /> : null}
          </ReadRow>
        );
      })}
    </>
  );
}

function labelForClass(character: ResolvedCharacter, feature: { class?: string; level?: number }): string {
  const cls = character.classes.find((c) => c.id === feature.class);
  return `${cls?.name ?? feature.class ?? ""}${feature.level ? ` ${feature.level}` : ""}`.trim();
}

/** The order a character sheet prints them in, then anything a source adds. */
const PROFICIENCY_GROUPS = [
  { path: "proficiencies.armor", label: "Armour" },
  { path: "proficiencies.weapon", label: "Weapons" },
  { path: "proficiencies.tool", label: "Tools" },
  { path: "languages", label: "Languages" },
];

/** Skills, then senses, then the sets: the same three lists the desktop keeps on screen. */
export function ProficienciesSection({
  store,
  character,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
}): ReactNode {
  const nameOf = (id: string): string => store.index?.get(id)?.name ?? prettyPath(id);
  const passives = character.skills.filter((s) =>
    ["perception", "investigation", "insight"].some((k) => s.key.endsWith(k)),
  );
  const senses = Object.entries(character.senses).filter(([, stat]) => stat.value > 0);
  const extra = Object.keys(character.sets)
    .filter(
      (path) =>
        path.startsWith("proficiencies.") &&
        !PROFICIENCY_GROUPS.some((g) => g.path === path) &&
        (character.sets[path]?.values.length ?? 0) > 0,
    )
    .map((path) => ({ path, label: prettyPath(path) }));
  const groups = [...PROFICIENCY_GROUPS, ...extra].filter((group) => character.sets[group.path]);

  return (
    <>
      <h4 className="dg-n-subhead">Skills</h4>
      {character.skills.map((skill) => (
        <div className="dg-n-skill" key={skill.key}>
          <span className={skill.stat.proficiency ? `dg-n-prof is-${skill.stat.proficiency}` : "dg-n-prof"} />
          <span className="dg-n-skill-name">{skill.name}</span>
          <span className="dg-n-skill-ability">{skill.ability.toUpperCase()}</span>
          <RollBox
            kind="d20"
            label={`${skill.name} check`}
            explanation={() => explainStat(skill.stat, { label: skill.name, kind: "d20" })}
          />
        </div>
      ))}

      <h4 className="dg-n-subhead">Senses</h4>
      {passives.map((skill) => (
        <ReadRow
          key={skill.key}
          title={`Passive ${skill.name}`}
          formula={explainParts({
            label: `Passive ${skill.name}`,
            parts: [
              { label: "Passive base", amount: 10 },
              { label: skill.name, amount: skill.stat.value },
            ],
          }).formula}
        >
          <span className="dg-n-sense-value">{skill.passive}</span>
        </ReadRow>
      ))}
      {senses.map(([name, stat]) => (
        <ReadRow
          key={name}
          title={prettyPath(name)}
          formula={explainStat(stat, { label: prettyPath(name) }).formula}
        >
          <span className="dg-n-sense-value">{stat.value} ft</span>
        </ReadRow>
      ))}
      {!senses.length ? <p className="dg-muted">No special senses.</p> : null}

      <h4 className="dg-n-subhead">Proficiencies</h4>
      {groups.map((group) => {
        const stat = character.sets[group.path];
        return (
          <ReadRow
            key={group.path}
            title={group.label}
            subtitle={stat.values.length ? stat.values.map(nameOf).join(", ") : "none"}
            formula={explainSet(stat, group.label).formula}
          />
        );
      })}
      {!groups.length ? <p className="dg-muted">Nothing yet.</p> : null}
    </>
  );
}

export function DetailsSection({ store, character }: { store: CharacterStore; character: ResolvedCharacter }): ReactNode {
  const details = store.data.details;
  if (!details) return null;
  // `kind` and `schemaVersion` say what the file is, not what the character is
  // like, and `avatar` is a path the header already uses.
  const skip = new Set(["kind", "schemaVersion", "avatar"]);
  const traits = Object.entries(details.frontmatter ?? {}).filter(
    ([key, value]) => typeof value === "string" && value && !skip.has(key),
  );
  return (
    <>
      {/* The mobile spec allows no persistent header, so the portrait lives here. */}
      <Avatar className="dg-n-avatar" name={character.name} path={details.frontmatter.avatar} />
      {traits.map(([key, value]) => (
        <ReadRow key={key} title={String(value)} subtitle={key} />
      ))}
      {details.preamble.trim() ? <Markdown source={details.preamble} /> : null}
      {details.sections.map((section) => (
        <div className="dg-n-detail-section" key={section.heading}>
          <h4>{section.heading}</h4>
          <Markdown source={section.body} />
        </div>
      ))}
    </>
  );
}

/**
 * A horizontally scrolling row of filter chips (spec 6, decided). Shared with the
 * desktop layout's tabs panel, which keeps the same chips at a different density.
 */
