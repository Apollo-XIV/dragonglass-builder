import { describe, expect, it } from "vitest";
import { inventoryTree } from "../src/core/inventory-tree";
import { resolve } from "../src/core/resolver/resolve";
import type { ResolvedItem } from "../src/core/resolver/resolved";
import type { Element, InventoryEntry } from "../src/core/types";
import { TEST_BOOK, build, testIndex } from "./helpers";

const item = (uid: string, container?: string, weight = 1, quantity = 1): ResolvedItem =>
  ({ entry: { uid, id: `i:${uid}`, ...(container ? { container } : {}) }, weight, quantity, name: uid }) as ResolvedItem;
const shape = (nodes: ReturnType<typeof inventoryTree>): unknown =>
  nodes.map((n) => (n.children.length ? [n.item.entry.uid, shape(n.children)] : n.item.entry.uid));

describe("inventoryTree", () => {
  it("puts each bag's contents under it, and weighs them all the way down", () => {
    const tree = inventoryTree([item("pack"), item("rope", "pack", 10), item("pouch", "pack"), item("coin", "pouch", 0.5, 4), item("mail")]);
    expect(shape(tree)).toEqual([["pack", ["rope", ["pouch", ["coin"]]]], "mail"]);
    expect(tree[0]).toMatchObject({ held: 3, heldWeight: 13 });
  });

  it("lists an entry whose holder is gone, or that holds itself, as loose", () => {
    expect(shape(inventoryTree([item("rope", "gone"), item("a", "b"), item("b", "a")]))).toEqual(["rope", "a", "b"]);
  });
});

describe("a pack's weight", () => {
  const items: Element[] = [
    { id: "t:pack", kind: "item", name: "Pack", source: "test", weight: 24, contents: [{ item: "t:rope" }, { item: "t:torch", quantity: 10 }] },
    { id: "t:rope", kind: "item", name: "Rope", source: "test", weight: 10 },
    { id: "t:torch", kind: "item", name: "Torch", source: "test", weight: 1 },
  ] as Element[];
  const run = (entries: InventoryEntry[]) =>
    resolve({ content: testIndex([TEST_BOOK, ...items]), build: build(), inventory: { kind: "inventory", schemaVersion: 1, items: entries } });

  it("is the empty bag once its contents are unpacked into it, so nothing is weighed twice", () => {
    const r = run([{ uid: "p", id: "t:pack" }, { uid: "r", id: "t:rope", container: "p" }, { uid: "t", id: "t:torch", quantity: 10, container: "p" }]);
    expect(r.inventory[0].weight).toBe(4);
    expect(r.carried.weight).toBe(24);
  });

  it("is the full pack when it holds nothing", () => {
    expect(run([{ uid: "p", id: "t:pack" }]).carried.weight).toBe(24);
  });
});

describe("nameAside", () => {
  it("splits a phrase off a name, and leaves a qualifier in it", async () => {
    const { nameAside } = await import("../src/core/display");
    expect(nameAside("holy symbol (a gift to you when you entered the priesthood)")).toEqual({
      name: "holy symbol",
      aside: "A gift to you when you entered the priesthood",
    });
    expect(nameAside("Rations (1 day)")).toEqual({ name: "Rations (1 day)" });
    expect(nameAside("Arrows (20)")).toEqual({ name: "Arrows (20)" });
  });
});
