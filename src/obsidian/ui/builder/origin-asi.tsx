/**
 * An origin's ability score increases, as the first row of what it brought: the fixed
 * ones as pills, a choice of points as the row's control. Reading it says what the
 * content gives and offers the optional rule that moves the points anywhere.
 *
 * The rule is switched on from the reading, which is where a player looks for what a
 * feature allows. Switching it on starts the new choice from the points as they stand,
 * so nothing on the page moves until the player moves it, and opens its picker.
 */

import { type ReactNode } from "react";
import {
  ABILITY_NAMES,
  ABILITY_POINT_KIND,
  ORIGIN_ASI_KINDS,
  abilityOf,
  describeSpread,
  maxPerOf,
  tally,
  type FixedIncrease,
  type OriginAsi,
} from "../../../core/resolver/origin-asi";
import type { PendingChoice } from "../../../core/resolver/resolved";
import type { Ability, ChoiceDef, Element } from "../../../core/types";
import type { CharacterStore } from "../../character-store";
import { useStoreVersion } from "../context";
import { useBuildChange } from "./changes";
import { PendingChoiceRow, useChoicePicker } from "./choice-row";
import { InfoRow, type DetailSpec } from "./detail";
import { usePickerSlot } from "./picker";

export function OriginAsiRow({
  asi,
  choices,
  store,
  nameOf,
  className,
}: {
  asi: OriginAsi;
  /** The live choices that place points: the content's, or the reassigning one. */
  choices: PendingChoice[];
  store: CharacterStore;
  nameOf: (id: string) => string;
  className: string;
}): ReactNode {
  const slot = usePickerSlot();
  const get = (id: string): Element | undefined => store.index?.get(id);
  const reading = readingOf(asi, store, nameOf);
  const format = (chosen: string[]): string =>
    describeSpread(chosen.flatMap((id) => {
      const ability = abilityOf(get(id));
      return ability ? [{ ability, amount: 1 }] : [];
    }));
  const fixed = asi.reassigned ? [] : tally(asi.fixed);
  const controls = choices.filter((c) => (asi.reassigned ? c.id === asi.choice : asi.choices.includes(c.id)));

  return (
    <>
      <InfoRow
        {...reading}
        className={[className, "dg-asi-row", controls.length ? "has-choice" : ""].filter(Boolean).join(" ")}
      >
        <span className="dg-feature-choices">
          {fixed.length ? (
            <span className="dg-asi-pills">
              {fixed.map(([ability, amount]) => (
                <span className="dg-asi-pill" key={ability}>
                  <span className="dg-asi-pill-ability">{ability.toUpperCase()}</span> +{amount}
                  <span className="dg-sr-only">{ABILITY_NAMES[ability]}</span>
                </span>
              ))}
            </span>
          ) : null}
          {controls.map((choice) => (
            <PendingChoiceRow
              key={choice.id}
              choice={choice}
              store={store}
              nameOf={nameOf}
              inline
              label={asi.reassigned ? "Reassigned" : undefined}
              unlabelled={!asi.reassigned}
              slot={slot}
              format={format}
              reading={reading}
            />
          ))}
        </span>
      </InfoRow>
      {slot.node}
    </>
  );
}

/**
 * What the increases are, as the content gives them, then the rule. The text stays the
 * content's whichever way the rule is set: the rule's own block says how it stands, and
 * reads the store so it keeps up while the reading stays open.
 */
function readingOf(asi: OriginAsi, store: CharacterStore, nameOf: (id: string) => string): DetailSpec {
  const owner = store.index?.get(asi.owner);
  // One paragraph per element that says something: a Half-Elf's fixed +2 and its choice are one.
  const said = new Map<string, string[]>();
  const say = (from: string, sentence: string): void => void said.set(from, [...(said.get(from) ?? []), sentence]);
  const byElement = new Map<string, FixedIncrease[]>();
  for (const increase of asi.fixed) byElement.set(increase.from, [...(byElement.get(increase.from) ?? []), increase]);
  for (const [from, increases] of byElement) say(from, fixedSentence(increases));
  for (const id of asi.choices) {
    const found = declaredChoice(store, id);
    if (found) say(found.owner.id, choiceSentence(found.def, (i) => store.index?.get(i)));
  }
  return {
    title: "Ability Score Increase",
    subtitle: owner?.kind === "background" ? "background feature" : "species trait",
    text: [...said].map(([from, sentences]) => `**${nameOf(from)}.** ${sentences.join(" ")}`).join("\n\n") || undefined,
    actions: <ReassignRule store={store} owner={asi.owner} nameOf={nameOf} />,
  };
}

/** "Your Constitution score increases by 2." Several at one amount share a sentence. */
function fixedSentence(increases: FixedIncrease[]): string {
  const byAmount = new Map<number, Ability[]>();
  for (const [ability, amount] of tally(increases)) byAmount.set(amount, [...(byAmount.get(amount) ?? []), ability]);
  return [...byAmount]
    .sort(([a], [b]) => b - a)
    .map(([amount, abilities]) =>
      abilities.length === 1
        ? `Your ${ABILITY_NAMES[abilities[0]]} score increases by ${amount}.`
        : `Your ${list(abilities.map((a) => ABILITY_NAMES[a]), "and")} scores each increase by ${amount}.`,
    )
    .join(" ");
}

/** A choice of points, in the words the books use for the two shapes it takes. */
function choiceSentence(def: ChoiceDef, get: (id: string) => Element | undefined): string {
  const abilities =
    def.from.kind === ABILITY_POINT_KIND || !def.from.ids
      ? []
      : def.from.ids.flatMap((id) => abilityOf(get(id)) ?? []).map((a) => ABILITY_NAMES[a]);
  const among = abilities.length ? list(abilities, "or") : "any ability";
  const maxPer = maxPerOf(def);
  if (maxPer === 1) return `Increase ${count(def.count)} of ${among} by 1 each.`;
  if (def.count === 3 && maxPer === 2 && abilities.length === 3)
    return `Increase one of ${among} by 2 and another by 1, or all three by 1.`;
  return `Increase ${among} by ${def.count} in all, no more than ${maxPer} to any one.`;
}

function declaredChoice(store: CharacterStore, id: string): { def: ChoiceDef; owner: Element } | undefined {
  for (const { element } of store.resolved?.elements ?? []) {
    if (!ORIGIN_ASI_KINDS.has(element.kind)) continue;
    const def = element.choices?.find((c) => c.id === id);
    if (def) return { def, owner: element };
  }
  return undefined;
}

/**
 * The optional rule, from inside a reading: what it allows, whether it is in use, and
 * the way in. Switching it on goes straight to the picker, since that is the only
 * reason to switch it on.
 */
function ReassignRule({
  store,
  owner,
  nameOf,
}: {
  store: CharacterStore;
  owner: string;
  nameOf: (id: string) => string;
}): ReactNode {
  useStoreVersion(store);
  const change = useBuildChange(store);
  const pick = useChoicePicker(store, nameOf);
  const asi = store.resolved?.originAsi.find((a) => a.owner === owner);
  if (!asi) return null;
  const reassigning = (): PendingChoice | undefined => store.resolved?.pendingChoices.find((c) => c.id === asi.choice);

  const choose = (): void => {
    if (!asi.reassigned && change({ type: "reassign-abilities", owner, on: true, seed: asi.seed }) !== "applied") return;
    const choice = reassigning();
    if (choice) pick(choice);
  };
  const points = `${count(asi.points)} ${asi.points === 1 ? "point" : "points"}`;
  const cap = asi.maxPer > 1 && asi.points > 1 ? `, no more than ${count(asi.maxPer)} to any one` : "";
  const chosen = asi.reassigned ? reassigning()?.chosen ?? [] : [];
  const spread = describeSpread(
    chosen.flatMap((id) => {
      const ability = abilityOf(store.index?.get(id));
      return ability ? [{ ability, amount: 1 }] : [];
    }),
  );

  return (
    <section className={["dg-asi-rule", asi.reassigned ? "is-on" : ""].filter(Boolean).join(" ")}>
      <header className="dg-asi-rule-head">
        <span className="dg-asi-rule-eyebrow">Optional rule</span>
        {asi.reassigned ? <span className="dg-asi-rule-badge">In use</span> : null}
      </header>
      <h4 className="dg-asi-rule-title">Reassign points</h4>
      <p className="dg-asi-rule-text">
        {asi.reassigned
          ? `Your ${points} go to the abilities you choose${cap}. ${spread ? `Now: ${spread}.` : "None are placed yet."}`
          : `Put these ${points} into any abilities instead${cap}.`}
      </p>
      <div className="dg-asi-rule-buttons">
        <button className="dg-sheet-button is-primary" onClick={choose}>
          {asi.reassigned ? "Move points" : "Choose abilities"}
        </button>
        {asi.reassigned ? (
          <button className="dg-sheet-button" onClick={() => change({ type: "reassign-abilities", owner, on: false })}>
            Use standard
          </button>
        ) : null}
      </div>
    </section>
  );
}

function list(items: string[], last: "and" | "or"): string {
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${last} ${items[items.length - 1]}`;
}

const WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

function count(n: number): string {
  return WORDS[n] ?? String(n);
}
