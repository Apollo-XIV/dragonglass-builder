# Converting rules text to content

This guide explains how a feature's printed text becomes a dragonglass **element**. It
is written for both people and LLMs: a human reads it top to bottom once, a converter
reads the cues and the worked examples.

**The core rule: mechanise what maps cleanly and leave the rest as text.** The
converter never has to fail. A text-only element is always valid, always displayable,
and always better than a wrong mechanisation. When in doubt, put it in `text` and move
on.

Run `npm run validate -- <source-dir>` on everything you write. It is the same
validator the plugin runs on load, so if it passes, the plugin will load it.

> **`docs/schema.md` is the authority on the content format.** This guide teaches how
> to decide what a piece of book text should become; the schema reference defines what
> the fields mean. Where they disagree, the schema reference wins.

---

## 1. The shape of an element

Every piece of content is one JSON object:

```json
{
  "id": "srd:barbarian:rage",
  "kind": "class-feature",
  "name": "Rage",
  "source": "srd",
  "page": 48,
  "tags": ["barbarian-feature"],
  "text": "In battle, you fight with primal ferocity…"
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | Namespaced and human-readable: `<source>:<owner>:<thing>`. Lowercase, hyphens for spaces. |
| `kind` | yes | Must match a kind definition (see §2). |
| `name` | yes | As printed. |
| `source` | yes | The **sourcebook element's id**, not the repo name. Must be a loaded sourcebook or the element is rejected. |
| `text` | strongly recommended | The printed rules text, in markdown. The fallback for anything the parts can't express. |
| `tags` | no | What choices, filters and browsing key off. Get these right; they are how content finds content. |
| `page` | no | Shows as a badge: "SRD 48". |
| `requires` | no | Prerequisites. Only enforced when the builder's toggle is on. |

Then the optional **parts**: `grants`, `choices`, `modifiers`, `resources`, `actions`,
`effects`. A feature is a *container of independent parts*, because 5e often lumps
several separately triggered mechanics into one named feature. Split them; the engine
handles each on its own.

Anything prefixed `x-` is preserved and ignored, for experiments.

## 2. Kinds

`kind` must resolve to a kind definition. The built-in core source declares:

`species`, `species-trait`, `class`, `class-feature`, `subclass`, `subclass-feature`,
`background`, `background-feature`, `feat`, `feature`, `fighting-style`, `spell`,
`item`, `tool`, `language`, `skill`, `condition`.

Pick the most specific one that fits. `feature` is the generic fallback.

If a book introduces a genuinely new category of thing — psionic disciplines, say — the
source declares its own kind and the builder and sheet grow a tab for it with no plugin
changes:

```json
{
  "id": "ua:kind:psionic-discipline", "kind": "kind", "name": "Psionic Discipline",
  "source": "ua", "key": "psionic-discipline", "label": "Discipline",
  "plural": "Disciplines", "tab": "disciplines", "display": "card", "browsable": true
}
```

Legacy terminology is handled by aliases, not by rewriting content. The schema uses
current terms (`species`, not `race`); a kind definition lists `"aliases": ["race"]` and
content written as `race` loads as `species`.

## 3. Phrasing cues

These are the patterns worth learning. They cover most of a book.

| What the text says | What it usually is |
| --- | --- |
| "you gain proficiency in…" | a `modifier` with op `proficiency` (skills, saves) or `include` (tools, weapons, armour, languages) |
| "your speed increases by 10 feet" | `{ "target": "speed.walk", "op": "add", "value": 10 }` |
| "your walking speed is 30 feet" | op `base` — not `set`. See §5. |
| "you have resistance to fire damage" | `{ "target": "resistances", "op": "include", "value": ["fire"] }` |
| **"when"**, **"against"**, **"related to"**, "while…" | a **situational** modifier: add `when`. See §6. |
| "you have advantage on X" (unconditionally) | op `advantage` with no `when` |
| "you can use this feature N times" | a `resource` with a `recharge` |
| "you regain all expended uses when you finish a long rest" | `"recharge": [{ "on": "long-rest", "amount": "all" }]` |
| "you regain one expended use when you finish a short rest, and all when you finish a long rest" | `"recharge": [{ "on": "short-rest", "amount": 1 }, { "on": "long-rest", "amount": "all" }]` |
| "as an action/bonus action/reaction, you can…" | an `action` |
| "for 1 minute, you gain…" | an `effect` the action `applies` |
| "choose N from…" | a `choice` |
| "you learn the X spell" | `grants` the spell element's id |
| "you are immune to disease" | `{ "target": "conditionImmunities", "op": "include", "value": ["disease"] }` |
| everything else | `text`, or a `notes` on the nearest part |

## 4. Expressions

Numbers that scale are expressions, not hardcoded values.

- References: `@abilities.con.mod`, `@prof`, `@level` (character level), `@level(monk)`
  (class level), `@table(barbarian, rages)` (a class table column at the current level).
- Arithmetic `+ - * /` and `floor`, `ceil`, `round`, `abs`, `min`, `max`.
- Dice stay strings in standard notation and may contain references:
  `"2d6 + @abilities.str.mod"`.

Two habits worth keeping:

- **"a minimum of +1" means `max(1, …)`.** Aura of Protection is
  `"max(1, @abilities.cha.mod)"`, not `"@abilities.cha.mod"`.
- **Put spaces around operators.** `@prof - 1` subtracts; a hyphen directly before a
  letter is read as part of a path (`@skills.animal-handling`).

A table column is the clean way to express a per-level progression:

```json
"tables": {
  "lay-on-hands": [5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100]
}
```

Arrays are indexed by level, 1 first. `null` means "nothing at this level".

## 5. Stacking, and why `base` matters

Operations: `add`, `multiply`, `set`, `min` (a floor), `max` (a ceiling), `advantage`,
`disadvantage`, `include` (add to a set), `proficiency` (`half`/`proficient`/`expertise`),
and `base`.

**Every modifier carries a `key`**, `${target}.${op}`, with `.2`, `.3` for a repeat in the same
list: `{ "key": "speed.walk.add", "target": "speed.walk", "op": "add", "value": 10 }`. It is how a
patch names that modifier, so it is derived from what the modifier *is*, never its value, and the
validator requires it. Equipment lines carry one too. `docs/schema.md`, **Part keys**, has the rule;
the one-line snippets in this guide leave it out, the worked examples don't.

**"Your speed is doubled" is `multiply`.** It applies after the bonuses and before the
floor and ceiling, and rounds down. Use it only where the rule really is a multiple —
a flat increase is `add`.

**`base` candidates compete, and the highest wins.** This is how armour, Unarmored
Defense and Mage Armor coexist without any of them knowing about the others:

```json
{ "target": "ac", "op": "base", "value": "10 + @abilities.dex.mod + @abilities.con.mod" }
```

Unarmoured AC (10 + DEX) is itself a candidate, so a formula that comes out lower simply
loses. A shield is `add`, because a shield stacks with whatever you are wearing.

Use `set` only for "your speed *becomes* 0" style overrides. Prefer `base` for competing
formulas; prefer `add` for bonuses.

**Things that shouldn't stack with themselves share a `stackKey`.** Two sources of the
same named bonus → same `stackKey`, and the larger applies:

```json
{ "target": "ac", "op": "add", "value": 2, "stackKey": "shield-of-faith" }
```

Armour has typed sugar, so the dex formula need not be written by hand:

```json
"armor": { "base": 15, "dexMax": 2, "category": "medium", "stealthDisadvantage": true }
```

`dexMax: null` means no dex at all (heavy armour); omitting it means uncapped (light).

## 6. Situational modifiers

A modifier with `when` **never folds into the number**. It attaches to the stat as an
annotation, attributed to the element, and the sheet shows it in the tooltip. This is
deliberate: a sheet that silently adds "+1 AC while wearing armour" to a character who
isn't wearing armour is worse than one that tells you the condition.

```json
{
  "target": "saves.all",
  "op": "advantage",
  "when": { "text": "against poison", "context": "poison" }
}
```

- `when.text` is what the tooltip shows. Write it as a phrase that completes the stat:
  "against poison", "while wearing armour", "on History checks about stonework".
- `when.context` is an optional shared id. Modifiers sharing a context apply together,
  so the sheet can later offer one toggle for them. Use a stable, obvious slug.
- Every op works situationally, not just numbers. Stonecunning is a situational
  *proficiency* change (`"op": "proficiency", "value": "expertise"`); the Actor feat's
  impersonation benefit is situational advantage.

`saves.all`, `checks.all`, `skills.all`, `abilities.all.score` and
`spellcasting.all.dc` / `spellcasting.all.attack` fan out to every member of the family —
for the last one, the classes the character actually casts with, so an item that boosts
"your spell save DC" needs no idea which class that is. `attacks.all` is not a fan-out but
is still read when an attack is assembled. See `docs/schema.md`.

## 7. Resources, actions and effects

These three work together and are easiest to learn as a set.

- A **resource** is a pool: an id, a name, a `max` expression, and a `recharge` list of
  rules, each `{ "on": "long-rest", "amount": "all" }` (`on` is `short-rest`, `long-rest`,
  `dawn`, `dusk`, `turn` or `round`; `amount` is `"all"` or an expression). An empty list
  never recharges. "One use on a short rest, all on a long rest" is two rules.
  Use `unit` for pools counted in something other than uses ("hit points" for Lay on
  Hands). A resource id without a colon is namespaced by its element automatically.
- An **action** is something the player activates: an `activation`, an optional `cost`
  (a pool key mapped to an amount, or `{ "min": n, "max": m }` for a variable cost), an
  optional `applies` naming an effect, and optional `damage`, `range`, `save`.
  Cost keys resolve against the element's own resources first, then globally; use
  `slots.1`…`slots.9` for spell slots and `pact` for pact magic.
- An **effect** is a toggleable overlay of modifiers with a duration. The sheet records
  active effects in `state.5e` and the resolver applies their modifiers while they run.

A feature with "you can't do X while this is active" puts that in the effect's `notes`.
Restrictions are text; the engine does not police them.

### A spell's action, and what grows

A spell's action never has a `slots.N` cost: casting the spell spends the slot, and the sheet
chooses which. (Divine Smite, below, is a feature that spends a slot, which is different.) What
the spell does at higher levels is data on the action, with the `higherLevels` text kept beside
it as written. See **Spells at higher levels** in `docs/schema.md`.

- "The damage increases by 1d6 for each slot level above 3rd" is `"scaling": { "slot": { "damage": "1d6" } }`;
  "for every two slot levels" adds `"every": 2`. Healing is `heal` the same way.
- A cantrip's "2d10 at 5th level, 3d10 at 11th, 4d10 at 17th" is
  `"scaling": { "level": { "5": { "damage": "2d10" }, "11": { "damage": "3d10" }, "17": { "damage": "4d10" } } }`.
  A tier replaces the field; a slot step adds to it. A cantrip never has `slot`.
- Write **`count`** (with `countNoun`) when one cast makes the same roll several times: three
  darts, three rays, an extra beam. Write **`targets`** when the rules give a number of creatures:
  "one humanoid", "up to three creatures", "one additional creature for each slot level".
  Creatures in an area are neither, and nor is an attack repeated on later turns.
- Durations, areas, summoned stat blocks and "until dispelled" stay in `higherLevels`.
- An innate grant that casts "as a 2nd-level spell" says `"castAt": 2` rather than a note.

## 8. Choices

```json
{
  "id": "srd:paladin:fighting-style",
  "name": "Fighting Style",
  "count": 1,
  "from": { "kind": "fighting-style", "tags": ["paladin-fighting-style"] },
  "text": "You adopt a particular style of fighting as your specialty."
}
```

**Every criterion in `from` is a constraint, and they are combined with AND.**
`{ "kind": "skill", "ids": [...six] }` means those six skills, not every skill plus
those six. To offer options across kinds, list `ids` alone.

Options come from every loaded source, so homebrew carrying the right tag appears
automatically. That makes **tags the extension point**: when you convert a class, give
its choice points a tag named after the class (`paladin-fighting-style`,
`paladin-subclass`, `paladin-spell`), and tag every option with it.

A choice declared inside a class or subclass `levels` entry is answered at that level. A
choice declared on an element is answered once. Repeating the same choice id at levels
4, 8 and 12 is fine and correct — each level stores its own answer.

Choices that grant a proficiency are modelled as **self-granting option elements**: a
`tool` element carries the modifier that grants proficiency with itself. That is why
"choose an artisan's tool" needs no special code.

## 8a. Starting equipment

A class's or background's "Equipment" paragraph becomes structure, not prose, so the builder can offer it
and a class change can take it back. `docs/schema.md`, "Starting equipment", has the format; this is how to
transcribe it.

- **Keep the source's wording literal in `text`.** The structured part carries the mechanics; the paragraph
  stays as the book printed it, on the class or background and on each option.
- **The top-level choice** goes on the class's `levels."1"` entry (never any other level) or on the
  background itself. Its options are two `equipment-option` elements: the kit and the gold alternative.
  2014 says "alternatively, you may start with 5d4 × 10 gp"; 2024 says Option A (the kit and some gold)
  or Option B (gold only). Declare the `equipment-option` kind in the source (`kind: "kind"`, key
  `equipment-option`, untabbed, not browsable).
- **Each "(a) ... or (b) ..." group is a nested choice** on the kit option, whose options are one
  `equipment-option` per alternative. An alternative that is a fixed list carries `equipment`; one that is
  "any martial weapon" carries a nested choice instead.
- **A category is a choice of items with `to: "inventory"`** and a `from` that is an ordinary filter:
  `{ "kind": "item", "tags": ["martial-weapon"] }`, or `allTags` for "simple melee" (`simple-weapon` and
  `melee-weapon`, ANDed). Use `count: 2` with `repeatable: true` for "two martial weapons", which may be
  the same weapon. Options are items, so there is nothing to mint for them.
- **A fixed item is `{ "item": id, "quantity"? }`**, coins are `{ "currency": { "gp": 15 } }`, and gold
  is `{ "gold": { "dice": "5d4", "multiplier": 10 } }` for 2014's X × 10, or `{ "gold": { "multiplier": 50 } }`
  for a fixed amount. "A pouch containing 15 gp" is the pouch item and a separate currency line.
- **Mint what the SRD lacks.** Incense, vestments, a prayer wheel: if a line names something with no item
  element, add a minimal `gear` element to the source (`id`, `kind`, `name`, `source`, `tags: ["equipment"]`,
  `itemType: "gear"`) rather than leaving a dangling id. The validator warns on any equipment id that
  resolves to nothing.
- **Tag containers.** Bags, backpacks, chests, pouches, quivers, sacks, barrels and baskets carry the tag
  `container`, which is how the sheet knows what it can put things in.
- **Packs** are single items for now (a pack's contents cannot be expressed yet), so `Priest's Pack` stays
  one entry.
- **Check it** by resolving a build with each option chosen and reading the inventory:
  `tests/srd/starting-equipment.test.ts` is the pattern.

## 9. Classes and subclasses

```json
{
  "id": "srd:class:paladin", "kind": "class", "name": "Paladin", "source": "srd",
  "key": "paladin",
  "hitDie": "d10",
  "spellcasting": {
    "ability": "cha", "progression": "half", "type": "prepared",
    "list": "paladin-spell", "startsAt": 2
  },
  "tables": { "lay-on-hands": [5, 10, "…"] },
  "levels": {
    "1": { "grants": ["srd:paladin:divine-sense"], "modifiers": [], "choices": [] },
    "3": { "choices": [{ "id": "srd:paladin:sacred-oath", "count": 1,
                         "from": { "kind": "subclass", "tags": ["paladin-subclass"] } }] }
  }
}
```

- `key` is the short name `@level(x)` and `@table(x, col)` use. Defaults to the id's last
  segment.
- Level entries carry the same parts as elements, keyed by **class** level.
- The subclass is a choice at the level the class gains it, filtered by kind `subclass`
  and the class's subclass tag. Nothing else is needed; the resolver catches a subclass
  up to the class's current level automatically and applies its later features as the
  class levels.
- `progression` is `full`, `half`, `third`, `pact` or `none`. Multiclass slot totals
  derive from these; you never write a slot table.
- Starting proficiencies go in `levels["1"].modifiers`.

## 10. Levels 6–20 as text

Converting a class in two passes is a legitimate and recommended workflow: mechanise
levels 1–5 fully, and convert the rest as text-only elements that are still granted at
the right level. The sheet shows them with a "not mechanised" badge, and the character is
correct in everything except the automation. Come back to them later.

## 11. Worked examples

### A multi-part feature: Rage

One resource, one action, and one effect carrying several modifiers, plus a restriction
left as text.

```json
{
  "id": "srd:barbarian:rage", "kind": "class-feature", "name": "Rage", "source": "srd",
  "tags": ["barbarian-feature"],
  "text": "In battle, you fight with primal ferocity…",
  "resources": [
    { "id": "rages", "name": "Rages", "max": "@table(barbarian, rages)", "recharge": [{ "on": "long-rest", "amount": "all" }] }
  ],
  "actions": [
    { "id": "rage", "name": "Rage", "activation": "bonus-action", "cost": { "rages": 1 }, "applies": "raging" }
  ],
  "effects": [{
    "id": "raging", "name": "Raging", "duration": "1 minute",
    "modifiers": [
      { "key": "checks.str.advantage", "target": "checks.str", "op": "advantage" },
      { "key": "saves.str.advantage", "target": "saves.str", "op": "advantage" },
      { "key": "damage.weapon.melee.str.add", "target": "damage.weapon.melee.str", "op": "add", "value": "@table(barbarian, rage-damage)" },
      { "key": "resistances.include", "target": "resistances", "op": "include", "value": ["bludgeoning", "piercing", "slashing"] }
    ],
    "notes": "Can't cast spells or concentrate on them while raging."
  }]
}
```

### One resource, several actions: Ki

Three actions spending one pool, each its own button on the sheet.

```json
"resources": [{ "id": "ki", "name": "Ki", "max": "@level(monk)", "recharge": [{ "on": "short-rest", "amount": "all" }] }],
"actions": [
  { "id": "flurry", "name": "Flurry of Blows", "activation": "bonus-action", "cost": { "ki": 1 } },
  { "id": "patient-defense", "name": "Patient Defense", "activation": "bonus-action", "cost": { "ki": 1 } },
  { "id": "step-of-the-wind", "name": "Step of the Wind", "activation": "bonus-action", "cost": { "ki": 1 } }
]
```

A Mystic-style variable cost is `{ "psi": { "min": 2, "max": 7 } }`.

### Situational modifiers: Dwarven Resilience and Stonecunning

```json
"modifiers": [
  { "key": "saves.all.advantage", "target": "saves.all", "op": "advantage", "when": { "text": "against poison", "context": "poison" } },
  { "key": "resistances.include", "target": "resistances", "op": "include", "value": ["poison"] }
]
```

```json
"modifiers": [
  { "key": "skills.history.proficiency", "target": "skills.history", "op": "proficiency", "value": "expertise",
    "when": { "text": "on History checks related to the origin of stonework", "context": "stonecunning" } }
]
```

Note the split in the first one: the resistance is unconditional and folds in; the
advantage is conditional and becomes an annotation. One sentence, two parts.

### An action that costs a spell slot: Divine Smite

"Expend a spell slot of any level" has no single representation, so give the player one
button per slot level. It reads better on the sheet than a dropdown would.

```json
"actions": [
  { "id": "smite-1", "name": "Divine Smite (1st-level slot)", "activation": "free",
    "cost": { "slots.1": 1 }, "damage": "2d8", "damageType": "radiant" },
  { "id": "smite-2", "name": "Divine Smite (2nd-level slot)", "activation": "free",
    "cost": { "slots.2": 1 }, "damage": "3d8", "damageType": "radiant" }
],
"notes": "Add 1d8 against undead and fiends, to a maximum of 6d8."
```

The undead rider stays in `notes`: it depends on the target, which the engine has no
model of.

### A text-only feature

Perfectly valid, and the right answer more often than you'd think.

```json
{
  "id": "srd:fighting-style:great-weapon-fighting",
  "kind": "fighting-style",
  "name": "Great Weapon Fighting",
  "source": "srd",
  "page": 23,
  "tags": ["paladin-fighting-style", "fighter-fighting-style"],
  "text": "When you roll a 1 or 2 on a damage die for an attack you make with a melee weapon that you are wielding with two hands, you can reroll the die and must use the new roll…"
}
```

Rerolling dice is not something the sheet models, so there is nothing to mechanise. The
player reads it and applies it.

## 12. Source layout

```
my-source/
  dragonglass.json     # the manifest: format, id, name, sourcebooks, shipped patches
  content/
    sourcebook.json    # the sourcebook element: abbreviation, version, license, attribution
    species/…          # folder structure under content/ is free
    classes/…
  patches/             # optional: shipped .5epatch files, maintained by hand
```

**The manifest is `dragonglass.json`** (it replaced `source.json`, and there is no fallback to the
old name):

```json
{
  "format": "dragonglass-source",
  "schemaVersion": 2,
  "id": "srd",
  "name": "System Reference Document 5.1",
  "description": "The 2014 SRD, converted.",
  "sourcebooks": ["srd"],
  "patches": [
    { "file": "patches/errata.5epatch", "name": "Errata", "locked": true }
  ]
}
```

- `format` must be `dragonglass-source`. A `dragonglass.json` without it is ignored with a warning,
  so another project's file of the same name is never mistaken for a source.
- `schemaVersion` is `2`. Another version is read anyway, with a warning.
- `id` is the source's **identity**: it may not contain `#` or `/`, and a manifest without one is
  refused. `name` is what the plugin shows everywhere (absent, the id is shown, with a warning).
  `description` is optional.
- `sourcebooks` lists the sourcebook element ids the source provides, for display before loading.
- `patches` lists the patches the source ships, in apply order: `file`, `name`, and optionally
  `description`, `default`, `locked` and `group`. `docs/patches.md` defines them.
- `content/` is optional. A source with only patches is a valid patch pack.

**A location may hold several sources, and they are found, not configured.** The user adds a
location (a GitHub repo, a vault folder, a local path, a zip) and the plugin runs discovery over it:
every folder holding a `dragonglass.json` is a source, and claims its whole subtree, so a manifest
nested inside another source's folder is ignored with a warning. Folders starting with `.` and
`node_modules` are skipped, and manifests are looked for at most six folders deep. A repository with
`srd/` and `srd24/`, each with its own manifest and `content/`, offers both from its URL alone, with
one pin and one login for the location; nobody types a folder. Two manifests in one location with
the same `id` can't both be sources: the second is ignored with a warning.

A source is identified by its location and manifest id (`github:owner/repo#srd`), never its folder,
so moving a source to another folder in its repo loses nobody's settings. **Keep the `id` stable**:
changing it makes it a different source, and every toggle and character that named the old one
loses it.

**Shipped patches live in `patches/` and are maintained by hand.** The converter regenerates
`content/` and the manifest, but never writes into `patches/` or deletes it. When it regenerates the
manifest it carries the existing `patches` list over, adds an entry (on by default) for a new file
in `patches/`, and drops an entry whose file is gone. That is what lets a human fix to converted
content survive the next conversion: write it as an op against the entity id, with a `base`, and if
the upstream text it fixed changes, validation reports it stale for review instead of the fix being
silently lost. Validate with the patches applied (section 13).

Every `.json` file under `content/` is loaded. A file holds one element or an array of
them. Group however you like; the loader does not care.

The sourcebook element's **`id` is what every element's `source` field must equal**:

```json
{
  "id": "srd", "kind": "sourcebook", "name": "System Reference Document 5.1",
  "source": "srd", "abbreviation": "SRD", "version": "5.1",
  "license": "CC-BY-4.0", "attribution": "…"
}
```

Attribution is not optional for licensed content. The plugin shows the notice for every
loaded sourcebook in one place; it can only do that if you fill the field in.

## 13. Checklist

Before you call a conversion done:

- [ ] `npm run validate -- <source-dir> --strict` passes. It finds every source under the directory
      and applies their shipped patches: an `orphan-op` there is an error, and a `stale-op` is for a
      human to review (`docs/patches.md`, **Checking a patch**).
- [ ] Every modifier and equipment line has its `key`, derived from what names it
      (`docs/schema.md`, **Part keys**).
- [ ] Every element's `source` is the sourcebook's id.
- [ ] Every grant and choice id resolves (the validator checks this).
- [ ] Choice points carry a class-named tag, and every option carries it too.
- [ ] Starting equipment is structured (section 8a), on level 1 only, with every item id resolving.
- [ ] Scaling numbers are expressions or table columns, not hardcoded.
- [ ] A spell's higher-level dice, healing, counts and targets are `scaling` (section 7), and no
      spell action names a slot in its `cost`.
- [ ] "Minimum +1" wording became `max(1, …)`.
- [ ] Every conditional benefit has a `when`, and every `when` has readable `text`.
- [ ] Competing AC and speed formulas use `base`, bonuses use `add`.
- [ ] Anything not mechanised is in `text` or a part's `notes` — not dropped.
- [ ] Resolve a test character and read the sheet. Numbers on a sheet catch mistakes
      that a validator cannot.
