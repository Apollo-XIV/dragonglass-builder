# Spec: sources rework, phase 1 (engine, formats, content)

Destination: `docs/specs/sources-rework-spec.md` in `dragonglass-builder`.

This is phase 1 of two. Phase 1 changes how sources are found, configured, patched, and
described, from the file formats down to the content index, across three codebases. Phase 2
redesigns the sources manager and the content browser on top of it, and is **not** part of this
spec. The existing UI is adapted just enough to keep working and to exercise the new engine.
It is not redesigned or polished, and new UI should be the plainest thing that works, because
phase 2 throws it away.

It supersedes `docs/specs/source-subdirectory-spec.md` (mark that file as superseded, with a
link here, rather than deleting it).

There are no backwards-compatibility commitments: Alix is the only user and only test
characters exist. Old settings and old `sources.5e` files can be reset to defaults with a
notice, instead of migrated.

---

## How to run this

This spec is big. Work as an orchestrator: keep the main session for sequencing, integration,
and review, and **dispatch a subagent for each workstream** (and for sub-tasks inside the large
ones), giving each one only the sections of this spec it needs plus the pointers in
`CLAUDE.md`. This saves context and keeps each agent's attention on one thing.

You have permission to work in four repositories besides this one:

| Repo | Visibility | What changes |
| --- | --- | --- |
| `Apollo-XIV/dragonglass-builder` | public | Almost everything below |
| `Apollo-XIV/dragonglass-5etools-converter` | **private** | Part keys, manifest, sourcebook fields, shipped patches (§9) |
| `Apollo-XIV/dragonglass-source-5e-srd-5.1` | public | Regenerated output |
| `Apollo-XIV/dragonglass-source-5e-srd-5.2` | public | Regenerated output |
| `Apollo-XIV/dragonglass-source-5e-all` | **private, must stay private** | Regenerated output |

Work on a branch in every repo and open PRs. Don't push to `main` and don't publish release
tags. Alix merges and tags; pinning `DEFAULT_SOURCES` to the new tags is the last commit, after
the tags exist (§10).

Dependency order of the workstreams:

```
W1 schema & keys ──┬─────────────────────────────► W7 converter & output repos
                   │
W2 patch engine ───┼─► W4 index integration ─► W6 UI adaptation ─► W8 docs & review
                   │         ▲
W3 locations & ────┴─────────┘
   discovery ───────► W5 table profiles
```

W1, W2 and the pure half of W3 can run in parallel. Finish with a review agent that has *not*
seen the implementation work and checks the result against §11's acceptance criteria.

---

## 1. Concepts

- **Location**: where bytes come from. A GitHub repo (with a pin), a vault folder, a local
  path (desktop only), a URL to a single bundle file, or a zip file.
- **Source**: a folder inside a location that holds a manifest, `dragonglass.json`. A location
  can hold several. A source has an optional `content/` folder and optional shipped patches.
  A source with no content and only patches is a valid "patch pack".
- **Patch**: a `.5epatch` file of operations against entities, addressed by entity id. Patches
  either ship inside a source (listed in its manifest) or are **local** files in the vault.
- **Overlay**: the result of applying every enabled patch, in order, on top of the merged
  sources. The content index applies one overlay; nothing downstream knows that patches exist.
- **Sourcebook allow-list**: which sourcebooks and rulesets a vault or character permits.
- **Table profile**: a `.5etable` file bundling locations, source and patch toggles, and the
  allow-list, so a DM can send a whole configuration to players.

Evaluation order, for a given scope (vault, or a character):

1. Source content, in load order, with the existing first-wins shadowing by entity id.
2. Shipped patches of enabled sources: sources in load order, each source's patches in
   manifest order, only the enabled ones (§4.3).
3. Local patches, in the user's order.

Patches always come after all sources. A patch targets an **entity id**, never a source, so a
fix to `srd:class:paladin` applies whichever enabled source supplies that id.

---

## 2. Schema changes (W1)

### 2.1 Keys on id-less part arrays

Patches address array elements by a stable identifier. Arrays whose items already carry `id`
(`actions`, `effects`, `choices`, `resources`) keep using it. Two arrays get a new required
`key` field:

- `modifiers`, wherever it appears: on an element, inside `effects[]`, inside `levels.N`.
- `equipment` (starting-equipment entries).

Rules for `key`:

- **Derived from identity, never from content.** For a modifier it is `${target}.${op}`
  (e.g. `abilities.con.score.add`, `senses.darkvision.base`). Fixing a typo in a modifier's
  `value` or `text` must not change its key, or every patch against it would go stale. For
  equipment entries, derive it from the entry's identifying fields (the item id, or the
  alternative's label). Read `EquipmentEntry` in `src/core/types.ts` and pick the fields that
  name the entry rather than describe it, and document the rule in `docs/schema.md`.
- On a collision within one array, suffix in order of appearance: `.2`, `.3`.
- Unique within its array, non-empty, and with no `]` or whitespace (the path syntax uses
  brackets, §3.2).
- Put the derivation in one pure function in `src/core/` with a test-vector file. The
  converter must produce identical keys: import the function if the converter already
  depends on this package, otherwise copy it and have both repos test against the same
  vectors.

These stay id-less and are patched as one atomic field: `requires.all`,
`multiclassRequires.all`, `resources[].recharge`. Before closing W1, re-run the survey of
nested arrays across *all* content (the in-repo slices and the three output repos) and
classify any array this list misses.

The validator requires `key` on every modifier and equipment entry, with uniqueness. A
one-off script adds keys to the hand-written content in `content/core` and `content/srd`.

### 2.2 Sourcebook fields

`SourcebookElement` gains:

```ts
/** One line for someone who has never heard of the book. */
description?: string;
/** What sort of book it is. Setting and playtest books are flagged as "ask your DM". */
category?: "core" | "supplement" | "setting" | "adventure" | "playtest" | "homebrew";
```

Both are optional. Sourcebook metadata stays in content, as entities, not in the manifest: one
source can carry many books, and as entities they can be patched like anything else.

### 2.3 Reserved kind: `creature`

Add a `creature` kind definition to `content/core/content/kinds.json`, not browsable and with
no schema beyond `Element`. It only reserves the key, so no source can define a conflicting
kind before creatures are designed. No creature schema, content, or rendering in this phase.

---

## 3. Patch format and engine (W2)

All of this is pure TypeScript in `src/core/patch/`, with no Obsidian imports, fully unit
tested.

### 3.1 File format (`.5epatch`, JSON)

```json
{
  "format": "dragonglass-patch",
  "schemaVersion": 1,
  "name": "My fixes",
  "description": "Corrections to the SRD conversion.",
  "authors": [{ "name": "Alix", "github": "Apollo-XIV" }],
  "ops": [
    { "op": "set", "id": "srd:species:dwarf", "path": "modifiers[speed.walk.base].value",
      "value": 25, "base": "h:3f9a…", "origin": { "source": "github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd", "version": "v1.2.0" } },
    { "op": "include", "id": "srd:species:dwarf", "path": "tags", "values": ["stout"] },
    { "op": "put", "id": "homebrew:feat:sturdy", "value": { "...": "a whole element" } },
    { "op": "delete", "id": "srd:spell:wish" }
  ]
}
```

Operations:

| op | Target | Fields | Meaning |
| --- | --- | --- | --- |
| `put` | entity | `value`, optional `base` | Add an entity, or replace one wholesale. |
| `delete` | entity | optional `base` | Tombstone: the entity is gone from this scope. |
| `set` | field | `path`, `value`, `base` | Set a value. On a keyed-array element path, inserts if absent. |
| `unset` | field | `path`, `base` | Remove a field, or a keyed-array element. |
| `include` | set-like array | `path`, `values` | Add values not already present (appended). |
| `exclude` | set-like array | `path`, `values` | Remove values if present. |

Optional on every op: `by` (an author handle, overriding the file's `authors` for that op),
`note` (free text), `origin` (`{ source, version }`: which source key and pin or content hash
the op was written against). `origin` is never used when applying. It is for explaining
staleness and for routing a PR (phase 2). Tooling that writes ops fills it in.

`include`/`exclude` carry no `base`: they commute, so two patches that both add to `tags` never
conflict.

### 3.2 Paths

A path is a string of segments separated by `.`. A segment is either an object key, or
`name[k]`, which selects from the keyed array `name` the element whose `id` or `key` (per
§3.3) equals `k`. Inside brackets everything except `]` is literal, so keys and ids containing
`.` or `:` are fine: `effects[srd:dwarf:darkvision].modifiers[senses.darkvision.base].value`.
Object keys containing `.` or `[` are rejected by the validator (check that none exist in
current content).

### 3.3 Array modes

One table in `src/core/patch/array-modes.ts` declares, by field name and context, how each array
is treated:

- **keyed by `id`**: `actions`, `effects`, `choices`, `resources`
- **keyed by `key`**: `modifiers`, `equipment`
- **set-like** (unordered unique scalars): `tags`, `grants`, `aliases`, `from.tags`,
  `from.allTags`, `from.ids`, `weapon.properties`, and whatever else the W1 survey finds
- **atomic** (everything else, including unknown arrays): replaced whole by `set`

A path that indexes into an atomic array is an error.

### 3.4 Base hashes and staleness

`base` is a hash of the canonical JSON (sorted keys, no whitespace) of the value at the path
**as it stands immediately below this op**, i.e. after the sources and every earlier patch
layer. An absent value has a fixed sentinel hash. Use a short prefix of SHA-256 (it is a
change detector, not a security boundary). It must be synchronous or precomputed, because
applying runs inside the index build. If `crypto.subtle`'s async API makes that awkward, a
small synchronous hash is fine.

When an op is applied and the current value's hash differs from `base`, the op is **stale**.
**Stale ops are still applied and are flagged** in the report, so the user's last stated intent
holds until they review it. (See open question Q1.)

An op whose entity does not exist (a `set` on an id no enabled source supplies, or whose
keyed-array parent is missing) is an **orphan**. It is not applied, it is reported, and it is
kept, never deleted. It comes back to life if the entity returns.

### 3.5 Functions

```ts
parsePatch(text): { patch?: Patch; diagnostics }        // validates format and ops
applyPatches(base: EntityLookup, layers: PatchLayer[]): OverlayResult
diff(before: Element | undefined, after: Element | undefined, id): PatchOp[]
squash(base: EntityLookup, layers: PatchLayer[]): Patch // = diff(base, applyPatches(base, layers))
```

- `applyPatches` walks the layers in order and touches only the entities the ops name. It copies
  an entity on first touch, never mutating the base. It returns:
  - `entities: Map<id, Element | Deleted>`, the **materialised overlay**: the final state of
    every touched entity
  - `blame`: for each `(id, path)` touched, which layer and op set the final value, and which
    earlier ops it overrode
  - `report`: stale ops, orphan ops, per layer
- `diff` is structural and array-mode aware: leaf `set`/`unset`, keyed arrays matched by
  id/key, set-like arrays as `include`/`exclude`, atomic arrays as one `set`. Bases come from
  `before`. Law: `apply(before, diff(before, after)) == after`, tested property-style.
- `squash` folds several patches into one, with correct bases, against real base content. This
  is the consolidation tool for the content pipeline (folding LLM and human patches, or
  absorbing a contributed patch into a source's own), and for the eventual editor.

The overlay is deliberately materialised entities, not a composed patch. Composing patches
in the abstract gets base hashes wrong when a later op targets an ancestor of an earlier op's
path. The overlay is always built with the base content in hand, so it can simply be the
patched entities. `squash` covers the cases that need a patch as output.

### 3.6 Validation of patched entities

Every entity the overlay produces is run through `validateElement`. If it fails, the index uses
the unpatched entity for that id, and the diagnostics are attached to the ops that touched it.
A `put` value must be a valid element in its own right.

---

## 4. Locations, discovery, manifests (W3)

### 4.1 Manifest: `dragonglass.json` (replaces `source.json`)

```json
{
  "format": "dragonglass-source",
  "schemaVersion": 2,
  "id": "daves-table",
  "name": "Dave's Table Rules",
  "description": "House rules for the Thursday game.",
  "sourcebooks": ["daves"],
  "patches": [
    { "file": "patches/errata.5epatch", "name": "Errata", "locked": true },
    { "file": "patches/flanking.5epatch", "name": "Flanking", "description": "Advantage when flanking.", "default": false },
    { "file": "patches/rest-gritty.5epatch", "name": "Gritty rest", "group": "rest", "default": false },
    { "file": "patches/rest-epic.5epatch", "name": "Epic rest", "group": "rest", "default": false }
  ]
}
```

- `format` must be `dragonglass-source`. A `dragonglass.json` without it is reported and
  ignored, so discovery can't mistake someone else's file for a source.
- `content/` is optional.
- Patch entries: `file` (relative to the source root), `name`, optional `description`,
  `default` (enabled unless the user says otherwise; absent means `true`), `locked` (always on,
  can't be toggled; it ignores `default` and `group`), `group` (at most one enabled per group;
  enabling one disables the others; a group may have none enabled).
- Rename `source.json` → `dragonglass.json` everywhere: the loaders (`src/obsidian/sources.ts`,
  `src/node/load-source.ts`), `content-editor.ts` scaffolding, `scripts/bundle-content.mjs`, the
  in-repo `content/core` and `content/srd`, the converter, and the three output repos. No
  fallback to the old name.

### 4.2 Transports and discovery

Every location type implements one interface:

```ts
interface LocationReader {
  listTree(): Promise<string[]>;        // every file path, relative to the location root
  readFile(path: string): Promise<string>;
}
```

- **github**: the recursive tree `readGithub` already fetches. Discovery costs no extra requests.
- **vault / path**: a walk with a depth limit (6), skipping `.git`, `node_modules`, and dot-folders.
- **zip** (new): a zip file in the vault, or at a local path on desktop. Use a small pure-JS
  unzip library that works on mobile (e.g. `fflate`). It has no pin; its identity for caching is
  a content hash.
- **url**: unchanged: one bundle file is exactly one source, with no discovery.

Discovery is a pure function in `src/core/` over the path list:

- Every folder containing a `dragonglass.json` is a source root, and a root claims its subtree.
  A nested `dragonglass.json` inside another root is ignored with a warning.
- Zero roots: an error naming the location ("no Dragonglass sources found in me/repo@v1"), not an
  empty source.
- One root: added and enabled.
- Several: all are listed, and the user picks. (In phase 1 the adapted UI shows them as
  toggles, all off except when there is only one.)
- Sources are identified by **manifest `id`**, not folder. A folder move is invisible. The
  discovered folder is stored as a cache of where the source was found.

The `dir` field on `SourceRef`, its settings UI, `parseSourceInput`'s `tree/<ref>/<dir>`
handling, and `sourceRoot()` are removed. Discovery replaces them.

### 4.3 Settings and character data model

Replace `SourceRef[]` with locations and an ordered list of source entries:

```ts
interface LocationRef {
  type: "github" | "vault" | "path" | "url" | "zip";
  location: string;          // owner/repo, vault path, local path, URL
  pin?: string;              // github only; one pin for every source in the location
  auth?: SourceAuth;         // unchanged semantics; never exported (§6)
}

/** Stable across vaults: `${type}:${normalised location}#${manifest id}`. The pin is not part of it. */
type SourceKey = string;

interface SourceEntry {
  source: SourceKey;
  enabled: boolean;
  /** Shipped-patch toggles that differ from the manifest's defaults, by manifest `file`. */
  patches?: Record<string, boolean>;
  /** Set by discovery: where the manifest was found, the manifest's name, first seen version. */
  found?: { dir: string; name?: string; isNew?: boolean; missing?: boolean };
}

interface LocalPatchEntry { path: string; enabled: boolean }   // a vault path to a .5epatch

// Plugin settings
locations: LocationRef[];
sources: SourceEntry[];          // load order, same priority convention as today
localPatches: LocalPatchEntry[]; // apply order
sourcebookFilter: SourceFilter;  // §5
```

`SourcesFile` (`sources.5e`) is rewritten to the same pieces at character scope:

```ts
interface SourcesFile extends CharacterFile {
  kind: "sources";
  locations?: LocationRef[];           // locations this character adds
  sources?: SourceEntry[];             // sources this character adds, in priority order
  disabled?: SourceKey[];              // vault sources this character switches off
  patchToggles?: Record<string, boolean>; // overrides for vault patches; key = local path, or `${SourceKey}/${file}`
  localPatches?: LocalPatchEntry[];    // character-only local patches, applied after the vault's
  sourcebookFilter?: SourceFilter;     // if present, replaces the vault filter wholesale (§5)
}
```

Keep the existing priority convention (the index treats the first source as the winner) and
document it once, in the type.

Display name: everywhere a source is shown, use the manifest `name`. The `srd-2` style
de-duplicated ids disappear, because entries are keyed by `SourceKey` and two locations may
both offer a source with id `srd` (they shadow each other by entity id as today).

Defaults: `DEFAULT_SOURCES` becomes two locations (the two public SRD repos), each with its one
source enabled.

### 4.4 Local patch discovery

Register the `5epatch` and `5etable` extensions so the files show in the file explorer
(alongside `5e` and `5echar` in `main.ts`). Local patches can be anywhere in the vault: the
plugin lists every `.5epatch` it finds via the vault's file index. A file not yet in
`localPatches` is appended **disabled**, with a notice, so dropping someone's file into the vault
never silently changes characters. (See Q2.)

Opening a `.5epatch` or `.5etable` shows a minimal read-only summary view: name, authors, op
count, where it's applied, stale and orphan counts. That's plain text, no design. Phase 2
replaces it.

### 4.5 Updates, new, and missing sources

`source-updates.ts` moves from per-source pins to per-location pins. After any re-read of a
location (pin change, refresh):

- A source found for the first time in an existing location is added **disabled** and marked
  `isNew`.
- A previously found source that's gone is kept, marked `missing`, and loads as an error
  naming it. Characters using it show the existing missing-content handling.
- A manifest whose `patches` list changed keeps the user's toggles for files still present.
  New patch files take their manifest default.

### 4.6 Cache

`CacheEntry.key` becomes `${SourceKey}@${pin or content hash}`. Patch files are small and
read live (local) or as part of their source (shipped). The overlay cache is in §7.

---

## 5. Sourcebook allow-list

Reuse `SourceFilter` from `src/obsidian/ui/builder/source-filter.ts` (move the pure parts to
`src/core/` if needed). It already expresses `ruleset:2024` and `source:<sourcebook id>` with
include/exclude modes.

- The vault default lives in settings as `sourcebookFilter`.
- A character's `sourcebookFilter`, when present, **replaces** the vault's wholesale. It is
  simpler and more predictable than merging include/exclude modes. (See Q3.)
- **In the builder it is a wall.** Pickers don't offer options outside the allow-list.
  Options a character already has that fall outside it are not removed or invalidated: they
  stay, with a diagnostic, so tightening the filter never breaks a character.
- The existing content browser treats it as a default filter the user can lift (phase 2
  designs this properly. In phase 1, just seed the browser's filter from it).

---

## 6. Table profiles (W5): groundwork only, no UI

A `.5etable` file:

```json
{
  "format": "dragonglass-table",
  "schemaVersion": 1,
  "name": "Thursday Curse of Strahd",
  "description": "",
  "locations": [{ "type": "github", "location": "dave/table-rules", "pin": "v3" }],
  "sources": [{ "source": "github:dave/table-rules#daves-table", "enabled": true, "patches": { "patches/flanking.5epatch": true } }],
  "patches": [{ "embedded": { "format": "dragonglass-patch", "...": "a whole local patch" } }],
  "sourcebookFilter": { "source:phb": "include", "source:xge": "include", "ruleset:2014": "include" }
}
```

- `auth` is never written to a profile.
- Local patches travel embedded, so a DM's house-rules patch arrives with the profile.
  Applying one writes each embedded patch to the vault as a `.5epatch`.
- Two pure functions in `src/core/`, fully tested:
  - `buildProfile(scopeState, options) → TableProfile`
  - `planProfile(profile, scope: "vault" | "character", current) → ProfilePlan`: the locations
    to add, the files to write, and the settings or `SourcesFile` that would result. It's a plan,
    not an action, so phase 2's import UI can preview it before applying.
- A thin executor applies a plan. No command or UI to invoke it yet. Tests drive it.

---

## 7. Content index integration (W4)

In `ContentIndex.load`, after pass 1 (validation and first-wins shadowing), apply the overlay to
the accepted winners before building `byKind`, `byTag`, aliases and so on:

- Replaced entities substitute the winner, and their origin keeps the supplying source plus a
  `patched` flag.
- `put` of a new id adds it, with an origin naming the patch layer.
- `delete` removes the id.
- Kind definitions can be patched like anything else, so apply the overlay before the alias and
  declared-kind maps are built.

**Overlay cache:** memoised by a key derived from the ordered `(SourceKey, pin or content hash)`
of the enabled sources plus the ordered `(patch identity, content hash, enabled)` of the
enabled patch layers. A per-character source or patch configuration is just a different key.
The resolver never applies patches per resolve. Measure the overlay build on `5e-all` with a
few hundred ops on desktop and on a phone-class CPU throttle, and report the numbers in the PR.
Persist the overlay to disk only if the measurement says it's needed.

### 7.1 The query layer (the seam for phase 2)

Phase 2 builds its UI against this interface and nothing below it. In phase 1, the adapted
sources UI and the existing content browser are rewired onto it, rather than reading settings
or index internals directly. Put it in `src/core/content/catalog.ts` (pure, testable), with a
thin Obsidian adapter.

```ts
interface Catalog {
  // configuration and state
  locations(scope): LocationView[];      // type, display name, pin, update available, errors
  sources(scope): SourceView[];          // key, manifest name, enabled, isNew, missing, ruleset badge
                                          // (derived from its sourcebooks), sourcebooks, error, shadow counts
  patches(scope): PatchView[];           // local + shipped; name, authors, enabled, locked, group,
                                          // stale count, orphan count, origin source (for shipped)
  filter(scope): SourceFilter;           // effective allow-list and where it came from (vault/character)

  // content
  entity(id, scope): EntityView;         // patched element, unpatched winner, suppliers (all source keys
                                          // that define the id, winner first), patched paths
  blame(id, path?, scope): BlameEntry[]; // who set what, stale flags, overridden ops
  sourcebook(id): SourcebookView;        // name, abbreviation, category, ruleset, description, licence
  query(q: { kind?, text?, filter?, limit?, cursor? }, scope): Page<EntitySummary>;
}
```

`query` returns summaries and pages. It is the seam that lets loading go lazy per kind later
(creatures will make the content set an order of magnitude larger). Don't make it lazy now,
but nothing above it may iterate the whole index directly.

---

## 8. UI adaptation (W6): functional, deliberately plain

Only what is needed to use and test the engine. No new design work. Phase 2 replaces all of it.

- **Settings, sources:** a list of locations. Under each, its discovered sources with enable
  toggles, in load order (keep the existing reorder mechanism). Under each source, its shipped
  patches as checkboxes, radio buttons for a group, and locked shown as always on. "Add
  location" takes a GitHub URL, vault folder, local path, zip file or URL, then runs discovery.
  Remove the "Folder in the repository" field.
- **Settings, local patches:** the list of `.5epatch` files with enable toggles, order, and
  stale/orphan counts. No editing.
- **Settings, allow-list:** the existing ruleset/sourcebook filter control, bound to
  `sourcebookFilter`.
- **Builder sources section** (`sections/sources.tsx`): the same pieces at character scope
  (add locations, disable vault sources, patch toggles, character-only local patches, filter
  override).
- **Content browser:** rewired onto `Catalog.query`/`entity`. Show the manifest name instead
  of the id, and a plain "patched" marker on patched entities. Nothing else changes.
- **Diagnostics:** stale and orphan ops, new and missing sources, and allow-list violations on
  existing characters all surface through the existing diagnostics path.

---

## 9. Converter and output repos (W7)

In `dragonglass-5etools-converter`:

- Emit `key` on every modifier and equipment entry, using the shared derivation (§2.1),
  deterministically, so reruns produce identical keys.
- Emit `dragonglass.json` (§4.1) instead of `source.json`.
- Emit `category` on sourcebooks. 5etools' `books.json` has a `group` field and adventures
  come from `adventures.json`. Map `core`→`core`, `supplement`/`supplement-alt`→`supplement`,
  `setting`→`setting`, `prerelease`→`playtest`, `homebrew`→`homebrew`, adventures→`adventure`,
  anything else→absent. Verify those values against the actual data before relying on them.
  SRD sourcebooks are `core`. `description` is not in 5etools data: leave it absent (it will
  be added later as human-written patches).
- **Shipped patches survive regeneration.** An output repo's `patches/` folder is
  hand-maintained. The converter never writes into it or deletes it. It carries the existing
  manifest `patches` list over into the regenerated manifest, adding entries for new files in
  `patches/` (default on) and dropping entries whose file is gone.
- After writing output, run the builder's validator with patches (below), and fail loudly on
  orphans. Report stale ops, because they're expected after an upstream change and are for a
  human to review.

In `dragonglass-builder`, the `validate` CLI gains patch awareness: it loads the source's
shipped patches, applies them, validates the patched entities, and reports stale and orphan
ops. A `--patch <file>` flag validates a local patch against a source.

Regenerate all three output repos on branches with the new converter, and confirm
`npm run validate -- <repo> --strict` passes on each. `5e-all` stays private.

---

## 10. Release order

1. Builder, converter, and output-repo PRs reviewed and merged by Alix.
2. Alix tags new releases of the output repos.
3. Final builder commit: `DEFAULT_SOURCES` pins move to the new tags. Old settings reset to
   defaults on first load, with a notice.

---

## 11. Acceptance criteria

- `npm test`, `npm run typecheck`, `npm run build` pass. `validate --strict` passes on
  `content/core`, `content/srd` and all three output repos.
- Every modifier and equipment entry in all content has a unique, identity-derived `key`. A
  test proves that editing a modifier's `value` or `text` doesn't change its key.
- Patch engine tests cover: every op type; keyed, set-like and atomic arrays; stale detection
  (and that stale ops still apply); orphans (kept, not applied, revive when the entity returns);
  `put` over an existing id; `delete` then `put`; the `diff` round-trip law; `squash`
  equivalence (`apply(base, squash(base, L)) == applyPatches(base, L)`); failed validation
  falling back to the unpatched entity.
- Overlap scenario: a patch on `srd:class:paladin` applies whether the id is supplied by the
  public SRD 5.1 source, the `srd` source in 5e-all, or both in either order. When the two
  suppliers differ on the patched field, the op reports stale.
- Discovery tests over fake trees: zero, one, many sources; nested manifests ignored; a
  `dragonglass.json` without `format` ignored; a source moved to another folder keeps its
  identity; new and missing sources after a re-read.
- Adding `Apollo-XIV/dragonglass-source-5e-all` by repo URL alone discovers its sources and
  offers them as toggles. No folder is typed anywhere.
- Shipped patch toggles honour `default`, `locked` and `group`. A per-character override of a
  toggle works.
- A local `.5epatch` dropped into the vault appears disabled. Enabling it changes the resolved
  content for the vault and for characters that don't override it.
- The allow-list hides out-of-list options in builder pickers, and doesn't break a character
  that already has one.
- Table profile: `planProfile(buildProfile(x))` reproduces `x`'s configuration (minus auth),
  including embedded local patches.
- The overlay is computed once per configuration (a test with a counting spy), and the build
  numbers from §7 are in the PR.
- Every source shows its manifest name. Nothing displays `srd-2`.

---

## 12. Docs (W8)

- `docs/schema.md`: `key` on modifiers and equipment and its derivation; the sourcebook
  `description` and `category` fields; the reserved `creature` kind.
- New `docs/patches.md`: the patch format, paths, array modes, base hashes, staleness, orphans,
  evaluation order, `squash`. Written for content authors, since the pipeline and other people
  will write patches.
- `docs/conversion-guide.md`: `dragonglass.json`, several sources per repo (discovery, no `dir`),
  shipped patches and the `patches/` folder convention.
- `docs/development.md`: validating with patches.
- Mark `docs/specs/source-subdirectory-spec.md` superseded.

---

## Not in this phase

Any patch or entity editing UI (it will not be a JSON editor); the redesigned sources manager
and content browser; mobile layouts for either; the sourcebook info card; "insert into note";
sending a patch as a PR; import/export UI for table profiles; creature schema and content;
lazy loading; field filters in choice `from` (Wild Shape). Phase 2's brief covers the UI items.

## Open questions

Alix hasn't explicitly confirmed these. Build the stated default unless told otherwise, and
keep each easy to change (a single branch point, not threaded through the code):

- **Q1:** Stale ops are applied and flagged (default), rather than skipped until reviewed.
- **Q2:** Local patches are found anywhere in the vault and start disabled (default), rather
  than living in one configured folder.
- **Q3:** A character's allow-list replaces the vault's wholesale (default), rather than merging
  per entry.
