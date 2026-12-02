import { describe, expect, it } from "vitest";
import { simpleDiceParser } from "../src/core/roller";
import type { ResolvedCharacter } from "../src/core/resolver/resolved";
import { clock, submitLine } from "../src/obsidian/ui/message-log";

const character = {
  level: 3,
  proficiencyBonus: { value: 2 },
  abilities: { wis: { mod: 3 } },
} as unknown as ResolvedCharacter;

/** Lands each die on this face. */
const face = (value: number, sides: number) => () => (value - 0.5) / sides;

describe("a line typed into the message log", () => {
  it("rolls a roll into a toast with the dice, the modifier and the total", () => {
    const outcome = submitLine("2d6+3", simpleDiceParser, character, face(4, 6));
    expect(outcome).toEqual({ kind: "roll", toast: { label: "2d6+3", detail: "4 4 + 3", total: 11, tag: undefined } });
  });

  it("names the variable beside its value, and tags a natural 20", () => {
    const outcome = submitLine("d20+@prof", simpleDiceParser, character, face(20, 20));
    expect(outcome).toEqual({
      kind: "roll",
      toast: { label: "d20+@prof", detail: "20 + 2 @prof", total: 22, tag: { text: "nat 20", tone: "crit" } },
    });
  });

  it("logs plain text as a note", () => {
    expect(submitLine("  ate the cake ", simpleDiceParser, character)).toEqual({
      kind: "note",
      toast: { label: "Note", detail: "ate the cake" },
    });
  });

  it("refuses a malformed roll or an unknown variable without logging it", () => {
    expect(submitLine("2d", simpleDiceParser, character).kind).toBe("error");
    expect(submitLine("d20+@nope", simpleDiceParser, character)).toEqual({ kind: "error", message: "There is no @nope" });
  });

  it("ignores an empty line", () => {
    expect(submitLine("   ", simpleDiceParser, character)).toEqual({ kind: "ignore" });
  });

  it("stamps entries with the local time as HH:MM", () => {
    expect(clock(new Date(2026, 11, 2, 9, 5).getTime())).toBe("09:05");
  });
});
