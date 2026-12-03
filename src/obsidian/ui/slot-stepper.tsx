/**
 * Casting a spell with a chosen slot: the stepper in a spell's detail sheet, and the cast both
 * it and the row's CAST spend through. Shared by both layouts, since narrow's hold sheet and
 * the desktop's docked panel draw the same body.
 *
 * The sheet stays open while slots are spent under it, so everything here reads the store,
 * never props (see CLAUDE.md, "Anything a bottom sheet shows").
 */

import { useState, type ReactNode } from "react";
import { castableSlots, slotFor, type SlotChoice } from "../../core/state/cast";
import { event } from "../../core/state/fold";
import { actionAt, scaledSummary } from "../../core/resolver/scaling";
import type { ResolvedSpell } from "../../core/resolver/resolved";
import type { CharacterStore } from "../character-store";
import { useStoreVersion } from "./context";
import { Icon } from "./components";
import { ordinal } from "../../core/content/facts";
import { useToast } from "./narrow/toast";
import { useHaptics } from "./narrow/platform";
import { UI } from "./narrow/constants";

/** What the spell's actions do with a slot of `level`, for the toast and the stepper. */
export function spellAt(spell: ResolvedSpell, level: number): string {
  return (spell.actions ?? [])
    .map((action) => scaledSummary(actionAt(action, level)))
    .filter(Boolean)
    .join("; ");
}

/**
 * Spends a slot casting a spell, reading the pools as they are now rather than as the row last
 * drew them: the chosen slot, or `slotFor`'s. Returns what the toast should add ("Level 4 slot
 * spent · 1 left · 9d6 fire"), or false when no slot is left.
 */
export function castSpell(
  store: CharacterStore,
  spell: ResolvedSpell,
  toast: ReturnType<typeof useToast>,
  chosen?: SlotChoice,
): string | false {
  const slot = chosen ?? slotFor(store.resolved?.spellcasting, spell.spellLevel);
  if (!slot) {
    toast.show({ label: spell.name, detail: "No spell slot left" });
    return false;
  }
  store.appendEvents(event("spend", { target: slot.target, amount: 1 }));
  const scales = spell.actions?.some((a) => a.atSlot);
  return [
    `${slot.pact ? "Pact slot" : `Level ${slot.level} slot`} spent · ${slot.remainingAfter} left`,
    scales ? spellAt(spell, slot.level) : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** One step of the stepper: a slot that can be spent now, and what the spell does with it. */
export interface SlotStep {
  choice: SlotChoice;
  left: number;
  does: string;
}

/** The stepper's steps for a spell, lowest slot first. */
export function slotSteps(spell: ResolvedSpell, casting: Parameters<typeof castableSlots>[0]): SlotStep[] {
  return castableSlots(casting, spell.spellLevel).map((choice) => ({ choice, left: choice.remainingAfter + 1, does: spellAt(spell, choice.level) }));
}

/**
 * Which slot to cast with, and what the spell does with it: a level, the slots left there, the
 * damage, healing, count and targets at that level, and Cast. Drawn only when there is more than
 * one slot to choose from; a pact caster's spells have one.
 */
export function SlotStepper({ store, spellId }: { store: CharacterStore; spellId: string }): ReactNode {
  useStoreVersion(store);
  const toast = useToast();
  const haptics = useHaptics();
  const casting = store.resolved?.spellcasting;
  const spell = casting?.spells.find((s) => s.id === spellId);
  const steps = spell ? slotSteps(spell, casting) : [];
  const [picked, setPicked] = useState<string | undefined>();
  if (!spell || steps.length < 2) return null;

  // A step is a pool: a level's slots, or the pact's. One spent out falls back to the lowest.
  const index = Math.max(0, steps.findIndex((s) => s.choice.target === picked));
  const { choice, left, does } = steps[index]!;
  const step = (by: number): void => setPicked(steps[Math.min(steps.length - 1, Math.max(0, index + by))]!.choice.target);
  const cast = (): void => {
    const note = castSpell(store, spell, toast, choice);
    if (note === false) return;
    haptics.buzz(UI.rollHaptic);
    toast.show({ label: spell.name, detail: note });
  };

  return (
    <div className="dg-slot-stepper">
      <div className="dg-slot-stepper-row">
        <button className="dg-slot-step" onClick={() => step(-1)} disabled={index === 0}>
          <Icon name="minus" />
          <span className="dg-sr-only">Lower slot</span>
        </button>
        <span className="dg-slot-stepper-level">
          <span className="dg-slot-stepper-name">{choice.pact ? `Pact slot (${ordinal(choice.level)})` : `${ordinal(choice.level)}-level slot`}</span>
          <span className="dg-slot-stepper-left">{left} left</span>
        </span>
        <button className="dg-slot-step" onClick={() => step(1)} disabled={index === steps.length - 1}>
          <Icon name="plus" />
          <span className="dg-sr-only">Higher slot</span>
        </button>
      </div>
      {does ? <p className="dg-slot-stepper-does">{does}</p> : null}
      <button className="dg-sheet-button is-primary" onClick={cast}>
        Cast at {ordinal(choice.level)} level
      </button>
    </div>
  );
}
