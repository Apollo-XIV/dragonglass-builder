/**
 * An origin's ability score increases and the optional rule that reassigns them
 * (`core/resolver/origin-asi.ts`). Both readings stay declared, one of them parked,
 * so the rule can be switched either way without costing a pick.
 */

import { describe, expect, it } from "vitest";
import { collect } from "../src/core/resolver/collect";
import { diffBuilds } from "../src/core/resolver/diff";
import { choicesIn, originChildren } from "../src/core/resolver/grant-tree";
import { reassignChoiceId } from "../src/core/resolver/origin-asi";
import { resolve } from "../src/core/resolver/resolve";
import { commitChange, inactivePicks, liveChoiceIds, previewChange } from "../src/core/resolver/validity";
import { ABILITIES, type Ability, type BuildFile, type Element } from "../src/core/types";
import { build, srdIndex, testIndex } from "./helpers";

const point = (ability: Ability, name: string): Element => ({
  id: `test:ability-point:${ability}`,
  kind: "ability-point",
  name: `${name} +1`,
  source: "test",
  ability,
  modifiers: [{ target: `abilities.${ability}.score`, op: "add", value: 1 }],
});

const POINTS = [
  point("str", "Strength"),
  point("dex", "Dexterity"),
  point("con", "Constitution"),
  point("int", "Intelligence"),
  point("wis", "Wisdom"),
  point("cha", "Charisma"),
];

const content = testIndex([
  ...POINTS,
  {
    id: "test:species:dwarf",
    kind: "species",
    name: "Dwarf",
    source: "test",
    modifiers: [
      { target: "abilities.con.score", op: "add", value: 2 },
      { target: "speed.walk", op: "base", value: 25 },
    ],
    choices: [{ id: "test:species:dwarf:subrace", name: "Subrace", count: 1, from: { kind: "subspecies" } }],
  },
  {
    id: "test:subspecies:hill",
    kind: "subspecies",
    name: "Hill Dwarf",
    source: "test",
    modifiers: [{ target: "abilities.wis.score", op: "add", value: 1 }],
  },
  {
    id: "test:species:elf",
    kind: "species",
    name: "Elf",
    source: "test",
    modifiers: [{ target: "abilities.dex.score", op: "add", value: 2 }],
  },
  {
    id: "test:background:acolyte",
    kind: "background",
    name: "Acolyte",
    source: "test",
    grants: ["test:feat:keen"],
    choices: [
      {
        id: "test:background:acolyte:abilities",
        name: "Ability Score Increase",
        count: 3,
        repeatable: true,
        maxPer: 2,
        from: { ids: ["test:ability-point:int", "test:ability-point:wis", "test:ability-point:cha"] },
      },
    ],
  },
  // A feat's own increase is the feat's, not the origin's, wherever the feat came from.
  {
    id: "test:feat:keen",
    kind: "feat",
    name: "Keen Mind",
    source: "test",
    choices: [{ id: "test:feat:keen:ability", name: "Ability", count: 1, from: { kind: "ability-point" } }],
  },
]);

const dwarf = (partial: Partial<BuildFile> = {}): BuildFile =>
  build({
    species: "test:species:dwarf",
    choices: { "test:species:dwarf:subrace": ["test:subspecies:hill"] },
    ...partial,
  });

const scoresOf = (b: BuildFile): Record<Ability, number> => {
  const character = resolve({ content, build: b });
  return Object.fromEntries(ABILITIES.map((a) => [a, character.abilities[a].score.value])) as Record<Ability, number>;
};

const REASSIGN = reassignChoiceId("test:species:dwarf");
const pts = (...abilities: Ability[]): string[] => abilities.map((a) => `test:ability-point:${a}`);

describe("an origin's increases", () => {
  it("are tallied across the species and its subspecies, with the points as they stand to start from", () => {
    const [asi] = collect(content, dwarf()).originAsi;
    expect(asi).toMatchObject({
      owner: "test:species:dwarf",
      reassigned: false,
      fixed: [
        { ability: "con", amount: 2, from: "test:species:dwarf" },
        { ability: "wis", amount: 1, from: "test:subspecies:hill" },
      ],
      points: 3,
      maxPer: 2,
      choice: REASSIGN,
      seed: pts("con", "con", "wis"),
    });
    expect(scoresOf(dwarf())).toMatchObject({ con: 12, wis: 11 });
  });

  it("count a choice of points, but not a feat's", () => {
    const b = build({
      background: "test:background:acolyte",
      choices: { "test:background:acolyte:abilities": pts("wis", "wis", "int") },
    });
    const [asi] = collect(content, b).originAsi;
    expect(asi).toMatchObject({ choices: ["test:background:acolyte:abilities"], points: 3, maxPer: 2, fixed: [] });
    expect(asi.seed).toEqual(pts("wis", "wis", "int"));
  });

  it("are absent for an origin with none", () => {
    expect(collect(content, build({})).originAsi).toEqual([]);
  });

  it("park the reassigning choice while the rule is off, so it is live but asks nothing", () => {
    const b = dwarf();
    expect(resolve({ content, build: b }).pendingChoices.map((c) => c.id)).not.toContain(REASSIGN);
    expect(liveChoiceIds(content, b)).toContain(REASSIGN);
  });
});

describe("reassigned", () => {
  const reassigned = dwarf({
    reassignedAbilities: ["test:species:dwarf"],
    choices: { "test:species:dwarf:subrace": ["test:subspecies:hill"], [REASSIGN]: pts("str", "str", "dex") },
  });

  it("puts the points where they were chosen instead, and leaves the species' other parts alone", () => {
    const character = resolve({ content, build: reassigned });
    expect(scoresOf(reassigned)).toEqual({ str: 12, dex: 11, con: 10, int: 10, wis: 10, cha: 10 });
    expect(character.speed.walk.value).toBe(25);
  });

  it("asks for the same budget among every ability, in the order a sheet prints them", () => {
    const choice = resolve({ content, build: reassigned }).pendingChoices.find((c) => c.id === REASSIGN)!;
    expect(choice).toMatchObject({ count: 3, complete: true, source: "test:species:dwarf" });
    expect(choice.definition).toMatchObject({ repeatable: true, maxPer: 2 });
    expect(choice.options.map((o) => o.id)).toEqual(pts(...ABILITIES));
  });

  it("parks the content's own choice of points, keeping its picks without calling them inactive", () => {
    const b = build({
      background: "test:background:acolyte",
      reassignedAbilities: ["test:background:acolyte"],
      choices: {
        "test:background:acolyte:abilities": pts("wis", "wis", "int"),
        [reassignChoiceId("test:background:acolyte")]: pts("str", "str", "con"),
      },
    });
    const character = resolve({ content, build: b });
    expect(character.pendingChoices.map((c) => c.id)).not.toContain("test:background:acolyte:abilities");
    expect(character.pendingChoices.map((c) => c.id)).toContain("test:feat:keen:ability");
    expect(inactivePicks(content, b)).toEqual([]);
    expect(scoresOf(b)).toMatchObject({ str: 12, con: 11, wis: 10, int: 10 });
  });
});

describe("switching the rule", () => {
  const on = { type: "reassign-abilities", owner: "test:species:dwarf", on: true, seed: pts("con", "con", "wis") } as const;

  it("costs nothing either way", () => {
    expect(previewChange(content, dwarf(), on)).toEqual({ invalidated: [], removed: [] });
    const next = commitChange(content, dwarf(), on).build;
    expect(previewChange(content, next, { type: "reassign-abilities", owner: "test:species:dwarf", on: false })).toEqual({
      invalidated: [],
      removed: [],
    });
  });

  it("on, starts from the points as they stand, so no score moves", () => {
    const next = commitChange(content, dwarf(), on).build;
    expect(next.reassignedAbilities).toEqual(["test:species:dwarf"]);
    expect(next.choices?.[REASSIGN]).toEqual(pts("con", "con", "wis"));
    expect(scoresOf(next)).toEqual(scoresOf(dwarf()));
  });

  it("off and on again, finds the reassigned points where they were left", () => {
    const moved = dwarf({
      reassignedAbilities: ["test:species:dwarf"],
      choices: { "test:species:dwarf:subrace": ["test:subspecies:hill"], [REASSIGN]: pts("str", "str", "dex") },
    });
    const off = commitChange(content, moved, { type: "reassign-abilities", owner: "test:species:dwarf", on: false }).build;
    expect(off.reassignedAbilities).toBeUndefined();
    expect(scoresOf(off)).toMatchObject({ con: 12, wis: 11, str: 10 });
    const back = commitChange(content, off, on).build;
    expect(back.choices?.[REASSIGN]).toEqual(pts("str", "str", "dex"));
  });

  it("goes with a species that is replaced, and its picks with it", () => {
    const moved = dwarf({
      reassignedAbilities: ["test:species:dwarf"],
      choices: { [REASSIGN]: pts("str", "str") },
    });
    const { build: next, report } = commitChange(content, moved, { type: "species", id: "test:species:elf" });
    expect(next.reassignedAbilities).toBeUndefined();
    expect(next.choices?.[REASSIGN]).toBeUndefined();
    expect(report.removed.map((p) => p.name)).toContain("Ability Score Increase");
  });

  it("is said in the save's change list", () => {
    const next = commitChange(content, dwarf(), on).build;
    const nameOf = (id: string): string => content.get(id)?.name ?? id;
    expect(diffBuilds(dwarf(), next, nameOf).lines).toEqual([
      "Dwarf ability increases: standard → reassigned",
      "Ability Score Increase (Dwarf, reassigned): nothing → Constitution +1, Constitution +1, Wisdom +1",
    ]);
  });
});

describe("the origin's tree", () => {
  it("is headed by the increases, which take the choices that place points out of the rows below", () => {
    const b = build({
      background: "test:background:acolyte",
      choices: { "test:background:acolyte:abilities": pts("wis", "wis", "int") },
    });
    const character = resolve({ content, build: b });
    const nodes = originChildren(character, "test:background:acolyte", (id) => content.get(id));
    expect(nodes[0]).toMatchObject({ type: "asi", asi: { owner: "test:background:acolyte" } });
    expect(nodes[0].type === "asi" && nodes[0].choices.map((c) => c.id)).toEqual(["test:background:acolyte:abilities"]);
    // Placed once: by the increases' row, not again as a row of its own.
    expect(choicesIn(nodes).filter((c) => c.id === "test:background:acolyte:abilities")).toHaveLength(1);
    expect(choicesIn(nodes.slice(1)).map((c) => c.id)).toEqual(["test:feat:keen:ability"]);
  });
});

describe("the SRD slice", () => {
  it("reassigns a dwarf's increase into its own source's ability points", () => {
    const index = srdIndex();
    const b = build({ species: "srd:species:dwarf", reassignedAbilities: ["srd:species:dwarf"] });
    const choice = resolve({ content: index, build: b }).pendingChoices.find((c) => c.id === reassignChoiceId("srd:species:dwarf"));
    expect(choice?.options.map((o) => o.name)).toEqual([
      "Strength +1",
      "Dexterity +1",
      "Constitution +1",
      "Intelligence +1",
      "Wisdom +1",
      "Charisma +1",
    ]);
    expect(choice?.count).toBe(2);
  });
});
