/**
 * Planned: the cards for levels still to come, which sit under the PLANNED divider.
 *
 * A planned card reads like a taken one — the same tree of features, the same
 * choices, what a pick brings and the choices it brings in turn — because it is
 * drawn from the character resolved as if the queue had been taken (`Projection`).
 * Only where its answers go differs: into the queue, through `ChoiceWriterContext`.
 */

import { useMemo, type ReactNode } from "react";
import { unverifiedNotes } from "../../../../core/content/provenance";
import { previewOf } from "../../../../core/content/preview";
import type { ContentIndex } from "../../../../core/content/index";
import {
  plannedFor,
  progressionKey,
  reorderProgression,
  setPlannedChoice,
  type ProgressionRef,
} from "../../../../core/resolver/levels";
import { resolve } from "../../../../core/resolver/resolve";
import type { PendingChoice, ResolvedCharacter } from "../../../../core/resolver/resolved";
import type { BuildFile, Element, HpChoice, InventoryFile, SpellsFile } from "../../../../core/types";
import type { CharacterStore } from "../../../character-store";
import { InfoRow } from "../detail";
import { inheritedFilterOf, sourceRefOf, upcomingStaged, type LevelEntryShape } from "../model";
import { useCardShown } from "../reorder/fold";
import { chosenSpec, usePicker, type PickerOption } from "../picker";
import { ChoiceRow, ChoiceWriterContext, type ChoiceWriter } from "../choice-row";
import type { ProgressionRow } from "../progression";
import { choicesByLevel, LevelBody } from "./levels";

/** The most levels a character can have, and so the furthest a projection reaches. */
const MAX_LEVEL = 20;

/** The character as if every planned level up to the twentieth had been taken, in the list's order. */
export interface Projection {
  character: ResolvedCharacter;
  /** Where each planned level sits in the projected build, by its progression key. */
  indexOf: Map<string, number>;
  /** The planned level at a projected build index. */
  refAt: (levelIndex: number) => ProgressionRef | undefined;
  /** The projected character's choices, by build level. */
  choices: Map<number, PendingChoice[]>;
}

/**
 * The character as if the Progression list had been taken from top to bottom: the
 * levels it has, then the queue and the look-ahead, up to level 20. Undefined when
 * there is nothing planned, or no class yet to plan levels of.
 */
export function projectProgression(
  index: ContentIndex,
  build: BuildFile,
  rows: ProgressionRow[],
  hp: (classId: string) => HpChoice,
  inventory?: InventoryFile,
  spells?: SpellsFile,
): Projection | undefined {
  if (!build.levels?.length) return undefined;
  const order = rows.flatMap((row): ProgressionRef[] =>
    row.kind !== "divider" && row.class && row.classLevel !== undefined ? [{ class: row.class, classLevel: row.classLevel }] : [],
  );
  const taken = Math.min(order.length, MAX_LEVEL);
  if (taken <= build.levels.length) return undefined;
  const projected = reorderProgression(build, order, taken, hp);
  const character = resolve({ content: index, build: projected, inventory, spells });
  return {
    character,
    indexOf: new Map(order.slice(0, taken).map((ref, i) => [progressionKey(ref), i])),
    refAt: (i) => (i >= build.levels.length && i < taken ? order[i] : undefined),
    choices: choicesByLevel(character),
  };
}

/** One planned level: what it grants and the picks queued for it. */
export function PlannedCard({
  store,
  classId,
  classLevel,
  character,
  displayNumber,
  projection,
  levelIndex,
}: {
  store: CharacterStore;
  classId: string;
  classLevel: number;
  character: ResolvedCharacter;
  /** Set mid-drag, once the card has been carried above the divider. */
  displayNumber?: number;
  /** The character with this level taken; absent past level 20, which the card then reads from the content alone. */
  projection?: Projection;
  /** This level's place in the projected build. */
  levelIndex?: number;
}): ReactNode {
  const index = store.index;
  const shown = useCardShown();
  const writer = useMemo<ChoiceWriter>(
    () => ({
      note: "planned, applies when you reach it",
      write: (choice, ids) => {
        // A choice brought by this level is answered at it; one with no level of its own
        // (a class's first level, multiclassed into) still belongs to the level that brought it.
        const ref = (choice.levelIndex !== undefined ? projection?.refAt(choice.levelIndex) : undefined) ?? {
          class: classId,
          classLevel,
        };
        store.mutateBuild((b) => setPlannedChoice(b, ref.class, ref.classLevel, choice.id, ids));
      },
    }),
    [projection, store, classId, classLevel],
  );
  if (!index) return null;

  const cls = index.get(classId) as (Element & { levels?: Record<string, LevelEntryShape> }) | undefined;
  const subclassId = character.classes.find((c) => c.id === classId)?.subclass?.id;
  const subclass = subclassId
    ? (index.get(subclassId) as (Element & { levels?: Record<string, LevelEntryShape> }) | undefined)
    : undefined;

  const entries = [cls?.levels?.[String(classLevel)], subclass?.levels?.[String(classLevel)]].filter(Boolean);

  return (
    <div className={displayNumber === undefined ? "dg-level-card is-planned" : "dg-level-card"}>
      <div className="dg-level-card-head">
        {displayNumber === undefined ? (
          <>
            <strong>
              {cls?.name ?? classId} {classLevel}
            </strong>
            <span className="dg-level-chip is-planned">planned</span>
          </>
        ) : (
          <>
            <strong>Level {displayNumber}</strong>
            <span className="dg-level-chip">
              {cls?.name ?? classId} {classLevel}
            </span>
          </>
        )}
      </div>
      {shown && projection && levelIndex !== undefined ? (
        <ChoiceWriterContext.Provider value={writer}>
          <ProjectedBody
            store={store}
            projection={projection}
            levelIndex={levelIndex}
            classId={classId}
            classLevel={classLevel}
          />
        </ChoiceWriterContext.Provider>
      ) : shown ? (
        entries.map((entry, i) => (
          <PlannedEntry key={i} entry={entry as LevelEntryShape} store={store} classId={classId} classLevel={classLevel} />
        ))
      ) : null}
      {shown && !projection && entries.length === 0 ? <p className="dg-muted">Nothing new at this level.</p> : null}
    </div>
  );
}

/** A planned level's body, from the projected character: a taken level's, answered into the queue. */
function ProjectedBody({
  store,
  projection,
  levelIndex,
  classId,
  classLevel,
}: {
  store: CharacterStore;
  projection: Projection;
  levelIndex: number;
  classId: string;
  classLevel: number;
}): ReactNode {
  const index = store.index;
  const nameOf = (id: string): string => index?.get(id)?.name ?? id;
  const choices = projection.choices.get(levelIndex) ?? [];
  const body = (
    <LevelBody
      store={store}
      character={projection.character}
      levelIndex={levelIndex}
      classId={classId}
      classLevel={classLevel}
      choices={choices}
      nameOf={nameOf}
      staged={false}
    />
  );
  const cls = index?.get(classId) as (Element & { levels?: Record<string, LevelEntryShape> }) | undefined;
  const subclassId = projection.character.classes.find((c) => c.id === classId)?.subclass?.id;
  const subclass = subclassId ? (index?.get(subclassId) as (Element & { levels?: Record<string, LevelEntryShape> }) | undefined) : undefined;
  const empty =
    choices.length === 0 &&
    ![cls, subclass].some((owner) => {
      const entry = owner?.levels?.[String(classLevel)];
      return entry && ((entry.grants?.length ?? 0) > 0 || (entry.choices?.length ?? 0) > 0);
    });
  return empty ? <p className="dg-muted">Nothing new at this level.</p> : body;
}

export function PlannedStaged({
  store,
  character,
  count,
}: {
  store: CharacterStore;
  character: ResolvedCharacter;
  count: number;
}): ReactNode {
  const index = store.index;
  const build = store.data.build;
  if (!index || !build) return null;

  const cards = upcomingStaged(character.elements, build.levels?.length ?? 0, count);
  if (cards.length === 0) return null;

  return (
    <>
      {cards.map(({ owner, level, entry }) => (
        <div className="dg-level-card is-planned" key={`${owner.id}-${level}`}>
          <div className="dg-level-card-head">
            <strong>
              {owner.name} · level {level}
            </strong>
            <span className="dg-level-chip is-planned">planned</span>
          </div>
          {(entry.grants ?? []).map((grant) => {
            const id = typeof grant === "string" ? grant : grant.id;
            const element = index.get(id);
            return (
              <InfoRow
                key={id}
                title={element?.name ?? id}
                subtitle="look ahead"
                text={typeof element?.text === "string" ? element.text : undefined}
                unverified={element ? unverifiedNotes(element) : undefined}
                className="dg-level-feature"
              />
            );
          })}
          {entry.text ? <p className="dg-muted">{entry.text}</p> : null}
        </div>
      ))}
    </>
  );
}

function PlannedEntry({
  entry,
  store,
  classId,
  classLevel,
}: {
  entry: LevelEntryShape;
  store: CharacterStore;
  classId: string;
  classLevel: number;
}): ReactNode {
  const index = store.index;
  const picker = usePicker();
  const build = store.data.build;
  if (!index || !build) return null;

  const planned = plannedFor(build, classId, classLevel);

  return (
    <>
      {(entry.grants ?? []).map((grant) => {
        const id = typeof grant === "string" ? grant : grant.id;
        const element = index.get(id);
        return (
          <InfoRow
            key={id}
            title={element?.name ?? id}
            subtitle="look ahead"
            text={typeof element?.text === "string" ? element.text : undefined}
            unverified={element ? unverifiedNotes(element) : undefined}
            className="dg-level-feature"
          />
        );
      })}

      {(entry.choices ?? []).map((choice) => {
        const chosen = planned?.choices[choice.id] ?? [];
        const options = index.query(choice.from).map((option): PickerOption => {
          const preview = previewOf(option, (id) => index.get(id));
          return {
            id: option.id,
            name: option.name,
            text: typeof option.text === "string" ? option.text : preview?.intro,
            preview,
            tag: index.abbreviation(option.source),
            source: sourceRefOf(index, option.source),
            unverified: unverifiedNotes(option),
          };
        });
        const picked = chosen.flatMap((id) => options.filter((o) => o.id === id).slice(0, 1));
        return (
          <ChoiceRow
            key={choice.id}
            label={choice.name ?? `Choose ${choice.count ?? 1}`}
            value={chosen.map((id) => index.get(id)?.name ?? id).join(", ") || undefined}
            empty={chosen.length === 0}
            reading={chosenSpec(choice.name ?? "Choice", picked)}
            onOpen={() =>
              picker({
                title: choice.name ?? "Choose",
                subtitle: "planned, applies when you reach it",
                options,
                defaultFilter: inheritedFilterOf(index, classId),
                selected: chosen,
                count: choice.count ?? 1,
                live: true,
                onCommit: (ids) =>
                  store.mutateBuild((b) => setPlannedChoice(b, classId, classLevel, choice.id, ids)),
                extra: chosen.length
                  ? {
                      label: "Clear",
                      onClick: () =>
                        store.mutateBuild((b) => setPlannedChoice(b, classId, classLevel, choice.id, [])),
                    }
                  : undefined,
              })
            }
          />
        );
      })}
    </>
  );
}
