import { describe, expect, it } from "vitest";
import {
  accountNameError,
  accountsOf,
  closeAccount,
  closingMove,
  coinsEvent,
  coinsLog,
  createAccount,
  ON_HAND,
  renameAccount,
} from "../src/core/currency/ledger";
import {
  accountNames,
  balancePoints,
  isTransfer,
  ledgerEntries,
  madeChange,
  scopedRows,
  spendingSummary,
} from "../src/core/currency/history";
import { categoryOf, guessCategory, itemCategory } from "../src/core/currency/categories";
import { openingValues, transferPreview, withCategory } from "../src/core/currency/ledger";
import { parseTransaction } from "../src/core/currency/transaction";
import { axisTop, labelledPoints } from "../src/obsidian/ui/currency-graph";
import { parsePrice, priceAmounts, priceText, purchase } from "../src/core/currency/shop";
import { appendEvent, emptyState, foldState, undoLast } from "../src/core/state/fold";
import type { InventoryFile, StateFile } from "../src/core/types";

const inventory = (extra: Partial<InventoryFile> = {}): InventoryFile => ({
  kind: "inventory",
  schemaVersion: 1,
  items: [],
  currency: { gp: 10 },
  ...extra,
});

const log = (...events: ReturnType<typeof coinsEvent>[]): StateFile =>
  events.reduce((state, e) => appendEvent(state, e), emptyState());

describe("accounts", () => {
  it("are made, renamed and named uniquely", () => {
    let file = createAccount(inventory(), "  Bank ", "acct-1");
    expect(file.accounts).toEqual([{ id: "acct-1", name: "Bank" }]);
    file = renameAccount(file, "acct-1", "Vault");
    const accounts = accountsOf(file);
    expect(accounts.map((a) => a.name)).toEqual(["On hand", "Vault"]);
    expect(accountNameError(accounts, " ")).toBe("Give it a name");
    expect(accountNameError(accounts, "vault")).toBe("Another account has that name");
    expect(accountNameError(accounts, "Vault", "acct-1")).toBeUndefined();
  });

  it("move their coins to on hand in one event when deleted, and an undo brings them back", () => {
    const file = inventory({ accounts: [{ id: "bank", name: "Bank", currency: { gp: 5 } }] });
    let state = log(coinsEvent({ account: "bank", kind: "transaction", change: { sp: 3 } }));
    const bank = accountsOf(file, foldState(state).coins).find((a) => a.id === "bank")!;
    expect(bank.coins).toEqual({ gp: 5, sp: 3 });

    const move = closingMove(bank)!;
    expect(move).toMatchObject({ account: "bank", to: ON_HAND, change: { gp: -5, sp: -3 }, typed: "−5G3S", note: "Bank deleted", origin: "system" });
    state = appendEvent(state, coinsEvent(move));
    const closed = closeAccount(file, "bank");
    const after = accountsOf(closed, foldState(state).coins);
    expect(after.map((a) => a.id)).toEqual([ON_HAND]);
    expect(after[0].coins).toEqual({ gp: 15, sp: 3 });

    // Undone, the coins are back where they were, and so is the account, under its own name.
    const undone = accountsOf(closed, foldState(undoLast(state).state).coins);
    expect(undone.map((a) => [a.name, a.coins])).toEqual([
      ["On hand", { gp: 10 }],
      ["Bank", { gp: 5, sp: 3 }],
    ]);
  });

  it("has nothing to move for an empty account, and never closes on hand", () => {
    const file = createAccount(inventory(), "Stash", "s");
    expect(closingMove(accountsOf(file)[1])).toBeUndefined();
    expect(closingMove(accountsOf(file)[0])).toBeUndefined();
    expect(closeAccount(file, ON_HAND)).toBe(file);
  });
});

describe("categories", () => {
  it("are guessed from a whole word of the note, then from the sign", () => {
    expect(guessCategory("Two ales and supper", -30)).toBe("food");
    expect(guessCategory("room for the night", -50)).toBe("lodging");
    expect(guessCategory("FERRY across", -5)).toBe("travel");
    expect(guessCategory("bribe the guard", -100)).toBe("services");
    expect(guessCategory("sold the goblet", 500)).toBe("income");
    // A word inside another word doesn't count: "roomy" is not a room.
    expect(guessCategory("roomy hat", -10)).toBe("misc");
    expect(guessCategory(undefined, 10)).toBe("income");
    expect(guessCategory("", -10)).toBe("misc");
  });

  it("come from the item type for a purchase, and an unknown key reads as Misc", () => {
    expect(itemCategory({ weapon: {} })).toBe("weapons");
    expect(itemCategory({ itemType: "shield" })).toBe("armour");
    expect(itemCategory({ armor: {} })).toBe("armour");
    expect(itemCategory({ itemType: "potion" })).toBe("gear");
    expect(categoryOf("nonsense").key).toBe("misc");
  });

  it("are stored on the event when it is made, and can be corrected in place", () => {
    const ev = coinsEvent({ kind: "transaction", change: { sp: -3 }, typed: "−3S", note: "ale" });
    expect(ev).toMatchObject({ category: "food", origin: "typed" });
    expect(coinsEvent({ kind: "adjustment", change: { cp: 4 } }).category).toBe("income");
    const state = log(ev);
    const fixed = withCategory(state, ev.id, "services");
    expect(coinsLog(fixed)[0].category).toBe("services");
    expect(coinsLog(state)[0].category).toBe("food");
  });
});

describe("transfers", () => {
  const from = { id: ON_HAND, name: "On hand", icon: ON_HAND, coins: { gp: 2 }, default: true };

  it("pay from one account with change made, and land as typed in the other", () => {
    const moved = transferPreview(from, parseTransaction("7s").amounts, "bank", "savings");
    expect(moved.valid).toBe(true);
    expect(moved.entry).toMatchObject({ account: ON_HAND, to: "bank", change: { gp: -1, sp: 3 }, received: { sp: 7 }, origin: "transfer", category: "transfer" });
    const state = log(coinsEvent(moved.entry!));
    expect(foldState(state).coins).toEqual({ [ON_HAND]: { gp: -1, sp: 3 }, bank: { sp: 7 } });
  });

  it("can't move more than is held, or into the account it comes from", () => {
    expect(transferPreview(from, parseTransaction("3g").amounts, "bank").valid).toBe(false);
    expect(transferPreview(from, parseTransaction("1g").amounts, ON_HAND).valid).toBe(false);
  });
});

describe("the history", () => {
  const events = [
    coinsEvent({ kind: "transaction", change: { gp: 50 }, typed: "+50G", note: "loot" }, "2026-12-01T10:00:00"),
    coinsEvent({ kind: "transaction", change: { gp: -13, sp: 5 }, typed: "−12G5S", note: "Longsword", category: "weapons", origin: "shop" }, "2026-12-01T11:00:00"),
    coinsEvent({ account: ON_HAND, to: "bank", kind: "transaction", change: { gp: -20 }, typed: "−20G", category: "transfer", origin: "transfer" }, "2026-12-02T09:00:00"),
    coinsEvent({ kind: "transaction", change: { sp: -5 }, typed: "−5S", note: "ale" }, "2026-12-05T20:00:00"),
  ];
  const entries = ledgerEntries(coinsLog(log(...events)));
  const openings = openingValues(inventory({ accounts: [{ id: "bank", name: "Bank", currency: { gp: 100 } }] }));

  it("gives each entry its effects in copper, a move summing to nothing", () => {
    expect(entries.map((e) => e.effects)).toEqual([{ [ON_HAND]: 5000 }, { [ON_HAND]: -1250 }, { [ON_HAND]: -2000, bank: 2000 }, { [ON_HAND]: -50 }]);
    expect(entries.map(isTransfer)).toEqual([false, false, true, false]);
    expect(madeChange(entries[1].coins)).toBe(true);
    expect(madeChange(entries[0].coins)).toBe(false);
  });

  it("scopes to one account with its running balance, or to all of them", () => {
    expect(openings).toEqual({ [ON_HAND]: 1000, bank: 10000 });
    const onHand = scopedRows(entries, ON_HAND, openings);
    expect(onHand.map((r) => [r.amount, r.balance])).toEqual([
      [5000, 6000],
      [-1250, 4750],
      [-2000, 2750],
      [-50, 2700],
    ]);
    expect(scopedRows(entries, "bank", openings).map((r) => [r.amount, r.balance])).toEqual([[2000, 12000]]);
    const all = scopedRows(entries, "all", openings);
    expect(all.map((r) => r.balance)).toEqual([16000, 14750, 14750, 14700]);
  });

  it("summarises spending by category, leaving moves out", () => {
    const summary = spendingSummary(scopedRows(entries, "all", openings));
    expect(summary.spent).toBe(1300);
    expect(summary.earned).toBe(5000);
    expect(summary.categories.map((c) => [c.key, c.amount])).toEqual([
      ["weapons", 1250],
      ["food", 50],
    ]);
    expect(summary.categories[0].share).toBeCloseTo(1250 / 1300);
    expect(spendingSummary(scopedRows(entries, "bank", openings)).categories).toEqual([]);
  });

  it("draws one point a day at its closing balance, marking skipped days", () => {
    const points = balancePoints(scopedRows(entries, ON_HAND, openings), (t) => t.slice(0, 10));
    expect(points).toEqual([
      { date: "2026-12-01", balance: 4750, gapBefore: false },
      { date: "2026-12-02", balance: 2750, gapBefore: false },
      { date: "2026-12-05", balance: 2700, gapBefore: true },
    ]);
  });

  it("names accounts by id, a deleted one by what the file still calls it", () => {
    expect(accountNames([], [{ id: "bank", name: "Bank" }])).toEqual({ [ON_HAND]: "On hand", bank: "Bank" });
  });
});

describe("the shop", () => {
  it("writes a listed value in the largest coin it divides into", () => {
    expect(priceText(1500)).toBe("15g");
    expect(priceText(150)).toBe("15s");
    expect(priceText(2)).toBe("2c");
    expect(priceText(undefined)).toBe("");
    expect(priceAmounts(0)).toEqual([]);
  });

  it("reads a typed price as amounts only", () => {
    expect(parsePrice("12g 5s").value).toBe(1250);
    expect(parsePrice("2.5").value).toBe(250);
    expect(parsePrice("").value).toBe(0);
    expect(parsePrice("5g cheap").error).toBe("Only amounts");
    expect(parsePrice("-5g").error).toBe("A price can't be negative");
    expect(parsePrice("five").error).toBeDefined();
  });

  it("pays with the transaction field's change-making, the item's name the note", () => {
    const bought = purchase({ gp: 2 }, priceAmounts(150), "Lamp");
    expect(bought.valid).toBe(true);
    expect(bought.entry).toEqual({
      account: undefined,
      kind: "transaction",
      change: { gp: -2, sp: 5 },
      typed: "−15S",
      note: "Lamp",
      category: "gear",
      origin: "shop",
    });
    const sword = purchase({ gp: 20 }, priceAmounts(1500), "Longsword", { account: "bank", item: { id: "srd:longsword", weapon: {} } });
    expect(sword.entry).toMatchObject({ account: "bank", category: "weapons", origin: "shop", item: "srd:longsword" });
  });

  it("is invalid when the purse can't cover it, and free costs nothing", () => {
    expect(purchase({ sp: 9 }, priceAmounts(100), "Torch").valid).toBe(false);
    expect(purchase({}, [], "Gift")).toEqual({ valid: true });
  });
});

describe("the balance graph", () => {
  it("tops its axis at two round steps of gold", () => {
    expect(axisTop(4750)).toBe(5000);
    expect(axisTop(12000)).toBe(20000);
    expect(axisTop(260)).toBe(400);
    expect(axisTop(0)).toBeGreaterThan(0);
  });

  it("labels every date up to seven, then thins them and always keeps the last", () => {
    expect([...labelledPoints(5)]).toEqual([0, 1, 2, 3, 4]);
    const twenty = labelledPoints(20);
    expect(twenty.size).toBeLessThanOrEqual(8);
    expect(twenty.has(0)).toBe(true);
    expect(twenty.has(19)).toBe(true);
    expect(twenty.has(18)).toBe(false);
  });
});
