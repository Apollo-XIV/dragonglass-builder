# Spell scaling

3 Dec 2026

## Why this spec exists

A spell's higher-level behaviour is prose today. `higherLevels` is shown in the spell's
reading (`content/facts.ts`, `sheet-panels.tsx`) and read by nothing else, so:

- **Cantrips are wrong past level 4.** The converter takes the first tier of a cantrip's
  progression (`scalingDamage` in `../dragonglass-5etools-converter/src/convert/spells.ts`)
  and drops the rest. Fire Bolt rolls 1d10 on a level 17 sheet.
- **A spell is never cast above its level on purpose.** `slotFor` (`core/state/cast.ts`) picks
  the lowest open slot and the sheet spends it; there is no way to choose a 5th-level slot
  for Fireball, and nothing would roll 10d6 if there were.
- **Dice notation cannot scale.** `checkDice` allows only literal `NdM` counts, so neither
  "8d6, plus 1d6 per slot level above 3rd" nor "1d10, 2d10 at 5th level" can be written.
- **Some content hard-codes the slot.** Seven spell actions in `content/srd` carry
  `cost: { "slots.1": 1 }` (or `slots.3`), which fixes the level they are cast at.
- **An innate spell has no cast level.** The Tiefling's "cast Hellish Rebuke as a 2nd-level
  spell" is a note.

This spec adds the data for all of it, the engine that reads it, a slot choice on the sheet,
and the converter and LLM work that fills it in. Every change is additive: existing content
keeps validating and resolving as it does today.

### What the source data holds

Counts from the full 2014 + 2024 5etools corpus (969 spells):

| | Spells | Structured in 5etools? |
| --- | --- | --- |
| Cantrips | 80 | 41 carry `scalingLevelDice`, the whole table: `{ "1": "1d10", "5": "2d10", ... }`. Toll the Dead has two tables. |
| Leveled spells with higher-level text | 334 | 157 carry `{@scaledamage 8d6\|3-9\|1d6}` or `{@scaledice 1d8\|1-9\|1d8}` in `entriesHigherLevel`: base, slot range, step. |
| The rest | ~177 leveled, ~39 cantrips | Prose: extra darts, rays, beams and targets; flat amounts (Heal's +10); durations (Hex, Dominate). |

The structured half is converted deterministically. The prose half goes to the LLM pass,
which is planned anyway, so the vocabulary below should land before it runs.

### Order of work

| # | Change | Size |
| --- | --- | --- |
| 1 | `scaling`, `count`, `countNoun`, `targets` on an action; the resolver; the dice merge | a day |
| 2 | `castAt` on an innate spell | an hour |
| 3 | Choosing the slot on the sheet; the scaled reading | a day |
| 4 | Converter: the structured half | half a day |
| 5 | LLM contract and judge; the pass | half a day, then the run |

1 alone fixes cantrip damage on every sheet. 4 and 5 need 1 and 2 merged first.

---

## 1. Scaling on an action

### The change

Four optional fields on `ActionDef` (`src/core/types.ts`):

```ts
export interface ActionDef {
  // ...existing fields
  /**
   * How many times the action's roll is applied by one use: Magic Missile's three darts,
   * Scorching Ray's three rays, Eldritch Blast's beams. Omitted means once. Each is the
   * same roll made again — a separate attack, a separate damage roll — not more creatures
   * caught in one roll's area.
   */
  count?: number;
  /** What one of `count` is called, singular: "dart", "ray", "beam", "meteor". */
  countNoun?: string;
  /**
   * How many creatures one use can affect, where the rules give a number: Hold Person's
   * one humanoid, Bane's three creatures. Display only. `target` stays the free-text
   * description ("a creature you can see within range").
   */
  targets?: number;
  /** How the fields above, and `damage` and `heal`, grow. See `ActionScaling`. */
  scaling?: ActionScaling;
}

/** The fields a step of scaling may change. */
export interface ScaledFields {
  damage?: string;
  heal?: string;
  count?: number;
  targets?: number;
}

export interface ActionScaling {
  /**
   * Cast with a higher slot: these are **added** once for every `every` slot levels above
   * the spell's own level (default 1). Fireball: `{ damage: "1d6" }`. Spiritual Weapon:
   * `{ damage: "1d8", every: 2 }`. Magic Missile: `{ count: 1 }`.
   */
  slot?: ScaledFields & { every?: number };
  /**
   * By character level: each key is a character level, and from it on its fields
   * **replace** the action's own. Fire Bolt: `{ "5": { damage: "2d10" }, "11": ... }`.
   * Below the lowest key the action's own fields apply.
   */
  level?: Record<string, ScaledFields>;
}
```

`count` versus `targets` is the one distinction to hold on to, because the sheet will treat
them differently later. `count` is how many times a player presses the same damage button
for one cast, and a future badge on that button counts it down. `targets` is information
and is never spent. A spell that says "one additional ray" scales `count`; one that says
"one additional creature" scales `targets`. Something repeated over the spell's duration
("you can repeat the attack on each of your turns": Spiritual Weapon, Witch Bolt) is
neither: it stays as text.

Examples:

```json
{ "id": "cast", "name": "Fireball", "activation": "action", "damage": "8d6", "damageType": "fire",
  "save": { "ability": "dex" },
  "scaling": { "slot": { "damage": "1d6" } } }

{ "id": "cast", "name": "Fire Bolt", "activation": "action", "damage": "1d10", "damageType": "fire",
  "attack": { "type": "ranged-spell" },
  "scaling": { "level": { "5": { "damage": "2d10" }, "11": { "damage": "3d10" }, "17": { "damage": "4d10" } } } }

{ "id": "beam", "name": "Eldritch Blast", "activation": "action", "damage": "1d10", "damageType": "force",
  "attack": { "type": "ranged-spell" }, "count": 1, "countNoun": "beam",
  "scaling": { "level": { "5": { "count": 2 }, "11": { "count": 3 }, "17": { "count": 4 } } } }

{ "id": "dart", "name": "Magic Missile", "activation": "action", "damage": "1d4 + 1", "damageType": "force",
  "count": 3, "countNoun": "dart",
  "scaling": { "slot": { "count": 1 } } }

{ "id": "cast", "name": "Cure Wounds", "activation": "action", "heal": "1d8 + @spellcasting.mod",
  "targets": 1,
  "scaling": { "slot": { "heal": "1d8" } } }

{ "id": "cast", "name": "Hold Person", "activation": "action", "save": { "ability": "wis" },
  "targets": 1,
  "scaling": { "slot": { "targets": 1 } } }
```

`count` stands without `scaling`: Magic Missile is three darts at 1st level whether or not
anything grows. An action with only `targets` or `count` and nothing to roll is fine; Hold
Person's button is its save.

### Which level

- **`level` reads character level** (`@level`), never a class level, because that is the
  cantrip rule. It applies to any action, not only a spell's: a feature that grows at
  character levels 5, 11 and 17 can use it.
- **`slot` applies only to an action on a spell element**, and reads the level the spell is
  cast at. Elsewhere it is ignored with a warning.
- **Pact magic** casts at the pact slot's level, so a warlock's Hex is scaled by it.
- **An innate cast** uses `castAt` (section 2) where the grant gives one, else the spell's
  own level.

### The dice merge

Slot scaling adds notation to notation, so core needs one helper, in `src/core/dice.ts`:

```ts
/** `base` plus `step` taken `times` times, like terms merged: ("8d6", "1d6", 2) → "10d6". */
export function addDice(base: string, step: string, times: number): string;
```

It works on resolved notation (references already substituted), merges dice of the same
size and flat numbers, and keeps term order: `"1d8 + 3"` plus `"1d8"` once is `"2d8 + 3"`;
`"70"` plus `"10"` three times is `"100"`. A step whose die is not in the base is appended:
`"2d8"` plus `"1d6"` is `"2d8 + 1d6"`. Tested in `tests/expr`.

### Resolved shape

`ResolvedAction` (`src/core/resolver/resolved.ts`) gains:

```ts
/** `count`, `countNoun` and `targets` at the character's level and the spell's own slot. */
count?: number;
countNoun?: string;
targets?: number;
/**
 * The action at each slot level it can be cast with, from the spell's own up to 9th, for
 * a spell action that has `scaling.slot`. Each entry is the whole action's scaled fields,
 * resolved: `{ level: 4, damage: "9d6" }`. Absent otherwise. The sheet shows only the levels
 * the character has slots for; the reading shows the step.
 */
atSlot?: ResolvedScaled[];
/** The `level` tiers, resolved, for the reading's progression. */
levelTiers?: ResolvedScaled[];

interface ResolvedScaled {
  /** Slot level for `atSlot`, character level for `levelTiers`. */
  level: number;
  damage?: string;
  heal?: string;
  count?: number;
  targets?: number;
}
```

In `resolveActionParts` (`resolve.ts`): pick the `level` tier for the character's level and
lay its fields over the definition's before anything is substituted, so `damageResolved`,
`healResolved`, `count` and `targets` are simply right and nothing downstream changes. Then,
for a spell action with `scaling.slot`, build `atSlot` from the tiered, substituted fields
with `addDice` and integer addition. `@spent` stays deferred as it does today.

### Validation

In `validateAction` (`src/core/content/validate.ts`), all warnings, since degradation is a
feature:

- `count` and `targets` positive integers; `countNoun` without `count` is fine.
- `scaling.slot.every` a positive integer; `scaling.slot` on an action that is not on a
  spell, or on a cantrip: ignored, with a warning.
- `scaling.level` keys integers 1–20; each tier's `damage` and `heal` pass `checkDice`.
- A scaled field the action does not have (a `slot.damage` on an action with no `damage`):
  a warning, and the step is applied to nothing.
- A `slots.N` key in a spell action's `cost`: a warning, `spell-action-slot-cost`. The cast
  spends the slot; the action should not name one. Remove the seven in `content/srd`.

### Export and docs

- `src/core/export/schema.ts`: the new resolved fields; then `npm run export:schema`. The
  Foundry module reads the export, so tell it.
- `docs/schema.md`: the `actions` part's field table gains the four fields, and a
  subsection "Spells at higher levels" with the Fireball, Fire Bolt and Magic Missile
  examples and the `count` / `targets` distinction.
- `docs/conversion-guide.md`: when to write `count` and `targets`, and that `higherLevels`
  stays as text beside the data.

### Acceptance

- `tests/expr`: `addDice` merges, appends a new die size, handles flat numbers and `times`
  of 0.
- `tests/resolver`: Fire Bolt resolves `damageResolved` `1d10` at level 4, `2d10` at 5,
  `4d10` at 17. A tier starting at 5 (True Strike's extra damage) leaves the action's own
  fields below it.
- Fireball on a wizard 9 resolves `atSlot` 3–9 as `8d6`…`14d6`. Spiritual Weapon's
  `every: 2` gives `1d8 + 3` at 2nd and 3rd, `2d8 + 3` at 4th.
- Magic Missile resolves `count: 3`, and `atSlot` level 3 has `count: 5`. Eldritch Blast
  at character level 11 resolves `count: 3`.
- Hold Person's `atSlot` level 4 has `targets: 3`.
- Cure Wounds with Wis 16: `healResolved` `1d8 + 3`, `atSlot` level 2 `2d8 + 3`.
- A spell action with `cost: { "slots.1": 1 }` warns `spell-action-slot-cost`.
- `content/srd` spells converted by hand (below) and `tests/srd` asserting a cantrip at
  level 5 and an upcast leveled spell.

---

## 2. Cast level on an innate spell

`InnateSpellDef` gains:

```ts
/**
 * The slot level the spell is cast at, where the grant fixes one: Hellish Rebuke "as a
 * 2nd-level spell". Omitted means the spell's own level. Scales the spell's actions as a
 * slot of that level would.
 */
castAt?: number;
```

The resolved `innate[]` entry carries `castAt`, and the spell's actions read their
`atSlot` entry for it when cast innately. Validation: an integer from the spell's level to
9; lower is a warning and ignored.

The converter already reads 5etools' `hellish rebuke#2` into the note "Cast at 2nd
level." (`additional-spells.ts`); it writes `castAt: 2` instead.

### Acceptance

- A Tiefling's innate Hellish Rebuke with `castAt: 2` shows `3d10`, not `2d10`.
- `castAt: 1` on a 2nd-level spell warns and is ignored.

---

## 3. The sheet

### Choosing a slot

`core/state/cast.ts` gains a list beside `slotFor`:

```ts
/** Every slot the spell can be cast with now, lowest first; pact slots marked. */
export function castableSlots(casting, spellLevel: number): SlotChoice[];
```

`slotFor` stays as the default, and the gestures stay as they are:

- **Tap / click** casts with `slotFor`'s slot, exactly as now. The toast names the slot
  ("Level 4 slot spent · 1 left"), and the damage in it is that level's.
- **Hold / right-click** opens the spell's detail sheet, which gains a slot stepper when
  `castableSlots` has more than one level: each step shows the level, the slots left at it,
  and the action's damage, heal, count and targets at that level, from `atSlot`. Cast in
  the sheet spends the chosen slot through the same `spend` event. A pact caster's spells
  have one level and no stepper.

Nothing changes in `fold.ts`: an upcast is still one `spend` of `slots.N` or `pact`.

The stepper is in the shared detail body, so both layouts get it: narrow's hold sheet and
desktop's docked side panel draw the same component. Per `CLAUDE.md`, anything it shows
while the sheet stays open reads from the store, since slots change under it.

### Reading

The spell's facts (`content/facts.ts`, read by the sheet and the builder's picker) gain one
line per scaled action, from the resolved fields:

- Slot scaling: "8d6 fire · +1d6 per slot level above 3rd", "3 darts · +1 per slot level".
- Level scaling: "2d10 fire · 3d10 at 11th, 4d10 at 17th", with the current tier first.
- `targets`: "1 creature · +1 per slot level above 2nd".

Each thing is said once. A spell with structured scaling shows the line in place of its
`higherLevels` prose; where the detail sheet draws the slot stepper, the stepper replaces the
slot lines too, since each step says what the spell does at that level. The prose is shown
only for a spell with no `scaling` at all (Hex's duration). The cost: prose that says more than
a partial `scaling` (a damage step and a longer duration, say) loses the rest, so a converter
should write all of a spell's scaling or none of it.
The spell row's damage pill shows the action at the spell's own level and current tier,
which for a cantrip is now right.

### Not this round

- A **badge on the damage button** counting down `count` after a cast. The data is there
  for it (`count` and `atSlot[].count`), but the behaviour is undecided: how long the count
  lives, whether it survives a refresh, how Melf's Minute Meteors' turns-long count reads.
- Remembering the last cast level for the row's damage pill.
- Durations that change with the slot (Hex, Dominate Monster). Text.

### Acceptance

- `tests/ui.test.tsx`: a wizard 5's Fireball detail renders the stepper with levels 3 and
  4 (no 5th-level slot) and `8d6` / `9d6`; a warlock's has no stepper.
- `castableSlots` tested in `tests/state` with regular and pact slots, and with a level
  spent out.
- A visual check of the stepper in both layouts (`docs/visual-testing.md`).

---

## 4. Converter: the structured half

In `../dragonglass-5etools-converter`:

- **`scalingLevelDice` → `scaling.level`** (41 cantrips). `scalingDamage` keeps choosing
  the base (tier 1); the remaining tiers become `level` entries on the action that carries
  that damage. Two tables (Toll the Dead) go to the actions whose damage matches each
  table's first tier; a table with no tier 1 (True Strike) goes to the action its label's
  damage type matches. A table no action matches goes to the worklist.
- **`{@scaledamage base|range|step}` and `{@scaledice base|range|step}` → `scaling.slot`**
  (157 spells). The step attaches to the action whose `damage` (scaledamage) or `heal` or
  `damage` (scaledice) contains `base`'s dice. The range's first level is the spell's own;
  `3-9` is `every: 1`, `2,4,6,8` is `every: 2`, any uneven list goes to the worklist. A tag
  no action matches goes to the worklist.
- **`#N` cast level → `castAt`** in `additional-spells.ts`, in place of the note.
- **Drop slot costs** from spell actions, if the converter writes any.
- `higherLevels` keeps its rendered text in the data; the reading shows it only when the
  spell has no `scaling` (see Reading).

Every remaining spell with `entriesHigherLevel` and no `scaling`, and every cantrip with no
`scalingLevelDice` whose text says "when you reach 5th level", goes to the worklist for the
LLM pass. Then regenerate `dragonglass-source-5e-srd-5.1` and `-5.2`.

### Acceptance

- Fireball, Spiritual Weapon (`every: 2`), Cure Wounds (`heal`), Fire Bolt, Toll the Dead
  (two tables) and True Strike (no tier 1) convert as in section 1's examples.
- The converted sources validate `--strict` in this repo.

---

## 5. LLM pass

`prompts/llm/_contract.md` gains the vocabulary: `count`, `countNoun`, `targets`,
`scaling.slot` (with `every`), `scaling.level`, and `castAt`, with these rules:

- `count` is how many times the same roll is applied by one cast (darts, rays, beams,
  meteors). It is never creatures in an area, and never a repeat on later turns.
- `targets` is a number of creatures the rules name ("up to three creatures", "one
  additional creature for each slot level"). Not "each creature in the area".
- `slot` adds; `level` replaces. A cantrip never has `slot`; a leveled spell never
  `level`.
- What the fields cannot hold (durations, areas, stat-block levels, "until dispelled")
  stays in `higherLevels`, and the model declines it.

The judge (`src/llm/apply.ts`) checks:

- `count`, `targets`, `every` and `castAt` positive integers; `level` keys 1–20, ascending
  values.
- A `slot` or `level` damage or heal step uses a die size present in the action's own
  field, unless the action has none (True Strike's added damage).
- `slot` only on a leveled spell, `level` only on a cantrip or a feature.
- `count` only where the action has `damage`, `heal` or `attack`: something to repeat.

Expected yield, from the prose half: Magic Missile, Scorching Ray, Eldritch Blast, Melf's
Minute Meteors and Tiny Servant for `count`; Charm Person, Hold Person, Bane, Command, Fly,
Blindness/Deafness for `targets`; Heal and the other flat amounts for `slot.heal`. Durations
(Hex, Geas, Dominate) and summon stat blocks decline.

---

## Hand conversion of `content/srd`

The SRD slice in this repo is converted by hand and backs `tests/srd`. With section 1
merged: add `scaling.level` to its damaging cantrips, `scaling.slot` to its leveled spells
whose higher-level text adds dice or healing, `count` to Magic Missile and Scorching Ray
(Scorching Ray's action becomes `ray`, `count: 3`, not "one ray" in its name), `count` and
tiers to Eldritch Blast, and drop the seven `slots.N` costs. Give Cure Wounds, Hold Person
and Spiritual Weapon the actions they lack, now that the fields can say what they do. False
Life's temporary hit points have no field and stay text.

## Not changing

- **Expressions in dice counts** (`(@slot + 5)d6`). Structured scaling reads and displays
  better, and it maps one to one onto the source data.
- **Temporary hit points as an action field.** False Life and similar stay text.
- **Area size by slot** (Create or Destroy Water's cube). Text.
