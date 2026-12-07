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
import { accountNames, historyRows } from "../src/core/currency/history";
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
    expect(move).toMatchObject({ account: "bank", to: ON_HAND, change: { gp: -5, sp: -3 }, typed: "−5G3S", note: "Bank deleted" });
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

describe("the history", () => {
  it("is newest first, with what was typed, the note and the coins moved", () => {
    const state = log(
      coinsEvent({ kind: "transaction", change: { gp: -1, sp: 3 }, typed: "−7S", note: "rooms" }, "2026-12-01T10:00:00Z"),
      coinsEvent({ kind: "adjustment", change: { cp: 4 } }, "2026-12-01T11:00:00Z"),
      coinsEvent({ account: "bank", to: ON_HAND, kind: "transaction", change: { gp: -5 }, typed: "−5G", note: "Bank deleted" }, "2026-12-01T12:00:00Z"),
    );
    const rows = historyRows(coinsLog(state), accountNames([], [{ id: "bank", name: "Bank" }]));
    expect(rows.map((r) => r.typed)).toEqual(["−5G", "Adjusted", "−7S"]);
    expect(rows[0].moves).toEqual([
      { account: "Bank", change: { gp: -5 } },
      { account: "On hand", change: { gp: 5 } },
    ]);
    expect(rows[2].plain).toBe("−7S, rooms: On hand −1 gp, +3 sp");
    expect(rows[1].plain).toBe("Adjusted: On hand +4 cp");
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
    expect(bought.entry).toEqual({ account: undefined, kind: "transaction", change: { gp: -2, sp: 5 }, typed: "−15S", note: "Lamp" });
  });

  it("is invalid when the purse can't cover it, and free costs nothing", () => {
    expect(purchase({ sp: 9 }, priceAmounts(100), "Torch").valid).toBe(false);
    expect(purchase({}, [], "Gift")).toEqual({ valid: true });
  });
});
