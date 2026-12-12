# Content Management: Sources screen (narrow view)

Status: draft, phase 2 of the sources rework. It builds on the main-screen, sourcebooks and
patches specs and reuses their components (`Switch`, `Tag`, `Badge`, reorder mode,
`SourcebookCard`).

Design canvas: https://claude.ai/artifact/C8xiW3Hg6TAp14SvuXGnxY

| Artboard | Shows |
|---|---|
| **Sources · vault** (interactive) | The list screen. The switches and reorder mode work |
| **Source detail · SRD 5.1** | Tapping a source |
| **Location detail · GitHub repo** | Tapping a location |
| **Add a source** | The add flow, after a link has been pasted and discovery has finished |

## Purpose

This is the Edit screen behind the main screen's **Sources** card. It separates two jobs:

- **Sources** answers *what content is loaded, and which wins*: on/off and load order.
- **Locations** answers *where it comes from*: adding, versions and pins, sign-in, removal.

## The rule: higher wins

The Patches screen already says "higher wins", and so does this one. Sources use first-wins
shadowing by id, so **display order is the same as load order**, with row 0 loaded first. No
conversion is needed (unlike patches).

The explainer reads: "Sources supply your content. When two supply the same thing, the one
higher up wins."

## Navigation and host

The same as the other Edit screens: a push within the host, and the sidebar on wide view.

- Source rows push **Source detail**.
- Location rows push **Location detail**.
- The **+** button pushes **Add a source**.
- Source detail links on to its location and to the Patches screen.

## List screen, top to bottom

1. **Header row**
   - Back button
   - "Sources"
   - Subtitle: scope label, then `· N of M on`
   - Badges, one per kind, from the main-screen badge pattern:
     - errors (red, circle-!)
     - new (blue, sparkle)
     - missing (amber, triangle)
   - Reset icon at character scope
   - **+** (`aria-label` "Add a source"), which pushes the add flow
2. **Explainer**, as above.
3. **Sources**
   - A section label with a **Reorder / Done** pill. It behaves the same as the Patches screen:
     the switch becomes a grip, and up/down buttons appear.
   - Each row has:
     - A switch.
     - The source name (manifest name) and a ruleset tag.
     - A meta line: a shortened location label, then `· <sourcebook abbreviations>`.
     - At most **one status tag**, chosen in this priority order:

       | Tag | Colour | Example |
       |---|---|---|
       | error | red | "2 entries failed to load" |
       | missing | amber | "Missing · sign in to load", "Missing · folder not found" |
       | new | blue | "New · found in folder", "New in v5.2.2" |
       | shadowing | neutral | "Wins 6 shared entries", or "6 entries won by `<source>`" |

       Shadowing shows on both sides. When a source wins against several others, the tag
       counts the entries and the detail screen names the sources.
     - A chevron.
   - Rows that are off dim to about 0.55. Missing rows keep their switch, so a source can be
     turned off while it's missing.
4. **Where they come from** (locations)
   - One row per location, with:
     - A kind icon in a tile: GitHub, vault folder, local path, zip, or URL.
     - A name: `owner/repo`, the folder path, or the file name.
     - A meta line: `<kind> · <pin or state> · N sources`.
   - An optional inline action pill, as a separate button so the row tap still opens the
     detail screen:
     - **Update** (accent) when a pinned repo has a newer release.
     - **Sign in** (amber) when a private repo has no valid auth.
   - Locations aren't reorderable. Order belongs to sources.
5. **Footer hint**: "Tap a source for its books and details · tap a location for versions and
   access".

**Empty state** (no locations): replace both sections with one card that says "No sources yet.
Add a GitHub repo, a folder in your vault or a zip to get content.", followed by a primary
**Add a source** button.

## Source detail

1. **Header**: the back button, the source name, and a subtitle of
   `<ruleset> rules · <ordinal> of N in load order`.
2. **On switch**. Hint: "Its content is loaded in this vault" or "Kept, but none of its content
   is loaded".
3. **Status cards**, shown only when they apply, in this order:
   - **Error** (red): "N entries failed to load". It lists diagnostics from the existing
     diagnostics system as rows (entry id, message), with "Show all" past 5. This card isn't on
     the canvas; style it like the patches stale card, but red.
   - **Missing** (amber): says why, with one action.
     - Private repo without auth: "Sign in to GitHub" (existing GitHub auth).
     - Folder or path not found: "Locate folder…", which re-points the location.
     - Zip or URL unreadable: "Choose the file again".
     - Local path on a device that can't reach it (mobile): "Only available on desktop", with no
       action.
   - **New** (blue): "Arrived with v5.2.2" or "Found in this folder". It also says the source is
     off until you turn it on. The new state clears when the source is toggled.
   - **Shared entries** (neutral, layers icon). Either:
     - "N entries are also in `<other source>`", with "`<other>` is higher up, so its versions
       are used. Move this source above it to swap."
     - or, when this source is the winner, "This source's versions are used".

     Below the text sit chips with the first few entry names and a "+N more" chip. That chip
     expands the list in place. Tapping an entry chip calls
     `openContentBrowser(app, { entity: id })`. The browser shows only the winning copy; you
     can't view the losing copy. When there are several other sources, use one card per
     source.
4. **Sourcebooks**: rows with the abbreviation tile, name and `category · allowed/hidden`.
   Tapping a row opens `SourcebookCard`.
5. **Optional rules** row, only if the source ships patches: "N come with this source · M on ·
   set in Patches". Tapping it pushes the Patches screen, scrolled to this source's group with
   that group expanded.
6. **Details**: manifest id (monospace), version, entry count, licence, and the location (a
   link that pushes Location detail).
7. **Footnote**: "Sources can be turned off, but they're removed with their location."

## Location detail

Shared parts:

- **Header**: back, the name (wraps if long), a subtitle of `<kind> · <owner or parent> ·
  public/private`, and an external-link icon button where one makes sense (the repo on GitHub,
  or reveal the folder).
- **Sources in this location**: one row per discovered manifest, with the name, ruleset tag,
  manifest path (monospace) and a switch. These switches are the same state as the list
  screen's switches.
- **Info list**: access, added date, last checked.
- **Remove this location** (danger, with a confirmation dialog). The text under the button
  reads: "Removes its N sources from the vault. Characters keep their notes; options from these
  sources show as missing."

Kind-specific parts:

| Kind | Version area |
|---|---|
| **GitHub** | Version card (below) |
| **Vault folder** | "Live: changes in the folder apply straight away." No version card. |
| **Local path** (desktop only) | The same as a vault folder. On mobile it's shown as missing (see Source detail). |
| **Zip** | "Snapshot from `<date>`", plus **Replace with a newer zip…** |
| **URL** | "Downloaded `<date>`", plus **Download again** |

**GitHub version card:**

- "Pinned to `<tag or short sha>`" and "since `<date>`".
- When a newer release exists, an accent block:
  - **"vX is available"**.
  - **A summary of what changes.** It names updated sources, new sources ("…arrives turned
    off") and removed sources. This needs discovery run against the new version before the
    update. If that's too costly, or it fails, fall back to just the version line.
  - **Update to vX** (primary), which re-pins and reloads.
  - **Release notes**, a link to the GitHub release.
- **Use a different version**, which pushes a picker with three tabs (Releases, Branches,
  Commits) and a search field. Choosing an entry re-pins the location. A branch pin follows the
  branch on each check.
- Private repo without auth: the card is replaced by a **Sign in to GitHub** card that uses the
  existing auth flow.

Updates are always manual. Checking for updates happens on app start and when this screen
opens; it never applies anything by itself.

## Add a source

One screen, built up in stages:

1. **Paste a link.** A labelled input with the hint "A GitHub repo, or a direct link to a
   .zip". Parse the link as the user types:
   - Valid: green check, then start discovery.
   - Invalid: an inline error under the field.
2. **Or choose**: two buttons, **Vault folder** and **Zip file**. On desktop, a third button,
   **Local path**, appears and the buttons become a 3-column grid.
3. **Discovery result** card, shown once discovery finishes:
   - "Found N sources" and "Pick the ones you want. You can turn them off later."
   - A **Version** row for GitHub: latest release by default, with the same picker as Location
     detail.
   - A checkbox row per manifest (name, ruleset, sourcebook names). All are ticked by default.
   - A source that's already in the vault shows "Already added", greyed and unticked. If every
     source found is already added, the button reads "Nothing new to add".
   - If only one source is found, it's picked automatically. Show it ticked and skip nothing
     else; the user still taps Add.
   - **Loading**: a spinner in the card with "Looking for sources…".
   - **Nothing found**: "No `dragonglass.json` found here." Explain where the file needs to be.
   - **Auth needed**: "This repo is private" with **Sign in to GitHub**. Discovery reruns after
     sign-in.
4. **Placement note**: "New sources go to the top of the list, so they win over the ones you
   already have."
5. **Primary button**: "Add N sources". It's disabled, and reads "Pick at least one", when
   nothing is ticked. On success it pops back to the list.

## Create a source

A source you write yourself starts here, and in time it is the main way content is authored, so
the flow fills in everything a working source needs rather than leaving a bare folder. It is
reached from the Add screen: under **Or choose**, a full-width **Start a new source** tile, with
the hint "An empty source of your own, to write content into". Vault only, like adding.

One screen, **Create a source**, in three groups:

1. **The source.**
   - **Name** (required), "My Homebrew". The manifest's `name`.
   - **Id**, worked out from the name as it is typed (lower case, words joined by `-`) until it
     is edited by hand. Checked as you type: it can't be empty or hold `#` or `/` (the manifest
     rule), and it can't be the id of a source or sourcebook already in the vault. The hint
     says what the id is for: "How content and characters refer to this source. Hard to change
     later."
   - **Description** (optional), one line. The manifest's `description`, and the book's.
2. **Its sourcebook.** A switch, **Include a sourcebook**, on by default, with the hint "Every
   entry names the book it's from. Most sources have one." Off, the source is created with no
   books (a patch pack, or books added by hand later). On:
   - **Book name**, defaulting to the source's name until edited.
   - **Abbreviation** (required), the badge: suggested from the book's name (its initials, or
     the start of a single word, upper case, at most five letters) until edited.
   - **Ruleset**: 2014, 2024 or None, a segmented control. None by default.
   - **Category**: the six categories, a dropdown. Homebrew by default.
   - **More details**, folded: version, license, URL and attribution, all optional.
   The book takes the source's id as its own, as the SRD's does, so the one check covers both.
3. **Where it lives.**
   - **In this vault** (the default): a folder, `Dragonglass/Sources/<id>`, following the id until
     edited. It must not exist yet.
   - **On this computer** (desktop only): choose a parent folder; the source is made in
     `<parent>/<id>`.
4. **What it writes**: a folded preview of `dragonglass.json`, and `content/sourcebook.json`
   when there is a book, exactly as they will be written.
5. **Create source** (primary), disabled with the reason while anything required is missing or
   invalid ("Give it a name", "That id is taken"). It writes the files, adds the folder to the
   vault as a location of its own with the source on and at the top of the list, and replaces
   the add flow with the new source's detail screen.

The files it writes:

```
<folder>/
  dragonglass.json      { format, schemaVersion, id, name, description?, sourcebooks: [id] | [] }
  content/
    sourcebook.json     { id, kind: "sourcebook", name, source: id, abbreviation, ruleset?,
                          category, description?, version?, license?, url?, attribution? }
```

## New, missing and error rules

- **New**: a source discovered after the location was added, either from an update or because
  it appeared in a live folder. **It arrives off**, with the New tag, a header badge and the
  detail card. Sources picked in the add flow are not "new"; they arrive on.
- **Missing**: a configured source that can't be loaded. Its config (on/off, order) is kept,
  and it comes back as it was once fixed.
- **Error**: a source that loaded but has entries that failed. The source stays on, and the
  good entries load.
- All three feed the main screen's Sources card badges, per the main-screen spec.

## Character scope

- **Overridable per character**: source on/off and source order. Rows that differ from the
  vault get the accent dot, the same as on the other screens. The reset icon clears this
  section's overrides.
- **Vault only**: everything about locations: adding, removing, pins, updates and sign-in. At
  character scope:
  - The Locations section is shown read-only (no action pills).
  - It has a note: "Locations are managed for the whole vault."
  - The + button is hidden.

## Components

Reuse: `Switch`, `Tag`, `Badge`, the reorder-mode row pattern from `LocalPatchRow` (factor it
out if it hasn't been already), `SourcebookCard`, `AnchoredMenu`, `openContentBrowser`.

New components:

| Component | Notes |
|---|---|
| `SourcesScreen` | The list screen, which owns reorder state |
| `SourceRow` | Switch or grip, name, ruleset, meta, one status tag, chevron or move buttons |
| `LocationRow` | Kind icon tile, name, meta, optional action pill |
| `SourceDetailScreen` | The source detail screen and its status cards |
| `LocationDetailScreen` | Shared shell, plus one version-area component per location kind |
| `VersionPicker` | Releases / Branches / Commits tabs. Used by Location detail and Add |
| `AddSourceScreen` | Input, pickers, discovery card states |
| `CreateSourceScreen` | The create flow's form, preview and create button |
| `StatusCard` | A shared card for error, missing, new, shared and stale (the patches stale card can switch to it) |

## Data

From the phase 1 `Catalog` layer:

- `locations(scope)` and `sources(scope)`: config and state (new, missing, errors, pins,
  updates available), plus discovered manifests per location.
- `entity(id)`: suppliers, for shadowing counts, and entry names for the chips. A per-source
  "shared with" summary is likely worth adding as a helper, if `entity` per id is too slow
  across a whole source.
- `sourcebook(id)`: the sourcebook rows.
- Existing: GitHub auth, diagnostics (error lists) and the undo/log system.
- Writes go through the phase 1 config setters for the scope (toggles, order) and the location
  operations (add, remove, re-pin, update).

## Styling

Same as the other specs: theme variables over the mockup hexes, touch targets ≥ 44px, and 4.5:1
contrast for small text. Tag colours must differ in lightness as well as hue (red, amber, blue,
neutral).

## Out of scope

- Table profile import and export (separate spec)
- Viewing a shadowed (losing) copy of an entry
- Automatic updates

## As built

Where the build had to decide something the spec leaves open, or departs from it:

1. **State colours and icons.** New stays green and missing keeps the main screen's circle-help
   icon, as on the main screen and the Sourcebooks screen: blue is already the update state's. The
   neutral shared tag is `--text-muted`.
2. **Missing or error.** A source that failed outright with nothing loaded (a fetch that failed, a
   folder that isn't there) is *missing*, not an error; *error* is a source that loaded with some
   entries failing. `isMissing` and `errorCount` in `ui/content-management/sources.ts` are the rule,
   and the main screen's badges read them too. Why a source is missing is read from where it lives
   and what reading it said (`missingReason`); an unrecognised failure says so and offers Try again.
3. **A character's switches and order** are written as its differences (`characterSourceList` in
   `core/sources/source-list.ts`): in the vault's order, its own sources plus `disabled` for the vault
   sources it switched off; reordered, or with a source the vault has off switched on, its `sources`
   lists every source in order, which settles each before the vault's list is read. Put back in the
   vault's order, it lets go of the list again. A shipped patch's toggles stay in the vault's entry,
   a later layer, either way.
4. **Dates.** When a location was added and since when it has held what it holds (pinned, a zip
   chosen, a URL downloaded) are `locationDates` in the plugin settings, vault only. "Last checked"
   is this session's (`plugin.locationChecked`), set by the update scan and when the Location screen
   opens on a repo pinned to a version.
5. **What an update changes** is read with `SourceManager.peek`, which records nothing (no status,
   no cache, no reconciling), and compared with the sources the location holds now
   (`updateSummary`). If the read fails the card keeps just the version line. The list's Update pill
   applies the update directly: the tap is the confirmation.
6. **Sign in** is the plugin's GitHub login (`ensureLogin`); a location that had no auth is given
   the login's. Adding a per-repo access token is no longer offered (locations that have one keep
   working).
7. **The link field** takes a GitHub repo or an `http(s)` link. A link to a `.zip` is now a zip
   location, downloaded (`parseLocationInput`, `readZipBytes`); any other link is still one bundle
   file.
8. **The add flow's versions** are the repo's releases merged with its tags, newest version first;
   "latest release" is the highest version tag. The version row is also offered when nothing is
   found, since another version may have a manifest. A found source's row shows its sourcebooks'
   names where they are already known and ids otherwise; a ruleset isn't known until a source has
   loaded, so it isn't shown.
9. **Locate folder…, Choose the file again and Replace with a newer zip…** re-point the location
   (`repointLocation`): every key in it moves, in the settings and every character's `sources.5e`,
   so nothing switched, ordered or toggled is lost. Choosing the same file reads it afresh.
10. **Pickers.** Vault folder is a fuzzy search over the vault's folders; Zip file is the system's
    file dialog on a desktop (a file inside the vault is stored by its vault path) and the vault's
    own `.zip` files on a phone; Local path is the native folder dialog.
11. **The external-link button** opens the repo on GitHub, or reveals a vault folder in the file
    explorer; a path, zip or URL has none.
12. **Shared entries** are `Catalog.shared(key, scope)`: per other source, the ids both supply and
    which wins, worked out once per index for every source.
13. **Navigation.** `SourcesScreen` owns a stack (source, location, add, patches), so back steps out
    one screen at a time. The Patches screen pushed from a source opens with that source's group
    unfolded and scrolled to (`focus`), its back button naming the source. The version picker draws
    in place of its host's body.
14. **Shared pieces.** `ReorderableRow` (the Patches screen's row, factored out), `StatusCard` (the
    Patches detail's notices now use it) and `SettingRow` are in `parts.tsx`.
15. **The phase-1 controls are gone** from the content manager at both scopes. What they held that
    belongs to the device or the plugin rather than a scope — the GitHub account, scanning for
    updates automatically, and the ruleset of a book that names none — is in the plugin's settings
    tab, under Manage (`source-account-settings.ts`). The builder's own sources section is now the
    content manager too (see the main screen spec's hosts).
16. **Creating a source.** Its rules are `core/sources/new-source.ts` (the suggested id and badge,
    what is refused, the files), written by `SourceManager.createSource` and added to the vault by
    `plugin.createVaultSource`. Taken ids are every vault source's id and every book they list. The
    folder is checked against the vault (or the disk, for a path) as it is typed, but not while
    creating, since the folder exists from the moment it is written. Saving reloads every source,
    so the form says "Creating…" until the detail screen can be opened. The builder's older
    new-source form went with the rest of its sources section.
