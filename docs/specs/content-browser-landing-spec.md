# Dragonglass content browser landing: spec

Dec 13, 2026 · @Alex

## Scope and decisions

The browser's landing page gets you to any content three ways: seven category tiles, a list of every browsable kind, and a search bar across all entities. Tapping a tile, a kind or a result leads to a results list and then to a bare entity page. The reader-editor replaces that page later.

Decisions this spec relies on:

- The categories follow 5e.tools: Species, Classes, Feats, Options & Features, Backgrounds, Items, Spells.
- Which category a kind belongs to is data: an optional `category` on the kind element. The list of seven categories is a constant in code.
- Kinds that have no category are reachable through "Browse any kind", so nothing is hidden.
- Search matches what the catalog matches today, name and id, across every kind. Aliases, tags and body text need a catalog change and come later.
- The browser is its own tab in the main pane, opened from a command and a ribbon icon, with back navigation inside the tab.
- It reads the catalog in the `"vault"` scope: the sources and patches the vault actually uses.
- On a phone it is one column.

Out of scope: the reader-editor, creating or editing content, source management, full-text search, recents and favourites, and other ways of reaching the browser.

## Categories

`KindElement` gains `category?: BrowseCategory`, one of seven keys. The keys, labels and order live in a constant in `src/core/content/browse-categories.ts`.

| Order | Key | Label | Kinds in the core data |
| --- | --- | --- | --- |
| 1 | `species` | Species | `species`, `subspecies` |
| 2 | `classes` | Classes | `class`, `subclass` |
| 3 | `feats` | Feats | `feat` |
| 4 | `options` | Options & Features | `fighting-style`, plus any kind a source declares with this category (invocations, metamagic, maneuvers) |
| 5 | `backgrounds` | Backgrounds | `background` |
| 6 | `items` | Items | `item`, `tool` |
| 7 | `spells` | Spells | `spell` |

Not in a category, so reached through "Browse any kind": `language`, `condition`, `action`, and any homebrew kind that declares none.

Rules:

1. A kind appears in a category only if it is also `browsable`. Child kinds such as `subclass-feature` and `species-trait` are not browsable, so they never get a tile or a row. Search still finds them.
2. An unknown `category` value is a warning on the kind element, and the kind is treated as uncategorised.
3. Counts come from the catalog: each tile and each kind row uses `total` from a `limit: 1` query over its kinds. They are recomputed when the view opens and whenever the sources screen would refresh.

The `category` property is set in `content/core/content/kinds.json` on the ten kinds in the table's core column (`species`, `subspecies`, `class`, `subclass`, `feat`, `fighting-style`, `background`, `item`, `tool`, `spell`).

## The landing page

One column, top to bottom, capped at 960 px and centred on desktop.

1. **Search bar**, full width, placeholder "Search everything". It takes focus when the tab opens on desktop and does not on a phone, so the keyboard does not appear unasked.
2. **Categories**: the seven tiles in a grid (`repeat(auto-fill, minmax(150px, 1fr))`, two columns on a phone). Each tile shows its label and its count ("1,204 entries"). A tile with a count of 0 is muted, says "Nothing yet", and still opens, to an empty results page that explains why.
3. **Browse any kind**: a list of every browsable kind that has at least one entity, ordered by the kind's `order`. Each row is the kind's plural label and its count. Categorised kinds are listed here too, so there is always a way to a single kind.

Tap targets are at least 44 px high and nothing depends on hover.

**Empty vault.** If no browsable kind has any entity, the page shows "No content yet" and a button that opens the content management screen, instead of the tiles and the list. The search bar stays.

**Loading.** The first paint shows the tiles and the list with counts as soon as the catalog answers. The queries are in memory, so no spinner is needed, but the view must not throw if the catalog has no index yet. It shows the empty-vault state until one exists.

## Category and kind results

One results page serves both. It is opened for a category (its kinds together) or for a single kind.

**Header.** A back button, the title (the category label or the kind's plural label) and "N entries", using the query's `total`.

**Controls**, in one row that wraps on a phone:

- **Kind chips**, only on a category page whose kinds have more than one with entities: "All" plus one chip per kind. Single-select, "All" by default.
- **Source dropdown**: "All sources" plus the vault's active sources. Choosing one applies `CatalogQuery.source`.
- **Filter box**: a text field that narrows the list by name or id as you type, on a 150 ms debounce. It is the catalog's own `text`.

**Rows.** The entity's name, then a second line with the kind label (only when more than one kind is showing) and the source's abbreviation, falling back to its name. A "Patched" badge appears when `patched` is true. The whole row is the tap target and opens the entity page.

**Order and paging.** Rows are sorted by name, case-insensitively, then by id. The catalog must sort before it pages, so that page 2 continues page 1. If `catalog.query` does not already do this, it gains it here, with a test. The list shows 50 and a "Show more" button asks for the next page with `cursor`. No duplicates and no gaps across pages.

**Empty.** "Nothing matches" with a "Clear filters" button when filters are set, or "Nothing here yet" when none are.

**Coming back.** Going back from an entity restores this page exactly: the same chips, source, filter text and scroll position.

## Search

Search replaces the landing content in place while the box has text, and the landing returns when it is cleared.

- **Matching** is the catalog's: a case-insensitive substring of the name or the id. Typing a source prefix such as `srd:` lists everything from that source. Aliases, tags and body text are not searched in this version.
- **Scope.** All kinds, including the non-browsable ones, so a feature such as "Aura of Devotion" can be found even though it has no tile.
- **Query.** One `catalog.query({ text, limit: 100 })` per search, 150 ms after the last keystroke, from one character up. Results are grouped on the client.
- **Groups.** One group per kind, headed by the kind label and the number loaded. Groups follow the kind's `order`, with kinds that have none last. Within a group, names that start with the text come first, then the rest by name.
- **Rows** show the first 5 of a group, in the same layout as the results page. When a group has more, "Show all in Spells" opens that kind's results page with the text prefilled.
- **Too many.** When the query's `total` is above 100, a line under the box reads "Showing the first 100 of N matches. Keep typing to narrow."
- **No matches.** "No matches for "x"".
- **Clearing.** A clear button inside the box, and Escape on desktop. Both return to the landing.

The grouping and the within-group ordering live in a pure function in `src/core/browser/`, so they are testable without Obsidian.

## The entity page and navigation

**The view.** `ContentBrowserView extends ItemView`, view type `dragonglass-content-browser-view`, registered in `main.ts`. It opens in the main pane on desktop and phone, never in a sidebar. There is one: opening the browser while it is already open focuses that tab. A command, "Open content browser", and a ribbon icon open it.

**Routes.** The view is a stack of routes: `landing`, `results` (a category or a kind, with its chips, source, filter text and scroll), `search` (the text) and `entity` (an id). The route type and its push and pop live in `src/core/browser/route.ts` as pure functions. The back button pops one route, and so does Alt+Left on desktop. The stack is saved with the view's state, so a restart reopens the tab on the same page.

**`openContentBrowser(app, filter)`.** The placeholder in `src/obsidian/ui/browser/open-content-browser.ts` becomes real and keeps its signature. It reuses the open tab or opens one, then sets the route:

| `filter` has | Lands on |
| --- | --- |
| `entity` | that entity's page, on top of the landing |
| `kind` | the results page for that kind, with `sourcebook` and `text` applied if given |
| `text` only | search with that text |
| `sourcebook` only | the landing, with a notice that a sourcebook alone has no page yet |
| nothing | the landing |

**The entity page** is a stub the reader-editor will replace. It reads `catalog.entity(id, "vault")` and shows:

- the name as the title, and a line with the kind label and the supplying source's name
- a "Patched" badge when a patch touched it, and, when a patch deleted it, a "Deleted by a patch" banner above the unpatched element
- the element's `text` rendered as Obsidian markdown, or "This element has no text."
- the id, with a copy button, and the tags if there are any

If the id is no longer in the catalog it says "This element is no longer available." It has no edit controls.

## Files, tests and acceptance checks

| File | Change |
| --- | --- |
| `src/core/types.ts` | `BrowseCategory`; `KindElement.category?` |
| `src/core/content/browse-categories.ts` (new, core) | `BROWSE_CATEGORIES`, `categoryOf`, `kindsInCategory` |
| `src/core/content/validate.ts` | Warning for an unknown `category` |
| `content/core/content/kinds.json` | `category` on the ten kinds |
| `src/core/content/catalog.ts` | Sort by name then id before paging, if it does not already |
| `src/core/browser/route.ts` (new, core) | Route type, push, pop, serialise, restore |
| `src/core/browser/search-groups.ts` (new, core) | Group and order search results |
| `src/obsidian/ui/browser/ContentBrowserView.ts` and React components | Landing, results, search, entity page, styles |
| `src/obsidian/ui/browser/open-content-browser.ts` | Real implementation, same signature |
| `src/main.ts` | `registerView`, the command, the ribbon icon |
| `docs/schema.md` | `category` on kinds |

Tests: category lookup and the unknown-category warning; the route stack including serialise and restore; search grouping and prefix-first ordering; catalog paging with no duplicates or gaps across pages.

Conventions: `src/core/` imports nothing from `obsidian`, the full suite passes, and `kinds.json` validates strict with 0 errors and 0 warnings.

Acceptance:

- [ ] Seven tiles appear in the order of the categories table, and each count equals the matching query's `total`. A tile with 0 is muted and still opens.
- [ ] "Browse any kind" lists exactly the browsable kinds that have entities, in `order`. `language`, `condition` and `action` are there. `species-trait` is not.
- [ ] A kind a source declares with `category: "options"` appears under Options & Features. A kind with no category appears only under "Browse any kind".
- [ ] An unknown `category` value warns on the kind and leaves it uncategorised.
- [ ] The Species tile opens a page with chips All, Species and Subspecies. The source dropdown narrows to one source.
- [ ] Results are sorted by name, "Show more" pages by 50 with no duplicates or gaps, and patched elements show the badge.
- [ ] Searching "aura" finds subclass features grouped under their kind, with prefix matches first. Over 100 matches shows the narrowing line.
- [ ] Clearing the search returns to the landing.
- [ ] Tapping a result opens the entity page. Back returns to the same results with the same filters and scroll.
- [ ] `openContentBrowser` with `{ kind: "spell" }`, `{ text: "fire" }` and `{ entity: id }` lands on the right page, and a second call reuses the open tab.
- [ ] Closing and restarting Obsidian reopens the tab on the same route.
- [ ] An empty vault shows "No content yet" and the button to content management.
- [ ] On a phone: one column, tiles in two columns, search not auto-focused, 44 px tap targets and no horizontal scroll.
