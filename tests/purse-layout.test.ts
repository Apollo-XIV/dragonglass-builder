import { describe, expect, it } from "vitest";
import { layoutPills, pillWidth, type PillSize } from "../src/obsidian/ui/purse-layout";

// Roughly the real thing: a pill is 50px with no characters and each character adds 8px.
const GAP = 8;
const pills = (counts: Record<string, number>): PillSize[] =>
  Object.entries(counts).map(([key, n]) => ({ key, width: pillWidth(n ? n.toLocaleString("en").length : 1, 50, 8), empty: !n }));
const five = (counts: Partial<Record<string, number>> = {}): PillSize[] =>
  pills({ pp: 0, gp: 0, ep: 0, sp: 0, cp: 0, ...counts });

describe("the coin pills' layout", () => {
  it("keeps everything on one row when it fits", () => {
    expect(layoutPills(five(), 1000, GAP)).toEqual([["pp", "gp", "ep", "sp", "cp"]]);
  });

  it("lets an empty electrum give way first", () => {
    // Five 58px pills and four gaps are 322px; four are 256px.
    expect(layoutPills(five(), 300, GAP)).toEqual([["pp", "gp", "sp", "cp"]]);
  });

  it("then platinum, then copper, and stops once the rest fit", () => {
    expect(layoutPills(five(), 240, GAP)).toEqual([["gp", "sp", "cp"]]);
    expect(layoutPills(five(), 130, GAP)).toEqual([["gp", "sp"]]);
  });

  it("never lets a pill holding coins give way", () => {
    expect(layoutPills(five({ ep: 3, pp: 1 }), 270, GAP)).toEqual([["pp", "gp", "ep", "sp"]]);
    // Copper holds some, so silver goes after platinum's turn is skipped.
    expect(layoutPills(five({ pp: 1, cp: 4 }), 200, GAP)).toEqual([["pp", "gp", "cp"]]);
  });

  it("keeps the last pill of an empty purse", () => {
    expect(layoutPills(five(), 40, GAP)).toEqual([["gp"]]);
  });

  it("wraps what holds coins into even rows", () => {
    // 5P, 5,555G, 9C: 58, 90 and 58px, which need 222px on one row.
    expect(layoutPills(five({ pp: 5, gp: 5555, cp: 9 }), 200, GAP)).toEqual([["pp", "gp"], ["cp"]]);
    // Four that hold coins in 260px: 2/2, never 3/1.
    expect(layoutPills(five({ pp: 5, gp: 5555, sp: 12, cp: 9 }), 260, GAP)).toEqual([
      ["pp", "gp"],
      ["sp", "cp"],
    ]);
  });

  it("wraps five as 3/2 rather than 4/1", () => {
    // 66 each: four on a row is 288px, three 214px.
    const all = five({ pp: 11, gp: 22, ep: 33, sp: 44, cp: 55 });
    expect(layoutPills(all, 300, GAP)).toEqual([
      ["pp", "gp", "ep"],
      ["sp", "cp"],
    ]);
  });

  it("among even splits, takes the narrower widest row, then the fuller top", () => {
    // 1,000,000P is 122px. 3/2 puts it with two others (246px); 2/3 is 188 over 214px.
    const wide = five({ pp: 1_000_000, gp: 1, ep: 1, sp: 1, cp: 1 });
    expect(layoutPills(wide, 260, GAP)).toEqual([
      ["pp", "gp"],
      ["ep", "sp", "cp"],
    ]);
    // Equal pills: 3/2 and 2/3 are as wide, and the top takes the extra one.
    expect(layoutPills(five({ pp: 1, gp: 1, ep: 1, sp: 1, cp: 1 }), 260, GAP)).toEqual([
      ["pp", "gp", "ep"],
      ["sp", "cp"],
    ]);
  });

  it("puts one pill a row, without throwing, when even one doesn't fit", () => {
    expect(layoutPills(five({ pp: 1, gp: 2, sp: 3 }), 10, GAP)).toEqual([["pp"], ["gp"], ["sp"]]);
    expect(layoutPills([], 10, GAP)).toEqual([]);
  });
});
