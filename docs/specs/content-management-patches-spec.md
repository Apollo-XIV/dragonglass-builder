# Content Management: Patches screen (narrow view)

Status: draft, phase 2 of the sources rework. Builds on `content-management-main-screen-spec`
and `content-management-sourcebooks-spec`. It reuses that spec's components and its
`openContentBrowser` placeholder.

Design canvas: https://claude.ai/artifact/GzgTsVYY7DwrzuA3ZkQtdb

- **Patches · vault** (interactive): the list screen. Toggles, radios, reorder mode and the
  + menu all work.
- **Patch detail · My Fixes**: the screen you get by tapping one of your patches.

## Purpose

The Edit screen behind the main screen's **Patches** card. It does three jobs:

- Turn patches on and off.
- Set the order of your own patches.
- Configure the optional house rules that ship inside sources.

The detail screen manages one local patch: its settings, what it changes, and its stale state.

## The one rule: higher wins

Everything on the screen is shown in **priority order, top wins**. The explainer says so:
"Patches change content from your sources. When two patches change the same thing, the one
higher on this screen wins."

That maps onto the engine's apply order (sources → shipped patches → local patches, with later
applies winning) like this:

- **Your patches** come first on screen, because local patches apply last.
- Within Your patches, **row 0 is applied last**. Display order is the reverse of apply order.
  Keep the conversion in one helper so nothing else has to think about it.
- **From your sources** comes second. Source groups and the rules inside them are listed in the
  same top-wins order, derived from the engine's actual shipped-patch apply order. Their order
  is shown but not editable.

## Navigation and host

Same as the Sourcebooks screen:

- Opened from the main screen's Patches **Edit** button.
- Pushes within the host with a back arrow.
- Rendered in the sidebar in wide view.
- Tapping one of your patches pushes the **detail screen** the same way.

## List screen, top to bottom

1. **Header row**
   - Back button and the title "Patches".
   - Subtitle: scope label in italics, then `· N of M of yours on`.
   - Right side:
     - **Badges**, one per kind, using the main-screen badge pattern: stale (amber, triangle)
       and orphaned (blue-grey, link-broken icon). Each shows a count of edits across your
       enabled patches.
     - The **reset icon** at character scope (see Character scope).
     - A **+ button** (`aria-label` "Add a patch").
2. **+ menu.** A small anchored overlay, the same style as the main screen's import/export
   menu:
   - **New empty patch**: asks for a name, then creates `.dragonglass/<slug>.5epatch` with you
     as author. It's added at the top of Your patches, switched on.
   - **Import a .5epatch file**: opens a file picker and copies the file into `.dragonglass/`.
     If a patch with the same id already exists, ask: replace it or keep both. The import is
     added at the top, switched on.
3. **Explainer**, worded as in the section above.
4. **Your patches**
   - Section label, with a **Reorder / Done** pill on the right.
   - Rows sit in one dark rounded panel with dividers.
   - Normal mode, left to right:
     - **Switch** (on/off, `aria-label` "Turn off <name>").
     - **Name**, with a lock icon if the patch is read-only.
     - **Meta line**: `<edits> edits · <authors> · <last edited> · <file name>`.
     - **Tags**: "Default for edits" (accent), "N stale" (amber), "N orphaned" (blue-grey).
     - **Chevron.** Tapping anywhere except the switch opens the detail screen.
   - Off rows dim to about 0.55 opacity.
   - Reorder mode: the switch becomes a grip icon, the chevron goes, and up/down buttons appear
     on the right (44×44, `aria-label` "Move <name> up/down"). Arrows that can't move are dimmed.
     Order saves as you go; "Done" just leaves the mode. Drag-to-reorder can be added later as
     an extra, but the buttons are the baseline.
   - Empty state: "No patches yet. Edits you make to read-only content are saved into a patch,
     or tap + to start one."
5. **From your sources**
   - Section label and a one-line explainer: "Optional rules your sources come with. Turn them
     on or off here; to change one, make your own patch. Yours always win over these."
   - One `CollapsibleGroup` per source that ships patches. It's built without the group
     checkbox. Its header shows the source name, a ruleset tag and an "N on" summary.
   - Items come from the manifest:
     - **Checkbox**: name, description, tick. `default` sets the initial state.
     - **Radio group**: patches sharing a manifest `group` render together under the group's
       name. Exactly one is selected (`role="radiogroup"` / `role="radio"`).
     - **Locked** (`locked` in the manifest): ticked, greyed and inert, with "Always on:
       required by this source".
   - **Hold** an item to open a sheet with its name, description and "What it changes" list
     (the same component as on the detail screen). Desktop: right-click.
   - Sources that ship no patches don't appear. If none do, hide the section.
6. **Footer hint**: "Tap a patch for details · hold a source's rule to see what it changes"

## Detail screen (local patch)

1. **Header**
   - Back to Patches.
   - The patch name as title.
   - The file path as subtitle.
   - A **rename** icon button that opens a small dialog with the name field. It renames the
     manifest name only, not the file.
2. **Settings panel**: three switch rows, each with a hint line.
   - **On**: "Applied to this vault" or "Kept, but not applied". This respects scope (see
     Character scope).
   - **Read-only**: "Locked against edits" or "Edits are allowed". This is a user preference
     on the patch, not a permission. A read-only patch:
     - shows the lock icon,
     - is never offered as an edit target in the editor,
     - can't be the default (below).
   - **Default patch for new edits**:
     - Hint: "Edits to read-only sources save here. You can pick another when editing."
     - Disabled while the patch is read-only, with the hint "Unavailable while read-only".
     - At most one default per vault. Turning it on here turns it off elsewhere.
     - **Vault-wide**, not per character.
     - Turning on read-only, or deleting the default patch, clears the default. The editor
       then falls back to its first-edit behaviour: it creates "My Fixes", or offers a choice
       if editable patches exist. That's the editor spec's problem; just leave no stale
       default behind.
3. **Stale card** (amber, only when stale > 0)
   - "N edits are out of date"
   - "Their source changed these fields after you edited them. Your versions still apply until
     you decide."
   - **Review changes** button, which calls the review placeholder (below).
4. **Orphan card** (blue-grey, only when orphans > 0, informational, not on the canvas)
   - "N edits point at things that no longer exist"
   - "They're kept, and apply again if those entries come back."
   - No action.
5. **What it changes**
   - Section label, with "N edits · M entries" on the right.
   - A panel with one row per **entity** touched, built by grouping the patch's ops by entity
     id. Each row has:
     - **Op chip**: `+` green when it adds (put, include), `−` red when it removes (delete,
       exclude), `~` accent when it changes (set, unset). Use amber instead if any op in the row
       is stale.
     - **Name and kind**, resolved with `entity(id)`. Orphans show the id in italics.
     - **Summary**: "Changed damage, range", "Added 2 maneuvers", "New entry", "Removed". Add
       "· out of date" in amber when stale.
     - **Chevron.** Tapping calls `openContentBrowser(app, { entity: id })`.
   - Show 5 rows, then "Show all M entries", which expands in place.
6. **Details panel**
   - **Authors**: from patch metadata.
   - **Last edited.**
   - **Wins over**: the names of enabled local patches below it, plus "your sources' rules" if
     any shipped patches are on.
7. **Actions**
   - **Send to a source as a pull request** (primary): calls the PR placeholder (below).
   - **Export file**: the platform save/share for the `.5epatch`.
   - **Delete** (danger): opens a confirmation dialog that names the file. It removes the file
     and clears the default if this patch was the default.

## Placeholders

These surfaces aren't built yet. Add them next to `openContentBrowser`, same style: a `Notice`
plus `console.debug`, a stable signature and a `TODO(<surface>)` marker.

```ts
/** PLACEHOLDER until the stale/orphan review screen exists. TODO(patch-review) */
export function openPatchReview(app: App, patchId: string): void;

/** PLACEHOLDER until Send as PR exists. TODO(send-as-pr) */
export function sendPatchAsPR(app: App, patchId: string): void;
```

## Character scope

The same screens, with overrides layered on the vault per phase 1 scoping.

- **Overridable per character:**
  - local patch on/off,
  - local patch order,
  - shipped patch choices (checkboxes and radios).
- Override marker: the same accent dot before the name as on the Sourcebooks screen, on any
  row or option that differs from the vault.
- **Reset icon** in the header (main-screen spec behaviour): it removes this character's patch
  overrides.
- **Vault-level only:** Read-only, Default patch, rename, delete, export, and the + menu.
  These are properties of the patch file itself. At character scope these controls still
  work, but their hint lines read "Applies to the whole vault".

## Components

Reuse from the Sourcebooks spec: `CollapsibleGroup` (with its checkbox slot left empty),
`TriStateCheckbox` (plain two-state use), `Badge`.

New components:

| Component | Notes |
|---|---|
| `PatchesScreen` | List screen. Owns reorder mode and menu state |
| `LocalPatchRow` | Switch / grip, name, lock, meta, tags, chevron / move buttons |
| `ShippedPatchItem` | Renders a checkbox, a locked checkbox or a radio group from manifest data |
| `PatchDetailScreen` | The detail screen |
| `PatchChangeList` | Op-grouped entity list. Used on the detail screen and in the hold sheet for shipped rules |
| `Switch` | 40×24 track, 44px hit area, `aria-pressed` |
| `Tag` | Small inline pill (accent / amber / blue-grey variants) |
| `AnchoredMenu` | Generalise the main screen's import/export overlay if it isn't already |

## Data

From the phase 1 `Catalog` layer and the pure patch functions:

- `patches(scope)`: local and shipped patches, enabled state, order, stale and orphan counts,
  manifest `default` / `locked` / `group`.
- Patch ops (read from the patch): grouped by entity id for "What it changes". Edit count =
  op count.
- `entity(id)`: name and kind for change rows. A missing entity means an orphan.
- `blame(id, path)`: not needed for these screens, but it's what the review screen will use.
- Writes through the phase 1 config setters for the scope: toggles, order, shipped choices.
- File operations (create, import, rename, delete, export, read-only, default) go through the
  vault and the patch file's own metadata. Store the vault default in vault config, not in the
  patch file.
- All of it goes through the undo/log system.

## Styling

Same as the Sourcebooks spec: map the mockup hexes to Obsidian theme variables, use touch
targets ≥ 44px, and keep small grey text at 4.5:1 contrast.

## Out of scope

- The stale/orphan review screen (placeholder only)
- Send as PR (placeholder only)
- The entity editor and its patch selector (it will read the vault default set here)
- Drag-to-reorder

## As built

Where the build had to decide something the spec leaves open, or departs from it:

1. **The patch folder** is `Dragonglass/Patches/`, not `.dragonglass/` (`PATCH_FOLDER` in
   `src/obsidian/patch-files.ts`). Obsidian doesn't index a dot-folder, so Obsidian Sync wouldn't
   carry the files to a phone and the file explorer wouldn't show them.
2. **"Same id" on import** is the same file name in that folder: a patch has no id of its own (its
   layer id is its path). "Keep both" takes the next free name, `name-2.5epatch`.
3. **"You as author."** There was no name to sign with, so the first New patch also asks for yours
   and keeps it (`patchAuthor` in the plugin settings); later ones only ask for a name.
4. **A character's order** is `localPatchOrder` in `sources.5e`, in apply order, written only while
   it differs from the vault's. A path it doesn't name (a patch made since) applies after the ones it
   does, so a new patch lands on top for the character too (`inLocalPatchOrder`).
5. **The sources' rules, top wins.** Shipped patches apply source by source in load order, so the
   last source's rules land on top: groups are listed in reverse load order, and a source's rules in
   reverse manifest order. A radio group's options stay in manifest order, since only one is ever on.
   Only enabled sources are listed.
6. **Exactly one radio.** The engine allows a group with none on, and a manifest can start one that
   way; the screen can't switch a radio off, but shows none selected when none is.
7. **What a rule changes** (the hold card) is read from the source's patch file as loaded, on or off.
   Stale and orphan marks, here and on the detail screen, are known only while the patch applies; an
   entry nothing in scope has and the patch doesn't `put` is shown as an orphan either way.
8. **Change rows.** A `put` over an entity the sources have is "Replaced", not "New entry"; edits of
   several kinds read "Changed range · Added 2 maneuvers". The sign is `~` unless every op adds or
   every op removes.
9. **Override dots.** A local row is dotted when its switch or its place among the vault's patches
   differs; a patch the character added for itself always is. A radio group's dot is on its label.
10. **Read-only** of a patch a character added for itself lives on its entry in `sources.5e`; every
    other patch's is the vault's.
11. **No undo**, as on the Sourcebooks screen: the switches and order are plugin settings or
    `sources.5e`, neither of which has an event log, and each change is written at once.
12. **Delete** moves the file to the trash Obsidian is set to use, after taking it out of the vault's
    list, the default, and every character's `sources.5e` (`forgetPatchIn`).
13. **Orphan colour.** The content manager's orphan state is now blue-grey everywhere, the main
    screen's badges included (it was orange). The badges keep the main screen's icons (a clock for
    stale, a broken link for orphaned) and count edits, not patches.
14. **Shared pieces.** `AnchoredMenu` is the import/export menu's overlay, generalised;
    `useCatalogVersion` and `useWiderThan` moved to `parts.tsx`; `saveToPlatform`
    (`src/obsidian/save-file.ts`) is the profile export's save, generalised for the patch export.
