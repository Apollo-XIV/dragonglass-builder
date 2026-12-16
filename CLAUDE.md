# dragonglass-builder

An Obsidian plugin for D&D 5e: a data-driven character builder and an interactive
character sheet. Built from `docs/specs/design-spec.md`, which is the
authority on intent — read it before making a design decision.

Five documents are authoritative, each over its own territory:

| Document | Authority on |
| --- | --- |
| `docs/specs/design-spec.md` | Intent, and everything not below |
| `docs/schema.md` | The content format: elements, parts, choices, stat paths |
| `docs/patches.md` | The `.5epatch` format: ops, paths, array modes, staleness, evaluation order |
| `docs/specs/mobile-ux-spec.md` | The narrow layout |
| `docs/specs/desktop-sheet-spec.md` | The desktop sheet |

`docs/schema.md` is the one to read before touching `src/core/types.ts`, the validator, or
any content. It defines the choice model — options are elements, nesting is how a
parametrised decision is expressed, and an element picked twice is two occurrences — which
is the part most easily broken by accident.

## Commands

```sh
npm test                                   # vitest
npm run typecheck                          # tsc --noEmit
npm run build                              # bundle content, typecheck, build main.js
npm run dev                                # watch build into vault/
npm run validate -- content/srd --strict   # validate a content source
```

## The rule that shapes everything

**`src/core/` must not import from `obsidian`.** The engine runs in unit tests and in the
validation CLI, which is what makes both possible. If you need an Obsidian API in the
engine, you are solving it in the wrong layer — pass the data in instead.

Tests resolve `obsidian` to `tests/stubs/obsidian.ts` (see `vitest.config.ts`), so store
and UI tests can run in node.

## Layout

```
src/core/            the rules engine, no Obsidian imports
  types.ts           elements, parts, character files, diagnostics
  expr/              the expression language: parser and evaluator, never eval
  content/           validator, ContentIndex (and its patch overlay), requirements, source
                     bundles, part keys; catalog.ts is the query layer the sources UI and
                     content browser read; browse-categories.ts the browser's seven tiles; kind-template.ts reads a kind's editor template
                     and owns id derivation, collisions and child ownership; class-table.ts a class's
                     table as the book prints it, and `tables` as the markdown table the page edits
  patch/             the .5epatch format: paths, array modes, base hashes, apply, diff, squash
  sources/           manifests, discovery, source keys, reconciling a re-read, patch toggles,
                     local patches, and effectiveSources: what is in force for a scope
  profile/           .5etable table profiles: build, plan, apply (no UI yet)
  resolver/          collect → stats → resolve; resolved.ts is the output shape
  state/fold.ts      folding the live-state event log
  currency/          coins as data, the transaction field's grammar, change-making, the
                     notation (4 significant figures for a total), accounts and their totals,
                     the history derived from the log, categories and their keyword guesser
  roller/            typed dice for the message log: parser (swappable), evaluator, @variables
  browser/           the content browser's route stack, its search grouping, who owns a
                     feature (feature-owner.ts: grants read backwards, once per index), and
                     read-page.ts: an element and the children it owns, as a page to read
  editor/            a content page's draft (draft.ts: ids that follow names, duplicatePage,
                     the save plan) and saving one to a patch (patch-save.ts). recipes/ is the
                     Mechanics foldout's core (docs/specs/mechanics-foldout-spec.md): each recipe a
                     two-way mapping between a form and parts, one file per picker group, index.ts
                     the registry in recipe order; compact.ts what the foldout draws (merged and
                     nested rows, the ladder, linked upgrades); edit.ts a form's Add or Save, delete,
                     reorder, part ids and provenance; levels.ts which level a section's levels count
src/obsidian/        the plugin
  view.ts            one view for .5e, dispatching on each file's kind
  character-store.ts one store per character folder; owns reads, writes and resolution
  sources.ts         reading locations (GitHub, vault, path, zip, URL), discovery, the cache
  source-config.ts   folding a location's re-read and the vault's .5epatch files into settings
  scope-index.ts     one ContentIndex per sources configuration, vault or character
  patch-view.ts      the read-only summary a .5epatch or .5etable opens to
  icons.ts           the dg- icons: game icons (d20, vial), the spell icon roles
                     (dg-concentration, dg-damage-fire, dg-school-evocation...)
  ui/                React
  ui/hp-panel.tsx    the HP vial, register and calc; belongs to neither layout
  ui/rest-pane.tsx   the rest pane, opened as a sheet; its rules are core/state/rest.ts
  ui/purse.tsx       the inventory's currency display: totals, coin fields, the transaction
                     field; its timings are ui/purse-motion.ts
  ui/currency-details.tsx  the purse's details button: an account dropdown
                     (ui/currency-accounts.tsx), the purse scoped to it, and its history as
                     a list, a summary or a graph (ui/currency-graph.tsx). Buying is the item
                     picker's Shop toggle (builder/sections/collections.tsx)
  ui/browser/        the content browser (docs/specs/content-browser-landing-spec.md): its own
                     tab (ContentBrowserView.ts), whose state is a stack of routes
                     (core/browser/route.ts) with the reader's selection in it. The landing is
                     the open state of ShutterHeader.tsx, which rolls up into a tinted bar on
                     every other page (Results, KindsList, Search); what they read from the
                     catalog is model.ts. The reader (reader.tsx, a read-only ContentPage from
                     ui/content-page/) is the builder's sheet system: SheetDock's base pane
                     on a desktop, a useSheet bottom sheet on a phone, by useLayoutMode.
                     open-content-browser.ts is the one way in: every "open in browser" goes
                     through it
  ui/content-page/   the content page (docs/specs/reader-editor-page-shell-spec.md): one
                     component, ContentPage, reads or edits an element and what it owns, and
                     never asks where it is. Its tab is ContentPageView (`{ entityId }` reads,
                     `{ draftId }` edits; open-page.ts the two ways in); the browser's dock and
                     sheet draw it read-only. The Edit button is edit-menu.ts: duplicate into a
                     local source, or edit in place (a local patch, or the source itself when it
                     is writable). save.ts writes either; the prose editor adapter is prose-editor.ts.
                     Its tab (TabLayout.tsx) hosts a SheetHost, docked in a SidePanel on a desktop.
                     Each section's Mechanics foldout is mechanics/: Foldout.tsx draws core's
                     compactRows, sheets.tsx the Add mechanic picker and a recipe's form (through
                     useSheet), recipe-fields.tsx each recipe's fields; host.ts is all it is given
  ui/message-log.tsx every toast so far (store.toasts): no panel, the toasts stacked newest
                     first over the dimmed page, and a field that rolls or notes; while it
                     is open ToastHost sends toasts into it instead of the toast position
  ui/content-management/  the content manager's main screen
                     (docs/specs/content-management-main-screen-spec.md): three read-only section cards
                     sharing the height (layout.ts), rows read from the catalog (model.ts), each
                     Edit pushing that section's screen in place. Hosted by a modal over the
                     settings (content-management-modal.ts), by a character's sources.5e, and by
                     the builder's Sources tab, where every pushed screen is a layer in the
                     sidebar instead, its trail the breadcrumbs (pushed.tsx: each screen says
                     what it pushes, and Pushed draws it in place or as a sheet).
                     Sourcebooks' Edit screen is its own (SourcebooksScreen.tsx, the rules in
                     sourcebooks.ts; docs/specs/content-management-sourcebooks-spec.md); the
                     held book's card is ui/sourcebook-card.tsx, standalone for reuse. So is
                     Patches' (PatchesScreen.tsx and PatchDetailScreen.tsx, the rules in
                     patches.ts, whose toScreenOrder is the one top-wins/apply-order flip;
                     docs/specs/content-management-patches-spec.md); its file operations are
                     obsidian/patch-files.ts, its review and Send as PR placeholders
                     ui/browser/patch-actions.ts. So is Sources' (SourcesScreen.tsx, which owns
                     the stack of SourceDetailScreen, LocationDetailScreen, AddSourceScreen and
                     VersionPicker, and CreateSourceScreen, whose rules are
                     core/sources/new-source.ts; the rules in sources.ts, the list's edits in
                     core/sources/source-list.ts; docs/specs/content-management-sources-spec.md);
                     what it asks of Obsidian is obsidian/source-actions.ts
  ui/builder/        the builder, for both layouts: sections, picker, change confirmation,
                     session and drafts, the feature flags, the registry that lists sections
  ui/builder/reorder/  dragging levels: the pure state machine, the list, the fold override
  ui/narrow/         the narrow layout: rail, sticky sections, hold sheets, toasts
  ui/desktop/        the desktop sheet: header band, identity column, boxes, tabs
src/cli/validate.ts  the validation CLI
src/node/            filesystem source loading, for the CLI and tests only
content/core/        kinds and stat paths, bundled into the plugin at build time
content/srd/         a small hand-converted SRD slice for tests and the CLI; not a default source
                     (the plugin loads the full SRD repos, see DEFAULT_LOCATIONS in settings.ts).
                     Each is a source: a dragonglass.json manifest beside its content/
vault/               local test vault, git-ignored (see docs/development.md)
docs/specs/          the three specs named above
```

## The two layouts

`docs/specs/mobile-ux-spec.md` is the authority on the narrow layout and
`docs/specs/desktop-sheet-spec.md` on the desktop sheet; the design spec is the authority
on everything else. **The layout is chosen from the view container's own width** (900px,
40px of hysteresis), not the window's, so a side pane on a desktop gets the narrow
layout too — `ui/narrow/layout-mode.ts`. Below that width `CharacterApp` renders
`NarrowRoot`; above it, `DesktopSheet`.

**The two are siblings, not separate designs.** `DesktopSheet` mounts the narrow layout's
own hosts — `ToastHost`, `SheetHost`, `NarrowSettingsContext` — so the roll breakdowns,
resource menus, filter chips and feature rows are the same components in both. What
changes between them is arrangement and the gesture that opens things:

| Narrow | Desktop | Does |
| --- | --- | --- |
| tap | click | roll, spend a use, toggle |
| hold | right-click | the detail sheet, with advantage and uses |
| — | hover | a one-line breakdown of a computed number |

The desktop layout's own rules:

- **The design scale lives in `.dg-desk`'s custom properties** (and `.dg-n-ability-block`, which
  borrows it) in `styles.css`: one
  spacing scale, one radius scale, one type scale, and the five colour roles mapped to
  Obsidian's palette variables. Nothing below it uses a value of its own.
- **Surfaces are one elevation ladder**, not a set of named variables: the page, then
  `--d-surface` for a box, then `--d-tile` for a tile on it, then `--d-surface-sunken` for
  a track or a well inside one. Each rung is a `color-mix` towards `--text-normal`,
  because only a mix moves the right way in both a light and a dark theme — Obsidian's
  own `--background-*` variables are barely a step apart in some themes and the whole
  layout flattens. A thing's rung is decided by what it sits on, so a chip on the page
  is a tile and a tile inside a box is one rung above the box.
- **Tiles and pills carry a fill or a border, never both.** The accent outline is the
  hover and proficiency state, so it has to arrive on something that had no edge.
- **A hover card is portalled to `document.body`**, because every box in the layout is a
  scroll container that would clip it.
- **`addIcon` declares a 100-unit box.** `src/obsidian/icons.ts` draws in Lucide's
  24-unit one and scales, so the d20 and the vial fill their frame instead of sitting as
  a speck in its corner. Size icons in a label in `rem`, not `em`: labels are 11px, and a
  fraction of that is a smudge.
- **Name an icon by its role, not its picture.** A spell property, damage type, area or
  school is a `dg-` icon registered in `icons.ts` (aliasing Lucide, or vendoring an icon
  newer than Obsidian's bundle), so `dg-damage-${damageType}` and `dg-school-${school}`
  come straight from the content ids and changing a picture is a one-line edit there.
- **Nothing rollable carries an `aria-label`.** Obsidian opens a tooltip of its own for
  any element that has one, on top of the hover card; the accessible name is a
  `.dg-sr-only` span inside the button instead.
- **The top row's height is the identity column's.** The HP register holds a whole
  session, so the HP panel carries a `max-height` rather than being allowed to set the
  row — and `.dg-desk` needs `height: 100%`, not `min-height`, or a 1fr row sizes to
  its content and the page scrolls instead of the boxes.
- **A sidebar is a `SidePanel`** (`ui/desktop/side-panel.tsx`), not a grid column: dragged
  by its inner edge, tucked into a rail by its header button (or by dragging it below half
  its minimum), and remembered per device through `shell.prefs`, never the synced settings.
  It docks while the frame fits it plus the main column's `mainMin`, and floats over the
  main column past that, which keeps the rail's width free so tucking it never moves the
  page. Content that opens something in it calls `useSidePanel()?.expand()`. Use it in
  place of a modal wherever the desktop wants to show something beside the page.
- **Both desktop shells open sheets in their side panel.** Their `SheetHost` is `docked`:
  the same stack of the same bodies, drawn by `desktop/sheet-dock.tsx` — the top layer,
  named by a trail of every layer's title across the panel's head ("Add items › Greataxe",
  each step a way back) and down its rail when tucked away. Layers under the top stay
  mounted, so going back finds a picker as it was. Reading something from a sheet is
  `sheet.open` from inside it: one step in. With nothing open the builder's panel shows its
  hover reading and the sheet's a hint. The panel opens itself for a sheet and tucks itself
  away after the last, only if it was tucked away to begin with. A `modal` sheet — a
  confirmation — is still a dialog, on a stack of its own, so it never closes the panel's.
- **Which resources are pinned is `choosePins` in core**, not a layout decision: three
  layers, most specific first — the character's `layout.5e`, the plugin settings, then
  the `pin` weight the content carries.
- **The HP calc is parsed, never evaluated** (`core/state/hp-calc.ts`), and the preview
  is the commit run without committing, so the vial's ghosts and the register's row can
  never disagree about what Enter will do.
- **A rest is previewed by folding its own event** (`core/state/rest.ts`): the pane's "you will
  regain" is the fold with the rest's event appended, compared with the fold without it, and
  Take rest appends that same event. The event carries the hit dice and heal, so there is one
  account of what a rest does, in `fold.ts`.
- **`hp.set` is the one event that stores a total** rather than an input. "My HP is 35"
  is what the player is asserting, and expressing it as damage would eat their temp HP
  on the way past.

**The builder is one builder.** `ui/builder/` holds the sections (`sections/`), the pickers, the
change confirmation (`changes.tsx`), the session and drafts, and `registry.tsx`, which says which
sections exist and what each says about itself — and nothing about how they are arranged.
`NarrowBuilder` scrolls them under the rail; `desktop/DesktopBuilder` sets them out as tabs with a
reading sidebar. Levels and Planned are one section, the Progression list. Shared code never imports `narrow/scroller` or
`rail`. Two known exceptions: the picker still uses narrow's `hold` and sheet host (which the desktop
docks in its sidebar), and the Sources section is the content manager (`content-management/character.tsx`),
which imports `obsidian`. The seams that differ are:

- **`builder/nav.tsx`**: register a card, jump to a card. The narrow scroller and the desktop tab shell
  each answer it, so Review's "go to this choice" works in both.
- **`builder/detail.tsx`**: how a thing is read. Narrow holds a row and a sheet opens; desktop hovers
  and the sidebar shows it. With `inlinePicker` on, a choice's options open under its row (`usePickerSlot`)
  and are read in that same sidebar, so there is no dialog with a column of its own. Sections render `InfoRow`;
  a filled choice is a `Readable`, a button that does its own thing on a tap and reads as what was chosen.
- **`builder/features.ts`**: `BuilderFeatures` flags for what a layout opts into (per-level HP, options that
  open under their row, search in pickers, row removal, custom items, Browse, Sources, Notes...). Each is written once as a shared
  component; narrow sets none today, so adding one to a phone is a flag in `NarrowRoot` and a CSS job.
  `tests/builder-model.test.ts` fails if a shell stops naming every flag.

New builder behaviour goes in `ui/builder/`, never in a shell.

**What something brought is a tree** (`core/resolver/grant-tree.ts`, drawn by `builder/grants.tsx`).
It is read from the `origin` every resolved element and pending choice carries, so it can't disagree
with the resolver. A choice's children are what its picks brought, not the picks, which the choice's
row already names. Innate spells are listed too, and an element staged by character level lists what
its later levels bring as `upcoming` nodes (drawn faded, still readable) — read from the content,
since the resolver never collected them. Skills and languages fold into one row per parent, in
`grants.tsx`, which is presentation. Origin hangs one tree under the species and one under the
background; anything that owns grants can do the same. Each origin's tree (`originChildren`) is
headed by its ability score increases (`builder/origin-asi.tsx`), which take the ability-point
choices out of the rows below; its reading offers the reassign-points optional rule. Both readings
of the increases are always declared and the unused one is *parked* (`CollectResult.parked`,
counted as live), so the rule switches without costing picks — see `docs/schema.md`.

**The Progression list** (`sections/progression.tsx`) is one ordered list: the levels taken, a draggable
PLANNED divider, then the queue. Reordering it is the progression spec's conflict rule, and these are the
parts worth knowing before you touch it:

- **The machine is pure** (`reorder/machine.ts`). It knows no DOM, React or dnd-kit: it takes the pointer's
  position in the list and the measured heights and returns the proposed order, the dragged *group* (an
  anchor, always the lowest level, plus a tail of its higher levels) and whether the anchor is being held
  back from a lower level of its class. Every transition is pushed on a stack with the pointer position it
  fired at and undone at that same position, so a drag is exactly reversible, handoffs included. A fresh
  transition is only looked for in the direction the top of the stack was travelling. Tested in
  `tests/reorder-machine.test.ts` with the spec's own examples.
- **dnd-kit only supplies the gesture.** Sensors, keyboard and auto-scroll are its; `collisionDetection`
  returns nothing, and `ReorderList` reads the pointer itself (dnd-kit's delta folds in scroll, which is
  wrong here) and draws the gap, the floating group (inside the view, not a portal) and the lift cue.
  The handle element is never unmounted mid-drag: a touch keeps sending events to the element it began on.
- **A drop is one `reorder` change** through `previewChange` / `commitChange`, so it gets the same
  confirmation as any edit, and it is one `mutateBuild` — one write, which is what "one undo entry" means
  here (the builder session discards or saves as a whole; there is no per-edit undo). The list holds the
  proposed order while the confirmation is up and snaps back if it is cancelled.
- **Every level's class level survives a reorder**, because the conflict rule keeps each class in order.
  So an item is keyed by `class#classLevel` and a reorder only moves levels between the two lists and
  between classes. `build.planned`'s array order *is* the queue; `normalisedQueue` repairs it and
  `reorderProgression` writes it. The look-ahead the list shows (levels the queue doesn't mention) is
  written into the queue only when dragged, and `trimQueue` lets go of what is still in default order.
- **Folding is an override, not a state** (`reorder/fold.tsx`, the `foldOnDrag` feature flag): a card's own
  expanded state is untouched and `useCardShown` just lays the drag over it. Desktop folds; narrow doesn't
  yet, so the group is drawn from headers (`Layout.groupCard`) whatever the cards measure.
- **Scroll anchoring** (`keepInPlace`) scrolls by how far the held card moved when the cards above it
  folded. Where the scroll is already at its limit it adds `padding-top` to the list for the length of the
  drag instead, so the card stays under the thumb. Something that folds by a CSS transition (the add-level
  buttons, which ride on the divider's item through `renderLeading`) is waited out: the card is held still a
  frame at a time and the list is measured only once `layoutTransitions` reports nothing running.
- **A planned card reads like a taken one** because it is drawn from a projection (`projectProgression` in
  `sections/planned.tsx`): the build with the whole list taken, in order, up to level 20, resolved. Its
  choices are the projected character's, and `ChoiceWriterContext` sends their answers to the queue
  (`setPlannedChoice`) rather than to a level. Nothing is planned, and no divider drawn, before a first class.

The narrow layout's own rules:

- **Tap interacts, hold reads.** One hook (`narrow/hold.ts`) and the innermost target
  under the finger wins, which is how a roll box inside a feature row shows its
  breakdown rather than the row's text.
- **The narrow layout owns its scroll container** (`narrow/scroller.tsx`), because
  sticky section headers only work if the scroller is in our tree. The view's element
  stops scrolling via `shell.setLayout`.
- **The scroll maths is pure** (`narrow/scroll.ts`): rail scrubbing, detents, snapping
  and the active section are plain functions over stop positions, and tested as such.
- **Tuned values live in `narrow/constants.ts`**, user-facing ones in
  `settings.narrow`. Everything in the spec's section 10 is one of the two.
- **Every CSS rule styling a `<button>` needs two classes.** Obsidian fills bare
  buttons at specificity (0,1,1), so a one-class rule loses and the button keeps
  `--interactive-normal`. The narrow layout's button selectors carry a `.dg-layout`
  prefix for exactly this reason.
- **Sheet and builder switch through the pane menu**, via `onPaneMenu` in `view.ts` —
  not `addAction`, which adds a header icon the narrow layout has no room for. Switching
  is `this.leaf.openFile(...)` on the counterpart file: same tab, and the view already
  rebuilds around whatever file it is given. Leaving the builder that way unmounts it,
  which is what hands its unsaved work to the draft.
  The UI adds its own items to that menu with `useMenuItem` (`shell.addMenuItem`): the
  sheet's event log, a sheet in both layouts, is one.
- **`layout.5e` is the per-character layer.** Styling and narrow preferences resolve in
  the design spec's order: the character's `layout.5e`, then plugin settings, then the
  theme — `resolveNarrow` and `resolveAccent` in `settings.ts`. An absent field is not an
  override, which is what keeps a plugin-wide change reaching every character that has
  not said otherwise. Rail order and side live here when a character wants its own.
- **The rail highlights on the tap, not on the scroll.** A tapped section becomes active
  immediately (`motion.intent`) and holds until the glide lands or the reader takes over.
  Deriving it from scroll position alone makes the highlight lag the whole animation and
  land on the section above whenever the final position is a rounding error short.
- **Anything a bottom sheet shows while it stays open must read from the store**, not
  from props. The sheet host sits above the component that opened it, so React renders
  the host first and a prop-derived value is always one update behind — which is exactly
  the case the resource menu exists for.
- **Back closes one sheet.** Obsidian's Android back handler pops its own internal stack of
  modals and menus before it leaves the app, and the only public way onto that stack is to
  open a `Modal`. So each open sheet layer claims back through `shell.claimBack`, which on
  a phone opens a hidden `Modal` (`src/obsidian/back-button.ts`); closing it by back or
  Escape closes that layer. In a desktop Obsidian, `history.back()` pops the same stack,
  which is how to test it over CDP.
- **The shell boundary** (`narrow/platform.ts`) carries the things only Obsidian can
  do — vibrate, set the title, open the sheet, reclass the container — so narrow
  components don't import `obsidian` for them.

## Things worth knowing before you change them

**The resolver is pure and runs twice when live state is supplied.** Pass A computes
resource maxima and slot counts (the fold rules the event log needs); the state is then
folded; pass B recomputes with the active effects' modifiers included. Both passes are
cheap. Don't try to collapse them — the circularity is real.

**Stats resolve lazily with cycle detection** (`src/core/resolver/stats.ts`). A CON
modifier feeding HP works without a hand-written evaluation order. A stat that depends
on itself reports `expression-cycle` and returns 0 rather than looping.

**Stacking.** `base` candidates compete and the highest wins — including the stat's own
computed base, which is how unarmoured AC loses to chain mail. Modifiers sharing a
`stackKey` don't stack. `min` is a floor, `max` a ceiling. Modifiers with a `when` never
fold into the value; they attach as annotations.

**Choice answers are stored where the choice was declared.** A choice in a class or
subclass `levels` entry is written to that build level; a choice on an element goes in
`build.choices`. This is what makes a repeated id (an ASI at 4, 8 and 12) unambiguous.
`answerFor` in `collect.ts` reads both places so hand-edited files still work.

**Filter criteria are ANDed.** `{ kind, ids }` narrows; it does not union. Getting this
wrong made every skill appear in a six-skill choice.

**Degradation is a feature, not error handling.** Unknown parts, ops and stat paths are
kept and surfaced as diagnostics with the text still displayed. Only a missing `id`,
`kind`, `name` or `source` makes an element unusable. Preserve this when adding checks.

**Every builder edit goes through `previewChange` / `commitChange`**
(`src/core/resolver/validity.ts`). Validity is never stored: a pick is live if the
current selections lead the collector to the choice it answers. So clearing an option
leaves its dependants in the file, inert, and putting the option back revives them with
nothing having been remembered. The one rule: a change that puts something **new** in
place of the old option removes what depended on it for good; a change that only takes
an option away invalidates it reversibly. Adding a level, removing a level and editing a
choice all come through the same two calls.

**The builder is ephemeral once a character exists** (`ui/narrow/session.tsx`,
`CharacterStore.beginEdit`). A session holds writes to `build`, `spells` and `inventory`
in memory — other kinds still write through, which is what keeps the sheet's hit points
working in another pane. Leaving the builder discards the session and leaves the work in
a draft (plugin data, keyed by folder), so the sheet shows what is saved. Making a
character for the first time saves live instead, decided once when the builder opens.

**Starting ability scores have three tile centres.** `builder/score-tile.tsx` is one frame
(header, bonus flanks) around a reel (point buy steps it), a plain number or a dashed cutout
(rolled and standard array). The pool methods' rules are `builder/ability-pools.ts`: chips are
`pool:slot`, so two 14s are two chips, and `assign`, `unassign`, `setValue`, `switchMethod`
keep `build.abilities.base` and the chips in step — tap-then-tap and drag both call them. A roll
method (`roll-methods.ts`) is a range and a roll; typing a value reads only the range. A chip's
roll is the same `Reel` labelled round its range, so it spins forwards onto a value already
decided. In a pool method `base` can be missing an ability; read it with a default.

**Picks for levels not yet taken.** `build.planned` queues choices by class and class
level, never by character level, so taking a Fighter level leaves the Wizard plans
alone. `addLevel` applies and consumes the queue; `removeLevel` demotes that level's
picks back into it. A class's class level is how many `levels` entries it has, which is
why nothing renumbers. See `src/core/resolver/levels.ts`.

**What a caster may learn is a reach, not a total** (`core/resolver/spell-reach.ts`). For each
spell level, the most spells of that level or higher the class could have come to hold: the
spells gained plus the swaps allowed (`spellcasting.swap`) at the class levels where that level
was already learnable. It is worked out from the class's tables and the levels in `build`, so
the spells file stays a flat list with no history. Each class learns to its **own** slot table's
ceiling, never the multiclass one. The builder's swap budget compares the session's working copy
with `store.editBase`. See `docs/specs/spellcasting-spec.md`.

**A spell at higher levels is data on its action** (`core/resolver/scaling.ts`,
`docs/specs/spell-scaling-spec.md`). `scaling.level` tiers replace an action's fields by character
level and are laid over the definition before anything is substituted; `scaling.slot` steps are
added per slot level (`addDice` in `core/dice.ts`) into `atSlot`, which the sheet reads back with
`actionAt` for the slot spent, the pact level or an innate `castAt`. A spell's action never names a
slot in its `cost`: casting spends it, and the detail sheet's `SlotStepper` chooses which.

**Explaining a number.** `resolver/explain.ts` turns a stat's recorded contributions
into the lines a roll sheet prints, and `resolver/attacks.ts` assembles weapon attacks
from equipped items — the one reading the resolver doesn't do itself. Both are in core
so the wording is testable without a view.

**Money is an opening balance plus the log** (`core/currency/ledger.ts`). `inventory.currency`
(and each of `inventory.accounts`) is what an account opened with, which is where the builder's
starting gold goes; every change after that is a `coins` event in `state.5e`, carrying the coins
as actually applied after change was made and the amounts as typed. So the event log is the
transaction log and its undo is the purse's, and a balance is never stored to drift. Every change
goes through `store.moveCoins` — except in the builder, whose purse
changes the opening balance (`openWith`), so its edits are held and discarded with the session. A
purchase in the shop is one of those transactions, the item's name its note; undoing it gives the
coins back and leaves the item. A deleted account is marked `closed`, never removed, after its coins
move to on hand as one event (`to` on a `coins` event names where they went), so an undo brings both
back. Denominations are a table (`currency/denominations.ts`), not
code: nothing else knows a gold piece is a hundred copper.

**Resource and pool keys.** A resource id containing `:` is used as-is; otherwise it is
namespaced by its owning element (`srd:barbarian:rage:rages`). Pool targets in the event
log are `slots.<n>`, `pact`, `hitDice.<die>`, or `resources.<key>`; `bucketOf` and
`canonicalPoolKey` in `fold.ts` normalise them.

**Patches are an overlay inside the index build** (`docs/patches.md`). A `.5epatch` changes
entities by id, never by source. `ContentIndex` applies the enabled patches once per configuration
(memoised by the sources' keys and pins and the layers' hashes, `overlay-cache.ts`): after
first-wins shadowing, before kinds, aliases and tags are indexed, shipped patches in load and
manifest order and then local ones. Nothing downstream knows patches exist — the resolver never
applies one — so a patch never needs a code path of its own. A source is identified by its
`SourceKey` (`${type}:${location}#${manifest id}`), never its folder, and shown by its manifest
`name`. Which sources and patches are in force for a vault or a character is
`effectiveSources` (`core/sources/scope.ts`), the one place the layering lives.

**Writes are debounced and batched.** `store.update` stages a file and schedules a flush;
`store.updateMany` stages several so a level-up writes them together. Serialisation
happens before any write begins. The store ignores the vault `modify` event for content
it just wrote, and reloads for anything else.

## Testing

- `tests/expr`, `tests/content`, `tests/state`, `tests/resolver` cover the engine with
  synthetic fixtures.
- `tests/srd/` resolves the real content in `content/` and asserts the numbers
  longhand: `sources.test.ts` for source-wide checks, then one file per class
  (`paladin.test.ts`). It catches content mistakes as well as code mistakes — when you
  convert a class, add its own file rather than editing a shared one, so parallel
  conversion sessions never touch the same test.
- `tests/store.test.ts` runs the store against an in-memory vault adapter.
- `tests/ui.test.tsx` renders the sheet and builder to static markup, so a crash in a
  panel fails a test instead of showing a blank pane. It covers both layouts.
- `tests/narrow-layout.test.ts` covers the layout decision and the rail's arithmetic;
  `tests/levels.test.ts` the level and queue operations; `tests/validity.test.ts` the
  invalidate-versus-remove rules; `tests/diff.test.ts` the save's change list;
  `tests/explain.test.ts` the breakdown wording and the dice.

For a real end-to-end check, run the plugin in an actual Obsidian and screenshot it. This
works on a headless machine: `docs/visual-testing.md` has the recipe (a private
`kwin_wayland --virtual` display, Obsidian over CDP, and `scripts/obsidian-cdp.mjs` to drive
it and capture PNGs). Use it whenever a change is about how something looks or which layout
gets it. **Restore `~/.config/obsidian/obsidian.json` afterwards** (the doc says how),
since registering a vault changes which one the user's next launch opens.

## Converting content

Use the `convert-5e-content` skill, which reads `docs/conversion-guide.md` for how to
decide what text becomes, and `docs/schema.md` for what the fields mean. Never write
into `content/core/` — that is the plugin's own kind and stat-path definitions.

The converter agents and skills live in `.claude/agents/` and `.claude/skills/`;
`docs/plans/srd-conversion.md` says which wave each agent is for. `docs/conversion-guide.md`
is written for people and LLMs alike.
