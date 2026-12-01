import { describe, expect, it } from "vitest";
import type { SpellsFile } from "../src/core/types";
import type { CharacterStore } from "../src/obsidian/character-store";
import { removeSpell, setPrepared } from "../src/obsidian/ui/spell-rows";

/** Just enough of a store: the spells file, and the write the helpers make. */
function fakeStore(spells: SpellsFile["spells"]): { store: CharacterStore; file: () => SpellsFile["spells"] } {
  const data: { spells?: SpellsFile } = { spells: { kind: "spells", schemaVersion: 1, spells } };
  const store = { data, update: (_kind: string, file: SpellsFile) => (data.spells = file) } as unknown as CharacterStore;
  return { store, file: () => data.spells!.spells };
}

const wizard = { class: "srd:class:wizard", type: "spellbook" };
const cleric = { class: "srd:class:cleric", type: "prepared" };

describe("preparing", () => {
  it("marks a book spell prepared and unmarks it, leaving it in the book", () => {
    const { store, file } = fakeStore([{ id: "web", class: wizard.class }]);
    setPrepared(store, "web", wizard, true, true);
    expect(file()).toEqual([{ id: "web", class: wizard.class, prepared: true }]);
    setPrepared(store, "web", wizard, true, false);
    expect(file()).toEqual([{ id: "web", class: wizard.class }]);
  });

  it("adds a spell from a whole-list caster's list, and removes it again unprepared", () => {
    const { store, file } = fakeStore([]);
    setPrepared(store, "bless", cleric, true, true);
    expect(file()).toEqual([{ id: "bless", class: cleric.class, prepared: true }]);
    setPrepared(store, "bless", cleric, true, false);
    expect(file()).toEqual([]);
  });

  it("keeps an extra spell's entry when it is unprepared", () => {
    const { store, file } = fakeStore([{ id: "bless", class: cleric.class, prepared: true, extra: true }]);
    setPrepared(store, "bless", cleric, true, false);
    expect(file()).toEqual([{ id: "bless", class: cleric.class, extra: true }]);
  });

  it("touches only the named class's entry", () => {
    const { store, file } = fakeStore([
      { id: "shield", class: wizard.class },
      { id: "shield", class: "srd:class:sorcerer" },
    ]);
    setPrepared(store, "shield", wizard, false, true);
    expect(file()[1]).toEqual({ id: "shield", class: "srd:class:sorcerer" });
    removeSpell(store, "shield", wizard.class, false);
    expect(file()).toEqual([{ id: "shield", class: "srd:class:sorcerer" }]);
  });
});
