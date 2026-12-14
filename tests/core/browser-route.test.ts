/** The content browser's route stack: push, replace and pop, selection, search, `openContentBrowser`'s targets, saving. */

import { describe, expect, it } from "vitest";
import {
  LANDING,
  canPop,
  initialStack,
  pop,
  push,
  replace,
  restoreStack,
  select,
  selectedOf,
  serialiseStack,
  setSearch,
  stackFor,
  top,
  withScroll,
  type EntityKind,
  type ResultsRoute,
  type RouteStack,
} from "../../src/core/browser/route";

const spells: ResultsRoute = { type: "results", target: { category: "spells" }, text: "" };
const feats: ResultsRoute = { type: "results", target: { category: "feats" }, text: "" };

describe("the route stack", () => {
  it("starts on the landing, which back never leaves and replace never takes", () => {
    const stack = initialStack();
    expect(top(stack)).toEqual(LANDING);
    expect(canPop(stack)).toBe(false);
    expect(pop(stack)).toBe(stack);
    expect(replace(stack, spells)).toEqual([LANDING, spells]);
  });

  it("pushes a page over the last, remembering how far that one was scrolled, and pops back to it", () => {
    let stack: RouteStack = push(initialStack(), { type: "kinds" });
    stack = push(withScroll(stack, 300), { type: "results", target: { kind: "language" }, text: "" });
    expect(top(pop(stack))).toEqual({ type: "kinds", scroll: 300 });
    expect(top(pop(pop(stack)))).toEqual(LANDING);
  });

  it("switches category in place, so back goes to the landing rather than through every category", () => {
    let stack = push(initialStack(), spells);
    stack = replace(stack, feats);
    stack = replace(stack, { type: "kinds" });
    expect(stack).toEqual([LANDING, { type: "kinds" }]);
    expect(pop(stack)).toEqual([LANDING]);
  });

  it("keeps the selection on the list, so coming back restores it", () => {
    let stack = select(push(initialStack(), spells), "srd:spell:fireball");
    expect(selectedOf(top(stack))).toBe("srd:spell:fireball");
    stack = push(withScroll(stack, 900), { type: "search", text: "aura" });
    expect(top(pop(stack))).toEqual({ ...spells, selected: "srd:spell:fireball", scroll: 900 });
    expect(selectedOf(top(select(pop(stack), undefined)))).toBeUndefined();
    // The landing and the kinds list have nothing to select.
    expect(select(initialStack(), "x")).toEqual(initialStack());
  });

  it("pushes the first search, replaces it after, and pops when the text is cleared", () => {
    const from = push(initialStack(), spells);
    let stack = setSearch(from, "a");
    expect(stack).toEqual([LANDING, spells, { type: "search", text: "a" }]);
    stack = setSearch(stack, "aura");
    expect(stack).toEqual([LANDING, spells, { type: "search", text: "aura" }]);
    expect(setSearch(stack, "aura")).toBe(stack);
    expect(setSearch(stack, "")).toEqual(from);
    expect(setSearch(from, "")).toBe(from);
  });
});

describe("where openContentBrowser lands", () => {
  const kindOf: EntityKind = (id) =>
    id.includes(":spell:") ? { kind: "spell", browsable: true } : id.includes(":devotion:") ? { kind: "subclass-feature", browsable: false } : undefined;

  it("selects an entity in its kind's list, or in a search for its id when the kind has no list", () => {
    expect(stackFor({ entity: "srd:spell:fireball" }, kindOf).stack).toEqual([
      LANDING,
      { type: "results", target: { kind: "spell" }, text: "", selected: "srd:spell:fireball" },
    ]);
    expect(stackFor({ entity: "srd:devotion:aura" }, kindOf).stack).toEqual([
      LANDING,
      { type: "search", text: "srd:devotion:aura", selected: "srd:devotion:aura" },
    ]);
    expect(stackFor({ entity: "nowhere" }, kindOf).stack[1]).toMatchObject({ type: "search", selected: "nowhere" });
  });

  it("opens a kind's list with the sourcebook and text applied", () => {
    expect(stackFor({ kind: "spell" }, kindOf).stack).toEqual([LANDING, { type: "results", target: { kind: "spell" }, text: "" }]);
    expect(stackFor({ kind: "spell", sourcebook: "srd", text: "fire" }, kindOf).stack).toEqual([
      LANDING,
      { type: "results", target: { kind: "spell" }, text: "fire", sourcebook: "srd" },
    ]);
  });

  it("searches for text alone, and lands for a sourcebook alone (saying it has no page) or nothing", () => {
    expect(stackFor({ text: "fire" }, kindOf)).toEqual({ stack: [LANDING, { type: "search", text: "fire" }] });
    expect(stackFor({ sourcebook: "srd" }, kindOf)).toEqual({ stack: [LANDING], unsupported: "sourcebook" });
    expect(stackFor({}, kindOf)).toEqual({ stack: [LANDING] });
  });
});

describe("saving the stack", () => {
  it("round-trips through JSON, selection included", () => {
    const stack: RouteStack = [
      LANDING,
      { type: "kinds", scroll: 40 },
      { type: "results", target: { kind: "subclass-feature" }, kind: "x", source: "vault:S#s", sourcebook: "srd", text: "aura", shown: 100, selected: "a:b:c", scroll: 1200 },
      { type: "search", text: "aura", selected: "srd:paladin:aura" },
    ];
    expect(restoreStack(JSON.parse(JSON.stringify(serialiseStack(stack))))).toEqual(stack);
  });

  it("drops what it can't read and keeps the landing at the bottom", () => {
    expect(restoreStack(undefined)).toEqual([LANDING]);
    expect(restoreStack("nonsense")).toEqual([LANDING]);
    expect(restoreStack([])).toEqual([LANDING]);
    expect(
      restoreStack([
        { type: "entity", id: "a" },
        { type: "results", target: { category: "nope" }, text: "" },
        { type: "results", target: { category: "feats" } },
        { type: "landing" },
        { type: "search", text: "" },
        { type: "kinds" },
      ]),
    ).toEqual([LANDING, { type: "results", target: { category: "feats" }, text: "" }, { type: "kinds" }]);
  });
});
