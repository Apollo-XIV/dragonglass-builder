# Dragonglass content editor: prototype spec

Dec 13, 2026 · Alex

This prototype tests whether Obsidian's live markdown editor can be embedded in stacked sections
on desktop and phone, and measures how reliably mechanics can be inferred from prose. It is a
throwaway view, to be replaced by the real editor.

## 1. Scope

The prototype answers two questions. It builds nothing else, and none of it is meant to ship as
written.

1. **Embedding.** Can Obsidian's live markdown editor sit in several stacked sections on one
   scrolling page, on desktop and on a phone, with typing, focus, auto-height and teardown all
   behaving?
2. **Extraction.** How reliably can mechanics be inferred from prose written in the style of the
   existing content? (Part B, a script with no UI.)

### In scope

- A custom view, opened from the command palette, that edits one subclass page: the subclass
  plus the feature elements it owns.
- The Text lens, working. The JSON lens, working but plain. The fields lens, a placeholder.
- A collapsed Mechanics bar that opens to a read-only list of the element's parts, and the
  buttons that add a child feature.
- Saving to a writable vault source.
- The extraction harness.

### Out of scope

- The content browser and the reading view. The prototype page borrows their look but does not
  share their code yet.
- The schema addition that lets kinds declare suggested fields. The prototype hard-codes the
  subclass and subclass-feature templates.
- Creating patches for read-only sources. Section 7 specifies it; nothing builds it.
- Joining the plugin's undo log, arrow-key hand-off between sections, drag reordering, and visual
  polish.

### Decisions this spec relies on

- All prose is typed markdown and goes into `text`. Existing `fluff` is preserved on save and
  never created by this editor.
- The lens switch (Text, fields, JSON) belongs to each section, not to the page.
- Edit mode looks like the reading view with editors in place of the prose.
- Editor sections are separate components on one seamless page, so undo is per section.

The overview plan holds the wider design. This spec covers only the throwaway view and the
harness.

Everything experimental lives under `src/obsidian/ui/editor-prototype/` and is removable in one
commit. The prose editor adapter (section 5) is the one piece expected to outlive the prototype.

## 2. Opening it in Obsidian

The editor is a workspace view of its own, opened from the command palette. It is not tied to a
file, because the thing being edited is a page made of several elements, not one `.json` file.

### The view

- `ContentEditorView extends ItemView`, view type `dragonglass-content-editor-view`, registered
  in `main.ts` beside `DRAGONGLASS_VIEW` and `PATCH_VIEW`. Not a `FileView`: there is no file to
  bind.
- It mounts React the way `view.ts` does: `createRoot` in `onOpen`, unmount in `onClose`,
  wrapped in `StrictMode` and `PluginContext`. Keep `StrictMode` on. It double-runs effects in
  development, which exposes any editor that is not torn down properly.
- It adds `is-compact` to `contentEl` when `Platform.isPhone`, as `view.ts` does, so the page can
  use the narrow styles.
- `getDisplayText()` returns the root element's name, or "New subclass" for an unsaved draft.
  `getIcon()` returns a lucide pencil.
- `getState()` and `setState()` carry `{ draftId }`, so Obsidian restores the tab on restart. The
  draft itself is stored by the plugin (section 4). A restored view whose draft is gone shows a
  one-line message and a close button.
- One view per draft. Opening a draft that is already open focuses its leaf instead of opening a
  second one. New views open in a new tab (`getLeaf("tab")`).

### Commands

| Command | What it does |
| --- | --- |
| Edit content (prototype) | Opens the element picker below. |
| Reload content editor | Dev only: closes and reopens the active editor view with the same draft. |

A third command, "Force plain prose editor (dev)", turns on the fallback described in section 5.
The view and all three commands exist only while the "Experimental content editor" plugin
setting is on; it defaults to off.

### The element picker

A sequence of stock Obsidian modals, so it works on a phone with no custom UI. The first modal is
a `FuzzySuggestModal` with two kinds of entry:

- "New subclass…" first, then
- every existing `subclass` element that a writable source supplies, found with
  `plugin.catalog.query({ kind: "subclass" })` and filtered by `isWritableSource`. Subclasses
  from read-only sources are not listed in the prototype.

Choosing an existing subclass loads it into a new draft (section 4) and opens the view. Choosing
"New subclass…" asks three things in turn, each a stock modal, then creates a draft and opens
the view:

1. **Class.** `FuzzySuggestModal` over `kind: class` elements. Its `id` becomes the new
   subclass's `class`, and its key (for example `paladin`) gives the tag `<key>-subclass`.
2. **Target source.** A `FuzzySuggestModal` over writable sources only. If there are none, show
   a `Notice` pointing at the content manager and stop.
3. **Name.** The existing `PromptModal`. The name becomes the page heading.

The later browser's Edit button will open this same view through `openContentBrowser`'s
successor, with the entity id in the state. The prototype does not touch the placeholder in
`ui/browser/open-content-browser.ts`.

## 3. The page

The page is one scrolling column of sections: the root element first (the subclass), then each
child (its features). It follows the Figma mockup, which shows the root section and the top of
the first child. Every section has the same parts, in this order.

### One section, top to bottom

1. **Kind label.** Small text above the title. The root reads "Paladin Subclass", built from the
   parent class's name and the kind's label. A child reads "Lv 3 · Paladin Subclass Feature";
   the level part is a chip (see below). The class name comes from the subclass's `class` field.
2. **Title.** The element's `name`, large and bold, as a single-line text input (not the
   markdown editor). Pressing Enter moves focus into the prose editor.
3. **Lens toggle**, top right of the header row. A three-way segmented control with icons only: a
   text cursor (Text), a form-field icon (fields), braces (JSON). The active segment uses
   `--interactive-accent`. It switches this section only.
4. **Body.** In the Text lens, the embedded live editor bound to the element's `text` (section
   5). It has no border, card or background, and it renders headings, bold and italic as the
   reading view will. Placeholder when empty: "Write the description…".
5. **Mechanics bar.** A full-width rounded bar with a wrench icon, the word "Mechanics" and a
   chevron, collapsed by default. It sits directly under the prose, in muted colours. Tapping it
   opens it in place (section 6).

### Between sections

No dividers, cards or borders. The kind label and a vertical gap of about 24 px are the only
separation, so the page reads as one continuous document.

Children follow the root in level order (ties keep creation order), whatever order they were
added in.

### The level chip

A tappable chip in a child's kind label. It opens a native `<select>` of levels 1 to 20.
Changing it moves that child's id from one `levels.<n>.grants` entry of the subclass to another,
and deletes a `levels` entry it leaves empty. The child's own data does not change.

### Layout rules

- The column is as wide as the reading view: `max-width: var(--file-line-width)`, centred. On a
  phone it fills the width with the theme's normal side padding.
- Editors never scroll internally. Each grows to its content and the view's own scroller scrolls
  the page.
- Colours, fonts and the accent come from theme variables and `resolveAccent`; nothing is
  hard-coded. New styles go in `styles.css` under a `dg-editor-` prefix.
- Touch targets on the lens toggle, the Mechanics bar and the level chip are at least 44 px high
  on a phone.

### View actions

- One view action, Save, added with `addAction`. Obsidian shows it in the view header on desktop
  and in the ⋮ menu on a phone, so no extra bar is needed. It is disabled while the draft is
  clean.
- A small dot on the view title when the draft has unsaved changes. Nothing else shows status.

### Reference

The Figma mockup is the visual reference for spacing, weight and the toggle. Where this section
and the mockup disagree, the mockup wins on looks and this section wins on behaviour.

## 4. The draft model

What the view edits is a draft page: a root element plus the child elements it owns, held as
plain JSON. Every lens, and every embedded editor, is a view of that one structure. Nothing is
stored twice.

```ts
interface DraftPage {
  draftId: string;
  sourceKey: SourceKey;          // the writable source it saves to
  root: DraftSection;            // the subclass
  children: DraftSection[];      // owned subclass-feature elements
  removed: { id: string; file: string }[];   // owned elements deleted since the last save
  updatedAt: number;
}

interface DraftSection {
  element: Element;              // the full element, the single source of truth
  baseline?: Element;            // as last saved or loaded; absent for a new element
  file?: string;                 // source-relative file it came from
  lens: "text" | "fields" | "json";   // view state only, never saved
}
```

The `DraftPage` type and the pure functions that change it live in `src/core/` with no Obsidian
imports, so they are unit tested in node. The view only calls them.

### How edits land

- The title input sets `element.name`. The prose editor sets `element.text`. The JSON lens
  replaces the whole `element`, but only when the buffer parses; while it does not, the section
  shows the parse error and keeps the last good element.
- Switching lens never loses anything: each lens is rebuilt from `element`.
- Existing `fluff` and any field the editor does not know stay on the element untouched.

### Ownership

A child of a subclass is an element that

- has kind `subclass-feature`,
- is named in one of the subclass's `levels.<n>.grants` (as a bare id or as `{ id }`), and
- shares the subclass's `source` and the source it is saved in.

Other grants, such as spells, are not children and are left exactly as they are. A grant with no
matching element in the source is kept and shown as a one-line warning on the root's Mechanics
bar.

### Loading an existing page

Read the elements from the source's own files (`ElementOrigin.file` says which), not from the
content index. The index holds patched elements, and saving one would bake the patch into the
source. Each element's `baseline` is its parsed JSON as read.

### Creating a new page

- The root: `{ id, kind: "subclass", name, source, class, tags: ["<classKey>-subclass"], text: "" }`.
  `source` is the target source's first sourcebook id, and the id namespace is that same id. A
  source with no sourcebook stops with a `Notice`.
- A child: `{ id, kind: "subclass-feature", name: "New feature", source, tags: ["<owner>-feature", "<classKey>-feature"], text: "" }`,
  plus its id added to `levels.<n>.grants` on the root.
- Ids follow `<namespace>:<owner>:<thing>`: the root is `<ns>:subclass:<slug(name)>`, a child is
  `<ns>:<owner>:<slug(name)>` with `<owner>` the last segment of the root's id. `slug`
  lowercases, turns spaces into hyphens and drops anything outside `a-z`, `0-9` and `-`. A clash
  gets `-2`, `-3`.
- An id is fixed at the first save. Renaming never changes it.

### Adding and removing children

- "Add Lv N feature" (section 6) creates a child at the level on the button, or the one picked
  under "+ Other level".
- Deleting a child removes it from the draft and its id from `levels.*.grants`, and records it in
  `removed` so the save deletes it from its file. It asks for confirmation first, with the
  feature's name.

### Validation

Run `validateElement` on a section's element after every change, debounced by 300 ms. Errors and
warnings show as a count on the section's Mechanics bar. Errors block the save and name the
element; warnings do not. `fillPartKeys` runs on every element at save time, so modifiers and
equipment added in the JSON lens get their keys.

### Persistence

- The plugin keeps drafts under `editorDrafts` in its saved data, keyed by `draftId`, written
  500 ms after the last change and flushed in `onClose`.
- A draft is dirty when any element differs from its `baseline` (use `sameValue` from
  `core/patch`) or `removed` is non-empty.
- Closing a dirty view keeps the draft and does not prompt. A successful save replaces every
  `baseline`, clears `removed`, and deletes the stored draft when the view closes.

## 5. The prose editor adapter

This is the part of the prototype most likely to outlive it, and the part most likely to break
when Obsidian updates. All the hackery lives in one module behind a small contract. Nothing else
in the plugin imports Obsidian's internal editor class.

```ts
interface ProseEditorOptions {
  value: string;
  placeholder?: string;
  onChange(value: string): void;
  onFocus?(): void;
  onBlur?(): void;
  sourcePath?: string;   // for resolving links; the root element's source file
}

interface ProseEditorHandle {
  readonly kind: "obsidian" | "fallback";
  getValue(): string;
  setValue(value: string): void;   // applies only when it differs from the document
  focus(): void;
  destroy(): void;
}

function createProseEditor(app: App, container: HTMLElement, options: ProseEditorOptions): ProseEditorHandle
```

Files: `prose-editor.ts` (the adapter, no React) and `ProseEditor.tsx` (the React wrapper), under
`src/obsidian/ui/editor-prototype/`.

### Getting Obsidian's editor

The editor class (`ScrollableMarkdownEditor`) is not exported and has no official API. The known
technique:

1. Create a temporary embed through `app.embedRegistry.embedByExtension.md`, walk up its
   prototype chain to the editor constructor, and unload the temporary embed.
2. Subclass that constructor. It takes roughly `(app, containerEl, options)`, and the options
   include `value`, `onChange`, `onBlur`, `onEscape` and `cursorLocation`.
3. Resolve the class once, lazily, and cache it.

Reference implementations, to be read before writing any code: Fevol's "Embeddable CM Markdown
Editor" gist (derived from mgmeyers' obsidian-kanban code, MIT),
`src/editor-ext/markdownEditor.ts` in the Task Genius plugin, and the `obsidian-typings`
package for types. If the references cannot be fetched, implement from this description and say
so in the PR. Keep the attribution comment the MIT licence requires.

Known traps:

- From Obsidian 1.5.8 the constructor must call `this.set(...)`, or the editor renders blank.
- Enter must insert a newline. If the reference's default `onEnter` swallows it, override it.
- The temporary embed must be unloaded, or it leaks.
- Do not give the container the `markdown-embed` class or anything that brings embed chrome
  (borders, the hover link icon).

### Fallback

`createProseEditor` must never throw. If resolving the class or constructing the editor fails for
any reason, it logs one `console.warn`, then returns a handle of `kind: "fallback"`: an
auto-sizing `<textarea>` with the same contract. A command, "Force plain prose editor (dev)",
sets a module flag that makes every new editor use the fallback, so the path can be tested
without breaking Obsidian.

### React wrapper

- Create the editor in one `useEffect` against a ref'd `div` and call `destroy()` in the cleanup.
  The effect must survive being run, destroyed and run again, which `StrictMode` does on every
  mount.
- Keep `value` in the page's draft state, not the editor's. Push edits up through `onChange`.
  Never write the value back to the editor on each keystroke, because the cursor jumps. Call
  `setValue` only when the prop differs from `getValue()`, which happens when another lens
  changes the text.
- Keep the latest `onChange` in a ref so the editor is not rebuilt when the callback changes.

### Behaviour the adapter owns

- **Height.** The editor grows to its content and never scrolls internally. Each section is a
  sibling in the React column, not nested inside another editor, so no resize observer or block
  widget is needed. Confirm that this holds.
- **Active editor.** On focus, set `app.workspace.activeEditor` to this editor, so Obsidian's
  commands, hotkeys and the mobile formatting toolbar act on the focused section. Restore the
  previous value on blur.
- **Click target.** Clicking anywhere in the section's body, including the empty space under the
  last line, focuses the editor and puts the caret at the end. One forum report describes a
  focus strip of about 10 px; check for it and fix it with CSS.
- **Keyboard.** On a phone, when the keyboard opens, the caret scrolls into view inside the page
  scroller.
- **Undo.** Each editor has its own history. Ctrl+Z inside one section affects only that section.
  The mockup's section headers make this visible, so it needs no further handling in the
  prototype.

### Teardown

`destroy()` unloads the editor, removes its DOM and any listeners it added to `document` or the
workspace, and clears `activeEditor` if it still points at this editor. Closing the view destroys
every editor in it.

## 6. Lenses and the Mechanics bar

The prototype builds just enough of these to exercise the data model and the save. Nothing here
is a design for the finished editor.

### Lenses

| Lens | In the prototype |
| --- | --- |
| Text | Real. The embedded prose editor, bound to `text`. |
| Fields | A placeholder. A line saying the field editor comes later, and under it a read-only two-column list of the element's top-level scalar fields (`id`, `kind`, `source`, `page`, `class`, `tags`). This shows how kind-specific fields will sit. |
| JSON | Real but plain. The whole element as pretty-printed JSON (two-space indent) in an auto-sizing monospace `<textarea>`. |

The JSON lens applies a change as soon as the buffer parses and the element passes
`validateElement` without errors. Otherwise the buffer stays as typed, the error shows under it
in red, and the element keeps its last good value. A change to `id` or `kind` on a saved element
is rejected with the message "id and kind can't change after the first save".

### The Mechanics bar, collapsed

A `<button>` with `aria-expanded`, showing the wrench icon, "Mechanics", and on the right a red
error count and an amber warning count when there are any, then the chevron.

### The Mechanics bar, open

It opens in place and pushes the content below it down. Open state is view state and is not
saved. It holds, in order:

1. **Parts.** One read-only row per part the element carries (`grants`, `choices`, `modifiers`,
   `resources`, `actions`, `effects`, `innateSpells`, `equipment`, `levels`), each with the
   part's name, a count and a one-line summary. A modifier summarises as
   `abilities.con.score add 2`; a grant as the element's name when it resolves, otherwise its id.
   A single "Edit in JSON" link below the rows switches this section to the JSON lens.
2. **Diagnostics.** The `validateElement` output for this section, errors first, each with the
   field it concerns.
3. **Add feature** (root section only). A row of buttons "+ Lv 3", "+ Lv 7", "+ Lv 10", "+ Lv 14"
   and "+ Other level" (a native `<select>` of 1 to 20). Each creates a child at that level
   (section 4), appends its section to the page in level order, and focuses its title. Several
   features at one level are allowed. No button is hidden because a level is taken.
4. **Delete feature** (child sections only). A destructive button at the bottom, with a
   confirmation modal naming the feature.

### Left out on purpose

- No editing of parts outside the JSON lens.
- No suggested mechanics in the UI. Part B (section 8) measures whether they are worth building,
  and the answer decides whether the chips ever appear.
- No suggested-field hints from kinds. The prototype hard-codes the subclass and
  subclass-feature templates.

## 7. Saving

### Writable sources: built in the prototype

The picker offers only vault-folder and local-path sources, so this is the only path the
prototype builds. The writers already exist in `src/obsidian/content-editor.ts`: `upsertElement`
and `removeElement`.

Save runs these steps in order and stops at the first failure:

1. Run `validateElement` on every section. Any error stops the save, and a `Notice` names the
   element and the first error.
2. Run `fillPartKeys` on each element.
3. Re-read each element's file and compare the element on disk with its `baseline` using
   `sameValue`. A mismatch means the file changed since the draft was loaded. Skip that element,
   keep the draft dirty, and show "<name> changed on disk since you opened it". There is no merge
   in the prototype.
4. Write each element with `upsertElement(sources, target, element, { file })`. The file is the
   section's own `file` when it has one. A new page writes the root and its children into one
   array file, `content/<owner>.json`, where `<owner>` is the last segment of the root's id. A
   child added to an existing page goes into the root's file.
5. For each entry in `removed`, call `removeElement(sources, target, id, file)`.
6. On success, replace every `baseline` with what was written, clear `removed`, and reload that
   source through the same path the content manager uses after its own writes. Find it in
   `source-actions.ts` and reuse it, so the new elements appear in the index without a restart.
7. Show "Saved <name> and N features to <source name>".

The writes are not atomic. If one fails, the elements already written have their baselines
updated, the rest stay dirty, and the notice lists what did not save.

The root and its children sit in one file on purpose. It makes a page one unit on disk, which
suits this prototype. The real editor will revisit it.

### Read-only sources: specified now, built later

A page from a GitHub, URL or zip source cannot be written. Saving it will produce patch ops
instead, so that the layout built now works for it unchanged.

- For each element in the page, `diff(before, after, id)` from `core/patch` makes the ops.
  `before` is the element as the index resolves it below the patch being written, meaning the
  source plus every patch applied before this one, because that is what a patch's `base` hashes
  are taken from. It is not the raw source element and not the fully patched one.
- A child added in the editor becomes a `put` op. A removed child becomes a `delete`.
- The ops go into the editable local patch the user chose, using the file operations in
  `obsidian/patch-files.ts`. `squash` merges repeated saves so the patch does not grow with
  every edit.
- `DraftSection.baseline` already holds what `diff` needs as `before`. The prototype's draft
  model is meant to carry over unchanged.

One question this leaves open for the real editor: a new child added to a read-only subclass
needs an id namespace and a `source` sourcebook, and a patch has neither. The prototype avoids it
by never writing to read-only sources.

## 8. Part B: the extraction harness

Part B is a script that produces a report. It has no UI and does not depend on Part A. Its
question is whether the converter's extractors are reliable enough that suggested mechanics are
worth showing in the editor at all.

### What is being measured

The converter has two deterministic extractors, both in `dragonglass-5etools-converter/src`. They
are pattern rules for the books' stock phrasing, written to prefer silence to a wrong number.

- `readMechanics(text, already)` in `mechanics.ts` returns `{ modifiers, extracted, detected }`.
  `detected` lists clauses that clearly carry mechanics but could not be converted.
- `applyStockPhrases(element, overlaid, spent)` in `stock-phrases.ts` reads activation, uses
  and recharge, and puts `resources` and `actions` on the element. It mutates the element it is
  given.

The LLM path (`src/llm`) is out of scope. It costs tokens, and the plugin could not run it as a
quiet suggestion.

### Where it lives

`scripts/extraction-report.ts` in `dragonglass-builder`, run with `tsx` like `npm run validate`,
as `npm run extraction-report`. It imports the two extractors by relative path from the
converter checkout beside this one. Where that checkout is absent it prints one line saying so
and exits 0, the same way `tests/srd/spell-limits.test.ts` skips. It changes nothing in the
converter.

### Method

1. Load a set of hand-mechanised elements with `indexFromDisk` from `src/node/load-source`. Two
   sets, reported separately:
   - `content/srd`, the hand-converted slice in this repo, whose mechanics a person wrote.
   - The published `dragonglass-source-5e-srd-5.1` and `-5.2` repos beside this checkout, when
     present. Their mechanics are partly converter output and partly overlay entries, so they
     measure agreement with the converter's own work as well.
2. For each element of a feature kind with non-empty `text` (the converter's `FEATURE_KINDS`),
   take a copy and remove `modifiers`, `resources`, `actions`, `effects` and `innateSpells`. Run
   both extractors on the copy.
3. Compare what they produced with what the original element carried.

### Matching rules

| Part | A suggestion is right when | It is key-only when |
| --- | --- | --- |
| Modifier | the original has a modifier with the same key (`target.op`) and an equal `value` | same key, different value |
| Resource | the original has a resource whose `max` and `recharge` `on` values equal it | one of the two matches |
| Action | the original has an action with the same `activation` and `cost` | activation matches only |

Anything suggested with no counterpart on the original is wrong. Use `sameValue` from
`core/patch` for equality.

### What the report contains

Written to `docs/reports/extraction-reliability.md`, one table per set, one row per part
category:

- suggested, right, key-only, wrong;
- precision (right over suggested) and key precision (right plus key-only over suggested);
- hand-authored count and recall (right over hand-authored);
- recall again over the prose-sourced subset: parts whose own `text` appears in the element's
  `text`. A mechanic that came from a typed 5etools field and that the prose never states cannot
  be extracted, so it should not count against recall;
- the count of `detected` clauses, which is how often the extractor knew there was a mechanic
  and could not express it.

Then a list of every wrong and key-only suggestion, each with the element id, the quoted
sentence and what the original has. That list is the useful part. It shows whether the errors
cluster in a few phrasings or are spread out.

### How to read it

- The extractors recognise the books' stock phrasing, so these numbers describe SRD-style text.
  Homebrew written in a different voice will do worse, and the report says so in a line at the
  top.
- The hand-mechanised sets are small. Every table shows its sample size, and no category with
  fewer than ten suggestions gets a percentage.
- Proposed bar, for you to confirm or change: a category's suggestions appear in the editor only
  where precision is at least 90%. The converter's own header calls a wrong modifier worse than
  none, and a suggestion that looks authoritative but is wrong is the case this bar guards
  against.

## 9. Acceptance checks, files and conventions

### Part A checks

Each is checked on desktop and on a real phone running Obsidian mobile, and the result is
recorded as pass, fail or not testable, with a line of evidence.

- The command opens the picker, "New subclass…" walks through class, source and name, and the
  page appears with the root section.
- Typing works and the soft keyboard behaves on the phone. The caret stays visible when the
  keyboard opens.
- Focus moves cleanly between the title, the root editor and each child editor. Tapping the empty
  space under the last line focuses the editor with the caret at the end, and the focus area is
  not a thin strip.
- Each editor grows to fit its content, never scrolls on its own, and the page scrolls normally.
- Under `StrictMode` each section has exactly one editor. Closing the view leaves no `.cm-editor`
  nodes and no document or workspace listeners behind.
- `onChange` round-trips with no cursor jumping, including after switching a section to the JSON
  lens, editing `text` there, and switching back.
- The mobile formatting toolbar and the command palette act on the focused section's editor,
  because `activeEditor` follows focus.
- With "Force plain prose editor (dev)" on, every section uses the textarea fallback and the
  whole flow, save included, still works.
- Ctrl+Z (desktop) undoes only the section that has focus.
- The level chip moves a child's id between `levels.<n>.grants` entries. Deleting a child removes
  it from the draft and, after a save, from the file.
- Round trip: create a subclass with two features and save. The file on disk is valid,
  `npm run validate -- <source> --strict` passes, the elements appear in the index without a
  restart, and reopening from the picker shows the same content.
- Edit and save again: only changed elements are rewritten. Change one of the elements on disk by
  hand while the view is open and save: that element is skipped with the "changed on disk"
  message.
- Close and reopen Obsidian with a dirty draft: the tab restores and the draft is intact.

### Automated tests

- `tests/editor/draft.test.ts`: id and slug generation with clashes, ownership resolution
  (including a grant that names a spell, and a grant with no element), moving a grant between
  levels, adding and removing children, dirty detection.
- `tests/editor/prose-editor.test.ts`: with the forced flag, `createProseEditor` returns
  `kind: "fallback"` and honours the whole contract against `tests/stubs/obsidian.ts`. It never
  throws when `embedRegistry` is missing.
- Part B has a smoke test that checks the script exits cleanly when the converter checkout is
  absent.
- Screenshots on desktop use the headless Obsidian setup in `docs/visual-testing.md`. The phone
  checks are manual.

### Files

| Path | Holds |
| --- | --- |
| `src/core/editor/draft.ts` | `DraftPage`, creation, ownership, grant moves, dirty check, ids. Pure. |
| `src/core/editor/templates.ts` | The hard-coded subclass and subclass-feature templates: labels, tags, level buttons. |
| `src/obsidian/ui/editor-prototype/ContentEditorView.ts` | The view, its state and its Save action. |
| `.../EditorPage.tsx`, `Section.tsx` | The page and one section: header, lens toggle, body, Mechanics bar. |
| `.../prose-editor.ts`, `ProseEditor.tsx` | The adapter and its React wrapper. |
| `.../ElementPickerModal.ts` | The picker modals. |
| `.../draft-store.ts`, `save.ts` | Draft persistence in plugin data, and the save steps. |
| `scripts/extraction-report.ts` | Part B. |
| `docs/specs/content-editor-prototype-spec.md` | This spec, saved into the repo. |
| `docs/reports/extraction-reliability.md`, `editor-prototype-findings.md` | The two outputs. |

### Conventions

- Follow `CLAUDE.md`. `src/core/` imports nothing from `obsidian`. `npm test`,
  `npm run typecheck` and `npm run build` pass before the PR.
- No change to `types.ts`, the validator, the schema or any existing content.
- The view and its commands exist only while a plugin setting, "Experimental content editor", is
  on. It defaults to off, so alpha builds do not expose a throwaway view. The two dev commands
  appear only with it on.
- Mark every prototype file with a header comment: "PROTOTYPE: throwaway, except the prose
  editor adapter."
- Work on a branch, open a PR, do not merge.

### What comes back

The PR, plus `docs/reports/editor-prototype-findings.md`: the answer to each of the two
questions, a pass, fail or not-testable line for every check above, and the three things that
surprised the implementer most. A failed check is a finding and does not block the PR.
