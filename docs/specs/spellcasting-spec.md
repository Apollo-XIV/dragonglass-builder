# Spellcasting: learning, preparing and casting

Status: **built** on branch `spellcasting-overhaul`, steps 1 to 5 of section 8. Where the build
differs from the text below:

- The room per spell level is a row in the picker's header ("Room I 6 · II 2") rather than a
  suffix on the Level facet's chips, and `room(n)` is the least room at any level up to `n` (adding
  a 3rd-level spell needs room at 1st and 2nd as well), not `reach(n) − held(≥ n)` alone.
- `spell-reach-exceeded` is raised only for spell levels the class can learn; a spell above the
  ceiling is `spell-level-too-high`, said once, on its own row.
- Under enforcement, a saved leveled spell cannot be let go of without a swap (a book never lets
  go); cantrips are not held to this, since nothing yet says which classes swap them.
- `swap.cantrips` is in the schema but the converter does not write it yet (5etools carries it
  only in prose), and the prepare sheet has no Cantrips group.
- The sheet's unprepared spells fold under "Not prepared" rather than "Spellbook", since a
  Cleric's are not in a book.

This spec covers how a character learns spells in the builder, prepares them on the sheet,
and how the plugin works out what a character may still learn. It builds on
`docs/plans/spell-limits.md` (the caps, which are done) and takes the item picker and the
inventory work as its model for look and feel. Where it touches the schema it will be folded
into `docs/schema.md`; the rest of the design stays here.

## 1. What is wrong today

Found by reading the code and running the plugin (desktop, a Wizard 4 / Warlock 2 / Fighter 1
with a dozen spells).

**Builder, Spells section**
- The list is flat and ungrouped. Cantrips from two classes run together, and a spell does not
  say which class it belongs to. Rows say only "Level 1".
- The counts are one line of muted text ("Wizard: 3/4 cantrips · 6/12 spells in the book · up
  to level 2"). It is the most important information on the page and the least visible.
- The picker is the old choice picker, drawn **inline at the bottom of the section** (the
  `dg-picker-inline` slot), while Equipment's picker opens in the side panel. Its rows are a name
  and a source tag: no school, casting time, range, components, concentration or ritual, which
  are exactly what you choose a spell by. There is no filter by school or damage type.
- A spell above the class's ceiling is flagged only inside the picker. Darkness, a level 2 spell
  held by a Warlock whose pact slots are level 1, sits in the list with no mark on it.
- Two buttons per class ("Add Wizard spells", "Add extra Wizard spells") repeated down the page.
  Extras are an advanced case and should not be half the buttons.
- "Remove" is a 9px ×.

**Sheet, Spells tab**
- **No layout can prepare a spell.** The only prepared checkbox is in `SpellsPanel`
  (`sheet-panels.tsx`), the legacy viewer. The narrow and desktop sheets show prepared spells
  with a 6px dot and give no way to change it. Changing a prepared list means opening the builder.
- A spell that is *not* prepared still gets a CAST button and spends a slot (Detect Magic,
  Mage Armor and Darkness in the screenshot). The sheet cannot tell a prepared spell from one
  in the book.
- No count of what is prepared. The caster header shows DC and attack and nothing else.
- Spells are one list under filter chips, not grouped by level, and the slot pips are a separate
  strip above, away from the spells that spend them.

**Counting what may be learned**
- `spellLimits` checks the final list against a total (`known`, `prepared`, `spellbook`) and one
  ceiling. That is too permissive in a way that matters (section 3).
- The 2024 content marks Bard, Sorcerer, Ranger and Warlock `type: prepared`, but they replace
  one spell on a level-up and otherwise cannot change their list, which is how a *known* caster
  behaves. The engine cannot tell them from a Cleric, who may change the whole list every day.
- A multiclass caster's ceiling is the **shared** slot table's highest level
  (`resolve.ts`, `maxSpellLevel`). That is not how learning works for multiclass (section 3.6).

## 2. Principles

1. **Learn, prepare, cast are three verbs on three surfaces.** Learning is a builder act and
   changes the character. Preparing is a play act, done after a rest, and belongs on the sheet.
   Casting is the sheet. The builder may also prepare (a new character starts with a list) and
   the sheet may not learn. The same component draws the prepare list in both places.
2. **One picker, and it is the item picker's.** The facet picker (`facet-picker.tsx`) is already
   generic. Spells use it, in the side panel on desktop and a tall sheet on a phone, with the
   reading in the sidebar. No second picker for spells; the old choice picker goes back to
   choosing options.
3. **The numbers are the interface.** "2 spells left, up to level 3" is visible while choosing,
   in a header that stays put, not a muted line.
4. **Say why, never just no.** A spell that cannot be taken says whether it is the total, the
   level, or the swap rule, in a sentence, and *enforcement is still the player's toggle*
   (`enforceRequirements`), as it is for requirements today.
5. **Nothing in the UI names a class.** Everything comes from `spellcasting` on the class, as the
   limits plan already requires. A homebrew caster works with no code change.

## 3. What a character may learn

### 3.1 Three kinds of caster

The class's `type` already names them; the content must say it truthfully.

| `type` | Repertoire (what is choosable) | Chosen how | Changed how |
| --- | --- | --- | --- |
| `known` | The spells **known** | At each level, up to the `known` count | Swap a few on a level-up |
| `spellbook` | The spells **in the book** | A fixed gain per level, plus finds (extras) | Never removed; the *prepared* list changes daily |
| `prepared` | The **whole class list** | Nothing to learn | The prepared list changes daily |

Prepared for a `known` caster means "known": every spell they know is castable, and there is
no prepare step. For `spellbook` and `prepared` casters, preparing is the step this spec moves
to the sheet.

### 3.2 The problem with a total and a ceiling

A Bard 5 knows 8 spells and has 3rd level slots. Checking "8 or fewer spells, none above level
3" allows a Bard 5 who knows eight 3rd-level spells. The rules do not: a Bard learns **one**
new spell per level, and may swap **one** at a level-up. At Bard 5 the most 3rd-level spells
they could have is two (the spell gained at 5, and one swap at 5), because 3rd-level spells
only became available at 5.

So "how many may this character learn at each level" is not a total with a ceiling. It is a
**reach**: for each spell level `n`, the most spells *of level n or higher* the character could
hold, given how and when they levelled.

### 3.3 The reach formula

For a class at class level `L`, define for each class level `l` from 1 to `L`:

- `gain(l)`: spells added at that level. `known(l) - known(l-1)`, and at level 1 the whole
  `known(1)`. For a book, the content's per-level gain (6 at level 1, then 2).
- `swap(l)`: spells that may be replaced at that level. `0` at class level 1 (nothing to
  replace), otherwise the class's `swap.spells`.
- `ceiling(l)`: the highest spell level the class could learn at class level `l`.

Then

```
reach(n) = min( cap(L),  Σ over l ≤ L with ceiling(l) ≥ n  of  gain(l) + swap(l) )
```

and a build is within its limits when, for every `n`, `held(≥ n) ≤ reach(n)`, and the total
`held ≤ cap(L)`.

It needs **no per-spell history**. The spells file stays a flat list; the levels in `build`
are the history. That is the property that makes this safe to ship: no migration, hand-edited
files keep working, and a character built straight to level 5 gets the same answer as one
levelled up one level at a time.

Worked, Bard (spells known 4, 5, 6, 7, 8; slot ceilings 1, 1, 2, 2, 3):

| Level | gain | swap | ceiling |
| --- | --- | --- | --- |
| 1 | 4 | 0 | 1 |
| 2 | 1 | 1 | 1 |
| 3 | 1 | 1 | 2 |
| 4 | 1 | 1 | 2 |
| 5 | 1 | 1 | 3 |

`reach(3) = 2`, `reach(2) = 6` (levels 3, 4, 5 at 2 each), `reach(1) = min(8, 12) = 8`. So a
Bard 5 may hold at most 8 spells, at most 6 of level 2 or higher, and at most 2 of level 3.

A Wizard (book gains 6, then 2 a level, no swaps) has `reach` that is simply the sum of gains
from the levels where the level was available, which is how "two of the new spells may be 2nd
level at Wizard 3" falls out.

The figure the player sees, per class and per spell level, is `room(n) = reach(n) - held(≥ n)`,
the most they can still add at level `n` or above, further capped by the total room left.

### 3.4 What this does not model

- **Level order within a level-up is free.** A player may swap before or after gaining. The
  bound above holds either way.
- **A swap that changes nothing** (swap A for B, then back) is invisible, which is fine.
- **Spells held from before a ceiling dropped** (it never drops, except by removing levels).

### 3.5 The swap budget *now*

`reach` answers "what is possible for a character like this". A separate question is
operational: "I just levelled. May I swap a spell?" That depends on what was saved, not on the
whole history.

The builder already holds a saved copy (`session.base`) and the working copy. For each class:

```
swapsEarned = (class levels now − class levels in the saved build) × swap.spells
swapsUsed   = saved spells of this class that the working copy no longer holds
swapsLeft   = swapsEarned − swapsUsed
```

Only a character that has been saved has a base; making a character for the first time is
free, as the session already treats it. This drives one line of guidance in the header, "You
levelled up: learn 1, swap 1", and, when enforcement is on, whether removing a saved spell is
allowed. When enforcement is off (the default) it is a hint only: a typo in a saved spell can
always be fixed.

### 3.6 Ceiling per class, not per character

For learning, each class uses **its own** table: a Wizard 3 / Cleric 5 has caster level 8 and
4th-level slots, but the Wizard half cannot learn or prepare Wizard spells above level 2. The
shared table is for *casting* (it is the slot pool). Today `maxSpellLevel` reads the shared
table. It should read the class's own: the slot level its own progression gives at its own class
level (the existing `spellslots` code, called for one class). A pact caster keeps using its
pact level. `maxSpellLevel` in content stays an override.

**Decided:** each class uses its own slot table, following the rules as closely as we can. This
changes today's behaviour for every multiclass caster, so it gets its own tests.

### 3.7 The content that says it

The reach needs only what the content already carries (the `known`, `prepared` and `spellbook`
tables) plus one new field, and a converter fix.

**`spellcasting.swap`** (new, optional): what a class may replace and when.

```json
"swap": { "on": "level-up", "spells": 1, "cantrips": 0 }
```

| Field | Meaning |
| --- | --- |
| `on` | `"level-up"` or `"long-rest"`. A `long-rest` swap is unbounded in effect (the whole list may change), so the reach is not limited by it; it is how a `prepared` caster is described. |
| `spells` | How many leveled spells may be replaced at each class level after the first. Absent is 0. |
| `cantrips` | The same for cantrips. Not used for the reach (cantrips have no level); shown as guidance. |

Absent `swap` means no replacement. The converter writes it from the class text; the
`spellcasting.type` of the 2024 Bard, Sorcerer, Ranger and Warlock becomes `known`, with the
"prepared spells" table as `known`, which is what those classes are.

Also in this pass, designed for but not required:

- **`spellcasting.restrict`** for subclass casters (Eldritch Knight, Arcane Trickster), who
  learn from a school list with a few picks free: `{ "schools": ["abjuration", "evocation"],
  "free": [{ "level": 8, "count": 1 }] }`. The picker's School facet already lets a player do
  this by hand; the field would let the picker do it for them. Defer unless an SRD subclass
  needs it (the SRD 5.1 has Eldritch Knight and Arcane Trickster; check).
- **`extra`** already exists for Mystic Arcanum and Magical Secrets. Unchanged. They are outside
  the reach, as they are outside every count.

## 4. The picker

### 4.1 Where it lives

`sheet.open({ title: "Add spells", tall: true, body })`, exactly as "Add items". Desktop shows it
in the side panel with the reading on hover; a phone gets the tall sheet. The "Add spells"
button sits under the class's header card (section 5), one per class, not two.

### 4.2 Rows

The facet picker's row, with spell content in the slots it already has:

- **Icon slot:** the school icon (`dg-school-*`), not a category glyph.
- **Name**, then a glance line: casting time, range, components, then concentration and ritual,
  the same leads the sheet's rows use (`castingLead`, `rangeLead`, `componentsLead`,
  `spellFlagLeads`), so a spell reads the same wherever it appears.
- **Level** as the numeral glyph (`SpellLevel`), honouring the numerals setting.
- **Action:** a single toggle button, not a quantity stepper. Spells are not counted: a tap on
  the button learns it, and a learned spell shows a filled check that unlearns on a tap. A spell
  already held by *another* class shows which ("Known as Wizard").
- Hover or hold reads the spell in the sidebar or sheet, as items do.

This needs a **toggle mode** in the facet picker beside its `onAddMany` (staged quantity) and
`single` modes: `selected`, `onToggle(row)` and a `renderAction(row)` that returns the button or
a reason it is unavailable. The rest of the picker (search, facets, windowing, the strip, the
dock behaviour) is shared and untouched.

### 4.3 Facets

| Facet | Values |
| --- | --- |
| Level | Cantrip, 1 to 9 (numeral labels) |
| School | the eight schools |
| Casting time | Action, Bonus action, Reaction, Ritual, Longer |
| Concentration | Yes / No |
| Damage | the damage types the spell's actions name (from `actions`, as the item facet does) |
| Components | V, S, M, Costly M |
| Class | only when picking extras from any class |
| Ruleset, Source | as items |

Default filters: the character's ruleset (`characterFilterOf`), and **Castable now** on, which
hides levels above the class's ceiling. Castable now is a chip, not a hidden rule: turning it
off shows the higher spells greyed with "Level 5" beside them, so a player planning ahead can
read what they will get. Level-chip labels carry the room: "Lv 3 · room 2" dims to nothing when
`room(3)` is 0.

### 4.4 The live header

A header at the top of the picker that does not scroll, updating as spells are toggled:

```
Learning for Bard                                  up to level 3
Cantrips  ●●●○  3 of 4        Spells  ●●●●●●○○  6 of 8
Level 3 or higher: room for 2
```

When a swap is available (3.5): "Swap 1: tap a known spell to replace it." The sentence is the
whole interface for swapping: a known spell is already a toggle, so a swap is simply unlearn
one, learn another. The header is how the player knows it was allowed.

**Decided:** each tap commits at once (the builder session is the undo: leave and discard). Unlike
items, a spell is held once, so the row's button is a toggle in both directions, like equipping:
tap to learn, tap again to unlearn. The same holds in the prepare surface for prepare and
unprepare.

A spell that cannot be taken shows why on its action, in the order total, then reach, then
swap rule: "Spell list full (8 of 8)", "No room for a level 3 spell: at most 2 at Bard 5",
"Swap only at a level-up". **Decided:** with enforcement on these are hard limits: the button is disabled with that reason,
and unlearning stays available. Off, it takes the pick and the header goes amber, as buckets do
now. The way past a hard limit is the extras switch (4.5), which already exists for spells
outside the counts.

### 4.5 Extras

Not a second button. The picker has an **Extra spells** switch in its header strip. Turning it
on lifts the counts (the header reads "Extra spells don't count against anything"), widens the
list to any class's with a Class facet, raises the ceiling by the class's `extraPicks` (so a
Warlock 11 can see their one 6th-level pick), and writes `extra: true`. Extra picks the class
has unlocked appear as quiet lines under the class card ("Level 11: choose 1 spell of level
6") with an Add button that opens the picker on that switch.

## 5. The builder's Spells section

One card per casting class, then that class's spells grouped under it.

**Class card.** Name, casting ability and, on the right, save DC and attack as plain numbers
(they are already resolved). Under it, the meters:

- Cantrips: pips, "3 of 4".
- The class's own count, worded by `type`: "Spells known", "Spells in the book", "Spells
  prepared", pips and a number. Over the cap the meter goes amber and says by how many.
- A level-up line only when there is something to say: "Level 5: learn 1 · swap 1".
- **Add spells** button, filled, as Equipment's is.

**The spells**, grouped under the card by level (cantrips first), each group a quiet heading
with a count, in the shared row (section 7): school icon, name, leads, level glyph. A held spell
the character cannot have shows an amber line **on the row** ("Level 2; Warlock can learn up to
level 1"), using the diagnostics that already exist. Removal is the row's own control, sized as a
button, not a ×; on desktop the row opens its details under it, as inventory rows do.

For `spellbook` and `prepared` casters each row also shows its prepared state with the same
control as the sheet (section 6), so a new character builds a first list in one place.

**Multiclass:** cards stack in class order, each collapsible, the first open. A spell appears
under the class it is held for. A spell two classes both have (a Wizard and a Cleric knowing
Shield) is two entries, which the data already allows.

**Extras** are a group at the foot of the class, headed "Extra spells · don't count", so they
never look like part of the repertoire.

**Levels tab.** The Progression card for a level that gains spells carries the same line
("Learn 1 · swap 1") with a button into the picker. A level-up in the builder lands the player
on the thing they need to do next. This is a link, not new state: the line is read from the same
`learnPlan`.

## 6. Preparing from the sheet

### 6.1 The Spells tab

Reorganised as a spellbook, in both layouts:

1. **Caster strip** per stat set, as now (DC, attack). Beside it, per class, a **Prepared** meter
   (`4 of 6`) that is a button opening the prepare surface. Absent for a `known` caster.
2. **Concentration banner**, unchanged.
3. **Filter chips**, unchanged (All, Cantrip, level chips, Ritual, Conc.).
4. **Spells grouped by level.** Each group header carries *that level's slots*, replacing the
   separate pip strip: "II  ●●●○" with the pips tappable as they are today. Cantrips head the
   list with no pips. Pact slots head the group of their level, labelled.
5. **Rows** as now, with a clear prepared state (below).

**Prepared state.** The dot goes. Prepared and always-prepared spells are at full strength;
always-prepared ones carry a lock-pin glyph (`dg-always-prepared`) that reads "Always prepared:
Oath of Devotion". A spell of a `spellbook` or `prepared` class that is *not* prepared is **not
in the list by default**: it lives in a collapsed "Spellbook · 5 not prepared" group at the end,
dimmed, with no CAST button. A **Ritual** spell in that group keeps a RITUAL cast button (no
slot is spent), which is the rule. A `known` caster has no such group.

This is also the fix for the unprepared CAST button: only what can be cast is offered to cast.

### 6.2 The prepare surface

Opened from the Prepared meter. A sheet on a phone and the side panel on desktop, via
`sheet.open`, the same as the picker.

- The repertoire, by level, with a toggle on each. For a book caster that is the book; for a
  `prepared` caster, the **whole class list** (this is the one place the sheet shows a list the
  character has not "learned"). It is the facet picker in toggle mode (4.2), so it has search and
  the same filters, with Level and Class defaults.
- The header is the same live header: "Prepared 4 of 6", pips, the highest level castable.
- Always-prepared spells appear first, locked, not counted.
- Cantrip changes for classes that swap them on a rest use the same surface under a Cantrips
  group, when the class's `swap.cantrips` says so.
- A spell is toggled on to prepare, off to unprepare. Writes go to the spells file immediately
  (it is play, not an edit session): a prepared spell not yet in the file is added with
  `prepared: true`; unpreparing one that was only ever there for being prepared removes the entry,
  so the file does not accumulate `prepared: false` rows.
- Over the cap: takes the pick and goes amber, off by default as everything else here; with
  enforcement on, disabled with "Prepared list full (6 of 6)".

### 6.3 When

The rule is *after a long rest*, and the rest pane is where a long rest happens. After Take rest
on a long rest, a banner offers "Prepare spells" for casters who prepare (`type` is not
`known`), dismissed by use or by the next rest. Nothing locks preparation outside a rest:
tables differ and a player reading their book mid-session is not cheating. *Open question 4*
asks whether to add an optional "only after a rest" setting; I would not.

### 6.4 Learning from the sheet

Not in this pass. A Wizard copying a scroll into the book is the one case that tempts it. It
is the extras picker with the book as target and could be added to the prepare surface later.

## 7. Shared pieces

Following the inventory work, which made one row shared between the sheet and the builder
(`InventoryRows`) and one table for desktop:

| New | Does |
| --- | --- |
| `core/resolver/spell-reach.ts` | `learnPlan(classes, spells, build, base?)`: per class, per spell level, `gain`, `swap`, `ceiling`, `reach`, `held`, `room`, plus `swapsLeft`. Pure. |
| `builder/spell-adapter.ts` | The spell `rows`, `SPELL_FACETS`, glance and icon, as `item-adapter.ts` does for items. |
| `ui/spell-rows.tsx` | The spell row and the level-grouped list, used by the builder's section and the sheet's tab, as `InventoryRows` is. |
| `ui/spell-meters.tsx` | Pips and counts: the class card's meters and the pickers' live header. |
| `ui/spell-prepare.tsx` | The prepare surface (6.2). |
| `builder/sections/spells.tsx` | The new `SpellsSection`, out of `collections.tsx`. |
| `facet-picker.tsx` | Toggle mode (4.2). |

`ClassSpellLimits` gains `plan` (the `learnPlan` result for the class) and `swapsLeft`, so the
diagnostics, the builder and the sheet read one object. New diagnostic `spell-reach-exceeded`
(warning): "Bard 5 holds 3 spells of level 3 or higher; at most 2 are possible", beside the
existing two, so the Review tab and the row's amber line both have it.

`features.ts` gains no flag for the picker's move to the side panel: Equipment already does it
for both layouts, and narrow gets the tall sheet. `prepareFromSheet` is not a flag either, since
both sheets get it.

Styling uses the existing desktop design scale and narrow constants. The rules in `CLAUDE.md`
all apply: tiles and pills carry a fill or a border, never both; nothing rollable carries an
`aria-label`; every button rule needs two classes; sizes of icons in labels in `rem`. New icons
(`dg-always-prepared`, a prepared mark, a spellbook) are `dg-` icons by role in `icons.ts`.

## 8. Order of work

1. **Content and engine.** `swap` in the schema, types, validator; converter emits it and fixes
   the 2024 `type`s; `spell-reach.ts` with `tests/spell-reach.test.ts` (the Bard table above,
   Wizard, Warlock, a multiclass); per-class `maxSpellLevel`; `spell-reach-exceeded`; SRD longhand
   tests (`tests/srd/`) for Bard, Sorcerer, Wizard and Warlock reach.
2. **Picker.** Toggle mode in the facet picker, the spell adapter, the live header, extras switch;
   spells move to the side panel. This alone fixes most of what the builder looks like.
3. **Builder section.** Class cards, grouped shared rows, on-row warnings, the Levels tab link.
4. **Sheet.** Spells grouped by level with slots in the headers, the spellbook group, the
   prepare surface and the post-rest banner.
5. **Polish pass in a real Obsidian**, both layouts and a light theme, against
   `docs/visual-testing.md`; screenshots into `docs/reports/ui-check/`.

Each step ships on its own: 1 and 2 are useful without 3 and 4.

## 9. Tests

- `spell-reach`: the Bard table, a Wizard, a Warlock (ceiling from pact level), a character built
  straight to level 5 versus one levelled to it (same answer), swaps absent, a multiclass with
  per-class ceilings, extras excluded, a held spell that exceeds `reach` flagged.
- `swapsLeft`: first save has no base; a level-up earns; swapping spends; removing a level.
- Picker: toggle mode, reason strings in order, Castable now, level chips dim at room 0.
- UI: the section renders for a Wizard/Warlock/Fighter in both layouts (`tests/ui.test.tsx`);
  the Spells tab hides unprepared spells and offers no CAST on them.
- Store: preparing writes the spells file and adds or removes the entry as 6.2 says.

## 10. Decisions and open questions

Decided:

1. **Ceiling per class.** Each class uses its own slot table (3.6).
2. **Strictness.** The reach formula is a hard limit when enforcement is on, advice when off.
   Extras are the route past it (4.4, 4.5).
3. **Commit per tap**, with the row's button toggling learn and unlearn, prepare and unprepare
   (4.4).

Still open, with the default I will build unless told otherwise:

4. **Prepare only after a rest?** Default: a post-rest banner, never a lock.
5. **Subclass casters** (Eldritch Knight, Arcane Trickster) and `restrict`. Default: leave schools
   to the facet for now; check whether the SRD subclasses need it.
6. **A level-up in the builder opening the Spells tab on its own.** Default: no. The Levels card
   link and tab badge do that job.
