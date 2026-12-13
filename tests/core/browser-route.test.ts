/** The content browser's route stack: push and pop, the landing's search, `openContentBrowser`'s targets, saving. */

import { describe, expect, it } from "vitest";
import {
  LANDING,
  canPop,
  initialStack,
  pop,
  push,
  replaceTop,
  restoreStack,
  serialiseStack,
  setSearch,
  stackFor,
  top,
  withScroll,
  type ResultsRoute,
  type RouteStack,
} from "../../src/core/browser/route";

const spells: ResultsRoute = { type: "results", target: { category: "spells" }, text: "" };

describe("the route stack", () => {
  it("starts on the landing, which back never leaves", () => {
    const stack = initialStack();
    expect(top(stack)).toEqual(LANDING);
    expect(canPop(stack)).toBe(false);
    expect(pop(stack)).toBe(stack);
  });

  it("pushes a page over the last, remembering how far that one was scrolled, and pops back to it", () => {
    let stack: RouteStack = push(withScroll(initialStack(), 0), spells);
    stack = replaceTop(stack, { ...spells, kind: "spell", source: "vault:S#s", text: "fire" });
    stack = push(withScroll(stack, 420), { type: "entity", id: "srd:spell:fireball" });
    expect(stack.map((r) => r.type)).toEqual(["landing", "results", "entity"]);
    const back = pop(stack);
    expect(top(back)).toEqual({ ...spells, kind: "spell", source: "vault:S#s", text: "fire", scroll: 420 });
    expect(top(pop(back))).toEqual(LANDING);
  });

  it("turns the landing into a search while its box has text, and back when it is cleared", () => {
    let stack = setSearch(initialStack(), "aura");
    expect(stack).toEqual([{ type: "search", text: "aura" }]);
    stack = setSearch(stack, "aura of");
    expect(stack).toEqual([{ type: "search", text: "aura of" }]);
    expect(setSearch(stack, "aura of")).toBe(stack);
    expect(setSearch(stack, "")).toEqual([LANDING]);
    // The box is only on the bottom page.
    const deeper = push(stack, spells);
    expect(setSearch(deeper, "x")).toBe(deeper);
  });
});

describe("where openContentBrowser lands", () => {
  it("opens an entity over the landing", () => {
    expect(stackFor({ entity: "srd:spell:fireball" })).toEqual({ stack: [LANDING, { type: "entity", id: "srd:spell:fireball" }] });
  });

  it("opens a kind's results with the sourcebook and text applied", () => {
    expect(stackFor({ kind: "spell" }).stack).toEqual([LANDING, { type: "results", target: { kind: "spell" }, text: "" }]);
    expect(stackFor({ kind: "spell", sourcebook: "srd", text: "fire" }).stack).toEqual([
      LANDING,
      { type: "results", target: { kind: "spell" }, text: "fire", sourcebook: "srd" },
    ]);
  });

  it("searches for text alone, and lands for a sourcebook alone (saying it has no page) or nothing", () => {
    expect(stackFor({ text: "fire" })).toEqual({ stack: [{ type: "search", text: "fire" }] });
    expect(stackFor({ sourcebook: "srd" })).toEqual({ stack: [LANDING], unsupported: "sourcebook" });
    expect(stackFor({})).toEqual({ stack: [LANDING] });
  });
});

describe("saving the stack", () => {
  it("round-trips through JSON", () => {
    const stack: RouteStack = [
      { type: "search", text: "aura", scroll: 30 },
      { type: "results", target: { kind: "subclass-feature" }, kind: "x", source: "vault:S#s", sourcebook: "srd", text: "aura", shown: 100, scroll: 1200 },
      { type: "entity", id: "srd:paladin:aura-of-protection" },
    ];
    const saved = JSON.parse(JSON.stringify(serialiseStack(stack)));
    expect(restoreStack(saved)).toEqual(stack);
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
        { type: "entity" },
        { type: "search", text: "" },
      ]),
    ).toEqual([LANDING, { type: "entity", id: "a" }, { type: "results", target: { category: "feats" }, text: "" }]);
    expect(restoreStack([{ type: "search", text: "" }])).toEqual([LANDING]);
  });
});
