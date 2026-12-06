import { describe, expect, it } from "vitest";
import { formatCoins, formatTotal, roundFigures, describeChange } from "../src/core/currency/format";
import { parseTransaction, previewTransaction, simulateTransaction } from "../src/core/currency/transaction";
import { accountsOf, adjustmentEvent, coinsEvent, coinsLog, currencyTotals, ON_HAND, openWith } from "../src/core/currency/ledger";
import { STANDARD_5E, valueOf } from "../src/core/currency/denominations";
import { appendEvent, describeEvent, emptyState, foldState, takeCheckpoint, undoLast, EMPTY_RULES } from "../src/core/state/fold";
import type { InventoryFile } from "../src/core/types";

describe("denominations", () => {
  it("are data, with unique letters", () => {
    const letters = STANDARD_5E.denominations.map((d) => d.letter);
    expect(new Set(letters).size).toBe(letters.length);
    expect(valueOf({ pp: 1, gp: 1, ep: 1, sp: 1, cp: 1 })).toBe(1161);
  });
});

describe("formatting a total", () => {
  // The spec's worked examples, in copper.
  const cases: [number, string][] = [
    [0, "0G"],
    [452, "4G5S2C"],
    [1235, "12G3S5C"],
    [10001, "~100G"],
    [10548, "~105G5S"],
    [85222, "~852G2S"],
    [185200, "1852G"],
    [1240835, "~12,410G"],
  ];
  for (const [copper, text] of cases)
    it(`writes ${copper} copper as ${text}`, () => {
      expect(formatTotal(copper).text).toBe(text);
    });

  it("picks the form after rounding: exactly 100G is one denomination", () => {
    const f = formatTotal(10001);
    expect(f.compound).toBe(false);
    expect(f.approx).toBe(true);
    expect(f.parts.map((p) => p.denomination.letter)).toEqual(["G"]);
  });

  it("rounds half up to four figures", () => {
    expect(roundFigures(12345)).toBe(12350);
    expect(roundFigures(12344)).toBe(12340);
    expect(roundFigures(9999)).toBe(9999);
    expect(roundFigures(99995)).toBe(100000);
  });

  it("never writes platinum or electrum in a total", () => {
    expect(formatTotal(5000).text).toBe("50G");
    expect(formatTotal(150).text).toBe("1G5S");
  });

  it("writes a negative with a real minus", () => {
    const f = formatTotal(-1230);
    expect(f.text).toBe("−12G3S");
    expect(f.plain).toBe("minus 12 gp, 3 sp");
  });

  it("gives plain text for the log and screen readers", () => {
    expect(formatTotal(342).plain).toBe("3 gp, 4 sp, 2 cp");
    expect(formatTotal(85222).plain).toBe("about 852 gp, 2 sp");
  });
});

describe("formatting a pile", () => {
  it("is exact and keeps every denomination held", () => {
    expect(formatCoins({ pp: 5, gp: 797, sp: 52, cp: 2 }).text).toBe("5P797G52S2C");
    expect(formatCoins({ ep: 3 }).text).toBe("3E");
    expect(formatCoins({}).text).toBe("0G");
  });

  it("groups from five digits", () => {
    expect(formatCoins({ gp: 1852 }).text).toBe("1852G");
    expect(formatCoins({ gp: 11520 }).text).toBe("11,520G");
  });

  it("describes a signed change", () => {
    expect(describeChange({ gp: -1, sp: 3 })).toBe("−1 gp, +3 sp");
  });
});

describe("parsing a transaction", () => {
  const read = (text: string) => {
    const p = parseTransaction(text);
    return {
      amounts: p.amounts.map((a) => `${a.sign > 0 ? "+" : "-"}${a.value}`),
      note: p.note,
      error: p.error,
    };
  };

  it("reads a bare number as gold gained", () => {
    expect(read("50")).toEqual({ amounts: ["+5000"], note: undefined, error: undefined });
  });

  it("reads the spec's table", () => {
    expect(read("−7s").amounts).toEqual(["-70"]);
    expect(read("-7s").amounts).toEqual(["-70"]);
    expect(read("+3g4s").amounts).toEqual(["+300", "+40"]);
    expect(read("−2g5s rooms")).toEqual({ amounts: ["-200", "-50"], note: "rooms", error: undefined });
    expect(read("−5 ale for 3 guards")).toEqual({ amounts: ["-500"], note: "ale for 3 guards", error: undefined });
    expect(read("+1p −3g").amounts).toEqual(["+1000", "-300"]);
  });

  it("reads 2.5g as 2G5S", () => {
    const p = parseTransaction("2.5g");
    expect(p.amounts[0].coins).toEqual({ gp: 2, sp: 5 });
    expect(p.error).toBeUndefined();
  });

  it("refuses a fraction of a copper", () => {
    expect(parseTransaction("0.5c").error).toBeDefined();
  });

  it("refuses text with no leading amount", () => {
    const p = parseTransaction("ale −5");
    expect(p.error).toBeDefined();
    expect(p.amounts).toEqual([]);
    expect(p.tokens.map((t) => t.role)).toEqual(["invalid"]);
  });

  it("carries a sign until another", () => {
    expect(read("-1g 2s +3c").amounts).toEqual(["-100", "-20", "+3"]);
  });

  it("accepts units case-insensitively, and as gp or gold", () => {
    expect(read("5GP").amounts).toEqual(["+500"]);
    expect(read("5 sp").amounts).toEqual(["+50"]);
    expect(read("2 gold").amounts).toEqual(["+200"]);
    expect(read("2 cake").note).toBe("cake");
  });

  it("underlines a number run into a word", () => {
    const p = parseTransaction("+5ale");
    expect(p.error).toBeDefined();
    expect(p.tokens.at(-1)).toMatchObject({ role: "invalid", text: "5ale" });
  });

  it("writes the amounts as read for the log", () => {
    expect(parseTransaction("-2g5s rooms").typed).toBe("−2G5S");
    expect(parseTransaction("+1p -3g").typed).toBe("+1P −3G");
  });

  it("colours tokens by role and denomination, in the input's own positions", () => {
    const text = "-2g 5s rooms";
    const p = parseTransaction(text);
    expect(p.tokens.map((t) => [t.role, t.denomination, text.slice(t.at, t.at + t.text.length)])).toEqual([
      ["spend", undefined, "-"],
      ["amount", "gp", "2g"],
      ["amount", "sp", "5s"],
      ["note", undefined, "rooms"],
    ]);
  });
});

describe("simulating a transaction", () => {
  const run = (purse: Record<string, number>, text: string) => simulateTransaction(purse, parseTransaction(text).amounts);

  it("makes change: 84G paying 7S breaks a gold piece", () => {
    const out = run({ gp: 84 }, "-7s");
    expect(out.change).toEqual({ gp: -1, sp: 3 });
    expect(out.after).toEqual({ gp: 83, sp: 3 });
    expect(out.affordable).toBe(true);
  });

  it("pays from the smallest coins up", () => {
    const out = run({ gp: 2, sp: 5, cp: 12 }, "-1g");
    // 12 copper and 5 silver cover 62; 38 more breaks a gold piece for 6S2C back.
    expect(out.after).toEqual({ gp: 1, sp: 6, cp: 2 });
    expect(out.total).toBe(162);
  });

  it("adds gains exactly as typed, before paying", () => {
    expect(run({}, "+1p -3g").after).toEqual({ gp: 7 });
    expect(run({ gp: 1 }, "+3g4s").change).toEqual({ gp: 3, sp: 4 });
  });

  it("never gives change in platinum or electrum", () => {
    expect(run({ pp: 1 }, "-1c").after).toEqual({ gp: 9, sp: 9, cp: 9 });
  });

  it("knows what it can't afford", () => {
    const out = run({ gp: 1 }, "-2g");
    expect(out.affordable).toBe(false);
    expect(out.total).toBe(-100);
  });

  it("is valid only with an amount, a non-zero net and a purse that covers it", () => {
    const purse = { gp: 5 };
    expect(previewTransaction(purse, parseTransaction("")).valid).toBe(false);
    expect(previewTransaction(purse, parseTransaction("+5g -5g")).valid).toBe(false);
    expect(previewTransaction(purse, parseTransaction("-6g")).valid).toBe(false);
    expect(previewTransaction(purse, parseTransaction("0.5c")).valid).toBe(false);
    expect(previewTransaction(purse, parseTransaction("-5g")).valid).toBe(true);
  });
});

describe("the ledger", () => {
  const inventory: InventoryFile = {
    kind: "inventory",
    schemaVersion: 1,
    items: [],
    currency: { gp: 84 },
    accounts: [{ id: "bank", name: "Bank", currency: { gp: 1000 } }],
  };

  it("folds coins events onto what each account opened with", () => {
    const outcome = simulateTransaction({ gp: 84 }, parseTransaction("-7s").amounts);
    let state = appendEvent(emptyState(), coinsEvent({ kind: "transaction", change: outcome.change, typed: "−7S", note: " rooms " }));
    state = appendEvent(state, adjustmentEvent("cp", 0, 4)!);
    const accounts = accountsOf(inventory, foldState(state).coins);
    expect(accounts[0]).toMatchObject({ id: ON_HAND, default: true, coins: { gp: 83, sp: 3, cp: 4 } });
    expect(accounts[1]).toMatchObject({ id: "bank", coins: { gp: 1000 } });
    expect(coinsLog(state).map((e) => e.note)).toEqual(["rooms", undefined]);
  });

  it("is undone by the log's undo", () => {
    const state = appendEvent(emptyState(), adjustmentEvent("gp", 84, 90)!);
    expect(accountsOf(inventory, foldState(undoLast(state).state).coins)[0].coins).toEqual({ gp: 84 });
  });

  it("survives a checkpoint", () => {
    const state = takeCheckpoint(appendEvent(emptyState(), adjustmentEvent("gp", 84, 90)!), EMPTY_RULES);
    expect(state.events).toEqual([]);
    expect(accountsOf(inventory, foldState(state).coins)[0].coins).toEqual({ gp: 90 });
    expect(coinsLog(state)).toHaveLength(1);
  });

  it("writes no event for an edit that changes nothing", () => {
    expect(adjustmentEvent("gp", 5, 5)).toBeUndefined();
  });

  it("describes itself in the event log", () => {
    expect(describeEvent(coinsEvent({ kind: "transaction", change: { gp: -1, sp: 3 }, typed: "−7S", note: "rooms" }))).toBe(
      "Coins −7S: rooms",
    );
    expect(describeEvent(adjustmentEvent("gp", 84, 90)!)).toBe("Coins adjusted, +6 gp");
  });

  it("totals the purse, the accounts and everything owned", () => {
    const accounts = accountsOf(inventory);
    const totals = currencyTotals(accounts, [
      { value: 1500, quantity: 1 },
      { value: 0, quantity: 3 },
      { value: 10, quantity: 4 },
    ]);
    expect(totals).toEqual({ onHand: 8400, allAccounts: 108400, netWorth: 109940, hasAccounts: true });
    expect(currencyTotals(accountsOf({ ...inventory, accounts: [] }), []).hasAccounts).toBe(false);
  });
});

describe("changing what an account opened with", () => {
  const inventory: InventoryFile = { kind: "inventory", schemaVersion: 1, items: [], currency: { gp: 10 } };

  it("moves the balance by the change, with nothing logged", () => {
    const state = appendEvent(emptyState(), coinsEvent({ kind: "transaction", change: { gp: -8, sp: 5 } }));
    const next = openWith(inventory, { kind: "transaction", change: { gp: 3, sp: -5 } });
    expect(next.currency).toEqual({ gp: 13, sp: -5 });
    // The log's 5 silver is spent, so the opening silver sits below none and the balance is right.
    expect(accountsOf(next, foldState(state).coins)[0].coins).toEqual({ gp: 5 });
  });

  it("starts a file and names other accounts", () => {
    expect(openWith(undefined, { kind: "adjustment", change: { cp: 4 } }).currency).toEqual({ cp: 4 });
    const bank = openWith(inventory, { kind: "transaction", account: "bank", change: { pp: 2 } });
    expect(bank.accounts).toEqual([{ id: "bank", name: "bank", currency: { pp: 2 } }]);
    expect(bank.currency).toEqual({ gp: 10 });
  });
});
