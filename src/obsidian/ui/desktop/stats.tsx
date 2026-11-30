/**
 * The stat cluster: the small numbers that sit between the identity column and
 * the HP panel, and beside them the pinned resources, the features a player
 * reaches for first. Hit dice live in the rest pane.
 *
 * Which resources are pinned is a reading of the character, not a layout choice,
 * so `choosePins` in core decides and this only draws the answer.
 */

import type { ReactNode } from "react";
import { choosePins, type PinnedSlot } from "../../../core/resolver/pins";
import { readingText, type ResolvedCharacter } from "../../../core/resolver/resolved";
import { event } from "../../../core/state/fold";
import { describeRecharge, describeUses } from "../../../core/state/recharge";
import type { CharacterStore } from "../../character-store";
import { useSheet } from "../narrow/sheet";
import { Pips, TextBody } from "../narrow/targets";
import { ArmourTile, InitiativeTile, ProficiencyTile, SpeedTile } from "../stat-tiles";
import { ReadTarget, RollTarget, useHoverCard } from "./targets";

export function StatCluster({
  store,
  character,
  pins,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
  /** The explicit pin layers: the character's own, then the plugin's. */
  pins: { character?: string[]; plugin?: string[] };
}): ReactNode {
  return (
    <div className="dg-d-cluster">
      <SpeedTile character={character} Read={ReadTarget} />
      <ArmourTile character={character} Read={ReadTarget} />
      <PinnedTile store={store} character={character} pins={pins} />
      <InitiativeTile character={character} Roll={RollTarget} />
      <ProficiencyTile character={character} Read={ReadTarget} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pinned resources
// ---------------------------------------------------------------------------

/** How many features the pinned tile has room for: a two by two grid, or four rows. */
const PINNED_SLOTS = 4;

/**
 * The cluster's tall tile: the pinned features, as many as the character has up to
 * four. Clicking a use spends it; right-clicking opens the same resource menu the
 * narrow layout uses, which is where putting one back lives.
 */
function PinnedTile({
  store,
  character,
  pins,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
  pins: { character?: string[]; plugin?: string[] };
}): ReactNode {
  const slots = choosePins(character, pins, PINNED_SLOTS);
  return (
    <div className="dg-d-tile is-wide is-pins" data-count={slots.length}>
      {slots.map((slot) => (
        <PinnedResource key={slot.target} slot={slot} store={store} />
      ))}
      {slots.length === 0 ? <span className="dg-d-empty">No features with uses</span> : null}
    </div>
  );
}

function PinnedResource({ slot, store }: { slot: PinnedSlot; store: CharacterStore }): ReactNode {
  const sheet = useSheet();

  /**
   * Read through the store, not through the props: the resource menu stays open
   * while uses are spent, and a prop-derived count would be one render behind
   * for as long as it does.
   */
  const read = (): { remaining: number; max: number } => {
    const resolved = store.resolved;
    const resource = resolved?.resources.find((r) => `resources.${r.key}` === slot.target);
    if (resource) return { remaining: resource.remaining, max: resource.max };
    const casting = resolved?.spellcasting;
    if (slot.target === "pact" && casting?.pact) return { remaining: casting.pact.remaining, max: casting.pact.max };
    const level = slot.target.match(/^slots\.(\d+)$/);
    const pool = level ? casting?.slots.find((s) => s.level === Number(level[1])) : undefined;
    return pool ? { remaining: pool.remaining, max: pool.max } : { remaining: slot.remaining, max: slot.max };
  };

  const set = (to: number): void => {
    const delta = to - read().remaining;
    if (!delta) return;
    store.appendEvents(
      delta > 0
        ? event("regain", { target: slot.target, amount: delta })
        : event("spend", { target: slot.target, amount: -delta }),
    );
  };

  const menu = (): void =>
    sheet.open({
      title: slot.name,
      subtitle: slot.resource ? `${describeRecharge(slot.resource.recharge)} · ${slot.resource.sourceName}` : undefined,
      body: () => {
        const now = read();
        return (
          <>
            <TextBody text={slot.resource ? readingText(slot.resource) : undefined} />
            <div className="dg-uses">
              <span className="dg-uses-label">Uses left</span>
              <div className="dg-stepper">
                <button onClick={() => set(Math.max(0, read().remaining - 1))} aria-label="One fewer use" disabled={!Number.isFinite(now.max)}>
                  −
                </button>
                <Pips total={now.max} filled={now.remaining} />
                <button onClick={() => set(Math.min(read().max, read().remaining + 1))} aria-label="One more use" disabled={!Number.isFinite(now.max)}>
                  +
                </button>
              </div>
              <span className="dg-uses-count">{describeUses(now.remaining, now.max)}</span>
            </div>
          </>
        );
      },
      actions: () => (
        <button className="dg-sheet-button" onClick={() => set(read().max)} disabled={!Number.isFinite(read().max)}>
          Restore all
        </button>
      ),
    });

  const { handlers, card } = useHoverCard(() => (
    <p className="dg-d-hovercard-formula">
      {slot.name} — {describeUses(slot.remaining, slot.max)}
      {slot.resource ? ` · recharges: ${describeRecharge(slot.resource.recharge)}` : ""}
    </p>
  ));

  return (
    <>
      <div className="dg-d-pin" onContextMenu={(e) => (e.preventDefault(), menu())} {...handlers}>
        <span className="dg-d-pin-name">
          {slot.name}
          {slot.die ? <span className="dg-d-pin-die">{slot.die}</span> : null}
        </span>
        <PinUses slot={slot} read={read} onSet={set} />
      </div>
      {card}
    </>
  );
}

/**
 * Uses as pips while they can be counted, and as a number once they can't: a
 * paladin's forty points of Lay on Hands is a figure, not a row of dots.
 */
function PinUses({
  slot,
  read,
  onSet,
}: {
  slot: PinnedSlot;
  read: () => { remaining: number; max: number };
  onSet: (to: number) => void;
}): ReactNode {
  const { remaining, max } = read();
  if (!Number.isFinite(max))
    return (
      <span className="dg-d-pin-count" aria-label={`${slot.name}, unlimited`}>
        ∞
      </span>
    );
  if (max > 8)
    return (
      <span className="dg-d-pin-count">
        <button
          type="button"
          className="dg-d-pin-step"
          aria-label={`Spend one ${slot.name}`}
          disabled={remaining <= 0}
          onClick={() => onSet(remaining - 1)}
        >
          −
        </button>
        {remaining}
        <small>/{max}</small>
      </span>
    );

  return (
    <span className="dg-d-pin-pips">
      {Array.from({ length: max }, (_, i) => (
        <button
          key={i}
          type="button"
          className={i < remaining ? "dg-d-use is-on" : "dg-d-use"}
          aria-label={`${slot.name} use ${i + 1}`}
          aria-pressed={i < remaining}
          // Clicking a lit pip spends down to it; clicking a spent one puts the
          // uses back up to it, so a misfire is undone in the same place.
          onClick={() => onSet(i < remaining ? i : i + 1)}
        />
      ))}
      {max === 0 ? <span className="dg-d-empty">—</span> : null}
    </span>
  );
}
