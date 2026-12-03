import { describe, expect, it } from "vitest";
import { addDie, addVariable, characterVariableKeys, modeOf, simpleDiceParser, toggleMode } from "../src/core/roller";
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

describe("the message log's keys", () => {
  it("counts a die up rather than adding it again", () => {
    expect(addDie("", 6)).toBe("d6");
    expect(addDie("d6", 6)).toBe("2d6");
    expect(addDie(addDie(addDie("", 6), 6), 6)).toBe("3d6");
    expect(addDie("2d6+3", 6)).toBe("3d6+3");
    expect(addDie("d20+d6", 6)).toBe("d20+2d6");
  });

  it("adds a different die to the sum, ahead of adv or dis", () => {
    expect(addDie("d20", 6)).toBe("d20+d6");
    expect(addDie("d20+@prof adv", 4)).toBe("d20+@prof+d4 adv");
    expect(addDie("d20 adv", 20)).toBe("2d20 adv");
    expect(addDie("d8-", 6)).toBe("d8-d6");
  });

  it("tells a d10 from a d100", () => {
    expect(addDie("d100", 10)).toBe("d100+d10");
    expect(addDie("d10", 100)).toBe("d10+d100");
    expect(addDie("2d10+d100", 10)).toBe("3d10+d100");
  });

  it("stops at the most dice a roll allows", () => {
    expect(addDie("100d6", 6)).toBe("100d6");
  });

  it("toggles adv and dis at the end, bringing a d20 if there is none", () => {
    expect(toggleMode("", "adv")).toBe("d20 adv");
    expect(toggleMode("d20+5", "adv")).toBe("d20+5 adv");
    expect(toggleMode("d20+5 adv", "adv")).toBe("d20+5");
    expect(toggleMode("d20+5 adv", "dis")).toBe("d20+5 dis");
    expect(toggleMode("@dex", "dis")).toBe("d20+@dex dis");
    expect(toggleMode("-1", "dis")).toBe("d20-1 dis");
    expect(modeOf("d20 DIS")).toBe("dis");
    expect(modeOf("d20")).toBeUndefined();
  });

  it("adds a variable to the sum", () => {
    expect(addVariable("", "prof")).toBe("@prof");
    expect(addVariable("d20 adv", "dex")).toBe("d20+@dex adv");
  });

  it("offers each variable once, by its shortest name", () => {
    const keys = characterVariableKeys(character);
    expect(keys.map((k) => k.name)).toEqual(["str", "dex", "con", "int", "wis", "cha", "prof", "level"]);
    expect(keys.find((k) => k.name === "wis")?.value).toBe(3);
    expect(keys.find((k) => k.name === "prof")?.value).toBe(2);
  });

  it("builds only lines the parser reads as rolls", () => {
    for (const line of [addDie(toggleMode("", "adv"), 6), addVariable(addDie("", 8), "str"), toggleMode(addDie("", 12), "dis")])
      expect(simpleDiceParser.parse(line).ok, line).toBe(true);
  });
});
