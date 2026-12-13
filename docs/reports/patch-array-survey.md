# Patch array survey

Every array nested in an element, across `content/core`, `content/srd` and the three output repos
(`dragonglass-source-5e-srd-5.1`, `-5e-srd-5.2`, `-5e-all`), as of the sources rework (W2). It
backs the table in `src/core/patch/array-modes.ts` (spec §3.3). Patterns drop array brackets and
write a level number as `N`; `levels.N.x` is classified as `x`, since a level entry carries the
element's own parts.

The survey walked each element and recorded every array's path, whether its items were scalars
or objects, and whether the objects carried `id` or `key`. Modifiers and equipment show no `key`
here because the survey ran before W1 added them.

## Classification

| Path (and `levels.N.` form) | Items | Mode | Why |
| --- | --- | --- | --- |
| `actions`, `effects`, `choices`, `resources` | objects with `id` | keyed by `id` | spec |
| `modifiers`, `effects[].modifiers` | objects (`key` from W1) | keyed by `key` | spec |
| `equipment` | objects (`key` from W1) | keyed by `key` | spec |
| `tags`, `aliases` | strings | set-like | spec |
| `grants` | strings, and some `{ id, mode }` objects | set-like, by id | see below |
| `choices[].from.tags`, `.allTags`, `.ids` | strings | set-like | spec |
| `choices[].from.kind` | strings | set-like | **not in spec**; a list of kinds, order-free |
| `weapon.properties` | strings | set-like | spec |
| `primaryAbility` | ability strings | set-like | **not in spec**; "str or dex", order-free |
| `requires.all`, `multiclassRequires.all` | predicate objects | atomic | spec |
| `requires.any`, `multiclassRequires.any`, `requires.*[].not/.all` | predicate objects | atomic | **not in spec**; no identity |
| `resources[].recharge`, `charges.recharge` | objects | atomic | spec (charges by analogy) |
| `innateSpells`, `innateSpells[].recharge` | objects without `id` | atomic | **not in spec**; no identity |
| `spellListAdditions` (+ `.spells`, `.fromClasses`) | objects without `id` | atomic | **not in spec**; no identity |
| `contents` (items) | `{ item, quantity }` | atomic | **not in spec**; no identity |
| `spellcasting.extra` (+ `.spellLevels`) | objects | atomic | **not in spec**; no identity |
| `choices[].from.anyOf` (+ its `.tags`, `.ids`) | filter objects | atomic | **not in spec**; no identity |
| `modifiers[].value` | strings (an `include` modifier's list) | atomic | it's a modifier's value, patched whole |
| `tables.*` | numbers and strings by level | atomic | positional, with duplicates |
| `x-multiclass-proficiencies.*` and any `x-` field | mixed | atomic | extensions are unknown arrays |

Anything not listed is atomic. A path can't index into a set-like or atomic array.

**Grants.** A member's identity is its id: a bare string is its own, an object its `id`. So
`exclude: ["srd:spell:light"]` removes `{ "id": "srd:spell:light", "mode": "learned" }`, and
`include` won't add a second grant of something already granted. Changing a grant's `mode`
keeps its identity, so `diff` writes that as a `set` of the whole array. The same identity rule
is used by every set-like array; for plain strings it is just equality.

## Leaf objects

`actions[].cost` maps are keyed by pool (`{ "slots.1": 1 }`), and pool keys contain `.`, which a
path can't name. A `cost` is therefore patched whole: a path may end at `…cost` but never go
inside it (`LEAF_OBJECTS` in `array-modes.ts`), and `diff` always sets it whole. W1's validator
exempts `cost` maps from the no-`.`-in-keys rule for the same reason. No other object key in any
of the five sources contains `.`, `[` or `]`; `diff` would fall back to setting the enclosing
object whole if one appeared.
