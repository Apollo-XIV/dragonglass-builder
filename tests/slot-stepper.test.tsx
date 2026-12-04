/**
 * Casting above a spell's level on the sheet: the detail sheet's slot stepper (only where
 * there is more than one slot to choose), what each step says the spell does, an innate cast's
 * fixed level on its row, and the reading's scaling lines.
 */

import { describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { factsOf } from "../src/core/content/facts";
import { resolve } from "../src/core/resolver/resolve";
import type { ActionDef, BuildFile, Element, SpellEntry, StateFile } from "../src/core/types";
import { CharacterStore, type StoreHost } from "../src/obsidian/character-store";
import { DEFAULT_SETTINGS } from "../src/obsidian/settings";
import { PluginContext, StoreContext } from "../src/obsidian/ui/context";
import { SpellsSection } from "../src/obsidian/ui/narrow/NarrowSheet";
import { SlotStepper, slotSteps } from "../src/obsidian/ui/slot-stepper";
import { build, scores, TEST_BOOK, testIndex } from "./helpers";

const act = (id: string, extra: Partial<ActionDef>): ActionDef => ({ id, activation: "action", ...extra });
const spell = (n: string, spellLevel: number, tags: string[], actions: ActionDef[]): Element =>
  ({ id: `test:spell:${n}`, kind: "spell", name: n, source: "test", spellLevel, tags, actions }) as Element;

const wizard: Element = {
  id: "test:class:wizard", kind: "class", name: "Wizardish", source: "test", key: "wizard", hitDie: "d6",
  spellcasting: { ability: "int", progression: "full", type: "spellbook", list: "arcane", prepared: 10, spellbook: 20 },
} as Element;

const warlock: Element = {
  id: "test:class:warlock", kind: "class", name: "Warlockish", source: "test", key: "warlock", hitDie: "d8",
  spellcasting: { ability: "cha", progression: "pact", type: "known", list: "arcane", known: 6 },
} as Element;

const tiefling: Element = {
  id: "test:species:tiefling", kind: "species", name: "Tieflingish", source: "test",
  innateSpells: [{ spell: "test:spell:hellish-rebuke", ability: "cha", uses: 1, recharge: [{ on: "long-rest", amount: "all" }], castAt: 2 }],
} as Element;

const fireball = spell("fireball", 3, ["arcane"], [
  act("cast", { damage: "8d6", damageType: "fire", save: { ability: "dex" }, scaling: { slot: { damage: "1d6" } } }),
]);
const fireBolt = spell("fire-bolt", 0, ["arcane"], [
  act("cast", { damage: "1d10", damageType: "fire", scaling: { level: { "5": { damage: "2d10" }, "11": { damage: "3d10" }, "17": { damage: "4d10" } } } }),
]);
const rebuke = spell("hellish-rebuke", 1, [], [
  act("cast", { activation: "reaction", damage: "2d10", damageType: "fire", save: { ability: "dex" }, scaling: { slot: { damage: "1d10" } } }),
]);

const content = testIndex([TEST_BOOK, wizard, warlock, tiefling, fireball, fireBolt, rebuke]);

function storeFor(cls: Element, level: number, over: { species?: string; spent?: Record<string, number> } = {}): CharacterStore {
  const spells: SpellEntry[] = ["fireball", "fire-bolt"].map((n) => ({ id: `test:spell:${n}`, class: cls.id, prepared: true }));
  const buildFile: BuildFile = build({
    abilities: { method: "manual", base: scores({ int: 16, cha: 16 }) },
    species: over.species,
    levels: Array.from({ length: level }, () => ({ class: cls.id, hp: "average" as const, choices: {} })),
  });
  const state: StateFile = {
    kind: "state", schemaVersion: 1,
    events: Object.entries(over.spent ?? {}).map(([target, amount]) => ({ t: "t", type: "spend", target, amount })),
  } as StateFile;
  const host: StoreHost = {
    app: { vault: { adapter: { getResourcePath: (p: string) => p, exists: async () => false }, on: () => ({}), offref: () => undefined } } as never,
    indexFor: async () => content,
    enforceRequirements: () => false,
    writeDebounceMs: () => 0,
  };
  const store = new CharacterStore(host, "Characters/T");
  store.data = { sheet: { kind: "sheet", schemaVersion: 1, id: "id" }, build: buildFile, spells: { kind: "spells", schemaVersion: 1, spells }, state };
  store.index = content;
  store.loading = false;
  store.resolved = resolve({ content, build: buildFile, spells: store.data.spells, state });
  return store;
}

const render = (store: CharacterStore, node: ReactNode): string =>
  renderToStaticMarkup(
    createElement(
      PluginContext.Provider,
      { value: { plugin: { settings: DEFAULT_SETTINGS } as never, app: {} as never, view: {} as never } },
      createElement(StoreContext.Provider, { value: store }, node),
    ),
  );

const fireballOf = (store: CharacterStore) => store.resolved!.spellcasting!.spells.find((s) => s.id === fireball.id)!;

describe("the slot stepper", () => {
  it("steps a wizard 7's Fireball through 3rd and 4th, with no 5th-level slot", () => {
    // A wizard 7 has slots to 4th level; the spec's "wizard 5" has none above 3rd.
    const store = storeFor(wizard, 7);
    const steps = slotSteps(fireballOf(store), store.resolved!.spellcasting);
    expect(steps.map((s) => [s.choice.level, s.left, s.does])).toEqual([
      [3, 3, "8d6 fire"],
      [4, 1, "9d6 fire"],
    ]);
    const html = render(store, createElement(SlotStepper, { store, spellId: fireball.id }));
    expect(html).toContain("dg-slot-stepper");
    expect(html).toContain("3rd-level slot");
    expect(html).toContain("8d6 fire");
  });

  it("drops a level that is spent out", () => {
    const store = storeFor(wizard, 7, { spent: { "slots.4": 1 } });
    expect(slotSteps(fireballOf(store), store.resolved!.spellcasting)).toHaveLength(1);
    expect(render(store, createElement(SlotStepper, { store, spellId: fireball.id }))).toBe("");
  });

  it("gives a pact caster no stepper: one slot level", () => {
    const store = storeFor(warlock, 5);
    expect(slotSteps(fireballOf(store), store.resolved!.spellcasting).map((s) => s.choice.target)).toEqual(["pact"]);
    expect(render(store, createElement(SlotStepper, { store, spellId: fireball.id }))).toBe("");
  });
});

describe("the spells section", () => {
  it("rolls a cantrip's current tier", () => {
    const store = storeFor(wizard, 5);
    const html = render(store, createElement(SpellsSection, { store, character: store.resolved! }));
    expect(html).toContain(">2d10<");
  });

  it("rolls an innate spell at its fixed cast level", () => {
    const store = storeFor(wizard, 3, { species: tiefling.id });
    const html = render(store, createElement(SpellsSection, { store, character: store.resolved! }));
    expect(html).toContain(">3d10<");
    expect(html).not.toContain(">2d10<");
  });
});

describe("the reading", () => {
  it("says how a slot scales a spell", () => {
    const store = storeFor(wizard, 7);
    const facts = factsOf(fireball, undefined, { actions: fireballOf(store).actions });
    expect(facts).toContainEqual({ label: "Scaling", value: "8d6 fire · +1d6 per slot level above 3rd" });
  });

  it("says it once: the scaling line replaces the prose, and the stepper replaces both", () => {
    const store = storeFor(wizard, 7);
    const written = { ...fireball, higherLevels: "The damage increases by 1d6 for each slot level above 3rd." } as Element;
    const actions = fireballOf(store).actions;
    expect(factsOf(written, undefined, { actions }).map((f) => f.label)).not.toContain("At higher levels");
    const stepped = factsOf(written, undefined, { actions, slotStepper: true }).map((f) => f.label);
    expect(stepped).not.toContain("Scaling");
    expect(stepped).not.toContain("At higher levels");
    // Nothing structured: the prose is all there is.
    expect(factsOf({ ...written, actions: [act("cast", {})] } as Element).map((f) => f.label)).toContain("At higher levels");
  });

  it("puts a cantrip's current tier first", () => {
    const store = storeFor(wizard, 11);
    const bolt = store.resolved!.spellcasting!.spells.find((s) => s.id === fireBolt.id)!;
    expect(factsOf(fireBolt, undefined, { actions: bolt.actions, level: 11 })).toContainEqual({ label: "Scaling", value: "3d10 fire · 4d10 at 17th" });
    // Unresolved, as a picker reads it: every tier from the base.
    expect(factsOf(fireBolt)).toContainEqual({ label: "Scaling", value: "1d10 fire · 2d10 at 5th, 3d10 at 11th, 4d10 at 17th" });
  });
});
