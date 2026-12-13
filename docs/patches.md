# Patches

A **patch** is a `.5epatch` file of small, targeted changes to content: "the dwarf's speed is 25",
"Wish is gone at this table", "add this homebrew feat". It names the entities it changes by id and
never by source, so a fix to `srd:class:paladin` applies to whichever enabled source supplies that
id.

This document is for people and tools that write patches: the conversion pipeline, a DM with house
rules, someone fixing a mistake in a published source. `docs/schema.md` defines the content a patch
changes; this defines the patch. The code is `src/core/patch/`, and where this document and the
code disagree, the code is right and this is a bug.

## When to use one

Use a patch when the content belongs to someone else, or is regenerated, and your change has to
survive that. A converter's output repo is rewritten on every run, so a hand fix written into its
`content/` is lost on the next run; the same fix as a shipped patch (below) is kept and re-applied,
and if the upstream text it was written against changes, it is flagged for review rather than
silently lost or silently wrong.

Don't use one for content you own outright. If you write the source, edit the source.

## The file

```json
{
  "format": "dragonglass-patch",
  "schemaVersion": 1,
  "name": "Thursday house rules",
  "description": "Stout dwarves, no Wish, and Dave's feat.",
  "authors": [{ "name": "Dave", "github": "dave" }],
  "ops": [
    { "op": "set", "id": "srd:species:dwarf", "path": "modifiers[speed.walk.base].value",
      "value": 30, "base": "h:5b0e1f9c2a7d",
      "note": "We play dwarves at 30 ft.",
      "origin": { "source": "github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd", "version": "0.4.0" } },
    { "op": "include", "id": "srd:species:dwarf", "path": "tags", "values": ["stout"] },
    { "op": "unset", "id": "srd:class:paladin", "path": "effects[srd:paladin:aura].modifiers[saves.all.add]",
      "base": "h:91c3d07e4f20" },
    { "op": "delete", "id": "srd:spell:wish", "base": "h:0a6f3b81d2c4" },
    { "op": "put", "id": "homebrew:feat:sturdy", "base": "h:absent",
      "value": { "id": "homebrew:feat:sturdy", "kind": "feat", "name": "Sturdy", "source": "homebrew",
                 "text": "Your hit point maximum increases by your level.",
                 "modifiers": [{ "key": "hp.max.add", "target": "hp.max", "op": "add", "value": "@level" }] } }
  ]
}
```

(The `base` hashes here are illustrative; see **Base hashes and staleness** for what they are.)

| Field | Required | Meaning |
| --- | --- | --- |
| `format` | Yes | Always `dragonglass-patch`. Anything else is not read as a patch. |
| `schemaVersion` | Yes | `1`. A newer version than the plugin knows is refused, not guessed at. |
| `name` | No | Shown wherever the patch is listed, and in every finding about its ops. |
| `description` | No | One line on what it is for. |
| `authors` | No | `[{ name, github? }]`. |
| `ops` | Yes | The changes, applied in order. |

A file-level problem (not JSON, wrong `format`, an unknown `schemaVersion`, `ops` not a list) means
there is no patch at all. A broken op does not: it is reported and skipped, and the rest apply.
Ops are named by their index in `ops` in every finding (`op 3`), so a broken op keeps its place.

## Ops

| op | Targets | Fields | What it does |
| --- | --- | --- | --- |
| `put` | an entity | `value`, `base`? | Adds an entity, or replaces one wholesale. `value` is a whole element and its `id` must equal the op's. |
| `delete` | an entity | `base`? | Removes the entity from this scope, as if no source supplied it. |
| `set` | a field | `path`, `value`, `base`? | Sets the value at `path`, making any missing plain objects on the way. On a keyed-array element (`modifiers[x]`) it replaces that element, or appends it if absent. |
| `unset` | a field | `path`, `base`? | Removes the field, or the keyed-array element. Nothing there is not an error. |
| `include` | a set-like array | `path`, `values` | Appends each value not already present, making the array if it is missing. |
| `exclude` | a set-like array | `path`, `values` | Removes each value that is present. |

Every op has `id`, the entity it targets. Any op may also carry:

- `by`: an author handle, for this op in place of the file's `authors`.
- `note`: free text, for whoever reads the patch next.
- `origin`: `{ source, version }`, the source key and pin (or content hash) the op was written
  against. It is **never read when applying**. It is there to explain a stale op ("written against
  SRD 5.1 at 0.4.0") and, later, to route a fix back to its source. Tools that write ops fill it in.

`include` and `exclude` carry no `base`, and one is refused if it does: they commute, so two patches
that both add to `tags` never conflict. `set` and `unset` without a `base` work, but the parser
warns, because without one the op can never be reported stale.

`set` on a keyed element sets its `id` or `key` from the path, so the value may leave it out; if the
value names one that differs from the path, the op is refused. A path can never set the entity's own
`id`, which would make it a different entity: use `delete` and `put`.

## Paths

A path is segments separated by `.`. A segment is either an object key, or `name[k]`, which selects
from the keyed array `name` the element whose `id` or `key` (see **Array modes**) is `k`:

```
name
modifiers[speed.walk.base].value
effects[srd:dwarf:darkvision].modifiers[senses.darkvision.base].value
levels.3.choices[srd:paladin:fighting-style].count
actions[rage].cost
```

- **Inside brackets everything except `]` is literal**, so ids and keys containing `.` or `:` need
  no escaping. That is why a part key may not contain `]` (`docs/schema.md`, **Part keys**).
- `levels` is an ordinary object, so a level is a plain segment: `levels.3`.
- **Brackets only select from a keyed array.** Indexing a set-like or atomic array (`tags[0]`,
  `requires.all[1]`) is an error: set the whole array, or use `include`/`exclude`.
- **Some objects are leaves**: a path may end at them but never go inside. Today that is an action's
  `cost` (any `…cost`), whose keys are pool keys like `slots.1` that a path can't name. Set a cost
  whole. No other object key in content may contain `.` or `[`; the validator rejects one.
- A path through a missing plain object is fine (`set` makes it, `unset` has nothing to do). A path
  through a missing **keyed element** is an orphan (below), because an op can't say what the rest of
  that element would be.

## Array modes

Every array in an element is patched one of four ways, declared in one table,
`ARRAY_MODES` in `src/core/patch/array-modes.ts`. A field is matched by the chain of field names
down to it with brackets dropped (`choices[x].from.tags` is `choices.from.tags`), after a leading
`levels.<n>` is stripped, since a level entry carries the same parts as the element. `**.` matches
any prefix. The first match wins, and an array that matches nothing is atomic.

| Mode | Fields | Patched by |
| --- | --- | --- |
| Keyed by `id` | `actions`, `effects`, `choices`, `resources` | `set`/`unset` on `name[id]` and below |
| Keyed by `key` | `modifiers`, `effects.modifiers`, `equipment` | `set`/`unset` on `name[key]` and below |
| Set-like | `tags`, `grants`, `aliases`, `primaryAbility`, `weapon.properties`, `**.from.tags`, `**.from.allTags`, `**.from.ids`, `**.from.kind` | `include`/`exclude`, or `set` whole |
| Atomic | everything else, including `requires.all`/`.any`, `multiclassRequires.all`/`.any`, `resources.recharge`, `innateSpells`, `spellListAdditions`, `contents`, `spellcasting.extra`, `**.from.anyOf`, class `tables`, a modifier's `value`, any `x-` field and any array the table doesn't know | `set` whole |

**Keyed arrays** are patched element by element, so two patches changing different modifiers of the
same species never touch each other. An element inserted by `set` goes at the end; an element
replaced keeps its place.

**Set-like arrays** are unordered collections of unique members. A member's identity is its id: a
string is its own, and an object with a string `id` is that `id`. So in `grants`, which mixes bare
ids with `{ id, mode }` objects, `exclude: ["srd:spell:light"]` removes
`{ "id": "srd:spell:light", "mode": "learned" }` too, and `include` won't add a second grant of
something already granted. Any other member is identified by its canonical JSON. `include` appends
in the order given and keeps what was there in place. To change a member in place (a grant's
`mode`), `set` the whole array.

**Atomic arrays** have nothing stable to key a member by: prerequisites, recharge rules, positional
level tables. They are replaced whole.

`docs/reports/patch-array-survey.md` is the survey of every array in the content that this table was
built from.

## Base hashes and staleness

`base` says what an op was written against: a hash of the value at its target **as it stands
immediately below the op**, which is after the sources and every earlier op, in this patch and in
every patch applied before it. For `put` and `delete` the target is the whole entity; for the others
it is the value at `path` (for a keyed-element path, the element).

- The value is written as **canonical JSON**: object keys sorted, no whitespace, `undefined`
  properties dropped, as `JSON.stringify` would. Two values that are equal as data hash the same
  whatever their key order.
- The hash is `h:` and the first **12 hex digits of SHA-256** of that text's UTF-8 bytes:
  `h:3f9a1c0b2d4e`. It is a change detector, not a security boundary.
- An **absent value** (a field that isn't there, an entity no source supplies) hashes to the fixed
  sentinel **`h:absent`**. A `put` that adds a new entity carries `"base": "h:absent"`, and goes
  stale if a source later starts supplying that id.

`hashValue` in `src/core/patch/hash.ts` computes it. Don't work a base out by hand: write the ops
with `diff` or `squash` (below), which fill in every base from the content in hand, or write them
without one and [stamp](#stamping) the file.

When an op is applied and the hash of what is actually below it differs from its `base`, the op is
**stale**: the content changed under it since it was written, an upstream fix, a new version, or
another patch earlier in the order. **A stale op is still applied, and flagged**, so your last
stated intent holds until someone reviews it. Whether stale ops apply is one switch,
`APPLY_STALE_OPS` in `src/core/patch/apply.ts`; set to `false`, a stale op would be skipped until
reviewed, and nothing else would change.

Because `base` is taken *below the op*, two suppliers can make the same op stale or not: a patch on
`srd:class:paladin` written against the SRD 5.1 source is stale when the id comes from another
source whose paladin differs at that path, and applies regardless.

## Orphans

An op whose entity isn't there (a `set`, `unset`, `include`, `exclude` or `delete` on an id no
enabled source supplies, or one a `delete` earlier in the order removed), or whose path runs through
a keyed element that isn't there, is an **orphan**. It is not applied, it is reported, and it is
**kept**: nothing ever deletes an op from a patch file. If the entity comes back (another source is
enabled, a pin changes) the op applies again. `put` is never an orphan.

An op that can't apply for a structural reason (a path through something that isn't an object, an
`include` on a field that isn't an array, a malformed op) is **invalid**, reported as an error, and
skipped.

## Evaluation order

For a given scope (the vault, or one character):

1. **Source content**, in load order, the first source to supply an id winning (`docs/schema.md`;
   the order is the settings' or the character's, first wins).
2. **Shipped patches of enabled sources**: sources in that same load order, each source's enabled
   patches in the order its manifest lists them.
3. **Local patches**, in the user's order: the vault's, then the character's own, unless the
   character has an order of its own (`localPatchOrder`, below).

Patches always come after all sources, and within the patches a later one lands on top of an earlier
one. Note what step 2 means for two sources that both ship a patch to the same field: the
higher-priority source's patch applies first and the lower-priority source's lands on top of it.

Applying copies an entity the first time an op touches it, so the sources' content is never changed,
and only the entities the ops name are looked at. The result is the **overlay**: the final state of
every entity a patch changed. The content index lays it over the sources once per configuration,
before anything is indexed, and nothing downstream (the resolver, the builder, the sheet) knows
patches exist. A patched entity keeps its supplying source and is marked patched; an entity only a
patch supplies is attributed to that patch.

## Shipped patches

A source can carry patches of its own, listed in its manifest, `dragonglass.json`:

```json
{
  "format": "dragonglass-source",
  "schemaVersion": 2,
  "id": "daves-table",
  "name": "Dave's Table Rules",
  "sourcebooks": ["daves"],
  "patches": [
    { "file": "patches/errata.5epatch", "name": "Errata", "locked": true },
    { "file": "patches/flanking.5epatch", "name": "Flanking", "description": "Advantage when flanking.", "default": false },
    { "file": "patches/rest-gritty.5epatch", "name": "Gritty rest", "group": "rest", "default": false },
    { "file": "patches/rest-epic.5epatch", "name": "Epic rest", "group": "rest", "default": false }
  ]
}
```

| Field | Meaning |
| --- | --- |
| `file` | Relative to the source's folder, `/`-separated. A path that leaves the source (absolute, or with `..`) is skipped with a warning. Listed twice, the first is kept. |
| `name` | Shown in the toggle list. Absent, the file name is used, with a warning. |
| `description` | Optional. |
| `default` | Whether it is on until the user says otherwise. Absent means `true`. |
| `locked` | Always on, and can't be toggled. It ignores `default` and `group`. Use it for errata a source can't be read correctly without. |
| `group` | At most one patch of a group is on; turning one on turns the others off. A group may have none on. Two members on by default is a warning, and only the first starts on. |

A source with no `content/`, only patches, is valid: a **patch pack**. A manifest listing a file the
source doesn't contain is an error for that patch; a `.5epatch` in the source that the manifest
doesn't list is ignored.

Converted sources keep their patches in a `patches/` folder that is maintained by hand and never
written by the converter (`docs/conversion-guide.md`, **Source layout**).

## Local patches

A local patch is a `.5epatch` file anywhere in the vault. The plugin lists every one its file index
knows, and **a file it has not seen before is added switched off**, with a notice, so dropping
someone's file into the vault never silently changes a character. A file that disappears keeps its
entry, toggle and place (Sync can deliver settings before files); an enabled one that is missing is
reported. Moving or renaming a file in Obsidian carries its toggle with it. Where local patches are
found and how they start is one policy, `LOCAL_PATCH_POLICY` in `src/core/sources/local-patches.ts`.
A `.5epatch` inside a vault folder source's own folder is that source's shipped patch, not a local
one, so it is never listed (and an entry for one is dropped).

A local patch is either editable or **read-only**. One that arrived from elsewhere — found in the
vault, or written by a table profile import — starts read-only (`readOnly: true` on its entry); one
made here starts editable, and the person can switch either way.

The content manager's Patches screen makes a new empty patch, or imports one, into
`Dragonglass/Patches/` (`PATCH_FOLDER` in `src/obsidian/patch-files.ts`), on top of the list (applied
last) and switched on. At most one editable local patch is the vault's **default for new edits**,
`defaultPatch` in the plugin settings (by vault path, never in the patch file): the editor saves
edits to read-only content there. Making that patch read-only, or deleting it, clears the default. A shipped patch is as editable as
its source: a vault folder or a local path can be written to, a GitHub repo, URL or zip cannot.

Opening a `.5epatch` shows a plain read-only summary: its name, authors, op count, where it is
applied, and its stale and orphan counts.

## Per-character toggles

A character's `sources.5e` can change all of this for that character alone, over the vault's
settings:

- `disabled`: vault sources switched off.
- `sources`: sources added, ahead of the vault's, with their own shipped-patch toggles.
- `patchToggles`: overrides for the vault's patches, keyed by a local patch's vault path, or by
  `<source key>/<file>` for a shipped one (`github:apollo-xiv/dragonglass-source-5e-srd-5.1#srd/patches/errata.5epatch`).
  The character's toggle wins over the vault's, which wins over the manifest's `default`; `locked`
  and `group` hold at every layer.
- `localPatches`: patches for this character only, applied after the vault's.
- `localPatchOrder`: the character's own apply order for local patches, the vault's and its own, by
  vault path. The paths it names apply in its order, first; a path it doesn't name (a patch made
  after the order was set) applies after them, so a new patch lands on top here too.

A different configuration is a different overlay, built once and shared by every character with the
same one.

## Validation of patched entities

Every entity the overlay produces is validated like any other element (`validateElement`). Only
**new** errors count: an error the unpatched entity already had is not the patch's fault.

- If a patched entity fails, the scope **keeps the unpatched entity** for that id, and the errors are
  reported against every op that touched it. The entity is judged as a whole, so one bad op drops
  every patch's changes to that entity, not just its own. An entity only a `put` supplied has
  nothing to fall back to, and is absent.
- A `put` value must be a valid element on its own. One that isn't is not applied, and is reported
  as invalid.

## `diff` and `squash`

Two functions in `src/core/patch/` produce patches instead of consuming them.

**`diff(before, after, id)`** returns the ops that turn one version of an entity into another, with
every `base` taken from `before`. It writes as little as it can: leaf `set`/`unset`, keyed arrays
element by element, set-like arrays as `include`/`exclude`, atomic arrays as one `set`. Where the
small form can't reproduce `after` exactly (a keyed array reordered, a set-like array whose order
isn't "kept, then added", a member whose `mode` changed) it sets the enclosing value whole. Applying
`diff(before, after)` to `before` always gives `after`; that law is tested property-style. Editing an
entity in a tool and saving the diff is how a patch should be written.

**`squash(base, layers)`** folds several patches into one: it applies them all to the real content
and diffs every touched entity against the content. Its bases are the content's, which is why it
needs the content in hand. (Composing ops in the abstract gets a base wrong as soon as a later op
targets an ancestor of an earlier op's path.) Applying the squashed patch gives the same result as
applying the layers. It is the consolidation tool for the content pipeline: folding an LLM's patch
and a human's corrections to it into one, or absorbing a contributed patch into a source's own.

Squashing never loses an op that is waiting. After the squashed ops it carries through, unchanged
and in layer order (then op order):

- every **orphan**, since orphans are kept, never deleted, and come back to life when their entity
  does. One edge: an orphan whose entity (or keyed element) a *later* layer of the same squash
  supplies would apply from the squashed patch, where in the stack it stayed an orphan. Squash
  keeps it anyway; losing it would be worse.
- every op that touched an entity whose patched form **failed validation**. That entity was left as
  the content had it, so there is no diff to write, but the ops are someone's intent: carried as they
  were, they fail the same way and are reported the same way.

A malformed op, or a `put` whose value isn't valid on its own, never applied and can't, so it is
left out.

## Checking a patch

The validation CLI applies patches and reports on them (`docs/development.md`):

```sh
npm run validate -- ../dragonglass-source-5e-srd-5.1 --strict              # a source and its shipped patches
npm run validate -- ../dragonglass-source-5e-srd-5.1 --patch my-fixes.5epatch   # a local patch over it
```

Every source found in the directory is loaded and its shipped patches applied with their manifest
defaults; each patch that is off by default is then also checked, switched on over the defaults (a
`note` line says so). `--patch` lays a local patch over all of that, last; repeat it for several, in
order. When the directory holds several sources, each is also checked alone with its own shipped
patches, but a `--patch` is only laid over all of them together, since it was written against the
whole location. Patched entities go through every check unpatched ones do. A malformed op is
reported once, as the op of its layer.

Each finding is one line, `<severity>  [<code>] <where>: <message>`, where `<where>` for an op is the
layer and op index, the entity, and the path:

```
warn   [stale-op] local:my-fixes.5epatch op 0 · srd:species:dwarf · modifiers[speed.walk.base].value: My fixes op 0 (set srd:species:dwarf modifiers[speed.walk.base].value): what this op was written against has changed; applied anyway
warn   [orphan-op] local:my-fixes.5epatch op 2 · srd:species:elf · name: My fixes op 2 (set srd:species:elf name): no enabled source supplies "srd:species:elf"; kept, not applied
error  [invalid-patch] local:my-fixes.5epatch op 3 · srd:species:dwarf · tags[x]: My fixes op 3 (set srd:species:dwarf tags[x]): "tags" is a set-like array and can't be indexed; set it whole or use include/exclude
```

A shipped patch's layer is `<source key>/<file>`; a local one's is `local:<path>`.

| Code | Severity | Means |
| --- | --- | --- |
| `stale-op` | warning | Applied, but what it was written against has changed. Review it, then rewrite its `base` (or the op). |
| `orphan-op` | warning; **error under `--strict`** for an op in a source's own shipped patch | Its entity or keyed element isn't there. Kept, not applied. A source ought to ship patches that apply to it. |
| `invalid-patch` | error (a missing `base` is a warning) | The file or op is malformed, an op can't apply structurally, or a patched entity failed validation and the unpatched one is used. A malformed op is reported once, as the op of its layer (`op 3`). |

`--strict` fails on any warning, so a stale op fails a strict run too. `--json` prints the same
findings as data, with the patch layers applied and the patches checked switched on.

## Stamping

An op written without a `base` (by hand, or by an LLM, which can't compute a SHA-256) is never
reported stale, so an upstream change under it goes unnoticed. **Stamping** gives it the base it
would be compared against:

```sh
npm run validate -- ../dragonglass-source-5e-srd-5.1 --stamp my-fixes.5epatch   # a local patch
npm run validate -- ../dragonglass-source-5e-srd-5.1 --stamp                     # the source's shipped patches
```

Each op's base is taken exactly as applying compares it: below the op, after the sources, the patches
before this one, and the ops before it in the file. For a local patch that is every source with its
default shipped patches and any `--patch` named before it; for a shipped patch, the defaults, or the
defaults with it switched on when it is off by default. `--stamp <file>` is a `--patch` too, so
validation then runs as usual over the stamped file.

- **Only an op with no `base` is stamped**, and only one that takes a base (`include` and `exclude`
  never do). The base goes after the op's `path`, or its `id` when it has none, spaced like that
  member; the rest of the file is left as written. A file that can't be edited in place is
  re-serialised, and the count line says so.
- **An op that has a base is never touched**, stale or not. A stale one is listed (`keep`): re-basing
  it is a person's review, not a tool's.
- **An orphaned or invalid op isn't stamped** (`skip`): there is nothing below it to hash.

Stamping twice changes nothing. A stamped op then reports `stale-op` once the field under it changes.
The 5etools converter stamps an output repository's shipped patches each time it regenerates one.

```
stamp  local:my-fixes.5epatch op 0 · srd:species:dwarf · speed: h:5b0e1f9c2a7d
keep   local:my-fixes.5epatch op 1 · srd:spell:wish: has a base, written against h:0a6f3b81d2c4, now h:91c3d07e4f20; left for review
skip   local:my-fixes.5epatch op 2 · srd:species:elf: orphaned, not stamped: no enabled source supplies "srd:species:elf"
stamped my-fixes.5epatch: 1 stamped · 0 already based · 1 stale, kept · 1 orphaned · 0 invalid
```

## Table profiles

A `.5etable` file bundles a whole sources configuration, so a DM can send one table's setup to
players: its locations (never with `auth`), its sources with their shipped-patch toggles, its local
patches **embedded** whole, and its sourcebook allow-list.

```json
{
  "format": "dragonglass-table",
  "schemaVersion": 1,
  "name": "Thursday Curse of Strahd",
  "locations": [{ "type": "github", "location": "dave/table-rules", "pin": "v3" }],
  "sources": [{ "source": "github:dave/table-rules#daves-table", "enabled": true,
                "patches": { "patches/flanking.5epatch": true } }],
  "patches": [{ "embedded": { "format": "dragonglass-patch", "schemaVersion": 1, "ops": [] },
                "file": "house-rules" }],
  "sourcebookFilter": { "source:phb": "include", "ruleset:2014": "include" }
}
```

A patch entry may carry `enabled: false` (it imports switched off) and `file`, the name it had,
used to name it on import. The engine is `src/core/profile/`, pure and tested; there is no command
or UI for it yet.

- `buildProfile(state, { name, embed? })` makes a profile from the vault's settings or a character's
  layer over them, flattened so the receiver gets the table whatever their own vault holds. By
  default only enabled local patches travel.
- `planProfile(profile, "vault" | "character", current)` says what importing it would do, without
  doing it: locations to add or re-pin, patch files to write (under `Table profiles/<name>/`, reusing
  an identical file already in the vault), and the settings or `sources.5e` that would result.
  Imported patches are switched **on**: importing a profile is saying yes to its house rules.
- `applyProfilePlan(plan, io)` carries a plan out: the patch files first, then the settings.
