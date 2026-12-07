/**
 * Where money is and how it moves.
 *
 * An account is a named pile of coins. Every character has one default account, the coins on
 * their person (`ON_HAND`), which the coin fields edit; others (a bank, a stash) are listed in
 * the inventory file and count towards the totals. The currency details view makes, renames and
 * deletes them (`createAccount`, `renameAccount`, `closeAccount`): those are edits to the file,
 * not money moving, so they write the file and log nothing. A deleted account is only marked
 * closed, and its coins leave it first, as one logged move to the on-hand account.
 *
 * A balance is an opening pile plus every change since, like hit points: the inventory file
 * holds what each account opened with (the builder's starting gold goes there), and every
 * change after that is a `coins` event in the live-state log. So the event log is the
 * transaction log, undo is the log's undo, and a balance is never stored to drift from it.
 * `coinsEvent` is the one way a change is made: the coin fields' adjustments and the
 * transaction field's transactions both come through it.
 */

import type { InventoryFile, StateEvent, StateFile } from "../types";
import { nowIso } from "../state/fold";
import { STANDARD_5E, addCoins, isEmptyCoins, negateCoins, valueOf, type Coins, type CurrencyDef } from "./denominations";
import { MINUS, formatCoins } from "./format";
import { guessCategory } from "./categories";
import { simulateTransaction, writeAmounts, type TxAmount, type TxOutcome } from "./transaction";

/** The default account's id: the coins on the character's person. */
export const ON_HAND = "on-hand";

export interface Account {
  id: string;
  name: string;
  /** Its icon's role, drawn as `dg-account-${icon}`. */
  icon: string;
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
  /** Moves `change`'s negation into this account: `change` is what leaves `account`. */
  to?: string;
  /** What arrives in `to`, when it isn't `change`'s negation (a transfer that made change). */
  received?: Coins;
  /** Guessed from the note and the sign when not given (`guessCategory`). */
  category?: string;
  origin?: CoinsEvent["origin"];
  /** The item a purchase was for. */
  item?: string;
}

/** The one way a balance changes: an event carrying the change, for `store.appendEvents`. */
export function coinsEvent(entry: CoinsEntry, at = nowIso()): CoinsEvent {
  const clean = (coins: Coins): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const [key, n] of Object.entries(coins)) if (n) out[key] = n;
    return out;
  };
  const change = clean(entry.change);
  const note = entry.note?.trim();
  // A category is decided once, here, so a later change to the guesser never rewrites history.
  const category = entry.category ?? (entry.to ? "transfer" : guessCategory(note, valueOf(change)));
  const origin = entry.origin ?? (entry.to ? "transfer" : "typed");
  return {
    t: at,
    type: "coins",
    id: globalThis.crypto.randomUUID(),
    account: entry.account ?? ON_HAND,
    change,
    kind: entry.kind,
    ...(entry.typed ? { typed: entry.typed } : {}),
    ...(note ? { note } : {}),
    ...(entry.to ? { to: entry.to } : {}),
    ...(entry.to && entry.received ? { received: clean(entry.received) } : {}),
    category,
    origin,
    ...(entry.item ? { item: entry.item } : {}),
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
 * goes missing. A closed account, and one the file never had, is left out while it holds
 * nothing, and shown again if an undo puts coins back in it.
 */
export function accountsOf(inventory: InventoryFile | undefined, changes: Record<string, Coins> = {}): Account[] {
  const opened = [
    { id: ON_HAND, name: "On hand", icon: ON_HAND, coins: (inventory?.currency ?? {}) as Coins, closed: false },
    ...(inventory?.accounts ?? [])
      .filter((a) => a.id !== ON_HAND)
      .map((a) => ({ id: a.id, name: a.name, icon: a.icon ?? "pouch", coins: (a.currency ?? {}) as Coins, closed: !!a.closed })),
  ];
  for (const id of Object.keys(changes)) if (!opened.some((a) => a.id === id)) opened.push({ id, name: id, icon: "pouch", coins: {}, closed: true });
  return opened
    .map((a) => ({
      id: a.id,
      name: a.name,
      icon: a.icon,
      coins: floorAtZero(addCoins(a.coins, changes[a.id] ?? {})),
      default: a.id === ON_HAND,
      closed: a.closed,
    }))
    .filter((a) => !a.closed || !isEmptyCoins(a.coins))
    .map(({ closed: _, ...a }) => a);
}

/** Why `name` can't name an account (empty, or another open account's), or undefined. `except` is the one being renamed. */
export function accountNameError(accounts: Account[], name: string, except?: string): string | undefined {
  const clean = name.trim();
  if (!clean) return "Give it a name";
  if (accounts.some((a) => a.id !== except && a.name.trim().toLowerCase() === clean.toLowerCase())) return "Another account has that name";
  return undefined;
}

const emptyInventory = (): InventoryFile => ({ kind: "inventory", schemaVersion: 1, items: [] });

/** A new, empty account. The id is the caller's, so this stays pure. */
export function createAccount(inventory: InventoryFile | undefined, name: string, id: string, icon?: string): InventoryFile {
  const file = inventory ?? emptyInventory();
  return { ...file, accounts: [...(file.accounts ?? []), { id, name: name.trim(), ...(icon ? { icon } : {}) }] };
}

/** Renames an account. The on-hand account isn't in the file's list, and keeps its name. */
export function renameAccount(inventory: InventoryFile | undefined, id: string, name: string): InventoryFile {
  const file = inventory ?? emptyInventory();
  return { ...file, accounts: (file.accounts ?? []).map((a) => (a.id === id ? { ...a, name: name.trim() } : a)) };
}

/** Gives an account another icon. The on-hand account keeps its own. */
export function setAccountIcon(inventory: InventoryFile | undefined, id: string, icon: string): InventoryFile {
  const file = inventory ?? emptyInventory();
  return { ...file, accounts: (file.accounts ?? []).map((a) => (a.id === id ? { ...a, icon } : a)) };
}

/** Where a new account can start: a name and an icon to edit, not a kind of account. */
export const ACCOUNT_TEMPLATES: { name: string; icon: string }[] = [
  { name: "Pouch", icon: "pouch" },
  { name: "Bank", icon: "bank" },
  { name: "Vault", icon: "vault" },
  { name: "Guild stash", icon: "stash" },
];

/** The icons an account can be given, by role. The on-hand account's own isn't one of them. */
export const ACCOUNT_ICONS = ["pouch", "bank", "vault", "stash", "chest", "coins", "gem", "scroll"];

/**
 * Deletes an account by marking it closed. Its coins must have left it first
 * (`closingMove`): a closed account still holding some is shown again.
 */
export function closeAccount(inventory: InventoryFile | undefined, id: string): InventoryFile {
  const file = inventory ?? emptyInventory();
  if (id === ON_HAND) return file;
  return { ...file, accounts: (file.accounts ?? []).map((a) => (a.id === id ? { ...a, closed: true } : a)) };
}

/**
 * What deleting an account does to its coins: every one moves to the on-hand account, as one
 * logged move, so they are never lost and one undo brings them back. Undefined when it is empty.
 */
export function closingMove(account: Account): CoinsEntry | undefined {
  if (account.default || isEmptyCoins(account.coins)) return undefined;
  return {
    account: account.id,
    to: ON_HAND,
    kind: "transaction",
    change: negateCoins(account.coins),
    typed: `${MINUS}${formatCoins(account.coins).text}`,
    note: `${account.name} deleted`,
    category: "transfer",
    origin: "system",
  };
}

/**
 * A move between accounts (temporary: the details view picks the target with chips until a
 * way of typing one is settled). The amounts are taken as moved whatever their signs: `from`
 * pays them with the transaction field's change-making, and `to` receives them as typed, so
 * moving 7S out of a purse of gold breaks a gold piece there and lands seven silver here.
 */
export function transferPreview(
  from: Account,
  amounts: TxAmount[],
  to: string,
  note?: string,
  currency: CurrencyDef = STANDARD_5E,
): { outcome?: TxOutcome; valid: boolean; entry?: CoinsEntry } {
  const moved = amounts.filter((a) => a.value > 0).map((a): TxAmount => ({ ...a, sign: -1 }));
  if (!moved.length || to === from.id) return { valid: false };
  const outcome = simulateTransaction(from.coins, moved, currency);
  if (!outcome.affordable) return { outcome, valid: false };
  const received = moved.reduce<Coins>((sum, a) => addCoins(sum, a.coins), {});
  return {
    outcome,
    valid: true,
    entry: { account: from.id, to, kind: "transaction", change: outcome.change, received, typed: writeAmounts(moved), note, category: "transfer", origin: "transfer" },
  };
}

/**
 * The state file with one coins event's category changed: the history's correction of a guess.
 * A category is a label, not something the fold reads, so it is changed where it stands, in the
 * live log or an archived run, rather than appended as an event an undo would take back.
 */
export function withCategory(state: StateFile, id: string, category: string): StateFile {
  const relabel = (events: StateEvent[]): StateEvent[] =>
    events.map((e) => (e.type === "coins" && e.id === id ? { ...e, category } : e));
  return {
    ...state,
    events: relabel(state.events),
    ...(state.archive ? { archive: state.archive.map((run) => ({ ...run, events: relabel(run.events) })) } : {}),
  };
}

/** What each account opened with, in the smallest coin, by id: where every running balance starts. */
export function openingValues(inventory: InventoryFile | undefined, currency: CurrencyDef = STANDARD_5E): Record<string, number> {
  const out: Record<string, number> = { [ON_HAND]: valueOf((inventory?.currency ?? {}) as Coins, currency) };
  for (const a of inventory?.accounts ?? []) if (a.id !== ON_HAND) out[a.id] = valueOf((a.currency ?? {}) as Coins, currency);
  return out;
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
