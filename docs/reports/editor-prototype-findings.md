# Content editor prototype: findings

What came back from `docs/specs/content-editor-prototype-spec.md`. The prototype lives in
`src/obsidian/ui/editor-prototype/` and `src/core/editor/`, behind the "Experimental content
editor" setting (off by default).

How it was checked: desktop checks ran in the real Obsidian 1.14.5 desktop app against the test
vault, driven over CDP with trusted input events (`Input.insertText`, `Input.dispatchKeyEvent`,
real mouse presses), with screenshots. The vault had a new vault-folder source, `Homebrew`, made
for the purpose. **No phone was available**, so every phone line below says "not testable" with
what was checked instead: the narrow styles were checked by squeezing the view to 390 px with
`is-compact` on.

## The two questions

### 1. Embedding: yes, on desktop

Obsidian's own live editor sits in several stacked sections on one scrolling page, and typing,
focus, auto-height and teardown all behave. It is the real `ScrollableMarkdownEditor`, resolved
from a throwaway markdown embed as in Fevol's gist. Headings, bold and italic render live, Enter
makes a newline, and each section has its own undo history. The editor grows to its content with
four CSS overrides and nothing else: no resize observer and no block widget. A 60-line text gave
`.cm-scroller` `scrollHeight == clientHeight` (2856 px), and the view's own scroller took over.
`activeEditor` follows focus, so `editor:toggle-bold` from the command palette bolded the focused
section and only that one. A plugin disable or a view close leaves no `.cm-editor` nodes behind,
takes off the `setActiveLeaf` patch and clears `activeEditor`. StrictMode gives exactly one
editor per section.

On a phone it is unanswered. The adapter does the work the spec asks for: the caret scrolls into
view on a `visualViewport` resize, the touch targets are 44 px, and `activeEditor` is set for the
mobile toolbar. None of it has been seen on a device.

### 2. Extraction: not reliable enough to suggest, on the spec's 90% bar, except resources in 5.2

`docs/reports/extraction-reliability.md` has the tables. In short:

| Set | Modifier precision | Resource precision | Action precision (key precision) |
| --- | --- | --- | --- |
| content/srd (25 features) | too few to say (3 of 4) | too few (2 of 3) | too few (4 of 6) |
| SRD 5.1 published (311) | 80% | 63% | 63% (83%) |
| SRD 5.2 published (381) | 33% | **100%** (31 of 31) | 67% (95%) |

The 5.1 and 5.2 sets mostly measure agreement with the converter's own earlier output, as the
spec warns. Only 5.2 resources clear the 90% bar.

The error list is the useful part, and it clusters. It is not spread out:

- **All 14 wrong 5.2 modifiers, and 2 in 5.1, are right facts in the wrong place.** "You have
  Resistance to Poison damage" on Dwarven Resilience, while the published content carries that
  resistance on the dwarf species, which grants the trait. Read the spec's way, the trait has
  nothing, so the suggestion is "wrong". The report annotates each one with the element that
  carries it. In the editor this is a duplicate warning, not a wrong number. With these 16 set
  aside, modifier precision is 7 of 7 in 5.2 and 12 of 13 in 5.1.
- **Most key-only actions have the right activation and no cost**, because stripping `resources`
  also strips the class-table pool the action spends (Channel Divinity, Wild Shape, Ki). The
  extractor can't name a pool it never saw. In an editor whose element still had its pools, most
  of these would match.
- **The 5.1 wrong resources are one phrasing**: seven invocations whose text says "You can't do
  so again until you finish a long rest" get a 1-use pool that the hand content doesn't give them.
  The 5.1 wrong actions are those same seven, plus Bardic Inspiration, which has no activation
  sentence the extractor reads.
- The 5.2 wrong actions (Breath Weapon, Large Form, Adrenaline Rush) are `special` because the
  activation is phrased "When you take the Attack action…" or "as a Bonus Action" inside a longer
  sentence.

The prose-sourced recall the spec asks for comes out empty in every set: no hand-authored part's
own `text` appears verbatim in its element's text. Actions carry a summary, not a quote, and
modifiers and resources rarely carry text at all. That column needs a different definition of
"prose-sourced" before it can say anything.

Recommendation: suggest **resources** only, and modifiers only where neither the element nor
anything granting it already carries that target. Don't suggest actions until they can see the
pools the class already declares.

## Part A checks

| Check | Desktop | Phone |
| --- | --- | --- |
| The command opens the picker; "New subclass…" walks through class, source and name; the page appears with the root section | **pass**: Paladin (SRD) › Homebrew › "Oath of the Tide" gave a "Paladin Subclass" page | not testable |
| Typing works; the soft keyboard behaves; the caret stays visible when the keyboard opens | **pass** for typing (real key events, Enter a newline) | not testable: the `visualViewport` scroll is wired but unseen |
| Focus moves between title, root editor and child editors; tapping the empty space under the last line focuses with the caret at the end; not a thin strip | **pass**: the new feature's title takes focus, Enter goes to its prose, and a click at 92% of an empty body focused it (`.cm-content` 24 px tall in a 45 px host) | not testable; the 390 px compact layout looks right |
| Each editor grows to fit, never scrolls on its own, the page scrolls | **pass**: `scrollHeight == clientHeight` with 60 lines | not testable |
| Under StrictMode each section has exactly one editor; closing leaves no `.cm-editor`, document or workspace listeners | **pass**: 3 sections, 3 editors; 0 `.cm-editor` after close and after a plugin disable; `setActiveLeaf` restored; `activeEditor` null | not testable |
| `onChange` round-trips with no cursor jumping, including through the JSON lens and back | **pass**: an edit in JSON reached the editor, and typing after switching back appended in place | not testable |
| The mobile toolbar and the command palette act on the focused section | **pass** (palette): `editor:toggle-bold` bolded the selection in the focused section only | not testable (toolbar) |
| "Force plain prose editor (dev)": every section is the fallback and the flow, save included, works | **pass**: 2 textareas, 0 editors; typed, saved, auto-height grew to 72 px; turning it off and reloading gave the editors back | not testable |
| Ctrl+Z undoes only the focused section | **pass**: the root kept its edit while the focused feature's was undone | n/a |
| The level chip moves a child's grant; deleting a child removes it from the draft and, after a save, from the file | **pass**: 3 → 10 moved the grant and deleted the emptied `3` entry; the delete asked "Delete "Tidal Strike"?", and the save removed it from `content/oath-of-the-tide.json` | not testable |
| Round trip: create with two features and save; the file is valid; `validate --strict` passes; the index has them without a restart; reopening shows the same content | **pass** after one fix (below): `validate -- vault/Homebrew --strict` gave 0 errors and 0 warnings; reopening through the picker gave the same three sections | not testable |
| Edit and save again: only changed elements are rewritten; an element changed on disk is skipped with "changed on disk" | **pass**: one write for one edited feature; a hand edit gave "Aura of the Deep changed on disk since you opened it" and kept the draft dirty | not testable |
| Close and reopen Obsidian with a dirty draft: the tab restores intact | **pass**: a real quit and relaunch restored "Oath of the Tide ●", with its last edit | not testable |

Automated: `tests/editor/draft.test.ts` (12 tests), `tests/editor/prose-editor.test.ts` (the
forced fallback's whole contract against a small fake DOM, and no throw with no
`embedRegistry`), and `tests/editor/extraction-report.test.ts` (exits 0, with one line, with no
converter). The full suite passes.

## What surprised me most

1. **Saving didn't reach the index.** No reload-after-write path existed in `source-actions.ts`
   to reuse. The obvious one, `sources.invalidate(sourceKey)`, drops the loaded source but not
   the location's memoised file listing, so a re-read finds the old file list and silently misses
   a new file. The first round trip saved a valid file that the index never saw. The fix is
   `plugin.reloadSource(key)`, which invalidates the source's *location*. The real editor (and
   anything else that writes a new file into a source) needs that.
2. **An unsaved section's id follows its name.** "Fixed at the first save" means a draft's ids
   are re-derived on every keystroke in a title. So nothing in the view can be keyed by id:
   keying React by it remounted the editor on every letter. Sections carry a stable `uid` that is
   view state only. The draft model in the spec needs it too.
3. **Obsidian's internal editor was the easy part.** It took one resolution trick, one `set()`
   call, a subclass hook for the placeholder and four CSS rules, and it has not misbehaved. The
   things that cost time were around it: a confirmation modal that outlives its view and writes
   a dead session's draft back (now ignored once a session closes), the clean-draft-deleted-on-close
   rule (a reload of a saved page restores to "This draft is gone", as specified, but it reads
   like a bug), and discovery's cache above.

## Notes for the real editor

- **References.** Fevol's gist was read and followed, and its MIT notice is in
  `prose-editor.ts`. Task Genius's `src/editor-ext/markdownEditor.ts` could not be fetched: the
  repo has moved to `taskgenius/taskgenius-plugin` and the file is no longer at that path. The
  `obsidian-typings` package wasn't added; the adapter types only the handful of internals it
  touches.
- **The adapter departs from the gist** in four ways. It has no `monkey-around`: one shared
  `setActiveLeaf` patch is put on for the first live editor and taken off after the last. It
  binds no Enter or Mod+Enter key, so Enter inserts a newline. `setValue` is quiet, so a value
  pushed in from another lens is not reported back as an edit. And it resolves the class once,
  warning once if that fails.
- **`sourcePath` is accepted and unused.** The owner mock has no file, so links resolve from the
  vault root.
- Clicking below the last line of a non-empty section lands the caret where CodeMirror puts it,
  which can be inside a closing `*`, not past it. The empty-body click goes to the true end.
- A clean draft is deleted when its view closes (spec §4), so a restart restores a saved page as
  "This draft is gone". If the real editor keeps restorable tabs, it should reload a clean page
  from its source instead.
