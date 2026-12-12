# Content Management: main screen (narrow view)

Status: draft, phase 2 of the sources rework (see `sources-ui-brief`).
Covers the **main overview screen only**, on mobile / narrow view. Section detail
screens, the import flow and the wide-view layout are specced separately (see Out of scope).

## Purpose

An at-a-glance overview of the vault's (or character's) content configuration. **Read-only.**
Anything you can change lives behind a section's Edit button, on its own screen with room
for detail. Keeping this screen calm is the point; resist adding controls to it.

## Structure

One screen component that is **hosted differently depending on where it's opened from**. The
screen itself never assumes it's in a sheet; the host supplies the container.

- **Vault-wide:** opened from a "Manage Content and Sources" button in settings, which replaces
  the existing sources controls there. It follows the same presentation pattern as the theme
  browser (bottom sheet over settings, or a page, whichever the theme browser does).
- **Per-character:** opened by tapping the sources file in the character folder. It fills the
  page/tab (no sheet).
- **The builder's Sources tab** (as built): the same per-character screen, filling the tab. Each
  Edit screen, and every screen it pushes in turn, opens as a layer in the builder's sidebar
  rather than in place, so the overview stays beside it and the sidebar's trail ("Sources › System
  Reference Document 5.1 › its location") is the way back; the screens' own back arrows are
  hidden there. Leaving the tab closes them (`pushed.tsx`).

Contents:

- **Title:** "Content Management"
- **Subtitle (scope label):** italic. "Vault-Wide" at vault scope. At character scope it names
  the character (proposed). There is **no scope switcher**: scope is decided by the entry
  point above.
- **Top-right:** import/export button (see Import/export menu).
- **Body:** three section cards, in this order: **Sourcebooks, Patches, Sources.**

## Layout rules

All three cards use one shared component. The card has a header (always visible) and a dark
body holding the rows (scrollable).

Vertical space is shared by this rule:

1. Available height `A` is the height of the host (sheet or page) below the title block. Each section starts
   with an equal share, `A / 3`.
2. A section whose natural height (header + all rows) is at most its share takes its natural
   height. The unused space is pooled and split equally among the sections that still need
   more. Repeat until nothing changes.
3. A section that needs more than it is allocated is capped, and its **body scrolls**. The
   header never scrolls.
4. If all three fit within their share, none scrolls, and the leftover space stays empty at
   the bottom of the screen.
5. Each section always keeps at least its header plus one row visible.

The scroll body shows a thin scrollbar on its right edge when it overflows.

## Shared section component

Name at the implementer's discretion (`SectionCard` or similar).

- **Header:** title; optional italic description line; badges; reset button (character scope
  only); Edit button (purple pill with pencil).
- **Body:** a list of rows. **Each row is built by a renderer the section supplies**; the
  shared component knows nothing about what a row contains.
- **Empty state:** a one-line message per section. The Sources empty state should point at
  adding a source (copy TBD).

## Header controls

**Badges.** A small badge with a count sits in the header when the section has items needing
attention. The affected rows carry the same badge icon, so you can see which ones. Details
live in the section's Edit screen. The sections supply their own states:

- Patches: stale, orphan
- Sources: error, missing, new, update available

**Reset (character scope only).** A small icon button, no text label, shown only when that
section has character-level overrides of the vault settings. Tapping it opens a confirmation
dialog that says exactly what will happen (the character's overrides for this section are
removed and it goes back to the vault's settings). Nothing changes until confirmed.

**Edit.** Opens that section's detail screen. On mobile this is a push within the host
(back arrow), not a second stacked sheet. Until a section's detail screen is built, Edit opens
a stub or the phase 1 adapted UI.

## Sections

### Sourcebooks ("Enabled Sourcebooks")

- Lists **only enabled sourcebooks**: those supplied by enabled sources that pass the
  effective allow-list. Disabled or unticked books don't appear.
- Row: name, abbreviation, category (grey, secondary). Example:
  `5e Player's Handbook  PHB • core`.
- Categories: core / supplement / setting / adventure / playtest / homebrew.
- No checkboxes here. Ticking and unticking (the allow-list) happens in Edit.

### Patches

- Lists **all** patches in scope, shipped and local. Disabled ones are shown greyed out.
- Row: name, file path (secondary), edit count, last-updated time. Lock icon: read-only (see
  Open questions, 2).
- The section header carries the description: "Files containing edits and additions to
  entities added by sources."

### Sources

- Lists **all** sources in scope, shown by manifest name. Disabled ones are shown greyed out.
- Row: name, repo or path (secondary); on the right, its sourcebook count and ruleset badge
  (see Open questions, 1). Lock icon: read-only (see Open questions, 2).

## Import/export menu

The top-right button opens a small in-page overlay menu (a box anchored under the button):

- **"Currently using: `<profile file name>`"**: grey header line. Shows `· modified` when the
  current settings no longer match the imported profile. Hidden if no profile has ever been
  imported. Suggestion for detecting "modified": compare `buildProfile(scope)` with the
  profile as imported.
- **Import from file**: starts the import flow (separate spec).
- **Export current settings**: builds a `.5etable` from the current scope with `buildProfile`
  and hands it to the platform's save/share.

## Data

Everything comes from the phase 1 `Catalog` query layer:

- `sources(scope)`, `patches(scope)`, `locations(scope)`: rows, enabled state, and state
  counts (new, missing, stale, errors)
- `filter(scope)`: effective allow-list, used to decide which sourcebooks appear
- `sourcebook(id)`: name, abbreviation, category
- `buildProfile`: export, and the "modified" check

## Out of scope (separate specs)

- Section detail screens: Sourcebooks (allow-list, categories, ruleset switches), Patches,
  Sources (locations, pins, shipped patches, order)
- Import flow: preview via `planProfile`, explicit pin-change callouts, scope pick
- Stale and orphan review
- Wide-view layout (same components, section detail opens in the sidebar)

## Open questions

Each is answered below with what was built; the first, third and fourth are defaults that are
easy to change.

1. **What goes on the right of a Source row?** Proposal: sourcebook count and ruleset badge
   (e.g. "3 books · 2024"), with pin and update state as badges.
   *Built as proposed: "3 books · 2024", with update available as a badge.*
2. **What does the lock icon mean** on a Patches or Sources row: shipped and uneditable, or
   locked-on by the manifest, or something else?
   *Decided: **read-only**.* A source is read-only when it is fetched or packed (a GitHub repo, a
   URL, a zip) rather than files this device writes (a vault folder, a local path). A shipped patch
   follows its source. A local patch carries `readOnly` on its entry: one imported from a file
   (found dropped into the vault, or written by a profile import) starts read-only, one created
   fresh starts editable, and the person can switch it in the Edit screen.
3. **Badges:** one badge per state kind, or one combined count per header?
   *Built: one badge per state kind, most pressing first.*
4. **Row tap:** does tapping a row do anything (for example, open that item in the Edit
   screen), or is the Edit button the only way in?
   *Built: the Edit button is the only way in; a row does nothing on a tap.*
