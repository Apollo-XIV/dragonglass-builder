/**
 * The sheet's tab bodies. Each one reads the resolved character and records changes
 * as events in `state.5e`; none of them work out a rule for themselves.
 */

import { useMemo, useState, type ReactNode } from "react";
import type {
  ResolvedAction,
  ResolvedCharacter,
  ResolvedEffect,
  ResolvedElement,
  ResolvedSpell,
} from "../../core/resolver/resolved";
import { describeDice, describeEvent, event } from "../../core/state/fold";
import { RestLines } from "./rest-pane";
import { useSheet } from "./narrow/sheet";
import { useMenuItem } from "./narrow/platform";
import { describeRecharge } from "../../core/state/recharge";
import type { InventoryEntry, ItemElement, SpellEntry, StateFile } from "../../core/types";
import { GlanceLine } from "./item-glance";
import { itemIcon } from "./builder/item-adapter";
import { inventoryTree, type InventoryNode } from "../../core/index";
import type { CharacterStore } from "../character-store";
import { DETAIL_SECTIONS } from "../character-files";
import {
  Counter,
  Empty,
  Icon,
  Markdown,
  Pill,
  Pips,
  Section,
  StatValue,
  UnmechanisedNote,
  signed,
} from "./components";
import { UseAction } from "./use-action";
import { AddButtons, CarryMeter, canEquip, ItemDetail, useInventoryEditor } from "./inventory-editor";

const ACTIVATION_ORDER = ["action", "bonus-action", "reaction", "free", "special", "minute", "hour", "passive"];

function activationLabel(activation: string): string {
  switch (activation) {
    case "action":
      return "Action";
    case "bonus-action":
      return "Bonus action";
    case "reaction":
      return "Reaction";
    case "free":
      return "No action";
    case "special":
      return "Special";
    default:
      return activation.charAt(0).toUpperCase() + activation.slice(1);
  }
}

// ---------------------------------------------------------------------------
// Actions and effects
// ---------------------------------------------------------------------------

export function ActionsPanel({
  character,
  store,
  readOnly,
}: {
  character: ResolvedCharacter;
  store: CharacterStore;
  readOnly?: boolean;
}): ReactNode {
  const grouped = useMemo(() => {
    const byActivation = new Map<string, ResolvedAction[]>();
    for (const action of character.actions) {
      const list = byActivation.get(action.activation) ?? [];
      list.push(action);
      byActivation.set(action.activation, list);
    }
    return [...byActivation.entries()].sort(
      (a, b) => orderOf(a[0]) - orderOf(b[0]) || a[0].localeCompare(b[0]),
    );
  }, [character.actions]);

  return (
    <>
      {grouped.length === 0 ? <Empty>No activated features yet.</Empty> : null}
      {grouped.map(([activation, actions]) => (
        <Section key={activation} title={activationLabel(activation)}>
          <ul className="dg-action-list">
            {actions.map((action) => (
              <li key={action.key} className={action.available ? "" : "is-unavailable"}>
                <div className="dg-action-head">
                  <strong>{action.name}</strong>
                  {action.attack ? (
                    <span title={action.attack.attackParts.map((p) => `${p.label} ${signed(p.amount)}`).join("\n")}>
                      <Pill>{signed(action.attack.attackBonus)} to hit</Pill>
                    </span>
                  ) : null}
                  {action.damageResolved ? <Pill>{action.damageResolved} {action.damageType ?? ""}</Pill> : null}
                  {action.save ? <Pill>DC {action.save.dc} {action.save.ability.toUpperCase()}</Pill> : null}
                  {action.range ? <span className="dg-muted">{action.range}</span> : null}
                </div>
                {action.resolvedCost?.length ? (
                  <div className="dg-muted">
                    Costs{" "}
                    {action.resolvedCost
                      .map((c) => `${typeof c.amount === "number" ? c.amount : `${c.amount.min}–${c.amount.max}`} ${c.label}`)
                      .join(", ")}
                  </div>
                ) : null}
                {action.text ? <Markdown source={action.text} /> : null}
                {action.notes ? <p className="dg-muted">{action.notes}</p> : null}
                {!readOnly && (action.resolvedCost?.length || action.applies) ? (
                  <UseAction action={action} store={store} className="dg-button" label={action.applies ? "Use and apply" : "Use"} />
                ) : null}
                {!action.available && action.unavailableReason ? (
                  <Pill tone="warn">{action.unavailableReason}</Pill>
                ) : null}
              </li>
            ))}
          </ul>
        </Section>
      ))}

      <EffectsPanel character={character} store={store} readOnly={readOnly} />
    </>
  );
}

function orderOf(activation: string): number {
  const i = ACTIVATION_ORDER.indexOf(activation);
  return i < 0 ? ACTIVATION_ORDER.length : i;
}

export function EffectsPanel({
  character,
  store,
  readOnly,
}: {
  character: ResolvedCharacter;
  store: CharacterStore;
  readOnly?: boolean;
}): ReactNode {
  if (!character.effects.length) return null;
  const toggle = (effect: ResolvedEffect): void => {
    store.appendEvents(
      effect.active
        ? event("effect.end", { effect: effect.id })
        : event("effect.start", { effect: effect.id, source: effect.source }),
    );
  };
  return (
    <Section title="Effects">
      <ul className="dg-effect-list">
        {character.effects.map((effect) => (
          <li key={effect.id} className={effect.active ? "is-active" : ""}>
            <label className="dg-effect-head">
              <input
                type="checkbox"
                checked={effect.active}
                disabled={readOnly}
                onChange={() => toggle(effect)}
              />
              <strong>{effect.name}</strong>
              {effect.duration ? <Pill>{effect.duration}</Pill> : null}
              {effect.concentration ? <Pill tone="info">concentration</Pill> : null}
            </label>
            <div className="dg-muted">from {effect.sourceName}</div>
            {effect.modifiers.length ? (
              <ul className="dg-modifier-list">
                {effect.modifiers.map((mod, i) => (
                  <li key={i}>
                    {mod.target} {mod.op}
                    {mod.value !== undefined ? ` ${Array.isArray(mod.value) ? mod.value.join(", ") : mod.value}` : ""}
                    {mod.when ? <span className="dg-muted"> ({mod.when.text})</span> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {effect.notes ? <p className="dg-muted">{effect.notes}</p> : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Resources
// ---------------------------------------------------------------------------

export function ResourcesPanel({
  character,
  store,
  readOnly,
}: {
  character: ResolvedCharacter;
  store: CharacterStore;
  readOnly?: boolean;
}): ReactNode {
  if (!character.resources.length) return null;
  return (
    <Section title="Resources">
      <div className="dg-resource-grid">
        {character.resources.map((resource) => (
          <div className="dg-resource" key={resource.key}>
            <Counter
              label={
                <>
                  {resource.name}
                  <span className="dg-muted"> · {describeRecharge(resource.recharge)}</span>
                </>
              }
              value={resource.remaining}
              max={resource.max}
              unit={resource.unit ?? "use"}
              disabled={readOnly}
              onChange={(delta) =>
                store.appendEvents(
                  delta < 0
                    ? event("spend", { target: `resources.${resource.key}`, amount: 1 })
                    : event("regain", { target: `resources.${resource.key}`, amount: 1 }),
                )
              }
            />
            {resource.max > 0 && resource.max <= 10 ? (
              <Pips
                total={resource.max}
                filled={resource.spent}
                label={resource.name}
                onToggle={
                  readOnly
                    ? undefined
                    : (i) =>
                        store.appendEvents(
                          i < resource.spent
                            ? event("regain", { target: `resources.${resource.key}`, amount: resource.spent - i })
                            : event("spend", { target: `resources.${resource.key}`, amount: i + 1 - resource.spent }),
                        )
                }
              />
            ) : null}
            {resource.notes ? <p className="dg-muted">{resource.notes}</p> : null}
          </div>
        ))}
      </div>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Spells
// ---------------------------------------------------------------------------

export function SpellsPanel({
  character,
  store,
  readOnly,
}: {
  character: ResolvedCharacter;
  store: CharacterStore;
  readOnly?: boolean;
}): ReactNode {
  const casting = character.spellcasting;
  if (!casting) return <Empty>This character has no spellcasting.</Empty>;

  const byLevel = new Map<number, ResolvedSpell[]>();
  for (const spell of casting.spells) {
    const list = byLevel.get(spell.spellLevel) ?? [];
    list.push(spell);
    byLevel.set(spell.spellLevel, list);
  }

  const setPrepared = (spell: ResolvedSpell, prepared: boolean): void => {
    const file = store.data.spells;
    if (!file) return;
    // A learned spell is granted, so the file has no entry for it until it is prepared.
    const spells: SpellEntry[] = file.spells.some((entry) => entry.id === spell.id)
      ? file.spells.map((entry) => (entry.id === spell.id ? { ...entry, prepared } : entry))
      : [...file.spells, { id: spell.id, class: spell.class, prepared }];
    store.update("spells", { ...file, spells });
  };

  return (
    <>
      <Section title="Spellcasting">
        <div className="dg-stat-row">
          {casting.classes.map((cls) => (
            <div className="dg-casting-class" key={cls.class}>
              <h4>{cls.name}</h4>
              <StatValue stat={cls.dc} label="Spell save DC" display={String(cls.dc.value)} />
              <StatValue stat={cls.attack} label="Spell attack" />
              <div className="dg-muted">
                {cls.ability.toUpperCase()} · {cls.type} · {cls.progression} caster
                {cls.known !== undefined ? ` · ${casting.limits.find((l) => l.class === cls.class)?.known.used ?? 0}/${cls.known} known` : ""}
                {cls.prepared !== undefined ? ` · ${casting.limits.find((l) => l.class === cls.class)?.prepared.used ?? 0}/${cls.prepared} prepared` : ""}
              </div>
            </div>
          ))}
        </div>
      </Section>

      {casting.slots.length > 0 && (
        <Section title="Spell slots">
          <div className="dg-slot-grid">
            {casting.slots.map((slot) => (
              <div className="dg-slot" key={slot.level}>
                <Counter
                  label={`Level ${slot.level}`}
                  value={slot.remaining}
                  max={slot.max}
                  unit="slot"
                  disabled={readOnly}
                  onChange={(delta) =>
                    store.appendEvents(
                      delta < 0
                        ? event("spend", { target: `slots.${slot.level}`, amount: 1 })
                        : event("regain", { target: `slots.${slot.level}`, amount: 1 }),
                    )
                  }
                />
                <Pips
                  total={slot.max}
                  filled={slot.spent}
                  label={`Level ${slot.level} slot`}
                  onToggle={
                    readOnly
                      ? undefined
                      : (i) =>
                          store.appendEvents(
                            i < slot.spent
                              ? event("regain", { target: `slots.${slot.level}`, amount: slot.spent - i })
                              : event("spend", { target: `slots.${slot.level}`, amount: i + 1 - slot.spent }),
                          )
                  }
                />
              </div>
            ))}
            {casting.pact ? (
              <div className="dg-slot">
                <Counter
                  label={`Pact magic (level ${casting.pact.level})`}
                  value={casting.pact.remaining}
                  max={casting.pact.max}
                  unit="slot"
                  disabled={readOnly}
                  onChange={(delta) =>
                    store.appendEvents(
                      delta < 0
                        ? event("spend", { target: "pact", amount: 1 })
                        : event("regain", { target: "pact", amount: 1 }),
                    )
                  }
                />
              </div>
            ) : null}
          </div>
        </Section>
      )}

      {casting.orphaned.length > 0 && (
        <Section title="Spells to review">
          <p className="dg-muted">
            These no longer fit the build. They are kept rather than dropped, so nothing is lost by a change of
            class.
          </p>
          <ul>
            {casting.orphaned.map((spell) => (
              <li key={spell.id}>
                {spell.name} <Pill tone="warn">{spell.class ?? "no class"}</Pill>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {[...byLevel.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([level, spells]) => (
          <Section key={level} title={level === 0 ? "Cantrips" : `Level ${level}`}>
            <ul className="dg-spell-list">
              {spells.map((spell) => (
                <SpellRow
                  key={spell.id}
                  spell={spell}
                  readOnly={readOnly}
                  onPrepare={(prepared) => setPrepared(spell, prepared)}
                />
              ))}
            </ul>
          </Section>
        ))}
      {casting.spells.length === 0 ? <Empty>No spells in the spellbook yet.</Empty> : null}
    </>
  );
}

function SpellRow({
  spell,
  readOnly,
  onPrepare,
}: {
  spell: ResolvedSpell;
  readOnly?: boolean;
  onPrepare: (prepared: boolean) => void;
}): ReactNode {
  const [open, setOpen] = useState(false);
  return (
    <li className={spell.prepared ? "dg-spell is-prepared" : "dg-spell"}>
      <div className="dg-spell-head">
        <input
          type="checkbox"
          checked={spell.prepared}
          disabled={readOnly || spell.alwaysPrepared || spell.innateOnly}
          title={spell.alwaysPrepared ? "Always prepared" : spell.innateOnly ? "Innate: not prepared" : "Prepared"}
          onChange={(e) => onPrepare(e.currentTarget.checked)}
        />
        <button className="dg-link" onClick={() => setOpen((v) => !v)}>
          {spell.name}
        </button>
        {spell.alwaysPrepared ? <Pill tone="info">always prepared</Pill> : null}
        {spell.innate.length ? (
          <Pill tone="info">
            {spell.innate.some((i) => i.resolvedCost?.length)
              ? `innate · ${spell.innate
                  .flatMap((i) => i.resolvedCost ?? [])
                  .map((c) => `${typeof c.amount === "number" ? c.amount : `${c.amount.min}–${c.amount.max}`} ${c.label}`)
                  .join(", ")}`
              : spell.innate.some((i) => !i.resource)
                ? "innate · at will"
                : "innate"}
          </Pill>
        ) : null}
        {spell.concentration ? <Pill>conc.</Pill> : null}
        {spell.ritual ? <Pill>ritual</Pill> : null}
        {spell.abbreviation ? <Pill>{spell.abbreviation}{spell.page ? ` ${spell.page}` : ""}</Pill> : null}
      </div>
      {open && (
        <div className="dg-spell-body">
          <dl className="dg-kv">
            {spell.castingTime ? (
              <>
                <dt>Casting time</dt>
                <dd>{spell.castingTime}</dd>
              </>
            ) : null}
            {spell.range ? (
              <>
                <dt>Range</dt>
                <dd>{spell.range}</dd>
              </>
            ) : null}
            {spell.components ? (
              <>
                <dt>Components</dt>
                <dd>{spell.components}</dd>
              </>
            ) : null}
            {spell.duration ? (
              <>
                <dt>Duration</dt>
                <dd>{spell.duration}</dd>
              </>
            ) : null}
          </dl>
          {spell.text ? <Markdown source={spell.text} /> : null}
          {spell.higherLevels ? <Markdown source={`**At higher levels.** ${spell.higherLevels}`} /> : null}
        </div>
      )}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

/**
 * The desktop inventory table, which the builder's equipment list shares. A row reads; the
 * item's details open under it and are where it is edited. Equipped and attuned are pills that
 * toggle where they apply, and a bag's contents fold under it as they do on a phone.
 */
export function InventoryTable({
  character,
  store,
  readOnly,
}: {
  character: ResolvedCharacter;
  store: CharacterStore;
  readOnly?: boolean;
}): ReactNode {
  const editor = useInventoryEditor(store);
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [reading, setReading] = useState<string | undefined>();
  if (character.inventory.length === 0) return <Empty>Nothing carried yet.</Empty>;
  const flip = (set: ReadonlySet<string>, uid: string): Set<string> => {
    const next = new Set(set);
    if (!next.delete(uid)) next.add(uid);
    return next;
  };

  const rows = (nodes: InventoryNode[], depth: number): ReactNode[] =>
    nodes.flatMap((node) => {
      const { item, children } = node;
      const uid = item.entry.uid;
      const open = children.length > 0 && unfolded.has(uid);
      return [
        <InventoryRow
          key={uid}
          node={node}
          depth={depth}
          open={open}
          reading={reading === uid}
          readOnly={readOnly}
          onFold={() => setUnfolded((was) => flip(was, uid))}
          onRead={() => setReading((was) => (was === uid ? undefined : uid))}
          onPatch={(change) => editor.patch(item.index, change)}
        />,
        reading === uid ? (
          <tr key={`${uid}-detail`} className="dg-item-detail">
            <td colSpan={4}>
              {readOnly ? (
                <>
                  {typeof item.element.text === "string" ? <p>{item.element.text}</p> : null}
                  {item.entry.notes ? <p>{item.entry.notes}</p> : null}
                </>
              ) : (
                <ItemDetail store={store} uid={uid} close={() => setReading(undefined)} />
              )}
            </td>
          </tr>
        ) : null,
        ...(open ? rows(children, depth + 1) : []),
      ];
    });

  return (
    <table className="dg-table dg-inv-table">
      <thead>
        <tr>
          <th>Item</th>
          <th className="is-number">Qty</th>
          <th className="is-number">Weight</th>
          <th>
            <span className="dg-sr-only">Equipped and attuned</span>
          </th>
        </tr>
      </thead>
      <tbody>{rows(inventoryTree(character.inventory), 0)}</tbody>
    </table>
  );
}

export function InventoryPanel({
  character,
  store,
  readOnly,
}: {
  character: ResolvedCharacter;
  store: CharacterStore;
  readOnly?: boolean;
}): ReactNode {
  const file = store.data.inventory;
  const setCurrency = (coin: string, value: number): void => {
    if (!file) return;
    store.update("inventory", { ...file, currency: { ...file.currency, [coin]: Math.max(0, value) } });
  };
  const editor = useInventoryEditor(store);
  return (
    <>
      <Section title="Carried">
        <CarryMeter carried={character.carried} />
        {readOnly ? null : <AddButtons editor={editor} />}
        <InventoryTable character={character} store={store} readOnly={readOnly} />
      </Section>

      <Section title="Currency">
        <div className="dg-currency">
          {(["pp", "gp", "ep", "sp", "cp"] as const).map((coin) => (
            <label key={coin}>
              <span>{coin.toUpperCase()}</span>
              <input
                type="number"
                min={0}
                value={character.currency[coin] ?? 0}
                disabled={readOnly}
                onChange={(e) => setCurrency(coin, Number(e.currentTarget.value))}
              />
            </label>
          ))}
        </div>
      </Section>
    </>
  );
}

function InventoryRow({
  node,
  depth,
  open,
  reading,
  readOnly,
  onFold,
  onRead,
  onPatch,
}: {
  node: InventoryNode;
  depth: number;
  open: boolean;
  reading: boolean;
  readOnly?: boolean;
  onFold: () => void;
  onRead: () => void;
  onPatch: (change: Partial<InventoryEntry>) => void;
}): ReactNode {
  const { item, children, held, heldWeight } = node;
  const element = item.element;
  const holds = children.length > 0;
  // A bag weighs as it is carried: itself and everything in it.
  const weight = item.weight * item.quantity + heldWeight;
  return (
    <tr className={["dg-inv-tr", depth ? "is-nested" : "", reading ? "is-reading" : ""].filter(Boolean).join(" ")}>
      <td>
        <div className="dg-item-cell" style={depth ? { paddingLeft: `${depth * 28}px` } : undefined}>
          <Icon name={itemIcon(element as ItemElement)} className="dg-read-icon" />
          <span className="dg-item-cell-main">
            <span>
              <button className="dg-link" aria-expanded={reading} onClick={onRead}>
                {item.name}
              </button>
            </span>
            <GlanceLine element={element} extra={held ? [`${held} inside`] : []} holds={holds} />
          </span>
          {holds ? (
            <button className="dg-inv-fold" aria-expanded={open} onClick={onFold}>
              <Icon name="chevron-down" />
              <span className="dg-sr-only">
                {open ? "Fold" : "Unfold"} {item.name}
              </span>
            </button>
          ) : null}
        </div>
      </td>
      <td className="is-number">{item.quantity > 1 ? `×${item.quantity}` : null}</td>
      <td className="is-number">{weight ? `${Math.round(weight * 100) / 100} lb` : <span className="dg-muted">—</span>}</td>
      <td className="dg-inv-state">
        {canEquip(item) || item.equipped ? (
          <button
            className={item.equipped ? "dg-inv-pill is-on" : "dg-inv-pill"}
            aria-pressed={item.equipped}
            disabled={readOnly}
            onClick={() => onPatch({ equipped: !item.equipped })}
          >
            {item.equipped ? "Equipped" : "Equip"}
            <span className="dg-sr-only"> {item.name}</span>
          </button>
        ) : null}
        {element.attunement === true ? (
          <button
            className={item.attuned ? "dg-inv-pill is-on" : "dg-inv-pill"}
            aria-pressed={item.attuned}
            disabled={readOnly}
            onClick={() => onPatch({ attuned: !item.attuned })}
          >
            {item.attuned ? "Attuned" : "Attune"}
            <span className="dg-sr-only"> {item.name}</span>
          </button>
        ) : null}
      </td>
    </tr>
  );
}

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

export function FeaturesPanel({
  character,
  kinds,
  labelFor,
}: {
  character: ResolvedCharacter;
  /** Which kinds this tab shows, in order. */
  kinds: string[];
  labelFor: (kind: string) => string;
}): ReactNode {
  const groups = kinds
    .map((kind) => ({ kind, elements: character.features[kind] ?? [] }))
    .filter((group) => group.elements.length > 0);

  if (!groups.length) return <Empty>No features yet.</Empty>;

  return (
    <>
      {groups.map((group) => (
        <Section key={group.kind} title={labelFor(group.kind)}>
          <ul className="dg-feature-list">
            {group.elements.map((element) => (
              <FeatureRow key={element.id} element={element} character={character} />
            ))}
          </ul>
        </Section>
      ))}
    </>
  );
}

function FeatureRow({ element, character }: { element: ResolvedElement; character: ResolvedCharacter }): ReactNode {
  const [open, setOpen] = useState(false);
  const unknown = character.diagnostics.filter(
    (d) => d.subject === element.id && (d.code === "unknown-part" || d.code === "unknown-op" || d.code === "expression-error"),
  );
  return (
    <li className="dg-feature">
      <div className="dg-feature-head">
        <button className="dg-link" onClick={() => setOpen((v) => !v)}>
          {element.name}
        </button>
        {element.level ? <Pill>level {element.level}</Pill> : null}
        {element.abbreviation ? (
          <Pill>
            {element.abbreviation}
            {element.page ? ` ${element.page}` : ""}
          </Pill>
        ) : null}
        {unknown.length ? <Pill tone="warn">not mechanised</Pill> : null}
      </div>
      {open ? (
        <div className="dg-feature-body">
          {element.text ? <Markdown source={element.text} /> : <p className="dg-muted">No rules text.</p>}
          {unknown.map((d, i) => (
            <p className="dg-muted" key={i}>
              {d.message}
            </p>
          ))}
        </div>
      ) : null}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

export function DetailsPanel({ store, readOnly }: { store: CharacterStore; readOnly?: boolean }): ReactNode {
  const doc = store.data.details;
  const sourcePath = store.paths.byKind.details ?? "";
  const [editing, setEditing] = useState<string | undefined>();

  if (!doc) return <Empty>No details.5e in this character's folder.</Empty>;

  const headings = [
    ...doc.sections.map((s) => s.heading),
    ...DETAIL_SECTIONS.filter((h) => !doc.sections.some((s) => s.heading.toLowerCase() === h.toLowerCase())),
  ];

  const setBody = (heading: string, body: string): void => {
    const sections = doc.sections.some((s) => s.heading === heading)
      ? doc.sections.map((s) => (s.heading === heading ? { ...s, body } : s))
      : [...doc.sections, { heading, body }];
    store.update("details", { ...doc, sections });
  };

  return (
    <>
      {doc.preamble ? <Markdown source={doc.preamble} sourcePath={sourcePath} /> : null}
      {headings.map((heading) => {
        const section = doc.sections.find((s) => s.heading === heading);
        const body = section?.body ?? "";
        return (
          <Section
            key={heading}
            title={heading}
            action={
              readOnly ? null : (
                <button className="dg-button is-quiet" onClick={() => setEditing(editing === heading ? undefined : heading)}>
                  {editing === heading ? "Done" : "Edit"}
                </button>
              )
            }
          >
            {editing === heading ? (
              <textarea
                className="dg-textarea"
                defaultValue={body}
                rows={Math.max(4, body.split("\n").length + 1)}
                onBlur={(e) => setBody(heading, e.currentTarget.value)}
              />
            ) : body ? (
              <Markdown source={body} sourcePath={sourcePath} />
            ) : (
              <p className="dg-muted">Empty.</p>
            )}
          </Section>
        );
      })}
    </>
  );
}

// ---------------------------------------------------------------------------
// Event log
// ---------------------------------------------------------------------------

/**
 * The sheet's event log goes in the view's ⋮ menu, in both layouts, and opens as a sheet:
 * the desktop's side panel, a phone's bottom sheet. Mounted inside the layout's `SheetHost`.
 */
export function LogMenuItem({ store }: { store: CharacterStore }): null {
  const sheet = useSheet();
  useMenuItem("Event log", "history", () =>
    sheet.open({
      title: "Event log",
      tall: true,
      body: () => <LogPanel store={store} inlineUndo={false} />,
      actions: () => (
        <button
          className="dg-sheet-button"
          onClick={() => store.undoLastEvent()}
          disabled={!store.data.state?.events.length}
        >
          Undo last
        </button>
      ),
    }),
  );
  return null;
}

export function LogPanel({ store, inlineUndo = true }: { store: CharacterStore; inlineUndo?: boolean }): ReactNode {
  const state = store.data.state;
  const nameOf = (id: string): string =>
    store.resolved?.resources.find((r) => r.key === id)?.name ??
    store.resolved?.effects.find((e) => e.id === id)?.name ??
    store.index?.get(id)?.name ??
    id;
  if (!state) return <Empty>No state.5e in this character's folder.</Empty>;
  const events = [...state.events].reverse();
  const archive = [...(state.archive ?? [])].reverse();

  return (
    <>
      <Section
        title="Since the last rest"
        action={
          !inlineUndo ? null : (
            <button className="dg-button" onClick={() => store.undoLastEvent()} disabled={!state.events.length}>
              Undo last
            </button>
          )
        }
      >
        {events.length === 0 ? (
          <Empty>Nothing has happened since the last checkpoint.</Empty>
        ) : (
          <ol className="dg-log">
            {events.map((e, i) => (
              <li key={`${e.t}-${i}`}>
                <time>{formatTime(e.t)}</time> {describeEvent(e, nameOf)}
              </li>
            ))}
          </ol>
        )}
      </Section>

      {archive.length > 0 && (
        <Section title="Rests">
          <ol className="dg-log-rests">
            {archive.map((run) => (
              <RestEntry key={run.until} run={run} nameOf={nameOf} />
            ))}
          </ol>
        </Section>
      )}
    </>
  );
}

/**
 * One rest: what it did, from the record it wrote when taken, and the events it closed off
 * folded underneath. A run from before rests kept a record still shows its events.
 */
function RestEntry({ run, nameOf }: { run: NonNullable<StateFile["archive"]>[number]; nameOf: (id: string) => string }): ReactNode {
  const last = run.events[run.events.length - 1];
  const rest = last?.type === "rest.short" || last?.type === "rest.long" ? last : undefined;
  const earlier = rest ? run.events.slice(0, -1) : run.events;
  const record = rest?.record;
  const dice = rest?.hitDice ? describeDice(rest.hitDice) : "";
  const heal = record?.heal
    ? record.heal.roll
      ? `Rolled ${record.heal.roll}`
      : `Healed ${record.heal.amount}, entered by hand`
    : undefined;

  return (
    <li className="dg-log-rest">
      <header className="dg-log-rest-head">
        <Icon name={rest?.type === "rest.long" ? "dg-rest-long" : rest ? "dg-rest-short" : "history"} className="dg-log-rest-icon" />
        <strong>{rest?.type === "rest.long" ? "Long rest" : rest ? "Short rest" : "Checkpoint"}</strong>
        <time>{formatTime(run.until)}</time>
      </header>
      {dice || heal ? (
        <p className="dg-log-rest-dice">
          {dice ? `${rest?.type === "rest.long" ? "Regained" : "Spent"} ${dice}` : null}
          {dice && heal ? " · " : null}
          {heal}
        </p>
      ) : null}
      {record ? (
        record.regained.length ? (
          <RestLines lines={record.regained} />
        ) : (
          <p className="dg-log-rest-dice">Nothing to regain.</p>
        )
      ) : null}
      {earlier.length ? (
        <details className="dg-log-rest-events">
          <summary>
            {earlier.length} {earlier.length === 1 ? "event" : "events"} before it
          </summary>
          <ol className="dg-log">
            {earlier.map((e, j) => (
              <li key={j}>
                <time>{formatTime(e.t)}</time> {describeEvent(e, nameOf)}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </li>
  );
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

// ---------------------------------------------------------------------------
// Proficiencies and other sets
// ---------------------------------------------------------------------------

export function SetsPanel({ character, nameOf }: { character: ResolvedCharacter; nameOf: (id: string) => string }): ReactNode {
  const entries = Object.entries(character.sets).filter(([, stat]) => stat.values.length > 0 || stat.annotations.length > 0);
  if (!entries.length) return null;
  return (
    <Section title="Proficiencies and traits">
      <dl className="dg-kv">
        {entries.map(([path, stat]) => (
          <div className="dg-kv-row" key={path}>
            <dt>{prettyPath(path)}</dt>
            <dd>
              {stat.values.map(nameOf).join(", ") || <span className="dg-muted">none</span>}
              {stat.annotations.map((a, i) => (
                <span className="dg-muted" key={i}>
                  {" "}
                  · {a.when.text}
                </span>
              ))}
            </dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}

export function prettyPath(path: string): string {
  const tail = path.split(".").pop() ?? path;
  const spaced = tail.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/-/g, " ");
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

export { signed, UnmechanisedNote };
