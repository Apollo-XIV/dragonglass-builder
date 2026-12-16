import { describe, expect, it } from "vitest";
import { addTableColumn, classTable, hasClassTable, parseTableMarkdown, tableMarkdown, tablesFromMarkdown, tableSummary } from "../../src/core/content/class-table";
import type { ClassTables, Element } from "../../src/core/types";
import { srdIndex } from "../helpers";

const index = srdIndex();
const paladin = index.get("srd:class:paladin")!;
const nameOf = (id: string) => index.get(id)?.name;

const cell = (model: NonNullable<ReturnType<typeof classTable>>, level: number, key: string) => model.rows[level - 1]!.cells[model.columns.findIndex((c) => c.key === key)];

describe("the class table as read", () => {
  const model = classTable(paladin, nameOf)!;

  it("has the book's columns: level, proficiency, features, the tables, then the slots", () => {
    expect(model.columns.map((c) => c.label)).toEqual(["Level", "Proficiency bonus", "Features", "Lay on hands", "Divine smite dice", "1st", "2nd", "3rd", "4th", "5th"]);
    expect(model.rows).toHaveLength(20);
  });

  it("reads Paladin 5 longhand", () => {
    expect(cell(model, 5, "level")).toBe("5th");
    expect(cell(model, 5, "proficiency")).toBe("+3");
    expect(cell(model, 5, "lay-on-hands")).toBe("25");
    expect(cell(model, 5, "slot-1")).toBe("4");
    expect(cell(model, 5, "slot-2")).toBe("2");
    expect(cell(model, 5, "slot-3")).toBe("—");
    expect(model.rows[4]!.features.map((f) => f.name)).toEqual(["Extra Attack"]);
  });

  it("gives a half caster no slots before it starts casting", () => {
    expect(cell(model, 1, "slot-1")).toBe("—");
    expect(cell(model, 2, "slot-1")).toBe("2");
  });

  it("names a level's choices after its grants", () => {
    expect(model.rows[3]!.features).toEqual([{ name: "Ability Score Improvement" }]);
  });

  it("shows an unlimited cell as Unlimited, and only on a class or subclass", () => {
    const barbarian: Element = { id: "x:barbarian", kind: "class", name: "Barbarian", source: "x", tables: { rages: { "1": 2, "20": "unlimited" } } };
    expect(cell(classTable(barbarian, nameOf)!, 20, "rages")).toBe("Unlimited");
    expect(cell(classTable(barbarian, nameOf)!, 2, "rages")).toBe("—");
    expect(hasClassTable({ ...barbarian, kind: "feat" })).toBe(false);
  });
});

describe("the class table as edited", () => {
  const tables = paladin.tables as ClassTables;

  it("round-trips its markdown, keeping every column as it was stored", () => {
    const back = tablesFromMarkdown(parseTableMarkdown(tableMarkdown(tables))!, tables);
    expect(back).toEqual(tables);
    expect(back["lay-on-hands"]).toBe(tables["lay-on-hands"]);
  });

  it("changes only the column a cell was edited in", () => {
    const md = tableMarkdown(tables).replace("| 5 | 25 | 2 |", "| 5 | 26 | 2 |");
    const back = tablesFromMarkdown(parseTableMarkdown(md)!, tables);
    expect((back["lay-on-hands"] as number[])[4]).toBe(26);
    expect(back["divine-smite-dice"]).toBe(tables["divine-smite-dice"]);
  });

  it("keeps a map-shaped column a map, and reads text, numbers and blanks", () => {
    const old: ClassTables = { rages: { "1": 2, "20": "unlimited" } };
    const md = tableMarkdown(old).replace("| 3 |  |", "| 3 | 1d6 |");
    expect(tablesFromMarkdown(parseTableMarkdown(md)!, old)).toEqual({ rages: { "1": 2, "3": "1d6", "20": "unlimited" } });
  });

  it("adds a column by its header, and renames one by its label", () => {
    const md = tableMarkdown(tables).replace("| Level | Lay on hands | Divine smite dice |", "| Level | Healing pool | Divine smite dice | Auras |").replace(/^(\| \d+ \|.*)$/gm, "$1  |");
    const back = tablesFromMarkdown(parseTableMarkdown(md)!, tables);
    expect(Object.keys(back)).toEqual(["healing-pool", "divine-smite-dice", "auras"]);
    expect(back["healing-pool"]).toEqual(tables["lay-on-hands"]);
  });

  it("is not a table until its first column is Level", () => {
    expect(parseTableMarkdown("| Lvl | x |\n| --- | --- |")).toBeUndefined();
    expect(parseTableMarkdown("| Level | x |")).toBeUndefined();
  });

  it("adds an empty column with a unique key", () => {
    const added = addTableColumn(paladin, "Lay on Hands");
    expect(Object.keys(added.tables as ClassTables)).toEqual(["lay-on-hands", "divine-smite-dice", "lay-on-hands-2"]);
    expect(tableSummary(addTableColumn({ ...paladin, tables: undefined }, "Rages"))).toBe("Class table: **Rages**");
  });
});
