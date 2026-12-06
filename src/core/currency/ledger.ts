/**
 * Where money is and how it moves.
 *
 * An account is a named pile of coins. Every character has one default account, the coins on
 * their person (`ON_HAND`), which the coin fields edit; others (a bank, a stash) can exist in
 * the inventory file and count towards the totals, though nothing in the UI makes one yet.
 *
 * A balance is an opening pile plus every change since, like hit points: the inventory file
 * holds what each account opened with (the builder's starting gold goes there), and every
 * change after that is a `coins` event in the live-state log. So the event log is the
 * transaction log, undo is the log's undo, and a balance is never stored to drift from it.
 * `coinsEvent` is the one way a change is made: the coin fields' adjustments and the
 * transaction field's transactions both come through it.
 */

import type { InventoryFile, StateEvent } from "../types";
import { nowIso } from "../state/fold";
import { STANDARD_5E, addCoins, valueOf, type Coins, type CurrencyDef } from "./denominations";

/** The default account's id: the coins on the character's person. */
export const ON_HAND = "on-hand";

export interface Account {
  id: string;
  name: string;
  /** What it holds now: the opening pile and every change since. Never below zero in any coin. */
  coins: Coins;
  /** The on-hand account. Exactly one per character. */
  default: boolean;
}

export type CoinsEvent = Extract<StateEvent, { type: "coins" }>;

export interface CoinsEntry {
  account?: string;
  /** Signed, by denomination, as actually applied (after any change-making). */
  change: Coins;
  /** A transaction from the field, or an adjustment made by editing a coin field. */
  kind: "transaction" | "adjustment";
  /** The amounts as read (`−7S`), for a transaction. */
  typed?: string;
  note?: string;
}

/** The one way a balance changes: an event carrying the change, for `store.appendEvents`. */
export function coinsEvent(entry: CoinsEntry, at = nowIso()): CoinsEvent {
  const change: Record<string, number> = {};
  for (const [key, n] of Object.entries(entry.change)) if (n) change[key] = n;
  const note = entry.note?.trim();
  return {
    t: at,
    type: "coins",
    id: globalThis.crypto.randomUUID(),
    account: entry.account ?? ON_HAND,
    change,
    kind: entry.kind,
    ...(entry.typed ? { typed: entry.typed } : {}),
    ...(note ? { note } : {}),
  };
}

/**
 * A change made to what an account opened with instead of logged: the builder's purse, whose
 * edits are held with the rest of the inventory until the session saves. The balance moves by
 * the same amount, since it is the opening pile plus the log. A coin's opening count can go
 * below none when the log brought that coin in, which is what keeps the balance right.
 */
export function openWith(inventory: InventoryFile | undefined, entry: CoinsEntry): InventoryFile {
  const file: InventoryFile = inventory ?? { kind: "inventory", schemaVersion: 1, items: [] };
  const account = entry.account ?? ON_HAND;
  if (account === ON_HAND) return { ...file, currency: addCoins((file.currency ?? {}) as Coins, entry.change) as Record<string, number> };
  const accounts = file.accounts ?? [];
  const opened = accounts.some((a) => a.id === account) ? accounts : [...accounts, { id: account, name: account }];
  return {
    ...file,
    accounts: opened.map((a) =>
      a.id === account ? { ...a, currency: addCoins((a.currency ?? {}) as Coins, entry.change) as Record<string, number> } : a,
    ),
  };
}

/** The adjustment a coin field's edit makes: the new count against the old. Undefined for no change. */
export function adjustmentEvent(denomination: string, from: number, to: number, at?: string): CoinsEvent | undefined {
  if (from === to) return undefined;
  return coinsEvent({ kind: "adjustment", change: { [denomination]: to - from } }, at);
}

/**
 * Every account, the on-hand one first: what each opened with in the inventory file, plus
 * the changes folded from the log (`changes`, by account id). A change that names an
 * account the file no longer has is kept with the account's id for a name, so no money
 * goes missing.
 */
export function accountsOf(inventory: InventoryFile | undefined, changes: Record<string, Coins> = {}): Account[] {
  const opened = [
    { id: ON_HAND, name: "On hand", coins: (inventory?.currency ?? {}) as Coins },
    ...(inventory?.accounts ?? []).filter((a) => a.id !== ON_HAND).map((a) => ({ id: a.id, name: a.name, coins: (a.currency ?? {}) as Coins })),
  ];
  for (const id of Object.keys(changes)) if (!opened.some((a) => a.id === id)) opened.push({ id, name: id, coins: {} });
  return opened.map((a) => ({
    id: a.id,
    name: a.name,
    coins: floorAtZero(addCoins(a.coins, changes[a.id] ?? {})),
    default: a.id === ON_HAND,
  }));
}

/**
 * A change in the log is applied to whatever the account opened with, and the opening pile
 * can be changed under it (the builder's starting gold): a coin never goes below none.
 */
function floorAtZero(coins: Coins): Coins {
  const out: Coins = {};
  for (const [key, n] of Object.entries(coins)) if ((n ?? 0) > 0) out[key] = n;
  return out;
}

export interface CurrencyTotals {
  /** The on-hand account's worth, in the smallest coin. */
  onHand: number;
  /** Every account's. */
  allAccounts: number;
  /** Every account's, plus every inventory item at its listed value times its quantity. */
  netWorth: number;
  /** There is an account other than the on-hand one. */
  hasAccounts: boolean;
}

/**
 * The header's three figures. Items count whether or not they are equipped, at their listed
 * value (not a sale price); an item with no value counts for nothing. Pure and cheap, so it is
 * derived on every render rather than stored.
 */
export function currencyTotals(
  accounts: Account[],
  items: { value: number; quantity: number }[],
  currency: CurrencyDef = STANDARD_5E,
): CurrencyTotals {
  const onHand = valueOf(accounts.find((a) => a.default)?.coins ?? {}, currency);
  const allAccounts = accounts.reduce((sum, a) => sum + valueOf(a.coins, currency), 0);
  const goods = items.reduce((sum, i) => sum + (i.value || 0) * (i.quantity || 0), 0);
  return { onHand, allAccounts, netWorth: allAccounts + goods, hasAccounts: accounts.some((a) => !a.default) };
}

/** Every coins event in a state file, oldest first, the archived ones included: the transaction log. */
export function coinsLog(state: { events: StateEvent[]; archive?: { events: StateEvent[] }[] } | undefined): CoinsEvent[] {
  const all = [...(state?.archive ?? []).flatMap((run) => run.events), ...(state?.events ?? [])];
  return all.filter((e): e is CoinsEvent => e.type === "coins");
}
