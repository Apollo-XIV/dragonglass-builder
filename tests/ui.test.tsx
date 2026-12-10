/**
 * Render tests for the sheet and builder. These render to static markup with the
 * Obsidian API stubbed, so a crash in any panel fails a test rather than showing up
 * as a blank pane in the app. Effects (and so MarkdownRenderer) don't run under
 * static rendering, which is why rules text appears as markdown source here.
 */

import { describe, expect, it } from "vitest";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { join } from "node:path";
import { indexFromDisk } from "../src/node/load-source";
import { resolve } from "../src/core/resolver/resolve";
import type { ResolvedCharacter } from "../src/core/resolver/resolved";
import type { BuildFile, Element, InventoryFile, SpellsFile, StateFile } from "../src/core/types";
import type { ContentIndex } from "../src/core/content";
import { testIndex } from "./helpers";
import { CharacterStore, type StoreHost } from "../src/obsidian/character-store";
import { PluginContext, StoreContext } from "../src/obsidian/ui/context";
import { DesktopSheet } from "../src/obsidian/ui/desktop/DesktopSheet";
import { StartingEquipment } from "../src/obsidian/ui/builder/starting-equipment";
import { RolledField } from "../src/obsidian/ui/builder/rolled-field";
import { CustomItemFlow } from "../src/obsidian/ui/custom-item";
import { ItemDetail } from "../src/obsidian/ui/inventory-editor";
import { InventoryPanel } from "../src/obsidian/ui/sheet-panels";
import { CurrencyDetails } from "../src/obsidian/ui/currency-details";
import { ItemPickerSheet } from "../src/obsidian/ui/builder/sections/collections";
import { DesktopBuilder } from "../src/obsidian/ui/desktop/DesktopBuilder";
import { CharacterApp } from "../src/obsidian/ui/CharacterApp";
import { NarrowRoot, NARROW_FEATURES } from "../src/obsidian/ui/narrow/NarrowRoot";
import { DetailsSection } from "../src/obsidian/ui/builder/sections/collections";
import { upcomingStaged } from "../src/obsidian/ui/builder/model";
import { PlannedCard, projectProgression } from "../src/obsidian/ui/builder/sections/planned";
import { progressionRows } from "../src/obsidian/ui/builder/progression";
import { PickerBody } from "../src/obsidian/ui/builder/picker";
import { SpellPickerSheet } from "../src/obsidian/ui/builder/spell-picker";
import { SpellsSection } from "../src/obsidian/ui/builder/sections/spells";
import { SpellsSection as SheetSpells } from "../src/obsidian/ui/narrow/NarrowSheet";
import { DEFAULT_SETTINGS } from "../src/obsidian/settings";
import { HpPanel } from "../src/obsidian/ui/hp-panel";
import { RestPane } from "../src/obsidian/ui/rest-pane";
import { SourceBrowser } from "../src/obsidian/ui/content-browser";
import { ContentWizard } from "../src/obsidian/ui/content-wizard";
import { CONTENT_ROOT } from "./helpers";
import { makeCatalog } from "../src/obsidian/catalog";

const content = indexFromDisk(join(CONTENT_ROOT, "srd"), join(CONTENT_ROOT, "core"));

const build: BuildFile = {
  kind: "build",
  schemaVersion: 1,
  name: "Ilsa Stonebrook",
  xp: 6500,
  level: 5,
  species: "srd:species:dwarf",
  background: "srd:background:acolyte",
  abilities: { method: "point-buy", base: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 14 } },
  levels: [
    { class: "srd:class:paladin", hp: "max", choices: { "srd:class:paladin:skills": ["srd:skill:athletics", "srd:skill:persuasion"] } },
    { class: "srd:class:paladin", hp: "average", choices: { "srd:paladin:fighting-style": ["srd:fighting-style:defense"] } },
    { class: "srd:class:paladin", hp: "average", choices: { "srd:paladin:sacred-oath": ["srd:subclass:oath-of-devotion"] } },
    {
      class: "srd:class:paladin",
      hp: "average",
      // The improvement and the two points it then asks for: both answers live
      // at the level that asked them.
      choices: {
        "srd:paladin:asi-4": ["srd:feature:ability-score-improvement"],
        "srd:asi:points": ["srd:ability-point:int", "srd:ability-point:int"],
      },
    },
    { class: "srd:class:paladin", hp: "average", choices: {} },
  ],
  choices: {
    "srd:species:dwarf:tool-proficiency": ["srd:tool:smiths-tools"],
    "srd:background:acolyte:languages": ["srd:language:elvish", "srd:language:celestial"],
  },
};

const inventory: InventoryFile = {
  kind: "inventory",
  schemaVersion: 1,
  items: [
    { uid: "i1", id: "srd:item:longsword", equipped: true },
    { uid: "i2", id: "srd:item:chain-mail", equipped: true },
    { uid: "i3", id: "srd:item:shield", equipped: true },
    { uid: "i4", id: "srd:item:potion-of-healing", quantity: 2 },
  ],
  currency: { gp: 15, sp: 4 },
};

const spells: SpellsFile = {
  kind: "spells",
  schemaVersion: 1,
  spells: [
    { id: "srd:spell:bless", class: "srd:class:paladin", prepared: true },
    { id: "srd:spell:cure-wounds", class: "srd:class:paladin", prepared: true },
    { id: "srd:spell:shield-of-faith", class: "srd:class:paladin" },
  ],
};

const state: StateFile = {
  kind: "state",
  schemaVersion: 1,
  checkpoint: { damage: 0, tempHp: 0, tempMaxHp: [], spent: {}, effects: [] },
  events: [
    { t: "2026-10-27T19:42:00Z", type: "damage", amount: 12 },
    { t: "2026-10-27T19:43:00Z", type: "spend", target: "slots.1", amount: 1 },
    { t: "2026-10-27T19:44:00Z", type: "effect.start", effect: "srd:devotion:sacred-weapon" },
    { t: "2026-10-27T19:45:00Z", type: "condition.add", condition: "frightened" },
  ],
};

const details = {
  frontmatter: { kind: "details" as const, schemaVersion: 1, avatar: "Art/ilsa.png" },
  preamble: "",
  sections: [
    { heading: "Backstory", body: "Forge-raised at Hammerfall." },
    { heading: "Flaws", body: "" },
  ],
  raw: "",
};

/** A store whose content and build are entirely ours, for a feature the SRD slice has no example of. */
function makeStoreWith(index: ContentIndex, buildFile: BuildFile): CharacterStore {
  const host: StoreHost = {
    app: {
      vault: { adapter: { getResourcePath: (p: string) => `app://local/${p}`, exists: async () => false }, on: () => ({}), offref: () => undefined },
    } as never,
    indexFor: async () => index,
    enforceRequirements: () => false,
    writeDebounceMs: () => 0,
  };
  const store = new CharacterStore(host, "Characters/Staged");
  store.data = { sheet: { kind: "sheet", schemaVersion: 1, id: "sheet-id" }, build: buildFile };
  store.index = index;
  store.loading = false;
  store.resolved = resolve({ content: index, build: buildFile });
  return store;
}

function makeStore(overrides: Partial<CharacterStore["data"]> = {}): CharacterStore {
  const host: StoreHost = {
    app: {
      vault: { adapter: { getResourcePath: (p: string) => `app://local/${p}`, exists: async () => false }, on: () => ({}), offref: () => undefined },
    } as never,
    indexFor: async () => content,
    enforceRequirements: () => false,
    writeDebounceMs: () => 0,
  };
  const store = new CharacterStore(host, "Characters/Ilsa");
  store.data = { sheet: { kind: "sheet", schemaVersion: 1, id: "sheet-id" }, build, inventory, spells, state, details, ...overrides };
  store.index = content;
  store.loading = false;
  store.resolved = resolve({
    content,
    build: (overrides.build ?? build) as BuildFile,
    inventory: (overrides.inventory ?? inventory) as InventoryFile,
    spells: (overrides.spells ?? spells) as SpellsFile,
    state: (overrides.state ?? state) as StateFile,
    details: { name: build.name, avatar: store.data.details?.frontmatter.avatar },
  });
  return store;
}

const catalog = makeCatalog({
  config: () => DEFAULT_SETTINGS,
  sources: { catalogSourceStatus: () => new Map(), catalogLocationStatus: () => new Map(), locationStatusList: () => [] },
  localPatches: () => new Map(),
  characters: () => [["Characters/Ilsa", { index: content }]],
  vaultIndex: () => content,
});

const plugin = {
  settings: DEFAULT_SETTINGS,
  catalog,
  reloadContent: async () => undefined,
  sources: {
    statusFor: () => undefined,
    statusList: () => [],
    locationStatus: () => undefined,
    targetFor: () => undefined,
    invalidate: () => undefined,
  },
  saveSettings: async () => undefined,
  reloadSources: async () => undefined,
  updateOffers: [],
  updateProblems: new Map(),
  onUpdates: () => () => undefined,
} as never;

const app = {
  vault: { adapter: { getResourcePath: (p: string) => `app://local/${p}` }, getAllFolders: () => [] },
} as never;

function render(node: ReactNode, store: CharacterStore): string {
  return renderToStaticMarkup(
    createElement(
      PluginContext.Provider,
      { value: { plugin, app, view: {} as never } },
      createElement(StoreContext.Provider, { value: store }, node),
    ),
  );
}

describe("the desktop sheet", () => {
  const store = makeStore();
  const character = store.resolved as ResolvedCharacter;
  const html = render(createElement(DesktopSheet, { store, character, settings: DEFAULT_SETTINGS }), store);

  it("shows the character's identity in the header band", () => {
    expect(html).toContain("Ilsa Stonebrook");
    expect(html).toContain("Dwarf Paladin 5");
    // The fixture's details name an image, so the header shows it.
    expect(html).toContain('src="app://local/Art/ilsa.png"');
    expect(html).toContain("dg-d-avatar is-image");
  });

  it("opens things in a side panel, tucked away until there is something to show", () => {
    expect(html).toContain("dg-pane-frame is-right is-collapsed dg-desk-body");
    expect(html).toContain("dg-dock-empty");
    // Docked, the host draws no dialogs of its own over the page.
    expect(html).not.toContain("dg-sheet-layer");
  });

  it("falls back to initials on a colour of its own when there is no avatar", () => {
    const bare = makeStore({ details: { ...details, frontmatter: { kind: "details", schemaVersion: 1 } } });
    const out = render(
      createElement(DesktopSheet, { store: bare, character: bare.resolved as ResolvedCharacter, settings: DEFAULT_SETTINGS }),
      bare,
    );
    expect(out).toContain(">IS<");
    expect(out).not.toContain("is-image");
  });

  it("shows hit points as a readout over a register", () => {
    expect(html).toContain("dg-hp-vial");
    expect(html).toContain("dg-hp-register");
    // 37 of 49: the register's head carries the maximum, the readout the current.
    expect(html).toContain(">37<");
    expect(html).toContain(">49<");
    // The log's 12 damage is one row of the register.
    expect(html).toContain("-12");
  });

  it("shows the ability tiles with scores, and the saves as pills", () => {
    expect(html).toContain("STR 16");
    expect(html).toContain("CON 16");
    // The accessible name is text, not an aria-label: Obsidian opens a tooltip
    // of its own for anything carrying one, over the top of the hover card.
    expect(html).toContain('<span class="dg-sr-only">Strength check</span>');
    expect(html).toContain('<span class="dg-sr-only">Constitution save</span>');
    // A proficient save carries a filled pip and the accent outline.
    expect(html).toContain("dg-d-save is-proficient");
  });

  it("states the situational modifiers a feature grants", () => {
    // The dwarf's poison resilience annotates the CON save rather than adding to it.
    expect(html).toContain("dg-d-note");
    // The dwarf's resilience annotates all six saves, and says so once.
    expect(html).toContain("on saves against poison");
  });

  it("shows the stat cluster and the pinned features, the hit dice left to the rest pane", () => {
    expect(html).toContain(">Armour Class<");
    expect(html).toContain(">Initiative<");
    expect(html).toContain(">Proficiency bonus<");
    expect(html).not.toContain("/5d10");
    // Channel Divinity comes back on a short rest and has one use: the clearest
    // thing a level 5 paladin can have pinned.
    expect(html).toContain("Channel Divinity");
    const count = Number(html.match(/dg-d-tile is-wide is-pins" data-count="(\d)"/)?.[1]);
    expect(count).toBeGreaterThan(2);
    expect(count).toBeLessThanOrEqual(4);
  });

  it("shows skills, senses and proficiencies as standing boxes", () => {
    expect(html).toContain("Animal Handling");
    expect(html).toContain("Passive");
    expect(html).toContain(">Passive Perception<");
    expect(html).toContain("Darkvision");
    expect(html).toContain("Smith&#x27;s Tools");
    expect(html).toContain("Elvish");
  });

  it("offers the tabs the character has content for, Log included", () => {
    for (const label of ["Actions", "Spells", "Features", "Inventory", "Details", "Log"])
      expect(html, label).toContain(`>${label}`);
  });

  it("shows an active condition as a chip you can take off", () => {
    expect(html).toContain("frightened");
    expect(html).toContain("dg-d-chip is-condition");
  });

  it("offers rest and inspiration in the header", () => {
    expect(html).toContain(">Rest<");
    expect(html).toContain(">Inspiration<");
  });

  it("marks hit points as pending rather than changed while an entry is typed", () => {
    // Nothing typed, so no diff is up.
    expect(html).not.toContain("has-pending");
  });

  it("shows the death save pips instead of the vial at zero hit points", () => {
    const downed = makeStore({
      state: {
        kind: "state",
        schemaVersion: 1,
        checkpoint: { damage: 0, tempHp: 0, tempMaxHp: [], spent: {}, effects: [] },
        events: [
          { t: "2026-10-27T19:42:00Z", type: "damage", amount: 99 },
          { t: "2026-10-27T19:43:00Z", type: "death-save", result: "failure" },
        ],
      },
    });
    const downedHtml = render(
      createElement(DesktopSheet, {
        store: downed,
        character: downed.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS,
      }),
      downed,
    );
    expect(downedHtml).toContain("dg-hp-death");
    expect(downedHtml).toContain('aria-label="Death save failure 1"');
    expect(downedHtml).toContain("dg-hp-death is-dying");
    expect(downedHtml).toContain(">Dying</span>");
    expect(downedHtml).not.toContain("dg-hp-vial");
  });
});

describe("the hit point tracker setting", () => {
  const withTracker = (hpTracker: "register" | "conventional", store: CharacterStore, symbolStrip = false): string =>
    renderToStaticMarkup(
      createElement(
        PluginContext.Provider,
        {
          value: {
            plugin: { settings: { ...DEFAULT_SETTINGS, layout: { ...DEFAULT_SETTINGS.layout, hpTracker } } } as never,
            app,
            view: {} as never,
          },
        },
        createElement(HpPanel, { store, character: store.resolved as ResolvedCharacter, symbolStrip }),
      ),
    );
  const fresh = (events: StateFile["events"]): CharacterStore =>
    makeStore({
      state: {
        kind: "state",
        schemaVersion: 1,
        checkpoint: { damage: 0, tempHp: 0, tempMaxHp: [], spent: {}, effects: [] },
        events,
      },
    });

  it("says how to start and how to get help in an empty register, in the platform's word", () => {
    expect(withTracker("register", fresh([]))).toContain("Click below to manage HP. Type ‘?’ for help.");
    expect(withTracker("register", fresh([]), true)).toContain("Tap below to manage HP.");
  });

  it("swaps the register for fields and buttons", () => {
    const html = withTracker("conventional", fresh([{ t: "2026-10-27T19:42:00Z", type: "damage", amount: 12 }]));
    expect(html).toContain("dg-hp-conventional");
    expect(html).not.toContain("dg-hp-register");
    expect(html).not.toContain("dg-hp-vial");
    expect(html).toContain(">Heal<");
    expect(html).toContain(">Damage<");
    expect(html).toContain('aria-label="Temp"');
    expect(html).toContain('aria-label="Adjust"');
    // 49 maximum, 12 taken.
    expect(html).toContain(">37<");
    expect(html).toContain("/ 49");
    // Death saves only at zero.
    expect(html).not.toContain("dg-hp-death");
  });

  it("shows the death saves on the conventional tracker at zero hit points", () => {
    const html = withTracker("conventional", fresh([{ t: "2026-10-27T19:42:00Z", type: "damage", amount: 99 }]));
    expect(html).toContain("dg-hp-death is-dying");
    expect(html).toContain(">Heal<");
  });
});

describe("panel dispatch by file kind", () => {
  const store = makeStore();

  it.each([
    ["sheet", "Ilsa Stonebrook"],
    ["build", "dg-b-detail"],
    ["spells", "Spell slots"],
    ["inventory", "Carried"],
    ["state", "Since the last rest"],
    ["details", "Backstory"],
    ["sources", "This character&#x27;s sources"],
  ] as const)("renders the %s viewer", (kind, expected) => {
    const html = render(createElement(CharacterApp, { store, kind, path: `Characters/Ilsa/${kind}.5e` }), store);
    expect(html).toContain(expected);
  });

  it("renders the inventory with its equipped flags and currency", () => {
    const html = render(createElement(CharacterApp, { store, kind: "inventory", path: "x" }), store);
    expect(html).toContain("Chain Mail");
    expect(html).toContain("Potion of Healing");
    // The purse: two readouts with no other accounts, their plain text for a screen reader.
    expect(html).toContain("On hand");
    expect(html).toContain("Net worth");
    expect(html).not.toContain("All accts.");
    expect(html).toContain("15 gp, 4 sp");
    expect(html).toContain("215 gp, 4 sp");
    expect(html).toContain("Gold pieces");
    // Electrum isn't shown while none is held.
    expect(html).not.toContain("Electrum pieces");
  });

  it("renders the purse's third readout when there are other accounts, folding the log", () => {
    const banked = makeStore({
      inventory: { ...inventory, accounts: [{ id: "bank", name: "Bank", currency: { gp: 100, ep: 2 } }] },
      state: {
        ...state,
        events: [...state.events, { t: "2026-12-05T12:00:00Z", type: "coins", id: "c1", account: "on-hand", change: { gp: -1, sp: 3, ep: 1 }, kind: "transaction", typed: "\u22127S" }],
      },
    });
    const html = render(createElement(CharacterApp, { store: banked, kind: "inventory", path: "x" }), banked);
    expect(html).toContain("All accts.");
    // 14 gp, 7 sp and an electrum piece on hand, a total written without electrum; the bank's
    // 100 gp and 2 ep on top.
    expect(html).toContain("15 gp, 2 sp");
    expect(html).toContain("116 gp, 2 sp");
    expect(html).toContain("Electrum pieces");
  });

  it("renders the currency details: All with its accounts, the scoped purse, and the history newest first", () => {
    const banked = makeStore({
      inventory: { ...inventory, accounts: [{ id: "bank", name: "Bank", icon: "bank", currency: { gp: 100 } }] },
      state: {
        ...state,
        events: [
          ...state.events,
          { t: "2026-12-05T12:00:00Z", type: "coins", id: "c1", account: "on-hand", change: { gp: -1, sp: 3 }, kind: "transaction", typed: "\u22127S", note: "rooms", category: "lodging" },
          { t: "2026-12-05T13:00:00Z", type: "coins", id: "c2", account: "on-hand", change: { cp: 4 }, kind: "adjustment" },
          { t: "2026-12-05T14:00:00Z", type: "coins", id: "c3", account: "on-hand", to: "bank", change: { gp: -5 }, kind: "transaction", typed: "\u22125G", origin: "transfer", category: "transfer" },
        ],
      },
    });
    const html = render(createElement(CurrencyDetails, { store: banked }), banked);
    // All is the default, and lists itself, On hand, the bank and a way to add another.
    expect(html).toContain("All accounts");
    expect(html).toContain("Bank");
    expect(html).toContain("All accts.");
    expect(html).not.toContain("Shop");
    // Newest first: the move, the adjustment, the rooms with their change made.
    expect(html.indexOf("To Bank")).toBeLessThan(html.indexOf("Coins adjusted"));
    expect(html.indexOf("Coins adjusted")).toBeLessThan(html.indexOf("rooms"));
    expect(html).toContain("Lodging");
    // In All a move nets to nothing: it shows what moved, unsigned, and its route.
    expect(html).toContain("\u21c4 ");
    expect(html).toContain("On hand \u2192 Bank");
  });

  it("renders the currency details as On hand alone when there are no other accounts", () => {
    const html = render(createElement(CurrencyDetails, { store }), store);
    expect(html).not.toContain("All accounts");
    expect(html).toContain("is-single");
    // 15 gp and 4 sp: 19 coins, at fifty to the pound.
    expect(html).toContain("19 coins · 0.38 lb");
    expect(html).toContain("Spend or earn something and it shows up here.");
    // All five coin fields, electrum too, though none is held; the history is headed Transactions.
    for (const coin of ["pp", "gp", "ep", "sp", "cp"]) expect(html).toContain(`class="dg-purse-pill" data-coin="${coin}"`);
    expect(html).toContain("Transactions");
  });

  it("puts a Shop toggle in the item picker, off to begin with", () => {
    const html = render(createElement(ItemPickerSheet, { store, close: () => {} }), store);
    expect(html).toContain("Shop");
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain("Adding is free");
  });

  it("renders spell slots and the spellbook", () => {
    const html = render(createElement(CharacterApp, { store, kind: "spells", path: "x" }), store);
    expect(html).toContain("Level 1");
    expect(html).toContain("Bless");
    expect(html).toContain("Sanctuary");
    expect(html).toContain("always prepared");
    expect(html).toContain("Spell save DC");
  });

  it("shows a rest as one entry, from the record it wrote", () => {
    const rested = makeStore({
      state: {
        ...state,
        events: [],
        archive: [
          {
            until: "2026-10-27T20:00:00Z",
            events: [
              ...state.events,
              {
                t: "2026-10-27T20:00:00Z",
                type: "rest.short",
                hitDice: { d10: 2 },
                heal: 15,
                record: {
                  hp: { before: 37, after: 49 },
                  heal: { amount: 15, roll: "11 (2d10) + 4 = 15" },
                  regained: [{ label: "HP", before: 37, after: 49 }],
                },
              },
            ],
          },
        ],
      },
    });
    const html = render(createElement(CharacterApp, { store: rested, kind: "state", path: "x" }), rested);
    expect(html).toContain("Short rest");
    expect(html).toContain("Spent 2d10 · Rolled 11 (2d10) + 4 = 15");
    expect(html).toContain("4 events before it");
  });

  it("renders the event log newest first", () => {
    const html = render(createElement(CharacterApp, { store, kind: "state", path: "x" }), store);
    expect(html.indexOf("Gained frightened")).toBeLessThan(html.indexOf("Took 12 damage"));
  });

  it("shows an empty state when there is nothing to resolve", () => {
    const blank = makeStore();
    blank.resolved = undefined;
    blank.data = { ...blank.data, build: undefined };
    const html = render(createElement(CharacterApp, { store: blank, kind: "sheet", path: "x" }), blank);
    expect(html).toContain("Nothing to resolve yet");
  });
});

describe("the builder's avatar field", () => {
  it("shows the current portrait with the ways to change it", () => {
    const store = makeStore();
    const html = render(
      createElement(DetailsSection, { store, character: store.resolved as ResolvedCharacter }),
      store,
    );
    expect(html).toContain('src="app://local/Art/ilsa.png"');
    expect(html).toContain("Choose from vault");
    expect(html).toContain("Import image");
    expect(html).toContain(">Remove<");
  });

  it("offers no Remove when there is no avatar", () => {
    const store = makeStore({ details: { ...details, frontmatter: { kind: "details", schemaVersion: 1 } } });
    const html = render(
      createElement(DetailsSection, { store, character: store.resolved as ResolvedCharacter }),
      store,
    );
    expect(html).not.toContain(">Remove<");
  });
});

describe("the desktop builder", () => {
  const desk = (s: CharacterStore, initialTab?: string): string =>
    render(
      createElement(DesktopBuilder, {
        store: s,
        character: s.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS,
        initialTab,
      }),
      s,
    );
  const store = makeStore();
  const html = desk(store);

  it("opens on Origin with species, background and the ability scores", () => {
    expect(html).toContain("Species");
    expect(html).toContain("Background");
    expect(html).toContain("Dwarf");
    expect(html).toContain("CON");
  });

  it("shows the choices species and background bring", () => {
    expect(html).toContain("Tool Proficiency");
    expect(html).toContain("Smith&#x27;s Tools");
    expect(html).toContain("Acolyte Languages");
  });

  it("has the sidebar the desktop reads in", () => {
    expect(html).toContain("dg-b-detail");
  });

  it("heads the species' tree with its ability score increase", () => {
    expect(html).toContain("dg-asi-row");
    expect(html).toContain(`<span class="dg-asi-pill-ability">CON</span> +2`);
  });

  it("shows a reassigned increase as the choice that places it", () => {
    const reassigned = makeStore({
      build: {
        ...build,
        reassignedAbilities: ["srd:species:dwarf"],
        choices: { ...build.choices, "srd:species:dwarf:reassigned-abilities": ["srd:ability-point:str", "srd:ability-point:str"] },
      },
    });
    const out = desk(reassigned);
    expect(out).toContain("Reassigned");
    expect(out).toContain("STR +2");
    expect(out).not.toContain("dg-asi-pill");
  });

  it("lists tabs for the shared sections, with Levels and Planned on one tab", () => {
    for (const tab of [">Origin<", ">Levels<", ">Equipment<", ">Details<", ">Review<", ">Browse<", ">Sources<"])
      expect(html, tab).toContain(tab);
    expect(html).not.toContain(">Planned<");
  });

  it("has no Spells tab for a non-caster", () => {
    const noCaster = makeStore({
      build: { ...build, levels: [{ class: "srd:class:paladin", hp: "max", choices: {} }], level: 1 },
      spells: { kind: "spells", schemaVersion: 1, spells: [] },
    });
    expect(desk(noCaster)).not.toContain(">Spells<");
  });

  it("puts the planned levels under the level cards, past the divider", () => {
    const levels = desk(store, "levels");
    expect(levels).toContain("dg-level-card");
    expect(levels.indexOf("dg-planned-divider")).toBeGreaterThan(levels.lastIndexOf("Level 5"));
  });

  it("starts with the queue folded behind its divider, as the narrow layout does", () => {
    const levels = desk(store, "levels");
    expect(levels).toContain("dg-planned-toggle");
    expect(levels).not.toContain("is-planned");
  });

  it("puts the buttons that take a level between the levels and the divider", () => {
    const levels = desk(store, "levels");
    const button = levels.indexOf("Paladin level");
    expect(button).toBeGreaterThan(levels.lastIndexOf("Level 5"));
    expect(button).toBeLessThan(levels.indexOf("dg-planned-divider"));
    expect(levels).toContain("dg-progression-add");
  });

  it("has no Planned before a first class is chosen", () => {
    const empty = makeStore({ build: { ...build, levels: [], level: 0 } });
    const levels = desk(empty, "levels");
    expect(levels).toContain("First class");
    expect(levels).not.toContain("dg-planned-divider");
    expect(levels).not.toContain("dg-reorder-list");
  });

  it("turns on the per-level hit points the narrow builder does not have", () => {
    expect(desk(store, "levels")).toContain("Maximum (");
  });

  it("flags a tab that has a decision waiting", () => {
    const unchosen = makeStore({
      build: {
        ...build,
        levels: build.levels.map((level, i) => (i === 1 ? { ...level, choices: {} } : level)),
      },
    });
    expect(desk(unchosen)).toContain("dg-d-tab-dot");
    const levels = desk(unchosen, "levels");
    expect(levels).toContain("Fighting Style");
    expect(levels).toContain("is-empty");
  });

  it("keeps a pick that no longer fits and says so", () => {
    const stale = makeStore({
      build: {
        ...build,
        levels: build.levels.map((level, i) =>
          i === 1 ? { ...level, choices: { "srd:paladin:fighting-style": ["srd:spell:bless"] } } : level,
        ),
      },
    });
    const choice = (stale.resolved as ResolvedCharacter).pendingChoices.find(
      (c) => c.id === "srd:paladin:fighting-style",
    );
    expect(choice?.chosen).toEqual(["srd:spell:bless"]);
    expect(choice?.invalid).toEqual(["srd:spell:bless"]);
    expect(desk(stale, "levels")).toContain("Invalid");
  });

  it("offers the enforcement toggle on Review", () => {
    expect(desk(store, "review")).toContain("Enforce prerequisites");
  });

  it("does not show the narrow-only chrome", () => {
    expect(html).not.toContain("dg-narrow-content");
  });
});

describe("the narrow layout", () => {
  const store = makeStore();
  const character = store.resolved as ResolvedCharacter;
  const html = render(
    createElement(NarrowRoot, {
      store,
      character,
      settings: DEFAULT_SETTINGS.narrow,
      mode: "sheet" as const,
    }),
    store,
  );

  it("closes the overview with Rest and Inspiration, and one Rest button where the two were", () => {
    expect(html).toContain("dg-n-overview-actions");
    expect(html).toMatch(/dg-n-overview-action"[^>]*>.*?Rest</);
    expect(html).toMatch(/aria-pressed="false"[^>]*>.*?Inspiration</);
    expect(html).not.toContain(">Short rest<");
    expect(html).not.toContain(">Long rest<");
  });

  it("renders one scroll of sections rather than tabs", () => {
    expect(html).toContain("dg-narrow-scroll");
    expect(html).not.toContain("dg-tabs");
  });

  it("highlights the active section with one sliding spotlight, not a lit button", () => {
    // The rail is a single object with a light on it: the buttons stay
    // transparent and uniform, and one element moves.
    expect(html.match(/dg-rail-spot/g)).toHaveLength(1);
    expect(html).toContain('class="dg-rail-icon is-active"');
    expect(html).toContain("dg-rail-dock");
  });

  it("gives every section a sticky header and a rail icon", () => {
    for (const label of ["Overview", "Actions", "Spells", "Inventory", "Features", "Proficiencies", "Details"]) {
      expect(html, label).toContain(`>${label}<`);
      expect(html, `${label} rail icon`).toContain(`aria-label="${label}"`);
    }
    expect(html).toContain("dg-sticky-head");
    expect(html).toContain("dg-rail");
  });

  it("shows ability checks and saves as the desktop's tiles, and skills as outlined roll boxes", () => {
    expect(html).toContain("dg-roll-box");
    expect(html).toContain('aria-label="Athletics check"');
    // The tiles and pills name themselves in text, as they do on the desktop.
    expect(html).toContain('<span class="dg-sr-only">Strength check</span>');
    expect(html).toContain('<span class="dg-sr-only">Dexterity save</span>');
  });

  it("keeps the saves in the overview with the abilities, not in a section of their own", () => {
    const overview = html.slice(html.indexOf('data-section="overview"'), html.indexOf('data-section="actions"'));
    expect(overview).toContain("dg-d-saves");
    expect(html).not.toContain('aria-label="Saves"');
  });

  it("shows an equipped weapon as a hit box and a filled damage box", () => {
    expect(html).toContain('aria-label="Longsword attack"');
    expect(html).toContain('aria-label="Longsword damage"');
    expect(html).toContain("dg-roll-box is-dice");
  });

  it("shows hit points in the vial and register", () => {
    expect(html).toContain("dg-hp-panel");
    expect(html).toContain("dg-hp-register");
    expect(html).toContain("37");
  });

  it("shows resources as pill targets rather than steppers", () => {
    expect(html).toContain("dg-resource-pill");
    expect(html).toContain("Lay on Hands");
  });

  it("offers the spell filter chips", () => {
    // A level chip appears for each spell level present, so this paladin gets
    // Lv 1 and Lv 2 and no Cantrip chip.
    for (const label of ["All", "Lv 1", "Lv 2", "Ritual", "Conc."]) expect(html, label).toContain(`>${label}<`);
  });

  it("offers a details affordance for screen readers on every holdable row", () => {
    expect(html).toContain("View details");
  });

  it("leaves out a section the character has nothing for", () => {
    const noSpells = makeStore({ spells: { kind: "spells", schemaVersion: 1, spells: [] } });
    const bare = render(
      createElement(NarrowRoot, {
        store: noSpells,
        character: noSpells.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS.narrow,
        mode: "sheet" as const,
      }),
      noSpells,
    );
    // The paladin still casts, so Spells stays. Inventory stays even with nothing in
    // it, because it is where the first item is added from the sheet.
    const noGear = makeStore({ inventory: { kind: "inventory", schemaVersion: 1, items: [], currency: {} } });
    const noGearHtml = render(
      createElement(NarrowRoot, {
        store: noGear,
        character: noGear.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS.narrow,
        mode: "sheet" as const,
      }),
      noGear,
    );
    expect(bare).toContain(">Spells<");
    expect(noGearHtml).toContain('aria-label="Inventory"');
    expect(noGearHtml).toContain("Add items");
    expect(noGearHtml).not.toContain("+ Custom Item");
  });
});

describe("the rest pane", () => {
  const store = makeStore();
  const html = render(createElement(RestPane, { store, onTaken: () => undefined }), store);

  it("heads the pane with the hit dice and the classes they come from", () => {
    expect(html).toContain("dg-rest-die-size\">d10<");
    expect(html).toContain(">Paladin<");
  });

  it("opens on the short rest, the long rest folded", () => {
    expect(html).toMatch(/dg-rest-row is-open.*Short rest.*dg-rest-row".*Long rest/s);
    expect(html.match(/>Take rest</g)).toHaveLength(2);
  });

  it("keeps the heal field shut until a die is chosen", () => {
    expect(html).toContain('placeholder="Choose dice to spend"');
    expect(html).toMatch(/<input[^>]*class="dg-rest-heal-input"[^>]*disabled/);
  });

  it("previews only what a rest would change, before to after", () => {
    // A short rest brings nothing of Ilsa's back; the long rest heals her and refills the slot.
    expect(html).toContain("Nothing to regain.");
    expect(html).toMatch(/HP<\/span>.*dg-rest-diff-before">37<.*dg-rest-diff-after">49</s);
    expect(html).toContain("1st-level slots");
    expect(html).toContain("Every hit die is ready.");
  });
});

describe("the narrow builder", () => {
  const store = makeStore();
  const character = store.resolved as ResolvedCharacter;
  const html = render(
    createElement(NarrowRoot, {
      store,
      character,
      settings: DEFAULT_SETTINGS.narrow,
      mode: "builder" as const,
    }),
    store,
  );

  it("lays the builder out in dependency order with no tabs", () => {
    expect(html).not.toContain("dg-tabs");
    const order = ["Origin", "Levels", "Planned", "Spells", "Equipment", "Details", "Review"].map((label) =>
      html.indexOf(`>${label}<`),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("shows species and background as choice rows", () => {
    expect(html).toContain("dg-choice-row");
    expect(html).toContain(">Dwarf<");
    expect(html).toContain(">Acolyte<");
  });

  it("shows one card per level taken, with the class and class level", () => {
    expect(html.match(/dg-level-card(?!-)/g)).toHaveLength(5);
    expect(html).toContain("Level 1");
    expect(html).toContain("Paladin 5");
  });

  it("makes each level card a scroll stop without giving it a rail icon", () => {
    // Five cards, six rail icons: the levels tick and detent but don't get
    // their own icons (spec 4.3), and Planned is not a section of its own — it is
    // the other half of the Levels list.
    expect(html.match(/dg-rail-icon/g)).toHaveLength(6);
  });

  it("offers one class button plus multiclass for a single-class character", () => {
    expect(html).toContain("Paladin level");
    expect(html).toContain("Multiclass</button>");
    expect(html).not.toContain("is-pair");
  });

  it("keeps the queue behind its divider, with a summary of what is queued", () => {
    expect(html).toContain("dg-planned-divider");
    expect(html).toContain("Paladin 6+");
    expect(html).not.toContain("Show more levels");
    expect(html).not.toContain(">Planned</h3>");
  });

  it("gives every card a handle that is the only way to drag it", () => {
    expect(html.match(/dg-drag-handle/g)).toHaveLength(6);
    expect(html).toContain("Reorder Paladin 3");
  });

  it("marks a level with an unresolved choice", () => {
    const partial = makeStore({
      build: { ...build, levels: build.levels.map((l, i) => (i === 1 ? { ...l, choices: {} } : l)) },
    });
    const partialHtml = render(
      createElement(NarrowRoot, {
        store: partial,
        character: partial.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS.narrow,
        mode: "builder" as const,
      }),
      partial,
    );
    expect(partialHtml).toContain("1 to choose");
    expect(partialHtml).toContain("dg-choice-row is-empty");
  });

  it("treats an existing character as an edit: nothing is written until you save", () => {
    // Spec 7.9: Finish becomes "Save changes" once the character exists, and
    // with nothing changed there is nothing to save.
    expect(html).toContain("No unsaved changes");
    expect(html).not.toContain("Finish");
  });

  it("saves live while a character is being made for the first time", () => {
    const fresh = makeStore({
      build: { ...build, levels: [], species: undefined, background: undefined, choices: {} },
    });
    const freshHtml = render(
      createElement(NarrowRoot, {
        store: fresh,
        character: fresh.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS.narrow,
        mode: "builder" as const,
      }),
      fresh,
    );
    expect(freshHtml).toContain("Finish");
    expect(freshHtml).not.toContain("Save changes");
    // With no class taken, the first button offers one rather than a level.
    expect(freshHtml).toContain("First class</button>");
  });
});

describe("ability scores from pools", () => {
  const withAbilities = (abilities: BuildFile["abilities"]): CharacterStore => makeStore({ build: { ...build, abilities } });
  const narrow = (s: CharacterStore): string =>
    render(
      createElement(NarrowRoot, {
        store: s,
        character: s.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS.narrow,
        mode: "builder" as const,
      }),
      s,
    );
  const desk = (s: CharacterStore): string =>
    render(
      createElement(DesktopBuilder, { store: s, character: s.resolved as ResolvedCharacter, settings: DEFAULT_SETTINGS }),
      s,
    );

  const rolled = withAbilities({
    method: "rolled",
    base: { str: 17, dex: 12 },
    pools: [{ id: "p1", method: "4d6-drop-lowest", values: [17, 12, 9, null, null, null] }],
    assigned: { str: "p1:0", dex: "p1:1" },
  });

  it("draws a rolled pool's chips, used ones greyed, and cutouts for the empty tiles", () => {
    for (const html of [narrow(rolled), desk(rolled)]) {
      expect(html.match(/data-chip="p1:\d"/g)).toHaveLength(6);
      expect(html.match(/dg-pool-chip[^"]*is-used/g)).toHaveLength(2);
      expect(html.match(/dg-pool-chip[^"]*is-empty/g)).toHaveLength(3);
      expect(html.match(/dg-score-tile-cutout/g)).toHaveLength(4);
      expect(html).toContain("STR 17(+3)");
      expect(html).not.toContain("dg-ability-budget");
      expect(html).not.toContain("dg-ability-stepbar");
    }
  });

  it("draws the standard array as one fixed pool with no inputs or controls", () => {
    const standard = withAbilities({ method: "standard-array", base: { con: 15 }, assigned: { con: "standard:0" } });
    const html = narrow(standard);
    expect(html.match(/data-chip="standard:\d"/g)).toHaveLength(6);
    expect(html).not.toContain("dg-pool-chip-input");
    expect(html).not.toContain("dg-pool-controls");
    expect(html).not.toContain("Roll all");
    expect(html.match(/dg-score-tile-cutout/g)).toHaveLength(5);
  });
});

describe("species features staged by character level", () => {
  const BOOK: Element = {
    id: "stage", kind: "sourcebook", name: "Staged Book", source: "stage", abbreviation: "STG",
  } as Element;
  const BREATH: Element = {
    id: "stage:trait:breath", kind: "species-trait", name: "Breath Weapon", source: "stage",
    text: "You exhale destruction.",
  };
  const WINGS: Element = {
    id: "stage:trait:wings", kind: "species-trait", name: "Draconic Flight", source: "stage",
    text: "You sprout wings.",
  };
  const SPECIES: Element = {
    id: "stage:species:dragonborn", kind: "species", name: "Dragonborn", source: "stage",
    levelsBy: "character",
    levels: { "1": { grants: [BREATH.id] }, "5": { grants: [WINGS.id] } },
  };
  const CLASS: Element = {
    id: "stage:class:fighter", kind: "class", name: "Fighter", source: "stage", hitDie: "d10",
  };
  const index = testIndex([BOOK, BREATH, WINGS, SPECIES, CLASS]);
  const at = (levels: number): BuildFile => ({
    kind: "build", schemaVersion: 1, name: "Kriv", level: levels, species: SPECIES.id,
    abilities: { method: "manual", base: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } },
    levels: Array.from({ length: levels }, () => ({ class: CLASS.id, hp: "average" as const })),
  });

  function builderHtml(levels: number): string {
    const store = makeStoreWith(index, at(levels));
    return render(
      createElement(NarrowRoot, {
        store,
        character: store.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS.narrow,
        mode: "builder" as const,
      }),
      store,
    );
  }

  it("shows a trait on the level card that brought it", () => {
    expect(builderHtml(5)).toContain("Draconic Flight");
  });

  it("shows it only as upcoming, under the species, on a character who hasn't got there yet", () => {
    const early = builderHtml(4);
    expect(early).toContain("Breath Weapon");
    expect(early.match(/Draconic Flight/g)).toHaveLength(1);
    expect(early).toMatch(/is-upcoming"><span class="dg-read-main"><span class="dg-read-title">Draconic Flight/);
  });

  it("looks ahead to what has not arrived yet", () => {
    // Planned is collapsed by default, so the look-ahead is tested where its
    // logic lives rather than through the markup.
    const owned = [{ element: SPECIES }];
    const ahead = upcomingStaged(owned, 4, 3);
    expect(ahead.map((c) => c.level)).toEqual([5]);
    expect(ahead[0].owner.name).toBe("Dragonborn");
  });

  it("has nothing left to look ahead to once the last entry is reached", () => {
    expect(upcomingStaged([{ element: SPECIES }], 5, 3)).toEqual([]);
  });

  it("ignores an element that doesn't stage itself", () => {
    const classStaged: Element = { ...SPECIES, id: "stage:other", levelsBy: "class" };
    expect(upcomingStaged([{ element: classStaged }], 1, 3)).toEqual([]);
  });
});

describe("a feature that declares a choice", () => {
  const BOOK: Element = {
    id: "fc", kind: "sourcebook", name: "Feature Choice Book", source: "fc", abbreviation: "FC",
  } as Element;
  const FIRE: Element = { id: "fc:resistance:fire", kind: "damage-resistance", name: "Fire Resistance", source: "fc" };
  const RED: Element = { id: "fc:ancestry:red", kind: "ancestry", name: "Red Dragon", source: "fc", grants: [FIRE.id] };
  const ANCESTRY: Element = {
    id: "fc:trait:ancestry", kind: "species-trait", name: "Draconic Ancestry", source: "fc",
    text: "Choose the kind of dragon.",
    choices: [{ id: "fc:choice:ancestry", name: "Draconic Ancestry", count: 1, from: { ids: [RED.id] } }],
  };
  const SPECIES: Element = { id: "fc:species:dragonborn", kind: "species", name: "Dragonborn", source: "fc", grants: [ANCESTRY.id] };
  const index = testIndex([BOOK, FIRE, RED, ANCESTRY, SPECIES]);
  const build = (choices: Record<string, string[]>): BuildFile => ({
    kind: "build", schemaVersion: 1, name: "Kriv", level: 0, species: SPECIES.id, choices,
    abilities: { method: "manual", base: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } },
    levels: [],
  });

  function builderHtml(choices: Record<string, string[]>): string {
    const store = makeStoreWith(index, build(choices));
    return render(
      createElement(NarrowRoot, {
        store,
        character: store.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS.narrow,
        mode: "builder" as const,
      }),
      store,
    );
  }

  it("is one row, carrying the decision as a control the feature's title already names", () => {
    const html = builderHtml({});
    expect(html).toMatch(/dg-grant-feature has-choice/);
    expect(html).toMatch(/dg-choice-row is-inline is-empty/);
    // Named once, by the feature; the control doesn't repeat it as a label.
    expect(html).toMatch(/is-inline is-empty"><span class="dg-choice-main"><span class="dg-choice-value is-placeholder">Choose/);
  });

  it("shows the pick on the row and what the pick brought under it", () => {
    const html = builderHtml({ "fc:choice:ancestry": [RED.id] });
    expect(html).toMatch(/is-inline"[^>]*>.*Red Dragon/);
    expect(html).toContain("Fire Resistance");
  });
});

describe("a planned level", () => {
  const PALADIN = "srd:class:paladin";
  const twoLevels: BuildFile = {
    ...build,
    levels: build.levels.slice(0, 2),
    level: 2,
    planned: [{ class: PALADIN, classLevel: 3, choices: { "srd:paladin:sacred-oath": ["srd:subclass:oath-of-devotion"] } }],
  };
  const store = makeStore({ build: twoLevels });
  const projection = projectProgression(content, twoLevels, progressionRows(twoLevels, 3), () => "average");
  const card = (classLevel: number): string =>
    render(
      createElement(PlannedCard, {
        store,
        character: store.resolved as ResolvedCharacter,
        classId: PALADIN,
        classLevel,
        projection,
        levelIndex: projection?.indexOf.get(`${PALADIN}#${classLevel}`),
      }),
      store,
    );

  it("is read from the character as if the queue had been taken", () => {
    // Two taken, the queued third, and three more of look-ahead.
    expect(projection?.character.level).toBe(6);
    expect(projection?.indexOf.get(`${PALADIN}#3`)).toBe(2);
    expect(projection?.refAt(2)).toEqual({ class: PALADIN, classLevel: 3 });
    // A level already taken is not the plan's to answer.
    expect(projection?.refAt(1)).toBeUndefined();
  });

  it("shows its features, its choices and what a planned pick brings, as a taken level does", () => {
    const html = card(3);
    expect(html).toContain("Divine Health");
    expect(html).toContain("Sacred Oath");
    expect(html).toContain("Oath of Devotion");
    // The oath's own features hang under the pick, as on a taken level's card.
    expect(html).toMatch(/dg-grants">.*Channel Divinity/);
    expect(html).not.toContain("look ahead");
  });

  it("carries a planned subclass into the levels after it", () => {
    expect(card(5)).toContain("Lesser Restoration");
  });

  it("has nothing to project before a first class", () => {
    const empty = { ...build, levels: [], level: 0 };
    expect(projectProgression(content, empty, progressionRows(empty, 3), () => "average")).toBeUndefined();
  });
});

describe("the source browser and entry wizard", () => {
  const store = makeStore();
  const srdRef = { key: content.origin("srd:species:dwarf")!.key, location: { type: "github" as const, location: "owner/srd", pin: "v1" }, dir: "", sourceId: "srd", name: "SRD" };
  const homebrewRef = { key: "vault:Sources#homebrew", location: { type: "vault" as const, location: "Sources" }, dir: "homebrew", sourceId: "homebrew", name: "Homebrew" };

  it("lists a read-only source's elements with no add/edit controls", () => {
    const html = render(createElement(SourceBrowser, { index: content, source: srdRef, onClose: () => undefined }), store);
    // A page at a time, through the catalog, by name.
    const first = catalog.query({ source: srdRef.key, limit: 1 }).items[0];
    expect(html).toContain(first.name);
    expect(html).toContain("Show more");
    expect(html).toContain("read-only");
    expect(html).not.toContain("Add entry");
  });

  it("filters by kind and by text", () => {
    const html = render(createElement(SourceBrowser, { index: content, source: srdRef, onClose: () => undefined }), store);
    expect(html).toContain("Every kind");
    expect(html).toContain('placeholder="Filter by name or id"');
  });

  it("offers Add entry on a writable source and opens the wizard for a new element", () => {
    const html = render(
      createElement(SourceBrowser, { index: content, source: homebrewRef, startNew: true, onClose: () => undefined }),
      store,
    );
    expect(html).toContain("New entry");
    expect(html).toContain("View raw JSON");
  });

  it("renders the wizard's form fields for a blank new entry", () => {
    const html = render(
      createElement(ContentWizard, { index: content, target: homebrewRef, onSaved: () => undefined, onCancel: () => undefined }),
      store,
    );
    expect(html).toContain("Id");
    expect(html).toContain("Kind");
    expect(html).toContain("Name");
    expect(html).toContain("Source");
    // Nothing filled in yet, so the structural validator flags the missing fields.
    expect(html).toContain("Validation");
  });

  it("validates cleanly editing an existing well-formed element", () => {
    const dwarf = content.get("srd:species:dwarf")!;
    const html = render(
      createElement(ContentWizard, {
        index: content,
        target: homebrewRef,
        initial: dwarf,
        originFile: "content/species/dwarf.json",
        onSaved: () => undefined,
        onCancel: () => undefined,
      }),
      store,
    );
    expect(html).toContain("Edit Dwarf");
    expect(html).toContain("Validates cleanly");
  });
});

describe("a picker over options the character already has", () => {
  const spec = {
    title: "Language",
    options: [
      { id: "a", name: "Common", heldBy: "Dwarf" },
      { id: "b", name: "Elvish" },
    ],
    selected: [],
    count: 2,
    onCommit: () => undefined,
  };

  it("greys out a held option and says where it is from", () => {
    const html = renderToStaticMarkup(createElement(PickerBody, { spec, close: () => undefined }));
    expect(html).toContain("Already from Dwarf");
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(1);
  });

  it("leaves a held option that is already selected takeable", () => {
    const html = renderToStaticMarkup(
      createElement(PickerBody, { spec: { ...spec, selected: ["a"] }, close: () => undefined }),
    );
    expect(html).not.toContain("aria-disabled");
  });
});

describe("the narrow layout's providers", () => {
  // A sheet's body is rendered by SheetHost, so whatever a picker reads from context has
  // to be provided above it. Static markup can't open a sheet, so this checks the nesting.
  it("wraps the sheet host in the features and detail contexts", async () => {
    const { readFileSync } = await import("node:fs");
    const source = readFileSync(join(__dirname, "../src/obsidian/ui/narrow/NarrowRoot.tsx"), "utf8");
    const host = source.indexOf("<SheetHost>");
    expect(host).toBeGreaterThan(-1);
    expect(source.indexOf("<FeaturesContext.Provider")).toBeLessThan(host);
    expect(source.indexOf("<DetailContext.Provider")).toBeLessThan(host);
  });

  it("keeps pickers in the sheet, not inline", () => {
    expect(NARROW_FEATURES.inlinePicker).toBe(false);
    expect(NARROW_FEATURES.liveCommit).toBe(true);
  });
});

describe("inventory editing on the sheet", () => {
  const withGear = (): CharacterStore =>
    makeStore({
      inventory: {
        kind: "inventory",
        schemaVersion: 1,
        items: [
          { uid: "a", id: "srd:item:backpack" },
          { uid: "b", id: "srd:item:chain-mail", origin: { element: "srd:class:paladin", choice: "x" } },
        ],
        currency: { gp: 15 },
      },
    });

  it("narrow: adds and edits coins, and says where starting equipment came from in its details only", () => {
    const store = withGear();
    const html = render(
      createElement(NarrowRoot, {
        store,
        character: store.resolved as ResolvedCharacter,
        settings: DEFAULT_SETTINGS.narrow,
        mode: "sheet" as const,
      }),
      store,
    );
    expect(html).toContain("Add items");
    expect(html).not.toContain("+ Custom Item");
    expect(html).not.toContain("dg-inv-origin");
    expect(html).toContain('value="15"');
    const detail = (uid: string) => render(createElement(ItemDetail, { store, uid, close: () => {} }), store);
    expect(detail("b")).toContain("Starting equipment from Paladin");
    expect(detail("a")).not.toContain("dg-inv-origin");
  });

  it("desktop: has the add buttons and no longer sends the player to the builder", () => {
    for (const store of [withGear(), makeStore({ inventory: { kind: "inventory", schemaVersion: 1, items: [] } })]) {
      const html = render(
        createElement(InventoryPanel, { store, character: store.resolved as ResolvedCharacter }),
        store,
      );
      expect(html).toContain("Add items");
      expect(html).not.toContain("+ Custom Item");
      expect(html).not.toContain("builder");
    }
  });
});

describe("custom items", () => {
  const store = makeStore({
    inventory: {
      kind: "inventory",
      schemaVersion: 1,
      items: [
        { uid: "m", item: { id: "custom:item:sun-ab12", kind: "item", name: "Sunblade", source: "custom", itemType: "weapon", weapon: { damage: "1d8" } } },
        { uid: "p", id: "srd:item:backpack" },
      ],
    },
  });

  it("opens on a menu of every basic type, copying an existing item and a blank one", () => {
    const html = render(createElement(CustomItemFlow, { store, close: () => {} }), store);
    for (const label of ["Weapon", "Armour", "Shield", "Tool", "Consumable", "Magic item", "Gear", "Copy an existing item", "Blank item"])
      expect(html).toContain(label);
  });

  it("edits a custom item in the same form, prefilled", () => {
    const html = render(createElement(CustomItemFlow, { store, close: () => {}, edit: "m" }), store);
    expect(html).toContain('value="Sunblade"');
    expect(html).toContain("Damage dice");
    expect(html).toContain(">Save<");
  });

  it("offers Edit on a custom entry only", () => {
    const detail = (uid: string) => render(createElement(ItemDetail, { store, uid, close: () => {} }), store);
    expect(detail("m")).toContain(">Edit<");
    expect(detail("p")).not.toContain(">Edit<");
  });
});

describe("starting equipment in the builder", () => {
  const EQ = "srd:paladin:starting-equipment";
  const staged = (choices: Record<string, string[]>): CharacterStore =>
    makeStoreWith(content, {
      ...build,
      starting: { items: {}, gold: {}, currency: {}, claimed: ["srd:class:paladin", "srd:background:acolyte"] },
      levels: [{ ...build.levels[0], choices: { ...build.levels[0].choices, [EQ]: [], ...choices } }, ...build.levels.slice(1)],
    });

  it("has a card for the class and one for the background, with the kit chosen as a selector", () => {
    const store = staged({ [EQ]: ["srd:paladin:kit"] });
    const html = render(createElement(StartingEquipment, { store, character: store.resolved as ResolvedCharacter }), store);
    expect(html).toContain("Starting equipment");
    expect(html).toContain("<h5>Paladin</h5>");
    expect(html).toContain("<h5>Acolyte</h5>");
    expect(html).toContain("A martial weapon and a shield");
    expect(html).toContain('aria-pressed="true"');
  });

  it("ends each card with an Add button until the source has been added", () => {
    const store = staged({ [EQ]: ["srd:paladin:kit"] });
    const html = render(createElement(StartingEquipment, { store, character: store.resolved as ResolvedCharacter }), store);
    expect(html).not.toContain("dg-starting-head");
    expect(html).not.toContain("dg-starting-add");
    const open = makeStoreWith(content, { ...store.data.build!, starting: undefined });
    const bare = render(createElement(StartingEquipment, { store: open, character: open.resolved as ResolvedCharacter }), open);
    expect(bare.match(/dg-starting-add/g)).toHaveLength(2);
  });

  it("asks for X only once the gold option is chosen", () => {
    const kit = staged({ [EQ]: ["srd:paladin:kit"] });
    expect(render(createElement(StartingEquipment, { store: kit, character: kit.resolved as ResolvedCharacter }), kit)).not.toContain("dg-rolled");
    const gold = staged({ [EQ]: ["srd:paladin:gold"] });
    const html = render(createElement(StartingEquipment, { store: gold, character: gold.resolved as ResolvedCharacter }), gold);
    expect(html).toContain("dg-rolled");
    expect(html).toContain("5d4");
  });

  it("puts typed gold in the purse as the build is written, and takes it back out", () => {
    const store = staged({ [EQ]: ["srd:paladin:gold"] });
    store.mutateBuild((b) => b);
    const before = store.data.inventory?.currency?.gp ?? 0;
    store.mutateBuild((b) => ({ ...b, starting: { ...b.starting!, gold: { "srd:paladin:gold": { x: 12 } } } }));
    expect(store.data.inventory?.currency?.gp).toBe(before + 120);
    store.mutateBuild((b) => ({ ...b, levels: [{ ...b.levels[0], choices: { ...b.levels[0].choices, [EQ]: [] } }] }));
    expect(store.data.inventory?.currency?.gp).toBe(before);
  });
});

describe("the rolled field", () => {
  it("takes a value the dice cannot roll, and says so", () => {
    const html = (value?: number) => renderToStaticMarkup(createElement(RolledField, { dice: "5d4", value, onChange: () => {}, label: "Starting gold" }));
    expect(html(12)).not.toContain("outside");
    expect(html(40)).toContain("5d4 rolls 5–20; 40 is outside that.");
    expect(html(12)).toContain('value="12"');
  });
});

describe("the spell picker", () => {
  const store = makeStore();
  const html = render(createElement(SpellPickerSheet, { store, classId: "srd:class:paladin", close: () => {} }), store);

  it("heads the list with what the class may still take", () => {
    expect(html).toContain("Preparing for");
    expect(html).toContain("Paladin 5");
    expect(html).toContain("Castable now");
    expect(html).toContain("Extra spells");
  });

  it("toggles a held spell both ways, like equipping", () => {
    // Bless is prepared: its button is pressed and says so.
    expect(html).toMatch(/aria-pressed="true"[^>]*>.*?Prepared<\/span><span class="dg-sr-only"> Bless/);
    expect(html).toContain(">Prepare</span>");
  });

  it("gives each row its level and an icon", () => {
    expect(html).toContain("dg-fp-icon");
    expect(html).toContain("dg-sp-glance-level");
  });
});

describe("the builder's Spells section", () => {
  const store = makeStore();
  const html = render(createElement(SpellsSection, { store, character: store.resolved! }), store);

  it("heads the class's spells with its card: DC, attack and counts", () => {
    expect(html).toContain("dg-spc-head");
    expect(html).toContain("Save DC");
    expect(html).toContain("Prepare spells");
  });

  it("groups the spells by level", () => {
    expect(html).toContain("dg-spell-group-head");
    expect(html).toContain("Bless");
  });
});

describe("the sheet's Spells tab", () => {
  const store = makeStore();
  const html = render(createElement(SheetSpells, { store, character: store.resolved! }), store);

  it("folds what is not prepared away, offering no cast for it", () => {
    // Shield of Faith is in the file but not prepared: it is behind the fold, so not on the page.
    expect(html).toContain("Not prepared");
    expect(html).not.toContain("Shield of Faith");
    expect(html).toContain("Bless");
  });

  it("counts what is prepared, as a way into preparing", () => {
    expect(html).toContain("dg-sp-prepare");
    expect(html).toMatch(/2 of \d+/);
  });

  it("heads each level with its own slots", () => {
    expect(html).toMatch(/dg-spell-group-head[^]*?dg-spell-group-slots/);
  });
});
