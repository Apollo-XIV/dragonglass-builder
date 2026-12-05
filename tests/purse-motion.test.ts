import { describe, expect, it } from "vitest";
import { GROW_MS, SETTLE_MS, confirmPlan, easeOut, easeOutInverse, edgePassesAt, reelDuration } from "../src/obsidian/ui/purse-motion";

describe("the purse's timings", () => {
  it("rolls for longer by the logarithm of the change, within bounds", () => {
    expect(reelDuration(1)).toBe(400);
    expect(reelDuration(10_000)).toBe(1280);
    expect(reelDuration(100_000)).toBe(1500);
    expect(reelDuration(1_000_000)).toBe(1600);
    expect(reelDuration(-10_000)).toBe(1280);
    expect(reelDuration(0)).toBe(0);
  });

  it("inverts the field's easing", () => {
    for (const t of [0, 0.2, 0.5, 0.9, 1]) expect(easeOutInverse(easeOut(t))).toBeCloseTo(t, 6);
  });

  it("finds when the closing edge uncovers a pill from its position", () => {
    expect(edgePassesAt(0, 400)).toBe(0);
    expect(edgePassesAt(400, 400)).toBe(GROW_MS);
    expect(edgePassesAt(100, 400)).toBeLessThan(edgePassesAt(300, 400));
  });

  it("stops each pill after the edge passes it, and the totals with the last", () => {
    // Five pills, as with electrum held, laid out across 500px of travel.
    const pills = ["pp", "gp", "ep", "sp", "cp"].map((key, i) => ({ key, change: key === "pp" ? 0 : 1, right: (i + 1) * 100 }));
    const plan = confirmPlan(pills, 500, 1);
    expect(plan.pills.pp).toBeUndefined();
    expect(plan.pills.cp).toBeGreaterThanOrEqual(GROW_MS + SETTLE_MS);
    expect(plan.pills.gp).toBeLessThanOrEqual(plan.pills.cp);
    expect(plan.totals).toBe(Math.max(...Object.values(plan.pills)));
  });
});
