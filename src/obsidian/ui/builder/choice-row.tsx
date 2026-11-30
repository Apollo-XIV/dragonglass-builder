/** A choice as a row: what it is, what was chosen, and the picker that changes it. */

import { createContext, useContext, type ReactNode } from "react";
import type { PendingChoice } from "../../../core/resolver/resolved";
import type { CharacterStore } from "../../character-store";
import { usePlugin } from "../context";
import { useBuildChange } from "./changes";
import { Readable, type DetailSpec } from "./detail";
import { inheritedFilterOf, optionsFor, sourceRefOf } from "./model";
import { chosenSpec, usePicker, usePickerSlot, type PickerOption, type PickerSlot } from "./picker";

/** A row that opens a choice sheet: label, current selection or "Choose", chevron. */
export function ChoiceRow({
  label,
  value,
  empty,
  invalid,
  reading,
  onOpen,
  slot: shared,
  slotKey,
  inline,
}: {
  /** Absent on an inline control whose feature's own title already names it. */
  label?: string;
  value?: string;
  /** What was chosen, read the way the layout reads: held on a phone, hovered on a desktop. */
  reading?: DetailSpec;
  /** Dashed accent border, for a decision still to make (spec 7.3). */
  empty?: boolean;
  invalid?: string;
  onOpen: () => void;
  /** A slot the caller places, for a control inside a row its options shouldn't open in. */
  slot?: PickerSlot;
  slotKey?: string;
  /** Drawn as a control on a feature's row rather than a row of its own. */
  inline?: boolean;
}): ReactNode {
  const own = usePickerSlot();
  const slot = shared ?? own;
  return (
    <>
      <Readable
        className={["dg-choice-row", inline ? "is-inline" : "", empty ? "is-empty" : ""].filter(Boolean).join(" ")}
        spec={value ? reading : undefined}
        onTap={() => slot.open(onOpen, slotKey)}
      >
        <span className="dg-choice-main">
          {label ? <span className="dg-choice-label">{label}</span> : null}
          <span
            className={
              value ? "dg-choice-value" : "dg-choice-value is-placeholder"
            }
          >
            {value ?? "Choose"}
          </span>
          {invalid ? (
            <span className="dg-choice-invalid">Invalid — {invalid}</span>
          ) : null}
        </span>
        <span className="dg-choice-chevron" aria-hidden="true">
          ›
        </span>
      </Readable>
      {shared ? null : slot.node}
    </>
  );
}

/**
 * Where a choice row's answer goes, when not into the build as it stands. A planned
 * level is read from the character as if it had been taken, so its choices look like
 * any level's; this sends what is picked in them to the queue instead (`setPlannedChoice`).
 */
export interface ChoiceWriter {
  write: (choice: PendingChoice, chosen: string[]) => void;
  /** Said under the picker's title: "planned, applies when you reach it". */
  note?: string;
}

export const ChoiceWriterContext = createContext<ChoiceWriter | undefined>(undefined);

/**
 * Opens a pending choice's picker, writing the answer where the choice says (or where a
 * `ChoiceWriter` sends it). For a row's control, and for anything else that needs to ask.
 */
export function useChoicePicker(store: CharacterStore, nameOf: (id: string) => string): (choice: PendingChoice) => void {
  const picker = usePicker();
  const { plugin } = usePlugin();
  const change = useBuildChange(store);
  const writer = useContext(ChoiceWriterContext);
  return (choice) => {
    const write = (ids: string[]): void => {
      if (writer) return writer.write(choice, ids);
      change({
        type: "choice",
        choiceId: choice.id,
        scope: choice.scope,
        levelIndex: choice.levelIndex,
        chosen: ids,
      });
    };
    picker({
      title: choice.name,
      subtitle: [choice.sourceName, choice.count > 1 ? `choose ${choice.count}` : undefined, writer?.note]
        .filter(Boolean)
        .join(" · "),
      options: optionsOf(choice, store, nameOf, choice.options),
      defaultFilter: store.index ? inheritedFilterOf(store.index, choice.source) : undefined,
      selected: choice.chosen,
      count: choice.count,
      repeatable: choice.definition.repeatable,
      maxPer: choice.definition.maxPer,
      enforce: plugin.settings.enforceRequirements,
      onCommit: write,
      live: true,
      extra: choice.chosen.length
        ? { label: "Clear", onClick: () => write([]) }
        : undefined,
    });
  };
}

function optionsOf(
  choice: PendingChoice,
  store: CharacterStore,
  nameOf: (id: string) => string,
  options: PendingChoice["options"],
): PickerOption[] {
  return optionsFor(
    { ...choice, options },
    (id) => (nameOf(id) === id ? undefined : nameOf(id)),
    (id) => (store.index ? sourceRefOf(store.index, id) : undefined),
    (id) => store.index?.get(id),
  );
}

/** One pending choice as a row plus its sheet. */
export function PendingChoiceRow({
  choice,
  store,
  nameOf,
  inline,
  unlabelled,
  slot,
  format,
  label,
  reading,
}: {
  choice: PendingChoice;
  store: CharacterStore;
  nameOf: (id: string) => string;
  /** On its feature's row; see `ChoiceRow`. */
  inline?: boolean;
  /** For an inline control whose feature already names it. */
  unlabelled?: boolean;
  slot?: PickerSlot;
  /** How the picks read on the row, where their names joined would not: "WIS +2, INT +1". */
  format?: (chosen: string[]) => string;
  /** In place of the choice's own name. */
  label?: string;
  /** In place of reading what was picked: the feature's own reading, where that says more. */
  reading?: DetailSpec;
}): ReactNode {
  const open = useChoicePicker(store, nameOf);
  const chosen = choice.chosen.length ? (format ? format(choice.chosen) : choice.chosen.map(nameOf).join(", ")) : "";
  // Only what was chosen is read on the row; the rest wait for the picker to open.
  const picked = optionsOf(choice, store, nameOf, choice.options.filter((o) => choice.chosen.includes(o.id)));

  return (
    <ChoiceRow
      label={unlabelled ? undefined : (label ?? choice.name)}
      inline={inline}
      slot={slot}
      slotKey={choice.id}
      value={chosen || undefined}
      empty={!choice.complete}
      reading={reading ?? chosenSpec(choice.name, picked)}
      invalid={
        choice.invalid.length
          ? choice.invalid.map(nameOf).join(", ")
          : undefined
      }
      onOpen={() => open(choice)}
    />
  );
}
