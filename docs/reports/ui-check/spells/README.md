# Spellcasting UI check

Screenshots of the spellcasting overhaul (`docs/specs/spellcasting-spec.md`) in a real Obsidian 1.14.5 over CDP,
taken on 2026-12-01 against `vault/Rest Test` (Wizard 4 / Warlock 2 / Fighter 1), with the plugin loading the SRD
5.1 and 5.2 sources from the local source checkouts (`path` sources) so the new `spellcasting.swap` content was in.
A private `kwin_wayland --virtual` display; `~/.config/obsidian/obsidian.json` was compared afterwards.

| File | Shows |
| --- | --- |
| `01-picker-dark.png` | Add spells for the Wizard, docked in the side panel: the header (cantrips and book pips, room by spell level, Castable now and Extra spells), rows with the school icon, level glyph and leads, and the Learn/Learned toggle. |
| `02-builder-warlock-warning.png` | The builder's Spells section, Warlock card open: Darkness (level 2) carries "Level 2; Warlock 2 learns up to level 1" on its row. |
| `03-levels-learn-line.png` | The Levels tab: each card that brought spells says so ("Spells: learn 2") with Choose spells. |
| `04-narrow-picker.png` | The picker as a tall sheet in the narrow layout (420px). |
| `05-narrow-spells-tab.png` | The sheet's Spells tab, narrow: grouped by level, slots and the pact slot on the level headings, unprepared spells folded into "Not prepared". |
| `06-desktop-rest-banner.png` | The desktop Spells tab after a long rest: the Prepared count and the banner offering to prepare. |
| `07-desktop-prepare.png` | The prepare sheet in the side panel, from the banner. |
| `08-builder-light.png` | The builder's Spells section and picker in the light theme. |
| `09-prepare-light.png` | The prepare sheet in the light theme. |
