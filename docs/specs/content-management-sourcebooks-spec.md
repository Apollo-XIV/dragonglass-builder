# Content Management: Sourcebooks screen (narrow view)

Status: draft, phase 2 of the sources rework. Builds on `content-management-main-screen-spec`.
Design canvas (mockups, the vault screen is clickable):
https://claude.ai/artifact/YARTXJSikBrzcXF9LW9Duc

Three artboards on the canvas:

- **Sourcebooks · vault** (interactive): the screen at vault scope.
- **Sourcebooks · character override**: the same screen at character scope.
- **Sourcebook card**: what you see when you hold a row.

## Purpose

The Edit screen behind the main screen's **Enabled Sourcebooks** card. It's the editor for the
sourcebook and ruleset **allow-list**: which books this table plays with.

The allow-list's meaning is fixed by phase 1, and the screen says it in plain words:

- **Unticked books** are hidden in the builder (a wall) and filtered out of the browser by
  default (liftable).
- **Characters keep what they already have.** Unticking never removes an option a character
  already uses.

## Navigation and host

- Opened by the **Edit** button on the main screen's Sourcebooks card.
- Pushes within the host (sheet or full page, per the main-screen spec), with a back arrow. No
  stacked sheets for the screen itself.
- Wide view: renders in the sidebar. Same component, no layout changes beyond width.

## Layout, top to bottom

1. **Header row**
   - Back button (chevron, `aria-label` "Back to Content Management").
   - Title "Sourcebooks".
   - Subtitle: scope label in italics, then `· N of M allowed`. Vault scope: *Vault-Wide*.
     Character scope: the character's name.
   - Right side, when present, in this order:
     - **New badge** (blue, sparkle icon, "1 new"). See New books.
     - **Warning badge** (amber, triangle icon, count). Character scope only. See Books in use.
     - **Reset icon button** (character scope only, when this section has overrides). Same
       behaviour as the main-screen spec: confirm dialog, then remove the character's
       sourcebook and ruleset overrides.
2. **Explainer.** One short paragraph.
   - Vault scope: "Pick the books this table plays with. Unticked books are hidden in the
     builder and filtered out of the browser. Characters keep anything they already use."
   - Character scope: "Changes here apply to `<name>` only. Rows marked ● differ from the
     vault."
3. **Ruleset toggles.** A two-column grid of toggle buttons, one per ruleset ("2014 rules",
   "2024 rules"), each with a sub-line book count. On: accent border and tint plus a
   checkmark. Off: neutral, and the sub-line adds "· hidden". Generate one per ruleset present
   in the catalog, not a hard-coded pair.
4. **Search field.** Matches name and abbreviation, case-insensitive. While a query is active,
   every group with a match is forced open, and groups with no matches are hidden.
5. **Category groups**, in this fixed order: Core, Supplement, Setting, Adventure, Playtest,
   Homebrew. Hide groups with no books.
   - The group header has two hit areas:
     - Left: chevron + name + count ("3 of 4") + optional new or warning icon. Tapping it
       collapses or expands the group.
     - Right: a **tri-state checkbox** for the whole group (all, some, none). Tapping it
       allows all books in the group if not all are allowed, otherwise hides all. It only
       acts on books whose ruleset is on.
   - Default open state: groups open, except Adventure and Playtest, which start collapsed.
     Remember the open/closed state per vault (UI state only, not config).
   - **Book row:** name; a meta line with the abbreviation (italic), a ruleset tag, and
     optional **New** or **ruleset off** markers; a checkbox on the right. Minimum height 56px.
6. **Footer hint.** "Tap to allow or hide · hold a book to see what it is"

## Interactions

- **Tap a row:** toggles that book. The change applies immediately, no save button, and goes
  through the existing undo/log system.
- **Hold a row** (long press, about 500 ms): opens the Sourcebook card. Desktop: right-click /
  `contextmenu` does the same. A tap after a hold must not also toggle.
- **Ruleset off:** books in that ruleset are **dimmed (opacity ≈ 0.45), not unticked.** They
  show "ruleset off", their checkboxes are inert, and they don't count towards totals. Each
  book keeps its own tick, so turning the ruleset back on restores exactly the previous picks.
  Effective allowed = ruleset on **and** book ticked.
- **Group checkbox:** described in Layout, item 5.

## New books

A sourcebook is **new** when it's in the catalog but the user has never made a choice about it
in this scope (it arrived with a source add or update).

- New books **arrive unticked** (the allow-list is a wall, so it doesn't quietly grow).
- Markers:
  - Header badge "N new"
  - A sparkle icon on the group header
  - "New" on the row
  - The main-screen Sourcebooks card shows the same badge, per the main-screen spec's badge
    pattern.
- The new state clears when the user toggles that book, toggles its group, or taps the header
  badge ("mark all as seen").
- Persist a per-scope set of seen sourcebook ids. A character scope with no overrides inherits
  the vault's set.

## Character scope

- The same screen, with overrides stored per character on top of the vault's allow-list (phase
  1's scoping).
- **Override marker:** a small accent-coloured dot before the name on any row whose effective
  state differs from the vault's. The same goes for a ruleset toggle that differs.
- **Books in use.** When a book is hidden for this character but the character already has
  options from it:
  - The row gets an amber note under the meta line: "`<name>` already uses N options from
    this book. They stay, but can't be picked again."
  - The group header gets an amber triangle icon.
  - The screen header's warning badge counts the affected books.

  This is the allow-list-violation treatment for this screen. The builder and sheet treatment
  is separate.

## Sourcebook card

A transient sheet over the screen (mobile), or a popover anchored to the row (wide view).
Dismiss by dragging down, tapping outside, or pressing Escape.

- **Top:** an abbreviation tile (accent tint), the full name as heading, and chips for
  category, ruleset and status. Status is one of: **Allowed** (green), **Hidden** (neutral),
  **Hidden by ruleset** (neutral).
- **Description:** `sourcebook.description`. If it's missing, show "No description provided
  by this source."
- **Detail list:**
  - **Supplied by:** source manifest name or names. If shadowed, list all of them with the
    winner first.
  - **Licence:** `sourcebook.licence`
  - **Used by:** at vault scope, "N characters"; at character scope, "`<name>` uses N options".
    Hide the row if usage can't be computed yet.
- **Actions:**
  - **Browse its content** (primary): calls the placeholder browser hook (below) with this
    sourcebook as the filter.
  - **Hide this book / Allow this book** (secondary): toggles, and the label follows the state.

The card is a standalone component, `SourcebookCard`, because it will be reused by the
browser's sourcebook chips and the builder ("what is ERLW, should I ask my DM?").

## Placeholder: content browser hook

The content browser doesn't exist yet. Add **one** reusable entry point now and route every
"open in browser" action through it:

```ts
// src/ui/browser/open-content-browser.ts
export interface BrowserFilter {
  kind?: string;
  sourcebook?: string;    // sourcebook id
  text?: string;
  entity?: string;        // entity id, for "show me this thing"
}

/** PLACEHOLDER until the content browser is built. Keep the signature stable. */
export function openContentBrowser(app: App, filter: BrowserFilter): void {
  new Notice("The content browser isn't built yet.");
  console.debug("[dragonglass] openContentBrowser (placeholder)", filter);
}
```

Leave a `TODO(content-browser)` comment at the definition so it's easy to find later.

## Components

Suggested split. Names are at the implementer's discretion.

| Component | Notes |
|---|---|
| `SourcebooksScreen` | Owns query and collapse state, reads and writes the allow-list for the scope |
| `RulesetToggle` | Toggle button with label, sub-line and pressed state |
| `CollapsibleGroup` | Generic: header (label, count, icon slot), tri-state checkbox, body slot. Expect to reuse it for shipped-patch groups on the Sources/Patches screens |
| `TriStateCheckbox` | `checked` / `mixed` / `unchecked`, renders `aria-checked="mixed"` |
| `SourcebookRow` | Name, meta line, markers, checkbox; tap and hold handlers |
| `SourcebookCard` | See above; standalone |
| `Badge` | Shared with the main-screen spec (new / warning variants) |

## Data

From the phase 1 `Catalog` layer:

- `filter(scope)`: the effective allow-list and where each part came from. Used for the ticks
  and for the character-scope override dots.
- `sourcebook(id)`: name, abbreviation, category, ruleset, description, licence.
- `sources(scope)`: which sources supply each sourcebook (for "Supplied by" and for listing
  only books from enabled sources).
- Allow-list writes: through the phase 1 config setter for the scope. Ruleset toggles and book
  ticks are stored independently (that's what makes "ruleset off" non-destructive).
- **Needed, may not exist yet:** a usage query, roughly
  `usage(sourcebookId, scope) → { characters: number, options: number }`. It powers "Used by"
  and the character-scope in-use notes. If it isn't cheap to add now, hide those parts behind
  its absence rather than blocking the screen.

## Styling

The mockup hexes are illustrative. Map them to Obsidian theme variables where they exist
(`--interactive-accent`, `--background-secondary`, `--text-muted`, `--text-warning`, etc.),
so the screen follows the user's theme.

- Touch targets ≥ 44px. Rows ≥ 56px.
- Small grey text must keep 4.5:1 contrast on its background.
- Hit areas are real `<button>`s, `aria-pressed` on toggles, `aria-expanded` on group headers,
  and an `aria-label` on icon-only buttons and the group checkbox ("Allow all Setting books" /
  "Hide all Setting books").

## Out of scope

- The content browser itself (placeholder only)
- Allow-list violation treatment in the builder and sheet
- Sources and Patches Edit screens

## As built

Where the build had to decide something the spec leaves open, or departs from it:

1. **How ticks and ruleset switches are stored.** Both live in the existing `sourcebookFilter`,
   read as two independent facets (`ui/content-management/sourcebooks.ts`). A ruleset off is a
   `ruleset:<r>: exclude`; on is no entry. The first tick or untick writes every book in scope down,
   `include` or `exclude`, so a book that arrives later is mentioned by neither and the includes
   keep it out. Phase 1's include/exclude filters still read correctly; an old `ruleset:2024:
   include` is rewritten as excludes for the other rulesets the next time a switch is touched.
2. **An empty filter is no allow-list.** Until something is ticked or unticked, every book is
   allowed, so a new book on a fresh vault arrives ticked (and marked New). It arrives unticked once
   the list exists.
3. **Every book unticked** writes an `exclude` for each, which hides them all; but with no
   `include` left, a book that arrives after that is let in. A sentinel entry would close the gap,
   but it would also leak into exported table profiles.
4. **Books that name no category** are listed last, under "Uncategorised" (the SRD books name none).
5. **No undo.** The allow-list is plugin settings or `sources.5e`, and neither has an event log;
   each change is written at once, and a character's changes are undone with the section's Reset.
6. **Seen books** are `seenSourcebooks` on `SourcesConfig` and `SourcesFile`. The first time the
   vault's index is built, everything already loaded counts as seen, so an existing vault doesn't
   open with every book marked New. A character with no allow-list of its own shares the vault's
   list (marking seen there marks the vault's); its first tick gives it its own copy, and Reset
   removes it along with the allow-list.
7. **Usage.** At a character's scope, `heldBySourcebook` (`core/content/allow-list.ts`) counts the
   distinct things the character holds from each book: species, background, classes, picks and
   spells, not items (as with `allowListViolations`). At the vault's scope "Used by" is hidden:
   counting every character means reading every character folder.
8. **The New badge** uses the content manager's existing `new` state colour, so it matches the
   Sources card's badge for a new source.
9. **The card's mode** is chosen by the screen's own width: a popover at 600px and wider, a sheet
   below. Escape and a phone's back step out one layer at a time — the card, then this screen,
   then the modal — through the shell's `claimBack` (a keymap scope on a desktop).
