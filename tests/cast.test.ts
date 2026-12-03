import { describe, expect, it } from "vitest";
import { castableSlots, slotFor } from "../src/core/state/cast";

const slot = (level: number, remaining: number) => ({ level, max: 4, spent: 4 - remaining, remaining });

describe("slotFor", () => {
  it("spends a slot of the spell's own level", () => {
    expect(slotFor({ slots: [slot(1, 2), slot(2, 1)] }, 1)).toMatchObject({ target: "slots.1", level: 1, remainingAfter: 1 });
  });

  it("falls back to the lowest higher slot", () => {
    expect(slotFor({ slots: [slot(1, 0), slot(2, 0), slot(3, 2)] }, 1)).toMatchObject({ target: "slots.3", remainingAfter: 1 });
  });

  it("uses pact magic when the exact level is empty and the pact is high enough", () => {
    const casting = { slots: [slot(1, 0), slot(3, 1)], pact: { level: 2, max: 2, spent: 0, remaining: 2 } };
    expect(slotFor(casting, 1)).toMatchObject({ target: "pact", pact: true, remainingAfter: 1 });
  });

  it("says so when nothing is left", () => {
    expect(slotFor({ slots: [slot(1, 0)] }, 1)).toBeUndefined();
    expect(slotFor({ slots: [slot(1, 3)] }, 2)).toBeUndefined();
    expect(slotFor(undefined, 1)).toBeUndefined();
  });
});

describe("castableSlots", () => {
  it("lists every open slot at or above the spell's level, lowest first", () => {
    const list = castableSlots({ slots: [slot(1, 2), slot(2, 1), slot(3, 1)] }, 2);
    expect(list.map((s) => s.target)).toEqual(["slots.2", "slots.3"]);
    expect(list[0]).toMatchObject({ level: 2, pact: false, remainingAfter: 0 });
  });

  it("leaves out a level that is spent", () => {
    expect(castableSlots({ slots: [slot(1, 2), slot(2, 0), slot(3, 1)] }, 1).map((s) => s.level)).toEqual([1, 3]);
  });

  it("marks pact slots, after a regular slot of the same level", () => {
    const casting = { slots: [slot(1, 1), slot(2, 1)], pact: { level: 2, max: 2, spent: 0, remaining: 2 } };
    expect(castableSlots(casting, 1).map((s) => s.target)).toEqual(["slots.1", "slots.2", "pact"]);
    expect(castableSlots(casting, 1)[2]).toMatchObject({ level: 2, pact: true, remainingAfter: 1 });
  });

  it("gives a pact caster one choice", () => {
    expect(castableSlots({ slots: [], pact: { level: 3, max: 2, spent: 0, remaining: 2 } }, 1)).toHaveLength(1);
  });

  it("is empty for a cantrip or with nothing left", () => {
    expect(castableSlots({ slots: [slot(1, 2)] }, 0)).toEqual([]);
    expect(castableSlots({ slots: [slot(1, 0)] }, 1)).toEqual([]);
    expect(castableSlots(undefined, 1)).toEqual([]);
  });
});
