# Mechanics foldout

Dec 15, 2026 · @Alex

Design canvas: https://claude.ai/artifact/7E4RuuBEycWVMMLa8TFDBs

## Scope and decisions

This spec replaces the body of each section's Mechanics foldout: it shows mechanics as recipes in player terms, in read and edit mode alike, and lets an author add, edit, reorder and delete any of them, in a source or a patch. It builds on the reader/editor page shell spec (`ContentPage`, `DraftSession`, the tab host, patch save). The design canvas "Mechanics foldout" is the visual reference: where it and this spec disagree, the canvas wins on looks and the spec on behaviour.

Decisions this spec relies on:

1. **Recipes, not parts.** Every row is a recipe (Proficiency, Language, Resource…) that reads and writes real parts. Features are a recipe too, so the foldout stays honest that a feature is a grant.
2. **One foldout, two groups.** "Always" holds the element's own parts; "By \<basis> level" holds its `levels`. Any section can have either or both: a root usually has only the ladder, a feature may have direct mechanics that improve later.
3. **Linked upgrades.** A recipe form offers "Improves at level…", which writes the same mechanic again at that level so the bigger one wins. The ladder shows it as "1 → 2 uses".
4. **The level basis is inferred.** Class and subclass pages count class level; anything else counts character level. Fields can override it.
5. **Read and edit draw the same rows.** Edit mode adds affordances, nothing else changes.
6. **Sources and patches edit alike.** Adding and removing features works in a patch draft exactly as in a source draft.
7. **The recipe list:** Feature, Grant, Class table (on a class or subclass), Choice, Proficiency, Language, Expertise, Resistance or immunity, Speed, Sense, Bonus, Advantage, Resource, Action, Effect, Innate spell, and Custom modifier as the escape hatch.

## The foldout

The foldout is the prototype's Mechanics bar with a new body. Its closed bar and open state are view state, never saved.

**Closed bar.** Wrench, "Mechanics", then chips, then the existing error and warning counts, then the chevron.

- One chip per recipe present, in recipe order. Feature and Grant chips use words ("4 features", "6 spells", "2 grants"); the others use the recipe icon and a count.
- When the whole foldout is one row whose summary fits in 24 characters, the only chip is that summary with its icon ("Immune: charmed").
- No chips and no errors: the bar says "None" in the chips' place, in muted text.

**Open body**, top to bottom:

1. **Always**: the element's own parts as rows.
2. **By \<basis> level**: the ladder (see Levels for the basis).
3. Diagnostics, as the prototype lists them.
4. In edit mode, the "Add mechanic" button.

The group headers show only when both groups have something; a lone group has no header, except that a ladder always keeps its header, because "By paladin level" tells the reader what the numbers count.

**A row** has a 24 px icon column, then one sentence, then muted meta after a middle dot, then any `when` text in italics. A part whose `provenance.review` is "unreviewed" or "auto" ends with the dashed marker, whose tooltip names `provenance.source`. Sentences come from each recipe's `summary` (recipe table).

**The ladder** has one row per level that has anything, ascending. The level badge sits in a 44 px column; the right side holds tokens that wrap:

- A feature token: feature icon, name underlined. Tap scrolls the page to that section.
- A grant token: spell icon for a spell, link icon for anything else, then the name. In read mode, tap opens that element's reading as a sheet layer (dock on desktop, bottom sheet on a phone).
- Any other recipe: its icon and its short summary, such as "Channel Divinity · 1 → 2 uses" for an upgrade (see Levels).
- A token for an element only a patch supplies, or a feature added in this draft, carries a "New in patch" or "New" tag.

**Kinds without levels.** A section never shows an empty ladder. In edit mode, the ladder appears when the first mechanic is placed at a level.

## Compaction

The rows a section shows are its parts after four display-only rules. The data stays flat: compaction changes what is drawn, never what is stored. One pure function, `compactRows(element, ctx)` in `src/core/editor/recipes/compact.ts`, returns a tree of rows and the ladder, and both modes draw it.

1. **Merge.** Parts of the same recipe with the same `mergeKey` become one row that lists their values: two `skills.*` modifiers at `proficient` read "Proficiency in Insight and Religion". A recipe declares its `mergeKey` (for Proficiency: the level and the family, such as `skills`). Parts with a `when` never merge. Editing a merged row edits all its parts in one form; the form writes one part per value.
2. **Nest under a resource.** An action whose `cost` names a resource this section declares is drawn under that resource.
3. **Nest under an action.** An effect an action `applies` is drawn under that action, with the effect's own modifiers under it. An effect nothing in the section applies stays a top-level row.
4. **Fold a single-use resource.** A resource that exactly one action in the section spends, with the same name ignoring case, disappears into that action's meta ("Action · 1 use, regains on a long rest"). Editing that action shows the resource's fields in its form.

In the ladder, rule 1 applies within a level, and features and grants at one level share a row.

**Order.** Always rows follow recipe order (the recipe table's order), then array order within a recipe. Parts in different arrays have no shared order in the data, so the foldout does not invent one.

Tests, in core: each rule on hand-built elements, and a run over every element in `content/srd` asserting every part appears in exactly one row or token.

## Recipes

A recipe is a pure, two-way mapping between form values and parts, kept in core so the converter and tests can use it. The registry lives in `src/core/editor/recipes/`, one file per group, with `index.ts` exporting `RECIPES` in recipe order.

```ts
interface Recipe<F> {
  key: RecipeKey;               // "proficiency", "language", …
  label: string; icon: string;  // Lucide name
  group: RecipeGroup;           // picker heading
  description: string;          // picker subtitle
  match(part: PartRef, ctx: RecipeCtx): F | undefined;
  write(form: F, ctx: RecipeCtx): PartWrite[];
  summary(form: F, ctx: RecipeCtx): { sentence: string; meta?: string; short: string };
  mergeKey?(form: F): string;
  upgrade?: UpgradeRule<F>;     // see Levels
}
```

- `PartRef` is a part and where it sits: array name, index, and level (absent for Always).
- **Matching.** For each part, the first recipe in `RECIPES` whose `match` returns a value claims it. The specific recipes come before Choice and Custom, so a choice `from: { kind: "language" }` is a Language row, not a Choice row. Anything no recipe claims is a Custom row.
- **Lossless.** A form carries every field of the part it does not edit in a `rest` it passes back, so `write(match(p))` equals `p`. Test that for every part in `content/srd`.
- `RecipeCtx` gives the catalog (names, kinds, skills, languages, damage types, conditions) and the section's element.

**The recipes**

| Recipe | Claims | Form | Reads as |
| --- | --- | --- | --- |
| Feature | A grant of an owned child (`ownedChildren`) | Name, level | "Lv 3 · Channel Divinity" (ladder token) |
| Grant | Any other grant | Element picker (any kind), level; for a spell, always prepared or learned | "Spell: Sanctuary" / token |
| Class table | Nothing: `tables` is no part. A class's or subclass's root draws it as one row of its own, first under Always, and a "Table" chip | Column name. Add puts an empty column in `tables`; its values are typed into the table under the title, a markdown table in Obsidian's editor (`core/content/class-table.ts`) | "Class table: Rages, Rage damage" |
| Choice | Any `choices` entry no specific recipe claims | Name, count, from a kind with optional tags or a list of elements, repeatable | "Choose 1 fighting style" |
| Proficiency | `proficiency` op at `proficient` or `half` on `skills.*`, `saves.*`; `include` on `proficiencies.*`; a choice from `kind: "skill"` | Type (skill, save, armour, weapon, tool), which ones or "player chooses N", half or full | "Proficiency in Insight and Religion" |
| Expertise | `proficiency` op at `expertise`; a choice from `kind: "expertise"` | Which skills or tools, or "player chooses N" | "Expertise in Stealth" |
| Language | `include` on `languages`; a choice from `kind: "language"` | Set languages, or player chooses N from any or a list | "Choose 1 language" |
| Resistance or immunity | `include` on `resistances`, `immunities`, `vulnerabilities`, `conditionImmunities` | Resistance, immunity or vulnerability; damage types or conditions | "Immune: charmed" |
| Speed | Any op on `speed.<mode>` | Mode, becomes or increases by, value | "Fly speed 30 ft" |
| Sense | Any op on `senses.<sense>` | Sense, range | "Darkvision 60 ft" |
| Bonus | `add` on a numeric path, including dice riders on `damage.*` | Target picker, value or expression, doesn't stack with (`stackKey`) | "+1 to AC" |
| Advantage | `advantage` or `disadvantage` | Which, target picker | "Advantage on saving throws" |
| Resource | `resources` | Name, max (number or expression), recharge rules, unit, die | "Channel Divinity · 1 use · regains all on a short rest" |
| Action | `actions` | Name, activation, cost (resource picker), range, target, damage and type, heal, save, applies (effect picker), duration, text, level tiers (`scaling.level`) | "Turn the Unholy · Action · spends 1 · 30 feet" |
| Effect | `effects` | Name, duration, concentration, and its own mechanics list (modifier recipes only) | "Turns on Sacred Weapon · 1 minute" |
| Innate spell | `innateSpells` | Spell picker, ability, at will, uses and recharge, or a cost | "Misty Step · 1 use, long rest" |
| Custom modifier | Any modifier the others don't claim | Target (free text with suggestions from the schema's stat paths), op, value, `when`, `stackKey` | "abilities.con.score add 2" |
| Custom (any part) | Anything else, such as `spellListAdditions` | The part as JSON, validated | The prototype's one-line summary |

Every modifier recipe also has "Only when…" (`when.text`) and notes. The target picker lists the schema's core stat paths (`docs/schema.md`, "Stat paths and operations") in plain words, plus the declared skills, with the `.all` fan-outs as "all saving throws" and so on.

## Levels

Any section can place any mechanic at a level. The engine already supports it: a feature's own `levels` ride along with the class that grants it (`collect.ts`, `applyLevelEntry`), and an element no class governs reads them only with `levelsBy: "character"`.

**The When field.** Every recipe form starts with When: Always or At level, with a level select from 1 to 20. At level writes the part into `levels.<N>.<array>` (`grants`, `choices`, `modifiers`, `resources`, `actions`, `effects`, `innateSpells`). Changing When moves the part between arrays. The Feature recipe's level is this field.

**Which level counts**, inferred by `levelBasis(section, page)` in core:

| The page's root is | Counts | Header |
| --- | --- | --- |
| A class, or a subclass, or a child of either | Class level | "By paladin level", from the class's name |
| Anything else | Character level | "By character level" |

- The first level entry written on a character-basis element also sets `levelsBy: "character"`. Removing its last level entry removes `levelsBy` and `levels`. Class elements never get `levelsBy`.
- The Fields lens shows "Levels count" (Class level, Character level) on any element with `levels`, and writes `levelsBy`. A stored value wins over the inference, and the header follows it.
- If levels end up where nothing reads them, the engine's existing "declares levels that nothing reads" warning shows in the section's diagnostics.

**Linked upgrades.** Recipes with an `upgrade` rule get an "Improves at higher levels" list in their form: rows of a level and a new value, and "+ Add level".

| Recipe | What improves | What each row writes at `levels.<N>` | Why the bigger one wins |
| --- | --- | --- | --- |
| Resource | Max | A copy of the resource, same `id`, new `max` | `resolveResources` keeps the larger max per key |
| Bonus | Value | Same target and op, new value, shared `stackKey` | Modifiers sharing a `stackKey` don't stack; the largest applies |
| Sense | Range | Same target, `base` op, new range | `base` candidates compete; the highest wins |
| Speed | Speed, when its op is `base` | Same target, `base` op, new value | As Sense |

- If a Bonus has no `stackKey` when its first upgrade is added, the editor sets `<element id>:<target>` on the original and every copy.
- Editing the original rewrites each copy with the original's other fields and the copy's own value, so they stay in step.
- **Reading back.** A level part is an upgrade when it matches an Always part, or an earlier level's part, on identity (resource `id`; modifier target, op and `stackKey`) and differs only in the improving field. It shows in the ladder as "Channel Divinity · 1 → 2 uses" and edits through the original's form. A copy that differs in anything else is drawn as its own row.
- A copy whose value is not larger than the one before it gets a warning: "Won't apply: the larger value already wins."
- Action damage that grows by character level stays in the Action form's level tiers (`scaling.level`), which already exist. They show in the action's meta ("2d8, 3d8 at 11"), not in the ladder.

## Editing

All pickers and forms open through `useSheet`, so they are a dock layer beside the page on desktop and a bottom sheet on a phone, chosen by the layout as everywhere else. The edit tab therefore wraps the page in `SheetHost` (docked on desktop) inside a `SidePanel` with `id="content-page-panel"`, as the browser does. Read mode opens no forms.

**Adding.** "Add mechanic", at the end of the open foldout, opens the picker for that section:

- Desktop: a dock layer titled "Add mechanic", trail "\<section name> › Add mechanic". A search box, then the recipes as rows (icon tile, label, description) under group headings: Structure, Proficiencies, Defences, movement, senses, Numbers, Things you use, Advanced.
- Phone: a bottom sheet with a search box, the recipes as a three-column grid of tiles (icon and label), and Custom modifier as a full-width row under the grid.
- Search matches label and description. Picking a recipe replaces the picker with its form; the form's back button returns to the picker.

**A form**, top to bottom: When (see Levels), the recipe's fields, "Improves at higher levels" where the recipe has one, then a "Reads as" box with the live summary and one muted line naming what it saves ("Saved as a choice of 1 from the Language kind"). The footer (`actions` on the sheet spec) holds Cancel and Add. A form for an existing row says Save instead of Add and has Delete at the left. Nothing changes the draft until Add or Save, which is one `DraftSession.update`.

**Feature** is the one recipe that makes a section: its form is Name and When, and Add calls the existing `addChild`, then scrolls to the new section and focuses its title.

**Editing a row.** Tap or click a row (or a ladder token other than a feature) to open its form, prefilled. Nested rows open their own part's form; a folded resource is edited inside its action's form.

**Row menu.** Desktop: on hover a row shows a drag handle (only when its array has another row to swap with) and a ⋯ button; right-click opens the same menu. Phone: hold the row. Items: Edit, Duplicate, Mark reviewed (only when unreviewed), View JSON, Delete.

- **View JSON** opens the Custom form on that one part.
- **Reorder** drags within the part's own array and level, with `@dnd-kit/core` as the level reorder uses it. A merged row moves as one block.
- **Delete** removes the part (every part of a merged row) and shows a `Notice` "Removed \<summary>" with an Undo button for 5 seconds, which restores the page as it was. Deleting a Feature keeps the prototype's confirmation, because it removes a section.

## Features in patches

A patch draft adds and removes features exactly as a source draft does. The page shell spec hid Add feature and Delete feature in patch mode; this spec removes that block and its "Duplicate this page to add features" hint.

**Adding.** `addChild` and `rederiveIds` work unchanged: the new feature's id is derived under the root, `deriveId({ source, name, parentId: root.id })`, and its `source` is the root's `source`, so `ownedChildren` still finds it. At save, the patch path already diffs each section against `before`: a new section has no `before`, so `diff` gives a `put` with the absent base hash, and the root's changed `levels` give `set` ops.

**Removing.** `removeChild` records removals only for sections with a `file`, which patch sections lack. In patch mode it records `{ id }` instead, and the patch save emits `diff(before, undefined, id)`, which is a `delete` op with the base hash of `before`. The root's grant comes out through its own `set` ops, as in a source.

**Collisions.** In patch mode, an id that any element in the vault already holds is an error, not a warning: a `put` over an existing id would be stale from its first save. In source mode the existing rule stands.

**Later.** If the source ever ships the same id, the `put`'s base no longer matches, and the Patches screens already report it as stale.

**Showing it.** A feature only a patch supplies (its `EntityView` has `patched` with path `""` and no `unpatched`) shows "New in patch" on its ladder token and beside its section's kind label, in read and edit mode. A feature added in the current draft and not yet saved shows "New".

## Ids, provenance and validation

**Ids for new parts.** A part's id follows its name until the draft is first saved with it, then stays fixed, like an element's. An id typed in the JSON form pins it.

| Part | New id | Why |
| --- | --- | --- |
| Resource | `<element id>:<slug of name>` | A namespaced id is its own key (`resourceKey`), so an action on any section of the page, or another page, can spend it |
| Effect | `<element id>:<slug of name>` | Actions name it in `applies`; the SRD uses namespaced effect ids |
| Choice | `<element id>:<slug of name>` | Matches the SRD's pattern (`srd:background:acolyte:languages`) |
| Action | `<slug of name>`, unique in the element | Nothing references action ids |
| Modifier | `key` from `fillPartKeys` at save, as now | Patches address modifiers by key |

Existing local resource ids ("uses") are kept. The Action form's cost picker lists the resources this element declares, every resource on the page, and namespaced resources in the catalog by name, so a shared pool such as `srd:paladin:channel-divinity` can be picked.

**Provenance.** A new part gets `provenance: { source: "hand", review: "reviewed" }`. Saving an existing part from its form sets `review` to "reviewed" and keeps `source`, because a person has now read it. "Mark reviewed" does only that.

**Validation.** Before Add or Save, the form runs `validateElement` on the element as it would be. Errors show under the field they name and disable Add; warnings show but don't block. The foldout's diagnostics list stays as it is.

## Out of scope and checks

**Out of scope**

- The Fields lens as a whole. This spec adds only "Levels count" to it.
- Suggested mechanics from prose.
- Equipment parts, and `spellListAdditions` beyond the Custom JSON form.
- Choice filters beyond a kind with tags or a list of ids (`anyOf`, `allTags`, `exclude`); those parts open as Custom.
- Upgrades for recipes not in the upgrade table.
- A cross-section reorder of parts, and dragging a part between Always and a level (use the When field).

**Checks**

- [ ] Oath of Devotion in read mode: the root foldout shows only "By paladin level", with features and spells sharing level rows; tapping Channel Divinity scrolls to it; tapping Sanctuary opens its reading in the panel.
- [ ] Channel Divinity reads as one resource with two actions under it, Sacred Weapon's effect under its action, and the effect's modifier under that.
- [ ] Holy Nimbus's resource folds into its action's meta, and its conditional advantage shows the `when` text in italics.
- [ ] Aura of Devotion's closed bar shows the single chip "Immune: charmed".
- [ ] Every part of every element in `content/srd` appears in exactly one row or token, and every recipe round-trips its parts unchanged (unit tests).
- [ ] In edit mode, Add mechanic → Language → Player chooses 1 adds "Choose 1 language", saved as a choice from the Language kind; reopening the row shows the same form.
- [ ] Adding Proficiency in Insight, then in Religion, shows one merged row; deleting it removes both parts and Undo restores them.
- [ ] On Channel Divinity, "Improves at higher levels" with level 11 and max 2 writes a copy of the resource at `levels.11`; the ladder shows "1 → 2 uses"; a character with 11 paladin levels gets 2 uses.
- [ ] A level-gated mechanic added to a species trait sets `levelsBy: "character"`, and the header reads "By character level".
- [ ] In a patch draft on an SRD subclass, adding a feature at level 11 and saving writes a `put` for it and `set` ops on the subclass; the browser shows it with "New in patch"; deleting an SRD feature writes a `delete` op. The SRD files are unchanged.
- [ ] Choosing an id that another source holds is an error in a patch draft and a warning in a source draft.
- [ ] On a phone, the picker is a bottom sheet with a three-column grid, the form opens in the same sheet with back, and holding a row opens its menu.
