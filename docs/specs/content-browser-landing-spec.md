# Dragonglass content browser landing: spec

Dec 13, 2026 · @Alex

## Scope and decisions

The browser's landing page gets you to any content two ways: ten tiles (seven categories, "All kinds", and two placeholders, Bestiary and Create New) and a search bar across all entities. A tile opens a list. Selecting a row in a list shows the element in a reader: a docked sidebar on desktop, a bottom sheet on a phone. The reader-editor later takes over the reader's contents.

The look is in [the mockup](https://claude.ai/artifact/HtC2Tzm95kfs7Vini4FvT1): landing, a phone prototype of the header, and the desktop list with its sidebar. Where this spec gives a number (a height, a duration, a count), the spec wins.

Decisions this spec relies on:

- The categories follow 5e.tools: Species, Classes, Feats, Options & Features, Backgrounds, Items, Spells. An eighth tile, "All kinds", opens a list of every browsable kind, so no kind is unreachable.
- Which category a kind belongs to is data: an optional `category` on the kind element. The list of seven is a constant in code.
- All tiles are the same size, in the order above.
- The landing is one state of a header that rolls up into a slim bar on every other page, like a shutter. The bar lets you jump between categories directly.
- The category list that folds down from the bar is an overlay over a dimmed page. It never pushes content down.
- The reader reuses the builder's sheet system. On desktop it is the docked sidebar (`SheetHost` docked, with `SheetDock`). On a phone it is a bottom sheet from the same `useSheet`. The layout comes from `decideLayout`, which looks at the view's own size, so a narrow tab on a desktop gets the phone layout.
- Editing is not in this spec. On a phone it will open in its own tab. Whether it does on desktop is undecided.
- Search matches what the catalog matches today, name and id, across every kind. Aliases, tags and body text need a catalog change and come later.
- The browser is its own tab in the main pane, opened from a command and a ribbon icon.
- It reads the catalog in the `"vault"` scope: the sources and patches the vault actually uses.

Out of scope: the reader-editor and any Edit button, creating or editing content, source management, full-text search, recents and favourites, and other ways of reaching the browser.

## Categories and tiles

`KindElement` gains `category?: BrowseCategory`, one of seven keys. The keys, labels, order, tints and icons live in a constant in `src/core/content/browse-categories.ts`.

| Order | Key | Label | Kinds in the core data | Tint | Icon |
| --- | --- | --- | --- | --- | --- |
| 1 | `species` | Species | `species`, `subspecies` | `#62b58a` | `user` |
| 2 | `classes` | Classes | `class`, `subclass` | `#e07f72` | `shield` |
| 3 | `feats` | Feats | `feat` | `#dcb55a` | `award` |
| 4 | `options` | Options & Features | `fighting-style`, plus any kind a source declares with this category (invocations, metamagic, maneuvers) | `#5fb0dc` | `sliders-horizontal` |
| 5 | `backgrounds` | Backgrounds | `background` | `#b693de` | `book-open` |
| 6 | `items` | Items | `item`, `tool` | `#cf9f70` | `backpack` |
| 7 | `spells` | Spells | `spell` | `#8794f0` | `sparkles` |
| 8 | (none) | Bestiary (placeholder) | none | `#d9826a` | `skull` |
| 9 | (none) | All kinds | every browsable kind | `#a8a8a8` | `layout-grid` |
| 10 | (none) | Create New (placeholder) | none | `#c9c9c9` | `plus` |

Icons are Obsidian's built-in set, drawn with `setIcon`. The mockup uses hand-drawn stand-ins.

Rules:

1. A kind appears in a category only if it is also `browsable`. Child kinds such as `subclass-feature` and `species-trait` are not browsable, so they never get a tile or a row. Search still finds them.
2. An unknown `category` value is a warning on the kind element, and the kind is treated as uncategorised. Uncategorised kinds (`language`, `condition`, `action`, and any homebrew kind that declares none) are reached through "All kinds".
3. **Counts** come from the catalog: each category tile uses `total` from a `limit: 1` query over its kinds, and they are recomputed when the view opens and whenever the sources screen would refresh.
4. **"All kinds" is not a category.** Its number is how many browsable kinds have at least one entity. It opens a list in which each row is one kind (its plural label and its entity count), ordered by the kind's `order`, with categorised kinds included. Tapping a row opens that kind's list.

The `category` property is set in `content/core/content/kinds.json` on the ten kinds in the table (`species`, `subspecies`, `class`, `subclass`, `feat`, `fighting-style`, `background`, `item`, `tool`, `spell`).

## The landing page

One column, capped at 1060 px and centred on desktop. Top to bottom:

1. **Title and count**: "Content browser" and "N entries across your sources", where N is the total over all browsable kinds.
2. **Search bar**, full width, 56 px high (52 px on a phone), placeholder "Search everything". It takes focus when the tab opens on desktop and does not on a phone, so the keyboard does not appear unasked.
3. **"Categories" label** (12 px, uppercase, muted).
4. **The ten tiles**: five columns by two rows on desktop, two columns by five rows on a phone. All tiles are the same size, placeholders included.

**Tile anatomy.** Desktop 136 px high, phone 104 px.

- An icon in a rounded square (40 px, 36 px on a phone), filled with the tint at 18%.
- The count, top right, 30 px (26 px) semibold, in the tint. For "All kinds" it is the number of kinds.
- The label, 17 px (16 px) semibold, bottom left.
- A detail line under the label, 13 px, desktop only, one line with an ellipsis: the kinds and their counts for a category ("18 + 28 subspecies", "1,176 + 84 tools", the first kind unlabelled when it is the tile's own), and the first few kinds with no category for "All kinds".
- The tile fills with the tint at 10% over the theme's background, with a 1 px border at 26%. On hover, focus and press the border goes to 55%. Mix with `color-mix` against `var(--background-primary)` so any theme works.
- On a light theme the tint is darkened before it is used for text and icons (mixed 55% into `var(--text-normal)`) so the count stays readable.

**Placeholder tiles.** Bestiary (detail "Monsters") and Create New (detail "Start from scratch") stand for what is not built yet. They have the same anatomy at 62% opacity, with a dashed 1 px border and a small uppercase "Soon" pill (11 px, tint border) in place of the count. They are not links or buttons: `aria-disabled="true"`, no hover or focus ring, and a click, Enter or Space does nothing. They have no `BrowseCategory` and are not in the bar's chips, the phone's category list or search.

A tile with a count of 0 is muted, says "Nothing yet" and still opens, to an empty list that explains why. Tap targets are at least 44 px and nothing depends on hover.

**Empty vault.** If no browsable kind has any entity, the page shows "No content yet" and a button that opens the content management screen, instead of the tiles. The search bar stays.

**Loading.** The queries are in memory, so there is no spinner, but the view must not throw if the catalog has no index yet. It shows the empty-vault state until one exists.

## The shutter header

The landing page and the bar on every other page are one component in different states, so jumping between pages feels like moving one object, not loading a page.

| State | When | What shows |
| --- | --- | --- |
| Open | the route is the landing | title, search and tiles, in the page flow |
| Bar | every other route | one 56 px bar |
| Peek | phone only, chevron pressed | the Bar plus a category list overlay |

Open and Bar follow the route. Peek is transient interface state and is not in the route.

**Open to Bar.** The title, search and tile rows roll up and fade, while the bar grows from 0 to 57 px (56 px plus a 1 px border). The page underneath is revealed as the header rolls up. Back reverses it, so the bar rolls out and the landing returns. Duration 380 ms, easing `cubic-bezier(0.4, 0, 0.2, 1)`. With `prefers-reduced-motion` the states swap instantly.

**The bar.** The background is the current category's tint at 12% over the page background, with a bottom border at 30%. "All kinds" and search use the neutral tint. Left to right:

- a back button (44 px target)
- the category's icon in a 32 px tinted square, and its label
- a search button
- a chevron button, phone only, with `aria-expanded`, which turns 180 degrees when open

**Peek (phone).** The chevron opens a category list that hangs from the bar as an overlay. It does not move the content beneath it.

- Two columns of compact tiles, 52 px high: icon, label and count in one row. The current category has a stronger border. Maximum height 280 px, with a shadow.
- A scrim covers the rest of the page at 55% black.
- It closes on the chevron, a tap on the scrim, Escape, choosing a tile, or opening the reader.
- Choosing a tile replaces the current list route and adds no history entry, so Back from any category reached this way goes to the landing, not through every category visited.
- Focus moves into the list when it opens and returns to the chevron when it closes.

**Desktop.** The bar shows all eight categories as chips in a row, in place of the chevron. The current chip is filled with its tint. One click switches category and replaces the list route, as in Peek. Search is a compact field at the right. There is no Peek state.

**Which variant.** `decideLayout` picks phone or desktop from the view container's own width, not the window's, so a narrow tab on a desktop gets the phone bar.

**Search from the bar (phone).** The search button replaces the category area of the bar with a focused text field and a cancel button. Typing moves the route to search. Cancel returns to the previous route.

## Lists and the reader

One list page serves a category (its kinds together) and a single kind. Under the bar there is the list and, beside or over it, the reader.

**Layout.**

- **Desktop:** two panes. The list is flexible on the left. The reader is docked on the right, 380 px wide, with a 1 px left border and a slightly raised background.
- **Phone:** the list is full width. The reader is a bottom sheet over it.

**The list.**

- **Header:** the title (the category label or the kind's plural label) and "N entries", using the query's `total`.
- **Controls**, in one row that wraps on a phone: kind chips (only on a category where more than one of its kinds has entities: "All" plus one chip per kind, single-select), a source dropdown ("All sources" plus the vault's active sources, applied as `CatalogQuery.source`), and a filter box that narrows by name or id on a 150 ms debounce, which is the catalog's own `text`.
- **Rows:** the name, then a second line with the kind label (only when more than one kind is showing) and the source's abbreviation, falling back to its name. A "Patched" badge appears when `patched` is true. A row is 56 px high and the whole row is the tap target.
- **Order and paging:** rows are sorted by name, case-insensitively, then by id. The catalog must sort before it pages, so page 2 continues page 1. If `catalog.query` does not already do this, it gains it here, with a test. The list shows 50 and a "Show more" button asks for the next page with `cursor`, with no duplicates and no gaps.
- **Empty:** "Nothing matches" with a "Clear filters" button when filters are set, or "Nothing here yet" when none are.
- **Selected row:** one row at a time, filled with the category's tint at 14%. On desktop the Up and Down arrow keys move the selection and the reader follows. Selection is part of the route, so going back and returning restores it.

**The "All kinds" list** has kinds for rows and no reader. Tapping a row opens that kind's list.

**The reader** reuses the builder's sheet system, so it behaves the same way in both layouts:

- **Desktop:** the reader is the dock's base pane, wired as `DesktopBuilder` does with `SheetDock`. Selecting a row shows the element there and it stays until something else is selected. Any sheet opened from inside it goes on top of the base pane, with a way back.
- **Phone:** selecting a row opens a bottom sheet with `useSheet().open(...)`. It is not `tall`: a reading stays the height of what it says. It has a grip, a title row with a close button, and the host's scrim and swipe-down. The phone's back gesture closes it first, through the host's existing back claim, and only then leaves the list.
- **Contents:** the entity is read with `catalog.entity(id, "vault")` and shown through the builder's `DetailSpec` and `DetailBody`, so a spell reads the way it does in the builder. The title is the name. The subtitle is the kind label and the source. The body is the element's `text` rendered as Obsidian markdown, then `fluff` if present. The facts are the scalar fields the kind's template suggests (see the kind templates spec), shown as label and value for those the element has. Tags follow. A "Patched" badge shows when a patch touched it, and a "Deleted by a patch" banner above the unpatched element when one deleted it.
- **Missing:** if the id is no longer in the catalog the reader says "This element is no longer available."
- **Edit:** not in this version. The reader's `actions` slot is reserved for an Edit button that will open the editor in its own tab on a phone. Desktop is undecided.

The conversion from an entity to a `DetailSpec` is one function in `src/obsidian/ui/browser/`, so the reader-editor can replace the reading without touching the list.

## Search

While the box has text, search takes over the page below the header: on the landing it replaces the tiles, and elsewhere it replaces the list. Clearing it returns to where you were. Results open in the reader exactly as list rows do, docked on desktop and as a bottom sheet on a phone.

- **Matching** is the catalog's: a case-insensitive substring of the name or the id. Typing a source prefix such as `srd:` lists everything from that source. Aliases, tags and body text are not searched in this version.
- **Scope.** All kinds, including the non-browsable ones, so a feature such as "Aura of Devotion" can be found even though it has no tile.
- **Query.** One `catalog.query({ text, limit: 100 })` per search, 150 ms after the last keystroke, from one character up. Results are grouped on the client.
- **Groups.** One group per kind, headed by the kind label and the number loaded. Groups follow the kind's `order`, with kinds that have none last. Within a group, names that start with the text come first, then the rest by name.
- **Rows** show the first 5 of a group, in the same layout as the list. When a group has more, "Show all in Spells" opens that kind's list with the text prefilled.
- **Too many.** When the query's `total` is above 100, a line under the box reads "Showing the first 100 of N matches. Keep typing to narrow."
- **No matches.** "No matches for "x"".
- **Clearing.** A clear button inside the box, and Escape on desktop. On a phone, the bar's search field has a cancel button.

The grouping and the within-group ordering live in a pure function in `src/core/browser/`, so they are testable without Obsidian.

## The view, routes and navigation

**The view.** `ContentBrowserView extends ItemView`, view type `dragonglass-content-browser-view`, registered in `main.ts`. It opens in the main pane on desktop and phone, never in a sidebar. There is one: opening the browser while it is already open focuses that tab. A command, "Open content browser", and a ribbon icon open it. The view hosts a `SheetHost`, which is docked or a bottom sheet according to `decideLayout`.

**Routes.** The view is a stack of routes:

| Route | Holds |
| --- | --- |
| `landing` | nothing |
| `kinds` | the "All kinds" list, with its scroll position |
| `results` | a category or a kind, its kind chip, source and filter text, its scroll position, and the selected id |
| `search` | the text and the selected id |

There is no entity route. The reader is not a page: it is the dock on desktop and a sheet on a phone, and what it shows is the selected id in the route. The route type and its push, replace, pop and serialise functions live in `src/core/browser/route.ts` as pure functions.

The header state follows the route: Open on `landing`, Bar on everything else. Choosing a category from the bar or its list replaces the top route. Choosing a tile on the landing pushes. Search from the bar pushes the first time and replaces after that.

**Back.** On a phone, Back closes the reader sheet first and then pops the route. On desktop, where the reader stays beside the list, Back pops the route. Alt+Left does the same on desktop. The stack is saved with the view's state, so a restart reopens the tab on the same page with the same selection.

**`openContentBrowser(app, filter)`.** The placeholder in `src/obsidian/ui/browser/open-content-browser.ts` becomes real and keeps its signature. It reuses the open tab or opens one, then sets the route:

| `filter` has | Lands on |
| --- | --- |
| `entity` | the list for the entity's kind, with the entity selected so the reader opens. If its kind is not browsable, a search for its id with it selected. |
| `kind` | the list for that kind, with `sourcebook` and `text` applied if given |
| `text` only | search with that text |
| `sourcebook` only | the landing, with a notice that a sourcebook alone has no page yet |
| nothing | the landing |

## Files, tests and acceptance checks

| File | Change |
| --- | --- |
| `src/core/types.ts` | `BrowseCategory`; `KindElement.category?` |
| `src/core/content/browse-categories.ts` (new, core) | `BROWSE_CATEGORIES` with keys, labels, tints and icons; `categoryOf`, `kindsInCategory` |
| `src/core/content/validate.ts` | Warning for an unknown `category` |
| `content/core/content/kinds.json` | `category` on the ten kinds |
| `src/core/content/catalog.ts` | Sort by name then id before paging, if it does not already |
| `src/core/browser/route.ts` (new, core) | Route type, push, replace, pop, serialise, restore |
| `src/core/browser/search-groups.ts` (new, core) | Group and order search results |
| `src/obsidian/ui/browser/ContentBrowserView.ts` | The view, hosting a `SheetHost` |
| `src/obsidian/ui/browser/ShutterHeader.tsx` | Open, Bar and Peek, the desktop chips, the phone chevron and overlay |
| `src/obsidian/ui/browser/Landing.tsx`, `Results.tsx`, `KindsList.tsx`, `Search.tsx` | The pages |
| `src/obsidian/ui/browser/reader.ts(x)` | Entity to `DetailSpec`; the dock's base pane on desktop; `useSheet` on a phone |
| `src/obsidian/ui/browser/open-content-browser.ts` | Real implementation, same signature |
| `src/main.ts` | `registerView`, the command, the ribbon icon |
| `styles.css` | The tile, bar, list and overlay styles |
| `docs/schema.md` | `category` on kinds |

The builder's `SheetHost`, `SheetDock`, `useSheet`, `DetailBody`, `decideLayout` and the back claim are reused as they are. If the browser needs a change to any of them, that is a separate, named change in the PR.

Tests: category lookup and the unknown-category warning; the route stack, including replace, serialise and restore; search grouping and prefix-first ordering; catalog paging with no duplicates or gaps across pages; the entity to `DetailSpec` conversion for a patched, a deleted and a missing element.

Conventions: `src/core/` imports nothing from `obsidian`, the full suite passes, and `kinds.json` validates strict with 0 errors and 0 warnings.

Acceptance:

- [ ] Ten tiles of one size appear in the table's order, the two placeholders inert. Each category count equals the matching query's `total`. A tile with 0 is muted and still opens.
- [ ] "All kinds" shows the number of browsable kinds with entities and opens a list of them in `order`. `language`, `condition` and `action` are there. `species-trait` is not.
- [ ] A kind a source declares with `category: "options"` appears under Options & Features. A kind with no category appears only under "All kinds". An unknown `category` warns and leaves it uncategorised.
- [ ] Choosing a tile rolls the header up into the bar in about 380 ms, tinted for that category, and Back rolls it down to the landing. With reduced motion set, both are instant.
- [ ] On a phone the chevron opens the category list over a dimmed page without moving the list beneath. The scrim, Escape, the chevron and choosing a tile close it. Choosing a tile replaces the route, so Back goes to the landing.
- [ ] On desktop the bar shows all eight categories as chips and one click switches category.
- [ ] A narrow tab on a wide desktop gets the phone bar, and widening it past the layout's threshold switches to the desktop bar without losing the route.
- [ ] On desktop, selecting a row shows the element in the docked reader and it stays there. Up and Down move the selection and the reader follows.
- [ ] On a phone, selecting a row opens the bottom sheet. Back closes the sheet first, then leaves the list. A swipe down closes it.
- [ ] The reader shows the name, kind and source, the rendered text, the facts the kind's template suggests and the tags. A patched element shows the badge and a deleted one the banner.
- [ ] Results are sorted by name, "Show more" pages by 50 with no duplicates or gaps, and the Species list offers chips All, Species and Subspecies. The source dropdown narrows to one source.
- [ ] Searching "aura" finds subclass features grouped under their kind, with prefix matches first. Over 100 matches shows the narrowing line. Clearing returns to the previous page. Selecting a result opens the reader.
- [ ] `openContentBrowser` with `{ kind: "spell" }`, `{ text: "fire" }` and `{ entity: id }` lands on the right page, the last with the reader open, and a second call reuses the open tab.
- [ ] Closing and restarting Obsidian reopens the tab on the same route with the same selection.
- [ ] An empty vault shows "No content yet" and the button to content management.
- [ ] On a phone: one column, tiles in two columns, search not auto-focused, 44 px tap targets and no horizontal scroll.
