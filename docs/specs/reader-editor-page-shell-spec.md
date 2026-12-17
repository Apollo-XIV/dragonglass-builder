# Reader/editor page shell

Dec 14, 2026 · @Alex

## Scope and decisions

This spec builds one page that reads or edits a content element and the elements it owns, and defines how an edit starts from the content browser. It promotes the prototype editor (`src/obsidian/ui/editor-prototype/`, `docs/specs/content-editor-prototype-spec.md`) into the real thing, and replaces the reader body in `src/obsidian/ui/browser/reader.tsx` (`readerFor`, `DetailBody`).

Decisions this spec relies on:

1. Reader and editor are one page. Edit mode is the same sections with their editors switched on; read mode is the same sections with them inert.
2. Editing always opens in its own tab. The page does not know where it is hosted, so moving editing into the sidebar later is a host change only.
3. The browser's desktop sidebar and phone bottom sheet show the full page in read mode, not a preview.
4. Each section ends with a Mechanics foldout. There are no inline anchors in the prose.
5. Every section keeps its Text / Fields / JSON toggle in read mode too, so another element can sit in a reader tab beside an editor and be read as fields or JSON.
6. The edit menu has two ways in: duplicate into a local source, or patch in place.
7. Drafts autosave. Nothing reaches a source or a patch until Save.

Also decided: an element in a writable local source is edited in place and saved to that source, not patched; and the prototype's "Experimental content editor" setting goes, with Edit always on.

Already in the repo on `content-browser-editor`: the draft model (`src/core/editor/draft.ts`: `DraftPage`, `loadPage`, `ownedChildren`, `rederiveIds`, `planWrites`), draft storage (`editorDrafts` in plugin data, `DraftSession`), the sections with lens toggle and Mechanics bar (`Section.tsx`), save to a writable source (`save.ts`), the patch `diff` helper and local patch files (`src/obsidian/patch-files.ts`). New here: read mode, the tab host, the header controls and edit menu, duplicate, and save to a patch.

## The page component

`ContentPage` draws a root element, then the elements it owns in level order, as one scrolling column. Each section is what `Section.tsx` draws today: kind label, title, body, Mechanics foldout (the Text / Fields / JSON pill is the page's, below). Move `editor-prototype/` to `src/obsidian/ui/content-page/` and drop the "PROTOTYPE" headers; the prose editor adapter comes with it unchanged.

**Props.** Read and edit are one component with two inputs, so the host chooses and the page never asks where it is:

```ts
type ContentPageProps =
  | { mode: "read"; page: PageModel }
  | { mode: "edit"; session: DraftSession; index?: ContentIndex };
```

`PageModel` is `{ root: DraftSection; children: DraftSection[] }`, the part of `DraftPage` the page draws. The lens is the page's own view state, never saved: one Text / Fields / JSON pill in the page's top-right corner, on the root's kind label row, switches the root and every child at once. Sections carry no toggle of their own.

**Read input.** New `readPage(catalog, id)` in `src/core/browser/read-page.ts` builds the `PageModel` from the vault-scope catalog: the root is `catalog.entity(id, "vault").element`, its owned children come from `ownedChildren` with the kind's `childSlots`, ordered with `orderedChildren`. It is the element as characters will get it, patches included. When a patch deleted the element, the page shows the source's own element under the existing "Deleted by a patch" banner.

**Differences between the modes**

|  | Read | Edit |
| --- | --- | --- |
| Title | Plain heading | Input, as now |
| Text lens | Rendered with `Markdown` (fluff after text) | The embedded prose editor |
| Fields lens | Read-only list of the template's suggested fields | Placeholder as now until the field editor lands |
| JSON lens | Read-only formatted JSON | The JSON textarea, as now |
| Mechanics foldout | Opens to read-only part rows | Same rows plus diagnostics, Add feature, Delete feature |
| Pill | Shown, switches the view only | Shown |

**The Mechanics foldout.** Closed, it shows summary chips for the parts the section carries, such as "2 grants" and "1 resource", ahead of the existing error and warning counts, so mechanics are visible without opening it. Open, it shows the part rows the prototype already builds (name, count, one-line summary). Editing parts is the next spec; here the foldout only gains the chips and works in read mode. Open state is view state.

**Kinds without children.** A spell or a feat has no child slots, so its page is one section. The same component draws it.

## Hosts

Three hosts draw the page. Only the tab can edit, and that is a property of the host, not the page.

| Host | Where | Modes | Built from |
| --- | --- | --- | --- |
| Tab | Main pane, desktop and phone | Read or edit | New `ContentPageView` |
| Dock | Desktop browser, beside the list | Read | `ReaderPane` in `reader.tsx`, inside `SheetDock` |
| Sheet | Phone browser, bottom sheet | Read | `ReaderSheet` in `reader.tsx`, via `useSheet` |

**The seam.** The dock and sheet render `<ContentPage mode="read" page={readPage(catalog, id)} />` and nothing else about the page. To let the sidebar edit later, a host passes `mode="edit"` with a `DraftSession`. Do not put host checks inside `ContentPage` or `Section`.

**The tab: `ContentPageView`.** An `ItemView` with view type `dragonglass-content-page-view`. It replaces `ContentEditorView` (`dragonglass-content-editor-view`) and takes over its draft handling: the `getState`/`setState` pair, `DraftSession`, the Save view action, the dirty dot in the tab title, and the "This draft is gone" screen for a restored tab whose draft no longer exists. No migration is needed for tabs of the old type.

Its state is one of:

| State | Shows | Tab title | View actions |
| --- | --- | --- | --- |
| `{ entityId }` | Read mode | The element's name | Edit (opens the edit menu) |
| `{ draftId }` | Edit mode | The draft root's name, with the dirty dot | Save, and Discard draft in the more-options menu |

One read tab per `entityId` and one edit tab per `draftId`: opening one that exists focuses it. Different elements, and the same element in read and in edit, may be open at once. That is how someone writing a subclass keeps another open beside it to read its fields or JSON.

`openContentPage(plugin, entityId)` and `openDraft(plugin, draftId)` are the two entry points; `openDraft` is the prototype's function, kept. A read tab whose element is no longer in the catalog shows "This element is no longer available."

The tab's layout (wide or narrow) comes from `useLayoutMode` on its own width, as the browser's does. Nothing in the page depends on the platform.

## Sidebar header controls

The reader's header gets two buttons beside the collapse button: Open in new tab, then Edit.

**The sidebar is already in.** The browser's reader now sits in `SidePanel` (`src/obsidian/ui/desktop/side-panel.tsx`), as the builder and the sheet do, with the collapse button, remembered width and tucked-away rail. It is built locally and not yet pushed. This spec only adds the two buttons, through `SidePanel`'s `actions` prop, which draws them beside the collapse button.

| Button | Icon | Does |
| --- | --- | --- |
| Open in new tab | `square-arrow-out-up-right` | `openContentPage(plugin, selectedId)`; the browser keeps its selection |
| Edit | `pencil` | Opens the edit menu under the button (next section) |
| Collapse | existing | Existing |

Both new buttons are hidden while nothing is selected and when the selected element is missing. When a patch deleted the element, Open in new tab stays and the edit menu offers only the duplicate option.

**The phone sheet.** `ReaderSheet` puts the same two buttons in its title row, before the close button. Editing on a phone is a goal, and the edit tab is the same tab there.

**The old reader head goes.** `ReaderHead` (title, subtitle, Patched badge) is replaced by the page itself: the root section carries the kind label and title. In read mode only, the root section also shows a meta line under its title with the supplying source's name and the Patched badge, taken from the same `EntityView` fields `readerFor` uses today. The tab host shows the same line.

## The edit menu

The Edit button, in the sidebar, the phone sheet and a read tab's header, opens an Obsidian `Menu` with two items. Either one ends the same way: a draft exists in `plugin.editorDrafts` and `openDraft` has opened it in an edit tab. Nothing is written to disk by choosing.

| Item | What it makes | Saves to |
| --- | --- | --- |
| Duplicate and edit in a local source | A new page that copies this one, with new ids | A local source chosen first |
| Create local patch and edit in place | A draft of this element and its owned children as they are | A local patch, chosen at save |

**Duplicate and edit in a local source**

1. Pick the source. A modal lists the writable sources (the prototype's `writable()` in `ElementPickerModal.ts`: `isWritableSource(target.location)`), plus "New local source…". With none, go straight to creating one. Creating reuses `CreateSourceScreen` and `createSource` in `content-editor.ts`; do not build a second form. A source with no sourcebook is listed disabled with "Has no sourcebook", because the copy's `source` field and its ids need one. The source's first sourcebook is used, as `newPage` does.
2. Make the draft with `duplicatePage` (next section), `plugin.editorDrafts.set(page)`, then `openDraft`.

The source is chosen first, unlike the patch route, because the sourcebook is part of every new id.

**Create local patch and edit in place**

1. Make the draft with `loadPatchPage(catalog, id)`: the element and its owned children as the vault resolves them now, as baselines, with no patch chosen.
2. If a stored draft already exists for this element in patch mode, open that instead, and focus its tab if it is open. The menu item then reads "Resume editing in place".

A patch is chosen, or made, only when the user saves (see "Patch in place").

**Where the element is in a writable local source,** the second item reads "Edit in place" and saves straight to that source, not to a patch, because a patch over your own content only adds a layer. That draft loads with the prototype's `loadExisting`, which reads the source's own files so a patch is never written into the source; the edit page therefore shows the source's element, not the patched one the reader showed. Its draft key is the root element's id, as for a patch draft, and its target is `{ type: "source", sourceKey }`.

## Duplicate

Duplicating copies the whole page: the root and every element it owns, each with a new id, with the root's grants rewritten to point at the copies. Everything else it grants keeps pointing at the original.

**`duplicatePage`** is a pure function in `src/core/editor/draft.ts`, with tests:

```ts
duplicatePage(source: PageModel, input: {
  draftId: string; sourceKey: SourceKey; sourcebook: string;
  taken: ReadonlySet<string>; now: number;
}): DraftPage
```

1. **Copy what the reader shows.** `source` comes from `readPage`, so the copy is the element as the vault resolves it, patches included. For an element a patch deleted, it is the source's own element.
2. **Owned means copied.** The owned children are the ones `ownedChildren` finds: granted by id by the root, carrying the root's `source`, of a kind in the root's slots. Those are the page's "unique grants", such as a subclass's own features. Any other grant (a spell, a class feature owned by another page, a shared feature) is left as the id it is.
3. **Name.** The root's name becomes `<name> - Copy`. Children keep their names.
4. **New ids, made once, up front.** The root's id is `deriveId({ source: sourcebook, kind, name }, taken)`. Each child's is `deriveId({ source: sourcebook, name, parentId: newRootId }, taken plus the ids already claimed)`. Build an old-id to new-id map as you go. Do not clear ids and let `rederiveIds` do it: `rederiveIds` treats the page's own ids as not taken, and the copies start out holding the originals' ids.
5. **Rewrite grants.** Apply the map to the root's `grants` and every `levels.<n>.grants`, in both the string and object forms (`grantId` reads either). Unmapped ids are untouched.
6. **Set `source`.** The root and every copied child get `source` equal to the target sourcebook, so `ownedChildren` still recognises them as owned.
7. **New, not saved.** No section has a `baseline`, `file` or `removed` entry, so every section is dirty and `planWrites` puts them all in `content/<owner>.json`. Lens is `text` on every section. The draft's target is the chosen source (see "Drafts and saving").

For example, with sourcebook `hb`, "Oath of Devotion" and its feature "Oath Spells" come out shaped like `hb:subclass:oath-of-devotion-copy` and `hb:oath-of-devotion-copy:oath-spells`. The slugs come from `slugify`; the shape comes from `deriveId`.

**Renaming afterwards.** While a section is unsaved, its id follows its name, as `rederiveIds` already does, and the root's grants follow the children's ids. The user can rename the copy freely until the first save.

**Hand-edited ids pin.** If the user changes an unsaved section's id in the Fields or JSON editor, that id stops following the name. Add `idPinned?: boolean` to `DraftSection`, set it when `replaceElement` receives a different id for a section with no baseline, and make `rederiveIds` skip pinned sections (their children still derive from the pinned id's owner segment). Today `rederiveIds` overwrites a hand-edited unsaved id on the next rename.

**Checks on save.** The existing `pageIdCollisions` already blocks a save that would overwrite another element in the same source and warns about the same id in another source. Nothing new is needed.

## Patch in place

A patch draft holds the edited elements as whole elements, and turns them into patch ops only at save, against whatever the chosen patch sits on. The user can edit before any patch is chosen, and the patch is chosen once, at Save.

**The draft.** `DraftPage` is subclass-and-source shaped today (`sourceKey` is required). Replace `sourceKey` with a target:

```ts
target: { type: "source"; sourceKey: SourceKey } | { type: "patch"; path?: string }
```

and carry every use of `sourceKey` over. Drafts stored by the prototype, which lack `target`, are dropped. Each section's `baseline` is the element as the vault resolves it at open (`EntityView.element`), patches included, because that is what the user was reading and editing.

**Choosing the patch at save**, first match wins:

| Case | Result |
| --- | --- |
| The draft already has a `path` | That patch |
| `settings.defaultPatch` is set and that patch is editable | That patch, no prompt |
| Exactly one editable local patch | That patch |
| Several, no default | A picker listing them in the Patches screen's order; the choice is kept in `target.path` |
| None | `createPatch(plugin, "Local edits")`, which lists it on top and on; it is not made the default |

Editable means a local patch the user has not locked read-only. A patch draft's more-options menu also offers "Save to a different patch…", which clears `target.path` and shows the picker.

**Ops.** For each section that differs from its baseline, after `validateElement` and `fillPartKeys` as the source save does:

1. `before` is the element resolved with the layers below the chosen patch applied: `applyPatches(base, layersBelow, …)` from `src/core/patch/apply.ts`, with the same base lookup the catalog's overlay uses (`src/core/content/overlay-cache.ts`). That is what a patch's `base` hashes are taken from. How the plugin reaches the layers and the base lookup is not checked here; read how `catalog.ts` builds its vault overlay and reuse it.
2. `ops = diff(before, edited, id)` from `src/core/patch`. It already falls back to `put` or a whole-value `set` where a small op cannot be exact.
3. Remove every op in the patch whose `id` belongs to a section on the page, then append the new ones. Do not `squash`: the draft started from a view that already included this patch's earlier ops for the element, so the new diff is the patch's whole say about it. A section edited back to `before` simply leaves the patch.
4. Sections that did not change are left alone.

**Writing.** New `writePatchOps(plugin, path, ids, ops)` in `src/obsidian/patch-files.ts`: `readLocalPatch`, drop ops for `ids`, append, serialise with the existing `serialise`, `vault.modify`, then `plugin.reloadContent()`. Unlike `writeOnTop` it does not move the patch in the list.

**Stale drafts.** Before computing ops, compare each baseline with the element as resolved now (`sameValue`). If any differ, ask: "Changed since you opened it: \<names>." with Save anyway and Cancel. Save anyway diffs against the current `before`, so the user's version wins. The draft is never refused.

**After saving.** Each saved section's baseline becomes what it was saved as, the draft is clean and stays open, and the notice reads "Saved N changes to \<patch name>". If an enabled patch listed above the target also changes the same element, add "\<patch name> is above it and still wins for \<element>."

**No adding or removing features.** In patch mode the Mechanics foldout hides Add feature and Delete feature, with the hint "Duplicate this page to add features." A new child needs an id namespace and a `source`, and a patch has neither (prototype spec, section 7).

## Drafts and saving

A draft is stored as the user types and written to a source or patch only on Save. All of this is the prototype's behaviour carried over unless marked new.

- **Storage.** `editorDrafts` in plugin data, staged on every change, written 500 ms after the last and flushed when the tab closes (`DraftSession`, `draft-store.ts`).
- **Dirty.** A draft is dirty when any section differs from its baseline or `removed` is not empty. The tab title carries a dot while it is. The Save view action is disabled while the draft is clean or an id collision blocks it.
- **Closing.** A dirty draft is kept, with no prompt. A clean one is deleted.
- **After a save.** The draft stays open and clean, with its baselines replaced.
- **Reload.** Every tab, read or edit, redraws when `plugin.onContentReloaded` fires.

**Which draft the menu reaches**

| Draft | Key | Choosing the menu item again |
| --- | --- | --- |
| Duplicate | A new `draftId` each time | Always starts a new copy |
| Patch in place | The root element's id | Focuses the open tab, or resumes the stored draft |

**Destination line (new).** In edit mode a slim line above the root section says where Save goes: "Saves to \<source name>" for a duplicate, "Saves to a local patch: \<name>" once one is chosen, and "Saves to a local patch, chosen when you save" before that.

**Discard draft (new).** The edit tab's more-options menu (`onPaneMenu`) has "Discard draft…". It confirms with the existing `ConfirmModal`, deletes the draft from `editorDrafts`, and closes the tab.

**What Save does.** For a source target, the prototype's `saveDraft` unchanged: validate, fill part keys, skip any element whose file changed on disk since the draft was loaded, write, remove, reload the source (prototype spec, section 7). For a patch target, the steps in "Patch in place". Either way the notice names what was saved and what was not.

## Out of scope, open questions and checks

**Out of scope**

- Editing parts in the Mechanics foldout. This spec gives the foldout chips and read mode only; part editors are the next spec.
- The Fields editor. It stays the read-only list until its own spec.
- Class pages and other composite roots. The prototype fixes the root kind to `subclass` (`ROOT_KIND` in `core/editor/templates.ts`); this spec reads the root kind and its child slots from the kind template, so any kind opens as a page, but only subclass, subclass feature and spell have templates today.
- A list of stored drafts. A duplicate draft whose tab was closed is stored but has no way back except its restored tab. It needs a place on the browser, soon.
- Other ways into the tab (commands, links from text). The browser's sidebar and sheet are the only ones.
- Editing in the sidebar, Send as PR, patch review, and phone layout polish.

**Removing the experimental gate**

- Delete the `experimentalContentEditor` setting (`settings.ts`, `settings-tab.ts`, `main.ts`) and register the page view and its command unconditionally.
- Rename the "Edit content (prototype)" command to "Edit content". It and the element picker stay as the way to start a brand-new page until the browser has a New button.
- The Edit button is always shown.

**Checks**

- [ ] On desktop, selecting an element shows its full page in the sidebar, with Open in new tab, Edit and Collapse in the header. Collapse and the remembered width work.
- [ ] Open in new tab makes a read tab; doing it again focuses that tab.
- [ ] In read mode nothing is editable, the root's pill switches every section's lens read-only, closed foldouts show chips, and an open one shows the part rows.
- [ ] Edit, then Duplicate, on Oath of Devotion: with no writable source, the new-source form opens; otherwise the picker. The edit tab shows "Oath of Devotion - Copy" and its features under new ids, the copy's grants point at the copies, and a granted spell still points at its original.
- [ ] Renaming the copy updates its ids until the first save. Changing an id in the JSON lens pins it.
- [ ] Saving the copy writes `content/<owner>.json` in the chosen source and the copy appears in the browser. The original is unchanged.
- [ ] Edit, then Create local patch and edit in place, on an SRD element: with no editable patch, Save creates "Local edits" and the browser shows the element as Patched with the new text. The SRD source's files are unchanged.
- [ ] With two editable patches and no default, Save asks which; the answer is kept for the next save.
- [ ] A patch draft closed dirty and reopened from the menu resumes with its edits. Discard draft removes it.
- [ ] Changing the element's source or patches after the draft opens makes Save ask "Changed since you opened it", and Save anyway saves.
- [ ] In patch mode the foldout has no Add feature or Delete feature.
- [ ] Unit tests: `duplicatePage` (new ids not in `taken`, grants rewritten, unowned grants untouched, owned only by `source` and slot kind), `rederiveIds` with a pinned id, and the patch save (applying the written ops to `before` gives the edited element, and a section edited back to `before` leaves the patch).

* [ ] Edit, then Edit in place, on an element from a local source: the edit tab loads the source's own element, and Save writes to that source with no patch made.
* [ ] The "Experimental content editor" setting is gone, and the Edit button shows with it removed.
